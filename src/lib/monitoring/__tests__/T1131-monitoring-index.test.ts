/**
 * T1131 — 监控门面 src/lib/monitoring/index.ts 直测（自研 sentryClient / agentTracker）
 *
 * 被测文件：src/lib/monitoring/index.ts（384 行，巨型 barrel）
 * 本文件只测该 barrel **文件内自定义** 的导出（sentryClient / agentTracker），
 * 以及少量 barrel 转发一致性断言（同名导出与源模块是否同一引用）。
 *
 * 外部边界桩点（最小化）：
 *   - '@/lib/sentry' —— 被测文件用 `import * as SentryModule from '@/lib/sentry'` 引入，
 *     桩掉其中的 isSentryInitialized 以便分别覆盖「已初始化 / 未初始化」两条分支；
 *     其余导出（captureException / captureMessage / addBreadcrumb / Sentry）保持真实引用。
 *   - 环境变量用 vi.stubEnv（NODE_ENV / NEXT_PUBLIC_SENTRY_DSN / NEXT_PUBLIC_APP_VERSION）。
 *
 * 不桩：被测文件内部的 startSpan / getStatus / getGlobalStats 逻辑全部真跑。
 */

import { describe, it, expect, vi, afterEach } from 'vitest'

// ---------------------------------------------------------------------------
// 桩点：'@/lib/sentry' 的 isSentryInitialized（其余导出保持真实实现）
// ---------------------------------------------------------------------------
const sentryState = vi.hoisted(() => ({ initialized: false }))

vi.mock('@/lib/sentry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/sentry')>()
  return {
    ...actual,
    isSentryInitialized: () => sentryState.initialized,
  }
})

import * as barrel from '@/lib/monitoring'
import { sentryClient, agentTracker } from '@/lib/monitoring'
import * as SentryModule from '@/lib/sentry'
import * as errorsModule from '@/lib/monitoring/errors'
import * as prometheusModule from '@/lib/monitoring/prometheus'
import RealTimeDashboardService from '@/lib/monitoring/realtime-dashboard'
import EnhancedMetricsCollector from '@/lib/monitoring/enhanced-metrics-collector'
import PerformanceAlertManager from '@/lib/monitoring/alert-manager-enhanced'
import { budgetController } from '@/lib/monitoring/budget-controller'

afterEach(() => {
  vi.unstubAllEnvs()
  sentryState.initialized = false
})

// ===========================================================================
// 一、sentryClient.startSpan
// ===========================================================================
describe('sentryClient.startSpan', () => {
  // 用例 1：Sentry 未初始化时必须返回 null（APM 路由据此判断是否可观测）
  it('Sentry 未初始化时返回 null', () => {
    sentryState.initialized = false
    const span = sentryClient.startSpan({ op: 'http.server', description: 'GET /api/x' })
    expect(span).toBeNull()
  })

  // 用例 2：Sentry 已初始化时返回一个带 end / setAttribute 的 span 对象
  it('Sentry 已初始化时返回带 end 与 setAttribute 的 span 对象', () => {
    sentryState.initialized = true
    const span = sentryClient.startSpan({ op: 'http.server', description: 'GET /api/x' })
    expect(span).not.toBeNull()
    expect(typeof span?.end).toBe('function')
    expect(typeof span?.setAttribute).toBe('function')
  })

  // 用例 3：每次调用都新建对象（不缓存 span 实例）
  it('每次调用返回新的 span 对象', () => {
    sentryState.initialized = true
    const a = sentryClient.startSpan({ op: 'op', description: 'd' })
    const b = sentryClient.startSpan({ op: 'op', description: 'd' })
    expect(a).not.toBe(b)
  })

  // 用例 4（怪癖）：span 的自有属性只有 end 与 setAttribute ——
  //   options.data 的属性被写进闭包里的 attributes，但 attributes 从未被读取/暴露，
  //   即「span 属性永远无法被外部读到」，Sentry 里其实不会有任何属性被上报。
  it('（怪癖）span 只暴露 end/setAttribute，data 写入的属性无任何读取出口', () => {
    sentryState.initialized = true
    const span = sentryClient.startSpan({
      op: 'http.server',
      description: 'GET /api/x',
      data: { userId: 42, path: '/api/x' },
    })
    expect(Object.keys(span ?? {}).sort()).toEqual(['end', 'setAttribute'])
    // 断言「没有可枚举的属性视图」这一事实本身即为怪癖记录
    expect(JSON.stringify(span ?? {})).toBe('{}')
  })

  // 用例 5：options.data 缺省时同样能正常创建 span
  it('options.data 缺省时仍返回可用 span', () => {
    sentryState.initialized = true
    const span = sentryClient.startSpan({ op: 'http.server', description: 'no data' })
    expect(span).not.toBeNull()
    expect(() => span?.setAttribute('k', 'v')).not.toThrow()
  })

  // 用例 6：data 里是数值 / 对象 / null / undefined 时也不抛错
  //   （内部用 String(value) 转换，但转换结果不可观测，故只断言「不崩」）
  it('data 含数值/对象/null/undefined 时不抛错', () => {
    sentryState.initialized = true
    expect(() =>
      sentryClient.startSpan({
        op: 'http.server',
        description: 'd',
        data: { n: 1, o: { a: 1 }, nl: null, un: undefined },
      })
    ).not.toThrow()
  })

  // 用例 7：setAttribute 可任意调用且不抛错（写入的是闭包内的死数据）
  it('setAttribute 可重复调用且不抛错', () => {
    sentryState.initialized = true
    const span = sentryClient.startSpan({ op: 'op', description: 'd' })
    expect(() => {
      span?.setAttribute('a', '1')
      span?.setAttribute('b', '2')
    }).not.toThrow()
  })

  // 用例 8（怪癖）：end() 只是一个空实现，既不标记结束也不阻止后续 setAttribute
  it('（怪癖）end() 为空实现，之后仍可继续 setAttribute', () => {
    sentryState.initialized = true
    const span = sentryClient.startSpan({ op: 'op', description: 'd' })
    expect(() => span?.end()).not.toThrow()
    expect(() => span?.setAttribute('after-end', 'v')).not.toThrow()
  })

  // 用例 9（怪癖）：op / description 被完全忽略，不出现在 span 的任何可见结构里
  it('（怪癖）op 与 description 不被记录到 span 上', () => {
    sentryState.initialized = true
    const span = sentryClient.startSpan({ op: 'http.server', description: 'unique-desc-xyz' })
    const dump = JSON.stringify(span ?? {})
    expect(dump).not.toContain('unique-desc-xyz')
    expect(dump).not.toContain('http.server')
  })
})

// ===========================================================================
// 二、sentryClient.getStatus
// ===========================================================================
describe('sentryClient.getStatus', () => {
  // 用例 10：isInitialized 直接跟随 isSentryInitialized()
  it('isInitialized 跟随 isSentryInitialized 的返回值', () => {
    sentryState.initialized = false
    expect(sentryClient.getStatus().isInitialized).toBe(false)
    sentryState.initialized = true
    expect(sentryClient.getStatus().isInitialized).toBe(true)
  })

  // 用例 11：未设置 NEXT_PUBLIC_SENTRY_DSN 时 hasDsn 为 false
  it('未设置 NEXT_PUBLIC_SENTRY_DSN 时 hasDsn 为 false', () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', undefined)
    expect(sentryClient.getStatus().hasDsn).toBe(false)
  })

  // 用例 12：设置 NEXT_PUBLIC_SENTRY_DSN 后 hasDsn 为 true
  it('设置 NEXT_PUBLIC_SENTRY_DSN 后 hasDsn 为 true', () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://key@example.ingest.sentry.io/1')
    expect(sentryClient.getStatus().hasDsn).toBe(true)
  })

  // 用例 13（怪癖）：DSN 为空字符串时 hasDsn 仍为 false（!!取值双重否定）
  it('（怪癖）DSN 为空字符串时 hasDsn 仍为 false', () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '')
    expect(sentryClient.getStatus().hasDsn).toBe(false)
  })

  // 用例 14（怪癖）：DSN 为任意非空字符串（含 'false'）都算「已配置」
  it('（怪癖）DSN 为任意非空字符串都算已配置', () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'false')
    expect(sentryClient.getStatus().hasDsn).toBe(true)
  })

  // 用例 15：NODE_ENV 缺省时 environment 回落到 'development'
  it('NODE_ENV 缺省时 environment 为 development', () => {
    vi.stubEnv('NODE_ENV', undefined)
    expect(sentryClient.getStatus().environment).toBe('development')
  })

  // 用例 16：NODE_ENV 存在时 environment 原样透出
  it('NODE_ENV 存在时 environment 原样透出', () => {
    vi.stubEnv('NODE_ENV', 'test')
    expect(sentryClient.getStatus().environment).toBe('test')
  })

  // 用例 17（怪癖）：NODE_ENV 为空字符串时回落 development（空串是 falsy）
  it('（怪癖）NODE_ENV 为空字符串时回落 development', () => {
    vi.stubEnv('NODE_ENV', '')
    expect(sentryClient.getStatus().environment).toBe('development')
  })

  // 用例 18：NEXT_PUBLIC_APP_VERSION 未设置时 release 为 undefined
  it('NEXT_PUBLIC_APP_VERSION 未设置时 release 为 undefined', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', undefined)
    expect(sentryClient.getStatus().release).toBeUndefined()
  })

  // 用例 19：NEXT_PUBLIC_APP_VERSION 存在时 release 原样透出
  it('NEXT_PUBLIC_APP_VERSION 存在时 release 原样透出', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '1.2.3')
    expect(sentryClient.getStatus().release).toBe('1.2.3')
  })

  // 用例 20（怪癖）：版本号为空字符串时 release 变 undefined（而不是空串）
  it('（怪癖）版本号为空字符串时 release 为 undefined', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '')
    expect(sentryClient.getStatus().release).toBeUndefined()
  })

  // 用例 21：两个采样率恒为 0.1（硬编码，与实际 Sentry 配置无关）
  it('tracesSampleRate 与 profilesSampleRate 恒为 0.1', () => {
    const status = sentryClient.getStatus()
    expect(status.tracesSampleRate).toBe(0.1)
    expect(status.profilesSampleRate).toBe(0.1)
  })

  // 用例 22：debug 仅在 NODE_ENV === 'development' 时为 true
  it('debug 仅在 development 环境为 true', () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect(sentryClient.getStatus().debug).toBe(true)
    vi.stubEnv('NODE_ENV', 'production')
    expect(sentryClient.getStatus().debug).toBe(false)
    vi.stubEnv('NODE_ENV', 'test')
    expect(sentryClient.getStatus().debug).toBe(false)
  })

  // 用例 23：getStatus 每次返回全新对象（状态快照不缓存）
  it('getStatus 每次返回新对象', () => {
    const a = sentryClient.getStatus()
    const b = sentryClient.getStatus()
    expect(a).not.toBe(b)
    expect(a).toEqual(b)
  })

  // 用例 24：getStatus 的字段集合固定为 7 个（含可选 release）
  it('getStatus 返回的字段集合固定', () => {
    expect(Object.keys(sentryClient.getStatus()).sort()).toEqual([
      'debug',
      'environment',
      'hasDsn',
      'isInitialized',
      'profilesSampleRate',
      'release',
      'tracesSampleRate',
    ])
  })
})

// ===========================================================================
// 三、agentTracker.getGlobalStats
// ===========================================================================
describe('agentTracker.getGlobalStats', () => {
  // 用例 25：全部字段恒为 0（硬编码桩，从不采集真实 Agent 数据）
  it('getGlobalStats 返回全 0 的统计对象', () => {
    expect(agentTracker.getGlobalStats()).toEqual({
      totalAgents: 0,
      totalTasks: 0,
      completedTasks: 0,
      failedTasks: 0,
      activeTasks: 0,
      avgTaskDuration: 0,
      totalTokens: 0,
    })
  })

  // 用例 26：字段集合固定为 7 个
  it('getGlobalStats 字段集合固定为 7 个', () => {
    expect(Object.keys(agentTracker.getGlobalStats()).sort()).toEqual([
      'activeTasks',
      'avgTaskDuration',
      'completedTasks',
      'failedTasks',
      'totalAgents',
      'totalTasks',
      'totalTokens',
    ])
  })

  // 用例 27：每次调用返回新对象（修改返回值不会污染下一次调用）
  it('getGlobalStats 每次返回新对象，修改互不影响', () => {
    const first = agentTracker.getGlobalStats()
    first.totalAgents = 99
    const second = agentTracker.getGlobalStats()
    expect(second.totalAgents).toBe(0)
    expect(first).not.toBe(second)
  })
})

// ===========================================================================
// 四、转发一致性：sentryClient 的转发目标到底是谁
// ===========================================================================
describe('sentryClient 的转发一致性', () => {
  // 用例 28：captureException / captureMessage / addBreadcrumb 与 '@/lib/sentry'
  //   的同名导出是**同一个函数引用**（模块级常量捕获，非动态调用）
  it('captureException/captureMessage/addBreadcrumb 与 @/lib/sentry 同一引用', () => {
    expect(sentryClient.captureException).toBe(SentryModule.captureException)
    expect(sentryClient.captureMessage).toBe(SentryModule.captureMessage)
    expect(sentryClient.addBreadcrumb).toBe(SentryModule.addBreadcrumb)
  })

  // 用例 29（怪癖）：转发目标是本地封装层 '@/lib/sentry'，
  //   **不是** @sentry/nextjs SDK 的同名函数 —— 因此未初始化时这些调用是静默 no-op。
  it('（怪癖）转发目标是本地封装层而非 @sentry/nextjs SDK 原函数', () => {
    expect(sentryClient.captureException).not.toBe(SentryModule.Sentry.captureException)
    expect(sentryClient.captureMessage).not.toBe(SentryModule.Sentry.captureMessage)
    expect(sentryClient.addBreadcrumb).not.toBe(SentryModule.Sentry.addBreadcrumb)
  })

  // 用例 30：startSpan / getStatus 是本文件自定义实现，与任何 SDK 引用都不同
  it('startSpan 与 getStatus 是本文件自定义实现', () => {
    expect(typeof sentryClient.startSpan).toBe('function')
    expect(typeof sentryClient.getStatus).toBe('function')
    expect(sentryClient.startSpan).not.toBe(SentryModule.startSpan)
    expect(sentryClient.getStatus).not.toBe(SentryModule.isSentryInitialized)
  })
})

// ===========================================================================
// 五、barrel 转发一致性（同名导出是否为同一引用）
// ===========================================================================
describe('barrel 转发一致性', () => {
  // 用例 31：错误追踪相关导出与源模块同一引用
  it('错误追踪导出与 ./errors 同一引用', () => {
    expect(barrel.captureError).toBe(errorsModule.captureError)
    expect(barrel.withErrorTracking).toBe(errorsModule.withErrorTracking)
    expect(barrel.TrackedError).toBe(errorsModule.TrackedError)
    expect(barrel.ErrorCategory).toBe(errorsModule.ErrorCategory)
    expect(barrel.ErrorSeverity).toBe(errorsModule.ErrorSeverity)
  })

  // 用例 32：Prometheus 导出与源模块同一引用
  it('Prometheus 导出与 ./prometheus 同一引用', () => {
    expect(barrel.prometheusExporter).toBe(prometheusModule.prometheusExporter)
    expect(barrel.exportPrometheusMetrics).toBe(prometheusModule.exportPrometheusMetrics)
    expect(barrel.PrometheusExporter).toBe(prometheusModule.PrometheusExporter)
  })

  // 用例 33：realTimeDashboard 是单例（多次 getInstance 同一对象）
  it('realTimeDashboard 为单例', () => {
    expect(barrel.realTimeDashboard).toBe(RealTimeDashboardService.getInstance())
    expect(barrel.RealTimeDashboardService).toBe(RealTimeDashboardService)
  })

  // 用例 34：enhancedMetricsCollector / alertManager 均为单例
  it('enhancedMetricsCollector 与 alertManager 均为单例', () => {
    expect(barrel.enhancedMetricsCollector).toBe(EnhancedMetricsCollector.getInstance())
    expect(barrel.alertManager).toBe(PerformanceAlertManager.getInstance())
  })

  // 用例 35：budgetController 在 barrel 与源模块间是同一实例
  it('budgetController 在 barrel 与源模块间是同一实例', () => {
    expect(barrel.budgetController).toBe(budgetController)
  })

  // 用例 36：getEnvironmentConfig 在 NODE_ENV 缺省时回落到 development
  it('getEnvironmentConfig 在 NODE_ENV 缺省时为 development 配置', () => {
    vi.stubEnv('NODE_ENV', undefined)
    expect(barrel.getEnvironmentConfig()).toBe(barrel.ENVIRONMENT_CONFIG.development)
  })

  // 用例 37：shouldReport 对 0 / 1 的边界行为（0 永不采样，1 必采样）
  it('shouldReport 对采样率 0 与 1 的边界行为', () => {
    expect(barrel.shouldReport(0)).toBe(false)
    expect(barrel.shouldReport(1)).toBe(true)
  })

  // 用例 38：getMetricRating 对未知指标名回落到 'good'（无阈值即视为良好）
  it('getMetricRating 对未知指标名回落到 good', () => {
    expect(barrel.getMetricRating('not-a-real-metric', 9999)).toBe('good')
  })
})
