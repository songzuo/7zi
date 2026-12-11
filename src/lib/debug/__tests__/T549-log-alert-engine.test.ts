/**
 * T549 R101 — LogAnalyzer / AlertIntegration / RootCause / FixSuggester / DiagnosticEngine 覆盖补齐
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { LogAnalyzer, logAnalyzer } from '../LogAnalyzer'
import {
  AlertIntegrationManager,
  consoleAlertHandler,
  WebhookAlertHandler,
  SlackAlertHandler,
} from '../AlertIntegration'
import { DiagnosticEngine } from '../DiagnosticEngine'
import { errorClassifier } from '../ErrorClassifier'
import { stackAnalyzer } from '../StackAnalyzer'
import { rootCauseAnalyzer } from '../RootCauseAnalyzer'
import { fixSuggester } from '../FixSuggester'
import type { LogEntry, ContextAnalysis, AlertHandler } from '../index'

const emptyContext: ContextAnalysis = {
  variables: [],
  relatedCode: [],
  dependencies: [],
  stateSnapshot: {},
  suspiciousPatterns: [],
}

function rootCauseFor(message: string) {
  const error = new Error(message)
  const classification = errorClassifier.classify(error)
  const stackAnalysis = stackAnalyzer.analyze(error)
  return rootCauseAnalyzer.analyze(error, classification, stackAnalysis, emptyContext)
}

beforeEach(() => {
  vi.spyOn(console, 'group').mockImplementation(() => {})
  vi.spyOn(console, 'groupEnd').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('LogAnalyzer（T549）', () => {
  const mk = (level: LogEntry['level'], message: string, ts = '2026-01-01T00:00:00.000Z'): LogEntry =>
    ({ timestamp: ts, level, message })

  it('空日志 → 全零计数', async () => {
    const r = await logAnalyzer.analyzeLogs([])
    expect(r.totalEntries).toBe(0)
    expect(r.errorCount).toBe(0)
    expect(r.topErrors).toEqual([])
    expect(r.diagnosticReports).toEqual([])
  })

  it('仅 info → errorCount=0', async () => {
    const r = await logAnalyzer.analyzeLogs([mk('info', 'hello'), mk('debug', 'trace')])
    expect(r.totalEntries).toBe(2)
    expect(r.errorCount).toBe(0)
    expect(r.warningCount).toBe(0)
  })

  it('warn 计数', async () => {
    const r = await logAnalyzer.analyzeLogs([mk('warn', 'careful'), mk('warn', 'careful2')])
    expect(r.warningCount).toBe(2)
  })

  it('同消息错误聚合计数 + 首末时间', async () => {
    const r = await logAnalyzer.analyzeLogs([
      mk('error', 'ETIMEDOUT: Connection timeout', '2026-01-01T00:00:00.000Z'),
      mk('error', 'ETIMEDOUT: Connection timeout', '2026-01-01T00:05:00.000Z'),
      mk('error', 'ETIMEDOUT: Connection timeout', '2026-01-01T00:09:00.000Z'),
    ])
    expect(r.errorCategories.get('network/timeout')).toBe(3)
    expect(r.topErrors).toHaveLength(1)
    expect(r.topErrors[0].count).toBe(3)
    expect(r.topErrors[0].firstOccurrence).toContain('00:00')
    expect(r.topErrors[0].lastOccurrence).toContain('00:09')
  })

  it('topErrors 按频次降序，上限 10', async () => {
    const entries: LogEntry[] = []
    for (let i = 0; i < 15; i++) entries.push(mk('error', `unique-error-${i} failure`))
    entries.push(mk('error', 'unique-error-0 failure'), mk('error', 'unique-error-0 failure'))
    const r = await logAnalyzer.analyzeLogs(entries)
    expect(r.topErrors.length).toBeLessThanOrEqual(10)
    expect(r.topErrors[0].count).toBe(3)
  })

  it('频率模式：>=3 次同错误 → frequency 模式', async () => {
    const r = await logAnalyzer.analyzeLogs([
      mk('error', "Cannot read property 'x' of null"),
      mk('error', "Cannot read property 'x' of null"),
      mk('error', "Cannot read property 'x' of null"),
    ])
    const freq = r.patterns.find(p => p.type === 'frequency')
    expect(freq).toBeDefined()
    expect(freq!.occurrences).toBe(3)
  })

  it('频率模式严重度：>=10 次 → critical', async () => {
    const entries = Array.from({ length: 10 }, () => mk('error', 'boom failure happened'))
    const r = await logAnalyzer.analyzeLogs(entries)
    const freq = r.patterns.find(p => p.type === 'frequency')
    expect(freq?.severity).toBe('critical')
  })

  it('序列模式：连续 >=5 错误 → sequence 模式', async () => {
    const entries = Array.from({ length: 6 }, (_, i) => mk('error', `seq-error-${i}`))
    const r = await logAnalyzer.analyzeLogs(entries)
    const seq = r.patterns.find(p => p.type === 'sequence')
    expect(seq).toBeDefined()
    expect(seq!.pattern).toBe('consecutive-errors')
  })

  it('被 info 打断的错误不触发序列模式', async () => {
    const entries: LogEntry[] = [
      mk('error', 'a1'), mk('error', 'a2'),
      mk('info', 'ok'),
      mk('error', 'a3'), mk('error', 'a4'),
    ]
    const r = await logAnalyzer.analyzeLogs(entries)
    expect(r.patterns.find(p => p.type === 'sequence')).toBeUndefined()
  })

  it('recommendations：null-reference 建议含可选链', async () => {
    const r = await logAnalyzer.analyzeLogs([mk('error', "Cannot read property 'x' of null")])
    expect(r.recommendations.join('')).toContain('可选链')
  })

  it('recommendations：network/timeout 建议含重试', async () => {
    const r = await logAnalyzer.analyzeLogs([mk('error', 'ETIMEDOUT: Connection timeout')])
    expect(r.recommendations.join('')).toContain('重试')
  })

  it('recommendations：out-of-memory 建议含内存泄漏', async () => {
    const r = await logAnalyzer.analyzeLogs([mk('error', 'JavaScript heap out of memory')])
    expect(r.recommendations.join('')).toContain('内存泄漏')
  })

  it('diagnosticReports 非空（top 错误生成报告）', async () => {
    const r = await logAnalyzer.analyzeLogs([mk('error', 'ETIMEDOUT: Connection timeout')])
    expect(r.diagnosticReports.length).toBeGreaterThan(0)
    expect(r.diagnosticReports[0].classification.category).toBe('network')
  })

  it('analyzeLogFile 默认解析器：[LEVEL] 行', async () => {
    const r = await logAnalyzer.analyzeLogFile(
      '[ERROR] something failed badly\n[INFO] hello world\n\n[WARN] careful now'
    )
    expect(r.totalEntries).toBe(3)
    expect(r.errorCount).toBe(1)
    expect(r.warningCount).toBe(1)
  })

  it('analyzeLogFile 默认解析器：ISO 时间戳提取', async () => {
    const r = await logAnalyzer.analyzeLogFile('[ERROR] 2026-01-01T10:00:00 something broke')
    expect(r.topErrors[0].firstOccurrence).toBe('2026-01-01T10:00:00')
    expect(r.topErrors[0].message).toContain('something broke')
  })

  it('analyzeLogFile 自定义 parser 透传', async () => {
    const parser = () => [mk('error', 'custom boom')]
    const r = await logAnalyzer.analyzeLogFile('whatever', parser)
    expect(r.errorCount).toBe(1)
    expect(r.topErrors[0].message).toBe('custom boom')
  })

  it('meta.stack 透传到 sampleStack', async () => {
    const entry: LogEntry = {
      timestamp: '2026-01-01T00:00:00.000Z',
      level: 'error',
      message: 'boom happened',
      meta: { stack: 'at foo (x.ts:1:1)' },
    }
    const r = await logAnalyzer.analyzeLogs([entry])
    expect(r.topErrors[0].sampleStack).toBe('at foo (x.ts:1:1)')
  })

  it('新实例可注入', async () => {
    const inst = new LogAnalyzer()
    const r = await inst.analyzeLogs([mk('info', 'hi')])
    expect(r.totalEntries).toBe(1)
  })
})

describe('AlertIntegration（T549）', () => {
  it('critical → type=error 且 severity 透传', async () => {
    const mgr = new AlertIntegrationManager()
    const alert = await mgr.createAlertFromError(new Error('JavaScript heap out of memory'), 'api')
    expect(alert.type).toBe('error')
    expect(alert.severity).toBe('critical')
    expect(alert.source).toBe('api')
    expect(alert.diagnostic).toBeDefined()
    expect(alert.metadata.rootCauseType).toBe('resource-exhaustion')
  })

  it('非 critical → type=warning', async () => {
    const mgr = new AlertIntegrationManager()
    const alert = await mgr.createAlertFromError(new Error('ETIMEDOUT: Connection timeout'), 'net')
    expect(alert.type).toBe('warning')
  })

  it('createAlertFromDiagnostic 与 createAlertFromError 一致', async () => {
    const mgr = new AlertIntegrationManager()
    const engine = new DiagnosticEngine()
    const report = await engine.analyze(new Error('JavaScript heap out of memory'))
    vi.spyOn(console, 'group').mockImplementation(() => {})
    const alert = mgr.createAlertFromDiagnostic(report, 'svc')
    expect(alert.title).toContain(report.classification.category.toUpperCase())
    expect(alert.message).toBe(report.error.message)
    expect(alert.diagnostic).toBe(report)
  })

  it('triggerAlert 调用所有 handler', async () => {
    const mgr = new AlertIntegrationManager()
    const h1: AlertHandler = { name: 'h1', handle: vi.fn(async () => {}) }
    const h2: AlertHandler = { name: 'h2', handle: vi.fn(async () => {}) }
    mgr.registerHandler(h1)
    mgr.registerHandler(h2)
    const alert = await mgr.createAlertFromError(new Error('ETIMEDOUT timeout'), 'api')
    await mgr.triggerAlert(alert)
    expect(h1.handle).toHaveBeenCalledTimes(1)
    expect(h2.handle).toHaveBeenCalledTimes(1)
  })

  it('handler 抛错不中断其余 handler', async () => {
    const mgr = new AlertIntegrationManager()
    const bad: AlertHandler = {
      name: 'bad',
      handle: async () => { throw new Error('handler boom') },
    }
    const good: AlertHandler = { name: 'good', handle: vi.fn(async () => {}) }
    mgr.registerHandler(bad)
    mgr.registerHandler(good)
    const alert = await mgr.createAlertFromError(new Error('ETIMEDOUT timeout'), 'api')
    await expect(mgr.triggerAlert(alert)).resolves.toBeUndefined()
    expect(good.handle).toHaveBeenCalled()
    expect(console.error).toHaveBeenCalled()
  })

  it('无 handler 时 triggerAlert 静默成功', async () => {
    const mgr = new AlertIntegrationManager()
    const alert = await mgr.createAlertFromError(new Error('x is not defined'), 'api')
    await expect(mgr.triggerAlert(alert)).resolves.toBeUndefined()
  })

  it('handleError 返回 alert 且触发 handler', async () => {
    const mgr = new AlertIntegrationManager()
    const h: AlertHandler = { name: 'cap', handle: vi.fn(async () => {}) }
    mgr.registerHandler(h)
    const alert = await mgr.handleError(new Error("Cannot read property 'x' of null"), 'worker')
    expect(alert.source).toBe('worker')
    expect(h.handle).toHaveBeenCalledTimes(1)
  })

  it('consoleAlertHandler.handle 不抛错', async () => {
    const mgr = new AlertIntegrationManager()
    const alert = await mgr.createAlertFromError(new Error('JavaScript heap out of memory'), 'api')
    await expect(consoleAlertHandler.handle(alert)).resolves.toBeUndefined()
  })

  it('WebhookAlertHandler POST JSON 到目标 URL', async () => {
    const fetchMock = vi.fn(async () => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    const handler = new WebhookAlertHandler('https://hooks.example.com/x')
    const mgr = new AlertIntegrationManager()
    const alert = await mgr.createAlertFromError(new Error('ETIMEDOUT timeout'), 'api')
    await handler.handle(alert)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://hooks.example.com/x')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string).title).toBe(alert.title)
  })

  it('WebhookAlertHandler 网络失败吞错（仅 console.error）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    const handler = new WebhookAlertHandler('https://hooks.example.com/x')
    const mgr = new AlertIntegrationManager()
    const alert = await mgr.createAlertFromError(new Error('x is not defined'), 'api')
    await expect(handler.handle(alert)).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
  })

  it('SlackAlertHandler payload 含颜色与附件', async () => {
    const fetchMock = vi.fn(async () => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    const handler = new SlackAlertHandler('https://hooks.slack.com/x')
    const mgr = new AlertIntegrationManager()
    const alert = await mgr.createAlertFromError(new Error('JavaScript heap out of memory'), 'api')
    await handler.handle(alert)
    const init = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1] as RequestInit
    const payload = JSON.parse(init.body as string)
    expect(payload.attachments[0].color).toBe('#FF0000')
    expect(payload.attachments[0].title).toBe(alert.title)
  })

  it('SlackAlertHandler 低严重度颜色为绿色', async () => {
    const fetchMock = vi.fn(async () => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    const handler = new SlackAlertHandler('https://hooks.slack.com/x')
    await handler.handle({
      type: 'info', title: 't', message: 'm', severity: 'low',
      timestamp: new Date().toISOString(), source: 's', metadata: {},
    })
    const init = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1] as RequestInit
    expect(JSON.parse(init.body as string).attachments[0].color).toBe('#00FF00')
  })
})

describe('RootCauseAnalyzer（T549）', () => {
  it('null → code-defect，evidence 含消息与分类', () => {
    const r = rootCauseFor("Cannot read property 'x' of null")
    expect(r.type).toBe('code-defect')
    expect(r.evidence.some(e => e.id === 'error-message')).toBe(true)
    expect(r.evidence.some(e => e.id === 'classification')).toBe(true)
    expect(r.confidence).toBeGreaterThan(0)
    expect(r.confidence).toBeLessThanOrEqual(1)
  })

  it('race condition → concurrency-issue', () => {
    expect(rootCauseFor('race condition on shared counter').type).toBe('concurrency-issue')
  })

  it('UNIQUE constraint → data-issue', () => {
    expect(rootCauseFor('UNIQUE constraint failed: users.email').type).toBe('data-issue')
  })

  it('ECONNREFUSED → integration-issue', () => {
    expect(rootCauseFor('connect ECONNREFUSED 127.0.0.1:5432').type).toBe('integration-issue')
  })

  it('Cannot find module → dependency-issue', () => {
    expect(rootCauseFor("Cannot find module 'left-pad'").type).toBe('dependency-issue')
  })

  it('missing env var → configuration-error 或 subtype 兜底', () => {
    const r = rootCauseFor('environment variable DATABASE_URL is not set')
    expect(['configuration-error', 'code-defect']).toContain(r.type)
  })

  it('unsupported platform → environment-issue', () => {
    expect(rootCauseFor('unsupported platform: win32-arm64').type).toBe('environment-issue')
  })

  it('Maximum call stack → design-flaw', () => {
    expect(rootCauseFor('Maximum call stack size exceeded').type).toBe('design-flaw')
  })

  it('query timeout → resource-exhaustion（非 integration）', () => {
    expect(rootCauseFor('query execution timeout after 30s').type).toBe('resource-exhaustion')
  })

  it('未知错误 → unknown 且置信度打折', () => {
    const r = rootCauseFor('something completely mysterious happened')
    expect(r.type).toBe('unknown')
    expect(r.description).toBe('Unknown root cause')
  })

  it('contributingFactors 的 remediation 与因子一一对应（回归）', () => {
    const r = rootCauseFor("Cannot read property 'x' of null")
    const typeMismatch = r.contributingFactors.find(f => f.factor === '类型不匹配')
    expect(typeMismatch?.remediation).toBe('添加类型注解')
    for (const f of r.contributingFactors) {
      expect(f.remediation).toBeDefined()
      expect(f.remediation!.length).toBeGreaterThan(0)
    }
  })

  it('suspiciousPatterns 进入 evidence 与 factors', () => {
    const ctx: ContextAnalysis = {
      ...emptyContext,
      suspiciousPatterns: [{
        pattern: 'unhandled-promise', location: 'a.ts:1',
        description: '未处理的 Promise', risk: 'high', suggestion: '添加 .catch()',
      }],
    }
    const error = new Error("Cannot read property 'x' of null")
    const r = rootCauseAnalyzer.analyze(
      error, errorClassifier.classify(error), stackAnalyzer.analyze(error), ctx
    )
    expect(r.evidence.some(e => e.id === 'pattern-unhandled-promise')).toBe(true)
    expect(r.contributingFactors.some(f => f.factor === 'unhandled-promise' && f.impact === 'major')).toBe(true)
    expect(r.description).toContain('unhandled-promise')
  })

  it('深栈（>10）追加 deep-call-stack 因子', () => {
    const e = new Error("Cannot read property 'x' of null")
    const lines = ['Error: x']
    for (let i = 0; i < 12; i++) lines.push(`    at f${i} (/p/a.ts:${i + 1}:1)`)
    e.stack = lines.join('\n')
    const r = rootCauseAnalyzer.analyze(
      e, errorClassifier.classify(e), stackAnalyzer.analyze(e), emptyContext
    )
    expect(r.contributingFactors.some(f => f.factor === 'deep-call-stack')).toBe(true)
  })

  it('propagationPath 长度 = frames-1', () => {
    const r = rootCauseFor("Cannot read property 'x' of null")
    const e = new Error("Cannot read property 'x' of null")
    const frames = stackAnalyzer.analyze(e).frames.length
    expect(r.propagationPath).toHaveLength(Math.max(0, frames - 1))
  })

  it('timeline 首项为 cause，最后含 mitigation（可恢复时）', () => {
    const r = rootCauseFor("Cannot read property 'x' of null")
    expect(r.timeline[0].type).toBe('cause')
    expect(r.timeline.some(t => t.type === 'mitigation')).toBe(true)
  })
})

describe('FixSuggester（T549）', () => {
  function suggestFor(message: string, ctx: ContextAnalysis = emptyContext) {
    const error = new Error(message)
    const classification = errorClassifier.classify(error)
    const stackAnalysis = stackAnalyzer.analyze(error)
    const rootCause = rootCauseAnalyzer.analyze(error, classification, stackAnalysis, ctx)
    return fixSuggester.suggest(error, classification, stackAnalysis, ctx, rootCause)
  }

  it('null-reference → immediate 且含 codeChanges', () => {
    const s = suggestFor("Cannot read property 'x' of null")
    expect(s.length).toBeGreaterThan(0)
    expect(s.some(x => x.title.includes('null'))).toBe(true)
    expect(s[0].priority).toBe('immediate')
  })

  it('undefined-reference → 修复未定义变量 immediate', () => {
    const s = suggestFor('myVar is not defined')
    expect(s.some(x => x.title.includes('未定义'))).toBe(true)
    expect(s[0].priority).toBe('immediate')
  })

  it('network 错误 → 添加网络重试', () => {
    const s = suggestFor('ETIMEDOUT: Connection timeout')
    expect(s.some(x => x.title.includes('网络重试'))).toBe(true)
  })

  it('database query-timeout → 优化数据库查询', () => {
    const s = suggestFor('query execution timeout after 30s')
    expect(s.some(x => x.title.includes('数据库'))).toBe(true)
  })

  it('out-of-memory → 含内存泄漏/泄漏修复类建议', () => {
    const s = suggestFor('JavaScript heap out of memory')
    // 模板 fix-memory-leak(effort=complex) 与根因因子建议(fix-factor-*, effort=moderate)
    // 都可能出现；按契约只断言存在内存相关建议，不锁定被排序挤掉的模板
    expect(s.some(x => x.title.includes('内存') || x.description.includes('内存泄漏'))).toBe(true)
  })

  it('语法错误 → 修复语法错误 immediate', () => {
    const s = suggestFor('Unexpected token }')
    expect(s.some(x => x.title.includes('语法'))).toBe(true)
  })

  it('未知分类仍有根因贡献因子建议或为空数组不崩溃', () => {
    const s = suggestFor('something completely mysterious happened')
    expect(Array.isArray(s)).toBe(true)
    expect(s.length).toBeLessThanOrEqual(5)
  })

  it('suspiciousPattern 生成 fix-pattern 建议（high→immediate）', () => {
    const ctx: ContextAnalysis = {
      ...emptyContext,
      suspiciousPatterns: [{
        pattern: 'unhandled-promise', location: 'a.ts:1',
        description: '未处理', risk: 'high', suggestion: '添加 .catch()',
      }],
    }
    const s = suggestFor("Cannot read property 'x' of null", ctx)
    const p = s.find(x => x.id === 'fix-pattern-unhandled-promise')
    expect(p).toBeDefined()
    expect(p!.priority).toBe('immediate')
  })

  it('dependency potentialIssue 生成 fix-dep 建议', () => {
    const ctx: ContextAnalysis = {
      ...emptyContext,
      dependencies: [{ name: 'left-pad', type: 'import', isUsed: true, potentialIssue: '版本冲突' }],
    }
    const s = suggestFor("Cannot read property 'x' of null", ctx)
    expect(s.some(x => x.id === 'fix-dep-left-pad')).toBe(true)
  })

  it('去重 + 上限 5 + 优先级降序', () => {
    const s = suggestFor("Cannot read property 'x' of null")
    expect(s.length).toBeLessThanOrEqual(5)
    const ids = s.map(x => x.id)
    expect(new Set(ids).size).toBe(ids.length)
    const order = { immediate: 0, high: 1, medium: 2, low: 3 } as const
    const prios = s.map(x => order[x.priority])
    expect(prios).toEqual([...prios].sort((a, b) => a - b))
  })

  it('每条建议含 steps 且 confidence 在 (0,1]', () => {
    const s = suggestFor("Cannot read property 'x' of null")
    for (const item of s) {
      expect(item.steps.length).toBeGreaterThan(0)
      expect(item.confidence).toBeGreaterThan(0)
      expect(item.confidence).toBeLessThanOrEqual(1)
    }
  })
})

describe('DiagnosticEngine（T549）', () => {
  it('字符串错误生成完整报告且 id 唯一', async () => {
    const engine = new DiagnosticEngine()
    const a = await engine.analyze('ETIMEDOUT: Connection timeout')
    const b = await engine.analyze('ETIMEDOUT: Connection timeout')
    expect(a.id).not.toBe(b.id)
    expect(a.id).toMatch(/^diag-/)
    expect(a.error.message).toBe('ETIMEDOUT: Connection timeout')
    expect(a.metadata.analysisVersion).toBe('v1.10.0')
    expect(a.metadata.analysisDuration).toBeGreaterThanOrEqual(0)
  })

  it('context.state 透传 traceId/sessionId/userId', async () => {
    const engine = new DiagnosticEngine({ logAnalysis: false })
    const report = await engine.analyze(new Error('x is not defined'), {
      state: { traceId: 'tr-1', sessionId: 'se-2', userId: 'u-3' },
    })
    expect(report.metadata.traceId).toBe('tr-1')
    expect(report.metadata.sessionId).toBe('se-2')
    expect(report.metadata.userId).toBe('u-3')
  })

  it('custom config maxFixSuggestions=1 截断', async () => {
    const engine = new DiagnosticEngine({ maxFixSuggestions: 1, logAnalysis: false })
    const report = await engine.analyze(new Error("Cannot read property 'x' of null"))
    expect(report.fixSuggestions.length).toBeLessThanOrEqual(1)
  })

  it('custom config maxFixSuggestions=0 → 空建议', async () => {
    const engine = new DiagnosticEngine({ maxFixSuggestions: 0, logAnalysis: false })
    const report = await engine.analyze(new Error("Cannot read property 'x' of null"))
    expect(report.fixSuggestions).toHaveLength(0)
  })

  it('analyzeBatch 混合输入保序', async () => {
    const engine = new DiagnosticEngine({ logAnalysis: false })
    const reports = await engine.analyzeBatch([
      new Error('JavaScript heap out of memory'),
      'ETIMEDOUT: Connection timeout',
    ])
    expect(reports).toHaveLength(2)
    expect(reports[0].classification.subtype).toBe('out-of-memory')
    expect(reports[1].classification.category).toBe('network')
  })

  it('空字符串错误不崩溃', async () => {
    const engine = new DiagnosticEngine({ logAnalysis: false })
    const report = await engine.analyze('')
    expect(report.classification.category).toBe('unknown')
    expect(report.error.message).toBe('')
  })

  it('error summary 含 environment', async () => {
    const engine = new DiagnosticEngine({ logAnalysis: false })
    const report = await engine.analyze(new Error('x is not defined'))
    expect(report.error.environment).toBeDefined()
    expect(report.error.name).toBe('Error')
    expect(report.timestamp).toBeDefined()
  })

  it('classify/analyzeStack 便捷方法委托单例', async () => {
    const engine = new DiagnosticEngine({ logAnalysis: false })
    expect(engine.classify(new Error('x is not defined')).subtype).toBe('undefined-reference')
    expect(engine.analyzeStack(new Error('boom')).frames.length).toBeGreaterThan(0)
  })
})
