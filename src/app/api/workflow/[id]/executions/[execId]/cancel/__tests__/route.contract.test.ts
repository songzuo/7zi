/**
 * R330-B · 契约测试 — POST /api/workflow/[id]/executions/[execId]/cancel
 *
 * 背景（为什么要有这个文件）：
 *   同目录既有的 `route.test.ts`（本仓既有文件，本任务未改动）把
 *   `@/lib/auth/require-bearer` 整个 mock 成「永远鉴权通过」：
 *
 *       vi.mock('@/lib/auth/require-bearer', () => ({
 *         requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })),
 *       }))
 *
 *   于是路由的**鉴权契约（未授权 → 401）从未被验证过**：只要鉴权中间件坏了、
 *   或者路由忘了检查 `auth.ok`，既有测试依然全绿。本文件补齐这一维度。
 *
 * 覆盖点：
 *   - 方法契约：只导出 POST
 *   - 鉴权契约（走**真实** requireBearerAuth，仅 mock 底层的 authenticateToken）：
 *       无 Authorization 头 → 401
 *       非 Bearer 前缀 → 401
 *       Bearer token 为空 → 401
 *       token 校验失败 → 401
 *       401 时不得触碰执行监控服务（不产生副作用）
 *   - 资源契约：执行不存在 → 404；执行属于别的工作流 → 404（不泄露存在性）
 *   - 状态机契约：终态（completed/failed/cancelled）→ 400
 *   - 成功路径契约：→ 200 + {success,data,timestamp}，data.execution.status = 'cancelled'
 *   - 服务异常契约：cancelExecution 抛错 → 500
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

// ---- mocks ----
const { mockAuthenticateToken, mockMonitoring } = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockMonitoring: {
    getExecution: vi.fn(),
    cancelExecution: vi.fn(),
  },
}))

// 只替换底层的 token 校验，保留 requireBearerAuth 本身的真实逻辑（401 分支）。
vi.mock('@/lib/auth/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/service')>()
  return {
    ...actual,
    authenticateToken: (...args: unknown[]) => mockAuthenticateToken(...args),
  }
})

vi.mock('@/lib/workflow/monitoring', () => ({
  workflowMonitoring: mockMonitoring,
}))

import { POST } from '../route'

// ---- helpers ----
const WORKFLOW_ID = 'wf_1'
const EXEC_ID = 'exec_1'
const ROUTE_PATH = `/api/workflow/${WORKFLOW_ID}/executions/${EXEC_ID}/cancel`

function createRequest(authorization?: string): NextRequest {
  const headers: Record<string, string> = {}
  if (authorization !== undefined) headers.Authorization = authorization

  return new NextRequest(`http://localhost:3000${ROUTE_PATH}`, {
    method: 'POST',
    headers,
  })
}

/** Next.js 动态路由的 params 是 Promise。 */
function routeContext(workflowId = WORKFLOW_ID, execId = EXEC_ID) {
  return { params: Promise.resolve({ id: workflowId, execId }) }
}

function makeExecution(overrides: Record<string, unknown> = {}) {
  return {
    id: EXEC_ID,
    workflowId: WORKFLOW_ID,
    workflowName: '示例工作流',
    workflowVersion: 1,
    status: 'running',
    startTime: '2026-01-01T00:00:00.000Z',
    nodeCount: 2,
    completedNodes: 1,
    failedNodes: 0,
    skippedNodes: 0,
    triggeredBy: 'user_1',
    triggerType: 'manual',
    ...overrides,
  }
}

describe('POST /api/workflow/[id]/executions/[execId]/cancel · 契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthenticateToken.mockResolvedValue({
      context: { userId: 'u-test', email: 'u@test.com', role: 'user' },
    })
    mockMonitoring.getExecution.mockReturnValue(makeExecution())
    mockMonitoring.cancelExecution.mockReturnValue(makeExecution({ status: 'cancelled' }))
  })

  // ---------- 方法契约 ----------
  it('只导出 POST：GET/PUT/DELETE 未实现', () => {
    expect(typeof POST).toBe('function')
    expect((POST as unknown as { GET?: unknown }).GET).toBeUndefined()
    expect((POST as unknown as { PUT?: unknown }).PUT).toBeUndefined()
    expect((POST as unknown as { DELETE?: unknown }).DELETE).toBeUndefined()
  })

  // ---------- 鉴权契约（真实 requireBearerAuth）----------
  it('无 Authorization 头 → 401，且不触碰执行监控服务', async () => {
    const res = await POST(createRequest(), routeContext())

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toContain('Authorization')

    expect(mockMonitoring.getExecution).not.toHaveBeenCalled()
    expect(mockMonitoring.cancelExecution).not.toHaveBeenCalled()
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('Authorization 不是 Bearer 前缀 → 401', async () => {
    const res = await POST(createRequest('Basic dXNlcjpwYXNz'), routeContext())

    expect(res.status).toBe(401)
    expect(mockMonitoring.getExecution).not.toHaveBeenCalled()
  })

  it('Bearer token 为空 → 401', async () => {
    const res = await POST(createRequest('Bearer    '), routeContext())

    expect(res.status).toBe(401)
    expect(mockMonitoring.getExecution).not.toHaveBeenCalled()
  })

  it('token 校验失败（authenticateToken 返回 null）→ 401', async () => {
    mockAuthenticateToken.mockResolvedValue(null)

    const res = await POST(createRequest('Bearer bad-token'), routeContext())

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toContain('Invalid or expired token')

    expect(mockMonitoring.getExecution).not.toHaveBeenCalled()
    expect(mockMonitoring.cancelExecution).not.toHaveBeenCalled()
  })

  // ---------- 资源契约 ----------
  it('执行不存在 → 404，且不调用 cancelExecution', async () => {
    mockMonitoring.getExecution.mockReturnValue(undefined)

    const res = await POST(createRequest('Bearer good-token'), routeContext())

    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('NOT_FOUND')
    expect(mockMonitoring.cancelExecution).not.toHaveBeenCalled()
  })

  it('执行属于别的工作流 → 404（不泄露跨工作流存在性）', async () => {
    mockMonitoring.getExecution.mockReturnValue(makeExecution({ workflowId: 'wf_other' }))

    const res = await POST(createRequest('Bearer good-token'), routeContext())

    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('NOT_FOUND')
    expect(mockMonitoring.cancelExecution).not.toHaveBeenCalled()
  })

  // ---------- 状态机契约 ----------
  it.each(['completed', 'failed', 'cancelled'])(
    '执行已处于终态 %s → 400，且不调用 cancelExecution',
    async (status) => {
      mockMonitoring.getExecution.mockReturnValue(makeExecution({ status }))

      const res = await POST(createRequest('Bearer good-token'), routeContext())

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(mockMonitoring.cancelExecution).not.toHaveBeenCalled()
    }
  )

  // ---------- 成功路径 ----------
  it('鉴权通过且执行处于 running → 200，data.execution.status 为 cancelled', async () => {
    const res = await POST(createRequest('Bearer good-token'), routeContext())

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.execution.id).toBe(EXEC_ID)
    expect(body.data.execution.status).toBe('cancelled')
    expect(typeof body.timestamp).toBe('string')
  })

  it('鉴权通过 → 用路由参数里的 execId 调执行监控服务', async () => {
    await POST(createRequest('Bearer good-token'), routeContext())

    expect(mockAuthenticateToken).toHaveBeenCalledWith('good-token')
    expect(mockMonitoring.getExecution).toHaveBeenCalledWith(EXEC_ID)
    expect(mockMonitoring.cancelExecution).toHaveBeenCalledWith(EXEC_ID)
  })

  // ---------- 服务异常契约 ----------
  it('cancelExecution 抛错 → 500 INTERNAL_ERROR', async () => {
    mockMonitoring.cancelExecution.mockImplementation(() => {
      throw new Error('tracker exploded')
    })

    const res = await POST(createRequest('Bearer good-token'), routeContext())

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })
})
