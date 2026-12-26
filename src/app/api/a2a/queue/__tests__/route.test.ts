/**
 * A2A Queue Tests
 * /api/a2a/queue - Get queue status and statistics / enqueue / clear
 *
 * R321-A：原文件在 vi.hoisted(...) 处少一个右括号（PARSE_ERROR），
 * 且 import 路径写成 '../queue/route'（应为 '../route'）、
 * 引用了路由未导出的 GETHandler。
 * 现按 route.ts 的真实导出（GET/POST/DELETE）重写。
 *
 * 鉴权说明：queue 路由用 withA2AAuth 守门，但没有 canAccessAgent 分支，
 * 因此该路由**只有 401、没有 403**。测试用真实鉴权层（未 mock auth），
 * 通过 A2A_API_KEYS 环境变量注入未绑定 agentId 的 key。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  repo: {
    getMessageQueue: vi.fn(),
  },
}))

vi.mock('@/lib/agents/a2a/message-queue', () => ({
  getMessageQueue: boundary.repo.getMessageQueue,
}))

vi.mock('@/lib/agents/a2a/types', () => ({
  QueueMessage: class {
    constructor() {
      this.id = 'm1'
      this.taskId = 't1'
      this.agentId = 'a1'
      this.payload = {}
      this.createdAt = new Date().toISOString()
    }
  },
  TaskPriority: ['low', 'normal', 'high', 'critical'],
}))

import { NextRequest } from 'next/server'
import { GET, POST, DELETE } from '../route'

const API_KEY = 'queue-test-key'

let prevApiKeys: string | undefined
let prevApiKey: string | undefined

beforeEach(() => {
  vi.clearAllMocks()
  prevApiKeys = process.env.A2A_API_KEYS
  prevApiKey = process.env.A2A_API_KEY
  process.env.A2A_API_KEYS = API_KEY
  delete process.env.A2A_API_KEY
})

afterEach(() => {
  if (prevApiKeys === undefined) delete process.env.A2A_API_KEYS
  else process.env.A2A_API_KEYS = prevApiKeys
  if (prevApiKey === undefined) delete process.env.A2A_API_KEY
  else process.env.A2A_API_KEY = prevApiKey
})

const authHeaders = { 'x-api-key': API_KEY }

const mkGet = (url = 'http://localhost/api/a2a/queue', headers: Record<string, string> = authHeaders) =>
  new NextRequest(url, { method: 'GET', headers })

const mkPost = (body: unknown, headers: Record<string, string> = authHeaders) =>
  new NextRequest('http://localhost/api/a2a/queue', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

const mkDelete = (
  url = 'http://localhost/api/a2a/queue',
  headers: Record<string, string> = authHeaders
) => new NextRequest(url, { method: 'DELETE', headers })

function stubQueue(overrides: Record<string, unknown> = {}) {
  const queue = {
    getStats: vi.fn().mockReturnValue({ total: 3, byPriority: {}, byAgent: {} }),
    peek: vi.fn().mockReturnValue(null),
    getConfig: vi.fn().mockReturnValue({ maxSize: 100, ttl: 3600 }),
    enqueue: vi.fn(),
    size: vi.fn().mockReturnValue(4),
    clear: vi.fn(),
    getMessagesByAgent: vi.fn().mockReturnValue([]),
    getMessagesByPriority: vi.fn().mockReturnValue([]),
    remove: vi.fn().mockReturnValue(true),
    ...overrides,
  }
  boundary.repo.getMessageQueue.mockReturnValue(queue)
  return queue
}

describe('GET /api/a2a/queue', () => {
  it('返回队列状态', async () => {
    stubQueue()
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.status).toBe('ok')
    expect(data.stats.total).toBe(3)
    expect(data.config).toEqual({ maxSize: 100, ttl: 3600 })
    expect(data.nextMessage).toBeNull()
  })

  it('鉴权失败 401：无凭据', async () => {
    const queue = stubQueue()
    const res = await GET(mkGet('http://localhost/api/a2a/queue', {}))
    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('UNAUTHORIZED')
    expect(queue.getStats).not.toHaveBeenCalled()
  })

  it('鉴权失败 401：错误的 API Key', async () => {
    const queue = stubQueue()
    const res = await GET(
      mkGet('http://localhost/api/a2a/queue', { 'x-api-key': 'wrong-key' })
    )
    expect(res.status).toBe(401)
    expect(queue.getStats).not.toHaveBeenCalled()
  })

  it('参数非法/边界：队列读取异常 → 500', async () => {
    boundary.repo.getMessageQueue.mockImplementation(() => {
      throw new Error('queue boom')
    })
    const res = await GET(mkGet())
    expect(res.status).toBe(500)
    const data = await res.json()
    expect(data.error).toBe('Failed to get queue status')
    expect(data.message).toBe('queue boom')
  })
})

describe('POST /api/a2a/queue', () => {
  it('入队成功 → 201', async () => {
    const queue = stubQueue()
    const res = await POST(mkPost({ taskId: 't-1', agentId: 'a-1', payload: { x: 1 } }))
    const data = await res.json()
    expect(res.status).toBe(201)
    expect(data.message).toBe('Message enqueued successfully')
    expect(data.queueSize).toBe(4)
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    expect(queue.enqueue.mock.calls[0][0]).toMatchObject({
      taskId: 't-1',
      agentId: 'a-1',
      priority: 'normal',
      payload: { x: 1 },
    })
  })

  it('鉴权失败 401：无凭据不进入处理函数', async () => {
    const queue = stubQueue()
    const res = await POST(mkPost({ taskId: 't-1', agentId: 'a-1' }, {}))
    expect(res.status).toBe(401)
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('鉴权失败 401：错误的 API Key', async () => {
    const queue = stubQueue()
    const res = await POST(
      mkPost({ taskId: 't-1', agentId: 'a-1' }, { 'x-api-key': 'wrong-key' })
    )
    expect(res.status).toBe(401)
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('参数非法：缺 taskId/agentId → 400', async () => {
    const queue = stubQueue()
    const res = await POST(mkPost({ agentId: 'a-1' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('Validation error')
    expect(data.message).toBe('Missing required fields: taskId, agentId')
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('R324-B：body 不是 JSON → 400（客户端错误，非 500）', async () => {
    stubQueue()
    const res = await POST(
      new NextRequest('http://localhost/api/a2a/queue', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders },
        body: 'not-json',
      })
    )
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toBe('Invalid request body')
  })
})

describe('DELETE /api/a2a/queue', () => {
  it('清空队列 → 200', async () => {
    const queue = stubQueue()
    const res = await DELETE(mkDelete())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.message).toBe('Queue cleared successfully')
    expect(queue.clear).toHaveBeenCalledTimes(1)
  })

  it('鉴权失败 401：无凭据不清空队列', async () => {
    const queue = stubQueue()
    const res = await DELETE(mkDelete('http://localhost/api/a2a/queue', {}))
    expect(res.status).toBe(401)
    expect(queue.clear).not.toHaveBeenCalled()
  })

  it('鉴权失败 401：错误的 API Key', async () => {
    const queue = stubQueue()
    const res = await DELETE(
      mkDelete('http://localhost/api/a2a/queue', { 'x-api-key': 'wrong-key' })
    )
    expect(res.status).toBe(401)
    expect(queue.clear).not.toHaveBeenCalled()
  })

  it('参数非法：非法 priority → 400', async () => {
    const queue = stubQueue()
    const res = await DELETE(mkDelete('http://localhost/api/a2a/queue?priority=urgent'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('Invalid priority')
    expect(data.message).toContain('low, normal, high, critical')
    expect(queue.getMessagesByPriority).not.toHaveBeenCalled()
  })

  it('按 agentId 精确删除 → 200', async () => {
    const queue = stubQueue({
      getMessagesByAgent: vi
        .fn()
        .mockReturnValue([
          { id: 'm1', priority: 'normal' },
          { id: 'm2', priority: 'normal' },
        ]),
    })
    const res = await DELETE(mkDelete('http://localhost/api/a2a/queue?agentId=a-1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.removed).toBe(2)
    expect(queue.remove).toHaveBeenCalledTimes(2)
  })
})
