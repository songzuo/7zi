/**
 * @fileoverview R311-B · heartbeat 路由的 Next16 `params` 语义回归测试
 *
 * 背景：Next.js 15+/16 中动态路由段的 `params` 是 `Promise<{...}>`。
 * 该路由此前声明为 `params: { id: string }` 并同步解构，
 * 导致 `id` 恒为 `undefined` → `registry.updateHeartbeat(undefined)` 必然 404，
 * 且 `body.status` / `body.load` 更新分支永远不生效。
 *
 * 本套件 mock 掉两个外部边界：
 *   - `@/lib/agents/a2a/auth`（withA2AAuth）—— 直接放行，专注 params 语义
 *   - `@/lib/agents/a2a/agent-registry`（getAgentRegistry）—— 用 spy 断言 id 透传
 * 其余（NextResponse、真实 JSON 解析）走真实实现。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// 鉴权包装：直接透传给 handler，避免 401 干扰。
vi.mock('@/lib/agents/a2a/auth', () => ({
  withA2AAuth: async (
    req: NextRequest,
    handler: (r: NextRequest, auth: { method: string }) => Promise<Response>
  ) => handler(req, { method: 'jwt', userId: 'test-user' }),
}))

const updateHeartbeat = vi.fn()
const updateStatus = vi.fn()
const updateLoad = vi.fn()
const registryGet = vi.fn()

vi.mock('@/lib/agents/a2a/agent-registry', () => ({
  getAgentRegistry: () => ({
    updateHeartbeat,
    updateStatus,
    updateLoad,
    get: registryGet,
  }),
}))

import { POST } from '../route'

const AGENT = {
  id: 'agent-123',
  name: 'Agent 123',
  url: 'http://agent.local',
  capabilities: [],
  skills: [],
  status: 'online',
  lastHeartbeat: '2026-12-23T00:00:00.000Z',
  load: 0,
}

const makeRequest = (body: unknown = {}) =>
  new NextRequest('http://localhost:3000/api/a2a/registry/agent-123/heartbeat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

/** Next16 语义：params 是 Promise */
const makeContext = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  updateHeartbeat.mockReturnValue(true)
  updateStatus.mockReturnValue(true)
  updateLoad.mockReturnValue(true)
  registryGet.mockReturnValue(AGENT)
})

describe('R311-B · /api/a2a/registry/[id]/heartbeat Next16 params 语义', () => {
  it('把动态段 id 正确透传到 registry.updateHeartbeat，并返回 200', async () => {
    const response = await POST(makeRequest(), makeContext('agent-123'))

    expect(response.status).toBe(200)
    expect(updateHeartbeat).toHaveBeenCalledTimes(1)
    expect(updateHeartbeat).toHaveBeenCalledWith('agent-123')

    const data = await response.json()
    expect(data.message).toBe('Heartbeat updated successfully')
    expect(data.agent).toEqual(AGENT)
  })

  it('params 未被 await 时 id 会退化为 undefined —— 断言 id 不是 undefined', async () => {
    await POST(makeRequest(), makeContext('agent-xyz'))

    const passedId = updateHeartbeat.mock.calls[0]?.[0]
    expect(passedId).not.toBeUndefined()
    expect(passedId).toBe('agent-xyz')
  })

  it('未知 id 仍返回 404（Agent not found）', async () => {
    updateHeartbeat.mockReturnValue(false)

    const response = await POST(makeRequest(), makeContext('does-not-exist'))

    expect(response.status).toBe(404)
    expect(updateHeartbeat).toHaveBeenCalledWith('does-not-exist')

    const data = await response.json()
    expect(data.error).toBe('Agent not found')
    expect(data.message).toContain('does-not-exist')
  })

  it('body.status 存在时调用 registry.updateStatus', async () => {
    const response = await POST(
      makeRequest({ status: 'busy' }),
      makeContext('agent-123')
    )

    expect(response.status).toBe(200)
    expect(updateStatus).toHaveBeenCalledTimes(1)
    expect(updateStatus).toHaveBeenCalledWith('agent-123', 'busy')
  })

  it('body.load 存在时调用 registry.updateLoad', async () => {
    const response = await POST(
      makeRequest({ load: 0.75 }),
      makeContext('agent-123')
    )

    expect(response.status).toBe(200)
    expect(updateLoad).toHaveBeenCalledTimes(1)
    expect(updateLoad).toHaveBeenCalledWith('agent-123', 0.75)
  })

  it('body 同时含 status 与 load 时两个更新分支都生效', async () => {
    const response = await POST(
      makeRequest({ status: 'offline', load: 0.25 }),
      makeContext('agent-123')
    )

    expect(response.status).toBe(200)
    expect(updateStatus).toHaveBeenCalledWith('agent-123', 'offline')
    expect(updateLoad).toHaveBeenCalledWith('agent-123', 0.25)
  })

  it('没有 body.status / body.load 时不调用 updateStatus / updateLoad', async () => {
    const response = await POST(makeRequest(), makeContext('agent-123'))

    expect(response.status).toBe(200)
    expect(updateStatus).not.toHaveBeenCalled()
    expect(updateLoad).not.toHaveBeenCalled()
    expect(updateHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('load 为 0（falsy 但合法）时仍调用 updateLoad', async () => {
    const response = await POST(makeRequest({ load: 0 }), makeContext('agent-123'))

    expect(response.status).toBe(200)
    expect(updateLoad).toHaveBeenCalledWith('agent-123', 0)
  })

  it('未知 id 时即使 body 带 status/load 也不触发更新分支', async () => {
    updateHeartbeat.mockReturnValue(false)

    const response = await POST(
      makeRequest({ status: 'busy', load: 0.5 }),
      makeContext('missing-agent')
    )

    expect(response.status).toBe(404)
    expect(updateStatus).not.toHaveBeenCalled()
    expect(updateLoad).not.toHaveBeenCalled()
  })
})
