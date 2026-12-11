/**
 * @fileoverview /api/a2a/jsonrpc 边界回归测试（第73轮 T443）
 * @description 覆盖上一轮修复引入/暴露的边界行为：
 *   - HTTP 状态码语义（传输层 4xx vs 应用层 200）
 *   - 空 body / 非 JSON / 非对象 body / 批量请求
 *   - 大 payload 不应 500
 *
 * 与 route.test.ts 的区别：这里 **不 mock** '@/lib/api/validation'，
 * 用真实的 zod schema 做校验，因此能覆盖「信封非法 → 400」这条链路。
 */

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST, OPTIONS } from '@/app/api/a2a/jsonrpc/route'
import { getTaskStore } from '@/lib/agents/a2a/task-store'
import { resetAgentCards } from '@/lib/agents/a2a/agent-card'
import { A2AErrorCodes } from '@/lib/agents/a2a/types'

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

// a2a 路由自带鉴权（仓库没有根 middleware.ts），本文件测的是协议行为，
// 把鉴权层 mock 掉让请求直达 handler。
vi.mock('@/lib/agents/a2a/auth', () => ({
  withA2AAuth: vi.fn(async (request: unknown, handler: (req: never) => Promise<Response>) =>
    handler(request as never)
  ),
  authenticateA2ARequest: vi.fn(async () => ({ method: 'jwt', userId: 'test-user' })),
  canAccessAgent: vi.fn(() => true),
}))

const baseUrl = 'http://localhost:3000/api/a2a/jsonrpc'

function post(body: string, contentType = 'application/json'): NextRequest {
  return new NextRequest(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  })
}

describe('/api/a2a/jsonrpc — 边界回归', () => {
  beforeAll(() => {
    getTaskStore().cleanupOldTasks(0)
  })

  afterEach(() => {
    vi.clearAllMocks()
    resetAgentCards()
  })

  // ==========================================================================
  // 传输层边界：非法信封必须 400
  // ==========================================================================

  it('T1: 完全空的 body 应返回 400 INVALID_REQUEST（而不是 parse error）', async () => {
    const response = await POST(post(''))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.jsonrpc).toBe('2.0')
    expect(data.error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
    expect(data.id).toBeNull()
  })

  it('T2: 只有空白字符的 body 应返回 400', async () => {
    const response = await POST(post('   \n\t  '))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
  })

  it('T3: 非 JSON 文本应返回 400 PARSE_ERROR', async () => {
    const response = await POST(post('not json at all'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.code).toBe(A2AErrorCodes.PARSE_ERROR)
  })

  it('T4: JSON null body 应返回 400 INVALID_REQUEST', async () => {
    const response = await POST(post('null'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
  })

  it('T5: 顶层是数组以外的原始值（数字）应返回 400', async () => {
    const response = await POST(post('42'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
  })

  it('T6: 缺少 method 字段的信封应返回 400', async () => {
    const response = await POST(post(JSON.stringify({ jsonrpc: '2.0', id: 1 })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
  })

  it('T7: jsonrpc 版本不是 2.0 应返回 400', async () => {
    const response = await POST(post(JSON.stringify({ jsonrpc: '1.0', method: 'test', id: 1 })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
  })

  it('T8: 空数组批量请求应返回 400', async () => {
    const response = await POST(post('[]'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
  })

  // ==========================================================================
  // 应用层边界：信封合法 → 200，错误在 body 里
  // ==========================================================================

  it('T9: 未知方法应返回 200 且 error.code = METHOD_NOT_FOUND', async () => {
    const response = await POST(
      post(JSON.stringify({ jsonrpc: '2.0', method: 'does/notExist', id: 10 }))
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.error).toBeDefined()
    expect(data.error.code).toBe(A2AErrorCodes.METHOD_NOT_FOUND)
    expect(data.id).toBe(10)
  })

  it('T10: 取消不存在的任务应返回 200 且 error 里带上 not found 信息', async () => {
    const response = await POST(
      post(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'tasks/cancel',
          params: { id: 'no-such-task-xyz' },
          id: 11,
        })
      )
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.error).toBeDefined()
    expect(data.error.code).toBeDefined()
    expect(data.error.message).toContain('not found')
    // handler 已修复：typed A2A 错误不再被收敛成 INTERNAL_ERROR，
    // TASK_NOT_FOUND(-32001) 语义码得以保留（见 T805 对齐任务）。
    expect(data.error.code).toBe(A2AErrorCodes.TASK_NOT_FOUND)
  })

  it('T11: 缺少 id 的取消请求应返回 200 且带 error', async () => {
    const response = await POST(
      post(JSON.stringify({ jsonrpc: '2.0', method: 'tasks/cancel', params: {}, id: 12 }))
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.error).toBeDefined()
    expect(data.id).toBe(12)
  })

  it('T12: 缺少 messageId 的 message/send 应返回 200 且带 error', async () => {
    const response = await POST(
      post(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'message/send',
          params: { message: { role: 'user', parts: [] } },
          id: 13,
        })
      )
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.error).toBeDefined()
  })

  // ==========================================================================
  // 体积 / 编码边界
  // ==========================================================================

  it('T13: 1MB 大 payload 不应 500，且信封合法时返回 200', async () => {
    const large = 'x'.repeat(1_000_000)
    const response = await POST(
      post(JSON.stringify({ jsonrpc: '2.0', method: 'tasks/list', params: { q: large }, id: 14 }))
    )

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.jsonrpc).toBe('2.0')
  })

  it('T14: Unicode 内容应原样透传，不应 500', async () => {
    const response = await POST(
      post(JSON.stringify({ jsonrpc: '2.0', method: 'tasks/list', params: { q: '世界🌍' }, id: 15 }))
    )

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.jsonrpc).toBe('2.0')
  })

  it('T15: 批量请求中混合合法/非法信封，批次整体 200，非法项带 error', async () => {
    const response = await POST(
      post(
        JSON.stringify([
          { jsonrpc: '2.0', method: 'agent/getCard', id: 20 },
          { jsonrpc: '2.0', method: 'nope/nope', id: 21 },
          { jsonrpc: '2.0', id: 22 },
        ])
      )
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data)).toBe(true)
    expect(data).toHaveLength(3)
    expect(data[0].result).toBeDefined()
    expect(data[1].error.code).toBe(A2AErrorCodes.METHOD_NOT_FOUND)
    expect(data[2].error.code).toBe(A2AErrorCodes.INVALID_REQUEST)
  })

  it('T16: OPTIONS 预检仍返回 204 与 CORS 头', async () => {
    const response = await OPTIONS()

    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeDefined()
  })
})
