/**
 * T1000 Middleware Public API Guard Tests
 *
 * 职责：防止「中间件公开 API 被误删」这类回归再次发生。
 *
 * 背景（R286 → R287）：
 * - R286-A 依据 dead-code-analysis.json 删除了仍被消费的导出（该分析只扫生产代码，
 *   未把 `__tests__` 下的直接导入算作消费者）→ 造成：
 *   · `tsc --noEmit -p tsconfig.json` 5 个错（两个 barrel 的 TS2459 + timing.ts TS18004）
 *   · `npx vitest run src/lib/middleware/` 52 个既有用例失败
 * - R287-A 恢复了被误删的导出；本文件把这些「必须存在的公开 API」固化成守卫。
 *
 * 覆盖：
 * 1. 两个 barrel（`@/lib/middleware` 与 `@/middleware`）具名导出完整性守卫 ——
 *    静态解析 barrel 源码，取出每个具名导出及其**来源模块**，逐一断言来源模块
 *    确实 export 该符号（静态解析，避免受 `tests/setup` 全局 vi.mock 影响）。
 * 2. 既有测试消费的符号不得消失（参数化 `typeof mod[sym] === 'function'`）。
 * 3. 类型符号存在性。
 * 4. 反例守卫 —— 断言当前确实无人消费的符号**不可**从 barrel / 来源模块导入，
 *    防止守卫退化成「什么都断言存在」。
 * 5. 行为冒烟 —— `detectEncoding` 的 br 优先于 gzip、null/空串 → null。
 */

import { describe, it, expect } from 'vitest'
import fs from 'fs/promises'
import path from 'path'
import os from 'os'

import * as apiPerformance from '../api-performance'
import * as compression from '../compression'

const ROOT = '/root/.openclaw/workspace'
const LIB_BARREL = path.join(ROOT, 'src/lib/middleware/index.ts')
const GLOBAL_BARREL = path.join(ROOT, 'src/middleware/index.ts')

// ---------------------------------------------------------------------------
// 静态解析工具
// ---------------------------------------------------------------------------

/** 解析 `export { a, b as c, type D } from './mod'` 块 */
function parseReexportBlocks(content: string): Array<{ names: string[]; from: string | null }> {
  const blocks: Array<{ names: string[]; from: string | null }> = []
  const re = /export\s*\{([^}]*)\}\s*(?:from\s*['"]([^'"]+)['"])?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    const names = m[1]
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .map(s => s.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim())
      .filter(Boolean)
    blocks.push({ names, from: m[2] ?? null })
  }
  return blocks
}

/** 解析模块中直接声明并 export 的符号名 */
function parseExportedDeclarations(content: string): Set<string> {
  const out = new Set<string>()
  const re =
    /export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) out.add(m[1])
  // `export { a, b }`（无 from）也算 export
  for (const b of parseReexportBlocks(content)) {
    if (b.from === null) for (const n of b.names) out.add(n)
  }
  return out
}

/**
 * 递归解析模块的「导出面」（含再导出）。
 * 若模块 A 通过 `export { x } from './b'` 再导出 x，而 B 并未 export x → 视为**未导出**
 * （这正是 TS2459 回归的静态等价物）。
 */
async function collectExportSurface(filePath: string, seen = new Set<string>()): Promise<Set<string>> {
  if (seen.has(filePath)) return new Set()
  seen.add(filePath)

  let content: string
  try {
    content = await fs.readFile(filePath, 'utf8')
  } catch {
    return new Set()
  }

  const out = parseExportedDeclarations(content)

  for (const b of parseReexportBlocks(content)) {
    if (!b.from) continue
    const depPath = await resolveModulePath(b.from, filePath)
    if (!depPath) continue
    const depSurface = await collectExportSurface(depPath, seen)
    for (const n of b.names) {
      // 只把「来源模块确实导出」的符号计入导出面
      if (depSurface.has(n)) out.add(n)
    }
  }

  return out
}

/** 把 import specifier 解析成仓库内绝对路径（尽力而为，支持 .ts / index.ts） */
async function resolveModulePath(spec: string, fromFile: string): Promise<string | null> {
  const candidates: string[] = []
  const bases: string[] = []
  if (spec.startsWith('.')) {
    bases.push(path.resolve(path.dirname(fromFile), spec))
  } else if (spec.startsWith('@/')) {
    bases.push(path.join(ROOT, 'src', spec.slice(2)))
  } else {
    return null
  }
  for (const b of bases) {
    candidates.push(`${b}.ts`, `${b}.tsx`, path.join(b, 'index.ts'))
  }
  for (const c of candidates) {
    try {
      await fs.access(c)
      return c
    } catch {
      /* continue */
    }
  }
  return null
}

interface BarrelExport {
  name: string
  sourceSpec: string | null
  sourcePath: string | null
}

async function loadBarrelExports(barrelPath: string): Promise<BarrelExport[]> {
  const content = await fs.readFile(barrelPath, 'utf8')
  const blocks = parseReexportBlocks(content)
  const out: BarrelExport[] = []
  for (const b of blocks) {
    const sourcePath = b.from ? await resolveModulePath(b.from, barrelPath) : null
    for (const name of b.names) {
      out.push({ name, sourceSpec: b.from, sourcePath })
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 1. barrel 完整性守卫
// ---------------------------------------------------------------------------

const libBarrelExports = await loadBarrelExports(LIB_BARREL)
const globalBarrelExports = await loadBarrelExports(GLOBAL_BARREL)

describe('T1000 — barrel 具名导出完整性守卫（静态解析）', () => {
  it('@/lib/middleware barrel 至少导出 30 个具名符号', () => {
    expect(libBarrelExports.length).toBeGreaterThanOrEqual(30)
  })

  it('@/middleware barrel 至少导出 30 个具名符号', () => {
    expect(globalBarrelExports.length).toBeGreaterThanOrEqual(30)
  })

  for (const e of libBarrelExports) {
    it(`@/lib/middleware 的 ${e.name} 来自 ${e.sourceSpec ?? '(本地)'} 且来源模块确实 export 它`, async () => {
      if (!e.sourcePath) {
        // 无 from 的本地再导出：符号必须在 barrel 文件自身被声明/导出
        const barrelContent = await fs.readFile(LIB_BARREL, 'utf8')
        expect(parseExportedDeclarations(barrelContent).has(e.name)).toBe(true)
        return
      }
      const surface = await collectExportSurface(e.sourcePath)
      expect(surface.has(e.name)).toBe(true)
    })
  }

  for (const e of globalBarrelExports) {
    it(`@/middleware 的 ${e.name} 来自 ${e.sourceSpec ?? '(本地)'} 且来源模块确实 export 它`, async () => {
      if (!e.sourcePath) {
        const barrelContent = await fs.readFile(GLOBAL_BARREL, 'utf8')
        expect(parseExportedDeclarations(barrelContent).has(e.name)).toBe(true)
        return
      }
      const surface = await collectExportSurface(e.sourcePath)
      expect(surface.has(e.name)).toBe(true)
    })
  }
})

describe('T1000 — barrel 关键导出存在性（运行时）', () => {
  // 这几个模块不被 tests/setup 的全局 vi.mock 影响，可安全运行时断言
  it('@/lib/middleware 导出 ApiPerformanceCollector', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    expect(lib.ApiPerformanceCollector).toBeDefined()
  })

  it('@/lib/middleware 导出 apiPerformanceCollector 实例', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    expect(lib.apiPerformanceCollector).toBeDefined()
    expect(typeof lib.apiPerformanceCollector).toBe('object')
  })

  it('@/middleware 导出 ApiPerformanceCollector', async () => {
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(g.ApiPerformanceCollector).toBeDefined()
  })

  it('@/middleware 导出 apiPerformanceCollector 实例', async () => {
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(g.apiPerformanceCollector).toBeDefined()
    expect(typeof g.apiPerformanceCollector).toBe('object')
  })

  it('两个 barrel 导出的 ApiPerformanceCollector 是同一个类', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(lib.ApiPerformanceCollector).toBe(g.ApiPerformanceCollector)
  })

  it('两个 barrel 导出的 apiPerformanceCollector 是同一个实例', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(lib.apiPerformanceCollector).toBe(g.apiPerformanceCollector)
  })

  it('两个 barrel 都导出 withCors 且指向同一实现', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(lib.withCors).toBe(g.withCors)
    expect(lib.withCors).toBeDefined()
  })

  it('两个 barrel 都导出 withRateLimit 且指向同一实现', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(lib.withRateLimit).toBe(g.withRateLimit)
    expect(lib.withRateLimit).toBeDefined()
  })

  it('两个 barrel 都导出 withCsrfProtection 且指向同一实现', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(lib.withCsrfProtection).toBe(g.withCsrfProtection)
    expect(lib.withCsrfProtection).toBeDefined()
  })

  it('两个 barrel 都导出 getApiPerformanceReport 且指向同一实现', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(lib.getApiPerformanceReport).toBe(g.getApiPerformanceReport)
    expect(lib.getApiPerformanceReport).toBeDefined()
  })

  it('@/lib/middleware 导出 withApiPerformanceTracking', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    expect(lib.withApiPerformanceTracking).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 2. 既有测试消费的符号不得消失（参数化）
// ---------------------------------------------------------------------------

describe('T1000 — 既有测试消费的公开 API 不得消失', () => {
  const API_PERFORMANCE_FUNCTIONS = [
    'getApiMetricsSummary',
    'getApiMetrics',
    'getRecentMetrics',
    'clearApiMetrics',
    'trackApiCall',
  ] as const

  for (const sym of API_PERFORMANCE_FUNCTIONS) {
    it(`api-performance 导出函数 ${sym}`, () => {
      const mod = apiPerformance as unknown as Record<string, unknown>
      expect(typeof mod[sym]).toBe('function')
    })
  }

  const COMPRESSION_FUNCTIONS = [
    'decompressData',
    'getCompressionStats',
    'getCompressionRatio',
    'resetCompressionStats',
    'formatCompressionStats',
  ] as const

  for (const sym of COMPRESSION_FUNCTIONS) {
    it(`compression 导出函数 ${sym}`, () => {
      const mod = compression as unknown as Record<string, unknown>
      expect(typeof mod[sym]).toBe('function')
    })
  }

  it('api-performance 导出类 ApiPerformanceCollector', () => {
    expect(typeof (apiPerformance as unknown as Record<string, unknown>).ApiPerformanceCollector).toBe(
      'function'
    )
  })

  it('api-performance 导出实例 apiPerformanceCollector', () => {
    const inst = (apiPerformance as unknown as Record<string, unknown>).apiPerformanceCollector
    expect(inst).toBeDefined()
    expect(typeof inst).toBe('object')
  })

  it('api-performance 导出 withApiPerformanceTracking', () => {
    expect(
      typeof (apiPerformance as unknown as Record<string, unknown>).withApiPerformanceTracking
    ).toBe('function')
  })

  it('api-performance 导出 getApiPerformanceReport', () => {
    expect(
      typeof (apiPerformance as unknown as Record<string, unknown>).getApiPerformanceReport
    ).toBe('function')
  })

  it('api-performance 导出 clearApiPerformanceData', () => {
    expect(
      typeof (apiPerformance as unknown as Record<string, unknown>).clearApiPerformanceData
    ).toBe('function')
  })

  it('compression 导出 detectEncoding', () => {
    expect(typeof (compression as unknown as Record<string, unknown>).detectEncoding).toBe('function')
  })

  it('compression 导出 withCompression', () => {
    expect(typeof (compression as unknown as Record<string, unknown>).withCompression).toBe('function')
  })

  it('compression 导出 DEFAULT_COMPRESSION_CONFIG', () => {
    expect(
      (compression as unknown as Record<string, unknown>).DEFAULT_COMPRESSION_CONFIG
    ).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 3. 类型符号存在性
// ---------------------------------------------------------------------------

describe('T1000 — 类型符号存在性', () => {
  it('ApiPerformanceData 类型可用于类型注解', () => {
    const data: import('../api-performance').ApiPerformanceData[] = []
    expect(Array.isArray(data)).toBe(true)
  })

  it('ApiPerformanceMetrics 类型可用于类型注解', () => {
    const m: import('../api-performance').ApiPerformanceMetrics | null = null
    expect(m).toBeNull()
  })

  it('RoutePerformanceStats 类型可用于类型注解', () => {
    const s: import('../api-performance').RoutePerformanceStats | null = null
    expect(s).toBeNull()
  })

  it('ApiMetricsSummary 类型可用于类型注解', () => {
    const s: import('../api-performance').ApiMetricsSummary | null = null
    expect(s).toBeNull()
  })

  it('CompressionConfig 类型可用于类型注解', () => {
    const c: import('../compression').CompressionConfig | null = null
    expect(c).toBeNull()
  })

  it('getApiMetricsSummary 返回值满足 ApiMetricsSummary 形状', () => {
    const summary = apiPerformance.getApiMetricsSummary()
    expect(summary).toBeDefined()
    expect(typeof summary).toBe('object')
  })

  it('getApiMetrics 返回 ApiPerformanceData[]', () => {
    const metrics = apiPerformance.getApiMetrics()
    expect(Array.isArray(metrics)).toBe(true)
  })

  it('getRecentMetrics 返回 ApiPerformanceData[]', () => {
    const metrics = apiPerformance.getRecentMetrics(5)
    expect(Array.isArray(metrics)).toBe(true)
  })

  it('getCompressionStats 返回对象', () => {
    const stats = compression.getCompressionStats()
    expect(typeof stats).toBe('object')
    expect(stats).not.toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 4. 反例守卫 —— 确实无人消费的符号不得出现在 barrel / 来源模块
// ---------------------------------------------------------------------------

describe('T1000 — 反例守卫（无人消费的符号不得出现）', () => {
  it('compression 不导出 CompressionConfigSchema', () => {
    expect((compression as unknown as Record<string, unknown>).CompressionConfigSchema).toBeUndefined()
  })

  it('compression 不导出 CompressionStatsCollector', () => {
    expect(
      (compression as unknown as Record<string, unknown>).CompressionStatsCollector
    ).toBeUndefined()
  })

  it('compression 不导出 statsCollector 实例', () => {
    expect((compression as unknown as Record<string, unknown>).statsCollector).toBeUndefined()
  })

  it('@/lib/middleware 不导出 CompressionConfigSchema', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    expect(lib.CompressionConfigSchema).toBeUndefined()
  })

  it('@/middleware 不导出 CompressionConfigSchema', async () => {
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(g.CompressionConfigSchema).toBeUndefined()
  })

  it('@/lib/middleware 不导出 getApiMetricsSummary（barrel 未接入该符号）', async () => {
    // 该符号属 api-performance 模块级公开 API（被既有测试直接消费），
    // 但**未**被 barrel 接入 —— 反例守卫锁定这一点，防止 barrel 覆盖面被悄悄改动。
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    expect(lib.getApiMetricsSummary).toBeUndefined()
  })

  it('@/middleware 不导出 getApiMetricsSummary（barrel 未接入该符号）', async () => {
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(g.getApiMetricsSummary).toBeUndefined()
  })

  it('api-performance 不导出 getApiMetricsData（历史死符号）', () => {
    expect((apiPerformance as unknown as Record<string, unknown>).getApiMetricsData).toBeUndefined()
  })

  it('@/lib/middleware 不导出 getApiMetricsData（历史死符号）', async () => {
    const lib = (await import('@/lib/middleware')) as unknown as Record<string, unknown>
    expect(lib.getApiMetricsData).toBeUndefined()
  })

  it('@/middleware 不导出 getApiMetricsData（历史死符号）', async () => {
    const g = (await import('@/middleware')) as unknown as Record<string, unknown>
    expect(g.getApiMetricsData).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// 6. 守卫机制自检（负例 fixture）—— 证明静态守卫确实能抓到「来源模块不再导出」
// ---------------------------------------------------------------------------

describe('T1000 — 守卫机制自检（负例 fixture）', () => {
  // 用系统临时目录，避免污染仓库工作区（tmp/ 是他人在制品区）
  const FIXTURE_DIR = path.join(os.tmpdir(), 't1000-guard-fixture')

  async function writeFixture(): Promise<void> {
    await fs.mkdir(FIXTURE_DIR, { recursive: true })
    await fs.writeFile(
      path.join(FIXTURE_DIR, 'mod.ts'),
      'export function keptFn(): void {}\nexport class keptClass {}\n',
      'utf8'
    )
    // barrel 声称再导出 keptFn / keptClass / missingFn，其中 missingFn 源模块并未导出
    await fs.writeFile(
      path.join(FIXTURE_DIR, 'index.ts'),
      "export { keptFn, keptClass, missingFn } from './mod'\n",
      'utf8'
    )
  }

  it('fixture 写入成功', async () => {
    await writeFixture()
    expect(await fs.access(path.join(FIXTURE_DIR, 'index.ts'))).toBeUndefined()
  })

  it('静态守卫：来源模块确实导出的符号会被计入导出面', async () => {
    await writeFixture()
    const surface = await collectExportSurface(path.join(FIXTURE_DIR, 'index.ts'))
    expect(surface.has('keptFn')).toBe(true)
    expect(surface.has('keptClass')).toBe(true)
  })

  it('静态守卫：来源模块未导出的符号不会被计入导出面（负例）', async () => {
    await writeFixture()
    const surface = await collectExportSurface(path.join(FIXTURE_DIR, 'index.ts'))
    expect(surface.has('missingFn')).toBe(false)
  })

  it('静态守卫：把源模块的 export 摘掉后，barrel 导出面即丢失该符号（负例）', async () => {
    await writeFixture()
    const modPath = path.join(FIXTURE_DIR, 'mod.ts')
    const original = await fs.readFile(modPath, 'utf8')
    try {
      await fs.writeFile(modPath, original.replace('export function keptFn', 'function keptFn'), 'utf8')
      const surface = await collectExportSurface(path.join(FIXTURE_DIR, 'index.ts'))
      expect(surface.has('keptFn')).toBe(false)
    } finally {
      await fs.writeFile(modPath, original, 'utf8')
    }
  })
})

// ---------------------------------------------------------------------------
// 7. 行为冒烟 —— detectEncoding
// ---------------------------------------------------------------------------

describe('T1000 — detectEncoding 行为冒烟（锁定 R287-A 恢复的 br 分支）', () => {
  it('null → null', () => {
    expect(compression.detectEncoding(null)).toBeNull()
  })

  it('空串 → null', () => {
    expect(compression.detectEncoding('')).toBeNull()
  })

  it('undefined → null', () => {
    expect(compression.detectEncoding(undefined as unknown as string | null)).toBeNull()
  })

  it('br 优先于 gzip（"gzip, br" → br）', () => {
    expect(compression.detectEncoding('gzip, br')).toBe('br')
  })

  it('br 优先于 gzip（"br, gzip" → br）', () => {
    expect(compression.detectEncoding('br, gzip')).toBe('br')
  })

  it('只有 br → br', () => {
    expect(compression.detectEncoding('br')).toBe('br')
  })

  it('只有 gzip → gzip', () => {
    expect(compression.detectEncoding('gzip')).toBe('gzip')
  })

  it('不支持的编码 → null', () => {
    expect(compression.detectEncoding('deflate, zstd')).toBeNull()
  })

  it('大小写不敏感：BR → br', () => {
    expect(compression.detectEncoding('BR')).toBe('br')
  })

  it('带 q 参数：br;q=1 → br', () => {
    expect(compression.detectEncoding('br;q=1')).toBe('br')
  })

  it('带 q 参数：gzip;q=1 → gzip', () => {
    expect(compression.detectEncoding('gzip;q=1')).toBe('gzip')
  })
})
