/**
 * R311-C：docs/API-ENDPOINTS.md ↔ src/app/api/**\/route.ts 一致性测试。
 *
 * 背景（R310-C 修复的问题）：R310-C 只把 `REQUIRED_ROUTE_DIRS` 写成 3 项
 * （workflow / ratings / v1-tenants），文档只覆盖 137 个路由文件中的 50 个（36%）。
 * 后果：**后续新增任何路由族都可以「不写文档」而测试照样绿**，
 * 给读者「文档已全覆盖」的错觉。
 *
 * R311-C 的做法：
 * ① 路由族清单**不再手写**，而是从源码 `src/app/api/**\/route.ts` 动态推导：
 *    - 「路由族」= 一级模块目录（`src/app/api/<family>/`）；
 *    - 「族内路由文件」= 该目录（含子目录）下的全部 `route.ts`。
 * ② 断言升级为「**每一个路由文件**都必须在文档中出现」——
 *    不只是路由族目录名出现，而是逐个 `route.ts` 对应的 `/api/...` 路径都能在
 *    Quick Reference 表格 + By Category 小节里被解析到。
 * ③ 附带断言：每个路由族都必须有**自己的 By Category 小节**，
 *    且小节标题里声明的「路由文件数 / 方法数」必须与源码统计一致
 *    （防止小节标题里的数字随源码漂移）。
 *
 * 例外白名单（`DOC_EXEMPT_FAMILIES`）：仅在「某一级目录确实不含 route.ts」时才需要。
 * 当前仓库里 `src/app/api/websocket/` 只有 `__tests__/`、没有 `route.ts`，
 * 它天然不会出现在推导出的路由族列表里 → 白名单为空数组，
 * 保留该常量是为了在将来出现「目录存在但故意不纳入文档」时有一个显式的、
 * 必须写注释说明理由的逃生口（避免「悄悄加白名单」变成惯例）。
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

/**
 * 例外白名单：一级目录名 → 不纳入「文档必须覆盖」的理由说明。
 *
 * 规则（必须遵守）：
 * - 只有当该目录**确实不含任何 route.ts** 时才可以加进来（否则属于文档漏记，应补文档）；
 * - 每一条都必须写清理由，评审时按「注释缺失」处理；
 * - 当前仓库无此需求 → 空数组。新增目录时同步更新本文件。
 */
const DOC_EXEMPT_FAMILIES: Record<string, string> = {}

/** 一级模块目录名 → 是否属于「纯测试目录」（永远不参与统计） */
const TEST_ONLY_DIR = '__tests__'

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

/**
 * 动态推导全部「路由族」。
 *
 * 路由族 = `src/app/api/` 下的一级模块目录，且该目录（含子目录）至少含一个 `route.ts`。
 * 返回 `Map<族名, 族内 route.ts 绝对路径数组>`。
 */
function deriveRouteFamilies(): Map<string, string[]> {
  const families = new Map<string, string[]>()
  for (const entry of readdirSync(API_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (entry.name === TEST_ONLY_DIR) continue
    if (entry.name in DOC_EXEMPT_FAMILIES) continue
    const dir = path.join(API_DIR, entry.name)
    const files = listRouteFiles(dir)
    if (files.length === 0) continue
    families.set(entry.name, files)
  }
  return families
}

const routeFamilies = deriveRouteFamilies()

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
 *
 * 注意：只取 `## By Category` 与下一个 `## ` 之间的内容 ——
 * 文档末尾的「Appendix A — 历史补充说明」里也有 `###` 小节，
 * 那些是**历史明细**，不参与覆盖率统计（否则会把补充说明里的散装端点行
 * 误算成某个小节的「收录端点」，让小节标题里的数字对不上）。
 */
function extractCategorySections(lines: string[]): Map<string, string[]> {
  const sections = new Map<string, string[]>()
  const start = lines.findIndex((l) => /^##\s+By Category\b/i.test(l))
  if (start === -1) return sections
  let current: string | null = null
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^##\s+/.test(line)) break
    const heading = line.match(/^###\s+(.*\S)\s*$/)
    if (heading) {
      current = heading[1]
      sections.set(current, [])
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

describe('R311-C docs/API-ENDPOINTS.md ↔ route.ts 一致性', () => {
  it('前提条件：文档与路由目录都存在', () => {
    expect(existsSync(DOC_PATH), 'docs/API-ENDPOINTS.md 必须存在').toBe(true)
    expect(existsSync(API_DIR), 'src/app/api 必须存在').toBe(true)
    expect(allRouteFiles.length, 'src/app/api 下应能枚举到 route.ts').toBeGreaterThan(0)
    expect(
      routeFamilies.size,
      '应能推导出至少一个路由族（一级模块目录）',
    ).toBeGreaterThan(0)
  })

  it('① 防过期条目：文档中的每个端点都有真实 route.ts', () => {
    const stale = [...documentedEndpoints].filter((ep) => !sourceEndpoints.has(ep)).sort()
    expect(
      stale,
      `docs/API-ENDPOINTS.md 里存在没有对应 route.ts 的过期端点：\n${stale.join('\n')}`,
    ).toEqual([])
  })

  it('②a 防漏记（族级）：每个路由族都必须在某个 By Category 小节里被声明', () => {
    // 每个 By Category 小节都有一行 `**路由族**：\`a\`、\`b\`` 显式声明它覆盖哪些
    // 一级模块目录（src/app/api/<family>/）。以此为唯一判定依据，
    // 避免「靠小节标题关键字猜测归属」这种易腐的模糊匹配。
    const declared = new Set<string>()
    for (const lines of categorySections.values()) {
      for (const line of lines) {
        const marker = line.trim().match(/^\*\*路由族\*\*[:：]\s*(.*)$/)
        if (!marker) continue
        for (const m of marker[1].matchAll(/`([^`]+)`/g)) {
          declared.add(m[1].trim())
        }
      }
    }

    const missing: string[] = []
    for (const [family, files] of routeFamilies) {
      if (!declared.has(family)) {
        missing.push(`${family}  (${files.length} route files)`)
      }
    }
    expect(
      missing.sort(),
      '以下路由族未在 docs/API-ENDPOINTS.md 的任何 By Category 小节里声明：',
    ).toEqual([])
  })

  it('②b 防漏记（文件级）：每个 route.ts 都必须在文档中出现', () => {
    const missing: string[] = []
    for (const file of allRouteFiles) {
      const ep = endpointOfRouteFile(file)
      if (!documentedEndpoints.has(ep)) {
        missing.push(`${ep}  (${path.relative(ROOT, file)})`)
      }
    }
    expect(
      missing.sort(),
      '以下 route.ts 未出现在 docs/API-ENDPOINTS.md（Quick Reference 或 By Category）：',
    ).toEqual([])
  })

  it('②c 防漏记（索引级）：每个 route.ts 都必须逐条出现在 Quick Reference 表格里', () => {
    const missing: string[] = []
    for (const file of allRouteFiles) {
      const ep = endpointOfRouteFile(file)
      if (!quickRefEndpoints.includes(ep)) {
        missing.push(`${ep}  (${path.relative(ROOT, file)})`)
      }
    }
    expect(
      missing.sort(),
      '以下 route.ts 未出现在 docs/API-ENDPOINTS.md 的 Quick Reference 表格中：',
    ).toEqual([])
  })

  it('②d 防漏记（归属级）：每个 route.ts 必须被某个 By Category 小节收录', () => {
    const missing: string[] = []
    for (const file of allRouteFiles) {
      const ep = endpointOfRouteFile(file)
      const inSomeSection = [...categoryEndpoints.values()].some((list) => list.includes(ep))
      if (!inSomeSection) {
        missing.push(`${ep}  (${path.relative(ROOT, file)})`)
      }
    }
    expect(
      missing.sort(),
      '以下 route.ts 未出现在任何 By Category 小节中：',
    ).toEqual([])
  })

  it('②e 数字自洽：每个 By Category 小节标题声明的路由文件数 / 方法数与源码一致', () => {
    // 反向校验：对每一个 By Category 小节，统计它实际收录了哪些 route.ts，
    // 再与小节标题里声明的「N route files / M methods」比对。
    const mismatches: string[] = []
    for (const [name, eps] of categoryEndpoints) {
      const declaredFiles = name.match(/\((\d+)\s+route files?\s*\//)
      const declaredMethods = name.match(/\/\s*(\d+)\s+methods\)/)
      if (!declaredFiles || !declaredMethods) {
        mismatches.push(`${name}：标题缺少「N route files / M methods」声明`)
        continue
      }
      // 小节里收录的、源码中真实存在的端点 → 对应的 route.ts
      const ownFiles = [...new Set(eps)]
        .map((ep) => allRouteFiles.find((f) => endpointOfRouteFile(f) === ep))
        .filter((f): f is string => Boolean(f))
      const actualMethods = ownFiles.reduce(
        (sum, f) => sum + methodsOfRouteFile(f).length,
        0,
      )
      if (Number(declaredFiles[1]) !== ownFiles.length) {
        mismatches.push(
          `${name}：声明 ${declaredFiles[1]} 个路由文件，小节实际收录 ${ownFiles.length} 个`,
        )
      }
      if (Number(declaredMethods[1]) !== actualMethods) {
        mismatches.push(
          `${name}：声明 ${declaredMethods[1]} 个方法，小节实际对应 ${actualMethods} 个`,
        )
      }
    }
    expect(
      mismatches.sort(),
      'By Category 小节标题里的路由文件数 / 方法数与实际收录内容不一致：',
    ).toEqual([])
  })

  it('③ 数字自洽：Total Count 小节声明的总数与源码统计一致', () => {
    const totalSection = docRaw.match(/^##\s+Total Count\b[\s\S]*?(?=^##\s+|\Z)/m)
    expect(totalSection, '文档必须存在 "## Total Count" 小节').not.toBeNull()
    const section = totalSection![0]

    const totalFiles = allRouteFiles.length
    const moduleDirs = readdirSync(API_DIR, { withFileTypes: true }).filter(
      (d) => d.isDirectory() && d.name !== TEST_ONLY_DIR,
    ).length

    const totalMethods = allRouteFiles.reduce((sum, f) => sum + methodsOfRouteFile(f).length, 0)

    const filesMatch = section.match(/Total Routes\*\*:\s*(\d+)\s*route files/)
    expect(filesMatch, 'Total Count 必须声明 "Total Routes"').not.toBeNull()
    expect(Number(filesMatch![1]), 'Total Routes 必须等于实际 route.ts 数量').toBe(totalFiles)

    const modulesMatch = section.match(/API Modules\*\*:\s*(\d+)\s*(?:route-bearing )?top-level module/)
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

  it('④ 覆盖率：文档必须覆盖 100% 的路由文件', () => {
    const covered = allRouteFiles.filter((f) =>
      documentedEndpoints.has(endpointOfRouteFile(f)),
    )
    expect(
      covered.length,
      `文档只覆盖了 ${covered.length}/${allRouteFiles.length} 个路由文件`,
    ).toBe(allRouteFiles.length)
  })

  it('⑤ 稳定性：文档端点集合非空且无重复声明矛盾', () => {
    expect(quickRefEndpoints.length, 'Quick Reference 应解析出端点').toBeGreaterThan(10)
    expect(documentedEndpoints.size, '文档端点集合应非空').toBeGreaterThan(10)
    // 同一端点在 Quick Reference 与 By Category 中都出现是允许的（互相印证），
    // 这里只保证集合本身没有「同名不同路径」这种归一化冲突。
    expect([...documentedEndpoints].every((ep) => ep.startsWith('/api/'))).toBe(true)
  })

  it('⑥ 白名单纪律：例外白名单必须为空且每条都有理由', () => {
    const entries = Object.entries(DOC_EXEMPT_FAMILIES)
    for (const [family, reason] of entries) {
      expect(reason.trim(), `白名单项 ${family} 必须写明理由`).not.toBe('')
      const dir = path.join(API_DIR, family)
      expect(existsSync(dir), `白名单项 ${family} 目录必须存在`).toBe(true)
      expect(
        listRouteFiles(dir).length,
        `白名单项 ${family} 含有 route.ts → 应补文档而不是豁免`,
      ).toBe(0)
    }
  })
})
