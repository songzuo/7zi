#!/usr/bin/env node
/**
 * scripts/ci/run-script-tests.cjs — 脚本单测层（node:test）的 CI 入口（R337-B）
 *
 * 背景：
 *   仓库第 14 道质量门禁「脚本单测层」此前**没有任何 CI job 强制执行**，
 *   只有 .github/workflows/api-test-coverage.yml 单独跑了
 *   `node --test scripts/audit-api-test-coverage.test.mjs` 一个文件，
 *   其余 scripts/*.test.mjs 与 scripts/ci/*.test.cjs 全靠人工跑，存在静默漂移风险。
 *
 * 本脚本解决三件事：
 *   ① **明确分层**：scripts/ 下的用例分「node:test 层」与「Vitest 层」。
 *      `scripts/gen-env-doc-table.test.mjs` 用的是 Vitest API（describe/it/expect），
 *      被 node --test 加载会抛
 *      `TypeError: Cannot read properties of undefined (reading 'config')`
 *      （@vitest/runner 的 initSuite 拿不到 runner.config）而**假红**。
 *      → 因此分层**由磁盘实测推导**，绝不用裸通配符 `node --test scripts/*.test.mjs`。
 *   ② **防漂移**：脚本每次运行都会把「磁盘上实际存在的测试文件」按源码判定归属层，
 *      出现无法判定的文件（mixed / unknown）立刻红灯退出：
 *        - 同时混用 node:test 与 vitest → 报错（人工裁决）；
 *        - 既不 import node:test 也不 import vitest → 报错（防静默跳过）。
 *      这两条是本脚本的核心价值：**让「漏跑」变成 CI 上的红灯，而不是沉默**。
 *   ③ **跑测**：把实测推导出的 node:test 层文件一次性交给 `node --test`，
 *      退出码原样透传（node --test 任一用例失败 → 非 0 → CI job 失败）。
 *
 * 退出码语义：
 *   0 = 清单自检通过 且 node:test 层全绿
 *   1 = 清单自检失败（新增未登记 / 陈旧登记 / Vitest 误登记）—— **不跑测**，直接红
 *   2 = 用法 / 环境错误（例如 node --test 不可用）
 *   其余 = node --test 的原始退出码（用例失败）
 *
 * 用法：
 *   node scripts/ci/run-script-tests.cjs              # 跑 node:test 层
 *   node scripts/ci/run-script-tests.cjs --list        # 只打印分层清单，不跑测
 *   node scripts/ci/run-script-tests.cjs --check-only  # 只做清单自检，不跑测
 *
 * 零新增依赖：仅 Node 内置模块（node:fs / node:path / node:child_process）。
 *
 * ⚠️ 本文件同时是**分层能力的唯一实现**（R338-A）：
 *   `scripts/run-quality-gates.mjs`（ESM）通过 `import ... from './ci/run-script-tests.cjs'`
 *   直接复用这里的 classify/discover/selfCheck，**不另写一份**，
 *   避免"两份事实源必然漂移"的历史问题。
 *   为此本文件必须：
 *     ① 以 CommonJS 导出（module.exports），供 ESM 默认导入；
 *     ② 仅在被直接执行时跑 main()（require.main === module），避免被 import 时副作用执行。
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

// 本文件是 CommonJS（.cjs），故用 __filename 定位仓库根。
const HERE = path.dirname(__filename)
const REPO_ROOT = path.resolve(HERE, '..', '..')

/**
 * 判定一个测试文件用的是哪套 API。
 *
 * ⚠️ 只认**真正的 import / require 语句**，不能对整份源码做裸正则：
 *   audit-api-test-coverage.test.mjs 的**夹具字符串**里大量出现
 *   `'import { test } from "vitest";'`（它要模拟"某个 API 路由写了 vitest 用例"），
 *   裸正则会把这些夹具误判成 vitest 依赖 → 把 node:test 用例错判成 mixed。
 *   故这里逐行匹配**行首**的 import / require，且要求 vitest / node:test
 *   出现在引号内的**模块名位置**。
 *
 * @param {string} file 相对仓库根的 posix 路径，如 'scripts/foo.test.mjs'
 * @param {string} root  仓库根目录（默认 REPO_ROOT；测试可注入临时目录）
 * @returns {'node:test'|'vitest'|'mixed'|'unknown'}
 */
function classify(file, root = REPO_ROOT) {
  const src = fs.readFileSync(path.join(root, file), 'utf8')
  const lines = src.split('\n')
  let usesVitest = false
  let usesNodeTest = false
  for (const line of lines) {
    // 只看行首的 import / require（夹具里的字符串都在行内或被引号包住，不会以 import 开头）
    const isImport = /^\s*import\b[^;]*\bfrom\s*['"]([^'"]+)['"]/.exec(line)
    if (isImport) {
      const mod = isImport[1]
      if (mod === 'vitest') usesVitest = true
      if (mod === 'node:test') usesNodeTest = true
      continue
    }
    const isRequire = /^\s*(?:const|let|var)\s+[^=]*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/.exec(line)
    if (isRequire) {
      const mod = isRequire[1]
      if (mod === 'vitest') usesVitest = true
      if (mod === 'node:test') usesNodeTest = true
    }
  }
  if (usesVitest && usesNodeTest) return 'mixed'
  if (usesVitest) return 'vitest'
  if (usesNodeTest) return 'node:test'
  return 'unknown'
}

/**
 * 扫描磁盘上真实存在的测试文件（只看 scripts/ 与 scripts/ci/ 两处）。
 *
 * @param {string} root 仓库根目录（默认 REPO_ROOT）
 * @returns {string[]} 相对根目录的 posix 路径，已排序
 */
function discover(root = REPO_ROOT) {
  const found = []
  const scriptsDir = path.join(root, 'scripts')
  if (fs.existsSync(scriptsDir)) {
    for (const name of fs.readdirSync(scriptsDir)) {
      if (name.endsWith('.test.mjs')) found.push(path.posix.join('scripts', name))
    }
  }
  const ciDir = path.join(scriptsDir, 'ci')
  if (fs.existsSync(ciDir)) {
    for (const name of fs.readdirSync(ciDir)) {
      if (name.endsWith('.test.cjs')) found.push(path.posix.join('scripts/ci', name))
    }
  }
  return found.sort()
}

/**
 * 清单自检：返回 { ok, errors[], discovered, layer, nodeTestFiles, vitestFiles }
 *
 * 自检项（全部通过才允许跑测）：
 *   1) 磁盘上每个测试文件都必须能被判定归属层（不能是 mixed / unknown）；
 *   2) Vitest 用例**绝不能**出现在 node:test 层（否则 node --test 假红）；
 *   3) node:test 层文件必须真实存在（防陈旧）；
 *   4) node:test 层文件数不得为 0（防空跑假绿）。
 *
 * 因为清单是**实测推导**的，第 2 条恒成立（推导逻辑保证），
 * 真正的价值在第 1 条：出现无法判定的文件时**立刻红灯**，
 * 防止有人写了个不 import node:test 的测试文件却被静默跳过。
 *
 * @param {string} root 仓库根目录（默认 REPO_ROOT）
 */
function selfCheck(root = REPO_ROOT) {
  const errors = []
  const discovered = discover(root)
  const layer = {}

  for (const file of discovered) {
    let kind
    try {
      kind = classify(file, root)
    } catch (err) {
      errors.push(`无法读取 ${file}：${err.message}`)
      continue
    }
    layer[file] = kind
    if (kind === 'mixed') {
      errors.push(
        `${file} 同时混用了 node:test 与 vitest API —— 无法判定归属层\n` +
          `   → 请把它拆成两个文件，或只用其中一套 API`
      )
    } else if (kind === 'unknown') {
      errors.push(
        `${file} 既未 import 'node:test' 也未 import 'vitest' —— 无法判定归属层\n` +
          `   → 请确认它是否真的是测试文件；若不是，请改个不匹配 *.test.mjs / *.test.cjs 的文件名`
      )
    }
  }

  const nodeTestFiles = Object.keys(layer).filter(f => layer[f] === 'node:test')
  const vitestFiles = Object.keys(layer).filter(f => layer[f] === 'vitest')

  // 2) node:test 层里绝不能混入 Vitest 用例
  for (const file of nodeTestFiles) {
    if (layer[file] === 'vitest') {
      errors.push(`Vitest 用例被混入 node:test 层：${file} —— 用 node --test 跑会假红`)
    }
  }

  // 3) node:test 层文件必须真实存在
  for (const file of nodeTestFiles) {
    if (!fs.existsSync(path.join(root, file))) {
      errors.push(`node:test 层文件不存在：${file}`)
    }
  }

  // 4) 非空保护：防止分类逻辑坏掉时"零文件全绿"假绿
  if (nodeTestFiles.length === 0) {
    errors.push('node:test 层为空 —— 分类逻辑可能已失效，拒绝"零文件全绿"的假绿')
  }

  // 5) Vitest 层同样非空保护：防止 vitest 用例被误改成 node:test 后门禁空跑
  if (vitestFiles.length === 0) {
    errors.push('Vitest 层为空 —— 分类逻辑可能已失效，拒绝"零文件全绿"的假绿')
  }

  return { ok: errors.length === 0, errors, discovered, layer, nodeTestFiles, vitestFiles }
}

function printLayer(layer) {
  const nodeTest = Object.keys(layer).filter(f => layer[f] === 'node:test')
  const vitest = Object.keys(layer).filter(f => layer[f] === 'vitest')
  console.log('=== 脚本单测层分层清单 ===')
  console.log('')
  console.log(`node:test 层（${nodeTest.length} 个，CI 强制执行）：`)
  for (const f of nodeTest) console.log(`  - ${f}`)
  console.log('')
  console.log(`Vitest 层（${vitest.length} 个，走 npx vitest run，**不得**用 node --test 跑）：`)
  for (const f of vitest) console.log(`  - ${f}`)
  console.log('')
}

function main() {
  const args = process.argv.slice(2)
  const listOnly = args.includes('--list')
  const checkOnly = args.includes('--check-only')

  const result = selfCheck()

  if (!result.ok) {
    console.error('=== 脚本单测层清单自检失败 ===')
    console.error('')
    for (const e of result.errors) console.error(`❌ ${e}`)
    console.error('')
    console.error('请修好上述问题后重跑。详见 docs/reports/2026-12-27-R337-B-ci-script-test-gate.md')
    process.exit(1)
  }

  console.log('✅ 清单自检通过：磁盘文件已实测分层，node:test 层无 Vitest 文件混入。')
  console.log('')
  printLayer(result.layer)

  if (listOnly || checkOnly) {
    process.exit(0)
  }

  const files = result.nodeTestFiles
  console.log(`=== 运行 node --test（${files.length} 个文件）===`)
  console.log('')

  const res = spawnSync(process.execPath, ['--test', ...files], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  })

  if (res.error) {
    console.error(`❌ 无法启动 node --test：${res.error.message}`)
    process.exit(2)
  }
  if (res.signal) {
    console.error(`❌ node --test 被信号 ${res.signal} 终止`)
    process.exit(2)
  }
  process.exit(res.status === null ? 2 : res.status)
}

/**
 * 分层能力的**唯一实现**（R338-A 抽取）。
 * `scripts/run-quality-gates.mjs` 以 ESM 默认导入本对象复用，
 * 杜绝两份事实源。
 */
module.exports = {
  REPO_ROOT,
  classify,
  discover,
  selfCheck,
}

// 仅直接执行时跑 main()；被 import 时**不产生任何副作用**。
if (require.main === module) {
  main()
}
