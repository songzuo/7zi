/**
 * T645: /api/audit/logs 鉴权与数值守卫回归
 * - 鉴权复用相邻端点 src/app/api/auth/audit-logs 的模式：
 *   Bearer + verify()；无/坏 token → 401；非管理员 → 403
 * - limit/offset：非有限（NaN/Infinity/非数字）回落默认值；负数回落下限；
 *   小数取整；limit 超上限 1000 截断（与仓内列表上限同族）
 * - sortBy/sortOrder 非法枚举回落默认值
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '../route'
import { GET as GET_DETAIL } from '../[id]/route'

const mockVerify = vi.fn()
const mockQuery = vi.fn(async (opts: Record<string, unknown>) => ({
  logs: [],
  total: 0,
  offset: (opts.offset as number) ?? 0,
  limit: (opts.limit as number) ?? 100,
}))
const mockGetById = vi.fn(async () => null)

vi.mock('@/lib/auth/jwt', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
}))

vi.mock('@/lib/audit/audit-logger', () => ({
  getAuditLogger: () => ({ query: mockQuery, getById: mockGetById }),
}))

function req(path: string, token?: string): NextRequest {
  const headers = new Headers()
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`)
  return new NextRequest(new URL(`http://localhost:3000${path}`), { headers })
}

const ADMIN = { valid: true, payload: { role: 'admin', permissions: [] } }

beforeEach(() => {
  mockVerify.mockReset()
  mockVerify.mockResolvedValue(ADMIN)
  mockQuery.mockClear()
  mockGetById.mockClear()
})

describe('T645 audit/logs auth', () => {
  it('无 Authorization 头 → 401 且不查询', async () => {
    const res = await GET(req('/api/audit/logs'))
    expect(res.status).toBe(401)
    expect(mockQuery).not.toHaveBeenCalled()
  })

  it('verify 失败 → 401 且不查询', async () => {
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    const res = await GET(req('/api/audit/logs', 'bad-token'))
    expect(res.status).toBe(401)
    expect(mockQuery).not.toHaveBeenCalled()
  })

  it('已登录但非管理员 → 403 且不查询', async () => {
    mockVerify.mockResolvedValue({
      valid: true,
      payload: { role: 'user', permissions: ['read:own'] },
    })
    const res = await GET(req('/api/audit/logs', 'user-token'))
    expect(res.status).toBe(403)
    expect(mockQuery).not.toHaveBeenCalled()
  })

  it('管理员（role=admin）→ 200', async () => {
    const res = await GET(req('/api/audit/logs', 'admin-token'))
    expect(res.status).toBe(200)
    expect(mockQuery).toHaveBeenCalledTimes(1)
  })

  it('持 access:audit_log 权限的非 admin 角色 → 200', async () => {
    mockVerify.mockResolvedValue({
      valid: true,
      payload: { role: 'auditor', permissions: ['access:audit_log'] },
    })
    const res = await GET(req('/api/audit/logs', 'auditor-token'))
    expect(res.status).toBe(200)
    expect(mockQuery).toHaveBeenCalledTimes(1)
  })
})

describe('T645 audit/logs numeric guards', () => {
  async function queryOpts(path: string) {
    const res = await GET(req(path, 'admin-token'))
    expect(res.status).toBe(200)
    return mockQuery.mock.calls.at(-1)![0] as Record<string, unknown>
  }

  it('未传 limit/offset → 默认 100/0', async () => {
    const opts = await queryOpts('/api/audit/logs')
    expect(opts.limit).toBe(100)
    expect(opts.offset).toBe(0)
  })

  it('limit=abc（NaN）→ 回落默认 100', async () => {
    const opts = await queryOpts('/api/audit/logs?limit=abc')
    expect(opts.limit).toBe(100)
  })

  it('limit=Infinity → 回落默认 100', async () => {
    const opts = await queryOpts('/api/audit/logs?limit=Infinity')
    expect(opts.limit).toBe(100)
  })

  it('limit=-5 → 回落下限 1', async () => {
    const opts = await queryOpts('/api/audit/logs?limit=-5')
    expect(opts.limit).toBe(1)
  })

  it('limit=2.9 小数 → 取整 2', async () => {
    const opts = await queryOpts('/api/audit/logs?limit=2.9')
    expect(opts.limit).toBe(2)
  })

  it('limit=1001 → 截断到上限 1000（不报错）', async () => {
    const opts = await queryOpts('/api/audit/logs?limit=1001')
    expect(opts.limit).toBe(1000)
  })

  it('offset=-1 → 回落下限 0', async () => {
    const opts = await queryOpts('/api/audit/logs?offset=-1')
    expect(opts.offset).toBe(0)
  })

  it('offset=abc（NaN）→ 回落默认 0', async () => {
    const opts = await queryOpts('/api/audit/logs?offset=abc')
    expect(opts.offset).toBe(0)
  })

  it('offset=Infinity → 回落默认 0', async () => {
    const opts = await queryOpts('/api/audit/logs?offset=Infinity')
    expect(opts.offset).toBe(0)
  })

  it('offset=3.7 小数 → 取整 3', async () => {
    const opts = await queryOpts('/api/audit/logs?offset=3.7')
    expect(opts.offset).toBe(3)
  })

  it('合法参数透传不变（limit=50 offset=10 sortBy=userId sortOrder=asc）', async () => {
    const opts = await queryOpts(
      '/api/audit/logs?limit=50&offset=10&sortBy=userId&sortOrder=asc'
    )
    expect(opts.limit).toBe(50)
    expect(opts.offset).toBe(10)
    expect(opts.sortBy).toBe('userId')
    expect(opts.sortOrder).toBe('asc')
  })

  it('sortBy/sortOrder 非法枚举 → 回落 timestamp/desc', async () => {
    const opts = await queryOpts('/api/audit/logs?sortBy=bogus&sortOrder=sideways')
    expect(opts.sortBy).toBe('timestamp')
    expect(opts.sortOrder).toBe('desc')
  })

  it('T1002：合法 action/status 透传', async () => {
    const opts = await queryOpts('/api/audit/logs?action=CREATE&status=success')
    expect(opts.action).toBe('CREATE')
    expect(opts.status).toBe('success')
  })

  it('T1002：非法 action/status → 忽略该过滤（回落 undefined）', async () => {
    const opts = await queryOpts('/api/audit/logs?action=BOGUS&status=partial')
    expect(opts.action).toBeUndefined()
    expect(opts.status).toBeUndefined()
  })

  it('T1002：startTime/endTime 非法日期 → 400 且不查询', async () => {
    for (const qs of ['?startTime=abc', '?endTime=2026-99-99']) {
      const res = await GET(req(`/api/audit/logs${qs}`, 'admin-token'))
      expect(res.status).toBe(400)
    }
    expect(mockQuery).not.toHaveBeenCalled()
  })

  it('T1002：合法 startTime/endTime 透传为 Date', async () => {
    const opts = await queryOpts('/api/audit/logs?startTime=2026-01-01T00:00:00Z&endTime=2026-01-02T00:00:00Z')
    expect(opts.startTime).toBeInstanceOf(Date)
    expect(opts.endTime).toBeInstanceOf(Date)
  })
})

describe('T645 audit/logs/[id] auth', () => {
  it('无 Authorization 头 → 401 且不读详情', async () => {
    const res = await GET_DETAIL(req('/api/audit/logs/abc'), {
      params: Promise.resolve({ id: 'abc' }),
    })
    expect(res.status).toBe(401)
    expect(mockGetById).not.toHaveBeenCalled()
  })

  it('管理员 → 放行（mock 返回 null 时 404）', async () => {
    const res = await GET_DETAIL(req('/api/audit/logs/abc', 'admin-token'), {
      params: Promise.resolve({ id: 'abc' }),
    })
    expect(res.status).toBe(404)
    expect(mockGetById).toHaveBeenCalledWith('abc')
  })
})
