/**
 * WebhookPlugin 测试（经 src/lib/webhook 再导出面）
 *
 * 覆盖：端点 CRUD、事件分发（匹配/通配/禁用）、投递成功/失败/重试状态机、
 * HMAC 签名头、统计/健康、hook 注册与分发、生命周期。
 * fetch 是允许 mock 的外部边界；队列处理走 fake timers。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'crypto'
import {
  WebhookPlugin,
  webhookManager,
  type WebhookEndpoint,
  type CreateEndpointInput,
  type UpdateEndpointInput,
  type DeleteEndpointInput,
  type GetEndpointInput,
  type TriggerInput,
} from '../index'

function okResponse(body = 'ok', status = 200) {
  return { ok: true, status, text: async () => body }
}
function errResponse(status = 500) {
  return { ok: false, status, text: async () => 'err' }
}

interface PluginInternals {
  processQueue: () => Promise<void>
}

describe('WebhookPlugin 端点管理', () => {
  let plugin: WebhookPlugin

  beforeEach(() => {
    plugin = new WebhookPlugin()
  })

  it('createEndpoint 返回启用的端点并更新统计', async () => {
    const ep = await plugin.execute<CreateEndpointInput, WebhookEndpoint>('createEndpoint', {
      url: 'https://example.com/hook',
      events: ['order.created'],
      headers: { 'X-Custom': '1' },
    })
    expect(ep.id).toBeTruthy()
    expect(ep.enabled).toBe(true)
    expect(ep.url).toBe('https://example.com/hook')
    expect(ep.events).toEqual(['order.created'])
    expect(ep.headers).toEqual({ 'X-Custom': '1' })
    expect(ep.createdAt).toBeInstanceOf(Date)
    const stats = await plugin.execute('stats')
    expect((stats as { endpoints: number }).endpoints).toBe(1)
  })

  it('getEndpoint 取回已创建端点，未知 id 返回 undefined', async () => {
    const ep = await plugin.execute<CreateEndpointInput, WebhookEndpoint>('createEndpoint', {
      url: 'https://a.com',
      events: ['e'],
    })
    expect(await plugin.execute('getEndpoint', { id: ep.id })).toEqual(ep)
    expect(await plugin.execute('getEndpoint', { id: 'nope' })).toBeUndefined()
  })

  it('updateEndpoint 部分更新：只改传入字段', async () => {
    const ep = await plugin.execute<CreateEndpointInput, WebhookEndpoint>('createEndpoint', {
      url: 'https://a.com',
      events: ['e1'],
    })
    const updated = await plugin.execute<UpdateEndpointInput, WebhookEndpoint>('updateEndpoint', {
      id: ep.id,
      url: 'https://b.com',
      enabled: false,
    })
    expect(updated?.url).toBe('https://b.com')
    expect(updated?.enabled).toBe(false)
    expect(updated?.events).toEqual(['e1'])
    expect(updated!.updatedAt.getTime()).toBeGreaterThanOrEqual(ep.updatedAt.getTime())
  })

  it('updateEndpoint 不存在的 id 返回 undefined', async () => {
    expect(await plugin.execute('updateEndpoint', { id: 'missing', url: 'x' })).toBeUndefined()
  })

  it('deleteEndpoint 成功后再次删除为 false 且统计归零', async () => {
    const ep = await plugin.execute<CreateEndpointInput, WebhookEndpoint>('createEndpoint', {
      url: 'https://a.com',
      events: ['e'],
    })
    expect(await plugin.execute('deleteEndpoint', { id: ep.id })).toEqual({ success: true })
    expect(await plugin.execute('deleteEndpoint', { id: ep.id })).toEqual({ success: false })
    expect(await plugin.execute('listEndpoints')).toEqual([])
    const stats = (await plugin.execute('stats')) as { endpoints: number }
    expect(stats.endpoints).toBe(0)
  })

  it('listEndpoints 返回全部端点', async () => {
    await plugin.execute('createEndpoint', { url: 'https://a.com', events: ['e'] })
    await plugin.execute('createEndpoint', { url: 'https://b.com', events: ['f'] })
    const list = (await plugin.execute('listEndpoints')) as WebhookEndpoint[]
    expect(list).toHaveLength(2)
    expect(list.map((e) => e.url)).toEqual(['https://a.com', 'https://b.com'])
  })

  it('未知 action 抛错', async () => {
    await expect(plugin.execute('bogusAction', {})).rejects.toThrow('Unknown action: bogusAction')
  })
})

describe('WebhookPlugin 事件分发（trigger）', () => {
  let plugin: WebhookPlugin

  beforeEach(() => {
    plugin = new WebhookPlugin()
  })

  async function makeEndpoint(events: string[], url = 'https://a.com') {
    return plugin.execute<CreateEndpointInput, WebhookEndpoint>('createEndpoint', { url, events })
  }

  it('匹配事件的端点产生 pending 投递', async () => {
    const ep = await makeEndpoint(['order.created'])
    const res = (await plugin.execute('trigger', {
      event: 'order.created',
      payload: { id: 1 },
    })) as { deliveries: string[] }
    expect(res.deliveries).toHaveLength(1)
    const delivery = (await plugin.execute('getDelivery', {
      id: res.deliveries[0],
    })) as { status: string; endpointId: string; event: string; attempts: number; payload: unknown }
    expect(delivery.status).toBe('pending')
    expect(delivery.endpointId).toBe(ep.id)
    expect(delivery.event).toBe('order.created')
    expect(delivery.attempts).toBe(0)
    expect(delivery.payload).toEqual({ id: 1 })
  })

  it('不匹配事件不产生投递', async () => {
    await makeEndpoint(['order.created'])
    const res = (await plugin.execute('trigger', { event: 'user.deleted', payload: {} })) as {
      deliveries: string[]
    }
    expect(res.deliveries).toEqual([])
  })

  it('通配 * 端点匹配任意事件', async () => {
    await makeEndpoint(['*'])
    const res = (await plugin.execute('trigger', { event: 'anything', payload: null })) as {
      deliveries: string[]
    }
    expect(res.deliveries).toHaveLength(1)
  })

  it('禁用端点被跳过', async () => {
    const ep = await makeEndpoint(['order.created'])
    await plugin.execute('updateEndpoint', { id: ep.id, enabled: false })
    const res = (await plugin.execute('trigger', { event: 'order.created', payload: {} })) as {
      deliveries: string[]
    }
    expect(res.deliveries).toEqual([])
  })

  it('多端点同事件各产生一条投递', async () => {
    await makeEndpoint(['e'], 'https://a.com')
    await makeEndpoint(['e'], 'https://b.com')
    const res = (await plugin.execute('trigger', { event: 'e', payload: 1 })) as {
      deliveries: string[]
    }
    expect(res.deliveries).toHaveLength(2)
    expect(new Set(res.deliveries).size).toBe(2)
  })

  it('getDelivery 未知 id 返回 undefined', async () => {
    expect(await plugin.execute('getDelivery', { id: 'nope' })).toBeUndefined()
  })

  it('listDeliveries 按 endpointId / status 过滤且支持 limit', async () => {
    const ep = await makeEndpoint(['e'])
    await makeEndpoint(['other'], 'https://b.com')
    await plugin.execute('trigger', { event: 'e', payload: 1 })
    await plugin.execute('trigger', { event: 'e', payload: 2 })
    await plugin.execute('trigger', { event: 'other', payload: 3 })

    const byEndpoint = (await plugin.execute('listDeliveries', { endpointId: ep.id })) as unknown[]
    expect(byEndpoint).toHaveLength(2)
    const byStatus = (await plugin.execute('listDeliveries', { status: 'pending' })) as unknown[]
    expect(byStatus).toHaveLength(3)
    const limited = (await plugin.execute('listDeliveries', { limit: 2 })) as unknown[]
    expect(limited).toHaveLength(2)
  })
})

describe('WebhookPlugin 投递与签名', () => {
  let plugin: WebhookPlugin

  beforeEach(() => {
    vi.useFakeTimers()
    plugin = new WebhookPlugin()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function setup(opts?: { secretKey?: string; enableSignature?: boolean }) {
    ;(plugin.config as unknown as { config: Record<string, unknown> }).config = {
      maxRetries: 3,
      retryDelay: 100,
      timeout: 30000,
      maxConcurrent: 10,
      enableSignature: opts?.enableSignature ?? true,
      ...(opts?.secretKey ? { secretKey: opts.secretKey } : {}),
    }
    const ep = await plugin.execute<CreateEndpointInput, WebhookEndpoint>('createEndpoint', {
      url: 'https://example.com/hook',
      events: ['order.created'],
      headers: { 'X-Custom': 'yes' },
    })
    return ep
  }

  async function driveQueue(times = 1) {
    const internals = plugin as unknown as PluginInternals
    for (let i = 0; i < times; i++) {
      await internals.processQueue()
    }
  }

  it('投递成功：POST + 事件头 + 自定义头，响应被记录', async () => {
    await setup()
    const fetchMock = vi.fn().mockResolvedValue(okResponse('done'))
    vi.stubGlobal('fetch', fetchMock)
    const res = (await plugin.execute('trigger', {
      event: 'order.created',
      payload: { id: 7 },
    })) as { deliveries: string[] }
    await driveQueue()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://example.com/hook')
    expect(init.method).toBe('POST')
    const headers = init.headers as Record<string, string>
    expect(headers['Content-Type']).toBe('application/json')
    expect(headers['X-Webhook-Event']).toBe('order.created')
    expect(headers['X-Webhook-ID']).toBe(res.deliveries[0])
    expect(headers['X-Custom']).toBe('yes')
    expect(JSON.parse(init.body as string)).toEqual({ id: 7 })

    const delivery = (await plugin.execute('getDelivery', { id: res.deliveries[0] })) as {
      status: string
      attempts: number
      response: { status: number; body: unknown }
    }
    expect(delivery.status).toBe('success')
    expect(delivery.attempts).toBe(1)
    expect(delivery.response).toEqual({ status: 200, body: 'done' })
    const stats = (await plugin.execute('stats')) as { sent: number }
    expect(stats.sent).toBe(1)
  })

  it('启用签名且有密钥时写入正确的 HMAC-SHA256 hex 签名头', async () => {
    await setup({ secretKey: 's3cret' })
    const fetchMock = vi.fn().mockResolvedValue(okResponse())
    vi.stubGlobal('fetch', fetchMock)
    await plugin.execute('trigger', { event: 'order.created', payload: { a: 1 } })
    await driveQueue()

    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    const expected = createHmac('sha256', 's3cret').update(JSON.stringify({ a: 1 })).digest('hex')
    expect(headers['X-Webhook-Signature']).toBe(expected)
  })

  it('未配置密钥时不写签名头', async () => {
    await setup()
    const fetchMock = vi.fn().mockResolvedValue(okResponse())
    vi.stubGlobal('fetch', fetchMock)
    await plugin.execute('trigger', { event: 'order.created', payload: {} })
    await driveQueue()
    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    expect(headers['X-Webhook-Signature']).toBeUndefined()
  })

  it('HTTP 失败走重试：达到 maxRetries 后标记 failed', async () => {
    await setup()
    const fetchMock = vi.fn().mockResolvedValue(errResponse(500))
    vi.stubGlobal('fetch', fetchMock)
    const res = (await plugin.execute('trigger', {
      event: 'order.created',
      payload: {},
    })) as { deliveries: string[] }
    const id = res.deliveries[0]

    await driveQueue() // 第1次：retrying
    let delivery = (await plugin.execute('getDelivery', { id })) as {
      status: string
      attempts: number
      error: string
      nextRetry?: Date
    }
    expect(delivery.status).toBe('retrying')
    expect(delivery.attempts).toBe(1)
    expect(delivery.error).toContain('HTTP 500')
    expect(delivery.nextRetry).toBeInstanceOf(Date)

    await vi.advanceTimersByTimeAsync(100) // 重试延迟后回队列
    await driveQueue() // 第2次
    delivery = (await plugin.execute('getDelivery', { id })) as typeof delivery
    expect(delivery.status).toBe('retrying')
    expect(delivery.attempts).toBe(2)

    await vi.advanceTimersByTimeAsync(1000)
    await driveQueue() // 第3次（达上限）
    delivery = (await plugin.execute('getDelivery', { id })) as typeof delivery
    expect(delivery.status).toBe('failed')
    expect(delivery.attempts).toBe(3)

    const stats = (await plugin.execute('stats')) as { failed: number; retried: number }
    expect(stats.failed).toBe(1)
    expect(stats.retried).toBe(2)
  })

  it('网络抛错同样进入重试并记录 error', async () => {
    await setup()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('socket hang up')),
    )
    const res = (await plugin.execute('trigger', {
      event: 'order.created',
      payload: {},
    })) as { deliveries: string[] }
    await driveQueue()
    const delivery = (await plugin.execute('getDelivery', { id: res.deliveries[0] })) as {
      status: string
      error: string
    }
    expect(delivery.status).toBe('retrying')
    expect(delivery.error).toBe('socket hang up')
  })

  it('端点在投递前被删除 → 投递 failed 且 error 为 Endpoint not found', async () => {
    const ep = await setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse()))
    const res = (await plugin.execute('trigger', {
      event: 'order.created',
      payload: {},
    })) as { deliveries: string[] }
    await plugin.execute('deleteEndpoint', { id: ep.id })
    await driveQueue()
    const delivery = (await plugin.execute('getDelivery', { id: res.deliveries[0] })) as {
      status: string
      error: string
    }
    expect(delivery.status).toBe('failed')
    expect(delivery.error).toBe('Endpoint not found')
  })

  it('retryDelivery 把失败投递重新入队并再次发送', async () => {
    await setup()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errResponse(503))
      .mockResolvedValueOnce(errResponse(503))
      .mockResolvedValueOnce(errResponse(503))
      .mockResolvedValueOnce(okResponse('recovered'))
    vi.stubGlobal('fetch', fetchMock)
    const res = (await plugin.execute('trigger', {
      event: 'order.created',
      payload: {},
    })) as { deliveries: string[] }
    const id = res.deliveries[0]
    await driveQueue()
    await vi.advanceTimersByTimeAsync(100)
    await driveQueue()
    await vi.advanceTimersByTimeAsync(1000)
    await driveQueue()
    let delivery = (await plugin.execute('getDelivery', { id })) as { status: string }
    expect(delivery.status).toBe('failed')

    expect(await plugin.execute('retryDelivery', { id })).toEqual({ success: true })
    await driveQueue()
    delivery = (await plugin.execute('getDelivery', { id })) as { status: string }
    expect(delivery.status).toBe('success')
  })

  it('retryDelivery 未知 id 返回 success=false', async () => {
    expect(await plugin.execute('retryDelivery', { id: 'nope' })).toEqual({ success: false })
  })
})

describe('WebhookPlugin 健康/指标/钩子/生命周期', () => {
  let plugin: WebhookPlugin

  beforeEach(() => {
    vi.useFakeTimers()
    plugin = new WebhookPlugin()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('healthCheck 返回 healthy 且含队列/端点检查项', async () => {
    const health = await plugin.healthCheck()
    expect(health.status).toBe('healthy')
    const checks = health.checks!
    expect(checks.queue.status).toBe('healthy')
    expect(checks.queue.message).toContain('Queue size: 0')
    expect(checks.endpoints.message).toContain('Active endpoints: 0')
  })

  it('getMetrics 汇总 sent/failed 计数', async () => {
    ;(plugin.config as unknown as { config: Record<string, unknown> }).config = {
      maxRetries: 1,
      retryDelay: 100,
      timeout: 30000,
      maxConcurrent: 10,
      enableSignature: true,
    }
    await plugin.execute('createEndpoint', { url: 'https://a.com', events: ['e'] })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse()))
    await plugin.execute('trigger', { event: 'e', payload: {} })
    await (plugin as unknown as PluginInternals).processQueue()

    const metrics = await plugin.getMetrics()
    expect(metrics.executionCount).toBe(1)
    expect(metrics.successCount).toBe(1)
    expect(metrics.failureCount).toBe(0)
    expect((metrics.custom as { sent: number }).sent).toBe(1)
  })

  it('registerHooks 注册 onWebhookReceived 与 onEvent 且可分发触发', async () => {
    const registry = { register: vi.fn() }
    plugin.registerHooks(registry as never)
    const names = registry.register.mock.calls.map((c) => c[0])
    expect(names).toEqual(expect.arrayContaining(['onWebhookReceived', 'onEvent']))

    await plugin.execute('createEndpoint', { url: 'https://a.com', events: ['webhook.received', 'custom.event'] })
    const handlers = Object.fromEntries(
      registry.register.mock.calls.map((c) => [c[0] as string, c[1] as (ctx: unknown, input: unknown) => void]),
    )
    handlers.onWebhookReceived(null, { payload: { x: 1 } })
    handlers.onEvent(null, { event: 'custom.event', payload: { y: 2 } })
    handlers.onEvent(null, { payload: {} }) // 无 event：不触发

    const deliveries = (await plugin.execute('listDeliveries', {})) as { event: string }[]
    expect(deliveries.map((d) => d.event).sort()).toEqual(['custom.event', 'webhook.received'])
  })

  it('init 启动定时处理队列；destroy 清空全部状态', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
    await plugin.init({ logger } as never)
    expect(logger.info).toHaveBeenCalledWith('Webhook plugin initialized')

    await plugin.execute('createEndpoint', { url: 'https://a.com', events: ['e'] })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse()))
    await plugin.execute('trigger', { event: 'e', payload: {} })
    await vi.advanceTimersByTimeAsync(1000) // setInterval 周期处理

    const deliveries = (await plugin.execute('listDeliveries', { status: 'success' })) as unknown[]
    expect(deliveries).toHaveLength(1)

    await plugin.start()
    await plugin.destroy()
    expect(await plugin.execute('listEndpoints')).toEqual([])
    expect(await plugin.execute('listDeliveries', {})).toEqual([])
  })

  it('metadata 标识稳定', () => {
    expect(plugin.metadata.id).toBe('@openclaw/plugin-webhook')
    expect(plugin.metadata.category).toBe('webhook')
  })

  it('再导出单例 webhookManager 为 WebhookPlugin 实例', () => {
    expect(webhookManager).toBeInstanceOf(WebhookPlugin)
  })
})
