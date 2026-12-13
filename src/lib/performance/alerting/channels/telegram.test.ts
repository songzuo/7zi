/**
 * Telegram Channel Tests
 * @vitest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { TelegramChannel } from './telegram'
import type { PerformanceAlert } from '../alerter'

type FetchCall = { url: string; init: RequestInit }

const fetchMock = vi.fn()
const okResponse = (over: Partial<Response> = {}): Response =>
  ({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ ok: true, result: {} }),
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
    tags: ['perf', 'prod'],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    occurrenceCount: 2,
    ...over,
  }
}

describe('TelegramChannel', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(okResponse())
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function calls(): FetchCall[] {
    return fetchMock.mock.calls.map(([url, init]) => ({
      url: String(url),
      init: (init ?? {}) as RequestInit,
    }))
  }

  function channel(over = {}) {
    return new TelegramChannel({ botToken: 'TOKEN123', chatId: '-100123', retryDelayMs: 1, ...over })
  }

  it('posts to the Telegram Bot API sendMessage endpoint for the configured token', async () => {
    const ch = channel()
    await ch.send(makeAlert())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(calls()[0].url).toBe('https://api.telegram.org/botTOKEN123/sendMessage')
    expect(calls()[0].init.method).toBe('POST')
  })

  it('sends chat_id, parse_mode and disable_notification in the payload', async () => {
    const ch = channel({ disableNotification: true, parseMode: 'HTML' as const })
    await ch.send(makeAlert())
    const payload = bodyOf(calls()[0])
    expect(payload.chat_id).toBe('-100123')
    expect(payload.parse_mode).toBe('HTML')
    expect(payload.disable_notification).toBe(true)
  })

  it('renders title, level emoji, message and source into the message text', async () => {
    const ch = channel()
    await ch.send(makeAlert())
    const text = String(bodyOf(calls()[0]).text)
    expect(text).toContain('*High CPU*')
    expect(text).toContain('⚠️')
    expect(text).toContain('CPU above threshold')
    expect(text).toContain('test-source')
  })

  it('includes metric, current value, threshold and occurrence count sections', async () => {
    const ch = channel()
    await ch.send(makeAlert())
    const text = String(bodyOf(calls()[0]).text)
    expect(text).toContain('cpu')
    expect(text).toContain('91')
    expect(text).toContain('80')
    expect(text).toContain('2')
  })

  it('renders level-specific emoji for every severity', async () => {
    const ch = channel()
    const cases: Array<[PerformanceAlert['level'], string]> = [
      ['info', 'ℹ️'],
      ['warning', '⚠️'],
      ['error', '❌'],
      ['critical', '🚨'],
    ]
    for (const [level, emoji] of cases) {
      fetchMock.mockClear()
      await ch.send(makeAlert({ level }))
      expect(String(bodyOf(calls()[0]).text)).toContain(emoji)
    }
  })

  it('includes metadata JSON and joined tags when present', async () => {
    const ch = channel()
    await ch.send(makeAlert())
    const text = String(bodyOf(calls()[0]).text)
    expect(text).toContain('us-east')
    expect(text).toContain('perf, prod')
  })

  it('falls back to defaults for missing title/message/source', async () => {
    const ch = channel()
    await ch.send(
      makeAlert({ title: '', message: '', source: '', metric: undefined, currentValue: undefined, threshold: undefined })
    )
    const text = String(bodyOf(calls()[0]).text)
    expect(text).toContain('Performance Alert')
    expect(text).toContain('No message')
    expect(text).toContain('system')
    expect(text).not.toContain('_Metric_')
  })

  it('retries on non-2xx and eventually succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(okResponse({ ok: false, status: 502, json: () => Promise.resolve({ description: 'bad gateway' }) }))
      .mockResolvedValueOnce(okResponse())
    const ch = channel()
    await expect(ch.send(makeAlert())).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('throws after exhausting retries on persistent non-2xx', async () => {
    fetchMock.mockResolvedValue(
      okResponse({ ok: false, status: 400, json: () => Promise.resolve({ description: 'chat not found' }) })
    )
    const ch = channel({ maxRetries: 1 })
    await expect(ch.send(makeAlert())).rejects.toThrow('Telegram API error: 400')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries on network errors and throws the last error after exhausting attempts', async () => {
    vi.useFakeTimers()
    fetchMock.mockRejectedValue(new Error('socket hang up'))
    const ch = channel({ maxRetries: 2, retryDelayMs: 100 })
    const promise = ch.send(makeAlert())
    const assertion = expect(promise).rejects.toThrow('socket hang up')
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not retry when maxRetries is zero (single attempt)', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const ch = channel({ maxRetries: 0 })
    await expect(ch.send(makeAlert())).rejects.toThrow('offline')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('backoff waits scale with the attempt number (fake timers)', async () => {
    vi.useFakeTimers()
    fetchMock.mockRejectedValue(new Error('down'))
    const ch = channel({ maxRetries: 2, retryDelayMs: 100 })
    const promise = ch.send(makeAlert())
    const assertion = expect(promise).rejects.toThrow('down')
    // attempt 0 fails -> wait 100ms; attempt 1 fails -> wait 200ms; attempt 2 fails -> throw
    await vi.advanceTimersByTimeAsync(99)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(200)
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('test() returns true when the API reports ok:true', async () => {
    const ch = channel()
    await expect(ch.test()).resolves.toBe(true)
    expect(calls()[0].url).toContain('sendMessage')
  })

  it('test() returns false when the API reports ok:false', async () => {
    fetchMock.mockResolvedValue(okResponse({ json: () => Promise.resolve({ ok: false }) }))
    const ch = channel()
    await expect(ch.test()).resolves.toBe(false)
  })

  it('test() returns false on HTTP failure without throwing', async () => {
    fetchMock.mockResolvedValue(okResponse({ ok: false, status: 401 }))
    const ch = channel()
    await expect(ch.test()).resolves.toBe(false)
  })

  it('test() returns false on network failure without throwing', async () => {
    fetchMock.mockRejectedValue(new Error('DNS'))
    const ch = channel()
    await expect(ch.test()).resolves.toBe(false)
  })

  it('has no disable flag: send always attempts the API (documented behaviour)', async () => {
    const ch = channel()
    expect(ch.name).toBe('telegram')
    await ch.send(makeAlert())
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('updateOptions changes chat, parse mode, notification flag and retries', async () => {
    const ch = channel()
    ch.updateOptions({ chatId: '-999', parseMode: 'Markdown', disableNotification: true, maxRetries: 0 })
    const options = ch.getOptions()
    expect(options.chatId).toBe('-999')
    expect(options.parseMode).toBe('Markdown')
    expect(options.disableNotification).toBe(true)
    expect(options.maxRetries).toBe(0)
    await ch.send(makeAlert())
    const payload = bodyOf(calls()[0])
    expect(payload.chat_id).toBe('-999')
    expect(payload.parse_mode).toBe('Markdown')
  })

  it('getOptions exposes the bot token and chat id without leaking them mutably', () => {
    const ch = channel()
    const options = ch.getOptions()
    expect(options.botToken).toBe('TOKEN123')
    expect(options.chatId).toBe('-100123')
    options.chatId = 'mutated'
    expect(ch.getOptions().chatId).toBe('-100123')
  })
})
