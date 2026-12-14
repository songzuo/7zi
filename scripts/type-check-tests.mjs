#!/usr/bin/env node
/**
 * type-check-tests.mjs — 测试类型检查「分片门禁」
 *
 * 背景：
 *   本机（7.8GiB 内存）执行全量 `tsc -p tsconfig.test.json --noEmit` 会被 OOM
 *   杀掉（exit 134），900s 超时则 exit 143 —— 已证不可行（R267-D 结论）。
 *   因此本脚本改为「按目录分片」：每个分片单独生成临时 tsconfig，逐片跑
 *   `tsc --noEmit`，逐片落盘 JSON 结果并汇总。
 *
 *   若某分片 OOM / 超时，脚本不会整体失败，而是自动降级为更细粒度
 *   （二级目录 → 三级目录 → 单文件）重跑；仍失败的单文件标记为
 *   `oom` / `timeout` 并在汇总中单列，交由人工处理。
 *
 * 用法：
 *   node scripts/type-check-tests.mjs                    # 全量分片 + 报告（不阻断）
 *   node scripts/type-check-tests.mjs --check            # 全量分片 + 报告（有错则 exit 1）
 *   node scripts/type-check-tests.mjs --only src/lib     # 只跑指定目录分片
 *   node scripts/type-check-tests.mjs --only src/lib/search --check
 *   node scripts/type-check-tests.mjs --out reports/type-check-shards
 *   node scripts/type-check-tests.mjs --heap 3072 --timeout 600
 *   node scripts/type-check-tests.mjs --list             # 只列出分片，不执行
 *
 * 退出码：
 *   0 = 完成且（未指定 --check 时恒 0；指定 --check 时）无类型错误
 *   1 = --check 模式下存在类型错误 / 未能检查的分片
 *   2 = 参数错误
 *
 * 注意：
 *   - 不修改任何源码；临时 tsconfig 写在 `.tsc-shards/` 下，跑完即删。
 *   - 不修改根 tsconfig.json 的 include/exclude。
 *   - 脚本本身是 .mjs，不参与类型检查（tsconfig 不含 scripts/）。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const TMP_DIR = path.join(ROOT, '.tsc-shards')
const TSC_BIN = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

const DEFAULT_OUT = path.join(ROOT, 'reports', 'type-check-shards')
const DEFAULT_HEAP = 3072 // MB，给 tsc 的 node 堆上限（本机 7.8GiB，留足余量）
const DEFAULT_TIMEOUT = 600 // 秒，单分片超时

/** 测试文件判定规则：与 vitest.config.mts 的 include 保持一致的 *.test.* / *.spec.* */
function isTestFile(rel) {
  return /\.(test|spec)\.(ts|tsx)$/.test(rel)
}

/** 遍历目录收集测试文件（忽略 node_modules/.next/dist 等） */
function collectTestFiles(dirAbs, out = []) {
  let entries
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.next' || e.name === 'dist' || e.name === 'coverage') continue
    const abs = path.join(dirAbs, e.name)
    if (e.isDirectory()) {
      collectTestFiles(abs, out)
    } else if (e.isFile() && isTestFile(e.name)) {
      out.push(abs)
    }
  }
  return out
}

/** 解析参数 */
function parseArgs(argv) {
  const opts = {
    only: null,
    check: false,
    out: DEFAULT_OUT,
    heap: DEFAULT_HEAP,
    timeout: DEFAULT_TIMEOUT,
    list: false,
    help: false,
    perFile: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--check') opts.check = true
    else if (a === '--list') opts.list = true
    else if (a === '--per-file') opts.perFile = true
    else if (a === '--help' || a === '-h') opts.help = true
    else if (a === '--only') {
      opts.only = argv[++i]
      if (!opts.only) throw new Error('--only 需要一个目录参数')
    } else if (a.startsWith('--only=')) {
      opts.only = a.slice('--only='.length)
    } else if (a === '--out') {
      opts.out = path.resolve(ROOT, argv[++i])
    } else if (a.startsWith('--out=')) {
      opts.out = path.resolve(ROOT, a.slice('--out='.length))
    } else if (a === '--heap') {
      opts.heap = Number(argv[++i])
    } else if (a.startsWith('--heap=')) {
      opts.heap = Number(a.slice('--heap='.length))
    } else if (a === '--timeout') {
      opts.timeout = Number(argv[++i])
    } else if (a.startsWith('--timeout=')) {
      opts.timeout = Number(a.slice('--timeout='.length))
    } else {
      throw new Error(`未知参数: ${a}`)
    }
  }
  return opts
}

function usage() {
  console.log(`用法: node scripts/type-check-tests.mjs [选项]

  --check              有类型错误时 exit 1（CI 门禁模式）；默认只报告不阻断
  --only <dir>         只检查指定目录（相对仓库根，如 src/lib 或 src/lib/search）
  --out <dir>          结果落盘目录（默认 reports/type-check-shards）
  --heap <MB>          tsc 的 --max-old-space-size（默认 ${DEFAULT_HEAP}）
  --timeout <秒>       单分片超时（默认 ${DEFAULT_TIMEOUT}）
  --list               只列分片不执行
  --per-file           每个测试文件单独一片（最细粒度，慢但最准）
  -h, --help           本帮助
`)
}

/**
 * 生成临时 tsconfig：extends 根 tsconfig，但覆盖 include/exclude。
 * include 只放本分片的测试文件 + 类型声明文件；排除项沿用根配置但不排除测试。
 */
function writeShardTsconfig(shardName, files) {
  fs.mkdirSync(TMP_DIR, { recursive: true })
  const cfgPath = path.join(TMP_DIR, `tsconfig.${shardName}.json`)
  const cfg = {
    extends: '../tsconfig.json',
    compilerOptions: {
      noEmit: true,
      incremental: false,
      types: ['vitest/globals', '@testing-library/jest-dom'],
    },
    include: ['../next-env.d.ts', '../src/vitest.d.ts', ...files.map((f) => path.relative(TMP_DIR, f))],
    exclude: ['../node_modules', '../.next', '../src/test'],
  }
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8')
  return cfgPath
}

/** 跑一个分片 */
function runShard(shardName, files, opts) {
  const cfgPath = writeShardTsconfig(shardName, files)
  const started = Date.now()
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [TSC_BIN, '--noEmit', '--pretty', 'false', '-p', cfgPath],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          NODE_OPTIONS: `--max-old-space-size=${opts.heap}`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    let stdout = ''
    let stderr = ''
    let killed = false
    const timer = setTimeout(() => {
      killed = true
      child.kill('SIGKILL')
    }, opts.timeout * 1000)
    child.stdout.on('data', (d) => {
      stdout += d.toString()
    })
    child.stderr.on('data', (d) => {
      stderr += d.toString()
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      try {
        fs.unlinkSync(cfgPath)
      } catch {}
      const output = (stdout + stderr).trim()
      const oom =
        code === 134 ||
        code === 137 ||
        signal === 'SIGABRT' ||
        signal === 'SIGKILL' ||
        /heap out of memory|Allocation failed - JavaScript heap/i.test(output)
      const timeout = killed && (signal === 'SIGKILL' || code === null)
      const durationMs = Date.now() - started
      let errors = 0
      let errorFiles = []
      if (!oom && !timeout && code !== 0) {
        const lines = output.split('\n')
        errors = lines.filter((l) => /error TS\d+/.test(l)).length
        errorFiles = [...new Set(lines.filter((l) => /error TS\d+/.test(l)).map((l) => l.split('(')[0].trim()))]
      }
      resolve({
        shard: shardName,
        files: files.map((f) => path.relative(ROOT, f)),
        fileCount: files.length,
        status: oom ? 'oom' : timeout ? 'timeout' : code === 0 ? 'pass' : 'fail',
        exitCode: code,
        signal,
        errors,
        errorFiles,
        durationMs,
        output: output ? output.slice(0, 20000) : '',
      })
    })
  })
}

/**
 * 分片降级：把一组文件按「相对 src 的目录层级」再细分。
 * 层级 = relDir 段数；越细越好，直到每组只剩 1 个文件。
 */
function splitGroup(files, level) {
  const groups = new Map()
  for (const f of files) {
    const rel = path.relative(ROOT, f)
    // level 0 → 按所在目录聚合（比一级分片更细）；level >=1 → 单文件
    const key =
      level === 0
        ? path.dirname(rel).split(path.sep).join('/')
        : rel.split(path.sep).join('/')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(f)
  }
  return [...groups.entries()]
}

/** 递归执行：失败/资源不足则降级更细 */
async function runGroup(name, files, opts, depth, results) {
  if (opts.perFile && files.length > 1) {
    // --per-file：直接拆到单文件粒度
    for (const f of files) {
      const rel = path.relative(ROOT, f)
      await runGroup(rel.split(path.sep).join('/'), [f], opts, depth + 1, results)
    }
    return
  }
  const res = await runShard(name, files, opts)
  results.push(res)
  const needsFallback = res.status === 'oom' || res.status === 'timeout'
  if (needsFallback && files.length > 1) {
    const groups = splitGroup(files, depth)
    if (groups.length > 1) {
      console.log(`  ⚠ ${name} → ${res.status}，降级为 ${groups.length} 个更细分片`)
      for (const [key, gfiles] of groups) {
        await runGroup(key, gfiles, opts, depth + 1, results)
      }
      return
    }
  }
  if (needsFallback) {
    console.log(`  ✗ ${name} 单文件仍 ${res.status}（${res.fileCount} 文件），标记待人工处理`)
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    usage()
    return 0
  }
  if (!fs.existsSync(TSC_BIN)) {
    console.error(`找不到 typescript: ${TSC_BIN}`)
    return 2
  }

  const srcDir = path.join(ROOT, 'src')
  const testFiles = collectTestFiles(srcDir)
  if (testFiles.length === 0) {
    console.log('src 下没有测试文件')
    return 0
  }
  const onlyAbs = opts.only ? path.resolve(ROOT, opts.only.replace(/^\.\//, '').replace(/\/$/, '')) : null

  // 一级分片：src/<一级目录>；src 根下的测试文件单独成片
  let selectedFiles = testFiles
  if (onlyAbs) {
    selectedFiles = testFiles.filter((f) => f === onlyAbs || f.startsWith(onlyAbs + path.sep))
    if (selectedFiles.length === 0) {
      console.error(`--only ${opts.only} 没有匹配到任何测试文件`)
      return 2
    }
  }
  const shards = new Map()
  for (const f of selectedFiles) {
    const rel = path.relative(ROOT, f)
    const segs = rel.split(path.sep) // ['src', '<first>', ...]
    let key
    if (opts.only) {
      // --only 模式：分片名跟随指定目录，便于逐目录出报告
      key = path.relative(ROOT, onlyAbs).split(path.sep).join('/')
    } else {
      key = segs.length > 2 ? `${segs[0]}/${segs[1]}` : 'src-root'
    }
    if (!shards.has(key)) shards.set(key, [])
    shards.get(key).push(f)
  }

  const selected = [...shards.entries()]

  console.log(`共 ${testFiles.length} 个测试文件，${selected.length} 个一级分片`)
  for (const [key, files] of selected) {
    console.log(`  - ${key} (${files.length} 文件)`)
  }
  if (opts.list) return 0

  fs.mkdirSync(opts.out, { recursive: true })
  const results = []
  const overallStart = Date.now()

  for (const [key, files] of selected) {
    const safe = key.replace(/[^\w.-]+/g, '_')
    console.log(`\n▶ 分片 ${key}（${files.length} 文件）`)
    await runGroup(safe, files, opts, 0, results)
    const last = results[results.length - 1]
    console.log(
      `  结果: ${last.status}${last.errors ? ` (${last.errors} 错误)` : ''} · ${(last.durationMs / 1000).toFixed(1)}s`
    )
  }

  // 汇总：按「叶子分片」（未被降级替代的最细粒度）统计
  const leaf = results.filter((r) => r.status === 'pass' || r.fileCount <= 1 || !results.some((o) => o !== r && o.status !== 'pass' && o.shard.includes(r.shard) && o.fileCount < r.fileCount))
  const summary = {
    generatedAt: new Date().toISOString(),
    totalTestFiles: testFiles.length,
    topLevelShards: selected.length,
    attempts: results.length,
    pass: results.filter((r) => r.status === 'pass').length,
    fail: results.filter((r) => r.status === 'fail').length,
    oom: results.filter((r) => r.status === 'oom').length,
    timeout: results.filter((r) => r.status === 'timeout').length,
    totalErrors: results.reduce((a, r) => a + (r.errors || 0), 0),
    durationMs: Date.now() - overallStart,
    checkMode: opts.check,
    results,
  }
  const summaryPath = path.join(opts.out, 'summary.json')
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf8')
  for (const r of results) {
    fs.writeFileSync(path.join(opts.out, `${r.shard.replace(/[^\w.-]+/g, '_')}.json`), JSON.stringify(r, null, 2), 'utf8')
  }

  console.log('\n===== 汇总 =====')
  console.log(
    `一级分片 ${summary.topLevelShards} · 实际尝试 ${summary.attempts} 次 · pass ${summary.pass} / fail ${summary.fail} / oom ${summary.oom} / timeout ${summary.timeout}`
  )
  console.log(`类型错误总数: ${summary.totalErrors} · 总耗时 ${(summary.durationMs / 1000).toFixed(1)}s`)
  console.log(`逐片结果: ${summaryPath}`)
  for (const r of results.filter((x) => x.status !== 'pass')) {
    console.log(`  ✗ ${r.shard}: ${r.status}${r.errors ? ` ${r.errors} 错误` : ''}`)
    if (r.errorFiles.length) console.log(`      ${r.errorFiles.join('\n      ')}`)
  }

  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true })
  } catch {}

  if (opts.check && (summary.fail > 0 || summary.oom > 0 || summary.timeout > 0 || summary.totalErrors > 0)) {
    return 1
  }
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err)
    process.exit(2)
  })
