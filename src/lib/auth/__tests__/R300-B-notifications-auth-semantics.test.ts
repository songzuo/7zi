/**
 * R300-B · 通知鉴权语义回归测试
 *
 * 背景：R300-B 把 notifications 的三个路由
 *   - src/app/api/notifications/route.ts
 *   - src/app/api/notifications/[id]/route.ts
 *   - src/app/api/notifications/bulk/route.ts
 * 各自复制的一份 `resolveAuthenticatedUserId` 本地副本，统一替换为共享实现
 *   - src/lib/auth/resolve-authenticated-user.ts
 *
 * 本文件把**替换前路由的实际行为**钉成断言，确保去重后行为零漂移：
 *   - Bearer 前缀大小写敏感（`bearer xxx` 不命中 → 回落到 cookie）
 *   - `auth_token` cookie 回退
 *   - 空 `Bearer ` 头（token 为空串 → 视为 falsy → 回落到 cookie / 无 cookie 则 401）
 *   - 无令牌 → 401 `Authorization required`
 *   - 无效令牌 → 401 `Invalid token`
 *   - agent 令牌 → 403 `Token is not associated with a user`
 *   - 三个路由共用同一份口径（同一组输入 → 同一组输出）
 *
 * 只 mock 外部边界（DB 层 + JWT 校验 + logger），路由/共享模块内部逻辑全真跑。
 * 不修改任何既有测试文件。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
  default: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock('@/lib/db/notifications', () => ({
  initializeNotificationsTable: vi.fn(async () => undefined),
  createNotification: vi.fn(async () => ({})),
  listNotifications: vi.fn(async () => ({ notifications: [], total: 0 })),
  getNotification: vi.fn(async () => null),
  updateNotification: vi.fn(async () => null),
  markNotificationRead: vi.fn(async () => false),
  deleteNotification: vi.fn(async () => false),
  getNotificationStats: vi.fn(async () => ({ total: 0, unread: 0, by_type: {}, by_priority: {} })),
  findOwnedNotificationIds: vi.fn(async () => []),
  bulkMarkNotifications: vi.fn(async () => 0),
  bulkDeleteNotifications: vi.fn(async () => 0),
  BULK_NOTIFICATION_LIMIT: 100,
  isValidNotificationType: vi.fn(() => true),
  isValidNotificationPriority: vi.fn(() => true),
  isValidNotificationStatus: vi.fn(() => true),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({ valid: false })),
}))

import { GET as GET_LIST, POST as POST_LIST } from '@/app/api/notifications/route'
import {
  GET as GET_ONE,
  PATCH as PATCH_ONE,
  DELETE as DELETE_ONE,
} from '@/app/api/notifications/[id]/route'
import { POST as POST_BULK } from '@/app/api/notifications/bulk/route'
import { resolveAuthenticatedUserId } from '../resolve-authenticated-user'
import { verify } from '@/lib/auth/jwt'
import type { JwtPayload, TokenVerifyResult } from '@/lib/auth/jwt'

const mockedVerify = vi.mocked(verify)

const USER = 'user-1'

function payloadOf(sub: string, type: 'user' | 'agent' | 'api'): JwtPayload {
  return {
    sub,
    email: 'u@example.com',
    role: 'user',
    type,
  } as unknown as JwtPayload
}

function setVerify(result: TokenVerifyResult): void {
  mockedVerify.mockResolvedValue(result)
}

/** 构造带可选 Authorization 头 / auth_token cookie 的请求 */
function makeRequest(
  url: string,
  opts: { method?: string; authorization?: string; cookie?: string; body?: unknown } = {}
): NextRequest {
  const headers: Record<string, string> = {}
  if (opts.authorization !== undefined) headers.authorization = opts.authorization
  if (opts.cookie !== undefined) headers.cookie = `auth_token=${opts.cookie}`
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  return new NextRequest(url, {
    method: opts.method ?? 'GET',
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  })
}

const LIST_URL = 'http://localhost:3000/api/notifications'
const ONE_URL = 'http://localhost:3000/api/notifications/n-1'
const BULK_URL = 'http://localhost:3000/api/notifications/bulk'

beforeEach(() => {
  vi.clearAllMocks()
  setVerify({ valid: false })
})

describe('R300-B 共享 resolveAuthenticatedUserId —— 通知语义逐项比对', () => {
  it('无 Authorization 头且无 auth_token cookie → 401 `Authorization required`，且不调用 verify', async () => {
    const r = await resolveAuthenticatedUserId(makeRequest(LIST_URL))
    expect(r).toEqual({ ok: false, status: 401, error: 'Authorization required' })
    expect(mockedVerify).not.toHaveBeenCalled()
  })

  it('`bearer ` 小写前缀 → 前缀大小写敏感，不命中 → 回落 cookie 分支', async () => {
    setVerify({ valid: true, payload: payloadOf('u-cookie', 'user') })
    const r = await resolveAuthenticatedUserId(
      makeRequest(LIST_URL, { authorization: 'bearer tok', cookie: 'ck' })
    )
    expect(r).toEqual({ ok: true, userId: 'u-cookie' })
    expect(mockedVerify).toHaveBeenCalledWith('ck')
    expect(mockedVerify).not.toHaveBeenCalledWith('tok')
  })

  it('`BEARER ` 大写前缀 → 同样不命中，回落 cookie 分支', async () => {
    setVerify({ valid: true, payload: payloadOf('u-cookie', 'user') })
    const r = await resolveAuthenticatedUserId(
      makeRequest(LIST_URL, { authorization: 'BEARER tok', cookie: 'ck' })
    )
    expect(r).toEqual({ ok: true, userId: 'u-cookie' })
    expect(mockedVerify).toHaveBeenCalledWith('ck')
  })

  it('Bearer 前缀命中 → 头优先于 cookie（头内 token 无效时不回落 cookie）', async () => {
    setVerify({ valid: false })
    const r = await resolveAuthenticatedUserId(
      makeRequest(LIST_URL, { authorization: 'Bearer bad', cookie: 'good' })
    )
    expect(r).toEqual({ ok: false, status: 401, error: 'Invalid token' })
    expect(mockedVerify).toHaveBeenCalledWith('bad')
    expect(mockedVerify).not.toHaveBeenCalledWith('good')
  })

  it('空 `Bearer ` 头且无 cookie → 401 `Authorization required`（空串被当作 falsy），不调用 verify', async () => {
    const r = await resolveAuthenticatedUserId(makeRequest(LIST_URL, { authorization: 'Bearer ' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Authorization required' })
    expect(mockedVerify).not.toHaveBeenCalled()
  })

  it('空 `Bearer ` 头但有 cookie → 回落 cookie 分支并成功', async () => {
    setVerify({ valid: true, payload: payloadOf('u-fallback', 'user') })
    const r = await resolveAuthenticatedUserId(
      makeRequest(LIST_URL, { authorization: 'Bearer ', cookie: 'ck' })
    )
    expect(r).toEqual({ ok: true, userId: 'u-fallback' })
    expect(mockedVerify).toHaveBeenCalledWith('ck')
  })

  it('仅 `auth_token` cookie（无 Authorization 头）→ 走 cookie 分支', async () => {
    setVerify({ valid: true, payload: payloadOf('u-cookie', 'user') })
    const r = await resolveAuthenticatedUserId(makeRequest(LIST_URL, { cookie: 'ck' }))
    expect(r).toEqual({ ok: true, userId: 'u-cookie' })
    expect(mockedVerify).toHaveBeenCalledWith('ck')
  })

  it('无效令牌 → 401 `Invalid token`（不透传 verify 的 error 字段）', async () => {
    setVerify({ valid: false, error: 'Token expired' })
    const r = await resolveAuthenticatedUserId(makeRequest(LIST_URL, { authorization: 'Bearer bad' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Invalid token' })
  })

  it('valid:true 但 payload 缺失 → 401 `Invalid token`', async () => {
    setVerify({ valid: true })
    const r = await resolveAuthenticatedUserId(makeRequest(LIST_URL, { authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Invalid token' })
  })

  it('agent 令牌 → 403 `Token is not associated with a user`', async () => {
    setVerify({ valid: true, payload: payloadOf('agent-1', 'agent') })
    const r = await resolveAuthenticatedUserId(makeRequest(LIST_URL, { authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: false, status: 403, error: 'Token is not associated with a user' })
  })

  it('正常用户令牌 → ok:true，userId 原样取 payload.sub', async () => {
    setVerify({ valid: true, payload: payloadOf(USER, 'user') })
    const r = await resolveAuthenticatedUserId(makeRequest(LIST_URL, { authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: true, userId: USER })
  })
})

describe('R300-B 三个通知路由 —— 共享鉴权口径一致（行为零漂移）', () => {
  it('无令牌：列表 / 单条 / 批量 全部 401 `Authorization required`', async () => {
    const listRes = await GET_LIST(makeRequest(LIST_URL))
    expect(listRes.status).toBe(401)
    expect(await listRes.json()).toEqual({ error: 'Authorization required' })

    const oneRes = await GET_ONE(makeRequest(ONE_URL), { params: Promise.resolve({ id: 'n-1' }) })
    expect(oneRes.status).toBe(401)
    expect(await oneRes.json()).toEqual({ error: 'Authorization required' })

    const bulkRes = await POST_BULK(
      makeRequest(BULK_URL, { method: 'POST', body: { notification_ids: ['n-1'], action: 'archive' } })
    )
    expect(bulkRes.status).toBe(401)
    expect(await bulkRes.json()).toEqual({ error: 'Authorization required' })
  })

  it('无效令牌：列表 / 单条 / 批量 全部 401 `Invalid token`', async () => {
    setVerify({ valid: false })

    const listRes = await GET_LIST(makeRequest(LIST_URL, { authorization: 'Bearer bad' }))
    expect(listRes.status).toBe(401)
    expect(await listRes.json()).toEqual({ error: 'Invalid token' })

    const oneRes = await GET_ONE(makeRequest(ONE_URL, { authorization: 'Bearer bad' }), {
      params: Promise.resolve({ id: 'n-1' }),
    })
    expect(oneRes.status).toBe(401)
    expect(await oneRes.json()).toEqual({ error: 'Invalid token' })

    const bulkRes = await POST_BULK(
      makeRequest(BULK_URL, {
        method: 'POST',
        authorization: 'Bearer bad',
        body: { notification_ids: ['n-1'], action: 'archive' },
      })
    )
    expect(bulkRes.status).toBe(401)
    expect(await bulkRes.json()).toEqual({ error: 'Invalid token' })
  })

  it('agent 令牌：列表 / 单条 / 批量 全部 403 `Token is not associated with a user`', async () => {
    setVerify({ valid: true, payload: payloadOf('agent-1', 'agent') })

    const listRes = await GET_LIST(makeRequest(LIST_URL, { authorization: 'Bearer x' }))
    expect(listRes.status).toBe(403)
    expect(await listRes.json()).toEqual({ error: 'Token is not associated with a user' })

    const oneRes = await GET_ONE(makeRequest(ONE_URL, { authorization: 'Bearer x' }), {
      params: Promise.resolve({ id: 'n-1' }),
    })
    expect(oneRes.status).toBe(403)
    expect(await oneRes.json()).toEqual({ error: 'Token is not associated with a user' })

    const bulkRes = await POST_BULK(
      makeRequest(BULK_URL, {
        method: 'POST',
        authorization: 'Bearer x',
        body: { notification_ids: ['n-1'], action: 'archive' },
      })
    )
    expect(bulkRes.status).toBe(403)
    expect(await bulkRes.json()).toEqual({ error: 'Token is not associated with a user' })
  })

  it('cookie 回退：仅带 auth_token cookie 时三个路由都能鉴权通过（不返回 401/403）', async () => {
    setVerify({ valid: true, payload: payloadOf(USER, 'user') })

    const listRes = await GET_LIST(makeRequest(LIST_URL, { cookie: 'ck' }))
    expect(listRes.status).toBe(200)

    const oneRes = await GET_ONE(makeRequest(ONE_URL, { cookie: 'ck' }), {
      params: Promise.resolve({ id: 'n-1' }),
    })
    // mock 的 getNotification 返回 null → 404（说明鉴权已通过，不是 401/403）
    expect(oneRes.status).toBe(404)
    expect(await oneRes.json()).toEqual({ error: 'Notification not found' })

    const bulkRes = await POST_BULK(
      makeRequest(BULK_URL, {
        method: 'POST',
        cookie: 'ck',
        body: { notification_ids: ['n-1'], action: 'archive' },
      })
    )
    expect(bulkRes.status).toBe(200)
    expect(mockedVerify).toHaveBeenCalledWith('ck')
  })

  it('PATCH / DELETE 单条路由同样走共享鉴权：无令牌 401 / agent 令牌 403', async () => {
    const patchRes = await PATCH_ONE(
      makeRequest(ONE_URL, { method: 'PATCH', body: { status: 'read' } }),
      { params: Promise.resolve({ id: 'n-1' }) }
    )
    expect(patchRes.status).toBe(401)
    expect(await patchRes.json()).toEqual({ error: 'Authorization required' })

    setVerify({ valid: true, payload: payloadOf('agent-1', 'agent') })
    const deleteRes = await DELETE_ONE(makeRequest(ONE_URL, { method: 'DELETE', authorization: 'Bearer x' }), {
      params: Promise.resolve({ id: 'n-1' }),
    })
    expect(deleteRes.status).toBe(403)
    expect(await deleteRes.json()).toEqual({ error: 'Token is not associated with a user' })
  })

  it('POST /api/notifications 列表路由同样走共享鉴权：无令牌 401', async () => {
    const res = await POST_LIST(
      makeRequest(LIST_URL, {
        method: 'POST',
        body: { type: 'task_assigned', title: 't', content: 'c' },
      })
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Authorization required' })
  })
})
