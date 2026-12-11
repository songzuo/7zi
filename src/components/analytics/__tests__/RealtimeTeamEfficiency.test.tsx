/**
 * RealtimeTeamEfficiency Component Tests
 * T770 — src/components/analytics/RealtimeTeamEfficiency.tsx
 *
 * 覆盖：指标卡片派生与数值格式化（number / percentage / duration 三种 format）、
 * 趋势派生（up / down / stable / 无趋势）、效率评分派生与配色分档、
 * 明细面板（利用率、人均任务、队列、空闲代理）、locale 文案、
 * 空态（metrics=null → Loading）、showDetails 开关、className 透传、
 * 外部推送（rerender）后的重派生。
 *
 * 只桩外部边界：lucide-react 图标（绘制层）。派生逻辑全部真跑。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import RealtimeTeamEfficiency from '../RealtimeTeamEfficiency'
import type { TeamEfficiencyMetrics } from '@/lib/types/analytics/realtime'

// ---------------------------------------------------------------------------
// 外部边界桩：图标绘制层（两棵树统一，避免全局 lucide mock 清单差异）
// ---------------------------------------------------------------------------
vi.mock('lucide-react', () => {
  const mk = (name: string) => (props: { className?: string }) => (
    <span data-lucide={name} className={props?.className} />
  )
  return {
    Users: mk('Users'),
    Clock: mk('Clock'),
    TrendingUp: mk('TrendingUp'),
    Activity: mk('Activity'),
    Zap: mk('Zap'),
    BarChart3: mk('BarChart3'),
    ArrowUp: mk('ArrowUp'),
    ArrowDown: mk('ArrowDown'),
    Minus: mk('Minus'),
  }
})

/** 构造一份完整的指标对象 */
function makeMetrics(overrides: Partial<TeamEfficiencyMetrics> = {}): TeamEfficiencyMetrics {
  return {
    timestamp: '2026-12-10T05:00:00.000Z',
    agentsOnline: 10,
    agentsIdle: 2,
    agentsWorking: 8,
    tasksPerHour: 120,
    averageTaskDuration: 45,
    taskSuccessRate: 90,
    throughput: 55,
    queueSize: 7,
    ...overrides,
  }
}

/** 全零的历史指标（用于「previous 为 0 不派生趋势」） */
function zeroMetrics(): TeamEfficiencyMetrics {
  return makeMetrics({
    agentsOnline: 0,
    agentsIdle: 0,
    agentsWorking: 0,
    tasksPerHour: 0,
    averageTaskDuration: 0,
    taskSuccessRate: 0,
    throughput: 0,
    queueSize: 0,
  })
}

/** 指标卡片的值元素 */
function cardValues(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('p.text-lg.font-bold')).map(el => el.textContent ?? '')
}

/** 效率条元素 */
function efficiencyBar(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('div.h-full.rounded-full.transition-all')
}

describe('RealtimeTeamEfficiency', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  // -------------------------------------------------------------------------
  // 1. 指标卡片渲染与数值格式化
  // -------------------------------------------------------------------------
  describe('指标卡片渲染', () => {
    it('渲染 6 张指标卡片', () => {
      const { container } = render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(container.querySelectorAll('p.text-lg.font-bold').length).toBe(6)
    })

    it('渲染全部指标标签（英文）', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getByText('Agents Online')).toBeTruthy()
      expect(screen.getByText('Agents Working')).toBeTruthy()
      expect(screen.getByText('Tasks/Hour')).toBeTruthy()
      expect(screen.getByText('Avg Duration')).toBeTruthy()
      expect(screen.getByText('Success Rate')).toBeTruthy()
      expect(screen.getByText('Throughput')).toBeTruthy()
    })

    it('locale=zh 时使用中文标签', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} locale="zh" />)
      expect(screen.getByText('在线代理')).toBeTruthy()
      expect(screen.getByText('工作中代理')).toBeTruthy()
      expect(screen.getByText('每小时任务')).toBeTruthy()
      expect(screen.getByText('平均任务时长')).toBeTruthy()
      expect(screen.getByText('成功率')).toBeTruthy()
      expect(screen.getByText('吞吐量')).toBeTruthy()
    })

    it('number 格式使用千分位且保留 0 位小数', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ agentsOnline: 12345, throughput: 6789 })} />
      )
      const values = cardValues(container)
      expect(values).toContain('12,345')
      expect(values).toContain('6,789')
    })

    it('number 格式对 0 位小数做四舍五入', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ agentsOnline: 12.7 })} />
      )
      expect(cardValues(container)).toContain('13')
    })

    it('tasksPerHour 保留 1 位小数', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ tasksPerHour: 12.345 })} />
      )
      expect(cardValues(container)).toContain('12.3')
    })

    it('percentage 格式输出带百分号的 1 位小数', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ taskSuccessRate: 88.55 })} />
      )
      expect(cardValues(container)).toContain('88.5%')
    })

    it('percentage 格式在 0 位与 100 处保持 1 位小数', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ taskSuccessRate: 100 })} />
      )
      expect(cardValues(container)).toContain('100.0%')
    })

    it('duration 格式：小于 60 秒输出秒', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ averageTaskDuration: 45.6 })} />
      )
      expect(cardValues(container)).toContain('46s')
    })

    it('duration 格式：小于 1 小时输出分钟', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ averageTaskDuration: 125 })} />
      )
      expect(cardValues(container)).toContain('2.1m')
    })

    it('duration 格式：大于等于 1 小时输出小时', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ averageTaskDuration: 7200 })} />
      )
      expect(cardValues(container)).toContain('2.0h')
    })

    it('duration 格式边界：正好 60 秒走分钟分支', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ averageTaskDuration: 60 })} />
      )
      expect(cardValues(container)).toContain('1.0m')
    })

    it('duration 格式边界：正好 3600 秒走小时分支', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ averageTaskDuration: 3600 })} />
      )
      expect(cardValues(container)).toContain('1.0h')
    })
  })

  // -------------------------------------------------------------------------
  // 2. 趋势派生
  // -------------------------------------------------------------------------
  describe('趋势', () => {
    it('无 previousMetrics 时不渲染趋势箭头', () => {
      const { container } = render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(container.querySelectorAll('[data-lucide="ArrowUp"]').length).toBe(0)
      expect(container.querySelectorAll('[data-lucide="ArrowDown"]').length).toBe(0)
      expect(container.querySelectorAll('[data-lucide="Minus"]').length).toBe(0)
    })

    it('指标上升时渲染向上箭头', () => {
      const { container } = render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 12 })}
          previousMetrics={makeMetrics({ agentsOnline: 10 })}
        />
      )
      expect(container.querySelectorAll('[data-lucide="ArrowUp"]').length).toBeGreaterThan(0)
    })

    it('指标下降时渲染向下箭头', () => {
      const { container } = render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 8 })}
          previousMetrics={makeMetrics({ agentsOnline: 10 })}
        />
      )
      expect(container.querySelectorAll('[data-lucide="ArrowDown"]').length).toBeGreaterThan(0)
    })

    it('变化幅度小于 0.1% 时视为稳定并渲染横线图标', () => {
      const { container } = render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 1000 })}
          previousMetrics={makeMetrics({ agentsOnline: 1000.5 })}
        />
      )
      expect(container.querySelectorAll('[data-lucide="Minus"]').length).toBeGreaterThan(0)
    })

    it('previous 全部为 0 时不派生任何趋势', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ agentsOnline: 5 })} previousMetrics={zeroMetrics()} />
      )
      expect(container.querySelectorAll('[data-lucide="ArrowUp"]').length).toBe(0)
      expect(container.querySelectorAll('[data-lucide="ArrowDown"]').length).toBe(0)
      expect(container.querySelectorAll('[data-lucide="Minus"]').length).toBe(0)
    })

    it('趋势百分比显示 1 位小数', () => {
      render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 11 })}
          previousMetrics={makeMetrics({ agentsOnline: 10 })}
        />
      )
      expect(screen.getByText('10.0%')).toBeTruthy()
    })

    it('趋势百分比取绝对值（下降也显示正数幅度）', () => {
      render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 9 })}
          previousMetrics={makeMetrics({ agentsOnline: 10 })}
        />
      )
      expect(screen.getByText('10.0%')).toBeTruthy()
    })
  })

  // -------------------------------------------------------------------------
  // 3. 效率评分派生
  // -------------------------------------------------------------------------
  describe('效率评分', () => {
    it('按 成功率*0.4 + 利用率*0.3 + 吞吐*0.3 派生评分', () => {
      // success 90*0.4=36 ; utilization (8/10)*100=80 → 24 ; throughput min(120,100)=100 → 30
      // 合计 90.0
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getAllByText('90.0').length).toBeGreaterThan(0)
    })

    it('agentsOnline=0 时利用率为 0', () => {
      // success 90*0.4=36 ; utilization 0 ; throughput min(120,100)=100 → 30 → 66.0
      render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 0, agentsWorking: 0, agentsIdle: 0 })}
        />
      )
      expect(screen.getAllByText('66.0').length).toBeGreaterThan(0)
    })

    it('吞吐分上限被截断到 100（tasksPerHour 远超 100 不再加分）', () => {
      render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ tasksPerHour: 5000 })} />
      )
      // success 36 + utilization 24 + 30 = 90.0（与 tasksPerHour=120 相同）
      expect(screen.getAllByText('90.0').length).toBeGreaterThan(0)
    })

    it('评分低于 60 时效率条为红色', () => {
      const { container } = render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({
            taskSuccessRate: 0,
            agentsOnline: 0,
            agentsWorking: 0,
            tasksPerHour: 0,
          })}
        />
      )
      expect(efficiencyBar(container)?.className).toContain('bg-red-500')
    })

    it('评分介于 60 与 80 时效率条为黄色', () => {
      const { container } = render(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({
            taskSuccessRate: 100,
            agentsOnline: 0,
            agentsWorking: 0,
            tasksPerHour: 100,
          })}
        />
      )
      // 40 + 0 + 30 = 70.0
      expect(screen.getAllByText('70.0').length).toBeGreaterThan(0)
      expect(efficiencyBar(container)?.className).toContain('bg-yellow-500')
    })

    it('评分高于 80 时效率条为绿色', () => {
      const { container } = render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(efficiencyBar(container)?.className).toContain('bg-green-500')
    })

    it('效率条宽度与评分一致', () => {
      const { container } = render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(efficiencyBar(container)?.style.width).toBe('90%')
    })

    it('渲染效率评分标题', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getByText('Efficiency Score')).toBeTruthy()
      expect(screen.getByText('Overall Efficiency')).toBeTruthy()
    })
  })

  // -------------------------------------------------------------------------
  // 4. 明细面板
  // -------------------------------------------------------------------------
  describe('明细面板', () => {
    it('渲染空闲代理与队列大小', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getByText('Agents Idle')).toBeTruthy()
      expect(screen.getByText('Queue Size')).toBeTruthy()
      expect(screen.getByText('Details')).toBeTruthy()
    })

    it('agentsOnline>0 时渲染利用率', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getByText('Utilization')).toBeTruthy()
      expect(screen.getByText('80.0%')).toBeTruthy()
    })

    it('agentsOnline=0 时不渲染利用率', () => {
      render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ agentsOnline: 0, agentsWorking: 0 })} />
      )
      expect(screen.queryByText('Utilization')).toBeNull()
    })

    it('agentsWorking>0 时渲染人均任务', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getByText('Tasks/Agent/Hour')).toBeTruthy()
      expect(screen.getByText('15.00')).toBeTruthy() // 120 / 8
    })

    it('agentsWorking=0 时不渲染人均任务', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics({ agentsWorking: 0 })} />)
      expect(screen.queryByText('Tasks/Agent/Hour')).toBeNull()
    })

    it('showDetails=false 时不渲染明细面板', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} showDetails={false} />)
      expect(screen.queryByText('Details')).toBeNull()
      expect(screen.queryByText('Queue Size')).toBeNull()
    })

    it('showDetails=true 时渲染明细面板', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} showDetails={true} />)
      expect(screen.getByText('Details')).toBeTruthy()
    })
  })

  // -------------------------------------------------------------------------
  // 5. 空态 / 错误态
  // -------------------------------------------------------------------------
  describe('空态', () => {
    it('metrics=null 时渲染 Loading 空态', () => {
      render(<RealtimeTeamEfficiency metrics={null} />)
      expect(screen.getByText('Loading...')).toBeTruthy()
      expect(screen.queryByText('Team Efficiency')).toBeNull()
    })

    it('metrics=null 且 locale=zh 时渲染中文加载态', () => {
      render(<RealtimeTeamEfficiency metrics={null} locale="zh" />)
      expect(screen.getByText('加载中...')).toBeTruthy()
    })

    it('metrics=null 时不渲染任何指标卡片', () => {
      const { container } = render(<RealtimeTeamEfficiency metrics={null} />)
      expect(container.querySelectorAll('p.text-lg.font-bold').length).toBe(0)
    })

    it('metrics=null 时不渲染效率条', () => {
      const { container } = render(<RealtimeTeamEfficiency metrics={null} />)
      expect(efficiencyBar(container)).toBeNull()
    })
  })

  // -------------------------------------------------------------------------
  // 6. 头部 / className / 时间戳
  // -------------------------------------------------------------------------
  describe('头部', () => {
    it('渲染标题与最后更新时间', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getByText('Team Efficiency')).toBeTruthy()
      expect(screen.getByText(/Last Updated/)).toBeTruthy()
    })

    it('locale=zh 时标题为中文', () => {
      render(<RealtimeTeamEfficiency metrics={makeMetrics()} locale="zh" />)
      expect(screen.getByText('团队工作效率')).toBeTruthy()
      expect(screen.getByText(/最后更新/)).toBeTruthy()
    })

    it('className 透传到根容器', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics()} className="eff-panel" />
      )
      expect(container.firstElementChild?.className).toContain('eff-panel')
    })

    it('无时间戳字段时不渲染 Last Updated 段落', () => {
      const m = makeMetrics()
      // timestamp 是必填字段，用空串模拟"无时间戳"
      render(<RealtimeTeamEfficiency metrics={{ ...m, timestamp: '' }} />)
      expect(screen.queryByText(/Last Updated/)).toBeNull()
    })
  })

  // -------------------------------------------------------------------------
  // 7. 外部推送边界（WebSocket / SSE 推送后的重渲染）
  // -------------------------------------------------------------------------
  describe('外部推送边界', () => {
    it('外部推送新指标后重渲染反映最新数值', () => {
      const { rerender, container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics()} />
      )
      expect(cardValues(container)).toContain('10')

      rerender(<RealtimeTeamEfficiency metrics={makeMetrics({ agentsOnline: 42 })} />)
      expect(cardValues(container)).toContain('42')
    })

    it('从有数据切到 null 走空态分支', () => {
      const { rerender } = render(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      rerender(<RealtimeTeamEfficiency metrics={null} />)
      expect(screen.getByText('Loading...')).toBeTruthy()
    })

    it('从 null 切到有数据恢复正常渲染', () => {
      const { rerender } = render(<RealtimeTeamEfficiency metrics={null} />)
      rerender(<RealtimeTeamEfficiency metrics={makeMetrics()} />)
      expect(screen.getByText('Team Efficiency')).toBeTruthy()
      expect(screen.queryByText('Loading...')).toBeNull()
    })

    it('locale=zh 时切换 previousMetrics 仍能派生上升趋势', () => {
      // 覆盖 locale 派生的趋势标签分支
      const { rerender, container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ agentsOnline: 12 })} locale="zh" />
      )
      rerender(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 12 })}
          previousMetrics={makeMetrics({ agentsOnline: 10 })}
          locale="zh"
        />
      )
      expect(container.querySelectorAll('[data-lucide="ArrowUp"]').length).toBeGreaterThan(0)
    })

    it('locale=zh 时效率评分标题与效率条标题为中文', () => {
      const { container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics()} locale="zh" />
      )
      expect(screen.getByText('效率评分')).toBeTruthy()
      expect(screen.getByText('整体效率')).toBeTruthy()
      expect(efficiencyBar(container)?.className).toContain('bg-green-500')
    })

    it('切换 previousMetrics 会重新派生趋势', () => {
      const { rerender, container } = render(
        <RealtimeTeamEfficiency metrics={makeMetrics({ agentsOnline: 12 })} />
      )
      expect(container.querySelectorAll('[data-lucide="ArrowUp"]').length).toBe(0)
      rerender(
        <RealtimeTeamEfficiency
          metrics={makeMetrics({ agentsOnline: 12 })}
          previousMetrics={makeMetrics({ agentsOnline: 10 })}
        />
      )
      expect(container.querySelectorAll('[data-lucide="ArrowUp"]').length).toBeGreaterThan(0)
    })
  })
})
