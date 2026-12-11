/**
 * 智能体核心域边界回归测试 —— core/middleware.ts
 *
 * 覆盖 withAgentAuth / withPermissions / withAnyPermission 三条中间件路径：
 *  - 缺失 / 格式错误的 Authorization 头 → 401
 *  - token 校验失败 → 401
 *  - 权限不足 → 403
 *  - 权限满足 → 放行并把 AgentContext 传给 handler
 *  - updateAgentLastActive 抛错 → 500（异常不被吞掉）
 */

// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mockUpdateAgentLastActive = vi.fn(async (_agentId: string) => undefined)

vi.mock('@/lib/agents/core/repository', () => ({
  updateAgentLastActive: (agentId: string) => mockUpdateAgentLastActive(agentId),
  getAgentById: vi.fn(),
  createAgent: vi.fn(),
  initializeAgentTables: vi.fn(),
  updateAgentStatus: vi.fn(),
  mapRowToAgent: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/agents/core/auth-service', async () => {
  const actual = await vi.importActual<typeof import('@/lib/agents/core/auth-service')>(
    '@/lib/agents/core/auth-service'
  )
  return {
    ...actual,
    verifyAgentToken: vi.fn(),
  }
})

import {
  withAgentAuth,
  withPermissions,
  withAnyPermission,
  type AgentContext,
} from '@/lib/agents/core/middleware'
import { verifyAgentToken } from '@/lib/agents/core/auth-service'

const verifyMock = vi.mocked(verifyAgentToken)

function makeRequest(authHeader?: string): NextRequest {
  const headers: Record<string, string> = {}
  if (authHeader !== undefined) headers.authorization = authHeader
  return new NextRequest('http://localhost/api/agents/test', { headers })
}

async function okHandler(_req: NextRequest, ctx: AgentContext): Promise<NextResponse> {
  return NextResponse.json({ success: true, agentId: ctx.agentId })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUpdateAgentLastActive.mockResolvedValue(undefined)
})

describe('withAgentAuth', () => {
  it('缺少 Authorization 头返回 401 UNAUTHORIZED', async () => {
    const res = await withAgentAuth(makeRequest(), okHandler)
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.code).toBe('UNAUTHORIZED')
    expect(body.error.message).toMatch(/Missing authorization header/i)
    expect(body.meta.requestId).toMatch(/^req_/)
  })

  it('Authorization 头不是 Bearer 前缀返回 401', async () => {
    const res = await withAgentAuth(makeRequest('Basic abc'), okHandler)
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('UNAUTHORIZED')
  })

  it('token 校验返回 null 时返回 401 INVALID_TOKEN', async () => {
    verifyMock.mockResolvedValue(null)
    const res = await withAgentAuth(makeRequest('Bearer bad'), okHandler)
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error.code).toBe('INVALID_TOKEN')
    expect(body.error.message).toMatch(/Invalid or expired token/i)
  })

  it('校验通过时调用 handler 并透传 agentId', async () => {
    verifyMock.mockResolvedValue({
      agentId: 'agent-7',
      role: 'executor',
      permissions: ['read:tasks'],
    })
    const handler = vi.fn(
      async (_req: NextRequest, _ctx: AgentContext): Promise<NextResponse> =>
        NextResponse.json({ success: true })
    )
    const res = await withAgentAuth(makeRequest('Bearer good'), handler)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    const ctx = handler.mock.calls[0]?.[1]
    expect(ctx?.agentId).toBe('agent-7')
    expect(ctx?.role).toBe('executor')
    expect(ctx?.permissions).toEqual(['read:tasks'])
    expect(ctx?.requestId).toMatch(/^req_/)
  })

  it('校验通过时会更新智能体最后活跃时间', async () => {
    verifyMock.mockResolvedValue({
      agentId: 'agent-7',
      role: 'executor',
      permissions: [],
    })
    await withAgentAuth(makeRequest('Bearer good'), okHandler)
    expect(mockUpdateAgentLastActive).toHaveBeenCalledWith('agent-7')
  })

  it('updateAgentLastActive 抛错时返回 500 INTERNAL_ERROR', async () => {
    verifyMock.mockResolvedValue({
      agentId: 'agent-7',
      role: 'executor',
      permissions: [],
    })
    mockUpdateAgentLastActive.mockRejectedValue(new Error('db down'))
    const res = await withAgentAuth(makeRequest('Bearer good'), okHandler)
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error.code).toBe('INTERNAL_ERROR')
    expect(body.error.message).toBe('db down')
  })

  it('Bearer 前缀后无 token 时返回 401 且不崩栈', async () => {
    verifyMock.mockResolvedValue(null)
    const res = await withAgentAuth(makeRequest('Bearer '), okHandler)
    expect(res.status).toBe(401)
    // 无论 header 被 trim 成 'Bearer' 还是保留空格，都不应放行
    expect((await res.json()).success).toBe(false)
  })
})

describe('withPermissions', () => {
  it('缺少全部权限返回 403 FORBIDDEN', async () => {
    verifyMock.mockResolvedValue({
      agentId: 'a',
      role: 'r',
      permissions: ['read:tasks'],
    })
    const res = await withPermissions('write:tasks')(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.error.message).toMatch(/Insufficient permissions/i)
  })

  it('权限不全时返回 403（全部语义）', async () => {
    verifyMock.mockResolvedValue({
      agentId: 'a',
      role: 'r',
      permissions: ['read:tasks', 'write:tasks'],
    })
    const res = await withPermissions('read:tasks', 'delete:tasks')(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(403)
  })

  it('权限齐全时放行', async () => {
    verifyMock.mockResolvedValue({
      agentId: 'a',
      role: 'r',
      permissions: ['read:tasks', 'write:tasks'],
    })
    const res = await withPermissions('read:tasks', 'write:tasks')(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)
  })

  it('无任何权限要求时放行', async () => {
    verifyMock.mockResolvedValue({ agentId: 'a', role: 'r', permissions: [] })
    const res = await withPermissions()(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(200)
  })

  it('认证失败优先于权限判断（401 而非 403）', async () => {
    verifyMock.mockResolvedValue(null)
    const res = await withPermissions('write:tasks')(makeRequest('Bearer bad'), okHandler)
    expect(res.status).toBe(401)
  })

  it('通配权限 manage:* 可通过 manage:wallet 要求', async () => {
    verifyMock.mockResolvedValue({ agentId: 'a', role: 'r', permissions: ['manage:*'] })
    const res = await withPermissions('manage:wallet')(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(200)
  })
})

describe('withAnyPermission', () => {
  it('命中任意一个权限即放行', async () => {
    verifyMock.mockResolvedValue({
      agentId: 'a',
      role: 'r',
      permissions: ['write:tasks'],
    })
    const res = await withAnyPermission('read:users', 'write:tasks')(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(200)
  })

  it('全部权限不命中返回 403', async () => {
    verifyMock.mockResolvedValue({ agentId: 'a', role: 'r', permissions: ['read:tasks'] })
    const res = await withAnyPermission('write:users', 'delete:users')(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(403)
  })

  it('无任何权限要求时放行', async () => {
    verifyMock.mockResolvedValue({ agentId: 'a', role: 'r', permissions: [] })
    const res = await withAnyPermission()(makeRequest('Bearer t'), okHandler)
    expect(res.status).toBe(200)
  })

  it('认证失败返回 401', async () => {
    verifyMock.mockResolvedValue(null)
    const res = await withAnyPermission('write:tasks')(makeRequest('Bearer bad'), okHandler)
    expect(res.status).toBe(401)
  })
})
