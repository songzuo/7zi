/**
 * R324-B 契约测试：POST /api/a2a/registry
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
import { POST } from '../route'

const API_KEY = 'r324b-registry-key'

let prevApiKeys: string | undefined
let prevAgentId: string | undefined

beforeEach(() => {
  vi.clearAllMocks()
  prevApiKeys = process.env.A2A_API_KEYS
  prevAgentId = process.env.A2A_AGENT_ID
  process.env.A2A_API_KEYS = API_KEY
  delete process.env.A2A_AGENT_ID
  boundary.registry.getAll.mockReturnValue([])
})

afterEach(() => {
  if (prevApiKeys === undefined) delete process.env.A2A_API_KEYS
  else process.env.A2A_API_KEYS = prevApiKeys
  if (prevAgentId === undefined) delete process.env.A2A_AGENT_ID
  else process.env.A2A_AGENT_ID = prevAgentId
})

const authHeaders = { 'x-api-key': API_KEY }

function mkReq(body: string, headers: Record<string, string> = authHeaders) {
  return new NextRequest('http://localhost/api/a2a/registry', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  })
}

describe('R324-B: POST /api/a2a/registry —— 非法 JSON → 400', () => {
  it('非法 JSON（语法错误）→ 400', async () => {
    const res = await POST(mkReq('not-json'))
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.success).toBe(false)
  })

  it('body 为 null → 400', async () => {
    const res = await POST(mkReq('null'))
    expect(res.status).toBe(400)
  })

  it('body 为标量（字符串）→ 400', async () => {
    const res = await POST(mkReq('"hello"'))
    expect(res.status).toBe(400)
  })

  it('body 为数组（未 allowArray）→ 400', async () => {
    const res = await POST(mkReq('[{"name":"a","url":"http://x"}]'))
    expect(res.status).toBe(400)
  })

  it('成功路径不回归：合法 body → 201', async () => {
    const res = await POST(mkReq(JSON.stringify({ name: 'a', url: 'http://x' })))
    expect(res.status).toBe(201)
    expect(boundary.registry.register).toHaveBeenCalled()
  })

  it('鉴权：缺少凭证 → 401（鉴权先于 body 解析）', async () => {
    const res = await POST(mkReq('not-json', {}))
    expect(res.status).toBe(401)
  })
})
