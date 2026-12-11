/**
 * T747 — POST /api/rate-limit/* 分支覆盖（真实路由真跑）
 *
 * 【mock 边界】仅 mock 外部层：`@/lib/rate-limiting-gateway` 的
 * createRateLimitingGateway 工厂（Redis 连接边界）。该路由并不执行真实
 * check()/计数限流 —— 它只是管理面演示端点：GET health/stats/keys/status
 * 回显 + POST adjust/reset。本测试以可控 storage 桩验证路由派生逻辑真跑：
 * pathname 路由分发、adjust 参数校验、reset 路径参数解析、未知路径 404、
 * 非法 JSON 与存储抛错的 500 信封。429/窗口重置语义在源码中不存在，
 * 见 T747 报告「未覆盖/不存在分支」——不虚构断言。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const hoisted = vi.hoisted(() => ({
  storage: {
    isConnected: vi.fn(async () => true),
    getType: vi.fn(() => 'memory'),
  },
  shouldThrow: { current: false },
}))

vi.mock('@/lib/rate-limiting-gateway', () => ({
  createRateLimitingGateway: () => {
    if (hoisted.shouldThrow.current) throw new Error('gateway boom')
    return { storage: hoisted.storage }
  },
}))

import { GET, POST } from '../route'

function req(path: string, init?: RequestInit) {
  return new NextRequest(`http://localhost${path}`, init)
}
function postReq(path: string, body: unknown) {
  return req(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  hoisted.shouldThrow.current = false
  hoisted.storage.isConnected.mockResolvedValue(true)
  hoisted.storage.getType.mockReturnValue('memory')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('T747 rate-limit GET', () => {
  it('health: 存储连通回 healthy + type/timestamp', async () => {
    const res = await GET(req('/api/rate-limit/health'))
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.success).toBe(true)
    expect(j.data.status).toBe('healthy')
    expect(j.data.storage).toEqual({ type: 'memory', connected: true })
    expect(typeof j.data.timestamp).toBe('string')
  })

  it('health: 存储断开回 unhealthy', async () => {
    hoisted.storage.isConnected.mockResolvedValue(false)
    const res = await GET(req('/api/rate-limit/health'))
    const j = await res.json()
    expect(j.data.status).toBe('unhealthy')
    expect(j.data.storage.connected).toBe(false)
  })

  it('stats: 演示统计自洽（allowed+rejected=total, rate 派生）', async () => {
    const res = await GET(req('/api/rate-limit/stats'))
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.data.allowedRequests + j.data.rejectedRequests).toBe(j.data.totalRequests)
    expect(j.data.rejectionRate).toBeCloseTo(
      j.data.rejectedRequests / j.data.totalRequests,
      10
    )
    expect(j.data.byLayer.global).toBeDefined()
    expect(j.data.storage.type).toBe('memory')
  })

  it('keys: 返回演示键列表与 count/cursor 一致', async () => {
    const res = await GET(req('/api/rate-limit/keys'))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.data.keys).toContain('ip:192.168.1.100')
    expect(j.data.keys).toContain('api-key:sk_live_456')
    expect(j.data.count).toBe(j.data.keys.length)
    expect(j.data.cursor).toBe(j.data.keys.length)
  })

  it('keys: 带 pattern/count 参数仍回演示列表（源码忽略参数）', async () => {
    const res = await GET(req('/api/rate-limit/keys?pattern=user:*&count=5'))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.data.count).toBe(6)
  })

  it('status/api-key: token-bucket 算法回显与 key 拼接', async () => {
    const res = await GET(req('/api/rate-limit/status/api-key/sk_test_999'))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.data.key).toBe('api-key:sk_test_999')
    expect(j.data.layer).toBe('api-key')
    expect(j.data.algorithm).toBe('token-bucket')
    expect(j.data.limit).toBe(100)
    expect(j.data.resetTime).toBeGreaterThan(Date.now())
  })

  it('status/ip: 非 api-key 层回 sliding-window', async () => {
    const res = await GET(req('/api/rate-limit/status/ip/10.0.0.9'))
    const j = await res.json()
    expect(j.data.key).toBe('ip:10.0.0.9')
    expect(j.data.algorithm).toBe('sliding-window')
    expect(j.data.remaining).toBeGreaterThanOrEqual(50)
    expect(j.data.currentCount).toBeLessThan(50)
  })

  it('status/user: 维度隔离回显各自 identifier', async () => {
    const a = await (await GET(req('/api/rate-limit/status/user/alice'))).json()
    const b = await (await GET(req('/api/rate-limit/status/user/bob'))).json()
    expect(a.data.key).toBe('user:alice')
    expect(b.data.key).toBe('user:bob')
  })

  it('未知 GET 路径 → 404', async () => {
    const res = await GET(req('/api/rate-limit/nope'))
    expect(res.status).toBe(404)
  })

  it('裸 /api/rate-limit → 404', async () => {
    const res = await GET(req('/api/rate-limit'))
    expect(res.status).toBe(404)
  })

  it('gateway 工厂抛错 → 500 错误信封', async () => {
    hoisted.shouldThrow.current = true
    const res = await GET(req('/api/rate-limit/health'))
    expect(res.status).toBe(500)
    const j = await res.json()
    expect(j.success).toBe(false)
  })
})

describe('T747 rate-limit POST', () => {
  it('adjust: key+layer 齐全 → 200 成功消息', async () => {
    const res = await POST(
      postReq('/api/rate-limit/adjust', { key: 'ip:1.2.3.4', layer: 'ip', newLimit: 500 })
    )
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.data.message).toBe('Rate limit adjusted successfully')
  })

  it('adjust: 缺 key → 400', async () => {
    const res = await POST(postReq('/api/rate-limit/adjust', { layer: 'ip' }))
    expect(res.status).toBe(400)
  })

  it('adjust: 缺 layer → 400', async () => {
    const res = await POST(postReq('/api/rate-limit/adjust', { key: 'ip:1.2.3.4' }))
    expect(res.status).toBe(400)
  })

  it('adjust: 空 body → 400', async () => {
    const res = await POST(postReq('/api/rate-limit/adjust', {}))
    expect(res.status).toBe(400)
  })

  it('adjust: resetCount/addTokens 携带不影响成功（源码忽略）', async () => {
    const res = await POST(
      postReq('/api/rate-limit/adjust', {
        key: 'user:u1',
        layer: 'user',
        resetCount: true,
        addTokens: 50,
      })
    )
    expect(res.status).toBe(200)
  })

  it('reset: 路径参数解析出 layer/identifier 并回 deleted', async () => {
    const res = await POST(postReq('/api/rate-limit/reset/ip/9.9.9.9', {}))
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.data.message).toBe('Rate limit reset successfully')
    expect(j.data.data).toEqual({ key: 'ip:9.9.9.9', deleted: true })
  })

  it('reset/api-key: 不同层维度各自回 key', async () => {
    const res = await POST(postReq('/api/rate-limit/reset/api-key/sk_live_1', {}))
    const j = await res.json()
    expect(j.data.data.key).toBe('api-key:sk_live_1')
  })

  it('reset: 缺 identifier 段 → 不匹配 reset 正则 → 404', async () => {
    const res = await POST(postReq('/api/rate-limit/reset/ip', {}))
    expect(res.status).toBe(404)
  })

  it('未知 POST 路径 → 404', async () => {
    const res = await POST(postReq('/api/rate-limit/whatever', { a: 1 }))
    expect(res.status).toBe(404)
  })

  it('非法 JSON body → 500（request.json() 抛错落外层 catch）', async () => {
    const res = await POST(postReq('/api/rate-limit/adjust', '{not-json'))
    expect(res.status).toBe(500)
  })

  it('POST 裸路径 → 404', async () => {
    const res = await POST(postReq('/api/rate-limit', {}))
    expect(res.status).toBe(404)
  })
})
