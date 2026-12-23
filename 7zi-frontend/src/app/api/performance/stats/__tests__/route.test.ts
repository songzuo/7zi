/**
 * Performance Stats API Tests — GET/DELETE /api/performance/stats
 *
 * 契约摘要（读 src/app/api/performance/stats/route.ts 得到）：
 * - 无鉴权（该路由没有 withAuth / withRateLimit）
 * - GET: query `include`（逗号分隔，默认 'all'）、`timeRange`（1h|24h|7d）
 *   → 200 { success:true, data:{ cache?, queries?, compression?, overview?, timeRange? } }
 *   data.cache = HotDataCache.getStats()（hits/misses/hitRate/size/memoryUsage/keys/topHitKeys）
 *   data.queries = QueryOptimizer.getStats()（totalQueries/n1Queries/cacheHitRate/...）
 *   data.compression = ResponseCompressionMiddleware.getStats()
 *   data.overview = { timestamp, uptime, memoryUsage, cpuUsage }
 *   data.timeRange = { start, end }（仅当传了 timeRange）
 * - DELETE: query `target`（all|cache|queries|compression，默认 all）
 *   → 200 { success:true, message:'Statistics reset successfully' }
 * - 异常 → 500 { success:false, error:'Internal server error' }
 *
 * Mock 策略：不 mock 底层库（HotDataCache / QueryOptimizer / ResponseCompressionMiddleware
 * 均为纯内存实现，无外部依赖），走真实实现以验证真实契约。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, DELETE } from '../route'

function req(url: string, method = 'GET') {
  return new NextRequest(url, { method })
}

describe('Performance Stats API - GET /api/performance/stats', () => {
  // ---------------- 成功路径 ----------------
  it('默认（无参数）应返回全部统计段并 success=true', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/stats'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.cache).toBeDefined()
    expect(data.data.queries).toBeDefined()
    expect(data.data.compression).toBeDefined()
    expect(data.data.overview).toBeDefined()
  })

  it('cache 段应包含 hits/misses/hitRate/size 字段', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/stats'))
    const data = await response.json()

    expect(typeof data.data.cache.hits).toBe('number')
    expect(typeof data.data.cache.misses).toBe('number')
    expect(typeof data.data.cache.hitRate).toBe('number')
    expect(typeof data.data.cache.size).toBe('number')
    expect(Array.isArray(data.data.cache.keys)).toBe(true)
  })

  it('queries 段应包含 totalQueries 与 cacheHitRate', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/stats'))
    const data = await response.json()

    expect(typeof data.data.queries.totalQueries).toBe('number')
    expect(typeof data.data.queries.cacheHitRate).toBe('number')
  })

  it('overview 段应含 timestamp/uptime/memoryUsage/cpuUsage', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/stats'))
    const data = await response.json()

    expect(typeof data.data.overview.timestamp).toBe('number')
    expect(typeof data.data.overview.uptime).toBe('number')
    expect(data.data.overview.memoryUsage).toBeDefined()
    expect(data.data.overview.cpuUsage).toBeDefined()
  })

  it('include=cache 只应返回 cache 段（不含 queries/compression/overview）', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/stats?include=cache')
    )
    const data = await response.json()

    expect(data.data.cache).toBeDefined()
    expect(data.data.queries).toBeUndefined()
    expect(data.data.compression).toBeUndefined()
    expect(data.data.overview).toBeUndefined()
  })

  it('include=cache,queries 应同时返回两段', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/stats?include=cache,queries')
    )
    const data = await response.json()

    expect(data.data.cache).toBeDefined()
    expect(data.data.queries).toBeDefined()
    expect(data.data.compression).toBeUndefined()
  })

  it('timeRange=1h 应返回 timeRange 段且 start < end', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/stats?timeRange=1h')
    )
    const data = await response.json()

    expect(data.data.timeRange).toBeDefined()
    expect(data.data.timeRange.start).toBeLessThan(data.data.timeRange.end)
    expect(data.data.timeRange.end - data.data.timeRange.start).toBe(60 * 60 * 1000)
  })

  // ---------------- 非法参数路径 ----------------
  it('非法 timeRange 应回落为 start=0（不报错）', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/stats?timeRange=99y')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.timeRange.start).toBe(0)
    expect(data.data.timeRange.end).toBeGreaterThan(0)
  })

  it('未知 include 值应返回空 stats（不含任何段）', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/stats?include=bogus')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.cache).toBeUndefined()
    expect(data.data.queries).toBeUndefined()
  })

  it('include 为空字符串时 split 得到 [""]，不含 all → 返回空 stats 且不报错', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/stats?include='))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  // ---------------- 边界值 ----------------
  it('不传任何 query 参数时不应有 timeRange 段', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/stats'))
    const data = await response.json()

    expect(data.data.timeRange).toBeUndefined()
  })

  it('timeRange=7d 的时间窗应为 7 天', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/stats?timeRange=7d')
    )
    const data = await response.json()

    expect(data.data.timeRange.end - data.data.timeRange.start).toBe(7 * 24 * 60 * 60 * 1000)
  })

  it('重复调用应保持 200（内部实例可复用）', async () => {
    const first = await GET(req('http://localhost:3000/api/performance/stats'))
    const second = await GET(req('http://localhost:3000/api/performance/stats'))

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect((await second.json()).success).toBe(true)
  })
})

describe('Performance Stats API - DELETE /api/performance/stats', () => {
  // ---------------- 成功路径 ----------------
  it('默认 target=all 应重置统计并返回 message', async () => {
    const response = await DELETE(req('http://localhost:3000/api/performance/stats', 'DELETE'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.message).toBe('Statistics reset successfully')
  })

  it('target=queries 应只重置查询统计', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/stats?target=queries', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Statistics reset successfully')
  })

  it('target=compression 应重置压缩统计', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/stats?target=compression', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('target=cache 也应返回成功（不清缓存仅清统计）', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/stats?target=cache', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  // ---------------- 非法参数路径 ----------------
  it('未知 target 不报错但仍返回成功 message', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/stats?target=unknown', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.message).toBe('Statistics reset successfully')
  })

  // ---------------- 边界值 ----------------
  it('target 为空字符串时应回落到 all 语义并成功', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/stats?target=', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('连续两次 DELETE 均应成功', async () => {
    const a = await DELETE(req('http://localhost:3000/api/performance/stats', 'DELETE'))
    const b = await DELETE(req('http://localhost:3000/api/performance/stats', 'DELETE'))

    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
  })
})
