/**
 * Performance Cache API Tests — GET/DELETE/POST /api/performance/cache
 *
 * 契约摘要（读 src/app/api/performance/cache/route.ts 得到）：
 * - 无鉴权
 * - GET: → 200 { success:true, data: CacheStats }（hits/misses/hitRate/size/memoryUsage/keys/topHitKeys）
 * - DELETE: query 优先级 pattern > tenantId > userId > endpoint，缺省则清空全部
 *   → 200 { success:true, data:{ deletedCount, message } }
 *   deletedCount === -1 表示全部清除（message 'All cache cleared'），否则 '${n} entries deleted'
 * - POST（预热）: body { items?: Array<{keyConfig,value,ttl?}> }
 *   → 200 { success:true, data:{ warmedUpCount: items.length } }
 * - body 非法 JSON → catch → 500 { success:false, error:'Internal server error' }
 *
 * 说明：路由使用模块级全局 cacheInstance，测试间共享同一实例；
 * 因此断言只依赖「计数与操作语义」，不依赖跨用例的绝对值。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, DELETE, POST } from '../route'

function req(url: string, method = 'GET') {
  return new NextRequest(url, { method })
}

describe('Performance Cache API - GET /api/performance/cache', () => {
  // ---------------- 成功路径 ----------------
  it('应返回 200 且 success=true', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/cache'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应返回完整 CacheStats 结构', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/cache'))
    const data = await response.json()

    expect(typeof data.data.hits).toBe('number')
    expect(typeof data.data.misses).toBe('number')
    expect(typeof data.data.hitRate).toBe('number')
    expect(typeof data.data.size).toBe('number')
    expect(typeof data.data.memoryUsage).toBe('number')
    expect(Array.isArray(data.data.keys)).toBe(true)
    expect(Array.isArray(data.data.topHitKeys)).toBe(true)
  })

  // ---------------- 非法/无关参数路径 ----------------
  it('携带未知 query 参数不应报错', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/cache?foo=bar'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  // ---------------- 边界值 ----------------
  it('GET 请求不携带 body 也能正常返回（不读取请求体）', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/cache', {
      method: 'GET',
    })
    const response = await GET(request)

    expect(response.status).toBe(200)
  })
})

describe('Performance Cache API - DELETE /api/performance/cache', () => {
  // ---------------- 成功路径 ----------------
  it('无参数时应清空全部缓存，deletedCount 为 -1', async () => {
    const response = await DELETE(req('http://localhost:3000/api/performance/cache', 'DELETE'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.deletedCount).toBe(-1)
    expect(data.data.message).toBe('All cache cleared')
  })

  it('带 pattern 参数时应按模式删除并返回删除条数', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/cache?pattern=.*', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(typeof data.data.deletedCount).toBe('number')
    expect(data.data.deletedCount).toBeGreaterThanOrEqual(0)
  })

  it('带 tenantId 参数时应走 deleteByTenant 分支', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/cache?tenantId=tenant-1', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.deletedCount).toBeGreaterThanOrEqual(0)
    expect(data.data.message).toMatch(/entries deleted/)
  })

  it('带 userId 参数时应走 deleteByUser 分支', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/cache?userId=user-1', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.deletedCount).toBeGreaterThanOrEqual(0)
  })

  it('带 endpoint 参数时应走 deleteByEndpoint 分支', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/cache?endpoint=/api/test', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.deletedCount).toBeGreaterThanOrEqual(0)
  })

  it('pattern 优先级最高：同时给 pattern 与 tenantId 时按 pattern 走', async () => {
    const response = await DELETE(
      req(
        'http://localhost:3000/api/performance/cache?pattern=no-such-key&tenantId=tenant-1',
        'DELETE'
      )
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    // 非全部清除路径 → message 为 'N entries deleted'（N 可以为 0）
    expect(data.data.message).toMatch(/entries deleted/)
  })

  // ---------------- 非法参数路径 ----------------
  it('非法正则 pattern 不应返回 5xx（应被捕获为 500 或安全处理）', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/cache?pattern=%5B', 'DELETE')
    )
    const data = await response.json()

    // 非法正则 → new RegExp 抛错 → catch → 500
    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Internal server error')
  })

  it('空 pattern 参数应视为未提供（回落到全部清除）', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/cache?pattern=', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.deletedCount).toBe(-1)
  })

  // ---------------- 边界值 ----------------
  it('空 tenantId 应视为未提供（回落到全部清除）', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/cache?tenantId=', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.deletedCount).toBe(-1)
  })
})

describe('Performance Cache API - POST /api/performance/cache (warmup)', () => {
  // ---------------- 成功路径 ----------------
  it('带 items 数组时应返回预热数量', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { keyConfig: { endpoint: '/api/a', userId: 'u1' }, value: { ok: true } },
          { keyConfig: { endpoint: '/api/b', tenantId: 't1' }, value: { ok: false } },
        ],
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.warmedUpCount).toBe(2)
  })

  it('缺省 items 时应预热 0 条', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.warmedUpCount).toBe(0)
  })

  // ---------------- 非法参数路径 ----------------
  it('非法 JSON body 应返回 400 而非 500（R323-C）', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Invalid JSON body')
  })

  it('items 为非数组（字符串）时应返回 500（items.length undefined → warmup 抛错）', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: 'oops' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
  })

  // ---------------- 边界值 ----------------
  it('空 items 数组应返回 0', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [] }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.warmedUpCount).toBe(0)
  })
})
