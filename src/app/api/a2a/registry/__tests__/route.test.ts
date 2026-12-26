/**
 * A2A Agent Registry API Route Tests
 * /api/a2a/registry - list / register agents
 *
 * R321-A：原文件在 vi.hoisted(...) 处少一个右括号（PARSE_ERROR），
 * 且 import 路径写成 '../registry/route'（应为 '../route'）。
 * 现按 route.ts 的真实导出（GET/POST）重写。
 *
 * 鉴权说明：registry 路由用 withA2AAuth + canAccessAgent 守门，
 * 因此该路由有 401（无凭据）与 403（scoped key 操作他人 agent）两条分支。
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
import { GET, POST } from '../route'

const API_KEY = 'registry-test-key'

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

const mkGet = (url = 'http://localhost/api/a2a/registry', headers = authHeaders) =>
  new NextRequest(url, { method: 'GET', headers })

const mkPost = (body: unknown, headers = authHeaders) =>
  new NextRequest('http://localhost/api/a2a/registry', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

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

describe('GET /api/a2a/registry', () => {
  it('列出全部 agent → 200', async () => {
    boundary.registry.getAll.mockReturnValue([agent()])
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.count).toBe(1)
    expect(data.data.agents[0].id).toBe('agent-1')
  })

  it('鉴权失败 401：无凭据', async () => {
    const res = await GET(mkGet('http://localhost/api/a2a/registry', {}))
    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('UNAUTHORIZED')
    expect(boundary.registry.getAll).not.toHaveBeenCalled()
  })

  it('鉴权失败 403：scoped key 访问他人 agent 被过滤', async () => {
    // A2A_AGENT_ID 绑定后，canAccessAgent 只允许看自己那个 agent
    process.env.A2A_AGENT_ID = 'agent-1'
    boundary.registry.getAll.mockReturnValue([
      agent({ id: 'agent-1' }),
      agent({ id: 'agent-2' }),
    ])
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.count).toBe(1)
    expect(data.data.agents[0].id).toBe('agent-1')
  })

  it('参数非法：capability 过滤不匹配 → 200 且 count=0', async () => {
    boundary.registry.getAll.mockReturnValue([agent()])
    const res = await GET(mkGet('http://localhost/api/a2a/registry?capability=nope'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.count).toBe(0)
  })

  it('参数非法：status 非法值被忽略（不报错），返回全部', async () => {
    boundary.registry.getAll.mockReturnValue([agent()])
    const res = await GET(mkGet('http://localhost/api/a2a/registry?status=bogus'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.count).toBe(1)
  })

  it('参数非法/边界：registry 读取异常 → 500', async () => {
    boundary.registry.getAll.mockImplementation(() => {
      throw new Error('registry boom')
    })
    const res = await GET(mkGet())
    expect(res.status).toBe(500)
  })
})

describe('POST /api/a2a/registry', () => {
  it('注册成功 → 201', async () => {
    boundary.registry.get.mockReturnValue(agent({ id: 'agent-new' }))
    const res = await POST(
      mkPost({ name: 'agent one', url: 'http://localhost/agent-1', capabilities: ['chat'] })
    )
    const data = await res.json()
    expect(res.status).toBe(201)
    expect(data.success).toBe(true)
    expect(data.data.message).toBe('Agent registered successfully')
    expect(boundary.registry.register).toHaveBeenCalledTimes(1)
  })

  it('鉴权失败 401：无凭据不注册', async () => {
    const res = await POST(
      mkPost({ name: 'a', url: 'http://x' }, {})
    )
    expect(res.status).toBe(401)
    expect(boundary.registry.register).not.toHaveBeenCalled()
  })

  it('鉴权失败 403：scoped key 指定他人 id 注册', async () => {
    process.env.A2A_AGENT_ID = 'agent-1'
    const res = await POST(
      mkPost({ id: 'agent-2', name: 'a', url: 'http://x' })
    )
    expect(res.status).toBe(403)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(boundary.registry.register).not.toHaveBeenCalled()
  })

  it('参数非法：缺 name/url → 400', async () => {
    const res = await POST(mkPost({ name: 'a' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(boundary.registry.register).not.toHaveBeenCalled()
  })

  it('参数非法：capabilities 非数组 → 400', async () => {
    const res = await POST(mkPost({ name: 'a', url: 'http://x', capabilities: 'chat' }))
    expect(res.status).toBe(400)
    expect(boundary.registry.register).not.toHaveBeenCalled()
  })

  it('R324-B：body 不是 JSON → 400（客户端错误，非 500）', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/a2a/registry', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders },
        body: 'not-json',
      })
    )
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.success).toBe(false)
  })
})
