/**
 * RealTimeCharts Component Tests
 * T771 — src/components/analytics/RealTimeCharts.tsx
 *
 * 覆盖：图表数据准备（按时间戳分组、同时间戳合并为多指标点、只保留最近
 * maxDataPoints 个点、按时间升序排序）、时间标签格式化（HH:mm）、
 * 可用指标集合（去重、保持首次出现顺序）、当前值徽章（最多 3 个、
 * toFixed(0) 舍入、缺值不显示数字）、图表类型分发（line/area/bar）、
 * 图例标签本地化、空态（无历史数据）、maxDataPoints 说明文案、
 * className 透传、外部推送新数据后的重算。
 *
 * 只桩外部边界：recharts 绘图层（图表组件）与 lucide 图标。
 * 数据聚合与格式化全部真跑。
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import RealTimeCharts from '../RealTimeCharts'
import type { MetricEntry } from '@/lib/hooks/useWebVitals'

// ---------------------------------------------------------------------------
// 外部边界桩：recharts 绘图层
// 用自定义组件替换图表元素，保留 props 以便断言分发结果。
// ---------------------------------------------------------------------------
vi.mock('recharts', async () => {
  const ReactMod = await import('react')
  const React = ReactMod as unknown as typeof import('react')
  const passthrough = (tag: string) =>
    function Mock({ children, ...rest }: { children?: React.ReactNode }) {
      const dataAttrs: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(rest)) {
        if (k === 'data' || k === 'dataKey' || k === 'type' || k === 'stackId' || k === 'fillOpacity') {
          dataAttrs[`data-${k.toLowerCase()}`] =
            typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)
        }
      }
      return (
        <div data-testid={tag} {...dataAttrs}>
          {children}
        </div>
      )
    }

  // Tooltip：渲染真实 CustomTooltip 内容（注入 active/payload/label）
  const TooltipMock = ({
    content,
  }: {
    content?: React.ReactElement<{
      active?: boolean
      payload?: Array<{ name: string; value: number; color: string }>
      label?: string
    }>
  }) => (
    <div data-testid="tooltip">
      {content ? (
        <>
          {React.cloneElement(content, {})}
          {React.cloneElement(content, {
            active: true,
            label: '12:00',
            payload: [{ name: 'LCP', value: 123.456, color: '#3b82f6' }],
          })}
        </>
      ) : null}
    </div>
  )

  // Legend：调用 formatter 校验本地化映射
  const LegendMock = ({
    formatter,
  }: {
    formatter?: (value: string) => string
  }) => (
    <div data-testid="legend">
      <span data-testid="legend-formatted-lcp">{formatter ? formatter('LCP') : 'LCP'}</span>
      <span data-testid="legend-formatted-cls">{formatter ? formatter('CLS') : 'CLS'}</span>
      <span data-testid="legend-formatted-unknown">
        {formatter ? formatter('UNKNOWN') : 'UNKNOWN'}
      </span>
    </div>
  )

  // XAxis：调用 tickFormatter 校验时间标签透传
  const XAxisMock = ({
    tickFormatter,
  }: {
    tickFormatter?: (value: string) => string
  }) => (
    <div data-testid="x-axis">
      <span data-testid="x-axis-formatted">{tickFormatter ? tickFormatter('12:00') : ''}</span>
    </div>
  )

  return {
    ResponsiveContainer: passthrough('responsive-container'),
    LineChart: passthrough('line-chart'),
    AreaChart: passthrough('area-chart'),
    BarChart: passthrough('bar-chart'),
    Line: passthrough('line'),
    Area: passthrough('area'),
    Bar: passthrough('bar'),
    XAxis: XAxisMock,
    YAxis: passthrough('y-axis'),
    CartesianGrid: passthrough('cartesian-grid'),
    Tooltip: TooltipMock,
    Legend: LegendMock,
  }
})

/** 构造一条指标采样 */
function entry(name: string, value: number, timestamp: number): MetricEntry {
  return { name, value, rating: 'good', timestamp }
}

/** 图表数据点（从 chart 元素的 data 属性解析） */
function chartData(container: HTMLElement): Array<Record<string, unknown>> {
  const chart = container.querySelector('[data-testid="line-chart"],[data-testid="area-chart"],[data-testid="bar-chart"]')
  const raw = chart?.getAttribute('data-data')
  return raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : []
}

/** 图例标签文本 */
function legendLabels(container: HTMLElement): string[] {
  const legend = container.querySelector('div.mt-4.flex.flex-wrap') as HTMLElement | null
  if (!legend) return []
  return Array.from(legend.querySelectorAll('span')).map(el => el.textContent ?? '')
}

/** 顶部当前值徽章 */
function badges(container: HTMLElement): Array<{ label: string; value: string | null }> {
  const first = container.querySelector('div.flex.items-center.gap-1.rounded-full')
  const wrap = first?.parentElement
  if (!wrap) return []
  return Array.from(wrap.children).map(el => {
    const spans = Array.from(el.querySelectorAll('span'))
    return {
      label: spans[0]?.textContent ?? '',
      value: spans.length > 1 ? (spans[1]?.textContent ?? null) : null,
    }
  })
}

describe('RealTimeCharts', () => {
  afterEach(() => {
    cleanup()
  })

  // -------------------------------------------------------------------------
  // 1. 数据准备：分组、截断、排序
  // -------------------------------------------------------------------------
  describe('图表数据准备', () => {
    it('空历史数据展示空态文案', () => {
      render(<RealTimeCharts history={[]} metrics={{}} />)
      expect(screen.getByText('No historical data')).toBeTruthy()
    })

    it('locale=zh 时空态文案为中文', () => {
      render(<RealTimeCharts history={[]} metrics={{}} locale="zh" />)
      expect(screen.getByText('暂无历史数据')).toBeTruthy()
    })

    it('同一时间戳的多条指标合并为一个数据点', () => {
      const ts = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts
          history={[entry('LCP', 100, ts), entry('CLS', 0.1, ts)]}
          metrics={{}}
        />
      )
      const data = chartData(container)
      expect(data.length).toBe(1)
      expect(data[0].LCP).toBe(100)
      expect(data[0].CLS).toBe(0.1)
    })

    it('不同时间戳拆分为多个数据点', () => {
      const t1 = new Date('2026-12-10T05:00:00.000Z').getTime()
      const t2 = new Date('2026-12-10T05:01:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t1), entry('LCP', 200, t2)]} metrics={{}} />
      )
      expect(chartData(container).length).toBe(2)
    })

    it('数据点按时间戳升序排列', () => {
      const t1 = new Date('2026-12-10T05:00:00.000Z').getTime()
      const t2 = new Date('2026-12-10T05:02:00.000Z').getTime()
      const t3 = new Date('2026-12-10T05:01:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts
          history={[entry('LCP', 100, t2), entry('LCP', 300, t3), entry('LCP', 200, t1)]}
          metrics={{}}
        />
      )
      const data = chartData(container)
      // t1(05:00)=200, t3(05:01)=300, t2(05:02)=100 —— 按时间戳升序
      expect(data.map(d => d.LCP)).toEqual([200, 300, 100])
    })

    it('只保留最近 maxDataPoints 个数据点（截断最早的）', () => {
      const base = new Date('2026-12-10T05:00:00.000Z').getTime()
      const history = Array.from({ length: 5 }, (_, i) => entry('LCP', i * 10, base + i * 60000))
      const { container } = render(
        <RealTimeCharts history={history} metrics={{}} maxDataPoints={2} />
      )
      const data = chartData(container)
      expect(data.length).toBe(2)
      expect(data.map(d => d.LCP)).toEqual([30, 40])
    })

    it('maxDataPoints 大于数据量时不截断', () => {
      const base = new Date('2026-12-10T05:00:00.000Z').getTime()
      const history = Array.from({ length: 3 }, (_, i) => entry('LCP', i, base + i * 60000))
      const { container } = render(
        <RealTimeCharts history={history} metrics={{}} maxDataPoints={20} />
      )
      expect(chartData(container).length).toBe(3)
    })

    it('时间标签格式化为 HH:mm', () => {
      const ts = new Date('2026-12-10T05:07:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, ts)]} metrics={{}} />
      )
      const data = chartData(container)
      const d = new Date(ts)
      const expected = `${d.getHours().toString().padStart(2, '0')}:${d
        .getMinutes()
        .toString()
        .padStart(2, '0')}`
      expect(data[0].time).toBe(expected)
    })

    it('时间标签小时不足两位时补零', () => {
      const ts = new Date('2026-12-10T05:07:00.000Z').getTime()
      const d = new Date(ts)
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, ts)]} metrics={{}} />
      )
      const time = chartData(container)[0].time as string
      expect(time).toMatch(/^\d{2}:\d{2}$/)
      expect(time.split(':')[0]).toBe(d.getHours().toString().padStart(2, '0'))
    })

    it('数据点保留原始时间戳', () => {
      const ts = new Date('2026-12-10T05:07:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, ts)]} metrics={{}} />
      )
      expect(chartData(container)[0].timestamp).toBe(ts)
    })
  })

  // -------------------------------------------------------------------------
  // 2. 指标集合与图例
  // -------------------------------------------------------------------------
  describe('可用指标与图例', () => {
    it('可用指标去重且保持首次出现顺序', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts
          history={[entry('LCP', 100, t), entry('CLS', 0.1, t), entry('LCP', 200, t + 60000)]}
          metrics={{}}
        />
      )
      expect(legendLabels(container)).toEqual(['LCP', 'CLS'])
    })

    it('每个可用指标渲染一条数据系列', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts
          history={[entry('LCP', 100, t), entry('CLS', 0.1, t)]}
          metrics={{}}
        />
      )
      expect(container.querySelectorAll('[data-testid="line"]').length).toBe(2)
    })

    it('数据系列的 dataKey 为指标名', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts history={[entry('INP', 120, t)]} metrics={{}} />
      )
      const series = container.querySelector('[data-testid="line"]')
      expect(series?.getAttribute('data-datakey')).toBe('INP')
    })

    it('locale=zh 时图例标签带单位后缀', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts
          history={[entry('LCP', 100, t), entry('CLS', 0.1, t), entry('TTFB', 50, t)]}
          metrics={{}}
          locale="zh"
        />
      )
      expect(legendLabels(container)).toEqual(['LCP (ms)', 'CLS', 'TTFB (ms)'])
    })

    it('locale=en 时图例标签为英文原名', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts
          history={[entry('LCP', 100, t), entry('CLS', 0.1, t), entry('FID', 30, t)]}
          metrics={{}}
        />
      )
      expect(legendLabels(container)).toEqual(['LCP', 'CLS', 'FID'])
    })

    it('未知指标名原样透传到图例', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { container } = render(
        <RealTimeCharts history={[entry('CUSTOM', 1, t)]} metrics={{}} />
      )
      expect(legendLabels(container)).toEqual(['CUSTOM'])
    })
  })

  // -------------------------------------------------------------------------
  // 3. 图表类型分发
  // -------------------------------------------------------------------------
  describe('图表类型分发', () => {
    const t = new Date('2026-12-10T05:00:00.000Z').getTime()

    it('默认 chartType=line 使用 LineChart + Line', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      expect(container.querySelector('[data-testid="line-chart"]')).toBeTruthy()
      expect(container.querySelectorAll('[data-testid="line"]').length).toBe(1)
      expect(container.querySelector('[data-testid="area-chart"]')).toBeNull()
      expect(container.querySelector('[data-testid="bar-chart"]')).toBeNull()
    })

    it('chartType=line 显式指定时同样使用 LineChart', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} chartType="line" />
      )
      expect(container.querySelector('[data-testid="line-chart"]')).toBeTruthy()
      expect(container.querySelectorAll('[data-testid="line"]').length).toBe(1)
    })

    it('chartType=area 使用 AreaChart + Area 并带 monotone/stackId/fillOpacity', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} chartType="area" />
      )
      expect(container.querySelector('[data-testid="area-chart"]')).toBeTruthy()
      expect(container.querySelectorAll('[data-testid="area"]').length).toBe(1)
      const area = container.querySelector('[data-testid="area"]')
      expect(area?.getAttribute('data-type')).toBe('monotone')
      expect(area?.getAttribute('data-stackid')).toBe('1')
      expect(area?.getAttribute('data-fillopacity')).toBe('0.3')
    })

    it('chartType=bar 使用 BarChart + Bar 且不带 area 属性', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} chartType="bar" />
      )
      expect(container.querySelector('[data-testid="bar-chart"]')).toBeTruthy()
      expect(container.querySelectorAll('[data-testid="bar"]').length).toBe(1)
      expect(container.querySelector('[data-testid="area"]')).toBeNull()
    })

    it('line 模式不携带 stackId/fillOpacity', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} chartType="line" />
      )
      const line = container.querySelector('[data-testid="line"]')
      expect(line?.getAttribute('data-stackid')).toBeNull()
      expect(line?.getAttribute('data-fillopacity')).toBeNull()
    })

    it('图表容器内包含坐标轴、网格、提示与图例', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      expect(container.querySelector('[data-testid="responsive-container"]')).toBeTruthy()
      expect(container.querySelector('[data-testid="x-axis"]')).toBeTruthy()
      expect(container.querySelector('[data-testid="y-axis"]')).toBeTruthy()
      expect(container.querySelector('[data-testid="cartesian-grid"]')).toBeTruthy()
      expect(container.querySelector('[data-testid="tooltip"]')).toBeTruthy()
      expect(container.querySelector('[data-testid="legend"]')).toBeTruthy()
    })
  })

  // -------------------------------------------------------------------------
  // 4. 当前值徽章 / 标题 / 透传
  // -------------------------------------------------------------------------
  describe('当前值徽章与文案', () => {
    const t = new Date('2026-12-10T05:00:00.000Z').getTime()

    it('标题默认英文', () => {
      render(<RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />)
      expect(screen.getByText('Real-time Trends')).toBeTruthy()
    })

    it('locale=zh 时标题为中文', () => {
      render(<RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} locale="zh" />)
      expect(screen.getByText('实时趋势')).toBeTruthy()
    })

    it('说明文案展示 maxDataPoints 数值', () => {
      render(<RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} maxDataPoints={7} />)
      expect(screen.getByText('Last 7 data points')).toBeTruthy()
    })

    it('locale=zh 时说明文案为中文', () => {
      render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} locale="zh" maxDataPoints={9} />
      )
      expect(screen.getByText('最近 9 个数据点')).toBeTruthy()
    })

    it('当前值徽章最多展示 3 个指标', () => {
      const { container } = render(
        <RealTimeCharts
          history={[
            entry('LCP', 100, t),
            entry('CLS', 0.1, t),
            entry('FID', 30, t),
            entry('TTFB', 50, t),
          ]}
          metrics={{}}
        />
      )
      expect(badges(container).length).toBe(3)
    })

    it('当前值徽章展示对应指标的最新值并四舍五入到整数', () => {
      const { container } = render(
        <RealTimeCharts
          history={[entry('LCP', 100, t)]}
          metrics={{ LCP: 1234.56 }}
        />
      )
      expect(badges(container)[0]).toEqual({ label: 'LCP', value: '1235' })
    })

    it('当前值缺失时徽章只显示指标名不显示数字', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      expect(badges(container)[0]).toEqual({ label: 'LCP', value: null })
    })

    it('当前值为 0 时仍然展示 0', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('CLS', 0.1, t)]} metrics={{ CLS: 0 }} />
      )
      expect(badges(container)[0]).toEqual({ label: 'CLS', value: '0' })
    })

    it('className 透传到根容器', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} className="rt-wrapper" />
      )
      expect((container.firstElementChild as HTMLElement).className).toContain('rt-wrapper')
    })
  })

  // -------------------------------------------------------------------------
  // 4.5 Tooltip / Legend formatter
  // -------------------------------------------------------------------------
  describe('提示框与图例格式化', () => {
    const t = new Date('2026-12-10T05:00:00.000Z').getTime()

    it('CustomTooltip 渲染标签与两位小数的指标值', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      const tooltip = container.querySelector('[data-testid="tooltip"]') as HTMLElement
      expect(tooltip.textContent).toContain('12:00')
      expect(tooltip.textContent).toContain('LCP:')
      expect(tooltip.textContent).toContain('123.46')
    })

    it('CustomTooltip 在无 active 时不渲染内容', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      const tooltip = container.querySelector('[data-testid="tooltip"]') as HTMLElement
      // 只应有一份注入后的内容（label 出现一次）
      expect(tooltip.textContent?.match(/12:00/g)?.length).toBe(1)
    })

    it('图例 formatter 按 locale 本地化已知指标名', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      expect(container.querySelector('[data-testid="legend-formatted-lcp"]')?.textContent).toBe('LCP')
      expect(container.querySelector('[data-testid="legend-formatted-cls"]')?.textContent).toBe('CLS')
    })

    it('图例 formatter 在 locale=zh 时带单位后缀', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} locale="zh" />
      )
      expect(container.querySelector('[data-testid="legend-formatted-lcp"]')?.textContent).toBe(
        'LCP (ms)'
      )
      expect(container.querySelector('[data-testid="legend-formatted-cls"]')?.textContent).toBe('CLS')
    })

    it('图例 formatter 对未知指标名原样返回', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      expect(container.querySelector('[data-testid="legend-formatted-unknown"]')?.textContent).toBe(
        'UNKNOWN'
      )
    })

    it('X 轴 tickFormatter 原样返回时间标签', () => {
      const { container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      expect(container.querySelector('[data-testid="x-axis-formatted"]')?.textContent).toBe('12:00')
    })
  })

  // -------------------------------------------------------------------------
  // 5. 实时更新重算
  // -------------------------------------------------------------------------
  describe('实时更新重算', () => {
    it('外部推送新数据后重新计算数据点与指标集合', () => {
      const t1 = new Date('2026-12-10T05:00:00.000Z').getTime()
      const t2 = new Date('2026-12-10T05:01:00.000Z').getTime()
      const { rerender, container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t1)]} metrics={{}} />
      )
      expect(chartData(container).length).toBe(1)
      expect(legendLabels(container)).toEqual(['LCP'])
      rerender(
        <RealTimeCharts
          history={[entry('LCP', 100, t1), entry('INP', 200, t2)]}
          metrics={{}}
        />
      )
      expect(chartData(container).length).toBe(2)
      expect(legendLabels(container)).toEqual(['LCP', 'INP'])
    })

    it('外部推送后当前值徽章随之更新', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { rerender, container } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{ LCP: 100 }} />
      )
      expect(badges(container)[0].value).toBe('100')
      rerender(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{ LCP: 250 }} />
      )
      expect(badges(container)[0].value).toBe('250')
    })

    it('外部推送改变 maxDataPoints 后重新截断', () => {
      const base = new Date('2026-12-10T05:00:00.000Z').getTime()
      const history = Array.from({ length: 4 }, (_, i) => entry('LCP', i, base + i * 60000))
      const { rerender, container } = render(
        <RealTimeCharts history={history} metrics={{}} maxDataPoints={4} />
      )
      expect(chartData(container).length).toBe(4)
      rerender(<RealTimeCharts history={history} metrics={{}} maxDataPoints={1} />)
      expect(chartData(container).length).toBe(1)
      expect(chartData(container)[0].LCP).toBe(3)
    })

    it('历史数据清空后回到空态', () => {
      const t = new Date('2026-12-10T05:00:00.000Z').getTime()
      const { rerender } = render(
        <RealTimeCharts history={[entry('LCP', 100, t)]} metrics={{}} />
      )
      rerender(<RealTimeCharts history={[]} metrics={{}} />)
      expect(screen.getByText('No historical data')).toBeTruthy()
    })
  })
})
