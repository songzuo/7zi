#!/usr/bin/env node
/**
 * 从 CI-GATE-REGISTRY.json 生成 CI-GATE-REGISTRY.md
 *
 * 以 JSON 为唯一事实源（SSOT），反向生成人类可读台账。
 * 之前手写的 markdown 与真实 workflow 有多处漂移（条目数 43 vs 实际 38、
 * 行号重复、注释行被误计为真实门禁），故改为脚本生成，杜绝人工誊抄失真。
 */
const fs = require('fs')
const path = require('path')

const WORKSPACE_ROOT = path.join(__dirname, '..', '..')
const JSON_FILE = path.join(WORKSPACE_ROOT, 'CI-GATE-REGISTRY.json')
const MD_FILE = path.join(WORKSPACE_ROOT, 'CI-GATE-REGISTRY.md')

const CATEGORY_LABEL = {
  'unit-tests': 'Unit Tests',
  'e2e-tests': 'E2E Tests',
  'code-quality': 'Code Quality (Lint)',
  'performance-audit': 'Performance Audit',
  'performance-budget': 'Performance Budget',
  'security-audit': 'Security Audit',
  'dependency-scan': 'Dependency Scan',
  'secret-scan': 'Secret Scan',
  'code-scan': 'Code Scan',
  other: 'Other',
}

function esc(s) {
  return String(s == null ? '' : s).replace(/\|/g, '\\|')
}

/**
 * 渲染对齐的 Markdown 表格。
 * Prettier 会把表格各列按「本列最宽单元格」对齐（CJK 字符显示宽度按 2 计），
 * 这里按同样规则直接生成，产出即 prettier-clean，无需二次格式化。
 */
function table(headers, rows) {
  const displayWidth = s => {
    let w = 0
    for (const ch of String(s)) {
      const code = ch.codePointAt(0)
      const wide =
        (code >= 0x1100 && code <= 0x115f) ||
        (code >= 0x2e80 && code <= 0xa4cf) ||
        (code >= 0xac00 && code <= 0xd7a3) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xfe30 && code <= 0xfe6f) ||
        (code >= 0xff00 && code <= 0xff60) ||
        (code >= 0xffe0 && code <= 0xffe6)
      w += wide ? 2 : 1
    }
    return w
  }
  const pad = (s, width) => s + ' '.repeat(Math.max(0, width - displayWidth(s)))

  // Prettier 规定表格每列最小宽度为 3（分隔行至少 '---'）
  const widths = headers.map((h, i) =>
    Math.max(3, displayWidth(h), ...rows.map(r => displayWidth(r[i])))
  )

  const line = cells => '| ' + cells.map((c, i) => pad(c, widths[i])).join(' | ') + ' |'
  const sep = '| ' + widths.map(w => '-'.repeat(w)).join(' | ') + ' |'

  return [line(headers), sep, ...rows.map(line)].join('\n')
}

function main() {
  const registry = JSON.parse(fs.readFileSync(JSON_FILE, 'utf-8'))
  const rootFiles = []
  const frontendFiles = []

  for (const [wf, entries] of Object.entries(registry)) {
    if (wf.startsWith('7zi-frontend/')) frontendFiles.push([wf, entries])
    else rootFiles.push([wf, entries])
  }
  rootFiles.sort((a, b) => a[0].localeCompare(b[0]))
  frontendFiles.sort((a, b) => a[0].localeCompare(b[0]))

  const out = []
  out.push('# CI-GATE-REGISTRY.md')
  out.push('')
  out.push('> 本文件由 `scripts/ci/generate-registry-md.cjs` 从 `CI-GATE-REGISTRY.json` 自动生成，')
  out.push(
    '> 请勿手工编辑。JSON 由 `scripts/ci/generate-registry.cjs` 从 `.github/workflows/` 实际解析得出。'
  )
  out.push('> 校验：`node scripts/ci/gate-registry-check.cjs`')
  out.push('')
  out.push('## 1. 根仓 Workflow `continue-on-error` 明细')
  out.push('')

  for (const [wf, entries] of rootFiles) {
    out.push(`### ${wf}（${entries.length} 处）`)
    out.push('')
    out.push(
      table(
        ['#', 'Line', 'Job', 'Step', 'Command', 'Category'],
        entries.map((e, i) => [
          String(i + 1),
          String(e.line),
          esc(e.job),
          esc(e.step),
          '`' + esc(e.command) + '`',
          CATEGORY_LABEL[e.category] || e.category,
        ])
      )
    )
    out.push('')
  }

  out.push('## 2. 7zi-frontend 子仓 Workflow `continue-on-error` 明细')
  out.push('')
  for (const [wf, entries] of frontendFiles) {
    const short = wf.slice('7zi-frontend/'.length)
    out.push(`### ${short}（${entries.length} 处）`)
    out.push('')
    out.push(
      table(
        ['#', 'Line', 'Job', 'Step', 'Command', 'Category'],
        entries.map((e, i) => [
          String(i + 1),
          String(e.line),
          esc(e.job),
          esc(e.step),
          '`' + esc(e.command) + '`',
          CATEGORY_LABEL[e.category] || e.category,
        ])
      )
    )
    out.push('')
  }

  // 汇总
  const all = Object.values(registry).flat()
  const byCat = {}
  for (const e of all) {
    byCat[e.category] = (byCat[e.category] || 0) + 1
  }
  out.push('## 3. 汇总')
  out.push('')
  out.push(
    `总计 \`continue-on-error\`：**${all.length} 处**（覆盖 ${Object.keys(registry).length} 个 workflow 文件）`
  )
  out.push('')
  out.push(
    table(
      ['Category', 'Count'],
      Object.entries(byCat)
        .sort((a, b) => b[1] - a[1])
        .map(([cat, n]) => [CATEGORY_LABEL[cat] || cat, String(n)])
    )
  )
  out.push('')
  out.push('> 说明：统计口径为**去掉注释行后**的真实 `continue-on-error: true` 步骤。')
  out.push(
    '> workflow 中大量注释在解释「为何此处软门禁」，其文本含 `continue-on-error` 字样但并非门禁步骤，已排除。'
  )
  out.push('')
  out.push('## 4. 治理路线')
  out.push('')
  out.push('1. 台账（本文件）由脚本生成，杜绝人工誊抄漂移。')
  out.push('2. `scripts/ci/gate-registry-check.cjs` 在 CI 中校验台账与 workflow 实际状态一致。')
  out.push('3. 收紧需逐项评估：把软门禁改硬会让流水线立即转红，须经主人批准后逐条进行。')

  // 末尾不额外 push 空串：join 已产出换行，再补 '\n' 会多出一个空行，
  // 导致 prettier --check 判定格式不符。
  fs.writeFileSync(MD_FILE, out.join('\n') + '\n')
  console.log(
    `Written ${MD_FILE} (${all.length} entries across ${Object.keys(registry).length} workflows)`
  )
}

main()
