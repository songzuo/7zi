/**
 * T683 — 权限 v2 middleware 拦截语义 覆盖补齐
 *
 * 直接引用生产实现 middleware.ts / engine.ts（权限判定用真实引擎）。
 * 仅 mock 外部边界：auth 服务（../../auth/service 的 authenticateToken，
 * middleware 中以动态 import 引入）、repository-v2 的 getPermissions /
 * getUserPermissionContextV2（数据库 client）、logger sink。
 * NextRequest / NextResponse 用最小 stub（只提供 middleware 实际使用的方法）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ResourceType, ActionType, FineGrainedPermission } from '../types'
import { createPermissionEngine } from '../engine'

const boundary = vi.hoisted(() => {
  const state = {
    authResult: null as null | { user: Record<string, unknown> },
    permissionContext: null as null | { teamIds?: string[] },
    permissions: [] as FineGrainedPermission[],
    authenticateToken: vi.fn(),
    getUserPermissionContextV2: vi.fn(),
    getPermissions: vi.fn(),
  }
  state.authenticateToken = vi.fn(async () => state.authResult)
  state.getUserPermissionContextV2 = vi.fn(async () => state.permissionContext)
  state.getPermissions = vi.fn(async () => state.permissions)
  return state
})

vi.mock('../../../auth/service', () => ({
  authenticateToken: boundary.authenticateToken,
}))

vi.mock('../repository-v2', () => ({
  getUserPermissionContextV2: boundary.getUserPermissionContextV2,
  getPermissions: boundary.getPermissions,
}))

vi.mock('../../../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

// 在 mock 之后再导入被测模块（middleware 用动态 import 取 auth，vi.mock  hoisting 保证生效）
import {
  withFineGrainedPermission,
  withBatchPermissions,
  withOptionalPermission,
} from '../middleware'

class StubResponse {
  status: number
  body: unknown
  constructor(body: unknown, init?: { status?: number }) {
    this.body = body
    this.status = init?.status ?? 200
  }
  async json() {
    return this.body
  }
}

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => new StubResponse(body, init),
  },
  NextRequest: class {},
}))

function mkRequest(opts: {
  auth?: string
  url?: string
  method?: string
  body?: unknown
} = {}) {
  const url = new URL(opts.url ?? 'https://example.test/api/tasks/task_1?verbose=true')
  const headers = new Map<string, string>()
  if (opts.auth !== undefined) headers.set('authorization', opts.auth)
  return {
    url: url.toString(),
    method: opts.method ?? 'GET',
    headers: { get: (k: string) => headers.get(k.toLowerCase()) ?? null },
    clone: () => ({
      json: async () => opts.body ?? {},
    }),
    // middleware 里直接用 new URL(request.url)，url 字段已满足
  } as unknown as import('next/server').NextRequest
}

const PERM_READ: FineGrainedPermission = {
  id: 'perm_task_read',
  name: 'read tasks',
  resourceType: ResourceType.TASK,
  action: ActionType.READ,
}

function setupAuth(userOverrides: Record<string, unknown> = {}) {
  boundary.authResult = {
    user: {
      id: 'user_1',
      roles: ['member'],
      permissions: ['perm_task_read'],
      ...userOverrides,
    },
  }
  boundary.permissionContext = { teamIds: ['team_1'] }
  boundary.permissions = [PERM_READ]
}

// 普通函数（非 mock），供 vi.fn() 包装；避免 vi.fn(vi.fn(...)) 的双层 Mock 类型
const okHandlerImpl = async () => new StubResponse({ ok: true }, { status: 200 })

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authResult = null
  boundary.permissionContext = null
  boundary.permissions = []
  boundary.authenticateToken.mockImplementation(async () => boundary.authResult)
  boundary.getUserPermissionContextV2.mockImplementation(async () => boundary.permissionContext)
  boundary.getPermissions.mockImplementation(async () => boundary.permissions)
})

describe('T683 withFineGrainedPermission 中间件拦截语义', () => {
  it('无 Authorization 头 → 401 UNAUTHORIZED 且不调 handler', async () => {
    setupAuth()
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(mkRequest(), handler as never)) as unknown as StubResponse
    expect(res.status).toBe(401)
    expect((res.body as { error: { code: string } }).error.code).toBe('UNAUTHORIZED')
    expect(handler).not.toHaveBeenCalled()
  })

  it('短 token（<10 字符）→ 401', async () => {
    setupAuth()
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(mkRequest({ auth: 'Bearer short' }), handler as never)) as unknown as StubResponse
    expect(res.status).toBe(401)
    expect(boundary.authenticateToken).not.toHaveBeenCalled()
  })

  it('authenticateToken 返回 null → 401', async () => {
    boundary.authResult = null
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it('权限上下文缺失（getUserPermissionContextV2=null）→ 401', async () => {
    setupAuth()
    boundary.permissionContext = null
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it('有权限 → 放行 handler 且注入 permissionCheckResult', async () => {
    setupAuth()
    let seenUser: unknown
    const handler = vi.fn(async (_req: unknown, user: unknown) => {
      seenUser = user
      return new StubResponse({ ok: true }, { status: 200 })
    })
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(seenUser).toMatchObject({
      userId: 'user_1',
      permissionCheckResult: { allowed: true, source: 'direct' },
    })
  })

  it('无匹配权限 → 403 FORBIDDEN 且不调 handler（非详细模式）', async () => {
    setupAuth({ permissions: [] })
    boundary.permissions = [{ ...PERM_READ, resourceType: ResourceType.DOCUMENT }]
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
      detailedErrors: false,
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(403)
    expect((res.body as { error: { code: string } }).error.code).toBe('FORBIDDEN')
    expect(handler).not.toHaveBeenCalled()
  })

  it('detailedErrors=true 时 403 响应包含 source 与 missingPermissions', async () => {
    setupAuth({ permissions: [] })
    boundary.permissions = [{ ...PERM_READ, resourceType: ResourceType.DOCUMENT }]
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
      detailedErrors: true,
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(403)
    const err = (res.body as { error: Record<string, unknown> }).error
    expect(err.source).toBe('deny')
    expect(err.missingPermissions).toEqual(['task:read'])
  })

  it('deny 权限命中时拦截（403）即使存在 allow 路径', async () => {
    setupAuth()
    boundary.permissions = [
      PERM_READ,
      { ...PERM_READ, id: 'perm_deny', isDeny: true },
    ]
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })

  it('getPermissions 抛错 → 500 INTERNAL_ERROR（非详细模式不泄露错误信息）', async () => {
    setupAuth()
    boundary.getPermissions.mockRejectedValueOnce(new Error('db exploded'))
    const handler = vi.fn(okHandlerImpl)
    const mw = withFineGrainedPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
      detailedErrors: false,
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(500)
    expect((res.body as { error: { message: string } }).error.message).toBe(
      'Internal server error'
    )
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('T683 withBatchPermissions 批量语义', () => {
  it('全部通过 → handler 收到每项 check 结果', async () => {
    setupAuth()
    boundary.permissions = [
      PERM_READ,
      { ...PERM_READ, id: 'perm_task_update', action: ActionType.UPDATE },
    ]
    boundary.authResult!.user.permissions = ['perm_task_read', 'perm_task_update']
    let seenResults: unknown
    const handler = vi.fn(async (_req: unknown, _user: unknown, results: unknown) => {
      seenResults = results
      return new StubResponse({ ok: true }, { status: 200 })
    })
    const mw = withBatchPermissions(
      [
        { resourceType: ResourceType.TASK, action: ActionType.READ },
        { resourceType: ResourceType.TASK, action: ActionType.UPDATE },
      ],
      { engine: createPermissionEngine({ enableCache: false, enableAudit: false }) }
    )
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(200)
    expect(seenResults).toHaveLength(2)
    expect(
      (seenResults as Array<{ allowed: boolean }>).every(r => r.allowed)
    ).toBe(true)
  })

  it('任一未通过 → 403 且响应带逐项 results，不调 handler', async () => {
    setupAuth()
    const handler = vi.fn(okHandlerImpl)
    const mw = withBatchPermissions(
      [
        { resourceType: ResourceType.TASK, action: ActionType.READ },
        { resourceType: ResourceType.TASK, action: ActionType.DELETE },
      ],
      { engine: createPermissionEngine({ enableCache: false, enableAudit: false }) }
    )
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(403)
    const err = (res.body as { error: { results: Array<{ allowed: boolean }> } }).error
    expect(err.results).toHaveLength(2)
    expect(err.results[0].allowed).toBe(true)
    expect(err.results[1].allowed).toBe(false)
    expect(handler).not.toHaveBeenCalled()
  })

  it('未登录（无 token）批量中间件同样 401', async () => {
    setupAuth()
    const handler = vi.fn(okHandlerImpl)
    const mw = withBatchPermissions(
      [{ resourceType: ResourceType.TASK, action: ActionType.READ }],
      { engine: createPermissionEngine({ enableCache: false, enableAudit: false }) }
    )
    const res = (await mw(mkRequest(), handler as never)) as unknown as StubResponse
    expect(res.status).toBe(401)
  })
})

describe('T683 withOptionalPermission 可选语义', () => {
  it('未登录时 handler 收到 (null, null) 且不拦截', async () => {
    const seen: unknown[] = []
    const handler = vi.fn(async (_req: unknown, user: unknown, result: unknown) => {
      seen.push(user, result)
      return new StubResponse({ ok: true }, { status: 200 })
    })
    const mw = withOptionalPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(mkRequest(), handler as never)) as unknown as StubResponse
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([null, null])
  })

  it('已登录但无权限时仍放行 handler 并给出 checkResult.allowed=false', async () => {
    setupAuth({ permissions: [] })
    boundary.permissions = [{ ...PERM_READ, resourceType: ResourceType.DOCUMENT }]
    let seenResult: { allowed?: boolean } | null = null
    const handler = vi.fn(async (_req: unknown, _user: unknown, result: { allowed: boolean }) => {
      seenResult = result
      return new StubResponse({ ok: true }, { status: 200 })
    })
    const mw = withOptionalPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(seenResult).toMatchObject({ allowed: false })
  })

  it('已登录且有权限时 checkResult.allowed=true', async () => {
    setupAuth()
    let seenResult: { allowed?: boolean } | null = null
    const handler = vi.fn(async (_req: unknown, _user: unknown, result: { allowed: boolean }) => {
      seenResult = result
      return new StubResponse({ ok: true }, { status: 200 })
    })
    const mw = withOptionalPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(200)
    expect(seenResult).toMatchObject({ allowed: true })
  })

  it('检查过程抛错时不拒绝，handler 收到 (null, null)', async () => {
    setupAuth()
    boundary.getPermissions.mockRejectedValueOnce(new Error('db down'))
    const seen: unknown[] = []
    const handler = vi.fn(async (_req: unknown, user: unknown, result: unknown) => {
      seen.push(user, result)
      return new StubResponse({ ok: true }, { status: 200 })
    })
    const mw = withOptionalPermission(ResourceType.TASK, ActionType.READ, {
      engine: createPermissionEngine({ enableCache: false, enableAudit: false }),
    })
    const res = (await mw(
      mkRequest({ auth: 'Bearer long-enough-token' }),
      handler as never
    )) as unknown as StubResponse
    expect(res.status).toBe(200)
    expect(seen).toEqual([null, null])
  })
})
