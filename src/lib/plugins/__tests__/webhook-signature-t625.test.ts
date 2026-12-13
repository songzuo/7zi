/**
 * T625 — WebhookPlugin 签名值正确性回归测试
 *
 * 现有 T558 测试只断言 `X-Webhook-Signature` 匹配 /^[0-9a-f]{64}$/（格式对）；
 * 若 signPayload 被误改成普通 sha256（不带 secret）、或对错的序列化
 * （如 payload 对象 toString）签名，格式测试仍会通过，但接收方验签全灭。
 * 本文件以独立重算 HMAC 期望值，锁定：sha256(secret, JSON.stringify(payload))。
 * 外部边界仅 stub 全局 fetch 与定时器（沿用 T558 模式），不改业务逻辑。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'crypto'
import { WebhookPlugin } from '../builtin/plugins/WebhookPlugin'

function makeContext() {
  const store = new Map<string, unknown>()
  const storage = {
    get: vi.fn(async (k: string) => store.get(k)),
    set: vi.fn(async (k: string, v: unknown) => { store.set(k, v) }),
    delete: vi.fn(async (k: string) => { store.delete(k) }),
    clear: vi.fn(async () => { store.clear() }),
    has: vi.fn(async (k: string) => store.has(k)),
    keys: vi.fn(async () => Array.from(store.keys())),
  }
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(), log: vi.fn() }
  return { ctx: { logger, storage } as any }
}

const expectedSig = (payload: unknown, secret: string) =>
  createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex')

describe('WebhookPlugin signature (T625)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  async function deliverAndCapture(opts: { secret?: string; enableSignature?: boolean; payload: unknown }) {
    const { ctx } = makeContext()
    const p = new WebhookPlugin()
    await p.init(ctx)
    const cfg = (p.config as any).config
    if (opts.secret !== undefined) cfg.secretKey = opts.secret
    if (opts.enableSignature !== undefined) cfg.enableSignature = opts.enableSignature
    // 声明真实 fetch 签名：零参实现会让 mock 元组被推断为 []，
    // 访问 mock.calls[0][1] 报 TS2493。
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      ({ ok: true, status: 200, text: async () => 'ok' } as any)
    )
    ;(globalThis as any).fetch = fetchMock
    await p.execute('createEndpoint', { url: 'https://example.com/hook', events: ['evt'] })
    await p.execute('trigger', { event: 'evt', payload: opts.payload })
    await vi.advanceTimersByTimeAsync(1100)
    await p.stop()
    return fetchMock
  }

  it('签名值 = HMAC-SHA256(secret, JSON.stringify(payload))（值正确，非仅格式）', async () => {
    const payload = { order: 42, items: ['a', 'b'] }
    const fetchMock = await deliverAndCapture({ secret: 'test-secret', payload })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const headers = (fetchMock.mock.calls[0][1] as any).headers
    expect(headers['X-Webhook-Signature']).toBe(expectedSig(payload, 'test-secret'))
    // 接收方按原文 body 验签也应成立
    const body = (fetchMock.mock.calls[0][1] as any).body
    expect(headers['X-Webhook-Signature']).toBe(
      createHmac('sha256', 'test-secret').update(body).digest('hex'))
  })

  it('换 secret 签名随之改变；无 secret 时不带签名头（不误签空密钥）', async () => {
    const payload = { n: 1 }
    const a = await deliverAndCapture({ secret: 's1', payload })
    const b = await deliverAndCapture({ secret: 's2', payload })
    const ha = (a.mock.calls[0][1] as any).headers['X-Webhook-Signature']
    const hb = (b.mock.calls[0][1] as any).headers['X-Webhook-Signature']
    expect(ha).toBe(expectedSig(payload, 's1'))
    expect(hb).toBe(expectedSig(payload, 's2'))
    expect(ha).not.toBe(hb)

    const c = await deliverAndCapture({ payload })
    const hc = (c.mock.calls[0][1] as any).headers
    expect(hc['X-Webhook-Signature']).toBeUndefined()
  })

  it('enableSignature=false 时即使配了 secret 也不带签名头', async () => {
    const fetchMock = await deliverAndCapture({ secret: 'test-secret', enableSignature: false, payload: { x: 1 } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0][1] as any).headers['X-Webhook-Signature']).toBeUndefined()
  })

  it('非对象 payload（数值/字符串/null）同样按 JSON.stringify 签名', async () => {
    for (const payload of [1, 'hello', null, true] as unknown[]) {
      const fetchMock = await deliverAndCapture({ secret: 'k', payload })
      const headers = (fetchMock.mock.calls[0][1] as any).headers
      expect(headers['X-Webhook-Signature']).toBe(expectedSig(payload, 'k'))
    }
  })
})
