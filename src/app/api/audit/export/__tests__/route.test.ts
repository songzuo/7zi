/**
 * T645: /api/audit/export 鉴权与数值守卫回归
 * - 鉴权复用相邻端点 src/app/api/auth/audit-logs 的模式：
 *   Bearer + verify()；无/坏 token → 401；非管理员 → 403
 * - maxRecords：既有明确上限常量 100000 与默认 10000 保留（见 T645 报告）；
 *   非有限（NaN/Infinity/非数字）回落默认 10000；负数回落下限 1；小数取整；
 *   超上限 100000 截断到既定上限（不再 400，与列表端点截断口径一致）
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '../route'

const mockVerify = vi.fn()
const mockExport = vi.fn(
  async (opts: { maxRecords?: number }) =>
    `exported:${opts.maxRecords ?? 'undefined'}`
)

vi.mock('@/lib/auth/jwt', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
}))

vi.mock('@/lib/audit/audit-logger', () => ({
  getAuditLogger: () => ({ export: mockExport }),
}))

function req(path: string, token?: string): NextRequest {
  const headers = new Headers()
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`)
  return new NextRequest(new URL(`http://localhost:3000${path}`), { headers })
}

const ADMIN = { valid: true, payload: { role: 'admin', permissions: [] } }
const BASE = '/api/audit/export?format=json&startTime=2026-01-01T00:00:00Z&endTime=2026-01-02T00:00:00Z'

beforeEach(() => {
  mockVerify.mockReset()
  mockVerify.mockResolvedValue(ADMIN)
  mockExport.mockClear()
})

describe('T645 audit/export auth', () => {
  it('无 Authorization 头 → 401 且不导出', async () => {
    const res = await GET(req(BASE))
    expect(res.status).toBe(401)
    expect(mockExport).not.toHaveBeenCalled()
  })

  it('verify 失败 → 401 且不导出', async () => {
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    const res = await GET(req(BASE, 'bad-token'))
    expect(res.status).toBe(401)
    expect(mockExport).not.toHaveBeenCalled()
  })

  it('已登录但非管理员 → 403 且不导出', async () => {
    mockVerify.mockResolvedValue({
      valid: true,
      payload: { role: 'user', permissions: ['read:own'] },
    })
    const res = await GET(req(BASE, 'user-token'))
    expect(res.status).toBe(403)
    expect(mockExport).not.toHaveBeenCalled()
  })

  it('管理员 → 200 且正常导出', async () => {
    const res = await GET(req(BASE, 'admin-token'))
    expect(res.status).toBe(200)
    expect(mockExport).toHaveBeenCalledTimes(1)
  })
})

describe('T645 audit/export maxRecords numeric guards', () => {
  async function exportedMaxRecords(suffix: string) {
    const res = await GET(req(`${BASE}${suffix}`, 'admin-token'))
    expect(res.status).toBe(200)
    const opts = mockExport.mock.calls.at(-1)![0] as { maxRecords?: number }
    return opts.maxRecords
  }

  it('未传 maxRecords → 默认 10000', async () => {
    expect(await exportedMaxRecords('')).toBe(10000)
  })

  it('maxRecords=abc（NaN）→ 回落默认 10000', async () => {
    expect(await exportedMaxRecords('&maxRecords=abc')).toBe(10000)
  })

  it('maxRecords=Infinity → 回落默认 10000', async () => {
    expect(await exportedMaxRecords('&maxRecords=Infinity')).toBe(10000)
  })

  it('maxRecords=-100 → 回落下限 1', async () => {
    expect(await exportedMaxRecords('&maxRecords=-100')).toBe(1)
  })

  it('maxRecords=0 → 回落下限 1（旧实现 0 经下游 || 变成 100 的静默改义消除）', async () => {
    expect(await exportedMaxRecords('&maxRecords=0')).toBe(1)
  })

  it('maxRecords=12.9 小数 → 取整 12', async () => {
    expect(await exportedMaxRecords('&maxRecords=12.9')).toBe(12)
  })

  it('maxRecords=100001 → 截断到既定上限 100000（不报错）', async () => {
    expect(await exportedMaxRecords('&maxRecords=100001')).toBe(100000)
  })

  it('maxRecords=100000 恰上限 → 透传 100000', async () => {
    expect(await exportedMaxRecords('&maxRecords=100000')).toBe(100000)
  })

  it('maxRecords=500 合法值 → 透传不变', async () => {
    expect(await exportedMaxRecords('&maxRecords=500')).toBe(500)
  })
})

describe('T1002 audit/export action/status whitelist', () => {
  it('合法 action/status 透传', async () => {
    const res = await GET(req(`${BASE}&action=EXPORT&status=failure`, 'admin-token'))
    expect(res.status).toBe(200)
    const opts = mockExport.mock.calls.at(-1)![0] as Record<string, unknown>
    expect(opts.action).toBe('EXPORT')
    expect(opts.status).toBe('failure')
  })

  it('非法 action/status → 忽略该过滤', async () => {
    const res = await GET(req(`${BASE}&action=BOGUS&status=partial`, 'admin-token'))
    expect(res.status).toBe(200)
    const opts = mockExport.mock.calls.at(-1)![0] as Record<string, unknown>
    expect(opts.action).toBeUndefined()
    expect(opts.status).toBeUndefined()
  })
})
