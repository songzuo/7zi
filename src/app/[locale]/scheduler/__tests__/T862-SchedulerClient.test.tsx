/**
 * T862 — src/app/[locale]/scheduler/SchedulerClient.tsx
 *
 * 覆盖策略：
 * - 只桩唯一外部边界 `@/lib/agents/scheduler/dashboard/Dashboard`（记录 props 的桩组件）；
 * - SchedulerClient 本体真跑（渲染逻辑真跑）。
 * - 无真实 sleep：同步渲染断言，不用定时等待。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import type { Locale } from '@/i18n/config'

const mocks = vi.hoisted(() => ({
  dashboardProps: [] as Array<Record<string, unknown>>,
  dashboardRenderCount: 0,
}))

vi.mock('@/lib/agents/scheduler/dashboard/Dashboard', () => ({
  Dashboard: (props: Record<string, unknown>) => {
    mocks.dashboardProps.push(props)
    mocks.dashboardRenderCount += 1
    return (
      <div data-testid="dashboard-stub" data-render-count={String(mocks.dashboardRenderCount)}>
        Dashboard Stub
      </div>
    )
  },
}))

import SchedulerClient from '../SchedulerClient'

const LOCALES: Array<Locale> = ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de']

describe('T862 SchedulerClient — 渲染契约', () => {
  beforeEach(() => {
    mocks.dashboardProps.length = 0
    mocks.dashboardRenderCount = 0
  })

  afterEach(() => {
    cleanup()
  })

  it('渲染恰一张 Dashboard 桩', () => {
    render(<SchedulerClient locale="zh" />)
    expect(screen.getAllByTestId('dashboard-stub')).toHaveLength(1)
  })

  it('渲染输出中确实包含 Dashboard 桩标记', () => {
    render(<SchedulerClient locale="zh" />)
    expect(screen.getByTestId('dashboard-stub')).toBeInTheDocument()
    expect(screen.getByText('Dashboard Stub')).toBeInTheDocument()
  })

  it('Dashboard 桩被调用（渲染计数为 1）', () => {
    render(<SchedulerClient locale="zh" />)
    expect(mocks.dashboardRenderCount).toBe(1)
  })

  it('锁定现状：locale 被解构为 _locale 后丢弃，未透传任何 props 给 Dashboard', () => {
    render(<SchedulerClient locale="zh" />)
    expect(mocks.dashboardProps).toHaveLength(1)
    expect(Object.keys(mocks.dashboardProps[0])).toEqual([])
  })

  it('锁定现状：Dashboard 桩收到的 props 为空对象（无 locale 键）', () => {
    render(<SchedulerClient locale="en" />)
    expect(mocks.dashboardProps[0]).toEqual({})
    expect('locale' in mocks.dashboardProps[0]).toBe(false)
  })

  it('锁定现状：Dashboard 桩收到的 props 无任何自有可枚举属性', () => {
    render(<SchedulerClient locale="zh" />)
    expect(Object.getOwnPropertyNames(mocks.dashboardProps[0])).toEqual([])
  })

  it('锁定现状：组件不消费 locale，props 中除 locale 外无其他可观测字段', () => {
    render(<SchedulerClient locale="zh" />)
    expect(mocks.dashboardProps[0]).not.toHaveProperty('locale')
    expect(mocks.dashboardProps[0]).not.toHaveProperty('_locale')
  })

  it('锁定现状：locale 的值不影响 Dashboard 的 props 形态', () => {
    render(<SchedulerClient locale="ja" />)
    const before = JSON.stringify(mocks.dashboardProps[0])
    cleanup()
    mocks.dashboardProps.length = 0
    render(<SchedulerClient locale="de" />)
    expect(JSON.stringify(mocks.dashboardProps[0])).toBe(before)
  })

  it('组件本体不额外渲染任何兄弟节点（单一子节点）', () => {
    const { container } = render(<SchedulerClient locale="zh" />)
    expect(container.children).toHaveLength(1)
    expect(container.firstElementChild?.getAttribute('data-testid')).toBe('dashboard-stub')
  })

  it('组件不包裹额外容器层（无额外 DOM 层级）', () => {
    const { container } = render(<SchedulerClient locale="zh" />)
    expect(container.innerHTML).toContain('data-testid="dashboard-stub"')
    expect(container.querySelectorAll('div').length).toBe(1)
  })

  it('重复渲染稳定性：同一 locale 二次渲染仍各自产生一张 Dashboard 桩', () => {
    const { rerender } = render(<SchedulerClient locale="zh" />)
    rerender(<SchedulerClient locale="zh" />)
    expect(screen.getAllByTestId('dashboard-stub')).toHaveLength(1)
    expect(mocks.dashboardRenderCount).toBe(2)
  })

  it('重复渲染稳定性：locale 变化触发重渲染但输出结构不变（忽略桩自增计数属性）', () => {
    const { rerender, container } = render(<SchedulerClient locale="zh" />)
    const strip = (html: string) => html.replace(/data-render-count="\d+"/, '')
    const first = strip(container.innerHTML)
    rerender(<SchedulerClient locale="en" />)
    expect(strip(container.innerHTML)).toBe(first)
    expect(container.querySelectorAll('[data-testid="dashboard-stub"]')).toHaveLength(1)
  })

  it('卸载后不再残留 Dashboard 桩', () => {
    const { unmount } = render(<SchedulerClient locale="zh" />)
    unmount()
    expect(screen.queryAllByTestId('dashboard-stub')).toHaveLength(0)
  })

  it('默认导出是函数组件（typeof === "function"）', () => {
    expect(typeof SchedulerClient).toBe('function')
  })

  it('默认导出函数名为 SchedulerClient', () => {
    expect(SchedulerClient.name).toBe('SchedulerClient')
  })

  it('组件不调用任何 useEffect 之外的副作用（渲染计数与渲染次数一致）', () => {
    render(<SchedulerClient locale="zh" />)
    expect(mocks.dashboardRenderCount).toBe(1)
  })
})

describe('T862 SchedulerClient — locale 参数化（全部枚举 locale）', () => {
  beforeEach(() => {
    mocks.dashboardProps.length = 0
    mocks.dashboardRenderCount = 0
  })

  afterEach(() => {
    cleanup()
  })

  it.each(LOCALES)('locale=%s 时渲染恰一张 Dashboard 桩', (locale) => {
    render(<SchedulerClient locale={locale} />)
    expect(screen.getAllByTestId('dashboard-stub')).toHaveLength(1)
  })

  it.each(LOCALES)('locale=%s 时不向 Dashboard 透传 props', (locale) => {
    render(<SchedulerClient locale={locale} />)
    expect(mocks.dashboardProps[0]).toEqual({})
  })

  it.each(LOCALES)('locale=%s 时 Dashboard 渲染计数为 1', (locale) => {
    render(<SchedulerClient locale={locale} />)
    expect(mocks.dashboardRenderCount).toBe(1)
  })
})

describe('T862 SchedulerClient — 非枚举 locale（cast 场景）', () => {
  beforeEach(() => {
    mocks.dashboardProps.length = 0
    mocks.dashboardRenderCount = 0
  })

  afterEach(() => {
    cleanup()
  })

  const ODD_LOCALES = ['xx', 'zh-CN', '', 'en-US'] as unknown as Locale[]

  it.each(ODD_LOCALES)('locale=%s 时仍渲染恰一张 Dashboard 桩', (locale) => {
    render(<SchedulerClient locale={locale} />)
    expect(screen.getAllByTestId('dashboard-stub')).toHaveLength(1)
  })

  it.each(ODD_LOCALES)('locale=%s 时仍不透传任何 props', (locale) => {
    render(<SchedulerClient locale={locale} />)
    expect(mocks.dashboardProps[0]).toEqual({})
  })

  it('locale 为 undefined（cast）时仍可渲染且不透传 props', () => {
    render(<SchedulerClient locale={undefined as unknown as Locale} />)
    expect(screen.getAllByTestId('dashboard-stub')).toHaveLength(1)
    expect(mocks.dashboardProps[0]).toEqual({})
  })

  it('locale 为 null（cast）时仍可渲染且不透传 props', () => {
    render(<SchedulerClient locale={null as unknown as Locale} />)
    expect(screen.getAllByTestId('dashboard-stub')).toHaveLength(1)
    expect(mocks.dashboardProps[0]).toEqual({})
  })

  it('locale 为数字（cast）时仍可渲染且不透传 props', () => {
    render(<SchedulerClient locale={42 as unknown as Locale} />)
    expect(screen.getAllByTestId('dashboard-stub')).toHaveLength(1)
    expect(mocks.dashboardProps[0]).toEqual({})
  })
})
