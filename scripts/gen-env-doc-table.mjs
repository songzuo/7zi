#!/usr/bin/env node
/**
 * gen-env-doc-table.mjs — 由 scripts/env-catalog.mjs 生成环境变量总表
 *
 * 用法：
 *   node scripts/gen-env-doc-table.mjs            # 打印生成的表格（预览，不落盘）
 *   node scripts/gen-env-doc-table.mjs --write    # 写入 docs/ENVIRONMENT-VARIABLES.md 的标记区块
 *   node scripts/gen-env-doc-table.mjs --check    # 校验文档区块是否与 catalog 同步（漂移则 exit 1）
 *   node scripts/gen-env-doc-table.mjs --json     # 输出统计 JSON
 *   node scripts/gen-env-doc-table.mjs --check --doc <path>  # 校验指定文档（默认 docs/ENVIRONMENT-VARIABLES.md）
 *
 * 设计要点：
 * - 单一事实来源是 scripts/env-catalog.mjs 的 GROUPS（只读，不修改）。
 * - 自动区块用 HTML 注释标记包裹：
 *     <!-- ENV_CATALOG_TABLE_START --> ... <!-- ENV_CATALOG_TABLE_END -->
 *   手工维护的正文（概述/开发配置/生产配置/FAQ 等）不会被脚本覆盖。
 * - 表格单元格内的管道符、反斜杠、换行会被转义，避免破坏 Markdown 表格结构。
 *
 * 铁律提醒：同步只快进、未提交改动不丢、不 commit / push / reset / clean。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { GROUPS } from './env-catalog.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '..')
export const DOC_PATH = path.join(ROOT, 'docs', 'ENVIRONMENT-VARIABLES.md')
export const START = '<!-- ENV_CATALOG_TABLE_START -->'
export const END = '<!-- ENV_CATALOG_TABLE_END -->'

/** catalog 的 level → 文档展示标签 */
export const LEVEL_LABELS = {
  required: 'required（必填）',
  recommended: 'recommended（推荐）',
  optional: 'optional（可选）',
  dev: 'dev（仅开发）',
}

/**
 * 转义 Markdown 表格单元格内容。
 * - 反斜杠优先转义（否则后续转义的 \| 会被二次转义）
 * - 管道符 → \|（表格分隔符）
 * - 换行/回车/制表符 → 单空格（表格单元格必须单行）
 * - 去掉首尾空白
 */
export function escapeCell(value) {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r\n|\r|\n|\t/g, ' ')
    .trim()
}

/** level → 展示标签（未知 level 原样输出） */
export function levelLabel(level) {
  return LEVEL_LABELS[level] ?? String(level ?? '')
}

/**
 * 渲染完整表格区块（纯函数，可单测）。
 * 结构：每个分组一个「#### 分组标题」小节 + 可选说明 + 表格。
 */
export function renderTable(groups = GROUPS) {
  const L = []
  for (const group of groups) {
    L.push(`#### ${group.title}`)
    L.push('')
    if (group.note) {
      L.push(`> ${group.note}`)
      L.push('')
    }
    L.push('| 变量名 | 说明 | 类型 | 默认值 |')
    L.push('| --- | --- | --- | --- |')
    for (const entry of group.entries ?? []) {
      const [name, desc, level, example] = entry
      L.push(
        `| \`${escapeCell(name)}\` | ${escapeCell(desc)} | ${escapeCell(levelLabel(level))} | ${escapeCell(example)} |`,
      )
    }
    L.push('')
  }
  return L.join('\n').replace(/\s+$/, '') + '\n'
}

/** 统计信息 */
export function stats(groups = GROUPS) {
  const variables = groups.flatMap((g) => g.entries ?? [])
  return {
    groups: groups.length,
    variables: variables.length,
    byLevel: variables.reduce((acc, e) => {
      const k = e[2] ?? 'unknown'
      acc[k] = (acc[k] ?? 0) + 1
      return acc
    }, {}),
  }
}

/** 取出文档中标记区块的原始内容（不含标记本身）；不存在返回 null */
export function extractBlock(docText) {
  const s = docText.indexOf(START)
  const e = docText.indexOf(END)
  if (s === -1 || e === -1 || e < s) return null
  return docText.slice(s + START.length, e)
}

/** 归一化（忽略首尾空白差异，宽松比较） */
export function normalize(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
}

/**
 * 把生成的表格写回文档。
 * - 标记区块已存在 → 原地替换
 * - 标记区块不存在 → 在「## 💻 开发环境配置」之前插入整节（含标题与标记）
 */
export function writeDoc(docText, table) {
  const section = [
    '## 📚 变量总表（由 scripts/gen-env-doc-table.mjs 生成，勿手改）',
    '',
    '> 本区块由 `node scripts/gen-env-doc-table.mjs --write` 自动生成，请勿手工编辑。',
    '> 校验：`node scripts/gen-env-doc-table.mjs --check`',
    '> 单一事实来源：`scripts/env-catalog.mjs`（GROUPS）。',
    '> 如需新增/修改环境变量，请先改 `scripts/env-catalog.mjs`，再重跑生成脚本。',
    '> 「默认值」列取自 catalog 的示例值字段（占位符，非真实密钥）。',
    '',
    START,
    '',
    table.replace(/\s+$/, ''),
    '',
    END,
    '',
  ].join('\n')

  const s = docText.indexOf(START)
  const e = docText.indexOf(END)
  if (s !== -1 && e !== -1 && e > s) {
    return docText.slice(0, s + START.length) + '\n\n' + table.replace(/\s+$/, '') + '\n\n' + docText.slice(e)
  }

  const anchor = docText.indexOf('## 💻 开发环境配置')
  if (anchor === -1) {
    return docText.replace(/\s*$/, '\n\n') + section
  }
  return docText.slice(0, anchor) + section + '\n' + docText.slice(anchor)
}

function main() {
  const args = process.argv.slice(2)
  const table = renderTable(GROUPS)
  const st = stats(GROUPS)

  // --doc <path> 覆盖目标文档路径（便于对临时副本做校验/写入测试）
  const docIdx = args.indexOf('--doc')
  const targetDoc = docIdx !== -1 && args[docIdx + 1] ? path.resolve(ROOT, args[docIdx + 1]) : DOC_PATH

  if (args.includes('--json')) {
    console.log(JSON.stringify(st, null, 2))
    return
  }

  if (args.includes('--check')) {
    if (!fs.existsSync(targetDoc)) {
      console.error('✗ docs/ENVIRONMENT-VARIABLES.md 不存在')
      process.exit(1)
    }
    const cur = fs.readFileSync(targetDoc, "utf8")
    const existing = extractBlock(cur)
    if (existing === null) {
      console.error('✗ docs/ENVIRONMENT-VARIABLES.md 缺少 ENV_CATALOG_TABLE 标记区块')
      process.exit(1)
    }
    if (normalize(existing) === normalize(table)) {
      console.log(`✓ docs/ENVIRONMENT-VARIABLES.md 变量总表与 env-catalog 一致（${st.variables} 个变量 / ${st.groups} 组）`)
      return
    }
    console.error('✗ docs/ENVIRONMENT-VARIABLES.md 变量总表已漂移，请运行：node scripts/gen-env-doc-table.mjs --write')
    console.error(`  期望 ${st.variables} 个变量 / ${st.groups} 组`)
    // 打印首个差异行，便于定位
    const exp = normalize(table).split('\n')
    const act = normalize(existing).split('\n')
    const max = Math.max(exp.length, act.length)
    let shown = 0
    for (let i = 0; i < max && shown < 10; i++) {
      if (exp[i] !== act[i]) {
        console.error(`  行 ${i + 1}：期望「${exp[i] ?? ''}」实际「${act[i] ?? ''}」`)
        shown++
      }
    }
    process.exit(1)
  }

  if (args.includes('--write')) {
    if (!fs.existsSync(targetDoc)) {
      console.error('✗ docs/ENVIRONMENT-VARIABLES.md 不存在')
      process.exit(1)
    }
    const cur = fs.readFileSync(targetDoc, "utf8")
    fs.writeFileSync(targetDoc, writeDoc(cur, table))
    console.log(`✓ 已更新 ${path.relative(ROOT, targetDoc)}（${st.variables} 个变量 / ${st.groups} 组）`)
    return
  }

  console.log(table)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main()
}
