/**
 * Webhook Channel Tests
 * @vitest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { WebhookChannel } from './webhook'
import type { PerformanceAlert } from '../alerter'

type FetchCall = { url: string; init: RequestInit }

const fetchMock = vi.fn()
const okResponse = (over: Partial<Response> = {}): Response =>
  ({
    ok: true,
    status: 200,
    text: () => Promise.resolve('ok'),
    ...over,
  }) as Response

vi.stubGlobal('fetch', fetchMock)

function bodyOf(call: FetchCall): Record<string, unknown> {
  return JSON.parse(String(call.init.body)) as Record<string, unknown>
}

function makeAlert(over: Partial<PerformanceAlert> = {}): PerformanceAlert {
  return {
    id: 'alert-1',
    title: 'High CPU',
    message: 'CPU above threshold',
    level: 'warning',
    category: 'performance',
    status: 'active',
    source: 'test-source',
    metric: 'cpu',
    currentValue: 91,
    threshold: 80,
    metadata: { region: 'us-east' },
    context: { host: 'web-1' },
    tags: ['perf'],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    occurrenceCount: 2,
    ...over,
  }
}

describe('WebhookChannel', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(okResponse())
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function calls(): FetchCall[] {
    return fetchMock.mock.calls.map(([url, init]) => ({
      url: String(url),
      init: (init ?? {}) as RequestInit,
    }))
  }

  it('uses configured URL and POST by default', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/alert' })
    await channel.send(makeAlert())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(calls()[0].url).toBe('https://hooks.example.com/alert')
    expect(calls()[0].init.method).toBe('POST')
  })

  it('honours a custom HTTP method', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a', method: 'PUT' })
    await channel.send(makeAlert())
    expect(calls()[0].init.method).toBe('PUT')
  })

  it('sends the default payload structure with alert fields', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await channel.send(makeAlert())
    const payload = bodyOf(calls()[0])
    expect(payload.event).toBe('performance.alert')
    const alert = payload.alert as Record<string, unknown>
    expect(alert.id).toBe('alert-1')
    expect(alert.title).toBe('High CPU')
    expect(alert.level).toBe('warning')
    expect(alert.metric).toBe('cpu')
    expect(alert.currentValue).toBe(91)
    expect(alert.threshold).toBe(80)
    expect(alert.occurrenceCount).toBe(2)
    expect(typeof payload.timestamp).toBe('number')
  })

  it('merges custom headers and keeps JSON content type', async () => {
    const channel = new WebhookChannel({
      url: 'https://hooks.example.com/a',
      headers: { Authorization: 'Bearer secret', 'X-Trace': 't-1' },
    })
    await channel.send(makeAlert())
    const headers = calls()[0].init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer secret')
    expect(headers['X-Trace']).toBe('t-1')
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('uses the custom template when provided', async () => {
    const channel = new WebhookChannel({
      url: 'https://hooks.example.com/a',
      template: alert => ({ custom: alert.id, sev: alert.level }),
    })
    await channel.send(makeAlert())
    expect(bodyOf(calls()[0])).toEqual({ custom: 'alert-1', sev: 'warning' })
  })

  it('supports URL override through updateOptions', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/old' })
    channel.updateOptions({ url: 'https://hooks.example.com/new' })
    await channel.send(makeAlert())
    expect(calls()[0].url).toBe('https://hooks.example.com/new')
  })

  it('passes a timeout AbortSignal to fetch', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a', timeoutMs: 5000 })
    await channel.send(makeAlert())
    expect(calls()[0].init.signal).toBeInstanceOf(AbortSignal)
  })

  it('throws a descriptive error on non-2xx response including status and body', async () => {
    fetchMock.mockResolvedValue(
      okResponse({ ok: false, status: 503, text: () => Promise.resolve('down') })
    )
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await expect(channel.send(makeAlert())).rejects.toThrow('Webhook failed: 503 down')
  })

  it('tolerates unreadable error body on non-2xx', async () => {
    fetchMock.mockResolvedValue(
      okResponse({
        ok: false,
        status: 500,
        text: () => Promise.reject(new Error('stream broken')),
      })
    )
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await expect(channel.send(makeAlert())).rejects.toThrow('Webhook failed: 500')
  })

  it('propagates network errors thrown by fetch', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'))
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await expect(channel.send(makeAlert())).rejects.toThrow('ECONNREFUSED')
  })

  it('propagates timeout aborts as send failures', async () => {
    fetchMock.mockImplementation((_url: unknown, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal | undefined
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          const err = new Error('The operation timed out')
          err.name = 'TimeoutError'
          reject(err)
        })
        // Simulate the deadline expiring inside fetch.
        queueMicrotask(() => {
          const err = new Error('The operation timed out')
          err.name = 'TimeoutError'
          reject(err)
        })
      })
    })
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a', timeoutMs: 1 })
    await expect(channel.send(makeAlert())).rejects.toThrow('timed out')
  })

  it('test() returns true when endpoint responds OK', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await expect(channel.test()).resolves.toBe(true)
    const payload = bodyOf(calls()[0])
    expect(payload.event).toBe('webhook.test')
  })

  it('test() returns false on non-2xx without throwing', async () => {
    fetchMock.mockResolvedValue(okResponse({ ok: false, status: 404 }))
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await expect(channel.test()).resolves.toBe(false)
  })

  it('test() returns false on network failure without throwing', async () => {
    fetchMock.mockRejectedValue(new Error('DNS failure'))
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await expect(channel.test()).resolves.toBe(false)
  })

  it('has no disable flag: send always attempts HTTP (documented behaviour)', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    expect(channel.name).toBe('webhook')
    await channel.send(makeAlert())
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('merges updated headers without dropping defaults', async () => {
    const channel = new WebhookChannel({
      url: 'https://hooks.example.com/a',
      headers: { 'X-Keep': '1' },
    })
    channel.updateOptions({ headers: { 'X-Extra': '2' } })
    await channel.send(makeAlert())
    const headers = calls()[0].init.headers as Record<string, string>
    expect(headers['X-Keep']).toBe('1')
    expect(headers['X-Extra']).toBe('2')
  })

  it('exposes url and merged headers through getOptions', () => {
    const channel = new WebhookChannel({
      url: 'https://hooks.example.com/a',
      headers: { Authorization: 'Bearer x' },
    })
    const options = channel.getOptions()
    expect(options.url).toBe('https://hooks.example.com/a')
    expect(options.headers?.Authorization).toBe('Bearer x')
    expect(options.headers?.['Content-Type']).toBe('application/json')
  })

  it('keeps constructor options inert; overrides apply through updateOptions', async () => {
    const channel = new WebhookChannel(
      { url: 'https://hooks.example.com/configured' },
      { url: 'https://hooks.example.com/ignored', headers: { 'X-Ignored': 'yes' } }
    )
    await channel.send(makeAlert())
    expect(calls()[0].url).toBe('https://hooks.example.com/configured')
    expect(calls()[0].init.headers).not.toMatchObject({ 'X-Ignored': 'yes' })
  })

  it('serializes alerts with missing optional fields as undefined keys', async () => {
    const channel = new WebhookChannel({ url: 'https://hooks.example.com/a' })
    await channel.send(
      makeAlert({ metric: undefined, currentValue: undefined, threshold: undefined, metadata: undefined })
    )
    const alert = bodyOf(calls()[0]).alert as Record<string, unknown>
    expect(alert.metric).toBeUndefined()
    expect(alert.title).toBe('High CPU')
  })
})
