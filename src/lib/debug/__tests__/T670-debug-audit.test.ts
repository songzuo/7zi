/**
 * T670 — debug 补测（新文件，只新增不改既有断言）
 * 覆盖此前未测分支：LogAnalyzer 数据库超时建议、频率模式 high 档、
 * 默认解析器未知 LEVEL 归一为 info、空行跳过、AlertIntegrationManager 多 handler
 * 隔离（一个抛错不影响下一个）、Slack high/medium 颜色、Webhook 收到非 2xx 仍吞错、
 * getSourceContext NaN 行号、DEFAULT_DEBUG_CONFIG 形状、diagnose 字符串入参。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { LogAnalyzer } from '../LogAnalyzer'
import {
  AlertIntegrationManager,
  SlackAlertHandler,
  WebhookAlertHandler,
  type AlertIntegration,
  type AlertHandler,
} from '../AlertIntegration'
import { DiagnosticEngine, diagnose } from '../DiagnosticEngine'
import { getSourceContext } from '../StackAnalyzer'
import { DEFAULT_DEBUG_CONFIG } from '../types'
import type { LogEntry } from '../types'

const QUIET_ENGINE = () => new DiagnosticEngine()
const mk = (level: LogEntry['level'], message: string, ts = '2026-01-01T00:00:00.000Z'): LogEntry =>
  ({ timestamp: ts, level, message })
const mkAlert = (severity: AlertIntegration['severity']): AlertIntegration => ({
  type: 'warning', title: 't', message: 'm', severity,
  timestamp: '2026-01-01T00:00:00.000Z', source: 'svc', metadata: {},
})

describe('T670 LogAnalyzer 未覆盖分支', () => {
  it('database/query-timeout 建议含索引提示', async () => {
    const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogs([
      mk('error', 'Query execution timeout after 30000ms while waiting for database lock'),
    ])
    expect(r.errorCategories.get('database/query-timeout')).toBe(1)
    expect(r.recommendations.join('')).toContain('索引')
  })
  it('频率模式 5 次同错误 → severity high', async () => {
    const entries = Array.from({ length: 5 }, () => mk('error', 'repeated boom failure'))
    const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogs(entries)
    const freq = r.patterns.find(p => p.type === 'frequency')
    expect(freq?.severity).toBe('high')
    expect(freq?.severity).not.toBe('critical')
  })
  it('频率模式 3 次同错误 → severity medium', async () => {
    const entries = Array.from({ length: 3 }, () => mk('error', 'mid boom failure'))
    const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogs(entries)
    const freq = r.patterns.find(p => p.type === 'frequency')
    expect(freq?.severity).toBe('medium')
  })
  it('序列模式 >=10 连续错误 → severity critical', async () => {
    const entries = Array.from({ length: 10 }, (_, i) => mk('error', `burst-${i} failed`))
    const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogs(entries)
    const seq = r.patterns.find(p => p.type === 'sequence')
    expect(seq?.severity).toBe('critical')
  })
  it('默认解析器：未知 LEVEL 归一为 info', async () => {
    const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogFile('[TRACE] hello there')
    expect(r.totalEntries).toBe(1)
    expect(r.errorCount).toBe(0)
    expect(r.warningCount).toBe(0)
  })
  it('默认解析器：纯空行内容 → 0 条目', async () => {
    const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogFile('\n\n   \n')
    expect(r.totalEntries).toBe(0)
  })
  it('默认解析器：无时间戳行时间戳由当前时间生成（ISO 形状）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'))
    try {
      const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogFile('[ERROR] timeless boom')
      expect(r.topErrors[0].firstOccurrence).toBe('2026-06-01T12:00:00.000Z')
    } finally {
      vi.useRealTimers()
    }
  })
  it('recommendations 含高频提示行', async () => {
    const entries = Array.from({ length: 3 }, () => mk('error', "Cannot read property 'x' of null"))
    const r = await new LogAnalyzer(QUIET_ENGINE()).analyzeLogs(entries)
    expect(r.recommendations.join('')).toContain('高频错误需要优先处理')
  })
})

describe('T670 AlertIntegration 未覆盖分支', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('triggerAlert：首个 handler 抛错不阻断第二个 handler', async () => {
    const mgr = new AlertIntegrationManager(new DiagnosticEngine())
    const bad: AlertHandler = { name: 'bad', handle: vi.fn(async () => { throw new Error('down') }) }
    const good: AlertHandler = { name: 'good', handle: vi.fn(async () => {}) }
    mgr.registerHandler(bad)
    mgr.registerHandler(good)
    await mgr.triggerAlert(mkAlert('high'))
    expect(good.handle).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('bad'), expect.any(Error))
  })
  it('SlackAlertHandler high → 橙色 #FFA500', async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    await new SlackAlertHandler('https://hooks.slack.com/x').handle(mkAlert('high'))
    const payload = JSON.parse((fetchMock.mock.calls[0]![1] as unknown as RequestInit).body as string)
    expect(payload.attachments[0].color).toBe('#FFA500')
  })
  it('SlackAlertHandler medium → 黄色 #FFFF00', async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    await new SlackAlertHandler('https://hooks.slack.com/x').handle(mkAlert('medium'))
    const payload = JSON.parse((fetchMock.mock.calls[0]![1] as unknown as RequestInit).body as string)
    expect(payload.attachments[0].color).toBe('#FFFF00')
  })
  it('WebhookAlertHandler fetch 返回非 2xx 不抛错（仅 catch 网络异常）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('err', { status: 500 })))
    await expect(new WebhookAlertHandler('https://h.example/x').handle(mkAlert('low'))).resolves.toBeUndefined()
  })
})

describe('T670 工具函数与默认配置', () => {
  it('getSourceContext NaN 行号 → null', async () => {
    expect(await getSourceContext(__filename, Number.NaN)).toBeNull()
  })
  it('getSourceContext Infinity 行号 → null', async () => {
    expect(await getSourceContext(__filename, Number.POSITIVE_INFINITY)).toBeNull()
  })
  it('getSourceContext 最后一行 after 为空、before 含前行', async () => {
    const fs = await import('fs/promises')
    const total = (await fs.readFile(__filename, 'utf-8')).split('\n').length
    const ctx = await getSourceContext(__filename, total, 2, 2)
    expect(ctx).not.toBeNull()
    expect(ctx!.after).toHaveLength(0)
    expect(ctx!.before.length).toBeGreaterThan(0)
  })
  it('DEFAULT_DEBUG_CONFIG 形状与类型约束', () => {
    expect(DEFAULT_DEBUG_CONFIG.maxStackFrames).toBeGreaterThan(0)
    expect(DEFAULT_DEBUG_CONFIG.minConfidence).toBeGreaterThanOrEqual(0)
    expect(DEFAULT_DEBUG_CONFIG.minConfidence).toBeLessThanOrEqual(1)
    expect(typeof DEFAULT_DEBUG_CONFIG.enableSourceContext).toBe('boolean')
  })
  it('diagnose 接受字符串入参并产出报告', async () => {
    const report = await diagnose('ETIMEDOUT: Connection timeout')
    expect(report.classification.category).toBe('network')
    expect(report.error.message).toContain('ETIMEDOUT')
  })
  it('diagnose 接受 Error 入参', async () => {
    const report = await diagnose(new Error("Cannot read property 'x' of null"))
    expect(report.classification.subtype).toBe('null-reference')
  })
})
