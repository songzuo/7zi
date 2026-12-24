/**
 * A2A Agent Registry — individual agent route tests
 * /api/a2a/registry/[id] - get / update / unregister / heartbeat
 *
 * R321-A：原文件在 vi.hoisted(...) 处少一个右括号（PARSE_ERROR），
 * 且 import 路径写成 '../registry/[id]/route'（应为 '../route'）。
 * 现按 route.ts 的真实导出（GET/PUT/DELETE/PATCH）重写。
 *
 * 鉴权说明：路由用 withA2AAuth + canAccessAgent 守门，
 * 越权检查先于存在性检查，故有 401 与 403 两条分支。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  registry: {
    getAll: vi.fn(),
    get: vi.fn(),
    register: vi.fn(),
    unregister: vi.fn(),
    updateHeartbeat: vi.fn(),
  },
}))

vi.mock('@/lib/agents/a2a/agent-registry', () => ({
  getAgentRegistry: () => boundary.registry,
}))

import { NextRequest } from 'next/server'
import { GET, PUT, DELETE, PATCH } from '../route'

const API_KEY = 'registry-id-test-key'

let prevApiKeys: string | undefined
let prevAgentId: string | undefined

beforeEach(() => {
  vi.clearAllMocks()
  prevApiKeys = process.env.A2A_API_KEYS
  prevAgentId = process.env.A2A_AGENT_ID
  process.env.A2A_API_KEYS = API_KEY
  delete process.env.A2A_AGENT_ID
})

afterEach(() => {
  if (prevApiKeys === undefined) delete process.env.A2A_API_KEYS
  else process.env.A2A_API_KEYS = prevApiKeys
  if (prevAgentId === undefined) delete process.env.A2A_AGENT_ID
  else process.env.A2A_AGENT_ID = prevAgentId
})

const authHeaders = { 'x-api-key': API_KEY }

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

const agent = (over: Record<string, unknown> = {}) => ({
  id: 'agent-1',
  name: 'agent one',
  url: 'http://localhost/agent-1',
  capabilities: ['chat'],
  skills: ['summarize'],
  status: 'online',
  lastHeartbeat: '2026-01-01T00:00:00.000Z',
  ...over,
})

describe('GET /api/a2a/registry/[id]', () => {
  it('返回指定 agent → 200', async () => {
    boundary.registry.get.mockReturnValue(agent())
    const res = await GET(
      new NextRequest('http://localhost/api/a2a/registry/agent-1', {
        method: 'GET',
        headers: authHeaders,
      }),
      ctx('agent-1')
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.id).toBe('agent-1')
  })

  it('鉴权失败 401：无凭据', async () => {
    const res = await GET(
      new NextRequest('http://localhost/api/a2a/registry/agent-1', { method: 'GET' }),
      ctx('agent-1')
    )
    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('UNAUTHORIZED')
    expect(boundary.registry.get).not.toHaveBeenCalled()
  })

  it('鉴权失败 403：scoped key 访问他人 agent', async () => {
    process.env.A2A_AGENT_ID = 'agent-1'
    const res = await GET(
      new NextRequest('http://localhost/api/a2a/registry/agent-2', {
        method: 'GET',
        headers: authHeaders,
      }),
      ctx('agent-2')
    )
    expect(res.status).toBe(403)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(boundary.registry.get).not.toHaveBeenCalled()
  })

  it('参数非法/边界：agent 不存在 → 404', async () => {
    boundary.registry.get.mockReturnValue(undefined)
    const res = await GET(
      new NextRequest('http://localhost/api/a2a/registry/missing', {
        method: 'GET',
        headers: authHeaders,
      }),
      ctx('missing')
    )
    expect(res.status).toBe(404)
  })

  it('参数非法/边界：空 id → 404', async () => {
    boundary.registry.get.mockReturnValue(undefined)
    const res = await GET(
      new NextRequest('http://localhost/api/a2a/registry/', {
        method: 'GET',
        headers: authHeaders,
      }),
      ctx('')
    )
    expect(res.status).toBe(404)
  })
})

describe('PUT /api/a2a/registry/[id]', () => {
  const mkPut = (id: string, body: unknown, headers = authHeaders) =>
    new NextRequest(`http://localhost/api/a2a/registry/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })

  it('更新成功 → 200', async () => {
    boundary.registry.get.mockReturnValue(agent())
    const res = await PUT(mkPut('agent-1', { name: 'renamed' }), ctx('agent-1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.message).toBe('Agent updated successfully')
    expect(boundary.registry.unregister).toHaveBeenCalledWith('agent-1')
    expect(boundary.registry.register).toHaveBeenCalledTimes(1)
  })

  it('鉴权失败 401：无凭据不更新', async () => {
    const res = await PUT(mkPut('agent-1', { name: 'renamed' }, {}), ctx('agent-1'))
    expect(res.status).toBe(401)
    expect(boundary.registry.register).not.toHaveBeenCalled()
  })

  it('鉴权失败 403：scoped key 更新他人 agent', async () => {
    process.env.A2A_AGENT_ID = 'agent-1'
    const res = await PUT(mkPut('agent-2', { name: 'renamed' }), ctx('agent-2'))
    expect(res.status).toBe(403)
    expect(boundary.registry.register).not.toHaveBeenCalled()
  })

  it('参数非法：非法 status → 400', async () => {
    boundary.registry.get.mockReturnValue(agent())
    const res = await PUT(mkPut('agent-1', { status: 'zombie' }), ctx('agent-1'))
    expect(res.status).toBe(400)
    expect(boundary.registry.register).not.toHaveBeenCalled()
  })

  it('参数非法：capabilities 非数组 → 400', async () => {
    boundary.registry.get.mockReturnValue(agent())
    const res = await PUT(mkPut('agent-1', { capabilities: 'chat' }), ctx('agent-1'))
    expect(res.status).toBe(400)
  })

  it('参数非法/边界：agent 不存在 → 404', async () => {
    boundary.registry.get.mockReturnValue(undefined)
    const res = await PUT(mkPut('missing', { name: 'x' }), ctx('missing'))
    expect(res.status).toBe(404)
  })
})

describe('DELETE /api/a2a/registry/[id]', () => {
  const mkDelete = (id: string, headers = authHeaders) =>
    new NextRequest(`http://localhost/api/a2a/registry/${id}`, {
      method: 'DELETE',
      headers,
    })

  it('注销成功 → 200', async () => {
    boundary.registry.unregister.mockReturnValue(true)
    const res = await DELETE(mkDelete('agent-1'), ctx('agent-1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.message).toBe('Agent unregistered successfully')
    expect(data.data.id).toBe('agent-1')
  })

  it('鉴权失败 401：无凭据不注销', async () => {
    const res = await DELETE(mkDelete('agent-1', {}), ctx('agent-1'))
    expect(res.status).toBe(401)
    expect(boundary.registry.unregister).not.toHaveBeenCalled()
  })

  it('鉴权失败 403：scoped key 注销他人 agent', async () => {
    process.env.A2A_AGENT_ID = 'agent-1'
    const res = await DELETE(mkDelete('agent-2'), ctx('agent-2'))
    expect(res.status).toBe(403)
    expect(boundary.registry.unregister).not.toHaveBeenCalled()
  })

  it('参数非法/边界：agent 不存在 → 404', async () => {
    boundary.registry.unregister.mockReturnValue(false)
    const res = await DELETE(mkDelete('missing'), ctx('missing'))
    expect(res.status).toBe(404)
  })
})

describe('PATCH /api/a2a/registry/[id]', () => {
  const mkPatch = (id: string, headers = authHeaders) =>
    new NextRequest(`http://localhost/api/a2a/registry/${id}`, {
      method: 'PATCH',
      headers,
    })

  it('心跳更新成功 → 200', async () => {
    boundary.registry.updateHeartbeat.mockReturnValue(true)
    boundary.registry.get.mockReturnValue(agent())
    const res = await PATCH(mkPatch('agent-1'), ctx('agent-1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.message).toBe('Heartbeat updated successfully')
  })

  it('鉴权失败 401：无凭据不更新心跳', async () => {
    const res = await PATCH(mkPatch('agent-1', {}), ctx('agent-1'))
    expect(res.status).toBe(401)
    expect(boundary.registry.updateHeartbeat).not.toHaveBeenCalled()
  })

  it('鉴权失败 403：scoped key 更新他人 agent 心跳', async () => {
    process.env.A2A_AGENT_ID = 'agent-1'
    const res = await PATCH(mkPatch('agent-2'), ctx('agent-2'))
    expect(res.status).toBe(403)
    expect(boundary.registry.updateHeartbeat).not.toHaveBeenCalled()
  })

  it('参数非法/边界：agent 不存在 → 404', async () => {
    boundary.registry.updateHeartbeat.mockReturnValue(false)
    const res = await PATCH(mkPatch('missing'), ctx('missing'))
    expect(res.status).toBe(404)
  })
})
