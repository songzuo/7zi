/**
 * T768 — LazyComponents 测试
 *
 * 覆盖：
 * - LoadingFallback（默认 message/size/className、自定义参数）
 * - 每个 dynamic 包装导出：loading fallback 分支 → 真实组件渲染、props 透传
 *   （底层重型业务模块以轻量 stub 替代，只桩外部模块边界；
 *     next/dynamic 为框架真实行为，未 mock）
 * - createLoadingFallback 返回带 displayName 的组件并渲染对应 message
 * - preloadComponent / preloadComponents 预加载 API 调用参数断言
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'

// ---------------------------------------------------------------------------
// 动态导入的业务组件 stub：导出名与真实模块保持一致，
// 这样 loader 里的 `mod => ({ default: mod.X })` 映射若写错会被用例捕获。
// ---------------------------------------------------------------------------
const stubs = vi.hoisted(() => {
  const rendered: Array<{ name: string; props: Record<string, unknown> }> = []

  const makeStub = (name: string, namedExport?: string) => {
    const Stub = (props: Record<string, unknown>) => {
      rendered.push({ name, props })
      return createElement('div', {
        'data-stub': name,
        'data-props': JSON.stringify(props ?? {}),
      })
    }
    Stub.displayName = name
    const mod: Record<string, unknown> = { __esModule: true, default: Stub }
    if (namedExport) mod[namedExport] = Stub
    return mod
  }

  return { rendered, makeStub }
})

vi.mock('@/components/AIChat', () => stubs.makeStub('AIChat'))
vi.mock('@/components/GitHubActivity', () => stubs.makeStub('GitHubActivity', 'GitHubActivity'))
vi.mock('@/components/ProjectDashboard', () => stubs.makeStub('ProjectDashboard', 'ProjectDashboard'))
vi.mock('@/components/TaskBoard', () => stubs.makeStub('TaskBoard', 'TaskBoard'))
vi.mock('@/components/ActivityLog', () => stubs.makeStub('ActivityLog', 'ActivityLog'))
vi.mock('@/components/RealtimeDashboard', () => stubs.makeStub('RealtimeDashboard', 'RealtimeDashboard'))
vi.mock('@/components/TeamActivityTracker', () =>
  stubs.makeStub('TeamActivityTracker', 'TeamActivityTracker')
)
vi.mock('@/components/analytics/AnalyticsDashboard', () =>
  stubs.makeStub('AnalyticsDashboard', 'AnalyticsDashboard')
)
vi.mock('@/components/monitoring/MetricsDashboard', () =>
  stubs.makeStub('MetricsDashboard', 'MetricsDashboard')
)
vi.mock('@/components/knowledge-lattice/KnowledgeLatticeScene', () =>
  stubs.makeStub('KnowledgeLatticeScene')
)
vi.mock('@/components/meeting/MeetingRoom', () => stubs.makeStub('MeetingRoom'))
vi.mock('@/components/DataExportImport', () => stubs.makeStub('DataExportImport', 'DataExportImport'))
vi.mock('@/components/search/GlobalSearch', () => stubs.makeStub('GlobalSearch', 'GlobalSearch'))
vi.mock('@/components/AnimatedProgressBar', () => stubs.makeStub('AnimatedProgressBar'))
vi.mock('@/components/UserSettings/UserSettingsPage', () => stubs.makeStub('UserSettingsPage'))
vi.mock('@/components/admin/FeedbackManagementPanel', () =>
  stubs.makeStub('FeedbackManagementPanel', 'FeedbackManagementPanel')
)
vi.mock('@/components/EnhancedFeedbackModal', () => stubs.makeStub('EnhancedFeedbackModal'))
vi.mock('@/components/LazyLoadImage', () => stubs.makeStub('LazyLoadImage'))

import {
  LoadingFallback,
  createLoadingFallback,
  preloadComponent,
  preloadComponents,
  LazyAIChat,
  LazyGitHubActivity,
  LazyProjectDashboard,
  LazyTaskBoard,
  LazyActivityLog,
  LazyRealtimeDashboard,
  LazyTeamActivityTracker,
  LazyAnalyticsDashboard,
  LazyMetricsDashboard,
  LazyKnowledgeLatticeScene,
  LazyMeetingRoom,
  LazyDataExportImport,
  LazyGlobalSearch,
  LazyAnimatedProgressBar,
  LazyUserSettings,
  LazyFeedbackManagement,
  LazyEnhancedFeedbackModal,
  LazyLazyLoadImage,
} from '../LazyComponents'

const LAZY_EXPORTS: Array<{ name: string; Comp: unknown; stub: string; fallbackText: string }> = [
  { name: 'LazyAIChat', Comp: LazyAIChat, stub: 'AIChat', fallbackText: '加载 AI 助手...' },
  { name: 'LazyGitHubActivity', Comp: LazyGitHubActivity, stub: 'GitHubActivity', fallbackText: '加载 GitHub 活动...' },
  { name: 'LazyProjectDashboard', Comp: LazyProjectDashboard, stub: 'ProjectDashboard', fallbackText: '加载项目仪表盘...' },
  { name: 'LazyTaskBoard', Comp: LazyTaskBoard, stub: 'TaskBoard', fallbackText: '加载任务看板...' },
  { name: 'LazyActivityLog', Comp: LazyActivityLog, stub: 'ActivityLog', fallbackText: '加载活动日志...' },
  { name: 'LazyRealtimeDashboard', Comp: LazyRealtimeDashboard, stub: 'RealtimeDashboard', fallbackText: '加载实时仪表盘...' },
  { name: 'LazyTeamActivityTracker', Comp: LazyTeamActivityTracker, stub: 'TeamActivityTracker', fallbackText: '加载团队活动追踪...' },
  { name: 'LazyAnalyticsDashboard', Comp: LazyAnalyticsDashboard, stub: 'AnalyticsDashboard', fallbackText: '加载分析仪表盘...' },
  { name: 'LazyMetricsDashboard', Comp: LazyMetricsDashboard, stub: 'MetricsDashboard', fallbackText: '加载监控仪表盘...' },
  { name: 'LazyKnowledgeLatticeScene', Comp: LazyKnowledgeLatticeScene, stub: 'KnowledgeLatticeScene', fallbackText: '加载知识图谱...' },
  { name: 'LazyMeetingRoom', Comp: LazyMeetingRoom, stub: 'MeetingRoom', fallbackText: '加载会议房间...' },
  { name: 'LazyDataExportImport', Comp: LazyDataExportImport, stub: 'DataExportImport', fallbackText: '加载数据管理...' },
  { name: 'LazyGlobalSearch', Comp: LazyGlobalSearch, stub: 'GlobalSearch', fallbackText: '加载搜索...' },
  { name: 'LazyAnimatedProgressBar', Comp: LazyAnimatedProgressBar, stub: 'AnimatedProgressBar', fallbackText: '加载进度条...' },
  { name: 'LazyUserSettings', Comp: LazyUserSettings, stub: 'UserSettingsPage', fallbackText: '加载设置...' },
  { name: 'LazyFeedbackManagement', Comp: LazyFeedbackManagement, stub: 'FeedbackManagementPanel', fallbackText: '加载反馈管理...' },
  { name: 'LazyEnhancedFeedbackModal', Comp: LazyEnhancedFeedbackModal, stub: 'EnhancedFeedbackModal', fallbackText: '加载反馈表单...' },
]

beforeEach(() => {
  stubs.rendered.length = 0
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as any).requestIdleCallback
})

describe('T768 LazyComponents', () => {
  describe('LoadingFallback', () => {
    it('默认渲染「加载中...」文案', () => {
      render(<LoadingFallback />)
      expect(screen.getByText('加载中...')).toBeInTheDocument()
    })

    it('支持自定义 message', () => {
      render(<LoadingFallback message="正在准备数据" />)
      expect(screen.getByText('正在准备数据')).toBeInTheDocument()
    })

    it('透传 className 到容器', () => {
      const { container } = render(<LoadingFallback className="my-fb" />)
      expect(container.firstChild).toHaveClass('my-fb')
    })

    it('渲染 LoadingSpinner（role=status）', () => {
      render(<LoadingFallback />)
      expect(screen.getByRole('status')).toBeInTheDocument()
    })

    it('size 透传给 LoadingSpinner 的尺寸类名', () => {
      const { container } = render(<LoadingFallback size="lg" />)
      expect(container.innerHTML).toContain('w-12')
    })
  })

  describe('各懒加载组件包装', () => {
    LAZY_EXPORTS.forEach(({ name, Comp, stub, fallbackText }) => {
      it(`${name} 渲染 loading fallback 后渲染真实组件`, async () => {
        const C = Comp as React.ComponentType<any>
        render(<C />)
        expect(screen.getByText(fallbackText)).toBeInTheDocument()
        await waitFor(() => {
          expect(document.querySelector(`[data-stub="${stub}"]`)).toBeTruthy()
        })
      })

      it(`${name} 透传 props 给底层组件`, async () => {
        const C = Comp as React.ComponentType<any>
        render(<C foo="bar" n={7} />)
        await waitFor(() => {
          expect(document.querySelector(`[data-stub="${stub}"]`)).toBeTruthy()
        })
        const last = stubs.rendered[stubs.rendered.length - 1]
        expect(last.name).toBe(stub)
        expect(last.props.foo).toBe('bar')
        expect(last.props.n).toBe(7)
      })
    })

    it('LazyLazyLoadImage 使用自定义 fallback（minHeight 200px）', () => {
      render(<LazyLazyLoadImage src="/x.png" alt="X" />)
      const el = document.querySelector('div[style*="min-height: 200px"]')
      expect(el).toBeTruthy()
    })

    it('LazyLazyLoadImage 解析后渲染 LazyLoadImage 组件', async () => {
      render(<LazyLazyLoadImage src="/x.png" alt="X" />)
      await waitFor(() => {
        expect(document.querySelector('[data-stub="LazyLoadImage"]')).toBeTruthy()
      })
    })

    it('全部 18 个包装导出都已定义（非 undefined）', () => {
      const all = [
        LazyAIChat,
        LazyGitHubActivity,
        LazyProjectDashboard,
        LazyTaskBoard,
        LazyActivityLog,
        LazyRealtimeDashboard,
        LazyTeamActivityTracker,
        LazyAnalyticsDashboard,
        LazyMetricsDashboard,
        LazyKnowledgeLatticeScene,
        LazyMeetingRoom,
        LazyDataExportImport,
        LazyGlobalSearch,
        LazyAnimatedProgressBar,
        LazyUserSettings,
        LazyFeedbackManagement,
        LazyEnhancedFeedbackModal,
        LazyLazyLoadImage,
      ]
      expect(all).toHaveLength(18)
      all.forEach(c => expect(c).toBeTruthy())
    })
  })

  describe('createLoadingFallback', () => {
    it('返回带 displayName 的组件', () => {
      const Fallback = createLoadingFallback('自定义加载', 'lg', 'fb-class')
      expect(typeof Fallback).toBe('function')
      expect((Fallback as any).displayName).toBe('LoadingFallback(自定义加载)')
    })

    it('渲染自定义 message', () => {
      const Fallback = createLoadingFallback('自定义加载')
      render(<Fallback />)
      expect(screen.getByText('自定义加载')).toBeInTheDocument()
    })

    it('默认 size 为 md、自定义 className 生效', () => {
      const Fallback = createLoadingFallback('另一个', 'md', 'cls-x')
      const { container } = render(<Fallback />)
      expect(container.firstChild).toHaveClass('cls-x')
    })
  })

  describe('预加载 API', () => {
    it('preloadComponent 调用传入的 loader', () => {
      const loader = vi.fn().mockResolvedValue({ default: () => null })
      preloadComponent(loader as any)
      expect(loader).toHaveBeenCalledTimes(1)
      expect(loader).toHaveBeenCalledWith()
    })

    it('preloadComponent 同步返回 undefined（不等待 loader 结果）', () => {
      const loader = vi.fn(() => Promise.resolve({ default: () => null }))
      const ret = preloadComponent(loader as any)
      expect(ret).toBeUndefined()
    })

    it('preloadComponent 的 loader 不被传入额外参数', () => {
      const loader = vi.fn(() => Promise.resolve({ default: () => null }))
      preloadComponent(loader as any)
      expect(loader.mock.calls[0]).toEqual([])
    })

    it('preloadComponents 在无 requestIdleCallback 时降级为 setTimeout', () => {
      vi.useFakeTimers()
      const saved = (globalThis as any).requestIdleCallback
      delete (globalThis as any).requestIdleCallback
      const a = vi.fn()
      const b = vi.fn()
      preloadComponents([a, b])
      expect(a).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(a).toHaveBeenCalledTimes(1)
      expect(b).toHaveBeenCalledTimes(1)
      if (saved) (globalThis as any).requestIdleCallback = saved
    })

    it('preloadComponents 优先使用 requestIdleCallback', () => {
      const idleCb = vi.fn()
      ;(globalThis as any).requestIdleCallback = idleCb
      const a = vi.fn()
      preloadComponents([a])
      expect(idleCb).toHaveBeenCalledTimes(1)
      expect(typeof idleCb.mock.calls[0][0]).toBe('function')
      idleCb.mock.calls[0][0]()
      expect(a).toHaveBeenCalledTimes(1)
    })

    it('preloadComponents 空数组不报错', () => {
      vi.useFakeTimers()
      expect(() => preloadComponents([])).not.toThrow()
      vi.advanceTimersByTime(1000)
    })
  })
})
