/**
 * T715 — src/lib/utils/formatting/** 覆盖测试
 *
 * 覆盖范围：
 * - 级别映射：getLevelEmoji / getSlackLevelEmoji / getLevelColor（含未知级别回退）
 * - 时间格式化：formatTimestamp / formatTime
 * - 四种输出格式：formatTextAlert / formatSlackAlert / formatEmailAlert / formatMarkdownAlert
 * - 选项开关：includeTimestamp / includeMetadata / includeMetric / includeId / shortFormat / mention
 *
 * 只 mock 外部边界：不 mock 域内任何逻辑；无网络/DB/时间依赖（仅用固定时间戳 + Intl 真实调用）。
 */

import { describe, it, expect } from 'vitest'
import MessageFormatter, {
  getLevelEmoji,
  getSlackLevelEmoji,
  getLevelColor,
  formatTimestamp,
  formatTime,
  formatTextAlert,
  formatSlackAlert,
  formatEmailAlert,
  formatMarkdownAlert,
  type AlertData,
  type AlertLevel,
} from '../message-formatter'

// 固定时间戳：2023-11-15T06:13:20Z（避免依赖当前时间）
const CREATED_AT = 1700000000000

function makeAlert(overrides: Partial<AlertData> = {}): AlertData {
  return {
    id: 'alert-001',
    title: 'High CPU Usage',
    message: 'CPU usage exceeded 90% on server-1',
    level: 'warning',
    category: 'performance',
    status: 'active',
    source: 'server-1',
    metric: 'cpu_usage',
    currentValue: 95,
    threshold: 90,
    metadata: { host: 'server-1', region: 'cn-east' },
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT + 60000,
    occurrenceCount: 3,
    tags: ['cpu', 'perf'],
    ...overrides,
  }
}

describe('T715 formatting — 级别映射', () => {
  it('getLevelEmoji 对四个标准级别返回各自图标', () => {
    expect(getLevelEmoji('info')).toBe('ℹ️')
    expect(getLevelEmoji('warning')).toBe('⚠️')
    expect(getLevelEmoji('error')).toBe('❌')
    expect(getLevelEmoji('critical')).toBe('🚨')
  })

  it('getLevelEmoji 对未知级别回退为 warning 图标', () => {
    expect(getLevelEmoji('bogus' as AlertLevel)).toBe('⚠️')
  })

  it('getSlackLevelEmoji 对四个标准级别返回 Slack 短代码', () => {
    expect(getSlackLevelEmoji('info')).toBe(':information_source:')
    expect(getSlackLevelEmoji('warning')).toBe(':warning:')
    expect(getSlackLevelEmoji('error')).toBe(':x:')
    expect(getSlackLevelEmoji('critical')).toBe(':rotating_light:')
  })

  it('getSlackLevelEmoji 对未知级别回退为 :warning:', () => {
    expect(getSlackLevelEmoji('nope' as AlertLevel)).toBe(':warning:')
  })

  it('getLevelColor 返回按级别区分的十六进制色值', () => {
    expect(getLevelColor('info')).toBe('#3b82f6')
    expect(getLevelColor('warning')).toBe('#f59e0b')
    expect(getLevelColor('error')).toBe('#ef4444')
    expect(getLevelColor('critical')).toBe('#dc2626')
  })

  it('getLevelColor 对未知级别回退为灰色', () => {
    expect(getLevelColor('unknown' as AlertLevel)).toBe('#6b7280')
  })
})

describe('T715 formatting — 时间格式化', () => {
  it('formatTimestamp 默认 en-US locale 输出包含年月日时分秒', () => {
    const out = formatTimestamp(CREATED_AT)
    expect(out).toContain('2023')
    expect(out).toContain('11')
    expect(out).toMatch(/\d{1,2}:\d{2}:\d{2}/)
  })

  it('formatTimestamp 支持传入 locale 且不同 locale 结果不同', () => {
    const en = formatTimestamp(CREATED_AT, 'en-US')
    const zh = formatTimestamp(CREATED_AT, 'zh-CN')
    expect(en).not.toBe(zh)
    expect(zh).toContain('2023')
  })

  it('formatTimestamp 对 epoch 0 不抛错', () => {
    expect(() => formatTimestamp(0)).not.toThrow()
    expect(formatTimestamp(0)).toContain('1970')
  })

  it('formatTime 只输出时分秒', () => {
    const out = formatTime(CREATED_AT)
    expect(out).toMatch(/^\d{2}:\d{2}:\d{2}/)
    expect(out).not.toContain('2023')
  })
})

describe('T715 formatting — 纯文本输出', () => {
  it('formatTextAlert 默认包含标题/级别/类别/来源/状态/时间/消息', () => {
    const out = formatTextAlert(makeAlert())
    expect(out.startsWith('⚠️ High CPU Usage')).toBe(true)
    expect(out).toContain('Level: WARNING')
    expect(out).toContain('Category: performance')
    expect(out).toContain('Source: server-1')
    expect(out).toContain('Status: active')
    expect(out).toContain('Time: ')
    expect(out).toContain('CPU usage exceeded 90% on server-1')
  })

  it('formatTextAlert 在 occurrenceCount>1 时输出 Occurrences', () => {
    expect(formatTextAlert(makeAlert({ occurrenceCount: 5 }))).toContain('Occurrences: 5')
  })

  it('formatTextAlert 在 occurrenceCount<=1 时不输出 Occurrences', () => {
    expect(formatTextAlert(makeAlert({ occurrenceCount: 1 }))).not.toContain('Occurrences:')
    expect(formatTextAlert(makeAlert({ occurrenceCount: 0 }))).not.toContain('Occurrences:')
  })

  it('formatTextAlert 默认输出 metric 三行', () => {
    const out = formatTextAlert(makeAlert())
    expect(out).toContain('Metric: cpu_usage')
    expect(out).toContain('Current Value: 95')
    expect(out).toContain('Threshold: 90')
  })

  it('formatTextAlert includeMetric=false 时不输出 metric', () => {
    const out = formatTextAlert(makeAlert(), { includeMetric: false })
    expect(out).not.toContain('Metric: cpu_usage')
    expect(out).not.toContain('Current Value:')
  })

  it('formatTextAlert 缺 currentValue/threshold 时不输出 metric', () => {
    const out = formatTextAlert(makeAlert({ currentValue: undefined }))
    expect(out).not.toContain('Current Value:')
    const out2 = formatTextAlert(makeAlert({ threshold: undefined }))
    expect(out2).not.toContain('Threshold:')
  })

  it('formatTextAlert includeTimestamp=false 时不输出 Time 行', () => {
    const out = formatTextAlert(makeAlert(), { includeTimestamp: false })
    expect(out).not.toContain('Time: ')
  })

  it('formatTextAlert 默认不输出 metadata', () => {
    expect(formatTextAlert(makeAlert())).not.toContain('Metadata:')
  })

  it('formatTextAlert includeMetadata=true 时输出键值化 metadata', () => {
    const out = formatTextAlert(makeAlert(), { includeMetadata: true })
    expect(out).toContain('Metadata:')
    expect(out).toContain('  host: "server-1"')
    expect(out).toContain('  region: "cn-east"')
  })

  it('formatTextAlert metadata 为空对象时不输出 metadata 段', () => {
    const out = formatTextAlert(makeAlert({ metadata: {} }), { includeMetadata: true })
    expect(out).not.toContain('Metadata:')
  })

  it('formatTextAlert includeId=true 时输出 Alert ID', () => {
    const out = formatTextAlert(makeAlert(), { includeId: true })
    expect(out).toContain('Alert ID: alert-001')
  })

  it('formatTextAlert 默认不输出 Alert ID', () => {
    expect(formatTextAlert(makeAlert())).not.toContain('Alert ID:')
  })

  it('formatTextAlert shortFormat=true 时只保留标题与消息', () => {
    const out = formatTextAlert(makeAlert(), { shortFormat: true })
    expect(out).toBe('⚠️ High CPU Usage\n\nCPU usage exceeded 90% on server-1')
    expect(out).not.toContain('Level:')
    expect(out).not.toContain('Time: ')
  })
})

describe('T715 formatting — Slack 输出', () => {
  it('formatSlackAlert 生成 text 与单个 attachment', () => {
    const res = formatSlackAlert(makeAlert())
    expect(res.attachments).toHaveLength(1)
    expect(res.text).toBe(':warning: *High CPU Usage*')
  })

  it('formatSlackAlert mention 前置到 text', () => {
    const res = formatSlackAlert(makeAlert(), { mention: '@oncall' })
    expect(res.text).toBe('@oncall :warning: *High CPU Usage*')
  })

  it('formatSlackAlert attachment 颜色随级别变化', () => {
    expect(formatSlackAlert(makeAlert({ level: 'critical' })).attachments[0].color).toBe('#dc2626')
    expect(formatSlackAlert(makeAlert({ level: 'info' })).attachments[0].color).toBe('#3b82f6')
  })

  it('formatSlackAlert attachment title 为告警消息', () => {
    expect(formatSlackAlert(makeAlert()).attachments[0].title).toBe(
      'CPU usage exceeded 90% on server-1'
    )
  })

  it('formatSlackAlert 默认在 attachment.text 输出 metric', () => {
    const text = formatSlackAlert(makeAlert()).attachments[0].text
    expect(text).toContain('*Metric:* cpu_usage')
    expect(text).toContain('*Current:* 95')
    expect(text).toContain('*Threshold:* 90')
  })

  it('formatSlackAlert includeMetric=false 时 attachment.text 为空', () => {
    expect(formatSlackAlert(makeAlert(), { includeMetric: false }).attachments[0].text).toBe('')
  })

  it('formatSlackAlert 缺 metric 数据时 attachment.text 为空', () => {
    expect(formatSlackAlert(makeAlert({ metric: undefined })).attachments[0].text).toBe('')
  })

  it('formatSlackAlert fields 包含 Severity/Category/Source/Status/Time', () => {
    const fields = formatSlackAlert(makeAlert()).attachments[0].fields
    const titles = fields.map((f) => f.title)
    expect(titles).toEqual(
      expect.arrayContaining(['Severity', 'Category', 'Source', 'Status', 'Time'])
    )
    expect(fields.find((f) => f.title === 'Severity')?.value).toBe('*WARNING*')
    expect(fields.find((f) => f.title === 'Status')?.value).toBe('*active*')
  })

  it('formatSlackAlert occurrenceCount>1 时增加 Occurrences field', () => {
    const fields = formatSlackAlert(makeAlert({ occurrenceCount: 4 })).attachments[0].fields
    const occ = fields.find((f) => f.title === 'Occurrences')
    expect(occ?.value).toBe('4')
    expect(occ?.short).toBe(true)
  })

  it('formatSlackAlert occurrenceCount<=1 时不增加 Occurrences field', () => {
    const fields = formatSlackAlert(makeAlert({ occurrenceCount: 1 })).attachments[0].fields
    expect(fields.find((f) => f.title === 'Occurrences')).toBeUndefined()
  })

  it('formatSlackAlert Time field 使用 Slack 日期宏且带 fallback 文本', () => {
    const timeField = formatSlackAlert(makeAlert()).attachments[0].fields.find(
      (f) => f.title === 'Time'
    )
    expect(timeField?.value).toContain(`<!date^${Math.floor(CREATED_AT / 1000)}^`)
    expect(timeField?.value).toContain('{date_num} {time_secs}')
    expect(timeField?.short).toBe(false)
  })

  it('formatSlackAlert ts 为秒级时间戳', () => {
    expect(formatSlackAlert(makeAlert()).attachments[0].ts).toBe(Math.floor(CREATED_AT / 1000))
  })

  it('formatSlackAlert includeMetadata=true 时输出 Metadata field（含 JSON 代码块）', () => {
    const fields = formatSlackAlert(makeAlert(), { includeMetadata: true }).attachments[0].fields
    const meta = fields.find((f) => f.title === 'Metadata')
    expect(meta?.value.startsWith('```')).toBe(true)
    expect(meta?.value).toContain('"host": "server-1"')
  })

  it('formatSlackAlert 默认不输出 Metadata field', () => {
    const fields = formatSlackAlert(makeAlert()).attachments[0].fields
    expect(fields.find((f) => f.title === 'Metadata')).toBeUndefined()
  })

  it('formatSlackAlert footer 与 mrkdwn_in 固定', () => {
    const att = formatSlackAlert(makeAlert()).attachments[0]
    expect(att.footer).toBe('Performance Alerting System')
    expect(att.mrkdwn_in).toEqual(['title', 'text', 'fields'])
  })
})

describe('T715 formatting — 邮件输出', () => {
  it('formatEmailAlert subject 含图标、级别与标题', () => {
    expect(formatEmailAlert(makeAlert()).subject).toBe('⚠️ [WARNING] High CPU Usage')
  })

  it('formatEmailAlert subject 随级别变化', () => {
    expect(formatEmailAlert(makeAlert({ level: 'critical' })).subject).toBe(
      '🚨 [CRITICAL] High CPU Usage'
    )
  })

  it('formatEmailAlert text 部分强制包含时间与 Alert ID', () => {
    const { text } = formatEmailAlert(makeAlert())
    expect(text).toContain('Time: ')
    expect(text).toContain('Alert ID: alert-001')
  })

  it('formatEmailAlert text 部分可关闭 metric', () => {
    const { text } = formatEmailAlert(makeAlert(), { includeMetric: false })
    expect(text).not.toContain('Metric: cpu_usage')
  })

  it('formatEmailAlert text 部分可开启 metadata', () => {
    const { text } = formatEmailAlert(makeAlert(), { includeMetadata: true })
    expect(text).toContain('Metadata:')
  })

  it('formatEmailAlert html 含 doctype、级别样式类与标题', () => {
    const { html } = formatEmailAlert(makeAlert())
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain('class="header level-warning"')
    expect(html).toContain('High CPU Usage')
    expect(html).toContain('Performance Alerting System')
  })

  it('formatEmailAlert html 级别样式类随 level 变化', () => {
    expect(formatEmailAlert(makeAlert({ level: 'error' })).html).toContain(
      'class="header level-error"'
    )
    expect(formatEmailAlert(makeAlert({ level: 'info' })).html).toContain(
      'class="header level-info"'
    )
  })

  it('formatEmailAlert html 默认输出 metric 区块', () => {
    const { html } = formatEmailAlert(makeAlert())
    expect(html).toContain('class="metric metric-warning"')
    expect(html).toContain('cpu_usage')
  })

  it('formatEmailAlert html includeMetric=false 时不输出 metric 区块', () => {
    const { html } = formatEmailAlert(makeAlert(), { includeMetric: false })
    expect(html).not.toContain('class="metric metric-warning"')
  })

  it('formatEmailAlert html includeMetadata=true 时输出 metadata JSON 块', () => {
    const { html } = formatEmailAlert(makeAlert(), { includeMetadata: true })
    expect(html).toContain('"host": "server-1"')
  })

  it('formatEmailAlert html 默认不含 metadata 块', () => {
    const { html } = formatEmailAlert(makeAlert())
    expect(html).not.toContain('"host": "server-1"')
  })

  it('formatEmailAlert html footer 始终包含 Alert ID', () => {
    expect(formatEmailAlert(makeAlert()).html).toContain('Alert ID: alert-001')
  })

  it('formatEmailAlert html 包含严重级别/来源/时间/状态字段', () => {
    const { html } = formatEmailAlert(makeAlert())
    expect(html).toContain('Severity')
    expect(html).toContain('server-1')
    expect(html).toContain('2023')
    expect(html).toContain('active')
  })
})

describe('T715 formatting — Markdown 输出', () => {
  it('formatMarkdownAlert 以三级标题加图标开头', () => {
    expect(formatMarkdownAlert(makeAlert()).startsWith('### ⚠️ High CPU Usage')).toBe(true)
  })

  it('formatMarkdownAlert 输出基础表格行', () => {
    const md = formatMarkdownAlert(makeAlert())
    expect(md).toContain('| Field | Value |')
    expect(md).toContain('| Severity | **WARNING** |')
    expect(md).toContain('| Category | performance |')
    expect(md).toContain('| Source | server-1 |')
    expect(md).toContain('| Status | **active** |')
    expect(md).toContain('| Occurrences | 3 |')
  })

  it('formatMarkdownAlert includeTimestamp=false 时无 Time 行', () => {
    const md = formatMarkdownAlert(makeAlert(), { includeTimestamp: false })
    expect(md).not.toContain('| Time |')
  })

  it('formatMarkdownAlert 默认包含 Time 行', () => {
    expect(formatMarkdownAlert(makeAlert())).toContain('| Time |')
  })

  it('formatMarkdownAlert includeMetric=false 时无 metric 行', () => {
    const md = formatMarkdownAlert(makeAlert(), { includeMetric: false })
    expect(md).not.toContain('| Metric |')
    expect(md).not.toContain('| Current Value |')
    expect(md).not.toContain('| Threshold |')
  })

  it('formatMarkdownAlert 默认输出 metric 行', () => {
    const md = formatMarkdownAlert(makeAlert())
    expect(md).toContain('| Metric | cpu_usage |')
    expect(md).toContain('| Current Value | 95 |')
    expect(md).toContain('| Threshold | 90 |')
  })

  it('formatMarkdownAlert includeId=false 时无 Alert ID 行', () => {
    const md = formatMarkdownAlert(makeAlert(), { includeId: false })
    expect(md).not.toContain('| Alert ID |')
  })

  it('formatMarkdownAlert 默认输出 Alert ID 行（反引号包裹）', () => {
    expect(formatMarkdownAlert(makeAlert())).toContain('| Alert ID | `alert-001` |')
  })

  it('formatMarkdownAlert 包含 Message 段落', () => {
    const md = formatMarkdownAlert(makeAlert())
    expect(md).toContain('**Message:**')
    expect(md).toContain('CPU usage exceeded 90% on server-1')
  })

  it('formatMarkdownAlert 默认输出 metadata JSON 代码块', () => {
    const md = formatMarkdownAlert(makeAlert())
    expect(md).toContain('**Metadata:**')
    expect(md).toContain('```json')
    expect(md).toContain('"region": "cn-east"')
  })

  it('formatMarkdownAlert includeMetadata=false 时不输出 metadata 块', () => {
    const md = formatMarkdownAlert(makeAlert(), { includeMetadata: false })
    expect(md).not.toContain('**Metadata:**')
  })

  it('formatMarkdownAlert metadata 为空对象时不输出 metadata 块', () => {
    const md = formatMarkdownAlert(makeAlert({ metadata: {} }))
    expect(md).not.toContain('**Metadata:**')
  })
})

describe('T715 formatting — 默认导出聚合', () => {
  it('默认导出对象暴露全部 9 个格式化函数', () => {
    const keys = [
      'getLevelEmoji',
      'getSlackLevelEmoji',
      'getLevelColor',
      'formatTimestamp',
      'formatTime',
      'formatTextAlert',
      'formatSlackAlert',
      'formatEmailAlert',
      'formatMarkdownAlert',
    ]
    for (const k of keys) {
      expect(typeof (MessageFormatter as unknown as Record<string, unknown>)[k]).toBe('function')
    }
  })

  it('默认导出的 formatTextAlert 与具名导出一致', () => {
    const alert = makeAlert()
    expect(MessageFormatter.formatTextAlert(alert)).toBe(formatTextAlert(alert))
  })
})
