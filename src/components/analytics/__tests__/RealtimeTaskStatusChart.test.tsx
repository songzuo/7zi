/**
 * RealtimeTaskStatusChart Component Tests
 * T771 — src/components/analytics/RealtimeTaskStatusChart.tsx
 *
 * 覆盖：总数聚合（total = 各状态之和）、百分比派生（各状态占比）、
 * 环形图分段几何（strokeDasharray / strokeDashoffset / 起始角累加）、
 * 图例仅展示 count>0 的状态、百分比一位小数、状态条宽度与 title、
 * 变化量（delta>0 加 "+"、delta<0 原值、showChanges 开关）、
 * 空态（distribution=null → Loading）、locale 中英文、
 * className 透传、外部推送新分布后的重派生。
 *
 * 只桩外部边界：lucide-react 图标（绘制层）。聚合与格式化全部真跑。
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import RealtimeTaskStatusChart from '../RealtimeTaskStatusChart'
import type { TaskStatusDistribution } from '@/lib/types/analytics/realtime'

// ---------------------------------------------------------------------------
// 外部边界桩：图标绘制层
// ---------------------------------------------------------------------------
vi.mock('lucide-react', () => {
  const mk = (name: string) => (props: { className?: string }) => (
    <span data-lucide={name} className={props?.className} />
  )
  return {
    CheckCircle: mk('CheckCircle'),
    Clock: mk('Clock'),
    XCircle: mk('XCircle'),
    PauseCircle: mk('PauseCircle'),
    AlertCircle: mk('AlertCircle'),
  }
})

/** 构造状态分布 */
function makeDistribution(
  overrides: Partial<TaskStatusDistribution['statuses']> = {},
  extra: Partial<TaskStatusDistribution> = {}
): TaskStatusDistribution {
  return {
    timestamp: '2026-12-10T05:00:00.000Z',
    statuses: {
      submitted: 0,
      running: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      pending: 0,
      ...overrides,
    },
    ...extra,
  }
}

/** 环形图分段圆（排除背景圆：背景圆 stroke=currentColor 且没有 strokeDasharray） */
function donutSegments(container: HTMLElement): SVGCircleElement[] {
  return Array.from(container.querySelectorAll('circle')).filter(
    el => el.getAttribute('stroke-dasharray') !== null
  ) as SVGCircleElement[]
}

/** 头部总数（header 里的 span） */
function headerTotal(container: HTMLElement): string {
  const header = container.querySelector('div.border-b') as HTMLElement
  const span = header.querySelector('span.font-semibold') as HTMLElement
  return span.textContent ?? ''
}

/** 图例中的状态计数（text-sm font-semibold 的 span） */
function legendCounts(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('span.text-sm.font-semibold')).map(
    el => el.textContent ?? ''
  )
}

/** 状态条（底部堆叠条）分段 */
function statusBarSegments(container: HTMLElement): HTMLElement[] {
  const bar = container.querySelector('div.flex.h-4.overflow-hidden.rounded-full')
  return bar ? Array.from(bar.children) as HTMLElement[] : []
}

describe('RealtimeTaskStatusChart', () => {
  afterEach(() => {
    cleanup()
  })

  // -------------------------------------------------------------------------
  // 1. 聚合与百分比派生
  // -------------------------------------------------------------------------
  describe('总数与百分比聚合', () => {
    it('总数为各状态计数之和', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 10, running: 5, failed: 2, pending: 3 })}
        />
      )
      expect(headerTotal(container)).toBe('20')
      expect(screen.getByText(/Total Tasks:/)).toBeTruthy()
    })

    it('总数使用千分位格式化', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 1234, running: 2345 })}
        />
      )
      expect(headerTotal(container)).toBe('3,579')
    })

    it('各状态百分比保留一位小数', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 1, running: 1, failed: 1 })}
        />
      )
      // 1/3 = 33.333...% → 33.3%
      expect(container.textContent).toContain('33.3%')
    })

    it('百分比按真实占比派生（50/25/25）', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 50, running: 25, pending: 25 })}
        />
      )
      expect(container.textContent).toContain('50.0%')
      expect(container.textContent).toContain('25.0%')
    })

    it('全部计数为 0 时总数为 0 且不渲染任何图例/分段（0% 被过滤）', () => {
      const { container } = render(
        <RealtimeTaskStatusChart distribution={makeDistribution()} />
      )
      expect(headerTotal(container)).toBe('0')
      expect(legendCounts(container)).toEqual([])
      expect(donutSegments(container).length).toBe(0)
      expect(statusBarSegments(container).length).toBe(0)
    })

    it('图例仅展示计数大于 0 的状态', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 4, running: 0, pending: 0 })}
        />
      )
      expect(screen.getByText('Completed')).toBeTruthy()
      expect(screen.queryByText('Running')).toBeNull()
      expect(screen.queryByText('Pending')).toBeNull()
      expect(container.textContent).not.toContain('Failed')
    })

    it('图例展示各状态的具体计数', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 7, running: 8, failed: 9 })}
        />
      )
      expect(legendCounts(container)).toEqual(['7', '8', '9'])
    })

    it('状态顺序固定为 completed/running/pending/failed/cancelled/submitted', () => {
      render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({
            submitted: 1,
            running: 1,
            pending: 1,
            failed: 1,
            cancelled: 1,
            completed: 1,
          })}
        />
      )
      const labels = Array.from(
        document.querySelectorAll('span.text-sm.text-zinc-700')
      ).map(el => el.textContent)
      expect(labels).toEqual([
        'Completed',
        'Running',
        'Pending',
        'Failed',
        'Cancelled',
        'Submitted',
      ])
    })
  })

  // -------------------------------------------------------------------------
  // 2. 环形图分段几何
  // -------------------------------------------------------------------------
  describe('环形图分段几何', () => {
    it('仅渲染百分比大于 0 的分段', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 10, running: 0, pending: 0 })}
        />
      )
      expect(donutSegments(container).length).toBe(1)
    })

    it('分段 strokeDasharray 按占比乘以周长（2πr，r=70）', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 50, running: 50 })}
        />
      )
      const segs = donutSegments(container)
      expect(segs.length).toBe(2)
      const circumference = 2 * Math.PI * 70
      const expected = `${(50 / 100) * circumference} ${circumference}`
      expect(segs[0].getAttribute('stroke-dasharray')).toBe(expected)
    })

    it('首个分段起始角为 0（offset 为 0）', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 100 })}
        />
      )
      const segs = donutSegments(container)
      expect(segs[0].getAttribute('stroke-dashoffset')).toBe('0')
      expect(Number(segs[0].getAttribute('stroke-dashoffset'))).toBe(0)
    })

    it('后续分段的起始角按前序占比累加', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 50, running: 25, failed: 25 })}
        />
      )
      const segs = donutSegments(container)
      const circumference = 2 * Math.PI * 70
      expect(segs.length).toBe(3)
      expect(segs[1].getAttribute('stroke-dashoffset')).toBe(
        String(-((50 / 100) * circumference))
      )
      expect(segs[2].getAttribute('stroke-dashoffset')).toBe(
        String(-((75 / 100) * circumference))
      )
    })

    it('分段颜色取自状态配置', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 1, failed: 1 })}
        />
      )
      const segs = donutSegments(container)
      expect(segs[0].getAttribute('stroke')).toBe('#10b981')
      expect(segs[1].getAttribute('stroke')).toBe('#ef4444')
    })

    it('环形图中心展示总数', () => {
      const { container } = render(
        <RealtimeTaskStatusChart distribution={makeDistribution({ completed: 42 })} />
      )
      expect(container.querySelector('p.text-3xl.font-bold')?.textContent).toBe('42')
    })
  })

  // -------------------------------------------------------------------------
  // 3. 状态条 / 变化量 / 开关
  // -------------------------------------------------------------------------
  describe('状态条与变化量', () => {
    it('状态条分段宽度等于对应百分比', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 75, running: 25 })}
        />
      )
      const segs = statusBarSegments(container)
      expect(segs.length).toBe(2)
      expect(segs[0].style.width).toBe('75%')
      expect(segs[1].style.width).toBe('25%')
    })

    it('状态条分段背景色取自状态配置', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 50, running: 50 })}
        />
      )
      const segs = statusBarSegments(container)
      expect(segs[0].style.backgroundColor).toBe('rgb(16, 185, 129)')
      expect(segs[1].style.backgroundColor).toBe('rgb(59, 130, 246)')
    })

    it('状态条 title 包含状态名、计数与百分比', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 3, running: 1 })}
        />
      )
      const segs = statusBarSegments(container)
      expect(segs[0].getAttribute('title')).toBe('Completed: 3 (75.0%)')
      expect(segs[1].getAttribute('title')).toBe('Running: 1 (25.0%)')
    })

    it('delta>0 的变化量带 "+" 前缀', () => {
      render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution(
            { completed: 5 },
            { changes: [{ status: 'completed', delta: 3 }] }
          )}
        />
      )
      expect(screen.getByText('+3')).toBeTruthy()
    })

    it('delta<0 的变化量保留负号', () => {
      render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution(
            { failed: 5 },
            { changes: [{ status: 'failed', delta: -2 }] }
          )}
        />
      )
      expect(screen.getByText('-2')).toBeTruthy()
    })

    it('delta=0 的变化量显示 0 且无 "+" 前缀', () => {
      render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution(
            { pending: 5 },
            { changes: [{ status: 'pending', delta: 0 }] }
          )}
        />
      )
      expect(screen.getByText('0')).toBeTruthy()
      expect(screen.queryByText('+0')).toBeNull()
    })

    it('showChanges=false 时不渲染变化量', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution(
            { completed: 5 },
            { changes: [{ status: 'completed', delta: 3 }] }
          )}
          showChanges={false}
        />
      )
      expect(screen.queryByText('+3')).toBeNull()
      expect(container.textContent).not.toContain('+3')
    })

    it('changes 存在但对应状态无计数时不渲染该变化量', () => {
      render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution(
            { completed: 5 },
            { changes: [{ status: 'failed', delta: 3 }] }
          )}
        />
      )
      expect(screen.queryByText('+3')).toBeNull()
    })

    it('没有 changes 字段时正常渲染且无变化量', () => {
      const { container } = render(
        <RealtimeTaskStatusChart distribution={makeDistribution({ completed: 5 })} />
      )
      expect(legendCounts(container)).toEqual(['5'])
      expect(container.textContent).not.toContain('+')
    })
  })

  // -------------------------------------------------------------------------
  // 4. 空态 / locale / 透传 / 实时更新
  // -------------------------------------------------------------------------
  describe('空态、文案与实时更新', () => {
    it('distribution=null 时展示加载态', () => {
      render(<RealtimeTaskStatusChart distribution={null} />)
      expect(screen.getByText('Loading...')).toBeTruthy()
    })

    it('locale=zh 时空态文案为中文', () => {
      render(<RealtimeTaskStatusChart distribution={null} locale="zh" />)
      expect(screen.getByText('加载中...')).toBeTruthy()
    })

    it('locale=zh 时标题与总数标签为中文', () => {
      render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 3 })}
          locale="zh"
        />
      )
      expect(screen.getByText('任务状态分布')).toBeTruthy()
      expect(screen.getByText(/总任务:/)).toBeTruthy()
    })

    it('locale=zh 时图例标签为中文', () => {
      render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 3, running: 1, pending: 1 })}
          locale="zh"
        />
      )
      expect(screen.getByText('已完成')).toBeTruthy()
      expect(screen.getByText('进行中')).toBeTruthy()
      expect(screen.getByText('待处理')).toBeTruthy()
    })

    it('locale=zh 时状态条 title 使用中文状态名', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 2, running: 2 })}
          locale="zh"
        />
      )
      const segs = statusBarSegments(container)
      expect(segs[0].getAttribute('title')).toBe('已完成: 2 (50.0%)')
      expect(segs[1].getAttribute('title')).toBe('进行中: 2 (50.0%)')
    })

    it('className 透传到根容器', () => {
      const { container } = render(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 1 })}
          className="chart-wrapper"
        />
      )
      expect((container.firstElementChild as HTMLElement).className).toContain('chart-wrapper')
    })

    it('height prop 在空态下透传到根容器内联样式', () => {
      const { container } = render(
        <RealtimeTaskStatusChart distribution={null} height={420} />
      )
      expect((container.firstElementChild as HTMLElement).style.height).toBe('420px')
    })

    it('外部推送新分布后重新派生总数与百分比', () => {
      const { rerender, container } = render(
        <RealtimeTaskStatusChart distribution={makeDistribution({ completed: 10, running: 10 })} />
      )
      expect(headerTotal(container)).toBe('20')
      expect(container.textContent).toContain('50.0%')
      rerender(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 30, running: 10 })}
        />
      )
      expect(headerTotal(container)).toBe('40')
      expect(container.textContent).toContain('75.0%')
      expect(container.textContent).toContain('25.0%')
    })

    it('外部推送后环形图分段数量随之变化', () => {
      const { rerender, container } = render(
        <RealtimeTaskStatusChart distribution={makeDistribution({ completed: 5 })} />
      )
      expect(donutSegments(container).length).toBe(1)
      rerender(
        <RealtimeTaskStatusChart
          distribution={makeDistribution({ completed: 5, running: 5, failed: 5 })}
        />
      )
      expect(donutSegments(container).length).toBe(3)
    })

    it('外部推送后图例状态集合随之变化', () => {
      const { rerender } = render(
        <RealtimeTaskStatusChart distribution={makeDistribution({ completed: 1 })} />
      )
      expect(screen.queryByText('Running')).toBeNull()
      rerender(
        <RealtimeTaskStatusChart distribution={makeDistribution({ completed: 1, running: 1 })} />
      )
      expect(screen.getByText('Running')).toBeTruthy()
    })
  })
})
