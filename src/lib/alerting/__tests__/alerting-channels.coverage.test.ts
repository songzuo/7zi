/**
 * T678 coverage: Email/Slack channel edge paths + index integration helpers.
 * Mocks only external boundaries: nodemailer transport, global fetch, SMTP config env.
 * Real service logic and template rendering are exercised.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { mockSendMail, mockVerify, mockClose, mockCreateTransport } = vi.hoisted(() => {
  const sendMail = vi.fn()
  const verify = vi.fn()
  const close = vi.fn()
  const createTransport = vi.fn(() => ({ sendMail, verify, close }))
  return { mockSendMail: sendMail, mockVerify: verify, mockClose: close, mockCreateTransport: createTransport }
})

vi.mock('nodemailer', () => ({ createTransport: mockCreateTransport }))

import { EmailAlertService } from '../EmailAlertService'
import { SlackAlertService } from '../SlackAlertService'
import {
  setupEmailAlerting,
  setupSlackAlerting,
  setupEmailAlertingFromEnv,
  setupSlackAlertingFromEnv,
} from '../index'
import { performanceAlerter } from '@/lib/performance/alerting/alerter'
import type { PerformanceAlert } from '@/lib/performance/alerting/alerter'
import type { EmailAlertConfig } from '@/config/email'

const emailConfig: EmailAlertConfig = {
  smtp: { host: 'smtp.example.com', port: 587, auth: { user: 'u@example.com', pass: 'secret' }, tls: { secure: false, rejectUnauthorized: true } },
  sender: { name: '7zi System', email: 'noreply@7zi.com' },
  recipients: [{ email: 'admin@7zi.com', name: 'Admin' }],
  subjectPrefix: '[7zi]',
  enabled: true,
  retry: { maxAttempts: 2, delayMs: 5, backoffMultiplier: 2 },
}

const base: PerformanceAlert = {
  id: 'a-edge-1', title: 'Edge Alert', message: 'edge msg', level: 'error', category: 'performance',
  status: 'active', source: 'edge-src', metric: 'm', currentValue: 1, threshold: 2,
  createdAt: 1765200000000, updatedAt: 1765200000000, occurrenceCount: 1, tags: ['x'],
}

const hook = 'https://hooks.slack.com/services/T000/B000/TOKENLONGVALUE1234'
const okFetch = () => ({ ok: true, status: 200, text: async () => 'ok' })

beforeEach(() => {
  vi.clearAllMocks()
  mockVerify.mockResolvedValue(true)
  mockSendMail.mockResolvedValue({ messageId: 'm1' })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); for (const c of performanceAlerter.getChannels().map((c: any) => c.name)) performanceAlerter.unregisterChannel(c) })

describe('Email edge paths', () => {
  it('connect failure surfaces in sendAlertEmail as Failed to connect with attempts 0', async () => {
    mockVerify.mockRejectedValue(new Error('ECONNREFUSED'))
    const svc = new EmailAlertService(emailConfig)
    const r = await svc.sendAlertEmail(base)
    expect(r.success).toBe(false)
    expect(r.error).toContain('Failed to connect')
    expect(r.attempts).toBe(0)
    expect(svc.getStatus().connected).toBe(false)
    expect(svc.getStatus().lastError).toContain('ECONNREFUSED')
  })

  it('createTransport secure defaults: port 465 -> secure true, rejectUnauthorized default true', async () => {
    mockCreateTransport.mockClear()
    const svc = new EmailAlertService({ ...emailConfig, smtp: { host: 'h', port: 465, auth: { user: 'u', pass: 'p' } } as any })
    await svc.connect()
    const arg = (mockCreateTransport.mock.calls.at(-1) as any)[0]
    expect(arg.secure).toBe(true)
    expect(arg.tls.rejectUnauthorized).toBe(true)
    expect(arg.pool).toBe(true)
  })

  it('createTransport secure false for port 587 when tls absent', async () => {
    mockCreateTransport.mockClear()
    const svc = new EmailAlertService({ ...emailConfig, smtp: { host: 'h', port: 587, auth: { user: 'u', pass: 'p' } } as any })
    await svc.connect()
    const arg = (mockCreateTransport.mock.calls.at(-1) as any)[0]
    expect(arg.secure).toBe(false)
  })

  it('disconnect without transporter is a no-op and status stays disconnected', async () => {
    const svc = new EmailAlertService(emailConfig)
    await svc.disconnect()
    expect(mockClose).not.toHaveBeenCalled()
    expect(svc.getStatus().connected).toBe(false)
  })

  it('test() connects lazily then verifies twice path returns true', async () => {
    const svc = new EmailAlertService(emailConfig)
    await expect(svc.test()).resolves.toBe(true)
    expect(svc.getStatus().connected).toBe(true)
  })

  it.each(['info', 'warning'] as const)('priority normal subject emoji for %s', async (level) => {
    const svc = new EmailAlertService(emailConfig)
    await svc.sendAlertEmail({ ...base, level })
    const opts = mockSendMail.mock.calls[0][0]
    expect(opts.priority).toBe('normal')
    expect(opts.subject).toContain(level.toUpperCase())
  })

  it('does not retry access-denied / invalid-user errors', async () => {
    mockSendMail.mockRejectedValue(new Error('Access denied for user'))
    const svc = new EmailAlertService(emailConfig)
    const r = await svc.sendAlertEmail(base)
    expect(r.success).toBe(false)
    expect(mockSendMail).toHaveBeenCalledTimes(1)
    expect(svc.getStatus().totalFailed).toBe(1)
  })

  it('retries generic non-Error rejection then succeeds', async () => {
    mockSendMail.mockRejectedValueOnce('boom-string').mockResolvedValueOnce({ messageId: 'ok2' })
    const svc = new EmailAlertService(emailConfig)
    const r = await svc.sendAlertEmail(base)
    expect(r.success).toBe(true)
    expect(r.attempts).toBe(2)
  })

  it('getStatus returns a copy (mutating it does not affect service)', () => {
    const svc = new EmailAlertService(emailConfig)
    const s = svc.getStatus(); s.totalSent = 999
    expect(svc.getStatus().totalSent).toBe(0)
  })

  it('updateConfig without smtp change does not reconnect but applies prefix to next subject', async () => {
    const svc = new EmailAlertService(emailConfig)
    await svc.connect(); mockVerify.mockClear(); mockClose.mockClear()
    await svc.updateConfig({ subjectPrefix: '[NEW]' })
    expect(mockClose).not.toHaveBeenCalled()
    await svc.sendAlertEmail(base)
    expect(mockSendMail.mock.calls.at(-1)![0].subject).toContain('[NEW]')
  })

  it('send() throws with fallback message when result error empty-ish (auth fail)', async () => {
    mockSendMail.mockRejectedValue(new Error('Authentication failed'))
    const svc = new EmailAlertService(emailConfig)
    await expect(svc.send(base)).rejects.toThrow('Authentication failed')
  })
})

describe('Slack edge paths', () => {
  beforeEach(() => { global.fetch = vi.fn(async () => okFetch()) as any })

  it('non-ok HTTP 500 body is retryable then succeeds on 2nd attempt', async () => {
    ;(global.fetch as any)
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'server boom' })
      .mockResolvedValueOnce(okFetch())
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, retry: { maxAttempts: 3, delayMs: 5, backoffMultiplier: 2 } })
    const r = await svc.sendAlert({ ...base, level: 'critical' })
    expect(r.success).toBe(true); expect(r.attempts).toBe(2)
  })

  it('HTTP 404 invalid_payload does NOT retry', async () => {
    ;(global.fetch as any).mockResolvedValue({ ok: false, status: 404, text: async () => 'not found' })
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'info', retry: { maxAttempts: 3, delayMs: 5, backoffMultiplier: 2 } })
    const r = await svc.sendAlert(base)
    expect(r.success).toBe(false); expect((global.fetch as any)).toHaveBeenCalledTimes(1)
    expect(r.error).toContain('404')
  })

  it('429 rate-limit is retryable', async () => {
    ;(global.fetch as any)
      .mockResolvedValueOnce({ ok: false, status: 429, text: async () => 'rate limited' })
      .mockResolvedValueOnce(okFetch())
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'info', retry: { maxAttempts: 3, delayMs: 5, backoffMultiplier: 2 } })
    const r = await svc.sendAlert(base)
    expect(r.success).toBe(true); expect(r.attempts).toBe(2)
  })

  it('minLevel=error blocks warning+info but allows error boundary', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'error' })
    await svc.send({ ...base, level: 'warning' }); await svc.send({ ...base, level: 'info' })
    expect(global.fetch).not.toHaveBeenCalled()
    await svc.send({ ...base, level: 'error' })
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('sendAlert bypasses minLevel check (direct API) while send() respects it', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'critical' })
    const r = await svc.sendAlert({ ...base, level: 'info' })
    expect(r.success).toBe(true)
  })

  it('payload fields: metric without threshold, no source/tags/metadata branches', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'info' })
    await svc.send({ ...base, level: 'info', source: '', tags: undefined, metadata: undefined, threshold: undefined })
    const payload = JSON.parse((global.fetch as any).mock.calls[0][1].body)
    const fields = payload.attachments[0].fields
    expect(fields.find((f: any) => f.title === 'Source')).toBeUndefined()
    expect(fields.find((f: any) => f.title === 'Tags')).toBeUndefined()
    expect(fields.find((f: any) => f.title === 'Details')).toBeUndefined()
    expect(fields.find((f: any) => f.title === 'Occurrences')).toBeUndefined()
    expect(fields.find((f: any) => f.title === 'Metric').value).toBe('m = 1')
    expect(payload.attachments[0].ts).toBe(Math.floor(base.createdAt / 1000))
    expect(payload.attachments[0].mrkdwn_in).toEqual(['text'])
  })

  it('updateConfig disabling via enabled=false stops send()', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true })
    await svc.updateConfig({ enabled: false })
    expect(svc.isEnabled()).toBe(false)
    await svc.send(base); expect(global.fetch).not.toHaveBeenCalled()
  })

  it('getConfig masks only long token; short token left as-is', () => {
    const long = new SlackAlertService({ webhookUrl: hook, enabled: true })
    expect(long.getConfig().webhookUrl).toContain('/TOKE...')
    expect(long.getConfig().webhookUrl.endsWith('1234')).toBe(true)
    const short = new SlackAlertService({ webhookUrl: 'https://hooks.slack.com/abc', enabled: true })
    expect(short.getConfig().webhookUrl).toBe('https://hooks.slack.com/abc')
  })

  it('test() applies channel/username/icon overrides to payload', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, channel: '#ops', username: 'Bot', iconEmoji: ':bell:' })
    await expect(svc.test()).resolves.toBe(true)
    const payload = JSON.parse((global.fetch as any).mock.calls[0][1].body)
    expect(payload.channel).toBe('#ops'); expect(payload.username).toBe('Bot'); expect(payload.icon_emoji).toBe(':bell:')
    expect(payload.attachments[0].title).toBe('Test Alert')
  })
})

describe('index integration helpers', () => {
  it('setupEmailAlerting registers email channel on performanceAlerter (dedup by name)', () => {
    const svc = setupEmailAlerting(emailConfig)
    expect(svc).toBeInstanceOf(EmailAlertService)
    const again = setupEmailAlerting(emailConfig)
    expect(again).toBeInstanceOf(EmailAlertService)
    expect(performanceAlerter.getChannels().filter((c: any) => c.name === 'email')).toHaveLength(1)
  })

  it('setupSlackAlerting returns service and registers slack channel once', () => {
    const svc = setupSlackAlerting({ webhookUrl: hook, enabled: true })
    expect(svc).toBeInstanceOf(SlackAlertService)
    setupSlackAlerting({ webhookUrl: hook, enabled: true })
    expect(performanceAlerter.getChannels().filter((c: any) => c.name === 'slack')).toHaveLength(1)
  })

  it('setupSlackAlerting returns null when disabled or empty webhook', () => {
    expect(setupSlackAlerting({ webhookUrl: hook, enabled: false })).toBeNull()
    expect(setupSlackAlerting({ webhookUrl: '', enabled: true })).toBeNull()
    expect(performanceAlerter.getChannels().filter((c: any) => c.name === 'slack')).toHaveLength(0)
  })

  it('setupSlackAlertingFromEnv returns null without env, service with env', () => {
    delete process.env.SLACK_WEBHOOK_URL
    expect(setupSlackAlertingFromEnv()).toBeNull()
    process.env.SLACK_WEBHOOK_URL = hook
    try { expect(setupSlackAlertingFromEnv()).toBeInstanceOf(SlackAlertService) } finally { delete process.env.SLACK_WEBHOOK_URL }
  })

  it('setupEmailAlertingFromEnv returns null when EMAIL_ALERTING_ENABLED=false', () => {
    const prev = process.env.EMAIL_ALERTING_ENABLED
    process.env.EMAIL_ALERTING_ENABLED = 'false'
    try { expect(setupEmailAlertingFromEnv()).toBeNull() } finally {
      if (prev === undefined) delete process.env.EMAIL_ALERTING_ENABLED; else process.env.EMAIL_ALERTING_ENABLED = prev
    }
  })
})
