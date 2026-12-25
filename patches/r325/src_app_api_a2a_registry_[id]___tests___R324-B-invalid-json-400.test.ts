/**
 * R324-B 契约测试：PUT /api/a2a/registry/[id]
 *
 * 非法 JSON / null / 标量 / 数组 → 400，不再冒泡成 500。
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
import { PUT } from '../route'

const API_KEY = 'r324b-registry-id-key'

let prevApiKeys: string | undefined
let prevAgentId: string | undefined

beforeEach(() => {
  vi.clearAllMocks()
  prevApiKeys = process.env.A2A_API_KEYS
  prevAgentId = process.env.A2A_AGENT_ID
  process.env.A2A_API_KEYS = API_KEY
  delete process.env.A2A_AGENT_ID
  boundary.registry.get.mockReturnValue({
    id: 'agent-1',
    name: 'agent one',
    url: 'http://localhost/agent-1',
    capabilities: ['chat'],
  })
})

afterEach(() => {
  if (prevApiKeys === undefined) delete process.env.A2A_API_KEYS
  else process.env.A2A_API_KEYS = prevApiKeys
  if (prevAgentId === undefined) delete process.env.A2A_AGENT_ID
  else process.env.A2A_AGENT_ID = prevAgentId
})

const authHeaders = { 'x-api-key': API_KEY }

function mkReq(body: string, headers: Record<string, string> = authHeaders) {
  return new NextRequest('http://localhost/api/a2a/registry/agent-1', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  })
}

describe('R324-B: PUT /api/a2a/registry/[id] —— 非法 JSON → 400', () => {
  it('非法 JSON（语法错误）→ 400', async () => {
    const res = await PUT(mkReq('not-json'), { params: Promise.resolve({ id: 'agent-1' }) })
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.success).toBe(false)
  })

  it('body 为 null → 400', async () => {
    const res = await PUT(mkReq('null'), { params: Promise.resolve({ id: 'agent-1' }) })
    expect(res.status).toBe(400)
  })

  it('body 为标量（数字）→ 400', async () => {
    const res = await PUT(mkReq('123'), { params: Promise.resolve({ id: 'agent-1' }) })
    expect(res.status).toBe(400)
  })

  it('body 为数组（未 allowArray）→ 400', async () => {
    const res = await PUT(mkReq('[{"name":"x"}]'), { params: Promise.resolve({ id: 'agent-1' }) })
    expect(res.status).toBe(400)
  })

  it('成功路径不回归：合法 body → 200', async () => {
    const res = await PUT(mkReq(JSON.stringify({ name: 'renamed' })), {
      params: Promise.resolve({ id: 'agent-1' }),
    })
    expect(res.status).toBe(200)
    expect(boundary.registry.register).toHaveBeenCalled()
  })

  it('鉴权：缺少凭证 → 401（鉴权先于 body 解析）', async () => {
    const res = await PUT(mkReq('not-json', {}), { params: Promise.resolve({ id: 'agent-1' }) })
    expect(res.status).toBe(401)
  })
})
