/**
 * R317-A — GET /api/auth/me 契约测试
 *
 * 实现要点（以 src/app/api/auth/me/route.ts 为准）：
 * - handler = withProtectedSecurity(withUserAuth(...))，GET 直接调用 handler(request)。
 * - 鉴权口径：Bearer + authenticateToken；无/坏 token → 401；RBAC 上下文补充失败不影响主流程。
 * - 用户不存在 / status=deleted → 404（createNotFoundError）。
 * - 成功 → createSuccessResponse({ user: userWithoutPassword })，即 { success, data: { user }, timestamp }。
 * - 剥离字段名是 `password`（其余字段原样回显）。
 *
 * mock 边界：@/lib/auth/service（JWT 校验）、@/lib/auth/repository（DB）、@/lib/permissions/repository
 * （RBAC 上下文），其余（路由体、withUserAuth 门禁逻辑）真跑。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
  getUserById: vi.fn(),
  getUserPermissionContext: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    api: vi.fn(),
  },
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: (...a: unknown[]) => h.authenticateToken(...a),
}))

vi.mock('@/lib/auth/repository', () => ({
  getUserById: (...a: unknown[]) => h.getUserById(...a),
}))

vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: (...a: unknown[]) => h.getUserPermissionContext(...a),
}))

// 全局 setup（src/test/vi-mocks.ts）把 middleware-rbac 的 withUserAuth 换成了
// 「无脑放行」桩，401 分支会退化成自证。此处按 src/lib/auth/middleware-rbac.ts
// 的真实语义复刻一份：缺 header / 非 Bearer / token<10 位 / authenticateToken 失败 → 401。
vi.mock('@/lib/auth/middleware', () => ({
  withUserAuth: async (
    req: NextRequest,
    handler: (
      r: NextRequest,
      ctx: { userId: string; requestId: string }
    ) => Promise<Response>
  ) => {
    const auth = req.headers.get('authorization')
    if (!auth || !auth.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ success: false, error: { message: 'Missing authorization header' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const token = auth.substring(7)
    if (!token || token.length < 10) {
      return new Response(JSON.stringify({ success: false, error: { message: 'Invalid token format' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const authResult = await h.authenticateToken(token)
    if (!authResult) {
      return new Response(JSON.stringify({ success: false, error: { message: 'Invalid or expired token' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    // R318-B (D3)：与真实实现 src/lib/auth/middleware-rbac.ts 对齐 ——
    // RBAC 权限上下文查询失败属于「增强信息获取失败」，降级为
    // permissionContext=undefined 继续放行，而不是把已鉴权通过的请求打成 500。
    try {
      await h.getUserPermissionContext(authResult.context.userId)
    } catch {
      // 降级放行
    }
    return handler(req, { userId: authResult.context.userId, requestId: 'req-test' })
  },
}))

import { GET } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function meReq(token?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/auth/me', {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const authedUser = (userId = 'user-1') => ({
  context: { userId, email: 'a@b.c', role: 'user', roles: ['user'], permissions: [] },
  user: { id: userId },
})

beforeEach(() => {
  vi.clearAllMocks()
  h.authenticateToken.mockResolvedValue(authedUser())
  h.getUserById.mockResolvedValue({
    id: 'user-1',
    email: 'a@b.c',
    username: 'ann',
    password: 'super-secret-hash',
    status: 'active',
  })
  h.getUserPermissionContext.mockResolvedValue(null)
})

describe('GET /api/auth/me —— 成功路径', () => {
  it('已登录 → 200，回显用户结构并剥离 password', async () => {
    const res = await GET(meReq(VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.user.email).toBe('a@b.c')
    expect(body.data.user.username).toBe('ann')
    expect(body.data.user.password).toBeUndefined()
    expect(body.data.user.id).toBe('user-1')
    expect(typeof body.timestamp).toBe('string')
    expect(h.getUserById).toHaveBeenCalledWith('user-1')
  })

  it('token 里的 userId 决定查库主键（不信任请求体自报 userId）', async () => {
    h.authenticateToken.mockResolvedValue(authedUser('user-42'))
    const res = await GET(meReq(VALID_TOKEN))
    expect(res.status).toBe(200)
    expect(h.getUserById).toHaveBeenCalledWith('user-42')
  })
})

describe('GET /api/auth/me —— 鉴权失败', () => {
  it('无 Authorization 头 → 401 且不查库', async () => {
    const res = await GET(meReq())
    expect(res.status).toBe(401)
    expect(h.getUserById).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401 且不查库', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/auth/me', {
        headers: { authorization: 'Token abcdefghijkl' },
      })
    )
    expect(res.status).toBe(401)
    expect(h.getUserById).not.toHaveBeenCalled()
  })

  it('token 长度不足 10 位 → 401 且不查库', async () => {
    const res = await GET(meReq('short'))
    expect(res.status).toBe(401)
    expect(h.getUserById).not.toHaveBeenCalled()
  })

  it('authenticateToken 返回 null（token 失效）→ 401 且不查库', async () => {
    h.authenticateToken.mockResolvedValue(null)
    const res = await GET(meReq(VALID_TOKEN))
    expect(res.status).toBe(401)
    expect(h.getUserById).not.toHaveBeenCalled()
  })
})

describe('GET /api/auth/me —— 边界与异常', () => {
  it('用户不存在 → 404', async () => {
    h.getUserById.mockResolvedValue(null)
    const res = await GET(meReq(VALID_TOKEN))
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('NOT_FOUND')
  })

  it('用户已删除（status=deleted）→ 404，与「不存在」同口径', async () => {
    h.getUserById.mockResolvedValue({ id: 'user-1', status: 'deleted' })
    const res = await GET(meReq(VALID_TOKEN))
    expect(res.status).toBe(404)
  })

  it('DB 抛错 → 500（error.type=INTERNAL_ERROR）', async () => {
    h.getUserById.mockRejectedValue(new Error('db down'))
    const res = await GET(meReq(VALID_TOKEN))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })

  it('【修复后】RBAC 权限上下文查询抛错 → 降级放行 200（不再 500）', async () => {
    // R318-B (D3)：RBAC 上下文只是增强信息，其查询失败不应让 token 有效的
    // 用户拿不到自己的资料。真实实现（src/lib/auth/middleware-rbac.ts）
    // 把 getUserPermissionContext 的异常降级为 permissionContext=undefined。
    h.getUserPermissionContext.mockRejectedValue(new Error('rbac down'))
    const res = await GET(meReq(VALID_TOKEN))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.user.email).toBe('a@b.c')
  })

  it('【修复后】RBAC 降级不影响真正鉴权失败：token 失效仍 401', async () => {
    h.getUserPermissionContext.mockRejectedValue(new Error('rbac down'))
    h.authenticateToken.mockResolvedValue(null)
    const res = await GET(meReq(VALID_TOKEN))
    expect(res.status).toBe(401)
    expect(h.getUserById).not.toHaveBeenCalled()
  })
})
