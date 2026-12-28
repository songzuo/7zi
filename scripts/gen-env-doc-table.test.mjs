/**
 * T987 新增测试：scripts/gen-env-doc-table.mjs（环境变量总表生成/校验脚本）
 *
 * 选取理由（子代理 T987）：
 *  - docs/ENVIRONMENT-VARIABLES.md 长期只有约 30 个变量，与 scripts/env-catalog.mjs
 *    登记的全部变量严重脱节；本脚本负责把两者对齐并提供可复现的 --check 卡口。
 *  - 被测模块为纯函数（renderTable / escapeCell / extractBlock / writeDoc）+ 一层
 *    CLI 副作用（--check / --write），可在临时目录隔离验证。
 *
 * 运行：npx vitest run scripts/gen-env-doc-table.test.mjs
 * 零新增依赖：仅 node:fs / node:os / node:path / node:child_process。
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { GROUPS } from './env-catalog.mjs'
import {
  renderTable,
  escapeCell,
  levelLabel,
  stats,
  extractBlock,
  writeDoc,
  normalize,
  START,
  END,
  ROOT,
  DOC_PATH,
} from './gen-env-doc-table.mjs'

const SCRIPT = path.join(ROOT, 'scripts', 'gen-env-doc-table.mjs')
const ALL_NAMES = GROUPS.flatMap((g) => g.entries.map((e) => e[0]))
// 期望口径从 catalog 动态派生，避免硬编码变量数/组数随 catalog 演进而漂移
const EXPECTED_VARIABLES = ALL_NAMES.length
const EXPECTED_GROUPS = GROUPS.length

describe('gen-env-doc-table: 渲染', () => {
  it('渲染结果包含 catalog 中全部变量名', () => {
    const table = renderTable(GROUPS)
    expect(ALL_NAMES.length).toBe(EXPECTED_VARIABLES)
    // 渲染出的数据行数须与 catalog 登记的变量数一致（不多不少）
    const renderedRows = table.split('\n').filter((l) => l.startsWith('| `'))
    expect(renderedRows.length).toBe(EXPECTED_VARIABLES)
    const missing = ALL_NAMES.filter((n) => !table.includes('`' + n + '`'))
    expect(missing).toEqual([])
  })

  it('包含关键变量 HEALTH_MEMORY_LIMIT_MB / HEALTH_PROBE_TIMEOUT_MS / WORKFLOW_API_URL / JWT_SECRET', () => {
    const table = renderTable(GROUPS)
    for (const name of [
      'HEALTH_MEMORY_LIMIT_MB',
      'HEALTH_PROBE_TIMEOUT_MS',
      'WORKFLOW_API_URL',
      'JWT_SECRET',
    ]) {
      expect(table).toContain('`' + name + '`')
    }
  })

  it('按组输出标题、note 与四列表头（变量名 | 说明 | 类型 | 默认值）', () => {
    const table = renderTable(GROUPS)
    expect(table).toContain('| 变量名 | 说明 | 类型 | 默认值 |')
    expect(table).toContain('| --- | --- | --- | --- |')
    for (const g of GROUPS) {
      expect(table).toContain(`#### ${g.title}`)
      if (g.note) expect(table).toContain(`> ${g.note}`)
    }
  })

  it('统计：组数与变量数均与 catalog 一致', () => {
    const st = stats(GROUPS)
    expect(st.groups).toBe(GROUPS.length)
    expect(st.groups).toBe(EXPECTED_GROUPS)
    expect(st.variables).toBe(EXPECTED_VARIABLES)
  })

  it('level 标签映射为可读中文，未知 level 原样输出', () => {
    expect(levelLabel('required')).toContain('required')
    expect(levelLabel('required')).toContain('必填')
    expect(levelLabel('weird')).toBe('weird')
    expect(levelLabel(undefined)).toBe('')
  })
})

describe('gen-env-doc-table: 转义', () => {
  it('管道符被转义为 \\| ，不会破坏表格列', () => {
    expect(escapeCell('development | test | production')).toBe('development \\| test \\| production')
  })

  it('反斜杠先转义，避免二次转义', () => {
    expect(escapeCell('a\\b')).toBe('a\\\\b')
    expect(escapeCell('a\\|b')).toBe('a\\\\\\|b')
  })

  it('换行 / 回车 / 制表符折叠为单空格并去首尾空白', () => {
    expect(escapeCell('a\nb')).toBe('a b')
    expect(escapeCell('a\r\nb')).toBe('a b')
    expect(escapeCell('a\tb')).toBe('a b')
    expect(escapeCell('  x  ')).toBe('x')
  })

  it('null / undefined 渲染为空串', () => {
    expect(escapeCell(null)).toBe('')
    expect(escapeCell(undefined)).toBe('')
  })

  it('含管道符的说明在渲染表格中仍保持四列', () => {
    const groups = [
      {
        title: 'T',
        entries: [['A_B', 'x | y', 'optional', 'v']],
      },
    ]
    const table = renderTable(groups)
    const row = table.split('\n').find((l) => l.startsWith('| `A_B`'))
    expect(row).toBe('| `A_B` | x \\| y | optional（可选） | v |')
    // 未转义的管道符会把行切成 6 段；转义后按未转义管道符切分仍是 4 段
    expect(row.split(/(?<!\\)\|/).length).toBe(6) // 4 列 + 首尾两个空段
  })
})

describe('gen-env-doc-table: 文档区块读写', () => {
  it('extractBlock 能取出标记区块内容；缺标记返回 null', () => {
    const doc = `前言\n${START}\n内容\n${END}\n后记`
    expect(extractBlock(doc)?.trim()).toBe('内容')
    expect(extractBlock('没有任何标记')).toBeNull()
  })

  it('writeDoc 在标记区块已存在时原地替换，不动区块外内容', () => {
    const doc = `头部\n${START}\n旧内容\n${END}\n尾部`
    const out = writeDoc(doc, '新内容')
    expect(out).toContain('头部')
    expect(out).toContain('尾部')
    expect(out).toContain('新内容')
    expect(out).not.toContain('旧内容')
    expect(out.indexOf('头部')).toBeLessThan(out.indexOf(START))
    expect(out.indexOf(END)).toBeLessThan(out.indexOf('尾部'))
  })

  it('writeDoc 在无标记区块时插入新节，且保留原有章节', () => {
    const doc = '# 标题\n\n## 💻 开发环境配置\n\n原有内容\n'
    const out = writeDoc(doc, '表格内容')
    expect(out).toContain('原有内容')
    expect(out).toContain('## 💻 开发环境配置')
    expect(out).toContain(START)
    expect(out).toContain(END)
    expect(out).toContain('表格内容')
    expect(out.indexOf(START)).toBeLessThan(out.indexOf('## 💻 开发环境配置'))
  })

  it('normalize 忽略首尾空白差异', () => {
    expect(normalize('  a\nb  ')).toBe('a\nb')
  })
})

describe('gen-env-doc-table: CLI', () => {
  let tmpDir
  let tmpDoc

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't987-envdoc-'))
    tmpDoc = path.join(tmpDir, 'ENVIRONMENT-VARIABLES.md')
  })

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('--check 对已同步文档退出码为 0', () => {
    const cur = fs.readFileSync(DOC_PATH, 'utf8')
    fs.writeFileSync(tmpDoc, cur)
    const out = execFileSync('node', [SCRIPT, '--check', '--doc', tmpDoc], { encoding: 'utf8' })
    expect(out).toContain('一致')
  })

  it('--check 对过期文档退出码非 0 并提示漂移', () => {
    fs.writeFileSync(tmpDoc, `# 标题\n\n${START}\n过期内容\n${END}\n`)
    let code = 0
    let stderr = ''
    try {
      execFileSync('node', [SCRIPT, '--check', '--doc', tmpDoc], {
        encoding: 'utf8',
        stdio: 'pipe',
      })
    } catch (err) {
      code = err.status ?? 1
      stderr = String(err.stderr ?? '')
    }
    expect(code).not.toBe(0)
    expect(stderr).toContain('漂移')
  })

  it('--check 对缺少标记区块的文档退出码非 0', () => {
    fs.writeFileSync(tmpDoc, '# 标题\n\n没有标记区块\n')
    let code = 0
    try {
      execFileSync('node', [SCRIPT, '--check', '--doc', tmpDoc], { encoding: 'utf8', stdio: 'pipe' })
    } catch (err) {
      code = err.status ?? 1
    }
    expect(code).not.toBe(0)
  })

  it('--write 能把表格写进临时副本，随后 --check 通过', () => {
    const fresh = path.join(tmpDir, 'fresh.md')
    fs.writeFileSync(fresh, '# 标题\n\n## 💻 开发环境配置\n\n原有内容\n')
    execFileSync('node', [SCRIPT, '--write', '--doc', fresh], { encoding: 'utf8' })
    const out = execFileSync('node', [SCRIPT, '--check', '--doc', fresh], { encoding: 'utf8' })
    expect(out).toContain('一致')
    const doc = fs.readFileSync(fresh, 'utf8')
    expect(doc).toContain('原有内容')
    expect(doc).toContain(START)
    expect(doc).toContain(END)
  })

  it('真实文档 CLI --check 退出码为 0', () => {
    let code = 0
    try {
      execFileSync('node', [SCRIPT, '--check'], { encoding: 'utf8', stdio: 'pipe' })
    } catch (err) {
      code = err.status ?? 1
    }
    expect(code).toBe(0)
  })

  it('真实文档包含生成的区块且与 catalog 一致', () => {
    const doc = fs.readFileSync(DOC_PATH, 'utf8')
    const block = extractBlock(doc)
    expect(block).not.toBeNull()
    expect(normalize(block)).toBe(normalize(renderTable(GROUPS)))
  })

  it('真实文档保留了原有章节标题', () => {
    const doc = fs.readFileSync(DOC_PATH, 'utf8')
    for (const heading of [
      '## 📋 目录',
      '## 📖 概述',
      '## 🔧 环境变量类型',
      '## 💻 开发环境配置',
      '## 🏗️ 生产环境配置',
      '## 🔄 CI/CD 配置',
      '## 🔒 安全最佳实践',
      '## ❓ 常见问题',
      '## 📚 相关文档',
    ]) {
      expect(doc).toContain(heading)
    }
  })

  it('--json 输出统计', () => {
    const out = execFileSync('node', [SCRIPT, '--json'], { encoding: 'utf8' })
    const st = JSON.parse(out)
    expect(st.variables).toBe(EXPECTED_VARIABLES)
    expect(st.groups).toBe(EXPECTED_GROUPS)
  })
})
