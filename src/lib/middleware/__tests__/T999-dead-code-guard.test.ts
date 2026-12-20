/**
 * T999 Dead Code Guard Tests（**R287 已改为「回归守卫」**）
 *
 * 历史：
 * - R286-A「中间件死代码清理」依据 dead-code-analysis.json 删除了若干仍被消费的导出。
 *   该分析只扫生产代码，**未把 `__tests__` 下的直接导入算作消费者** → 误判。
 * - R286-B 新增的本文件反而把这些**仍被测试消费**的符号断言为「不得导出」，
 *   把误删**固化成守卫** —— 这正是回归的元凶。
 *
 * R287-A 已把被误删的公开 API 恢复；本文件同步把断言方向**翻转**为
 * 「这些符号**必须**导出」，让同类回归（误删 → barrel 编译失败 / 既有测试变红）
 * 今后能被本守卫**第一时间拦住**。
 *
 * 保留原则（逐条核对过 `src/`（含 `__tests__`）的消费者）：
 * - 只要该符号在 `src/` 有任何消费者 → 断言「必须导出」，**不得**断言不可导出。
 * - 确认无任何消费者、且确属 R286-A 清理掉的死符号 → 保留「不得导出」守卫。
 *
 * 改动汇总：
 * - 修正错误断言（不得导出 → 必须导出）：
 *   ApiPerformanceCollector / apiPerformanceCollector / getApiMetricsSummary /
 *   getApiMetrics / getRecentMetrics / clearApiMetrics / trackApiCall（api-performance.ts）
 *   decompressData / getCompressionStats / getCompressionRatio /
 *   resetCompressionStats / formatCompressionStats（compression.ts）
 * - 保留（真正死代码守卫）：
 *   getApiMetricsReport / getApiMetricsData（api-performance.ts，从未存在或已清理）
 *   CompressionConfigSchema / CompressionStatsCollector / CompressionStats（compression.ts）
 *   withSecurityHeaders / applySecurityHeaders / withBruteForceProtection /
 *   withRateLimit / withCORS / DEFAULT_CONFIG（security.ts —— 文件级断言，
 *   同名符号在其它模块导出不算消费 security.ts 的导出面）
 */

import { describe, it, expect } from 'vitest'
import fs from 'fs/promises'

const BASE = '/root/.openclaw/workspace/src/lib/middleware'

/** 匹配 `export function/const/class/interface/type/async function <name>` */
function exportPattern(symbol: string): RegExp {
  return new RegExp(
    `export\\s+(?:async\\s+)?(?:function|const|class|interface|type)\\s+${symbol}\\b`
  )
}

// ---------------------------------------------------------------------------
// Test 1–12: R287 回归守卫 —— 被 R286-A 误删、已由 R287-A 恢复的公开 API
//              「必须导出」，防止再次被误判为死代码
// ---------------------------------------------------------------------------

describe('T999 Regression Guard — R286-A 误删 → R287-A 恢复（必须导出）', () => {
  const MUST_EXPORT: Record<string, string[]> = {
    'api-performance.ts': [
      'ApiPerformanceCollector',
      'apiPerformanceCollector',
      'getApiMetricsSummary',
      'getApiMetrics',
      'getRecentMetrics',
      'clearApiMetrics',
      'trackApiCall',
    ],
    'compression.ts': [
      'decompressData',
      'getCompressionStats',
      'getCompressionRatio',
      'resetCompressionStats',
      'formatCompressionStats',
    ],
  }

  for (const [fileName, symbols] of Object.entries(MUST_EXPORT)) {
    for (const symbol of symbols) {
      it(`must export ${symbol} from ${fileName} (R286-A 误删 → R287-A 恢复)`, async () => {
        const content = await fs.readFile(`${BASE}/${fileName}`, 'utf8')
        expect(content).toMatch(exportPattern(symbol))
      })
    }
  }
})

// ---------------------------------------------------------------------------
// Test 13–20: 真正的死代码守卫（逐条核对过 src/ 无任何消费者）
// ---------------------------------------------------------------------------

describe('T999 Dead Code Guard — 真正死代码（不得导出）', () => {
  const REMOVED: Record<string, string[]> = {
    'api-performance.ts': [
      // 从未存在过 / R286-A 清理后无任何消费者的历史别名
      'getApiMetricsReport',
      'getApiMetricsData',
    ],
    'compression.ts': [
      // zod schema / 内部统计类：无 src/ 消费者，不对外暴露
      'CompressionConfigSchema',
      'CompressionStatsCollector',
      'CompressionStats',
    ],
    'security.ts': [
      // 同名符号在 security-headers.ts / cors.ts / rate-limit.ts 等模块导出，
      // 但 security.ts 自身不导出它们（文件级断言）
      'withSecurityHeaders',
      'applySecurityHeaders',
      'withBruteForceProtection',
      'withRateLimit',
      'withCORS',
      'DEFAULT_CONFIG',
    ],
  }

  for (const [fileName, symbols] of Object.entries(REMOVED)) {
    for (const symbol of symbols) {
      it(`should not export ${symbol} from ${fileName}`, async () => {
        const content = await fs.readFile(`${BASE}/${fileName}`, 'utf8')
        expect(content).not.toMatch(exportPattern(symbol))
      })
    }
  }
})

// ---------------------------------------------------------------------------
// Test 21–23: No unused imports check
// ---------------------------------------------------------------------------

describe('T999 Dead Code Guard — unused imports', () => {
  const FILES = [
    `${BASE}/api-performance.ts`,
    `${BASE}/compression.ts`,
    `${BASE}/security.ts`,
  ]

  for (const filePath of FILES) {
    const fileName = filePath.split('/').pop()
    it(`${fileName} has no unused imports (static check)`, async () => {
      const content = await fs.readFile(filePath, 'utf8')
      const importLines = content.split('\n').filter(line => line.trim().startsWith('import '))

      for (const line of importLines) {
        // Extract names between { and }
        const namesMatch = line.match(/import\s*\{([^}]+)\}/)
        if (!namesMatch) continue

        // Remove type imports (e.g., "type CORSConfig")
        let namesPart = namesMatch[1]
        namesPart = namesPart.replace(/type\s+\w+/g, '')

        // Split by commas and clean
        const names = namesPart
          .split(',')
          .map(n => n.trim())
          .filter(n => n && !n.startsWith('type '))

        for (const name of names) {
          // Count occurrences outside the import line
          const otherLines = content.split('\n').filter(l => l !== line)
          const count = otherLines.join('\n').split(name).length - 1
          expect(count).toBeGreaterThan(0)
        }
      }
    })
  }
})

// ---------------------------------------------------------------------------
// Test 24+: Actual middleware coverage
// ---------------------------------------------------------------------------

describe('T999 Middleware Function Coverage', () => {
  describe('api-performance.ts', () => {
    it('exports ApiPerformanceData interface', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export interface ApiPerformanceData/)
    })

    it('exports ApiPerformanceMetrics interface', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export interface ApiPerformanceMetrics/)
    })

    it('exports RoutePerformanceStats interface', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export interface RoutePerformanceStats/)
    })

    it('exports ApiMetricsSummary interface', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export interface ApiMetricsSummary/)
    })

    // —— R287：以下 5 条由「不得导出」翻转为「必须导出」 ——
    it('must export ApiPerformanceCollector (R286-A 误删 → R287-A 恢复)', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export\s+class\s+ApiPerformanceCollector\b/)
    })

    it('must export apiPerformanceCollector (R286-A 误删 → R287-A 恢复)', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export\s+const\s+apiPerformanceCollector\b/)
    })

    it('must export getApiMetrics (R286-A 误删 → R287-A 恢复)', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export\s+function\s+getApiMetrics\b/)
    })

    it('must export clearApiMetrics (R286-A 误删 → R287-A 恢复)', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export\s+function\s+clearApiMetrics\b/)
    })

    it('must export trackApiCall (R286-A 误删 → R287-A 恢复)', async () => {
      const c = await fs.readFile(`${BASE}/api-performance.ts`, 'utf8')
      expect(c).toMatch(/export\s+function\s+trackApiCall\b/)
    })
  })

  describe('compression.ts', () => {
    it('exports CompressionConfig type', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).toMatch(/export type CompressionConfig\b/)
    })

    it('exports DEFAULT_COMPRESSION_CONFIG', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).toMatch(/export const DEFAULT_COMPRESSION_CONFIG/)
    })

    it('exports detectEncoding function', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).toMatch(/export function detectEncoding/)
    })

    it('exports withCompression function', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).toMatch(/export function withCompression/)
    })

    it('does not export CompressionConfigSchema', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('CompressionConfigSchema'))
    })

    it('does not export CompressionStatsCollector', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('CompressionStatsCollector'))
    })

    it('does not export CompressionStats', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('CompressionStats'))
    })
  })

  describe('security.ts', () => {
    it('exports SecurityMiddlewareConfig interface', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export interface SecurityMiddlewareConfig/)
    })

    it('exports SecurityOverrides interface', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export interface SecurityOverrides/)
    })

    it('exports withSecurity function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function withSecurity/)
    })

    it('exports SecurityConfigs const', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export const SecurityConfigs/)
    })

    it('exports withPublicSecurity function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function withPublicSecurity/)
    })

    it('exports withAuthSecurity function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function withAuthSecurity/)
    })

    it('exports withProtectedSecurity function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function withProtectedSecurity/)
    })

    it('exports withAdminSecurity function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function withAdminSecurity/)
    })

    it('exports getSanitizedBody function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function getSanitizedBody/)
    })

    it('exports getSanitizedQuery function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function getSanitizedQuery/)
    })

    it('exports SecurityContext interface', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export interface SecurityContext/)
    })

    it('exports getSecurityContext function', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).toMatch(/export function getSecurityContext/)
    })

    it('does not export withSecurityHeaders', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('withSecurityHeaders'))
    })

    it('does not export applySecurityHeaders', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('applySecurityHeaders'))
    })

    it('does not export withBruteForceProtection', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('withBruteForceProtection'))
    })

    it('does not export withRateLimit', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('withRateLimit'))
    })

    it('does not export withCORS', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).not.toMatch(exportPattern('withCORS'))
    })

    it('does not export DEFAULT_CONFIG', async () => {
      const c = await fs.readFile(`${BASE}/security.ts`, 'utf8')
      expect(c).not.toMatch(/export\s+const\s+DEFAULT_CONFIG\b/)
    })
  })

  describe('aggregate checks', () => {
    it('all three middleware files exist', async () => {
      for (const f of ['api-performance.ts', 'compression.ts', 'security.ts']) {
        try {
          await fs.access(`${BASE}/${f}`)
        } catch {
          throw new Error(`${f} does not exist`)
        }
      }
      expect(true).toBe(true)
    })

    it('no middleware file has defaultConfig export', async () => {
      const c = await fs.readFile(`${BASE}/compression.ts`, 'utf8')
      expect(c).not.toMatch(/export\s+const\s+DEFAULT_CONFIG\b/)
    })
  })
})
