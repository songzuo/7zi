/**
 * R324-B 契约测试：POST /api/a2a/registry/[id]/heartbeat
 *
 * 非法 JSON / null / 标量 / 数组 → 400，不再冒泡成 500。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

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
import { POST } from '../route'

const API_KEY = 'r324b-heartbeat-key'

let prevApiKeys: string | undefined

beforeEach(() => {
  vi.clearAllMocks()
  prevApiKeys = process.env.A2A_API_KEYS
  process.env.A2A_API_KEYS = API_KEY
  boundary.registry.get.mockReturnValue({
    id: 'agent-123',
    name: 'agent 123',
    url: 'http://localhost/agent-123',
    capabilities: ['chat'],
  })
  boundary.registry.updateHeartbeat.mockReturnValue(true)
  boundary.registry.updateStatus = vi.fn()
  boundary.registry.updateLoad = vi.fn()
})

afterEach(() => {
  if (prevApiKeys === undefined) delete process.env.A2A_API_KEYS
  else process.env.A2A_API_KEYS = prevApiKeys
})

const authHeaders = { 'x-api-key': API_KEY }

function mkReq(body: string, headers: Record<string, string> = authHeaders) {
  return new NextRequest('http://localhost/api/a2a/registry/agent-123/heartbeat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  })
}

describe('R324-B: POST /api/a2a/registry/[id]/heartbeat —— 非法 JSON → 400', () => {
  it('非法 JSON（语法错误）→ 400', async () => {
    const res = await POST(mkReq('not-json'), { params: Promise.resolve({ id: 'agent-123' }) })
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toBe('Invalid request body')
  })

  it('body 为 null → 400', async () => {
    const res = await POST(mkReq('null'), { params: Promise.resolve({ id: 'agent-123' }) })
    expect(res.status).toBe(400)
  })

  it('body 为标量（数字）→ 400', async () => {
    const res = await POST(mkReq('123'), { params: Promise.resolve({ id: 'agent-123' }) })
    expect(res.status).toBe(400)
  })

  it('body 为数组（未 allowArray）→ 400', async () => {
    const res = await POST(mkReq('[{"status":"idle"}]'), {
      params: Promise.resolve({ id: 'agent-123' }),
    })
    expect(res.status).toBe(400)
  })

  it('成功路径不回归：合法 body → 非 400', async () => {
    const res = await POST(mkReq(JSON.stringify({ status: 'idle' })), {
      params: Promise.resolve({ id: 'agent-123' }),
    })
    expect(res.status).not.toBe(400)
  })

  it('鉴权：缺少凭证 → 401（鉴权先于 body 解析）', async () => {
    const res = await POST(mkReq('not-json', {}), { params: Promise.resolve({ id: 'agent-123' }) })
    expect(res.status).toBe(401)
  })
})
