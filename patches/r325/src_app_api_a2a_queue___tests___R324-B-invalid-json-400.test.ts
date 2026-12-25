/**
 * R324-B 契约测试：POST /api/a2a/queue
 *
 * 非法 JSON / null / 标量 / 数组 → 400（客户端错误），不再冒泡成 500。
 *
 * 鉴权说明：queue 路由用 withA2AAuth 守门（只有 401，没有 403）。
 * 与同目录 route.test.ts 一致，用真实鉴权层 + A2A_API_KEYS 环境变量注入 key。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/agents/a2a/message-queue', () => ({
  getMessageQueue: vi.fn(),
}))

vi.mock('@/lib/agents/a2a/types', () => ({
  QueueMessage: class {},
  TaskPriority: ['low', 'normal', 'high', 'critical'],
}))

import { getMessageQueue } from '@/lib/agents/a2a/message-queue'
import { POST } from '../route'

const API_KEY = 'r324b-queue-key'

let prevApiKeys: string | undefined
let prevApiKey: string | undefined

beforeEach(() => {
  vi.clearAllMocks()
  prevApiKeys = process.env.A2A_API_KEYS
  prevApiKey = process.env.A2A_API_KEY
  process.env.A2A_API_KEYS = API_KEY
  delete process.env.A2A_API_KEY
  ;(getMessageQueue as ReturnType<typeof vi.fn>).mockReturnValue({
    enqueue: vi.fn(),
    dequeue: vi.fn(),
    peek: vi.fn(() => null),
    getStats: vi.fn(() => ({ total: 0, byPriority: {}, byAgent: {} })),
    getConfig: vi.fn(() => ({})),
    size: vi.fn(() => 0),
  })
})

afterEach(() => {
  if (prevApiKeys === undefined) delete process.env.A2A_API_KEYS
  else process.env.A2A_API_KEYS = prevApiKeys
  if (prevApiKey === undefined) delete process.env.A2A_API_KEY
  else process.env.A2A_API_KEY = prevApiKey
})

const authHeaders = { 'x-api-key': API_KEY }

function mkReq(body: string, headers: Record<string, string> = authHeaders) {
  return new NextRequest('http://localhost/api/a2a/queue', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  })
}

describe('R324-B: POST /api/a2a/queue —— 非法 JSON → 400', () => {
  it('非法 JSON（语法错误）→ 400', async () => {
    const res = await POST(mkReq('not-json'))
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toBe('Invalid request body')
  })

  it('body 为 null → 400', async () => {
    const res = await POST(mkReq('null'))
    expect(res.status).toBe(400)
  })

  it('body 为标量（数字）→ 400', async () => {
    const res = await POST(mkReq('123'))
    expect(res.status).toBe(400)
  })

  it('body 为数组（未 allowArray）→ 400', async () => {
    const res = await POST(mkReq('[{"taskId":"t","agentId":"a"}]'))
    expect(res.status).toBe(400)
  })

  it('成功路径不回归：合法 body → 201', async () => {
    const res = await POST(mkReq(JSON.stringify({ taskId: 't-1', agentId: 'a-1' })))
    expect(res.status).toBe(201)
  })

  it('鉴权：缺少凭证 → 401（鉴权先于 body 解析）', async () => {
    const res = await POST(mkReq('not-json', {}))
    expect(res.status).toBe(401)
  })
})
