/**
 * R317-A — GET /api/audit/logs/[id] 契约测试
 *
 * 实现要点（以 src/app/api/audit/logs/[id]/route.ts 为准）：
 * - 动态路由 params 是 Promise，必须 await params。
 * - 鉴权走 requireAuditAdmin（src/lib/audit/route-guards.ts）：
 *   无/非 Bearer → 401 { error: 'Authorization required' }；
 *   verify 失败 → 401 { error: 'Invalid token' }；非管理员 → 403 { error: 'Admin access required' }。
 * - id 为空 → 400 { error: 'Log ID is required' }。
 * - getAuditLogger().getById(id) → null → 404 { error: 'Audit log not found' }。
 * - 成功 → 200，响应体就是日志对象本身（不包 success/data）。
 * - 异常 → 500 { error: 'Failed to get audit log detail' }。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  verify: vi.fn(),
  getAuditLogger: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: (...a: unknown[]) => h.verify(...a),
}))

vi.mock('@/lib/audit/audit-logger', () => ({
  getAuditLogger: (...a: unknown[]) => h.getAuditLogger(...a),
}))

import { GET } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function detailReq(token?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/audit/logs/log-1', {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.verify.mockResolvedValue({
    valid: true,
    payload: { sub: 'admin-1', role: 'admin', permissions: ['access:audit_log'] },
  })
  h.getAuditLogger.mockReturnValue({
    getById: vi.fn(async () => ({ id: 'log-1', eventType: 'login_success', severity: 'info' })),
  })
})

describe('GET /api/audit/logs/[id] —— 成功路径', () => {
  it('管理员查询存在的日志 → 200，响应体为日志对象本身', async () => {
    const res = await GET(detailReq(VALID_TOKEN), params('log-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.id).toBe('log-1')
    expect(body.eventType).toBe('login_success')
    expect(body.success).toBeUndefined()
    expect(h.getAuditLogger().getById).toHaveBeenCalledWith('log-1')
  })

  it('params 为 Promise：路由 await 后取到的 id 与解析值一致', async () => {
    h.getAuditLogger.mockReturnValue({
      getById: vi.fn(async (id: string) => ({ id, eventType: 'logout' })),
    })
    const p = Promise.resolve({ id: 'log-9' })
    expect(typeof p.then).toBe('function')

    const res = await GET(detailReq(VALID_TOKEN), { params: p })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.id).toBe('log-9')
    expect(h.getAuditLogger().getById).toHaveBeenCalledWith('log-9')
  })
})

describe('GET /api/audit/logs/[id] —— 鉴权失败', () => {
  it('无 Authorization → 401 且不查日志', async () => {
    const res = await GET(detailReq(), params('log-1'))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('Authorization required')
    expect(h.getAuditLogger).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/audit/logs/log-1', {
        headers: { authorization: 'Token abcdefghij' },
      }),
      params('log-1')
    )
    expect(res.status).toBe(401)
    expect(h.getAuditLogger).not.toHaveBeenCalled()
  })

  it('token 验签失败 → 401', async () => {
    h.verify.mockResolvedValue({ valid: false, payload: null })
    const res = await GET(detailReq(VALID_TOKEN), params('log-1'))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('Invalid token')
    expect(h.getAuditLogger).not.toHaveBeenCalled()
  })

  it('非管理员 → 403 且不查日志', async () => {
    h.verify.mockResolvedValue({
      valid: true,
      payload: { role: 'user', permissions: ['read:task'] },
    })
    const res = await GET(detailReq(VALID_TOKEN), params('log-1'))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toBe('Admin access required')
    expect(h.getAuditLogger).not.toHaveBeenCalled()
  })
})

describe('GET /api/audit/logs/[id] —— 边界与异常', () => {
  it('空 id → 400 { error: "Log ID is required" }', async () => {
    const res = await GET(detailReq(VALID_TOKEN), params(''))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('Log ID is required')
    expect(h.getAuditLogger).not.toHaveBeenCalled()
  })

  it('日志不存在 → 404', async () => {
    h.getAuditLogger.mockReturnValue({ getById: vi.fn(async () => null) })
    const res = await GET(detailReq(VALID_TOKEN), params('ghost'))
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error).toBe('Audit log not found')
  })

  it('超大 id / 特殊字符 id 原样透传给存储层（不做形态校验）', async () => {
    const weirdId = 'x'.repeat(512)
    const res = await GET(detailReq(VALID_TOKEN), params(weirdId))
    expect(res.status).toBe(200)
    expect(h.getAuditLogger().getById).toHaveBeenCalledWith(weirdId)
  })

  it('存储层抛错 → 500 且返回固定错误信息', async () => {
    h.getAuditLogger.mockReturnValue({
      getById: vi.fn(async () => {
        throw new Error('db down')
      }),
    })
    const res = await GET(detailReq(VALID_TOKEN), params('log-1'))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Failed to get audit log detail')
  })
})
