/**
 * T703 coverage: uncovered routing / retry-classification / config / template branches.
 * Real production logic exercised; only external boundaries mocked (nodemailer, fetch, env, timers via tiny delays).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const H = vi.hoisted(() => {
  const sendMail = vi.fn()
  const verify = vi.fn()
  const close = vi.fn()
  const createTransport = vi.fn(() => ({ sendMail, verify, close }))
  return { sendMail, verify, close, createTransport }
})
vi.mock('nodemailer', () => ({ createTransport: H.createTransport }))

import { EmailAlertService } from '../EmailAlertService'
import { SlackAlertService, parseSlackConfig } from '../SlackAlertService'
import { renderAlertEmail } from '../templates/alert-template'
import { setupEmailAlertingFromEnv, setupSlackAlertingFromEnv, setupAllAlertingFromEnv } from '../index'
import { performanceAlerter } from '@/lib/performance/alerting/alerter'
import type { PerformanceAlert } from '@/lib/performance/alerting/alerter'
import type { EmailAlertConfig } from '@/config/email'

const emailConfig: EmailAlertConfig = {
  smtp: { host: 'smtp.example.com', port: 587, auth: { user: 'u@example.com', pass: 'secret' }, tls: { secure: false, rejectUnauthorized: true } },
  sender: { name: '7zi System', email: 'noreply@7zi.com' },
  recipients: [{ email: 'admin@7zi.com', name: 'Admin' }, { email: 'plain@7zi.com' }],
  subjectPrefix: '[7zi]',
  enabled: true,
  retry: { maxAttempts: 3, delayMs: 1, backoffMultiplier: 2 },
}
const hook = 'https://hooks.slack.com/services/T000/B000/TOKENLONGVALUE1234'
const okFetch = () => ({ ok: true, status: 200, text: async () => 'ok' })
const base: PerformanceAlert = {
  id: 't703-1', title: 'T', message: 'M', level: 'error', category: 'perf',
  status: 'acknowledged', source: 'src', metric: 'cpu', currentValue: 99, threshold: 80,
  createdAt: 1765200000000, updatedAt: 1765200000000, occurrenceCount: 5, tags: ['a', 'b'],
  metadata: { region: 'ap', nested: { x: 1 }, nil: null },
}
const savedEnv = { ...process.env }
const clearAlertEnv = () => {
  for (const k of Object.keys(process.env)) if (/^(SMTP_|EMAIL_|SLACK_)/.test(k)) delete process.env[k]
}
beforeEach(() => {
  vi.clearAllMocks()
  H.verify.mockResolvedValue(true)
  H.sendMail.mockResolvedValue({ messageId: 'm1' })
  global.fetch = vi.fn(async () => okFetch()) as any
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  clearAlertEnv(); Object.assign(process.env, savedEnv)
  for (const c of performanceAlerter.getChannels().map((c: any) => c.name)) performanceAlerter.unregisterChannel(c)
})

describe('T703 Email routing / options / config branches', () => {
  it('joins named+unnamed recipients, custom replyTo/headers/priority override level priority', async () => {
    const svc = new EmailAlertService(emailConfig)
    await svc.sendAlertEmail(base, { replyTo: 'r@7zi.com', headers: { 'X-A': '1' }, priority: 'low' })
    const o = H.sendMail.mock.calls[0][0]
    expect(o.to).toBe('Admin <admin@7zi.com>, plain@7zi.com')
    expect(o.replyTo).toBe('r@7zi.com'); expect(o.headers).toEqual({ 'X-A': '1' }); expect(o.priority).toBe('low')
    expect(o.from).toBe('7zi System <noreply@7zi.com>')
  })

  it('override recipients empty array yields No recipients, attempts 0, no sendMail', async () => {
    const svc = new EmailAlertService(emailConfig)
    const r = await svc.sendAlertEmail(base, { recipients: [] })
    expect(r).toMatchObject({ success: false, error: 'No recipients specified', attempts: 0 })
    expect(H.sendMail).not.toHaveBeenCalled()
  })

  it('connect rejection with non-Error becomes Unknown error in sendAlertEmail', async () => {
    H.verify.mockRejectedValueOnce('plain-string-failure')
    const svc = new EmailAlertService(emailConfig)
    const r = await svc.sendAlertEmail(base)
    expect(r.success).toBe(false); expect(r.error).toContain('Unknown error'); expect(r.attempts).toBe(0)
    // connect() pins 'Unknown connection error' while sendAlertEmail wrapper uses 'Unknown error'
    expect(svc.getStatus().lastError).toBe('Unknown connection error')
  })

  it.each([
    ['critical', 'high'], ['error', 'high'], ['warning', 'normal'], ['info', 'normal'],
  ] as const)('level %s maps to priority %s and emoji in subject', async (level, prio) => {
    const svc = new EmailAlertService(emailConfig)
    await svc.sendAlertEmail({ ...base, level })
    const o = H.sendMail.mock.calls[0][0]
    expect(o.priority).toBe(prio)
    expect(o.subject).toContain(level.toUpperCase())
    expect(o.subject).toContain('[7zi]')
  })

  it('retry exhausted: totalFailed increments once, lastSendFailure set, attempts=max', async () => {
    H.sendMail.mockRejectedValue(new Error('ECONNRESET socket'))
    const svc = new EmailAlertService({ ...emailConfig, retry: { maxAttempts: 2, delayMs: 1, backoffMultiplier: 2 } })
    const r = await svc.sendAlertEmail(base)
    expect(r).toMatchObject({ success: false, attempts: 2 })
    expect(r.error).toContain('ECONNRESET')
    const s = svc.getStatus()
    expect(s.totalFailed).toBe(1); expect(typeof s.lastSendFailure).toBe('number'); expect(s.lastError).toContain('ECONNRESET')
    expect(H.sendMail).toHaveBeenCalledTimes(2)
  })

  it.each(['ETIMEDOUT', 'timeout waiting', 'ENOTFOUND dns', 'throttled by server', 'rate exceeded'])(
    'retryable %s retried then succeeds', async (msg) => {
      H.sendMail.mockRejectedValueOnce(new Error(msg)).mockResolvedValueOnce({ messageId: 'ok' })
      const svc = new EmailAlertService(emailConfig)
      const r = await svc.sendAlertEmail(base)
      expect(r.success).toBe(true); expect(r.attempts).toBe(2)
    })

  it.each(['invalid user login', 'bad credential', 'Authentication failed'])(
    'non-retryable %s sent exactly once', async (msg) => {
      H.sendMail.mockRejectedValue(new Error(msg))
      const svc = new EmailAlertService(emailConfig)
      const r = await svc.sendAlertEmail(base)
      expect(r.success).toBe(false); expect(H.sendMail).toHaveBeenCalledTimes(1)
    })

  it('disabled send() is no-op; setEnabled(true) re-enables', async () => {
    const svc = new EmailAlertService({ ...emailConfig, enabled: false })
    await svc.send(base); expect(H.sendMail).not.toHaveBeenCalled()
    svc.setEnabled(true); expect(svc.isEnabled()).toBe(true)
    await svc.send(base); expect(H.sendMail).toHaveBeenCalledTimes(1)
    expect(svc.getStatus().totalSent).toBe(1)
  })

  it('updateConfig with smtp user change reconnects (disconnect+new transport)', async () => {
    const svc = new EmailAlertService(emailConfig)
    await svc.connect(); const before = H.createTransport.mock.calls.length; H.close.mockClear()
    await svc.updateConfig({ smtp: { ...emailConfig.smtp, auth: { user: 'other@7zi.com', pass: 'secret' } } })
    expect(H.createTransport.mock.calls.length).toBe(before + 1)
    expect(H.close).toHaveBeenCalled()
    expect(svc.getStatus().connected).toBe(true)
  })

  it('updateConfig invalid retry config throws and keeps old config usable', async () => {
    const svc = new EmailAlertService(emailConfig)
    await expect(svc.updateConfig({ retry: { maxAttempts: -1, delayMs: 1, backoffMultiplier: 2 } })).rejects.toThrow('Invalid configuration')
    const r = await svc.sendAlertEmail(base); expect(r.success).toBe(true)
  })

  it('getConfig strips auth password/user but keeps host/port/sender', () => {
    const svc = new EmailAlertService(emailConfig)
    const c: any = svc.getConfig()
    expect(c.smtp.auth).toBeUndefined()
    expect(c.smtp.host).toBe('smtp.example.com'); expect(c.smtp.port).toBe(587)
    expect(c.sender.email).toBe('noreply@7zi.com')
    expect(JSON.stringify(c)).not.toContain('secret')
  })

  it('constructor reject branches: bad port bounds, missing sender email, negative retry delay', () => {
    expect(() => new EmailAlertService({ ...emailConfig, smtp: { ...emailConfig.smtp, port: 70000 } })).toThrow('Valid SMTP port')
    expect(() => new EmailAlertService({ ...emailConfig, sender: { name: 'x', email: '' } })).toThrow('Sender email is required')
    expect(() => new EmailAlertService({ ...emailConfig, retry: { maxAttempts: 1, delayMs: -5, backoffMultiplier: 2 } })).toThrow('Retry delayMs')
    expect(() => new EmailAlertService({ ...emailConfig, retry: { maxAttempts: 1, delayMs: 1, backoffMultiplier: 0.5 } })).toThrow('backoffMultiplier')
  })

  it('disconnect closes transporter; subsequent send reconnects lazily', async () => {
    const svc = new EmailAlertService(emailConfig)
    await svc.sendAlertEmail(base); expect(svc.getStatus().connected).toBe(true)
    await svc.disconnect(); expect(svc.getStatus().connected).toBe(false); expect(H.close).toHaveBeenCalled()
    H.createTransport.mockClear()
    await svc.sendAlertEmail(base); expect(H.createTransport).toHaveBeenCalled()
  })
})

describe('T703 Slack routing / retry classification / config', () => {
  it('constructor rejects empty and non-slack-host urls distinctly', () => {
    expect(() => new SlackAlertService({ webhookUrl: '', enabled: true })).toThrow('Slack webhook URL is required')
    expect(() => new SlackAlertService({ webhookUrl: 'https://example.com/hook', enabled: true })).toThrow('Must start with https://hooks.slack.com/')
  })

  it.each(['403 forbidden', 'invalid token'])('non-retryable %s stops after 1 attempt', async (body) => {
    ;(global.fetch as any).mockResolvedValue({ ok: false, status: 403, text: async () => body })
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, retry: { maxAttempts: 3, delayMs: 1, backoffMultiplier: 2 } })
    const r = await svc.sendAlert(base)
    expect(r.success).toBe(false); expect(global.fetch).toHaveBeenCalledTimes(1); expect(svc.getStatus().totalFailed).toBe(1)
  })

  it.each(['502 bad gateway', '503 unavailable', '504 timeout gateway'])('retryable %s retries then succeeds', async (body) => {
    ;(global.fetch as any).mockResolvedValueOnce({ ok: false, status: 502, text: async () => body }).mockResolvedValueOnce(okFetch())
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, retry: { maxAttempts: 3, delayMs: 1, backoffMultiplier: 2 } })
    const r = await svc.sendAlert(base)
    expect(r.success).toBe(true); expect(r.attempts).toBe(2)
  })

  it('fetch throwing TypeError network-ish is retryable; exhaustion returns failed result not throw', async () => {
    ;(global.fetch as any).mockRejectedValue(new TypeError('fetch timeout network'))
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, retry: { maxAttempts: 2, delayMs: 1, backoffMultiplier: 2 } })
    const r = await svc.sendAlert(base)
    expect(r).toMatchObject({ success: false, attempts: 2 })
    expect(r.error).toContain('timeout')
    expect(svc.getStatus().lastSendFailure).toBeTypeOf('number')
  })

  it('fetch throwing non-Error string still retryable/classified (Unknown error on exhaust)', async () => {
    ;(global.fetch as any).mockRejectedValue('boom').mockRejectedValueOnce('boom').mockResolvedValueOnce(okFetch())
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, retry: { maxAttempts: 3, delayMs: 1, backoffMultiplier: 2 } })
    const r = await svc.sendAlert(base)
    expect(r.success).toBe(true)
  })

  it('send() throws Slack error when sendAlert fails after exhausting retries', async () => {
    ;(global.fetch as any).mockResolvedValue({ ok: false, status: 500, text: async () => 'oops 500' })
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'info', retry: { maxAttempts: 2, delayMs: 1, backoffMultiplier: 2 } })
    await expect(svc.send(base)).rejects.toThrow('Slack API error')
    expect(svc.getStatus().totalFailed).toBe(1)
  })

  it('ok HTTP but body != ok is treated as failure text shown', async () => {
    ;(global.fetch as any).mockResolvedValue({ ok: true, status: 200, text: async () => 'channel_not_found' })
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, retry: { maxAttempts: 1, delayMs: 1, backoffMultiplier: 2 } })
    const r = await svc.sendAlert(base)
    expect(r.success).toBe(false); expect(r.error).toContain('channel_not_found'); expect(r.error).toContain('200')
  })

  it('payload: all four levels get distinct color+emoji and uppercase text header', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'info' })
    const expectMap: Record<string, [string, string]> = {
      info: ['#36a64f', ':information_source:'], warning: ['#ff9900', ':warning:'],
      error: ['#ff6b6b', ':x:'], critical: ['#dc2626', ':rotating_light:'],
    }
    for (const level of Object.keys(expectMap) as any[]) {
      ;(global.fetch as any).mockClear()
      await svc.sendAlert({ ...base, level })
      const p = JSON.parse((global.fetch as any).mock.calls[0][1].body)
      expect(p.attachments[0].color).toBe(expectMap[level][0])
      expect(p.text).toContain(expectMap[level][1])
      expect(p.text).toContain(level.toUpperCase())
      expect(p.attachments[0].footer).toBe('7zi Monitoring')
      expect(p.attachments[0].footer_icon).toContain('favicon')
    }
  })

  it('payload: metadata object values stringified, fields Level/Category/Source/Metric/Occurrences/Tags/Details', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'info' })
    await svc.sendAlert(base)
    const p = JSON.parse((global.fetch as any).mock.calls[0][1].body)
    const titles = p.attachments[0].fields.map((f: any) => f.title)
    expect(titles).toEqual(expect.arrayContaining(['Level', 'Category', 'Source', 'Metric', 'Occurrences', 'Tags', 'Details']))
    const details = p.attachments[0].fields.find((f: any) => f.title === 'Details').value
    expect(details).toContain('*region*: ap'); expect(details).toContain('*nested*: [object Object]')
    const metric = p.attachments[0].fields.find((f: any) => f.title === 'Metric').value
    expect(metric).toBe('cpu = 99 (threshold: 80)')
  })

  it('metric without currentValue shows bare metric; without threshold omits parenthetical', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true, minLevel: 'info' })
    await svc.sendAlert({ ...base, currentValue: undefined, threshold: undefined })
    let p = JSON.parse((global.fetch as any).mock.calls.at(-1)[1].body)
    expect(p.attachments[0].fields.find((f: any) => f.title === 'Metric').value).toBe('cpu')
    await svc.sendAlert({ ...base, threshold: undefined })
    p = JSON.parse((global.fetch as any).mock.calls.at(-1)[1].body)
    expect(p.attachments[0].fields.find((f: any) => f.title === 'Metric').value).toBe('cpu = 99')
  })

  it('updateConfig invalid webhook throws synchronously and keeps old url usable', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true })
    expect(() => svc.updateConfig({ webhookUrl: 'http://hooks.slack.com/x' })).toThrow('Invalid Slack webhook URL')
    await svc.send(base); expect(global.fetch).toHaveBeenCalled()
    expect((global.fetch as any).mock.calls[0][0]).toBe(hook)
  })

  it('setEnabled toggles status+config; getStatus is a defensive copy', async () => {
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true })
    svc.setEnabled(false); expect(svc.isEnabled()).toBe(false)
    await svc.send(base); expect(global.fetch).not.toHaveBeenCalled()
    const s = svc.getStatus(); s.totalSent = 999; expect(svc.getStatus().totalSent).toBe(0)
    svc.setEnabled(true); await svc.send(base); expect(svc.getStatus().totalSent).toBe(1)
  })

  it('parseSlackConfig env matrix: enabled=false string, custom retry/level/channel', () => {
    clearAlertEnv()
    process.env.SLACK_WEBHOOK_URL = hook
    process.env.SLACK_ALERTING_ENABLED = 'false'
    process.env.SLACK_ALERT_MIN_LEVEL = 'critical'
    process.env.SLACK_CHANNEL = '#alerts'; process.env.SLACK_USERNAME = 'BotX'; process.env.SLACK_ICON_EMOJI = ':fire:'
    process.env.SLACK_RETRY_MAX_ATTEMPTS = '5'; process.env.SLACK_RETRY_DELAY_MS = '250'; process.env.SLACK_RETRY_BACKOFF = '1.5'
    const c = parseSlackConfig()
    expect(c).toMatchObject({ webhookUrl: hook, enabled: false, minLevel: 'critical', channel: '#alerts', username: 'BotX', iconEmoji: ':fire:' })
    expect(c.retry).toEqual({ maxAttempts: 5, delayMs: 250, backoffMultiplier: 1.5 })
  })

  it('test() returns false (not throw) when webhook fails', async () => {
    ;(global.fetch as any).mockRejectedValue(new Error('network down'))
    const svc = new SlackAlertService({ webhookUrl: hook, enabled: true })
    await expect(svc.test()).resolves.toBe(false)
  })
})
describe('T703 index env routing', () => {
  it('setupSlackAlertingFromEnv null when SLACK_ALERTING_ENABLED=false even with url', () => {
    clearAlertEnv(); process.env.SLACK_WEBHOOK_URL = hook; process.env.SLACK_ALERTING_ENABLED = 'false'
    expect(setupSlackAlertingFromEnv()).toBeNull()
  })

  it('setupEmailAlertingFromEnv with full SMTP env returns service; bad env (missing host) returns null not throw', () => {
    clearAlertEnv()
    expect(setupEmailAlertingFromEnv()).toBeNull() // parseEmailConfig throws -> caught
    Object.assign(process.env, {
      SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u@7zi.com', SMTP_PASS: 'p',
      EMAIL_SENDER_EMAIL: 'noreply@7zi.com', EMAIL_RECIPIENTS: 'Ops <ops@7zi.com>, plain@7zi.com',
      EMAIL_ALERTING_ENABLED: 'true',
    })
    const svc = setupEmailAlertingFromEnv()
    expect(svc).toBeInstanceOf(EmailAlertService)
    const cfg: any = (svc as any).getConfig()
    expect(cfg.recipients).toEqual([{ name: 'Ops', email: 'ops@7zi.com' }, { email: 'plain@7zi.com' }])
  })

  it('setupAllAlertingFromEnv returns both null without env, email when SMTP env present', () => {
    clearAlertEnv()
    expect(setupAllAlertingFromEnv()).toEqual({ email: null, slack: null })
    Object.assign(process.env, { SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p', SLACK_WEBHOOK_URL: hook })
    const all = setupAllAlertingFromEnv()
    expect(all.email).toBeInstanceOf(EmailAlertService)
    expect(all.slack).toBeInstanceOf(SlackAlertService)
  })
})

describe('T703 template uncovered branches', () => {
  const mk = (patch: Partial<PerformanceAlert>): PerformanceAlert => ({ ...base, ...patch })
  it('each level: html badge+color and text icon line distinct', () => {
    const colors: Record<string, string> = { info: '#3b82f6', warning: '#f59e0b', error: '#ef4444', critical: '#dc2626' }
    const icons: Record<string, string> = { info: 'ℹ️', warning: '⚠️', error: '❌', critical: '🚨' }
    for (const level of Object.keys(colors) as any[]) {
      const { html, text } = renderAlertEmail(mk({ level }))
      expect(html).toContain(colors[level]); expect(html).toContain(level.toUpperCase())
      expect(text.split('\n')[0]).toBe(`${icons[level]} ALERT: T`)
    }
  })

  it('acknowledged status shown; active status row omitted in html', () => {
    expect(renderAlertEmail(mk({ status: 'acknowledged' })).html).toContain('acknowledged')
    expect(renderAlertEmail(mk({ status: 'active' })).html).not.toContain('>Status<')
  })

  it('metadata null value -> "null" string; array value -> JSON in html', () => {
    const { html } = renderAlertEmail(mk({ metadata: { n: null, arr: [1, 2], s: 'v' } }))
    expect(html).toContain('null'); expect(html).toContain('[1,2]'); expect(html).toContain('v')
  })

  it('empty tags array and empty metadata object omit sections', () => {
    const { html, text } = renderAlertEmail(mk({ tags: [], metadata: {} }))
    expect(html).not.toContain('>Tags<'); expect(html).not.toContain('Additional Info')
    expect(text).not.toContain('Tags:')
  })

  it('currentValue 0 with metric: html card shows 0 (falsy quirk pinned), text shows Current Value: 0', () => {
    // html renderMetricCard gate is `!metric && !currentValue` — with metric set it renders even for 0
    const { html, text } = renderAlertEmail(mk({ currentValue: 0, threshold: 0 }))
    expect(html).toContain('>0 </div>') // value 0, threshold 0 falsy -> no /0 suffix
    expect(text).toContain('Current Value: 0')
  })

  it('threshold 0 omitted in html suffix but metric label defaults when metric empty yet value present', () => {
    const { html } = renderAlertEmail(mk({ metric: '', currentValue: 42, threshold: 0 }))
    expect(html).toContain('Value'); expect(html).toContain('42')
    expect(html).not.toContain('/ 0')
  })

  it('escapes ampersand and double-quote in title/message/category html', () => {
    const { html } = renderAlertEmail(mk({ title: 'A & "B"', message: '<x> & y', category: 'a&b' }))
    expect(html).toContain('A &amp; &quot;B&quot;'); expect(html).toContain('&lt;x&gt; &amp; y'); expect(html).toContain('a&amp;b')
    expect(html).not.toContain('<x>')
  })

  it('occurrenceCount exactly 1 and 0 omit occurrence row/badge in both formats', () => {
    for (const n of [1, 0]) {
      const { html, text } = renderAlertEmail(mk({ occurrenceCount: n }))
      expect(html).not.toContain('Occurrences'); expect(text).not.toContain('Occurrences:')
    }
    const r = renderAlertEmail(mk({ occurrenceCount: 2 }))
    expect(r.html).toContain('2x'); expect(r.text).toContain('Occurrences: 2')
  })

  it('timestamp renders en-US short month format (Dec 2026)', () => {
    const { html, text } = renderAlertEmail(mk({ createdAt: Date.UTC(2026, 11, 9, 3, 4, 5) }))
    // timezone-dependent day may shift; just assert year+month token present
    expect(html).toContain('2026'); expect(text).toContain('Dec')
  })
})
