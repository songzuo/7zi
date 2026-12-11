/**
 * T652 — debug 工具覆盖补齐：LogAnalyzer / AlertIntegration /
 * DiagnosticEngine / ErrorClassifier。
 *
 * 全部用真实实现；日志引擎走 logAnalysis:false 避免控制台噪声，
 * fetch 用 vi.stubGlobal 注入桩（被测代码的真实 fetch 调用路径不变）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { LogAnalyzer } from '../LogAnalyzer'
import {
  AlertIntegrationManager,
  WebhookAlertHandler,
  SlackAlertHandler,
  type AlertHandler,
  type AlertIntegration,
} from '../AlertIntegration'
import { DiagnosticEngine } from '../DiagnosticEngine'
import { ErrorClassifier } from '../ErrorClassifier'
import type { LogEntry } from '../types'

const QUIET_ENGINE = () => new DiagnosticEngine({ logAnalysis: false })

function entry(
  level: LogEntry['level'],
  message: string,
  timestamp = '2026-12-09T10:00:00.000Z',
  meta?: Record<string, unknown>
): LogEntry {
  return { timestamp, level, message, meta }
}

function alertFixture(overrides: Partial<AlertIntegration> = {}): AlertIntegration {
  return {
    type: 'warning',
    title: 'RUNTIME: Error',
    message: 'boom',
    severity: 'high',
    timestamp: '2026-12-09T10:00:00.000Z',
    source: 'unit-test',
    metadata: {},
    ...overrides,
  }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ================================================================
// LogAnalyzer.analyzeLogs
// ================================================================

describe('T652 / LogAnalyzer', () => {
  it('空日志 → 计数全 0 且不崩', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogs([])
    expect(result.totalEntries).toBe(0)
    expect(result.errorCount).toBe(0)
    expect(result.topErrors).toEqual([])
    expect(result.recommendations).toEqual([])
  })

  it('仅 debug/info 条目不进入 topErrors', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogs([
      entry('debug', 'debug noise'),
      entry('info', 'hello'),
      entry('warn', 'careful'),
    ])
    expect(result.errorCount).toBe(0)
    expect(result.warningCount).toBe(1)
    expect(result.topErrors).toHaveLength(0)
    expect(result.errorCategories.size).toBe(0)
  })

  it('同消息错误聚合计数 + 首末时间', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogs([
      entry('error', 'db exploded', '2026-12-09T10:00:00.000Z'),
      entry('error', 'db exploded', '2026-12-09T10:05:00.000Z'),
      entry('error', 'db exploded', '2026-12-09T10:09:00.000Z'),
    ])
    expect(result.errorCount).toBe(3)
    expect(result.topErrors).toHaveLength(1)
    expect(result.topErrors[0].count).toBe(3)
    expect(result.topErrors[0].firstOccurrence).toBe('2026-12-09T10:00:00.000Z')
    expect(result.topErrors[0].lastOccurrence).toBe('2026-12-09T10:09:00.000Z')
  })

  it('meta.stack 首次采样保留，重复不覆盖', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogs([
      entry('error', 'stacked', '2026-12-09T10:00:00.000Z', { stack: 'at a (x.ts:1:1)' }),
      entry('error', 'stacked', '2026-12-09T10:01:00.000Z', { stack: 'at b (y.ts:2:2)' }),
    ])
    expect(result.topErrors[0].sampleStack).toBe('at a (x.ts:1:1)')
  })

  it('errorCategories 按类别/子类聚合', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogs([
      entry('error', "Cannot read property 'x' of null"),
      entry('error', "Cannot read property 'y' of null"),
    ])
    const nullRef = result.errorCategories.get('runtime/null-reference')
    expect(nullRef).toBe(2)
  })

  it('topErrors 至多 10 条', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const entries = Array.from({ length: 15 }, (_, i) =>
      entry('error', `unique failure ${i}`)
    )
    const result = await analyzer.analyzeLogs(entries)
    expect(result.topErrors.length).toBeLessThanOrEqual(10)
  })

  it('null-reference 错误触发可选链建议', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogs([entry('error', "Cannot read property 'x' of null")])
    expect(result.recommendations.some((r) => r.includes('可选链'))).toBe(true)
  })

  it('out-of-memory 触发内存建议；query-timeout 触发索引建议', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogs([
      entry('error', 'JavaScript heap out of memory'),
      entry('error', 'query execution timeout after 30s'),
    ])
    expect(result.recommendations.some((r) => r.includes('内存泄漏'))).toBe(true)
    expect(result.recommendations.some((r) => r.includes('索引'))).toBe(true)
  })

  it('高频错误生成 frequency 模式（高严重度）', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const entries = Array.from({ length: 6 }, () => entry('error', 'ETIMEDOUT upstream'))
    const result = await analyzer.analyzeLogs(entries)
    const pattern = result.patterns.find((p) => p.type === 'frequency')
    expect(pattern).toBeDefined()
    expect(pattern?.severity).toBe('high')
    expect(pattern?.occurrences).toBe(6)
  })

  it('连续错误生成 sequence 模式', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const entries = [
      entry('info', 'start'),
      ...Array.from({ length: 5 }, (_, i) => entry('error', `crash ${i}`)),
      entry('info', 'recovered'),
    ]
    const result = await analyzer.analyzeLogs(entries)
    const sequence = result.patterns.find((p) => p.type === 'sequence')
    expect(sequence).toBeDefined()
    expect(sequence?.occurrences).toBe(1)
  })

  it('analyzeLogFile 自定义 parser 透传 entries', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogFile('anything', () => [
      entry('error', 'parsed boom'),
      entry('info', 'parsed ok'),
    ])
    expect(result.totalEntries).toBe(2)
    expect(result.errorCount).toBe(1)
  })

  it('analyzeLogFile 默认解析器：[LEVEL] 行', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogFile(
      '[ERROR] something failed badly\n[INFO] hello world\n[WARN] careful now'
    )
    expect(result.totalEntries).toBe(3)
    expect(result.errorCount).toBe(1)
    expect(result.warningCount).toBe(1)
  })

  it('analyzeLogFile 默认解析器：带时间戳的错误行可提取时间', async () => {
    const analyzer = new LogAnalyzer(QUIET_ENGINE())
    const result = await analyzer.analyzeLogFile(
      '[ERROR] 2026-01-01T10:00:00 something broke'
    )
    expect(result.topErrors[0].firstOccurrence).toBe('2026-01-01T10:00:00')
    expect(result.topErrors[0].message).toContain('something broke')
  })
})

// ================================================================
// AlertIntegration
// ================================================================

describe('T652 / AlertIntegration', () => {
  it('registerHandler 多处理器按注册顺序触发且互不影响', async () => {
    const calls: string[] = []
    const manager = new AlertIntegrationManager(QUIET_ENGINE())
    const mk = (name: string): AlertHandler => ({
      name,
      handle: async () => {
        calls.push(name)
      },
    })
    manager.registerHandler(mk('first'))
    manager.registerHandler(mk('second'))
    await manager.triggerAlert(alertFixture())
    expect(calls).toEqual(['first', 'second'])
  })

  it('某个 handler 抛错不影响后续 handler', async () => {
    const calls: string[] = []
    const manager = new AlertIntegrationManager(QUIET_ENGINE())
    manager.registerHandler({
      name: 'broken',
      handle: async () => {
        throw new Error('handler exploded')
      },
    })
    manager.registerHandler({
      name: 'healthy',
      handle: async () => {
        calls.push('healthy')
      },
    })
    await expect(manager.triggerAlert(alertFixture())).resolves.toBeUndefined()
    expect(calls).toEqual(['healthy'])
    expect(console.error).toHaveBeenCalled()
  })

  it('createAlertFromDiagnostic：critical → type=error，非 critical → warning', async () => {
    const manager = new AlertIntegrationManager(QUIET_ENGINE())
    const critical = await QUIET_ENGINE().analyze(new Error('JavaScript heap out of memory'))
    const alert = manager.createAlertFromDiagnostic(critical, 'mem-svc')
    expect(alert.type).toBe('error')
    expect(alert.severity).toBe('critical')
    expect(alert.title).toContain('SYSTEM')
    expect(alert.metadata.category).toBe(critical.classification.category)

    const mild = await QUIET_ENGINE().analyze(new Error('warn-ish thing'))
    const mildAlert = manager.createAlertFromDiagnostic(mild, 'misc-svc')
    if (mild.classification.severity !== 'critical') {
      expect(mildAlert.type).toBe('warning')
    }
  })

  it('handleError 返回告警并触发已注册处理器', async () => {
    const seen: AlertIntegration[] = []
    const manager = new AlertIntegrationManager(QUIET_ENGINE())
    manager.registerHandler({
      name: 'spy',
      handle: async (alert) => {
        seen.push(alert)
      },
    })
    const alert = await manager.handleError(new Error("Cannot read property 'x' of null"), 'api-svc')
    expect(alert.source).toBe('api-svc')
    expect(alert.message).toContain('null')
    expect(seen).toHaveLength(1)
    expect(seen[0].title).toBe(alert.title)
  })

  it('WebhookAlertHandler 以 POST JSON 推送且失败吞错', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }) as Response)
    vi.stubGlobal('fetch', fetchMock)
    const handler = new WebhookAlertHandler('https://hooks.example.com/alert')
    await handler.handle(alertFixture({ title: 'T', message: 'M' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://hooks.example.com/alert')
    expect(init.method).toBe('POST')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body.title).toBe('T')
    expect(body.message).toBe('M')

    fetchMock.mockRejectedValueOnce(new Error('network down'))
    await expect(handler.handle(alertFixture())).resolves.toBeUndefined()
  })

  it('SlackAlertHandler 按 severity 选颜色且失败不抛出', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }) as Response)
    vi.stubGlobal('fetch', fetchMock)
    const handler = new SlackAlertHandler('https://hooks.slack.com/services/x')
    await handler.handle(alertFixture({ severity: 'medium', title: 'S', message: 'M' }))
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const payload = JSON.parse(String(init.body)) as {
      attachments: Array<{ color: string; title: string }>
    }
    expect(payload.attachments[0].color).toBe('#FFFF00')
    expect(payload.attachments[0].title).toBe('S')

    fetchMock.mockRejectedValueOnce(new Error('down'))
    await expect(handler.handle(alertFixture())).resolves.toBeUndefined()
  })
})

// ================================================================
// DiagnosticEngine / ErrorClassifier
// ================================================================

describe('T652 / DiagnosticEngine', () => {
  it('analyzeBatch 空数组 → 空结果；混合 Error/string 保序', async () => {
    const engine = QUIET_ENGINE()
    expect(await engine.analyzeBatch([])).toEqual([])
    const reports = await engine.analyzeBatch([
      new Error("Cannot read property 'x' of null"),
      'myVar is not defined',
    ])
    expect(reports).toHaveLength(2)
    expect(reports[0].classification.subtype).toBe('null-reference')
    expect(reports[1].classification.subtype).toBe('undefined-reference')
  })

  it('maxFixSuggestions=1 截断建议数', async () => {
    const engine = new DiagnosticEngine({ maxFixSuggestions: 1, logAnalysis: false })
    const report = await engine.analyze(new Error("Cannot read property 'x' of null"))
    expect(report.fixSuggestions.length).toBeLessThanOrEqual(1)
  })

  it('classify/analyzeStack 快捷方法与 classify 函数一致', () => {
    const engine = QUIET_ENGINE()
    const error = new Error('ETIMEDOUT: Connection timeout')
    expect(engine.classify(error).category).toBe('network')
    const stack = engine.analyzeStack(error)
    expect(stack.frames.length).toBeGreaterThan(0)
    expect(stack.rootFrame).not.toBeNull()
  })

  it('字符串输入错误被包装为 Error 并保留 message', async () => {
    const report = await QUIET_ENGINE().analyze('plain string failure')
    expect(report.error.message).toBe('plain string failure')
    expect(report.error.name).toBe('Error')
  })
})

describe('T652 / ErrorClassifier', () => {
  it('classifyBatch 保序映射且空数组回空', () => {
    const classifier = new ErrorClassifier()
    expect(classifier.classifyBatch([])).toEqual([])
    const results = classifier.classifyBatch([
      new SyntaxError('Unexpected token }'),
      'ETIMEDOUT: Connection timeout',
    ])
    expect(results).toHaveLength(2)
    expect(results[0].category).toBe('syntax')
    expect(results[1].category).toBe('network')
  })

  it('getCategorySeverity 全类别映射', () => {
    const classifier = new ErrorClassifier()
    expect(classifier.getCategorySeverity('system')).toBe('critical')
    expect(classifier.getCategorySeverity('validation')).toBe('low')
    expect(classifier.getCategorySeverity('network')).toBe('medium')
    expect(classifier.getCategorySeverity('resource')).toBe('medium')
    expect(classifier.getCategorySeverity('unknown')).toBe('medium')
    expect(classifier.getCategorySeverity('syntax')).toBe('high')
  })

  it('空消息 → unknown + unclassified 标签', () => {
    const classifier = new ErrorClassifier()
    const classification = classifier.classify('')
    expect(classification.category).toBe('unknown')
    expect(classification.tags).toContain('unclassified')
    expect(classification.confidence).toBe(0.3)
  })

  it('带 code 的 Node 错误参与分类（ENOENT）', () => {
    const classifier = new ErrorClassifier()
    const error = Object.assign(new Error("ENOENT: no such file or directory, open 'x'"), {
      code: 'ENOENT',
    })
    const classification = classifier.classify(error)
    expect(classification.category).not.toBe('unknown')
    expect(classification.confidence).toBeGreaterThan(0)
  })
})
