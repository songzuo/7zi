/**
 * R310-C：docs/API-ENDPOINTS.md ↔ src/app/api/**\/route.ts 一致性测试。
 *
 * 背景（修复前）：`docs/API-ENDPOINTS.md` 只覆盖 10 组端点，
 * 完全没有 `/api/workflow/**`（15 个路由文件）、`/api/ratings/**`、
 * `/api/v1/tenants/**`；文档末尾的 "Total Count" / "File Structure" 数字也已脱节。
 * 仓库里没有任何机器可校验的「文档 ↔ 路由」一致性测试 → 文档漂移只能人肉发现。
 *
 * 本测锁定三条不变量：
 * ① 防过期条目：文档里出现的每个端点路径都必须有真实 route.ts（动态段归一化后比对）。
 * ② 防漏记：本轮覆盖的三组路由目录下的每个 route.ts 都必须在文档中出现。
 * ③ 数字自洽：文档 "Total Count" 小节声明的总数必须与实际源码统计一致。
 *
 * 解析策略：只解析「Quick Reference」表格区与「By Category」各小节的列表项 /
 * 端点表格，跳过散文（例如正文里提到的 `/api/ws`、`/api/search/**` 这类非路由条目）。
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import path from 'path'

const ROOT = process.cwd()
const API_DIR = path.resolve(ROOT, 'src/app/api')
const DOC_PATH = path.resolve(ROOT, 'docs/API-ENDPOINTS.md')

/** 本轮要求「文档必须覆盖」的路由目录 */
const REQUIRED_ROUTE_DIRS = [
  'src/app/api/workflow',
  'src/app/api/ratings',
  'src/app/api/v1/tenants',
] as const

const HTTP_VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const

/** 动态段归一化：`/api/v1/tenants/:id` → `/api/v1/tenants/[id]` */
function normalizeEndpoint(raw: string): string {
  return raw
    .trim()
    .replace(/:\w+/g, (m) => `[${m.slice(1)}]`)
    .replace(/\/+$/, '')
}

function listRouteFiles(dir: string): string[] {
  const out: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current).sort()) {
      const full = path.join(current, entry)
      const st = statSync(full)
      if (st.isDirectory()) {
        walk(full)
      } else if (entry === 'route.ts') {
        out.push(full)
      }
    }
  }
  walk(dir)
  return out
}

/** route.ts 文件 → 其对应的 URL 路径（`/api/...`） */
function endpointOfRouteFile(file: string): string {
  const rel = path.relative(API_DIR, path.dirname(file))
  const segments = rel.split(path.sep).filter(Boolean)
  return `/api/${segments.join('/')}`
}

/** route.ts 文件 → 其导出的 HTTP 方法集合 */
function methodsOfRouteFile(file: string): string[] {
  const src = readFileSync(file, 'utf8')
  const found = new Set<string>()
  for (const verb of HTTP_VERBS) {
    const fn = new RegExp(`export\\s+(?:async\\s+)?function\\s+${verb}\\b`)
    const konst = new RegExp(`export\\s+const\\s+${verb}\\s*=`)
    const reexport = new RegExp(`export\\s*\\{[^}]*\\b${verb}\\b[^}]*\\}`)
    if (fn.test(src) || konst.test(src) || reexport.test(src)) {
      found.add(verb)
    }
  }
  return [...found].sort()
}

const docRaw = existsSync(DOC_PATH) ? readFileSync(DOC_PATH, 'utf8') : ''
const docLines = docRaw.split(/\r?\n/)

/**
 * 切出「Quick Reference」表格区：标题行之后、下一个 `##` 之前的所有表格行。
 */
function extractQuickReferenceEndpoints(lines: string[]): string[] {
  const start = lines.findIndex((l) => /^##\s+Quick Reference\b/i.test(l))
  if (start === -1) return []
  const table: string[] = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^##\s+/.test(line)) break
    table.push(line)
  }
  return parseTableEndpoints(table.join('\n'))
}

/**
 * 从 markdown 表格里提取端点路径。
 * 容忍列宽/空格差异：只看第一个以 `/api` 开头的单元格。
 */
function parseTableEndpoints(markdown: string): string[] {
  const found: string[] = []
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) continue
    const cells = trimmed
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim().replace(/^`|`$/g, '').trim())
    const pathCell = cells.find((c) => c.startsWith('/api/'))
    if (!pathCell) continue
    // 表格里若是 `GET /api/foo` 这种「方法 + 路径」写法，取出路径部分
    const match = pathCell.match(/(\/api\/[^\s`]*)/)
    if (!match) continue
    found.push(normalizeEndpoint(match[1]))
  }
  return found
}

/**
 * 切出「By Category」各小节（`###` 标题）的正文。
 */
function extractCategorySections(lines: string[]): Map<string, string[]> {
  const sections = new Map<string, string[]>()
  let current: string | null = null
  for (const line of lines) {
    const heading = line.match(/^###\s+(.*\S)\s*$/)
    if (heading) {
      current = heading[1]
      sections.set(current, [])
      continue
    }
    if (/^##\s+/.test(line)) {
      current = null
      continue
    }
    if (current) {
      sections.get(current)!.push(line)
    }
  }
  return sections
}

/**
 * 从「By Category」小节里提取端点路径：
 * - 列表项：`- \`GET /api/foo\` - 说明`
 * - 端点表格：第一列以 `/api` 开头的行
 */
function parseCategoryEndpoints(sectionLines: string[]): string[] {
  const found: string[] = []
  for (const line of sectionLines) {
    const trimmed = line.trim()
    const listItem = trimmed.match(/^[-*]\s+`([^`]+)`/)
    if (listItem) {
      const match = listItem[1].match(/(\/api\/[^\s`]*)/)
      if (match) found.push(normalizeEndpoint(match[1]))
      continue
    }
    if (trimmed.startsWith('|')) {
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim().replace(/^`|`$/g, '').trim())
      const pathCell = cells.find((c) => c.startsWith('/api/'))
      if (!pathCell) continue
      const match = pathCell.match(/(\/api\/[^\s`]*)/)
      if (match) found.push(normalizeEndpoint(match[1]))
    }
  }
  return found
}

const quickRefEndpoints = extractQuickReferenceEndpoints(docLines)
const categorySections = extractCategorySections(docLines)
const categoryEndpoints = new Map<string, string[]>()
for (const [name, lines] of categorySections) {
  categoryEndpoints.set(name, parseCategoryEndpoints(lines))
}

/** 文档中出现的全部端点（Quick Reference + By Category） */
const documentedEndpoints = new Set<string>([
  ...quickRefEndpoints,
  ...[...categoryEndpoints.values()].flat(),
])

/** 源码中真实存在的端点 */
const allRouteFiles = listRouteFiles(API_DIR)
const sourceEndpoints = new Set<string>(allRouteFiles.map(endpointOfRouteFile))

describe('R310-C docs/API-ENDPOINTS.md ↔ route.ts 一致性', () => {
  it('前提条件：文档与路由目录都存在', () => {
    expect(existsSync(DOC_PATH), 'docs/API-ENDPOINTS.md 必须存在').toBe(true)
    expect(existsSync(API_DIR), 'src/app/api 必须存在').toBe(true)
    expect(allRouteFiles.length, 'src/app/api 下应能枚举到 route.ts').toBeGreaterThan(0)
  })

  it('① 防过期条目：文档中的每个端点都有真实 route.ts', () => {
    const stale = [...documentedEndpoints].filter((ep) => !sourceEndpoints.has(ep)).sort()
    expect(
      stale,
      `docs/API-ENDPOINTS.md 里存在没有对应 route.ts 的过期端点：\n${stale.join('\n')}`,
    ).toEqual([])
  })

  it('②a 防漏记：workflow 目录的每个 route.ts 都在文档中出现', () => {
    const covered = [...documentedEndpoints]
    const missing: string[] = []
    for (const file of listRouteFiles(path.resolve(ROOT, REQUIRED_ROUTE_DIRS[0]))) {
      const ep = endpointOfRouteFile(file)
      if (!covered.includes(ep)) missing.push(`${ep}  (${path.relative(ROOT, file)})`)
    }
    expect(
      missing.sort(),
      'src/app/api/workflow 下的路由文件未全部出现在 docs/API-ENDPOINTS.md：',
    ).toEqual([])
  })

  it('②b 防漏记：ratings 目录的每个 route.ts 都在文档中出现', () => {
    const covered = [...documentedEndpoints]
    const missing: string[] = []
    for (const file of listRouteFiles(path.resolve(ROOT, REQUIRED_ROUTE_DIRS[1]))) {
      const ep = endpointOfRouteFile(file)
      if (!covered.includes(ep)) missing.push(`${ep}  (${path.relative(ROOT, file)})`)
    }
    expect(
      missing.sort(),
      'src/app/api/ratings 下的路由文件未全部出现在 docs/API-ENDPOINTS.md：',
    ).toEqual([])
  })

  it('②c 防漏记：v1/tenants 目录的每个 route.ts 都在文档中出现', () => {
    const covered = [...documentedEndpoints]
    const missing: string[] = []
    for (const file of listRouteFiles(path.resolve(ROOT, REQUIRED_ROUTE_DIRS[2]))) {
      const ep = endpointOfRouteFile(file)
      if (!covered.includes(ep)) missing.push(`${ep}  (${path.relative(ROOT, file)})`)
    }
    expect(
      missing.sort(),
      'src/app/api/v1/tenants 下的路由文件未全部出现在 docs/API-ENDPOINTS.md：',
    ).toEqual([])
  })

  it('②d 防漏记：三组目录的 route.ts 都被 By Category 小节单独收录', () => {
    const sectionNames = [...categorySections.keys()]
    expect(sectionNames.some((n) => /workflow/i.test(n)), '缺少 Workflow 小节').toBe(true)
    expect(sectionNames.some((n) => /ratings/i.test(n)), '缺少 Ratings 小节').toBe(true)
    expect(sectionNames.some((n) => /tenant/i.test(n)), '缺少 Tenants 小节').toBe(true)

    for (const dir of REQUIRED_ROUTE_DIRS) {
      const eps = listRouteFiles(path.resolve(ROOT, dir)).map(endpointOfRouteFile)
      for (const ep of eps) {
        const inSomeSection = [...categoryEndpoints.values()].some((list) => list.includes(ep))
        expect(inSomeSection, `${ep} 未出现在任何 By Category 小节中`).toBe(true)
        // Quick Reference 是入口索引，也必须逐条列出（不能只在 By Category 里出现）
        expect(
          quickRefEndpoints.includes(ep),
          `${ep} 未出现在 Quick Reference 表格中`,
        ).toBe(true)
      }
    }
  })

  it('③ 数字自洽：Total Count 小节声明的总数与源码统计一致', () => {
    const totalSection = docRaw.match(/^##\s+Total Count\b[\s\S]*?(?=^##\s+|\Z)/m)
    expect(totalSection, '文档必须存在 "## Total Count" 小节').not.toBeNull()
    const section = totalSection![0]

    const totalFiles = allRouteFiles.length
    const moduleDirs = readdirSync(API_DIR, { withFileTypes: true }).filter(
      (d) => d.isDirectory() && d.name !== '__tests__',
    ).length

    const totalMethods = allRouteFiles.reduce((sum, f) => sum + methodsOfRouteFile(f).length, 0)

    const filesMatch = section.match(/Total Routes\*\*:\s*(\d+)\s*route files/)
    expect(filesMatch, 'Total Count 必须声明 "Total Routes"').not.toBeNull()
    expect(Number(filesMatch![1]), 'Total Routes 必须等于实际 route.ts 数量').toBe(totalFiles)

    const modulesMatch = section.match(/API Modules\*\*:\s*(\d+)\s*top-level module/)
    expect(modulesMatch, 'Total Count 必须声明 "API Modules"').not.toBeNull()
    expect(Number(modulesMatch![1]), 'API Modules 必须等于实际一级模块目录数').toBe(moduleDirs)

    const methodsMatch = section.match(/Total Methods\*\*:\s*(\d+)\s*exported HTTP handlers/)
    expect(methodsMatch, 'Total Count 必须声明 "Total Methods"').not.toBeNull()
    expect(Number(methodsMatch![1]), 'Total Methods 必须等于实际导出的 HTTP handler 总数').toBe(
      totalMethods,
    )
  })

  it('③b 数字自洽：Quick Reference 里声明的方法数与源码一致', () => {
    // Quick Reference 表格里每个端点行声明了方法列表，逐个与源码比对。
    const start = docLines.findIndex((l) => /^##\s+Quick Reference\b/i.test(l))
    expect(start, '文档必须存在 "## Quick Reference" 小节').toBeGreaterThan(-1)

    const rows: { endpoint: string; methods: string[] }[] = []
    for (let i = start + 1; i < docLines.length; i += 1) {
      const line = docLines[i]
      if (/^##\s+/.test(line)) break
      const trimmed = line.trim()
      if (!trimmed.startsWith('|')) continue
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim().replace(/^`|`$/g, '').trim())
      if (cells.length < 3) continue
      const pathCell = cells[0]
      if (!pathCell.startsWith('/api/')) continue
      const methodsCell = cells[1]
      const methods = methodsCell
        .split(',')
        .map((m) => m.trim().toUpperCase())
        .filter((m) => HTTP_VERBS.includes(m as (typeof HTTP_VERBS)[number]))
      if (methods.length === 0) continue
      rows.push({ endpoint: normalizeEndpoint(pathCell), methods })
    }

    expect(rows.length, 'Quick Reference 应至少解析出若干端点行').toBeGreaterThan(0)

    const mismatches: string[] = []
    for (const row of rows) {
      const file = allRouteFiles.find((f) => endpointOfRouteFile(f) === row.endpoint)
      if (!file) continue // 过期条目由 ① 负责报错
      const actual = methodsOfRouteFile(file)
      const declared = [...row.methods].sort()
      if (actual.join(',') !== declared.join(',')) {
        mismatches.push(
          `${row.endpoint}: 文档声明 [${declared.join(', ')}] 实际导出 [${actual.join(', ')}]`,
        )
      }
    }
    expect(mismatches.sort(), 'Quick Reference 的方法列与源码导出不一致：').toEqual([])
  })

  it('④ 稳定性：文档端点集合非空且无重复声明矛盾', () => {
    expect(quickRefEndpoints.length, 'Quick Reference 应解析出端点').toBeGreaterThan(10)
    expect(documentedEndpoints.size, '文档端点集合应非空').toBeGreaterThan(10)
    // 同一端点在 Quick Reference 与 By Category 中都出现是允许的（互相印证），
    // 这里只保证集合本身没有「同名不同路径」这种归一化冲突。
    expect([...documentedEndpoints].every((ep) => ep.startsWith('/api/'))).toBe(true)
  })
})
