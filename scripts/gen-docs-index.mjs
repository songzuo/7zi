#!/usr/bin/env node
/**
 * gen-docs-index.mjs — 自动生成 docs/ 目录清单（防止 INDEX 漂移）
 *
 * 用法：
 *   node scripts/gen-docs-index.mjs            # 生成到 stdout（预览）
 *   node scripts/gen-docs-index.mjs --write    # 写入 docs/INDEX.md 的自动区块
 *   node scripts/gen-docs-index.mjs --check    # CI 校验：自动区块与磁盘现状是否一致（不一致 exit 1）
 *   node scripts/gen-docs-index.mjs --json     # 输出 JSON 清单（便于其他工具消费）
 *
 * 设计要点：
 * - 只读磁盘 + git ls-files，**不修改任何业务源码**。
 * - 自动区块用 HTML 注释标记包裹：
 *     <!-- AUTO-DOCS-INDEX:START --> ... <!-- AUTO-DOCS-INDEX:END -->
 *   手工维护的正文（导航、快速开始等）不会被脚本覆盖。
 * - 收录规则（有意不硬塞全部文档，见 docs/INDEX.md「文档收录规则」）：
 *   1. docs/ 下的 *.md 与 *.yaml 全部进入清单，但按目录分组；
 *   2. 「报告类/过程类」目录（reports/、process/）只列目录条目与数量，不逐文件展开；
 *   3. docs/ 根目录的散落 .md 全部列出（这是最需要索引的部分）。
 *
 * 事实源口径（T1010 修正）：清单**只收 Git 已跟踪文件**（`git ls-files --cached`）。
 *   此前口径含「已跟踪 + 未被忽略的未跟踪」，导致自动区块**不可复现**：
 *   本地有他方在制品（如未跟踪的 docs/dev-task-*.md）时本地 --check 判漂移，
 *   而 CI（全新 checkout，只有已跟踪文件）算出的清单又与已提交的 INDEX 不同 ——
 *   同一份代码在两个副本上得到不同结论，CI 门禁形同虚设。
 *   改为「仅已跟踪」后：提交前后的 INDEX 与 CI 环境完全一致，--check 可作为硬门。
 *
 * 铁律提醒：同步只快进、未提交改动不丢、不 commit / push / reset / clean。
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DOCS = path.join(ROOT, 'docs')
const INDEX_MD = path.join(DOCS, 'INDEX.md')
const START = '<!-- AUTO-DOCS-INDEX:START -->'
const END = '<!-- AUTO-DOCS-INDEX:END -->'

/** 只展开到目录摘要、不逐文件罗列的目录（过程/报告流水账） */
const COLLAPSE_DIRS = new Set(['process', 'reports'])

/** 目录 → 一句话说明（缺省则用 '目录文档'） */
const DIR_NOTES = {
  adr: '架构决策记录',
  'agents-scheduler': '🤖 Agents-Scheduler 域',
  api: 'API 契约与说明',
  backup: '💾 Backup 域',
  components: '组件库相关文档',
  dev: '开发过程记录',
  'dev-tasks': '开发任务拆解',
  developer: '开发者指南',
  lib: '库级设计说明',
  performance: '性能与缓存设计',
  process: '流水线过程记录（逐任务流水账，按目录索引）',
  'realtime-collab': '实时协作域',
  releases: '版本发布说明',
  reports: '审查/审计报告归档',
  'seo-examples': 'SEO 示例',
  search: '🔍 Search 域',
  'v1.7.0': 'v1.7.0 版本文档',
  'v1.8.0': 'v1.8.0 版本文档',
  workflow: '⚙️ Workflow 域',
}

function gitTracked(rel) {
  try {
    execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '--error-unmatch', '--', rel], {
      cwd: ROOT,
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

function gitTrackedSet() {
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', 'docs'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString()
    // git 返回 "docs/xxx"，而本脚本内部使用相对 docs/ 的路径，故去掉前缀
    return new Set(
      out
        .split('\n')
        .filter(Boolean)
        .map((p) => (p.startsWith('docs/') ? p.slice('docs/'.length) : p)),
    )
  } catch {
    return new Set()
  }
}

/**
 * 返回 Git **已跟踪**（`--cached`，即索引内）的 docs 文档文件。
 *
 * 为什么只收已跟踪、不收未跟踪（T1010 修正）：
 *   自动区块必须**可复现** —— 同一份提交在任何副本上生成出同一结果，
 *   否则「本地 --check 通过 / CI --check 失败」或反之，门禁就没有意义。
 *   此前口径为 `--cached --others --exclude-standard`，把未跟踪文件也写进区块：
 *     - 本地：其他 worker 的在制品（如 docs/dev-task-*.md）一出现，本地就判漂移；
 *     - CI：全新 checkout 里根本没有这些未跟踪文件，算出的清单与已提交的 INDEX 不同，
 *       于是 CI 要么恒红、要么必须把在制品清单一起提交（污染共享索引）。
 *   改为只收已跟踪后：区块 == 该次提交的目录内容，CI 环境与本地完全一致。
 *   未跟踪文件的信息仍可通过 `--json` 的 totalUntracked 查看，但**不进区块**。
 */
function gitListedSet() {
  try {
    const out = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--cached', '--', 'docs'],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] },
    ).toString()
    return new Set(
      out
        .split('\n')
        .filter(Boolean)
        .map((p) => (p.startsWith('docs/') ? p.slice('docs/'.length) : p))
        .filter((p) => /\.(md|yaml|yml)$/i.test(p)),
    )
  } catch {
    return new Set()
  }
}

/** 未被忽略、但尚未纳入 git 跟踪的 docs 文档文件（仅用于 --json 报告，不进自动区块） */
function gitUntrackedSet() {
  try {
    const out = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '--', 'docs'],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] },
    ).toString()
    return new Set(
      out
        .split('\n')
        .filter(Boolean)
        .map((p) => (p.startsWith('docs/') ? p.slice('docs/'.length) : p))
        .filter((p) => /\.(md|yaml|yml)$/i.test(p)),
    )
  } catch {
    return new Set()
  }
}

function walk(dir, base = '') {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const rel = base ? `${base}/${entry.name}` : entry.name
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walk(abs, rel))
    } else if (/\.(md|yaml|yml)$/i.test(entry.name)) {
      out.push(rel)
    }
  }
  return out
}

function collect() {
  if (!fs.existsSync(DOCS)) throw new Error('docs/ 目录不存在')
  const tracked = gitTrackedSet()
  const listed = gitListedSet()
  // Git 不可用或不在仓库时回退到磁盘遍历，保持脚本离线可用。
  const all = (listed.size > 0 ? [...listed] : walk(DOCS)).sort()
  const rootFiles = all.filter((f) => !f.includes('/'))
  const dirs = [...new Set(all.filter((f) => f.includes('/')).map((f) => f.split('/')[0]))].sort()
  const byDir = {}
  for (const d of dirs) {
    const files = all.filter((f) => f.startsWith(`${d}/`))
    byDir[d] = {
      files,
      md: files.filter((f) => f.endsWith('.md')),
      untracked: files.filter((f) => !tracked.has(f)),
    }
  }
  return {
    all,
    rootFiles,
    rootUntracked: rootFiles.filter((f) => !tracked.has(f)),
    dirs,
    byDir,
    total: all.length,
    totalUntracked: all.filter((f) => !tracked.has(f)),
  }
}

function renderBlock(data) {
  const L = []
  L.push('<!-- 本区块由 `node scripts/gen-docs-index.mjs --write` 自动生成，请勿手工编辑。 -->')
  L.push('<!-- 校验：`node scripts/gen-docs-index.mjs --check` -->')
  L.push('')
  L.push('### 🗂️ docs/ 目录自动清单')
  L.push('')
  L.push(
    `> 统计：**${data.total}** 个文档文件（.md/.yaml）；其中 **${data.totalUntracked.length}** 个尚未纳入 git 跟踪。`,
  )
  // Local date (Asia/Shanghai deploy context); UTC slice showed the previous
  // day during 00:00-08:00 local time and looked like drift (2026-12-12 audit).
  const now = new Date()
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  L.push('> 生成日期：' + localDate)
  L.push('')
  L.push('#### 根目录文档（docs/*.md）')
  L.push('')
  for (const f of data.rootFiles) {
    const mark = data.rootUntracked.includes(f) ? ' ⚠️未跟踪' : ''
    L.push(`- \`${f}\`${mark}`)
  }
  L.push('')
  L.push('#### 子目录')
  L.push('')
  for (const d of data.dirs) {
    const info = data.byDir[d]
    const note = DIR_NOTES[d] ? ` — ${DIR_NOTES[d]}` : ''
    const untracked = info.untracked.length
    const badge = untracked ? `（${untracked} 个未跟踪）` : ''
    // 计数口径必须与下面列出的条目一致（清单含 .md 与 .yaml），
    // 否则会出现「标称 N 篇却列出 N+1 个文件」的自相矛盾。
    L.push(`- **\`${d}/\`**${note} — ${info.files.length} 篇${badge}`)
    if (COLLAPSE_DIRS.has(d)) {
      L.push(`  - 过程/报告流水账，按文件名与日期索引，不逐条展开（共 ${info.files.length} 个文件）`)
    } else {
      for (const f of info.files) {
        const mark = untracked && info.untracked.includes(f) ? ' ⚠️未跟踪' : ''
        L.push(`  - \`${f}\`${mark}`)
      }
    }
  }
  L.push('')
  return L.join('\n')
}

function main() {
  const args = process.argv.slice(2)
  const data = collect()

  const block = renderBlock(data)

  // --check 是**硬门禁**：必须优先于 --json / --write 判断，
  // 否则 `--check --json` 会先走 JSON 分支直接 return，
  // 退出码恒为 0 → CI 拿到的是「假绿」（T1140 收口）。
  if (args.includes('--check')) {
    if (!fs.existsSync(INDEX_MD)) {
      console.error('✗ docs/INDEX.md 不存在')
      process.exit(1)
    }
    const cur = fs.readFileSync(INDEX_MD, 'utf8')
    const s = cur.indexOf(START)
    const e = cur.indexOf(END)
    if (s === -1 || e === -1) {
      console.error('✗ docs/INDEX.md 缺少 AUTO-DOCS-INDEX 标记区块')
      process.exit(1)
    }
    const existing = cur.slice(s + START.length, e).trim()
    // 比较时忽略生成日期这一行（每天都会变）
    const norm = (t) => t.replace(/^> 生成日期：.*$/m, '').replace(/\s+$/gm, '').trim()
    if (norm(existing) === norm(block)) {
      console.log('✓ docs/INDEX.md 自动区块与磁盘现状一致')
      return
    }
    console.error('✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write')
    process.exit(1)
  }

  // --json 放在 --check 之后：保证 --check 永远是硬门禁（退出码非零即失败）
  if (args.includes('--json')) {
    console.log(JSON.stringify(data, null, 2))
    return
  }

  if (args.includes('--write')) {
    let cur = fs.readFileSync(INDEX_MD, 'utf8')
    const s = cur.indexOf(START)
    const e = cur.indexOf(END)
    if (s === -1 || e === -1) {
      console.error('✗ docs/INDEX.md 缺少 AUTO-DOCS-INDEX 标记区块，无法写入')
      process.exit(1)
    }
    const next = cur.slice(0, s + START.length) + '\n' + block + '\n' + cur.slice(e)
    fs.writeFileSync(INDEX_MD, next)
    console.log(`✓ 已更新 ${path.relative(ROOT, INDEX_MD)}（${data.total} 个文件）`)
    return
  }

  console.log(block)
}

main()
