/**
 * T879 — SlackAlertChannel tests (src/lib/monitoring/alert/channels/slack.ts)
 *
 * Stubs ONLY:
 *  - global fetch (recording stub: captures URL/body/headers, configurable
 *    ok/status/throw)
 *  - secret/token source AS THE SOURCE ACTUALLY READS IT:
 *    SlackAlertChannel.fromEnvironment() reads process.env.SLACK_* and the
 *    module-level singleton. Tests manipulate process.env + module reset.
 * Payload formatting logic (formatMessage, formatMention, severity maps)
 * runs REAL — no mocks of the subject.
 *
 * Quirks locked in (actual source behavior, see report):
 *  Q1 p0 + any mention => mention text is literally
 *     "<!channel> *Urgent attention required!*" — users/teams/here parts are
 *     DISCARDED by formatMention for p0.
 *  Q2 username / iconEmoji / defaultChannel are stored but NEVER emitted
 *     in the SlackMessage payload (no username/channel/icon_emoji keys).
 *  Q3 Details cap: blocks section slices to 10, attachment fields slice to 5.
 *  Q4 send() returns response.ok verbatim; fetch throw => console.error + false.
 *  Q5 getSlackChannel() caches singleton (incl. null) per module load.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  SlackAlertChannel,
  getSlackChannel,
  sendSlackAlertMessage,
  slackAlerts,
  SLACK_SEVERITY_COLORS,
  SLACK_SEVERITY_EMOJI,
  SLACK_SEVERITY_LABELS,
} from '../slack'
import type { AlertSeverity } from '../../../alerts'

const WEBHOOK = 'https://hooks.slack.com/services/T000/B000/XXXX-test'
const TS = new Date('2026-12-10T10:00:00.000Z')

/* ---------- recording fetch stub ---------- */
type FetchCall = { url: string; init: any; body: any; headers: any }
let calls: FetchCall[] = []
let fetchImpl: (url: string, init: any) => Promise<any>

function stubFetchOk() {
  fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }))
}
function stubFetchStatus(ok: boolean, status: number) {
  fetchImpl = vi.fn(async () => ({ ok, status }))
}
function stubFetchThrow(err: Error) {
  fetchImpl = vi.fn(async () => { throw err })
}

const ENV_KEYS = ['SLACK_WEBHOOK_URL', 'SLACK_USERNAME', 'SLACK_ICON_EMOJI', 'SLACK_CHANNEL', 'SLACK_MENTION_CRITICAL']
let envBackup: Record<string, string | undefined>

beforeEach(() => {
  calls = []
  stubFetchOk()
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : undefined, headers: init?.headers })
    return fetchImpl(url, init)
  })
  envBackup = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
  for (const k of ENV_KEYS) delete process.env[k]
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const k of ENV_KEYS) {
    if (envBackup[k] === undefined) delete process.env[k]
    else process.env[k] = envBackup[k]
  }
})

function freshChannel(): SlackAlertChannel {
  return new SlackAlertChannel({ webhookUrl: WEBHOOK })
}
async function importedModule() {
  // Fresh module graph => resets module-level slackChannelInstance singleton
  vi.resetModules()
  return import('../slack')
}
const payload = (over: any = {}) => ({
  title: 'Disk full',
  message: 'sda1 at 99%',
  severity: 'p2' as AlertSeverity,
  timestamp: TS,
  ...over,
})
const blocksOf = (m: any) => m.blocks as any[]
const sectionText = (m: any, i: number) => m.blocks[i].text.text as string

describe('severity maps (parameterized)', () => {
  it.each([
    ['p0', '#FF0000', '🚨', 'CRITICAL'],
    ['p1', '#FFA500', '🔴', 'HIGH'],
    ['p2', '#FFFF00', '🟡', 'WARNING'],
    ['p3', '#36a64f', '🟢', 'INFO'],
  ] as const)('%s => color %s / emoji %s / label %s', (sev, color, emoji, label) => {
    expect(SLACK_SEVERITY_COLORS[sev]).toBe(color)
    expect(SLACK_SEVERITY_EMOJI[sev]).toBe(emoji)
    expect(SLACK_SEVERITY_LABELS[sev]).toBe(label)
  })

  it.each([['p0'], ['p1'], ['p2'], ['p3']] as const)(
    'formatMessage fallback+header+attachment color for %s',
    (sev) => {
      const m = freshChannel().formatMessage(payload({ severity: sev }))
      expect(m.text).toBe(`${SLACK_SEVERITY_EMOJI[sev]} [${SLACK_SEVERITY_LABELS[sev]}] Disk full`)
      expect(sectionText(m, 0)).toBe(`${SLACK_SEVERITY_EMOJI[sev]} Disk full`)
      expect(m.attachments![0].color).toBe(SLACK_SEVERITY_COLORS[sev])
    },
  )
})

describe('constructor defaults / config storage', () => {
  it('defaults username/iconEmoji internally (Q2: never emitted)', () => {
    const m = freshChannel().formatMessage(payload()) as unknown as Record<string, unknown>
    expect(m.username).toBeUndefined()
    expect(m.icon_emoji).toBeUndefined()
    expect(m.channel).toBeUndefined()
  })

  it('Q2: explicit config username/iconEmoji/defaultChannel still NOT in payload', () => {
    const ch = new SlackAlertChannel({
      webhookUrl: WEBHOOK, username: 'OpsBot', iconEmoji: ':rotating_light:', defaultChannel: '#alerts',
    })
    const m = ch.formatMessage(payload())
    expect(Object.keys(m).sort()).toEqual(['attachments', 'blocks', 'text'])
  })

  it('mentionOnCritical defaults true (p0 via sendAlert mentions)', async () => {
    const ch = freshChannel()
    await ch.sendAlert({ severity: 'p0', title: 'T', message: 'M', timestamp: TS })
    expect(calls[0].body.blocks[1].text.text).toContain('<!channel>')
  })

  it('mentionOnCritical:false suppresses auto-mention on p0 sendAlert', async () => {
    const ch = new SlackAlertChannel({ webhookUrl: WEBHOOK, mentionOnCritical: false })
    await ch.sendAlert({ severity: 'p0', title: 'T', message: 'M', timestamp: TS })
    expect(calls[0].body.blocks[1].text.text).not.toContain('<!channel>')
  })
})

describe('fromEnvironment (env secret source)', () => {
  it('returns null when SLACK_WEBHOOK_URL missing', () => {
    expect(SlackAlertChannel.fromEnvironment()).toBeNull()
  })

  it('returns null when SLACK_WEBHOOK_URL empty string', () => {
    process.env.SLACK_WEBHOOK_URL = ''
    expect(SlackAlertChannel.fromEnvironment()).toBeNull()
  })

  it('builds channel from env; send() posts to env webhook URL', async () => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    const ch = SlackAlertChannel.fromEnvironment()
    expect(ch).not.toBeNull()
    await ch!.send(payload())
    expect(calls[0].url).toBe(WEBHOOK)
  })

  it("SLACK_MENTION_CRITICAL='false' disables auto @channel on p0 sendAlert", async () => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    process.env.SLACK_MENTION_CRITICAL = 'false'
    const ch = SlackAlertChannel.fromEnvironment()!
    await ch.sendAlert({ severity: 'p0', title: 'T', message: 'M', timestamp: TS })
    expect(calls[0].body.blocks[1].text.text).not.toContain('<!channel>')
  })

  it("SLACK_MENTION_CRITICAL other values (e.g. '0'/'yes') keep mention enabled", async () => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    process.env.SLACK_MENTION_CRITICAL = 'yes'
    const ch = SlackAlertChannel.fromEnvironment()!
    await ch.sendAlert({ severity: 'p0', title: 'T', message: 'M', timestamp: TS })
    expect(calls[0].body.blocks[1].text.text).toContain('<!channel>')
  })
})

describe('send() transport', () => {
  it('POSTs JSON to webhook with Content-Type application/json', async () => {
    const ok = await freshChannel().send(payload())
    expect(ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].headers).toEqual({ 'Content-Type': 'application/json' })
    expect(calls[0].url).toBe(WEBHOOK)
    expect(calls[0].body.text).toContain('Disk full')
  })

  it('returns false when response.ok is false (non-2xx), no throw', async () => {
    stubFetchStatus(false, 500)
    await expect(freshChannel().send(payload())).resolves.toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('Q4: fetch throw => console.error + returns false (no rethrow)', async () => {
    stubFetchThrow(new Error('ECONNREFUSED'))
    await expect(freshChannel().send(payload())).resolves.toBe(false)
    expect(console.error).toHaveBeenCalledWith(
      'Failed to send Slack alert:', expect.objectContaining({ message: 'ECONNREFUSED' }),
    )
  })
})

describe('formatMessage structure', () => {
  it('minimal payload: header, severity-section, divider, description, footer (5 blocks)', () => {
    const m = freshChannel().formatMessage(payload())
    expect(blocksOf(m).map(b => b.type)).toEqual(['header', 'section', 'divider', 'section', 'context'])
  })

  it('header block is plain_text with emoji flag true', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p1' }))
    expect(blocksOf(m)[0]).toEqual({
      type: 'header',
      text: { type: 'plain_text', text: '🔴 Disk full', emoji: true },
    })
  })

  it('severity section exact text with backticked label and uppercased level', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p1' }))
    expect(sectionText(m, 1)).toBe('*Severity:* `HIGH` | *Level:* `P1`')
  })

  it('description block carries message verbatim under *Description:*', () => {
    const m = freshChannel().formatMessage(payload({ message: 'line1\nline2' }))
    expect(sectionText(m, 3)).toBe('*Description:*\nline1\nline2')
  })

  it('footer uses provided timestamp ISO string', () => {
    const m = freshChannel().formatMessage(payload())
    const last = blocksOf(m).at(-1)
    expect(last.elements[0].text).toBe(
      '7zi-frontend Monitoring | 2026-12-10T10:00:00.000Z',
    )
  })

  it('attachment: title/message/footer and ts = floor(timestamp/1000)', () => {
    const m = freshChannel().formatMessage(payload())
    const a = m.attachments![0]
    expect(a.title).toBe('Disk full')
    expect(a.text).toBe('sda1 at 99%')
    expect(a.footer).toBe('7zi-frontend Monitoring')
    expect(a.ts).toBe(Math.floor(TS.getTime() / 1000))
    expect(a.fields).toBeUndefined()
    expect(a.actions).toBeUndefined()
  })

  it('details => section fields (mrkdwn, *key* + backticked value), inserted before footer', () => {
    const m = freshChannel().formatMessage(payload({ details: { host: 'web-01', pct: 99 } }))
    const sec = blocksOf(m).find(b => Array.isArray(b.fields))
    expect(sec.fields).toEqual([
      { type: 'mrkdwn', text: '*host*\n`web-01`' },
      { type: 'mrkdwn', text: '*pct*\n`99`' },
    ])
    // attachment fields: plain key/value, short:true, String(value)
    expect(m.attachments![0].fields).toEqual([
      { title: 'host', value: 'web-01', short: true },
      { title: 'pct', value: '99', short: true },
    ])
  })

  it('Q3 caps: 12 details => 10 block fields, 5 attachment fields', () => {
    const details = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, i]))
    const m = freshChannel().formatMessage(payload({ details }))
    const sec = blocksOf(m).find(b => Array.isArray(b.fields))
    expect(sec!.fields).toHaveLength(10)
    expect(m.attachments![0]!.fields).toHaveLength(5)
    expect(m.attachments![0]!.fields!.at(-1)!.title).toBe('k4')
  })

  it('empty details object {} => no fields section, attachment fields [] (truthy {})', () => {
    const m = freshChannel().formatMessage(payload({ details: {} }))
    expect(blocksOf(m).some(b => Array.isArray(b.fields))).toBe(false)
    expect(m.attachments![0].fields).toEqual([])
  })

  it('tags => context block with backticked tags joined by ", "', () => {
    const m = freshChannel().formatMessage(payload({ tags: ['infra', 'disk'] }))
    const ctx = blocksOf(m).find(b => b.type === 'context' && b.elements?.[0]?.text?.startsWith('*Tags:*'))
    expect(ctx.elements[0]).toEqual({ type: 'mrkdwn', text: '*Tags:* `infra`, `disk`' })
  })

  it('empty tags array => no Tags context block', () => {
    const m = freshChannel().formatMessage(payload({ tags: [] }))
    expect(blocksOf(m).some(b => b.elements?.[0]?.text?.startsWith('*Tags:*'))).toBe(false)
  })

  it('url => button section block (text " ", View Details) + attachment action', () => {
    const url = 'https://example.com/alert/42'
    const m = freshChannel().formatMessage(payload({ url }))
    const btn = blocksOf(m).find(b => b.elements?.[0]?.type === 'button')
    expect(btn.text.text).toBe(' ')
    expect(btn.elements[0].text).toBe('View Details')
    expect(btn.elements[0].url).toBe(url)
    expect(m.attachments![0].actions).toEqual([
      { type: 'button', text: 'View Details', url, style: 'primary' },
    ])
  })

  it.each([['p0', 'danger'], ['p1', 'primary'], ['p2', 'primary'], ['p3', 'primary']] as const)(
    'attachment action style for %s = %s',
    (sev, style) => {
      const m = freshChannel().formatMessage(payload({ severity: sev, url: 'https://x.example' }))
      expect(m.attachments![0].actions![0].style).toBe(style)
    },
  )

  it('no url => no button block and no attachment actions', () => {
    const m = freshChannel().formatMessage(payload())
    expect(blocksOf(m).some(b => b.elements?.some((e: any) => e.type === 'button'))).toBe(false)
    expect(m.attachments![0].actions).toBeUndefined()
  })
})

describe('mentions / formatMention (private, via formatMessage)', () => {
  const sevSection = (m: any) => sectionText(m, 1)

  it('no mention => severity section has no trailing blank-line mention', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p2' }))
    expect(sevSection(m)).not.toContain('\n\n')
  })

  it('empty mention object {} => no mention text', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p2', mention: {} }))
    expect(sevSection(m)).not.toContain('\n\n')
  })

  it('p3 + channel => "<!channel>" appended after blank line', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p3', mention: { channel: true } }))
    expect(sevSection(m)).toContain('\n\n<!channel>')
  })

  it('p2 + here => "<!here>"', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p2', mention: { here: true } }))
    expect(sevSection(m)).toContain('<!here>')
  })

  it('users => <@id> each, space-joined (p3)', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p3', mention: { users: ['U1', 'U2'] } }))
    expect(sevSection(m)).toContain('<@U1> <@U2>')
  })

  it('teams => <!subteam^id> each (p3)', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p3', mention: { teams: ['T9'] } }))
    expect(sevSection(m)).toContain('<!subteam^T9>')
  })

  it('combined channel+here+users+teams joined in that order (p3)', () => {
    const m = freshChannel().formatMessage(payload({
      severity: 'p3',
      mention: { channel: true, here: true, users: ['U1'], teams: ['T1'] },
    }))
    expect(sevSection(m)).toContain('\n\n<!channel> <!here> <@U1> <!subteam^T1>')
  })

  it('Q1: p0 + any mention => literal urgent text, user/team parts DISCARDED', () => {
    const m = freshChannel().formatMessage(payload({
      severity: 'p0',
      mention: { here: true, users: ['U1'], teams: ['T1'] },
    }))
    expect(sevSection(m)).toContain('\n\n<!channel> *Urgent attention required!*')
    expect(sevSection(m)).not.toContain('<@U1>')
    expect(sevSection(m)).not.toContain('subteam')
  })

  it('Q1b: p0 + channel mention => same urgent text (not bare <!channel>)', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p0', mention: { channel: true } }))
    expect(sevSection(m)).toContain('<!channel> *Urgent attention required!*')
  })

  it('p0 with NO mention => no urgent text (override needs a mention object)', () => {
    const m = freshChannel().formatMessage(payload({ severity: 'p0' }))
    expect(sevSection(m)).not.toContain('Urgent')
    expect(sevSection(m)).not.toContain('\n\n')
  })
})

describe('sendAlert()', () => {
  it('p0 + mentionOnCritical => injects {channel:true} mention', async () => {
    await freshChannel().sendAlert({ severity: 'p0', title: 'T', message: 'M', timestamp: TS })
    expect(calls[0].body.blocks[1].text.text).toContain('<!channel> *Urgent attention required!*')
  })

  it.each([['p1'], ['p2'], ['p3']] as const)('%s via sendAlert => no mention injected', async (sev) => {
    await freshChannel().sendAlert({ severity: sev, title: 'T', message: 'M', timestamp: TS })
    expect(calls[0].body.blocks[1].text.text).not.toContain('<!channel>')
  })

  it('forwards title/message/details/tags/url/timestamp to send payload', async () => {
    await freshChannel().sendAlert({
      severity: 'p1', title: 'TTL', message: 'MSG',
      details: { a: 1 }, tags: ['x'], url: 'https://u.example', timestamp: TS,
    })
    const b = calls[0].body
    expect(b.text).toContain('TTL')
    expect(b.blocks.some((x: any) => x.fields)).toBe(true)
    expect(b.blocks.some((x: any) => x.elements?.[0]?.text?.startsWith('*Tags:*'))).toBe(true)
    expect(b.attachments[0].actions[0].url).toBe('https://u.example')
    expect(b.attachments[0].ts).toBe(Math.floor(TS.getTime() / 1000))
  })
})

describe('helpers: getSlackChannel / sendSlackAlertMessage / slackAlerts', () => {
  it('Q5: getSlackChannel returns null initially when env webhook missing', async () => {
    const mod = await importedModule()
    expect(mod.getSlackChannel()).toBeNull()
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    // NOTE: getSlackChannel() does NOT cache null properly - it re-evaluates
    // fromEnvironment() on every call when slackChannelInstance is null.
    // So after setting webhook, it returns a channel instance.
    expect(mod.getSlackChannel()).not.toBeNull()
  })

  it('sendSlackAlertMessage warns + false when not configured', async () => {
    const mod = await importedModule()
    await expect(mod.sendSlackAlertMessage('T', 'M')).resolves.toBe(false)
    expect(console.warn).toHaveBeenCalledWith('Slack channel not configured (missing SLACK_WEBHOOK_URL)')
    expect(calls).toHaveLength(0)
  })

  it('sendSlackAlertMessage defaults severity p3 and forwards options', async () => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    const mod = await importedModule()
    await mod.sendSlackAlertMessage('T', 'M')
    expect(calls[0].body.attachments[0].color).toBe('#36a64f')
    await mod.sendSlackAlertMessage('T2', 'M2', 'p1', { tags: ['z'], url: 'https://e.example' })
    expect(calls[1].body.attachments[0].color).toBe('#FFA500')
    expect(calls[1].body.attachments[0].actions[0].url).toBe('https://e.example')
  })

  it('slackAlerts.critical injects @channel mention (p0 urgent text)', async () => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    const mod = await importedModule()
    await mod.slackAlerts.critical('T', 'M', { k: 'v' })
    expect(calls[0].body.blocks[1].text.text).toContain('<!channel> *Urgent attention required!*')
    expect(calls[0].body.attachments[0].fields).toEqual([{ title: 'k', value: 'v', short: true }])
  })

  it('Q5: singleton instance reused across getSlackChannel calls', async () => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    const mod = await importedModule()
    expect(mod.getSlackChannel()).toBe(mod.getSlackChannel())
  })

  it.each([
    ['high', 'p1', '#FFA500'],
    ['warning', 'p2', '#FFFF00'],
    ['info', 'p3', '#36a64f'],
  ] as const)('slackAlerts.%s => severity %s color %s, no mention', async (fn, _sev, color) => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    const mod = await importedModule()
    await (mod.slackAlerts as any)[fn]('T', 'M')
    expect(calls[0].body.attachments[0].color).toBe(color)
    expect(calls[0].body.blocks[1].text.text).not.toContain('<!channel>')
  })

  it('slackAlerts.mention forwards custom mention + severity', async () => {
    process.env.SLACK_WEBHOOK_URL = WEBHOOK
    const mod = await importedModule()
    await mod.slackAlerts.mention('T', 'M', 'p3', { users: ['U7'] }, { d: 'x' })
    expect(calls[0].body.blocks[1].text.text).toContain('<@U7>')
    expect(calls[0].body.attachments[0].fields).toEqual([{ title: 'd', value: 'x', short: true }])
  })
})
