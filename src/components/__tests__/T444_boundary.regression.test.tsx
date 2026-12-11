/**
 * @fileoverview T444 边界回归测试
 * @description 覆盖本轮修复涉及的边界场景：
 *  1. ai-report: parseQuery 聚合关键词边界 / recommendChartType 阈值边界
 *  2. MemberCard: 选择模式 hover 类名边界（选中 / 未选中）
 *  3. Button: 各尺寸档位 class 边界
 *  4. AnimatedProgressBar: WaveProgress 自定义尺寸边界
 *  5. ErrorBoundary: 返回首页路由边界
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { parseQuery } from '../ai-report/QueryParser'
import { recommendChartType } from '../ai-report/charts/ChartRenderer'
import { Button } from '../ui/Button'
import { WaveProgress } from '../AnimatedProgressBar'
import { MemberCard } from '../MemberCard'
import { ErrorBoundary } from '../ErrorBoundary'
import type { UnifiedTeamMember } from '@/types/members'

// ErrorBoundary 的「返回首页」走 next/navigation 的 router.push('/')
const mockRouterPush = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockRouterPush,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
    pathname: '/',
    query: {},
    asPath: '/',
  }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}))

// ============================================================================
// 1. parseQuery 边界
// ============================================================================
describe('T444 · parseQuery 边界回归', () => {
  it('「本月销售总额」应识别为 aggregation 并产出聚合函数', () => {
    const result = parseQuery('本月销售总额')

    expect(result.intent).toBe('aggregation')
    expect(result.aggregations.length).toBeGreaterThan(0)
    expect(result.aggregations.some(a => a.function === 'sum')).toBe(true)
  })

  it('「总额」与「总计」都应被识别为 sum 聚合', () => {
    expect(parseQuery('本月销售总额').aggregations.some(a => a.function === 'sum')).toBe(true)
    expect(parseQuery('本月销售总计').aggregations.some(a => a.function === 'sum')).toBe(true)
  })

  it('无法识别意图的查询应回退到 unknown 且不产生聚合', () => {
    const result = parseQuery('zzzz qqqq')

    expect(result.intent).toBe('unknown')
    expect(result.aggregations).toHaveLength(0)
    expect(result.confidence).toBeLessThan(0.5)
  })

  it('时间范围与 limit 边界：本周 + 前10名', () => {
    const result = parseQuery('本周订单数量前10名')

    expect(result.timeRange?.preset).toBe('week')
    expect(result.limit).toBe(10)
  })
})

// ============================================================================
// 2. recommendChartType 阈值边界
// ============================================================================
describe('T444 · recommendChartType 阈值回归', () => {
  it('distribution 在阈值 <= 5 时返回 pie', () => {
    expect(recommendChartType('distribution', 1, 1)).toBe('pie')
    expect(recommendChartType('distribution', 5, 1)).toBe('pie')
  })

  it('distribution 在阈值 > 5 时返回 bar', () => {
    expect(recommendChartType('distribution', 6, 1)).toBe('bar')
    expect(recommendChartType('distribution', 20, 1)).toBe('bar')
  })

  it('distribution 的阈值不随维度数变化', () => {
    expect(recommendChartType('distribution', 5, 3)).toBe('pie')
    expect(recommendChartType('distribution', 6, 3)).toBe('bar')
  })

  it('其它意图的推荐结果保持稳定', () => {
    expect(recommendChartType('trend', 10, 1)).toBe('line')
    expect(recommendChartType('comparison', 10, 2)).toBe('bar')
    expect(recommendChartType('ranking', 10, 1)).toBe('bar')
  })
})

// ============================================================================
// 3. Button 尺寸档位
// ============================================================================
describe('T444 · Button 尺寸档位回归', () => {
  it('xs 使用 px-3 py-1.5 text-xs', () => {
    render(<Button size="xs">XS</Button>)
    expect(screen.getByRole('button')).toHaveClass('px-3', 'py-1.5', 'text-xs')
  })

  it('sm 使用 px-3 py-2 text-sm', () => {
    render(<Button size="sm">SM</Button>)
    expect(screen.getByRole('button')).toHaveClass('px-3', 'py-2', 'text-sm')
  })

  it('md 使用 px-4 py-2 text-base', () => {
    render(<Button size="md">MD</Button>)
    expect(screen.getByRole('button')).toHaveClass('px-4', 'py-2', 'text-base')
  })
})

// ============================================================================
// 4. WaveProgress 自定义尺寸
// ============================================================================
describe('T444 · WaveProgress 尺寸回归', () => {
  it('自定义尺寸应写入 px 单位的 style', () => {
    render(<WaveProgress value={50} size={150} />)

    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveStyle({ width: '150px', height: '150px' })
  })

  it('默认尺寸为 100px', () => {
    render(<WaveProgress value={50} />)

    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveStyle({ width: '100px', height: '100px' })
  })
})

// ============================================================================
// 5. MemberCard 选择模式 hover
// ============================================================================
describe('T444 · MemberCard 选择模式 hover 回归', () => {
  const mockMember = {
    id: 'm1',
    name: '测试成员',
    role: '开发者',
    provider: 'openai',
    status: 'online',
    emoji: '🐱',
    avatar: '/avatar.png',
    completedTasks: 10,
  } as unknown as UnifiedTeamMember

  it('选择模式且未选中时应带 hover 背景色类', () => {
    const { container } = render(<MemberCard member={mockMember} isSelectionMode />)

    const card = container.querySelector('.hover\\:bg-blue-50')
    expect(card).toBeInTheDocument()
  })

  it('选择模式且已选中时仍保留 hover 背景色类', () => {
    const { container } = render(<MemberCard member={mockMember} isSelectionMode isSelected />)

    const card = container.querySelector('.hover\\:bg-blue-50')
    expect(card).toBeInTheDocument()
  })

  it('非选择模式不应用选择态的 hover 背景色类', () => {
    const { container } = render(<MemberCard member={mockMember} />)

    expect(container.querySelector('.hover\\:bg-blue-50')).toBeNull()
    expect(container.querySelector('.hover\\:-translate-y-1')).toBeInTheDocument()
  })
})

// ============================================================================
// 6. ErrorBoundary 返回首页
// ============================================================================
describe('T444 · ErrorBoundary 返回首页回归', () => {
  beforeEach(() => {
    mockRouterPush.mockClear()
  })

  it('点击「返回首页」应调用 router.push(\'/\')', () => {
    const error = new Error('Test error')
    render(<ErrorBoundary error={error} reset={vi.fn()} showHomeButton />)

    fireEvent.click(screen.getByText('返回首页'))
    expect(mockRouterPush).toHaveBeenCalledWith('/')
  })
})
