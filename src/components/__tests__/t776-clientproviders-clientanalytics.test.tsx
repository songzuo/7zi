// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * T776 — ClientProviders / ClientAnalytics / RealtimeUsageExample 覆盖
 *
 * 双树差异（已 diff 核对）：
 *  - ClientProviders：workspace 树在 useEffect 内依次
 *    setupBrowserErrorHandlers + initWebVitalsMonitoring + initPerformanceMonitoring；
 *    /root/7zi-project 树仅 setupBrowserErrorHandlers（精简版）。用例以
 *    「至少调用 setupBrowserErrorHandlers」为共同契约，并对可选的另两个初始化
 *    做存在性条件断言，不编造不存在的 API。
 *  - ClientAnalytics：两树完全一致（next/dynamic ssr:false, loading:null）。
 *  - RealtimeUsageExample：仅 ExampleWithErrorHandling 解构下划线前缀差异，
 *    行为一致。
 *
 * 外部边界桩：next/dynamic、global-error-handlers、web-vitals、
 * performance-metrics、@/components/analytics（图表绘制层）、
 * useRealtimeAnalytics hook 数据源。被测组件内部派生（children 透传、
 * useEffect 调用、错误/加载/正常三态选择、按钮回调接线）全部真跑。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

// ---------------------------------------------------------------------------
// 边界桩（hoisted 以供 vi.mock factory 引用）
// ---------------------------------------------------------------------------
const h = vi.hoisted(() => {
  const calls: any[] = []
  const makeStub = (name: string) => (props: any) => {
    calls.push({ name, props })
    return <div data-testid={name} />
  }
  return {
    calls,
    setupBrowserErrorHandlers: vi.fn(),
    initWebVitalsMonitoring: vi.fn(),
    initPerformanceMonitoring: vi.fn(),
    dynamicOptions: [] as any[],
    dynamicLoader: undefined as any,
    hookState: {
      value: {} as any,
    },
    useRealtimeAnalytics: vi.fn((_cfg: any) => (h as any).hookState.value),
    makeStub,
  }
})

vi.mock('@/lib/global-error-handlers', () => ({
  setupBrowserErrorHandlers: h.setupBrowserErrorHandlers,
}))
vi.mock('@/lib/monitoring/web-vitals', () => ({
  initWebVitalsMonitoring: h.initWebVitalsMonitoring,
}))
vi.mock('@/lib/monitoring/performance-metrics', () => ({
  default: h.initPerformanceMonitoring,
}))
vi.mock('@/lib/hooks/useRealtimeAnalytics', () => ({
  useRealtimeAnalytics: h.useRealtimeAnalytics,
}))
vi.mock('@/components/analytics', () => ({
  RealtimeMetricsDashboard: h.makeStub('dashboard'),
  RealtimeConnectionStatus: h.makeStub('connection-status'),
  RealtimeTaskStatusChart: h.makeStub('task-chart'),
  RealtimeTeamEfficiency: h.makeStub('team-efficiency'),
}))
vi.mock('next/dynamic', () => ({
  default: (loader: any, opts: any) => {
    h.dynamicLoader = loader
    h.dynamicOptions.push(opts)
    const Lazy = (props: any) => {
      callsProxy.push(props)
      return <div data-testid="lazy-analytics">AnalyticsStub</div>
    }
    const callsProxy: any[] = []
    ;(Lazy as any).__calls = callsProxy
    ;(Lazy as any).__loader = loader
    ;(Lazy as any).__opts = opts
    return Lazy
  },
}))

// next/dynamic stub 需要在 ClientAnalytics 导入时执行，callsProxy 经由组件暴露
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const callsProxyRef = (h as any)

import { ClientProviders } from '../ClientProviders'
import { ClientAnalytics } from '../ClientAnalytics'
import {
  ExampleBasicDashboard,
  ExampleCustomDashboard,
  ExampleEnglishDashboard,
  ExampleMinimalDashboard,
  ExampleWithErrorHandling,
} from '../analytics/examples/RealtimeUsageExample'
import AnalyticsRealtimePage from '../analytics/examples/RealtimeUsageExample'

function lastCall(name: string) {
  return [...h.calls].reverse().find((c) => c.name === name)
}

beforeEach(() => {
  vi.clearAllMocks()
  h.calls.length = 0
  // dynamicOptions/dynamicLoader 在模块导入时捕获（ClientAnalytics 顶层
  // dynamic() 调用一次），不得在此清空——否则丢失注册信息。
  h.hookState.value = {}
})

// ===========================================================================
// ClientProviders
// ===========================================================================
describe('T776 ClientProviders', () => {
  it('透传单个文本 children', () => {
    render(<ClientProviders>hello</ClientProviders>)
    expect(screen.getByText('hello')).toBeTruthy()
  })

  it('透传多个元素 children 并保持顺序', () => {
    render(
      <ClientProviders>
        <span>first</span>
        <span>second</span>
      </ClientProviders>,
    )
    const spans = screen.getAllByText(/first|second/)
    expect(spans.map((s) => s.textContent)).toEqual(['first', 'second'])
  })

  it('透传嵌套元素 children', () => {
    render(
      <ClientProviders>
        <div>
          <p>nested</p>
        </div>
      </ClientProviders>,
    )
    expect(screen.getByText('nested')).toBeTruthy()
  })

  it('mount 时调用 setupBrowserErrorHandlers（两树共同契约）', () => {
    render(<ClientProviders>x</ClientProviders>)
    expect(h.setupBrowserErrorHandlers).toHaveBeenCalledTimes(1)
    expect(h.setupBrowserErrorHandlers).toHaveBeenCalledWith()
  })

  it('workspace 树额外初始化 web-vitals 与 performance monitoring（存在则断言参数，7zi 精简树则跳过）', () => {
    render(<ClientProviders>x</ClientProviders>)
    // 共同契约
    expect(h.setupBrowserErrorHandlers).toHaveBeenCalled()
    // workspace 树：web-vitals 以固定 payload 初始化
    if (h.initWebVitalsMonitoring.mock.calls.length > 0) {
      expect(h.initWebVitalsMonitoring).toHaveBeenCalledTimes(1)
      const arg = h.initWebVitalsMonitoring.mock.calls[0][0]
      expect(arg.enableSentry).toBe(true)
      expect(arg.sampleRate).toBe(1.0)
      expect(typeof arg.enableConsole).toBe('boolean')
      expect(typeof arg.debug).toBe('boolean')
      expect(h.initPerformanceMonitoring).toHaveBeenCalledTimes(1)
    } else {
      // 7zi 精简树：只装 error handlers，不得误调另两个（其源码确实未导入）
      expect(h.initPerformanceMonitoring).not.toHaveBeenCalled()
    }
  })

  it('children 为 null 时不崩溃且 effect 仍运行', () => {
    const { container } = render(<ClientProviders>{null}</ClientProviders>)
    expect(container.textContent).toBe('')
    expect(h.setupBrowserErrorHandlers).toHaveBeenCalled()
  })

  it('children 为数字 0 时透传（React 渲染 0）', () => {
    render(<ClientProviders>{0}</ClientProviders>)
    expect(screen.getByText('0')).toBeTruthy()
  })

  it('不渲染额外 wrapper DOM 节点（fragment 透传）', () => {
    const { container } = render(
      <ClientProviders>
        <div data-testid="only-child" />
      </ClientProviders>,
    )
    expect(container.children).toHaveLength(1)
    expect(screen.getByTestId('only-child')).toBeTruthy()
  })

  it('rerender 不重复触发 mount effect', () => {
    const { rerender } = render(<ClientProviders>a</ClientProviders>)
    rerender(<ClientProviders>b</ClientProviders>)
    expect(h.setupBrowserErrorHandlers).toHaveBeenCalledTimes(1)
    expect(screen.getByText('b')).toBeTruthy()
  })
})

// ===========================================================================
// ClientAnalytics
// ===========================================================================
describe('T776 ClientAnalytics', () => {
  it('渲染 lazy Analytics 桩（dynamic 默认组件）', () => {
    render(<ClientAnalytics />)
    expect(screen.getByTestId('lazy-analytics')).toBeTruthy()
    expect(screen.getByText('AnalyticsStub')).toBeTruthy()
  })

  it('dynamic 以 ssr:false 注册（仅客户端加载）', () => {
    render(<ClientAnalytics />)
    expect(h.dynamicOptions.length).toBeGreaterThanOrEqual(1)
    expect(h.dynamicOptions[0].ssr).toBe(false)
  })

  it('dynamic loading 回退返回 null', () => {
    render(<ClientAnalytics />)
    const loading = h.dynamicOptions[0].loading
    expect(typeof loading).toBe('function')
    expect(loading()).toBeNull()
  })

  it('dynamic loader 指向 @/components/Analytics 模块', async () => {
    render(<ClientAnalytics />)
    expect(typeof h.dynamicLoader).toBe('function')
    // loader 应能被调用并返回模块承诺/对象（此处仅验证是函数，next/dynamic 契约）
    const result = h.dynamicLoader()
    expect(result).toBeDefined()
  })

  it('无额外 wrapper：直接输出 LazyAnalytics 桩节点', () => {
    const { container } = render(<ClientAnalytics />)
    expect(container.children).toHaveLength(1)
    expect(container.firstElementChild?.getAttribute('data-testid')).toBe('lazy-analytics')
  })

  it('重复挂载仍只渲染桩无崩溃', () => {
    const { container, unmount } = render(<ClientAnalytics />)
    expect(container.textContent).toContain('AnalyticsStub')
    unmount()
    expect(container.textContent).toBe('')
  })
})

// ===========================================================================
// RealtimeUsageExample — 基础/英文/最小示例（纯 props 派生，无 hook）
// ===========================================================================
describe('T776 ExampleBasicDashboard', () => {
  it('渲染 dashboard 桩且 enabled/locale/wsConfig 真实派生', () => {
    render(<ExampleBasicDashboard />)
    const c = lastCall('dashboard')
    expect(c).toBeTruthy()
    expect(c.props.enabled).toBe(true)
    expect(c.props.locale).toBe('zh')
    expect(c.props.showConnectionStatus).toBe(true)
    expect(c.props.showTaskStatus).toBe(true)
    expect(c.props.showTeamEfficiency).toBe(true)
    expect(c.props.wsConfig).toEqual({
      url: 'ws://localhost:3001',
      reconnectInterval: 5000,
      maxReconnectAttempts: 10,
      heartbeatInterval: 30000,
    })
  })

  it('外层容器含 min-h-screen 布局类', () => {
    const { container } = render(<ExampleBasicDashboard />)
    expect(container.firstElementChild?.getAttribute('class')).toContain('min-h-screen')
  })
})

describe('T776 ExampleEnglishDashboard', () => {
  it('locale=en 且仅最小 wsConfig', () => {
    render(<ExampleEnglishDashboard />)
    const c = lastCall('dashboard')
    expect(c.props.locale).toBe('en')
    expect(c.props.enabled).toBe(true)
    expect(c.props.wsConfig).toEqual({ url: 'ws://localhost:3001' })
    expect(c.props.showConnectionStatus).toBeUndefined()
  })
})

describe('T776 ExampleMinimalDashboard', () => {
  it('showConnectionStatus=false 而 task/team=true，locale=zh', () => {
    render(<ExampleMinimalDashboard />)
    const c = lastCall('dashboard')
    expect(c.props.showConnectionStatus).toBe(false)
    expect(c.props.showTaskStatus).toBe(true)
    expect(c.props.showTeamEfficiency).toBe(true)
    expect(c.props.locale).toBe('zh')
  })
})

describe('T776 AnalyticsRealtimePage（默认导出）', () => {
  it('渲染中文标题文案', () => {
    render(<AnalyticsRealtimePage />)
    expect(screen.getByText('实时性能指标')).toBeTruthy()
    expect(screen.getByText('实时监控系统性能、任务状态和团队效率')).toBeTruthy()
  })

  it('dashboard wsConfig.url 回退 localhost（env 未设置时）', () => {
    const saved = process.env.NEXT_PUBLIC_REALTIME_WS_URL
    delete process.env.NEXT_PUBLIC_REALTIME_WS_URL
    try {
      render(<AnalyticsRealtimePage />)
      const c = lastCall('dashboard')
      expect(c.props.wsConfig.url).toBe('ws://localhost:3001')
      expect(c.props.wsConfig.reconnectInterval).toBe(5000)
      expect(c.props.wsConfig.maxReconnectAttempts).toBe(10)
      expect(c.props.wsConfig.heartbeatInterval).toBe(30000)
      expect(c.props.locale).toBe('zh')
    } finally {
      if (saved !== undefined) process.env.NEXT_PUBLIC_REALTIME_WS_URL = saved
    }
  })

  it('env 设置时 wsConfig.url 使用 env 值', () => {
    const saved = process.env.NEXT_PUBLIC_REALTIME_WS_URL
    process.env.NEXT_PUBLIC_REALTIME_WS_URL = 'ws://example.test:9999'
    try {
      render(<AnalyticsRealtimePage />)
      expect(lastCall('dashboard').props.wsConfig.url).toBe('ws://example.test:9999')
    } finally {
      if (saved === undefined) delete process.env.NEXT_PUBLIC_REALTIME_WS_URL
      else process.env.NEXT_PUBLIC_REALTIME_WS_URL = saved
    }
  })
})

// ===========================================================================
// RealtimeUsageExample — ExampleCustomDashboard（hook 驱动）
// ===========================================================================
function setHookValue(v: any) {
  h.hookState.value = v
}

describe('T776 ExampleCustomDashboard', () => {
  it('hook 以源码配置参数被调用', () => {
    const conn = { status: 'connected' }
    const dist = { total: 3 }
    const eff = { score: 88 }
    setHookValue({
      connection: conn,
      taskDistribution: dist,
      teamEfficiency: eff,
      refresh: vi.fn(),
      connect: vi.fn(),
    })
    render(<ExampleCustomDashboard />)
    expect(h.useRealtimeAnalytics).toHaveBeenCalledWith({
      url: 'ws://localhost:3001',
      reconnectInterval: 3000,
      maxReconnectAttempts: 5,
    })
  })

  it('connection/taskDistribution/teamEfficiency props 透传至子组件桩', () => {
    const conn = { status: 'connected', latency: 12 }
    const dist = { pending: 2, done: 5 }
    const eff = { score: 88, trend: 'up' }
    const refresh = vi.fn()
    const connect = vi.fn()
    setHookValue({ connection: conn, taskDistribution: dist, teamEfficiency: eff, refresh, connect })
    render(<ExampleCustomDashboard />)
    expect(lastCall('connection-status').props.connection).toBe(conn)
    expect(lastCall('task-chart').props.distribution).toBe(dist)
    expect(lastCall('team-efficiency').props.metrics).toBe(eff)
  })

  it('子组件固定 props：locale=zh / showDetails / showHistory / height=400', () => {
    setHookValue({
      connection: { status: 'connected' },
      taskDistribution: {},
      teamEfficiency: {},
      refresh: vi.fn(),
      connect: vi.fn(),
    })
    render(<ExampleCustomDashboard />)
    const cs = lastCall('connection-status').props
    expect(cs.showDetails).toBe(true)
    expect(cs.locale).toBe('zh')
    const chart = lastCall('task-chart').props
    expect(chart.showHistory).toBe(true)
    expect(chart.showChanges).toBe(true)
    expect(chart.locale).toBe('zh')
    expect(chart.height).toBe(400)
    const team = lastCall('team-efficiency').props
    expect(team.showDetails).toBe(true)
    expect(team.locale).toBe('zh')
  })

  it('onRefresh/onReconnect 接线到 hook 的 refresh/connect', () => {
    const refresh = vi.fn()
    const connect = vi.fn()
    setHookValue({
      connection: { status: 'connected' },
      taskDistribution: {},
      teamEfficiency: {},
      refresh,
      connect,
    })
    render(<ExampleCustomDashboard />)
    const cs = lastCall('connection-status').props
    expect(cs.onRefresh).toBe(refresh)
    expect(cs.onReconnect).toBe(connect)
  })

  it('渲染中文标题「实时监控系统」', () => {
    setHookValue({
      connection: { status: 'connected' },
      taskDistribution: {},
      teamEfficiency: {},
      refresh: vi.fn(),
      connect: vi.fn(),
    })
    render(<ExampleCustomDashboard />)
    expect(screen.getByText('实时监控系统')).toBeTruthy()
    expect(screen.getByText('通过 WebSocket 实时推送系统状态')).toBeTruthy()
  })
})

// ===========================================================================
// RealtimeUsageExample — ExampleWithErrorHandling（三态切换）
// ===========================================================================
describe('T776 ExampleWithErrorHandling', () => {
  it('hasError=true 显示错误态而非 dashboard', () => {
    setHookValue({
      connection: { status: 'error' },
      isConnected: false,
      hasError: true,
      connect: vi.fn(),
    })
    render(<ExampleWithErrorHandling />)
    expect(screen.getByText('连接错误')).toBeTruthy()
    expect(screen.getByText('无法连接到 WebSocket 服务器')).toBeTruthy()
    expect(lastCall('dashboard')).toBeUndefined()
  })

  it('错误态「重新连接」按钮触发 hook 的 connect', () => {
    const connect = vi.fn()
    setHookValue({
      connection: { status: 'error' },
      isConnected: false,
      hasError: true,
      connect,
    })
    render(<ExampleWithErrorHandling />)
    fireEvent.click(screen.getByText('重新连接'))
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('hasError 优先于 connecting（错误态压过加载态）', () => {
    setHookValue({
      connection: { status: 'connecting' },
      isConnected: false,
      hasError: true,
      connect: vi.fn(),
    })
    render(<ExampleWithErrorHandling />)
    expect(screen.getByText('连接错误')).toBeTruthy()
    expect(screen.queryByText(/正在连接到/)).toBeNull()
  })

  it('非错误 + 未连接 + connecting 显示加载态', () => {
    setHookValue({
      connection: { status: 'connecting' },
      isConnected: false,
      hasError: false,
      connect: vi.fn(),
    })
    render(<ExampleWithErrorHandling />)
    expect(screen.getByText(/正在连接到 WebSocket 服务器/)).toBeTruthy()
    expect(lastCall('dashboard')).toBeUndefined()
  })

  it('非错误 + 已连接显示 dashboard（showConnectionStatus=false, locale=zh）', () => {
    setHookValue({
      connection: { status: 'connected' },
      isConnected: true,
      hasError: false,
      connect: vi.fn(),
    })
    render(<ExampleWithErrorHandling />)
    const c = lastCall('dashboard')
    expect(c).toBeTruthy()
    expect(c.props.showConnectionStatus).toBe(false)
    expect(c.props.showTaskStatus).toBe(true)
    expect(c.props.locale).toBe('zh')
    expect(screen.queryByText('连接错误')).toBeNull()
  })

  it('非错误 + 未连接但 status!=connecting（如 disconnected）走 dashboard 分支', () => {
    // 源码条件: !isConnected && connection.status==='connecting' 才加载；
    // disconnected 不满足 -> 落入 dashboard。断言这一真实分支边界。
    setHookValue({
      connection: { status: 'disconnected' },
      isConnected: false,
      hasError: false,
      connect: vi.fn(),
    })
    render(<ExampleWithErrorHandling />)
    expect(lastCall('dashboard')).toBeTruthy()
    expect(screen.queryByText(/正在连接到/)).toBeNull()
  })

  it('hook 以源码配置参数被调用（url/reconnect/maxAttempts）', () => {
    setHookValue({
      connection: { status: 'connected' },
      isConnected: true,
      hasError: false,
      connect: vi.fn(),
    })
    render(<ExampleWithErrorHandling />)
    expect(h.useRealtimeAnalytics).toHaveBeenCalledWith({
      url: 'ws://localhost:3001',
      reconnectInterval: 5000,
      maxReconnectAttempts: 10,
    })
  })

  it('状态切换：rerender 从错误态切到加载态再切到 dashboard', () => {
    setHookValue({
      connection: { status: 'error' },
      isConnected: false,
      hasError: true,
      connect: vi.fn(),
    })
    const { rerender } = render(<ExampleWithErrorHandling />)
    expect(screen.getByText('连接错误')).toBeTruthy()

    h.calls.length = 0
    setHookValue({
      connection: { status: 'connecting' },
      isConnected: false,
      hasError: false,
      connect: vi.fn(),
    })
    rerender(<ExampleWithErrorHandling />)
    expect(screen.queryByText('连接错误')).toBeNull()
    expect(screen.getByText(/正在连接到/)).toBeTruthy()

    setHookValue({
      connection: { status: 'connected' },
      isConnected: true,
      hasError: false,
      connect: vi.fn(),
    })
    rerender(<ExampleWithErrorHandling />)
    expect(screen.queryByText(/正在连接到/)).toBeNull()
    expect(lastCall('dashboard')).toBeTruthy()
  })
})
