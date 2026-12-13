/**
 * T738 · a2a queue/registry 路由覆盖（双树同源）
 *
 * 真实 NextRequest 调 handler；只 mock 外部边界：logger、
 * 鉴权包装 @/lib/agents/a2a/auth（该文件仅 workspace 存在；
 * 7zi 的 a2a 路由无鉴权层——以模块存在与否分支锁定两种实际行为）。
 * 队列与注册表用真实单例（内存结构，属被测逻辑），用例间 reset。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as fs from 'node:fs'
import * as path from 'node:path'

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), auth: vi.fn() },
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

// workspace-only 鉴权模块：7zi 无此文件，mock 工厂在 7zi 不会被引用（路由不 import 它）。
// 语义与真实 withA2AAuth/canAccessAgent 一致：无凭据 → 401；
// X-API-Key 绑定 agentId 时仅可操作自身 agent；JWT 方式全放行。
vi.mock('@/lib/agents/a2a/auth', () => ({
  withA2AAuth: async (req: NextRequest, handler: (r: NextRequest, a: { method: string; userId?: string; agentId?: string }) => Promise<Response>) => {
    const bearer = req.headers.get('authorization')
    if (bearer?.startsWith('Bearer ') && bearer.substring(7).length >= 10) {
      return handler(req, { method: 'jwt', userId: 'jwt-user' })
    }
    const key = req.headers.get('x-api-key')
    if (key && key.startsWith('scoped:')) {
      return handler(req, { method: 'apiKey', agentId: key.substring(7) })
    }
    if (key && key === 'global-key') {
      return handler(req, { method: 'apiKey' })
    }
    return new Response(JSON.stringify({ success: false, error: { message: 'Missing or invalid credentials' } }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    })
  },
  canAccessAgent: (auth: { method: string; agentId?: string }, agentId: string) =>
    auth.method === 'jwt' || !auth.agentId || auth.agentId === agentId,
}))

import { GET as queueGET, POST as queuePOST, DELETE as queueDELETE } from '../queue/route'
import { GET as regGET, POST as regPOST } from '../registry/route'
import { GET as idGET, PUT as idPUT, DELETE as idDELETE, PATCH as idPATCH } from '../registry/[id]/route'
import { getMessageQueue, resetMessageQueue } from '@/lib/agents/a2a/message-queue'
import { getAgentRegistry, resetAgentRegistry } from '@/lib/agents/a2a/agent-registry'

const HAS_AUTH_MODULE = fs.existsSync(path.join(process.cwd(), 'src/lib/agents/a2a/auth.ts'))
const JWT = { authorization: 'Bearer jwt-token-123456' }
const SCOPED_A = { 'x-api-key': 'scoped:agent-a' }

const qReq = (method: string, url: string, body?: unknown, headers: Record<string, string> = JWT) =>
  new NextRequest(url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

const seedAgent = (over: object = {}) => ({
  id: 'agent-a', name: 'Agent A', url: 'http://a.local', capabilities: ['chat'],
  skills: ['summarize'], status: 'online', lastHeartbeat: new Date().toISOString(), ...over,
})

beforeEach(() => {
  resetMessageQueue()
  resetAgentRegistry()
})

describe('a2a queue', () => {
  it('无凭据 GET → workspace 401 / 7zi 无鉴权层放行（双树锁定）', async () => {
    const res = await queueGET(qReq('GET', 'http://localhost/api/a2a/queue', undefined, {}))
    expect(res.status).toBe(HAS_AUTH_MODULE ? 401 : 200)
  })

  it('空队列 GET → stats.total=0、nextMessage=null', async () => {
    const res = await queueGET(qReq('GET', 'http://localhost/api/a2a/queue'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.stats.total).toBe(0)
    expect(data.nextMessage).toBeNull()
    expect(data.config).toBeDefined()
  })

  it('POST 入队成功 → 201 且 queueSize=1、回显 queuedMessage', async () => {
    const res = await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', {
      id: 'm1', taskId: 't1', agentId: 'agent-a', priority: 'high', payload: { x: 1 },
    }))
    const data = await res.json()
    expect(res.status).toBe(201)
    expect(data.queueSize).toBe(1)
    expect(data.queuedMessage.id).toBe('m1')
    expect(data.queuedMessage.priority).toBe('high')
    expect(getMessageQueue().size()).toBe(1)
  })

  it('POST 缺 taskId/agentId → 400', async () => {
    const res = await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { payload: {} }))
    expect(res.status).toBe(400)
    expect(getMessageQueue().size()).toBe(0)
  })

  it('POST 缺省字段默认 normal 优先级与空 payload', async () => {
    const res = await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { taskId: 't2', agentId: 'agent-a' }))
    const data = await res.json()
    expect(res.status).toBe(201)
    expect(data.queuedMessage.priority).toBe('normal')
    expect(data.queuedMessage.payload).toEqual({})
    expect(data.queuedMessage.id).toBeTruthy()
  })

  it('POST 非法优先级 → 队列抛错 500', async () => {
    const res = await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', {
      taskId: 't3', agentId: 'agent-a', priority: 'urgent',
    }))
    expect(res.status).toBe(500)
  })

  it('重复入队同一 id → 无去重，优先级队列再入一份（size=2，如实锁定）', async () => {
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm1', taskId: 't1', agentId: 'agent-a', payload: { v: 1 } }))
    const res2 = await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm1', taskId: 't1', agentId: 'agent-a', payload: { v: 2 } }))
    const d2 = await res2.json()
    expect(res2.status).toBe(201)
    expect(d2.queueSize).toBe(2)
    expect(getMessageQueue().size()).toBe(2)
  })

  it('GET 入队后 stats/nextMessage 反映队首', async () => {
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm1', taskId: 't1', agentId: 'agent-a' }))
    const res = await queueGET(qReq('GET', 'http://localhost/api/a2a/queue'))
    const data = await res.json()
    expect(data.stats.total).toBe(1)
    expect(data.nextMessage.id).toBe('m1')
  })

  it('DELETE 按 agentId 批量移除', async () => {
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm1', taskId: 't1', agentId: 'agent-a' }))
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm2', taskId: 't2', agentId: 'agent-b' }))
    const res = await queueDELETE(qReq('DELETE', 'http://localhost/api/a2a/queue?agentId=agent-a'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.removed).toBe(1)
    expect(data.queueSize).toBe(1)
  })

  it('DELETE 无参数清空全队列', async () => {
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm1', taskId: 't1', agentId: 'agent-a' }))
    const res = await queueDELETE(qReq('DELETE', 'http://localhost/api/a2a/queue'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.queueSize).toBe(0)
  })

  it('T1003：DELETE 非法 priority → 400 且不回显原值、不删消息', async () => {
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm1', taskId: 't1', agentId: 'agent-a', priority: 'high' }))
    const res = await queueDELETE(qReq('DELETE', 'http://localhost/api/a2a/queue?priority=urgent'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(JSON.stringify(data)).not.toContain('urgent')
    expect(getMessageQueue().size()).toBe(1)
  })

  it('DELETE 按 priority 移除', async () => {
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm1', taskId: 't1', agentId: 'agent-a', priority: 'high' }))
    await queuePOST(qReq('POST', 'http://localhost/api/a2a/queue', { id: 'm2', taskId: 't2', agentId: 'agent-a', priority: 'low' }))
    const res = await queueDELETE(qReq('DELETE', 'http://localhost/api/a2a/queue?priority=high'))
    const data = await res.json()
    expect(data.removed).toBe(1)
    expect(data.queueSize).toBe(1)
  })
})

describe('a2a registry', () => {
  it('POST 注册成功 → 201 且可查到 agent', async () => {
    const res = await regPOST(qReq('POST', 'http://localhost/api/a2a/registry', seedAgent()))
    const data = await res.json()
    expect(res.status).toBe(201)
    expect(data.data.agent.id).toBe('agent-a')
    expect(getAgentRegistry().get('agent-a')?.name).toBe('Agent A')
  })

  it('POST 未指定 id → workspace 服务端生成并回显 id / 7zi 内部生成但不回写（agent=undefined 双树锁定）', async () => {
    const { id: _drop, ...rest } = seedAgent()
    const res = await regPOST(qReq('POST', 'http://localhost/api/a2a/registry', rest))
    const data = await res.json()
    expect(res.status).toBe(201)
    if (HAS_AUTH_MODULE) {
      expect(data.data.agent.id).toBeTruthy()
      expect(getAgentRegistry().get(data.data.agent.id)?.name).toBe('Agent A')
    } else {
      // 7zi registry.register() 内部 uuidv4() 兜底但路由以 undefined id 查询 → agent undefined（已知缺陷，如实锁定）
      expect(data.data.agent).toBeUndefined()
      expect(getAgentRegistry().getAll()).toHaveLength(1)
    }
  })

  it('POST 缺 name/url → 400', async () => {
    const res = await regPOST(qReq('POST', 'http://localhost/api/a2a/registry', { name: 'only-name' }))
    expect(res.status).toBe(400)
  })

  it('POST 重复注册同 id → upsert 覆盖（name 更新）', async () => {
    await regPOST(qReq('POST', 'http://localhost/api/a2a/registry', seedAgent()))
    const res = await regPOST(qReq('POST', 'http://localhost/api/a2a/registry', seedAgent({ name: 'Renamed' })))
    expect(res.status).toBe(201)
    expect(getAgentRegistry().get('agent-a')?.name).toBe('Renamed')
    expect(getAgentRegistry().getAll()).toHaveLength(1)
  })

  it('GET 列表与 capability/skill/status 过滤', async () => {
    getAgentRegistry().register(seedAgent() as never)
    getAgentRegistry().register(seedAgent({ id: 'agent-b', name: 'B', capabilities: ['vision'], skills: ['ocr'], status: 'busy' }) as never)
    const all = await (await regGET(qReq('GET', 'http://localhost/api/a2a/registry'))).json()
    expect(all.data.count).toBe(2)
    const byCap = await (await regGET(qReq('GET', 'http://localhost/api/a2a/registry?capability=vision'))).json()
    expect(byCap.data.agents.map((a: { id: string }) => a.id)).toEqual(['agent-b'])
    const byStatus = await (await regGET(qReq('GET', 'http://localhost/api/a2a/registry?status=online'))).json()
    expect(byStatus.data.count).toBe(1)
    const avail = await (await regGET(qReq('GET', 'http://localhost/api/a2a/registry?available=true'))).json()
    expect(avail.data.agents[0].id).toBe('agent-a')
  })

  it('T1003：非法 status 只忽略该过滤（返回全量）', async () => {
    getAgentRegistry().register(seedAgent() as never)
    getAgentRegistry().register(seedAgent({ id: 'agent-b', name: 'B', status: 'busy' }) as never)
    const res = await regGET(qReq('GET', 'http://localhost/api/a2a/registry?status=banana'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.count).toBe(2)
  })

  it('scoped API Key 在 workspace 仅见自身 agent / 7zi 无鉴权层全量可见（双树锁定）', async () => {
    getAgentRegistry().register(seedAgent() as never)
    getAgentRegistry().register(seedAgent({ id: 'agent-b', name: 'B' }) as never)
    const res = await regGET(qReq('GET', 'http://localhost/api/a2a/registry', undefined, SCOPED_A))
    const data = await res.json()
    expect(res.status).toBe(200)
    if (HAS_AUTH_MODULE) {
      expect(data.data.count).toBe(1)
      expect(data.data.agents[0].id).toBe('agent-a')
    } else {
      expect(data.data.count).toBe(2)
    }
  })

  it('scoped key 指定他人 id 注册 → workspace 403 / 7zi upsert 放行（双树锁定）', async () => {
    getAgentRegistry().register(seedAgent({ id: 'agent-b', name: 'Victim' }) as never)
    const res = await regPOST(qReq('POST', 'http://localhost/api/a2a/registry', seedAgent({ id: 'agent-b', name: 'Hijack' }), SCOPED_A))
    if (HAS_AUTH_MODULE) {
      expect(res.status).toBe(403)
      expect(getAgentRegistry().get('agent-b')?.name).toBe('Victim')
    } else {
      expect(res.status).toBe(201)
      expect(getAgentRegistry().get('agent-b')?.name).toBe('Hijack')
    }
  })
})

describe('a2a registry/[id]', () => {
  it('GET 存在 → 200 回显 agent', async () => {
    getAgentRegistry().register(seedAgent() as never)
    const res = await idGET(qReq('GET', 'http://localhost/api/a2a/registry/agent-a'), ctx('agent-a'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.id).toBe('agent-a')
  })

  it('GET 不存在 → 404', async () => {
    const res = await idGET(qReq('GET', 'http://localhost/api/a2a/registry/nope'), ctx('nope'))
    expect(res.status).toBe(404)
  })

  it('scoped key 查他人 → workspace 403（存在性预检）/ 7zi 直接 404 或 200（双树锁定）', async () => {
    getAgentRegistry().register(seedAgent() as never)
    const res = await idGET(qReq('GET', 'http://localhost/api/a2a/registry/agent-a', undefined, SCOPED_A), ctx('agent-a'))
    // scoped:a 恰好可访问 agent-a 本身；改用 scoped:other 校验越权
    const res2 = await idGET(qReq('GET', 'http://localhost/api/a2a/registry/agent-a', undefined, { 'x-api-key': 'scoped:other' }), ctx('agent-a'))
    expect([200, 401].includes(res.status)).toBe(true)
    if (HAS_AUTH_MODULE) {
      expect(res2.status).toBe(403)
    } else {
      expect(res2.status).toBe(200)
    }
  })

  it('PUT 更新 name/status 成功', async () => {
    getAgentRegistry().register(seedAgent() as never)
    const res = await idPUT(qReq('PUT', 'http://localhost/api/a2a/registry/agent-a', { name: 'A2', status: 'busy' }), ctx('agent-a'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.agent.name).toBe('A2')
    expect(data.data.agent.status).toBe('busy')
  })

  it('PUT 不存在 → 404', async () => {
    const res = await idPUT(qReq('PUT', 'http://localhost/api/a2a/registry/nope', { name: 'x' }), ctx('nope'))
    expect(res.status).toBe(404)
  })

  it('PUT 非法 status → workspace 400 / 7zi 放行写入（双树锁定）', async () => {
    getAgentRegistry().register(seedAgent() as never)
    const res = await idPUT(qReq('PUT', 'http://localhost/api/a2a/registry/agent-a', { status: 'sleeping' }), ctx('agent-a'))
    if (HAS_AUTH_MODULE) {
      expect(res.status).toBe(400)
      expect(getAgentRegistry().get('agent-a')?.status).toBe('online')
    } else {
      expect(res.status).toBe(200)
      expect(getAgentRegistry().get('agent-a')?.status).toBe('sleeping')
    }
  })

  it('PUT capabilities 非数组 → workspace 400 / 7zi 不校验（双树锁定）', async () => {
    getAgentRegistry().register(seedAgent() as never)
    const res = await idPUT(qReq('PUT', 'http://localhost/api/a2a/registry/agent-a', { capabilities: 'chat' }), ctx('agent-a'))
    if (HAS_AUTH_MODULE) {
      expect(res.status).toBe(400)
    } else {
      expect(res.status).toBe(200)
    }
  })

  it('DELETE 注销成功，后续 GET → 404', async () => {
    getAgentRegistry().register(seedAgent() as never)
    const res = await idDELETE(qReq('DELETE', 'http://localhost/api/a2a/registry/agent-a'), ctx('agent-a'))
    expect(res.status).toBe(200)
    const after = await idGET(qReq('GET', 'http://localhost/api/a2a/registry/agent-a'), ctx('agent-a'))
    expect(after.status).toBe(404)
  })

  it('DELETE 不存在 → 404', async () => {
    const res = await idDELETE(qReq('DELETE', 'http://localhost/api/a2a/registry/nope'), ctx('nope'))
    expect(res.status).toBe(404)
  })

  it('PATCH 心跳更新 lastHeartbeat 字段存在且不改变 id', async () => {
    getAgentRegistry().register(seedAgent({ lastHeartbeat: '2000-01-01T00:00:00.000Z' }) as never)
    const res = await idPATCH(qReq('PATCH', 'http://localhost/api/a2a/registry/agent-a'), ctx('agent-a'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.agent.id).toBe('agent-a')
    expect(data.data.agent.lastHeartbeat).not.toBe('2000-01-01T00:00:00.000Z')
  })

  it('PATCH 不存在 agent → 404', async () => {
    const res = await idPATCH(qReq('PATCH', 'http://localhost/api/a2a/registry/nope'), ctx('nope'))
    expect(res.status).toBe(404)
  })
})
