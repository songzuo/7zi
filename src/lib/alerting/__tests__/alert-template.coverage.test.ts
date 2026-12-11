/**
 * T678 coverage: alert email template rendering (real implementation)
 */
import { describe, it, expect } from 'vitest'
import { renderAlertEmail } from '../templates/alert-template'
import type { PerformanceAlert } from '@/lib/performance/alerting/alerter'

const base: PerformanceAlert = {
  id: 'alert-tmpl-1',
  title: 'CPU Usage High',
  message: 'CPU usage exceeded threshold',
  level: 'critical',
  category: 'performance',
  status: 'active',
  source: 'system-monitor',
  metric: 'cpu_usage',
  currentValue: 95,
  threshold: 90,
  createdAt: Date.UTC(2026, 11, 9, 10, 0, 0),
  updatedAt: Date.UTC(2026, 11, 9, 10, 0, 0),
  occurrenceCount: 1,
}

describe('renderAlertEmail', () => {
  it('renders html and text both non-empty with doctype', () => {
    const { html, text } = renderAlertEmail(base)
    expect(html).toContain('<!DOCTYPE html>')
    expect(text).toContain('CPU USAGE HIGH')
    expect(html.length).toBeGreaterThan(100)
    expect(text.length).toBeGreaterThan(50)
  })

  it('html escapes title/message XSS payload', () => {
    const evil = { ...base, title: '<script>alert(1)</script>', message: 'a & "b" <c>' }
    const { html } = renderAlertEmail(evil)
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('&amp;')
    expect(html).toContain('&quot;b&quot;')
  })

  it('text body is NOT html-escaped (raw title inside heading)', () => {
    const { text } = renderAlertEmail({ ...base, title: 'Plain <Title>' })
    expect(text).toContain('ALERT: PLAIN <TITLE>')
  })

  it.each([
    ['info', '#3b82f6', 'ℹ️'],
    ['warning', '#f59e0b', '⚠️'],
    ['error', '#ef4444', '❌'],
    ['critical', '#dc2626', '🚨'],
  ] as const)('level %s uses color %s and icon %s', (level, color, icon) => {
    const { html, text } = renderAlertEmail({ ...base, level })
    expect(html).toContain(color)
    expect(html.toUpperCase()).toContain(level.toUpperCase())
    expect(text).toContain(icon)
    expect(text).toContain(`Level: ${level.toUpperCase()}`)
  })

  it('shows occurrence row in html and text only when count>1', () => {
    const one = renderAlertEmail({ ...base, occurrenceCount: 1 })
    expect(one.html).not.toContain('>Occurrences<')
    expect(one.text).not.toContain('Occurrences:')
    const many = renderAlertEmail({ ...base, occurrenceCount: 7 })
    expect(many.html).toContain('7x')
    expect(many.html).toContain('Occurrences')
    expect(many.text).toContain('Occurrences: 7')
  })

  it('shows status row in html only when status is not active', () => {
    expect(renderAlertEmail(base).html).not.toContain('>Status<')
    const resolved = renderAlertEmail({ ...base, status: 'resolved' })
    expect(resolved.html).toContain('Status')
    expect(resolved.html).toContain('resolved')
  })

  it('renders metric card with value and threshold', () => {
    const { html, text } = renderAlertEmail(base)
    expect(html).toContain('cpu_usage')
    expect(html).toContain('95')
    expect(html).toContain('/ 90')
    expect(text).toContain('Metric: cpu_usage')
    expect(text).toContain('Current Value: 95')
    expect(text).toContain('Threshold: 90')
  })

  it('omits metric card when no metric and no value; N/A path when only value', () => {
    const noMetric = renderAlertEmail({ ...base, metric: undefined, currentValue: undefined, threshold: undefined })
    expect(noMetric.html).not.toContain('<div class="metric-card">')
    expect(noMetric.text).not.toContain('Metric:')
    const onlyValue = renderAlertEmail({ ...base, metric: undefined, threshold: undefined })
    expect(onlyValue.html).toContain('<div class="metric-card">')
    expect(onlyValue.html).toContain('>Value<')
  })

  it('renders tags in html and text when present, omits when empty/absent', () => {
    const tagged = renderAlertEmail({ ...base, tags: ['prod', 'urgent'] })
    expect(tagged.html).toContain('prod')
    expect(tagged.html).toContain('urgent')
    expect(tagged.text).toContain('Tags: prod, urgent')
    const untagged = renderAlertEmail({ ...base, tags: [] })
    expect(untagged.html).not.toContain('Tags</h3>')
    expect(untagged.text).not.toContain('Tags:')
  })

  it('renders metadata rows incl object JSON-stringified values', () => {
    const { html } = renderAlertEmail({ ...base, metadata: { server: 'prod-01', ctx: { a: 1 }, n: 42 } })
    expect(html).toContain('Additional Info')
    expect(html).toContain('prod-01')
    expect(html).toContain('{&quot;a&quot;:1}')
    expect(html).toContain('42')
    const empty = renderAlertEmail({ ...base, metadata: {} })
    expect(empty.html).not.toContain('Additional Info')
  })

  it('includes category/source/id/time details in both formats', () => {
    const { html, text } = renderAlertEmail(base)
    for (const s of ['performance', 'system-monitor', 'alert-tmpl-1']) {
      expect(html).toContain(s)
      expect(text).toContain(s)
    }
    expect(text).toContain('Category: performance')
    expect(text).toContain('Source: system-monitor')
    expect(text).toContain('Alert ID: alert-tmpl-1')
    // formatted with year from createdAt
    expect(text).toContain('2026')
    expect(html).toContain('2026')
  })

  it('text footer and separator present', () => {
    const { text } = renderAlertEmail(base)
    expect(text).toContain('='.repeat(50))
    expect(text).toContain('-'.repeat(50))
    expect(text).toContain('automated alert from 7zi System')
  })

  it('escapes single quote in html detail values', () => {
    const { html } = renderAlertEmail({ ...base, source: "o'brien" })
    expect(html).toContain('o&#039;brien')
    expect(html).not.toContain("o'brien")
  })

  it('renders message body in both html and text', () => {
    const { html, text } = renderAlertEmail({ ...base, message: 'disk almost full on node-9' })
    expect(html).toContain('disk almost full on node-9')
    expect(text).toContain('disk almost full on node-9')
  })

  it('currentValue 0 is rendered (not treated as missing) in text metric section gate', () => {
    // metric present + currentValue 0 -> text includes Current Value: 0
    const { text } = renderAlertEmail({ ...base, metric: 'errors', currentValue: 0, threshold: 5 })
    expect(text).toContain('Current Value: 0')
  })
})
