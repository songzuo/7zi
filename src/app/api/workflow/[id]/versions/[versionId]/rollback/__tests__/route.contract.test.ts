/**
 * R330-B · 契约测试 — POST /api/workflow/[id]/versions/[versionId]/rollback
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
 *       401 时不得触碰版本服务（不产生副作用）
 *   - 请求体契约：非法 JSON → 400（公共 helper readJsonBody）
 *   - 资源不存在契约：getVersion 返回 null → 404
 *   - 跨工作流越权契约：目标版本不属于该工作流 → 404（不泄露跨租户存在性）
 *   - 成功路径契约：→ 200 + {success,data,timestamp}，
 *     data 含 message/rollbackFromVersion/newVersion/newVersionId/restoredData
 *   - 服务异常契约：rollbackToVersion 抛错 → 500
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

// ---- mocks ----
const { mockAuthenticateToken, mockVersionService } = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockVersionService: {
    getVersion: vi.fn(),
    rollbackToVersion: vi.fn(),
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

vi.mock('@/lib/workflow/version-service', () => ({
  workflowVersionService: mockVersionService,
}))

import { POST } from '../route'

// ---- helpers ----
const WORKFLOW_ID = 'wf_1'
const VERSION_ID = 'ver_target'
const ROUTE_PATH = `/api/workflow/${WORKFLOW_ID}/versions/${VERSION_ID}/rollback`

function createRequest(
  opts: { authorization?: string; body?: unknown; rawBody?: string } = {}
): NextRequest {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.authorization !== undefined) headers.Authorization = opts.authorization

  return new NextRequest(`http://localhost:3000${ROUTE_PATH}`, {
    method: 'POST',
    headers,
    body: opts.rawBody ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  })
}

/** Next.js 动态路由的 params 是 Promise。 */
function routeContext(workflowId = WORKFLOW_ID, versionId = VERSION_ID) {
  return { params: Promise.resolve({ id: workflowId, versionId }) }
}

const targetVersion = {
  id: VERSION_ID,
  workflowId: WORKFLOW_ID,
  versionNumber: 3,
  name: '目标版本',
  description: '目标版本描述',
  status: 'active',
  nodes: [{ id: 'node_1', type: 'start', name: '开始', position: { x: 0, y: 0 } }],
  edges: [],
  config: { timeout: 3600 },
  changeType: 'update',
  createdBy: 'user_1',
  createdAt: '2026-01-01T00:00:00.000Z',
}

const rollbackSnapshot = {
  id: 'ver_new_snapshot',
  workflowId: WORKFLOW_ID,
  versionNumber: 4,
  name: '目标版本',
  status: 'active',
  nodes: targetVersion.nodes,
  edges: targetVersion.edges,
  config: targetVersion.config,
  changeType: 'rollback',
  createdBy: 'user_9',
  createdAt: '2026-02-01T00:00:00.000Z',
}

describe('POST /api/workflow/[id]/versions/[versionId]/rollback · 契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthenticateToken.mockResolvedValue({
      context: { userId: 'u-test', email: 'u@test.com', role: 'user' },
    })
    mockVersionService.getVersion.mockResolvedValue(targetVersion)
    mockVersionService.rollbackToVersion.mockResolvedValue(rollbackSnapshot)
  })

  // ---------- 方法契约 ----------
  it('只导出 POST：GET/PUT/DELETE 未实现', () => {
    expect(typeof POST).toBe('function')
    expect((POST as unknown as { GET?: unknown }).GET).toBeUndefined()
    expect((POST as unknown as { PUT?: unknown }).PUT).toBeUndefined()
    expect((POST as unknown as { DELETE?: unknown }).DELETE).toBeUndefined()
  })

  // ---------- 鉴权契约（真实 requireBearerAuth）----------
  it('无 Authorization 头 → 401，且不触碰版本服务', async () => {
    const res = await POST(createRequest({ body: {} }), routeContext())

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toContain('Authorization')

    expect(mockVersionService.getVersion).not.toHaveBeenCalled()
    expect(mockVersionService.rollbackToVersion).not.toHaveBeenCalled()
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('Authorization 不是 Bearer 前缀 → 401', async () => {
    const res = await POST(
      createRequest({ authorization: 'Basic dXNlcjpwYXNz', body: {} }),
      routeContext()
    )

    expect(res.status).toBe(401)
    expect(mockVersionService.getVersion).not.toHaveBeenCalled()
  })

  it('Bearer token 为空 → 401', async () => {
    const res = await POST(
      createRequest({ authorization: 'Bearer    ', body: {} }),
      routeContext()
    )

    expect(res.status).toBe(401)
    expect(mockVersionService.getVersion).not.toHaveBeenCalled()
  })

  it('token 校验失败（authenticateToken 返回 null）→ 401', async () => {
    mockAuthenticateToken.mockResolvedValue(null)

    const res = await POST(
      createRequest({ authorization: 'Bearer bad-token', body: {} }),
      routeContext()
    )

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toContain('Invalid or expired token')

    expect(mockVersionService.getVersion).not.toHaveBeenCalled()
    expect(mockVersionService.rollbackToVersion).not.toHaveBeenCalled()
  })

  // ---------- 请求体契约 ----------
  it('请求体不是合法 JSON → 400 VALIDATION_ERROR，且不回滚', async () => {
    const res = await POST(
      createRequest({ authorization: 'Bearer good-token', rawBody: '{ not json' }),
      routeContext()
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(mockVersionService.rollbackToVersion).not.toHaveBeenCalled()
  })

  // ---------- 资源契约 ----------
  it('目标版本不存在 → 404', async () => {
    mockVersionService.getVersion.mockResolvedValue(null)

    const res = await POST(
      createRequest({ authorization: 'Bearer good-token', body: { versionId: VERSION_ID } }),
      routeContext()
    )

    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('NOT_FOUND')
    expect(mockVersionService.rollbackToVersion).not.toHaveBeenCalled()
  })

  it('目标版本不属于该工作流 → 404（不泄露跨工作流存在性）', async () => {
    mockVersionService.getVersion.mockResolvedValue({ ...targetVersion, workflowId: 'wf_other' })

    const res = await POST(
      createRequest({ authorization: 'Bearer good-token', body: { versionId: VERSION_ID } }),
      routeContext()
    )

    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('NOT_FOUND')
    expect(mockVersionService.rollbackToVersion).not.toHaveBeenCalled()
  })

  // ---------- 成功路径 ----------
  it('鉴权通过且版本归属正确 → 200，data 含回滚前后版本号与恢复数据', async () => {
    const res = await POST(
      createRequest({ authorization: 'Bearer good-token', body: { versionId: VERSION_ID } }),
      routeContext()
    )

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.rollbackFromVersion).toBe(3)
    expect(body.data.newVersion).toBe(4)
    expect(body.data.newVersionId).toBe('ver_new_snapshot')
    expect(body.data.restoredData.nodes).toEqual(targetVersion.nodes)
    expect(body.data.restoredData.edges).toEqual(targetVersion.edges)
    expect(body.data.restoredData.config).toEqual(targetVersion.config)
    expect(typeof body.timestamp).toBe('string')
  })

  it('鉴权通过 → 用路由参数里的 workflowId/versionId 调版本服务', async () => {
    await POST(
      createRequest({ authorization: 'Bearer good-token', body: { versionId: VERSION_ID } }),
      routeContext()
    )

    expect(mockAuthenticateToken).toHaveBeenCalledWith('good-token')
    expect(mockVersionService.getVersion).toHaveBeenCalledWith(VERSION_ID)
    expect(mockVersionService.rollbackToVersion).toHaveBeenCalledTimes(1)
    expect(mockVersionService.rollbackToVersion.mock.calls[0][0]).toBe(WORKFLOW_ID)
    expect(mockVersionService.rollbackToVersion.mock.calls[0][1]).toBe(VERSION_ID)
  })

  // ---------- 服务异常契约 ----------
  it('rollbackToVersion 抛错 → 500', async () => {
    mockVersionService.rollbackToVersion.mockRejectedValue(new Error('db down'))

    const res = await POST(
      createRequest({ authorization: 'Bearer good-token', body: { versionId: VERSION_ID } }),
      routeContext()
    )

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
  })
})
