/**
 * Performance Queries API Tests — GET/DELETE/POST /api/performance/queries
 *
 * 契约摘要（读 src/app/api/performance/queries/route.ts 得到）：
 * - 无鉴权
 * - GET: query `type`(SELECT|INSERT|UPDATE|DELETE|BATCH，其余忽略)
 *        `isN1`(仅 'true' 为 true，否则 false)
 *        `minDuration`(数字，Number.isFinite 才生效；0 会被底层 if(minDuration) 忽略)
 *        `limit`(数字且 > 0 才生效)
 *   → 200 { success:true, data:{ logs: QueryLog[], suggestions: OptimizationSuggestion[], stats: QueryStats } }
 * - DELETE: query `target`（logs|cache|all，默认 'logs'）
 *   → 200 { success:true, message:`Cleared ${target}` }
 * - POST: body { queryFn, query, params?, options? }
 *   缺 queryFn 或 query → 400 { success:false, error:'Missing queryFn or query' }
 *   → 200 { success:true, data: <queryFn 的返回值> }
 * - 异常 → 500 { success:false, error:'Internal server error' }
 *
 * 说明：路由使用模块级全局 optimizer 实例，测试共享；断言基于响应结构与语义，不依赖绝对计数。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, DELETE, POST } from '../route'

function req(url: string, method = 'GET') {
  return new NextRequest(url, { method })
}

describe('Performance Queries API - GET /api/performance/queries', () => {
  // ---------------- 成功路径 ----------------
  it('应返回 200 且 success=true', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应返回 logs / suggestions / stats 三段', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries'))
    const data = await response.json()

    expect(Array.isArray(data.data.logs)).toBe(true)
    expect(Array.isArray(data.data.suggestions)).toBe(true)
    expect(data.data.stats).toBeDefined()
    expect(typeof data.data.stats.totalQueries).toBe('number')
  })

  it('limit=1 时 logs 长度应不超过 1', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?limit=1'))
    const data = await response.json()

    expect(data.data.logs.length).toBeLessThanOrEqual(1)
  })

  it('type=SELECT 时不应返回非 SELECT 类型的日志', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?type=SELECT'))
    const data = await response.json()

    expect(response.status).toBe(200)
    for (const log of data.data.logs) {
      expect(log.type).toBe('SELECT')
    }
  })

  it('isN1=true 时不应返回非 N+1 的日志', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?isN1=true'))
    const data = await response.json()

    expect(response.status).toBe(200)
    for (const log of data.data.logs) {
      expect(log.isN1).toBe(true)
    }
  })

  it('minDuration=999999 时不应返回快于该阈值的日志', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/queries?minDuration=999999')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    for (const log of data.data.logs) {
      expect(log.duration).toBeGreaterThanOrEqual(999999)
    }
  })

  // ---------------- 非法参数路径 ----------------
  it('非法 type 值应被忽略而不是报错', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?type=BOGUS'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('limit=abc（非数字）应被回落为不限制，不报错', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?limit=abc'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data.logs)).toBe(true)
  })

  it('isN1=notabool 应被当作 false 处理（等价于过滤掉 N+1）', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?isN1=notabool'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    for (const log of data.data.logs) {
      expect(log.isN1).toBe(false)
    }
  })

  // ---------------- 边界值 ----------------
  it('limit=0 不生效（应回落为不限制）', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?limit=0'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data.logs)).toBe(true)
  })

  it('minDuration=0 不生效（底层 if(minDuration) 为 falsy）', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?minDuration=0'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('minDuration=-1 应被接受为有限数字并生效（不会 400）', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?minDuration=-1'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('limit=-5 不生效（要求 > 0）', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/queries?limit=-5'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data.logs)).toBe(true)
  })
})

describe('Performance Queries API - DELETE /api/performance/queries', () => {
  // ---------------- 成功路径 ----------------
  it('默认 target=logs，应返回 message Cleared logs', async () => {
    const response = await DELETE(req('http://localhost:3000/api/performance/queries', 'DELETE'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.message).toBe('Cleared logs')
  })

  it('target=logs 应成功', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/queries?target=logs', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Cleared logs')
  })

  it('target=cache 应清缓存并返回 Cleared cache', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/queries?target=cache', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Cleared cache')
  })

  it('target=all 应清日志+缓存+统计并返回 Cleared all', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/queries?target=all', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Cleared all')
  })

  it('target=all 后 stats.totalQueries 应被重置为 0', async () => {
    await DELETE(req('http://localhost:3000/api/performance/queries?target=all', 'DELETE'))
    const response = await GET(req('http://localhost:3000/api/performance/queries'))
    const data = await response.json()

    expect(data.data.stats.totalQueries).toBe(0)
  })

  // ---------------- 非法参数路径 ----------------
  it('未知 target 不执行任何清理但仍返回 200 与对应 message', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/queries?target=bogus', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.message).toBe('Cleared bogus')
  })

  // ---------------- 边界值 ----------------
  it('target 为空字符串时应回落到默认 logs', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/queries?target=', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Cleared logs')
  })

  it('连续两次 DELETE 均应成功', async () => {
    const a = await DELETE(req('http://localhost:3000/api/performance/queries', 'DELETE'))
    const b = await DELETE(req('http://localhost:3000/api/performance/queries', 'DELETE'))

    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
  })
})

describe('Performance Queries API - POST /api/performance/queries', () => {
  // ⚠️ 已知实现缺陷（详见 docs/reports/2026-12-23-R314-B-frontend-api-tests.md）：
  // POST 的 body.queryFn 期望是一个「函数」，但 HTTP body 是 JSON，函数无法序列化，
  // 因此真实请求里 queryFn 必然缺失 → 永远走 400 分支（除非客户端伪造非函数值）。
  // 本用例按当前真实可达行为断言。
  it('【已知缺陷】JSON body 无法携带函数，合法 query 也仍返回 400', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queryFn: async () => [{ id: 1 }],
        query: 'SELECT * FROM t',
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    // JSON.stringify 会丢弃函数属性 → body 中只剩 query → 走 400
    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Missing queryFn or query')
  })

  it('queryFn 为非函数字符串时应返回 500（调用时抛错被 catch）', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queryFn: 'not-a-function',
        query: 'SELECT 1',
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Internal server error')
  })

  // ---------------- 非法参数路径 ----------------
  it('缺少 queryFn 应返回 400 Missing queryFn or query', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'SELECT 1' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Missing queryFn or query')
  })

  it('缺少 query 应返回 400', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queryFn: async () => 1 }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('Missing queryFn or query')
  })

  it('空 body 应返回 400', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  // ---------------- 边界值 ----------------
  it('非法 JSON 应返回 400 而非 500（R323-C）', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })
})
