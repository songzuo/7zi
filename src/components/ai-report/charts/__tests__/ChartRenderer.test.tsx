/**
 * @fileoverview ChartRenderer 专属测试 (T764)
 * - 按 chart 类型分发 (line/bar/pie/area/scatter/heatmap/table/未知->table)
 * - loading/error/空数据/单点降级
 * - 标题/副标题/高度/ className 透传
 * - 数值格式化 (toLocaleString/%/布尔/null/对象) 与标签截断
 * - recommendChartType / generateChartConfig 纯函数真跑
 * SVG 几何不做像素断言，只断言分发容器/标签/元素存在与关键 attr。
 * ResizeObserver 由 tests/setup.ts 全局 mock (observe/disconnect vi.fn)。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ChartRenderer, recommendChartType, generateChartConfig } from '../ChartRenderer'
import type { ChartConfig } from '../../types'

const baseConfig = (over: Partial<ChartConfig> = {}): ChartConfig => ({
  type: 'line',
  title: '销售趋势',
  responsive: true,
  height: 400,
  series: [{ name: 'sales', field: 'sales', type: 'line', smooth: true }],
  xAxis: { field: 'month' },
  yAxis: { field: 'sales', type: 'value' },
  ...over,
})
const rows = [
  { month: '2026-01', sales: 1000 },
  { month: '2026-02', sales: 2500 },
  { month: '2026-03', sales: 1200 },
]

beforeEach(() => cleanup())

describe('ChartRenderer - 状态降级', () => {
  it('loading 渲染加载文案且不渲染标题', () => {
    render(<ChartRenderer config={baseConfig()} data={rows} loading />)
    expect(screen.getByText('正在渲染图表...')).toBeInTheDocument()
    expect(screen.queryByText('销售趋势')).not.toBeInTheDocument()
  })
  it('loading 优先于 error 与空数据', () => {
    render(<ChartRenderer config={baseConfig()} data={[]} loading error={new Error('boom')} />)
    expect(screen.getByText('正在渲染图表...')).toBeInTheDocument()
    expect(screen.queryByText('图表渲染失败')).not.toBeInTheDocument()
    expect(screen.queryByText('暂无数据')).not.toBeInTheDocument()
  })
  it('error 渲染错误信息 error.message', () => {
    render(<ChartRenderer config={baseConfig()} data={rows} error={new Error('接口超时')} />)
    expect(screen.getByText('图表渲染失败')).toBeInTheDocument()
    expect(screen.getByText('接口超时')).toBeInTheDocument()
    expect(screen.queryByText('暂无数据')).not.toBeInTheDocument()
  })
  it('空数组渲染暂无数据降级', () => {
    render(<ChartRenderer config={baseConfig()} data={[]} />)
    expect(screen.getByText('暂无数据')).toBeInTheDocument()
    expect(screen.queryByText('销售趋势')).not.toBeInTheDocument()
  })
  it('data 为 undefined/null 时同样降级不抛错', () => {
    const { unmount } = render(<ChartRenderer config={baseConfig()} data={undefined as never} />)
    expect(screen.getByText('暂无数据')).toBeInTheDocument()
    unmount()
    render(<ChartRenderer config={baseConfig()} data={null as never} />)
    expect(screen.getByText('暂无数据')).toBeInTheDocument()
  })
  it('className 透传到各状态容器', () => {
    const { container, rerender } = render(<ChartRenderer config={baseConfig()} data={[]} className="my-empty" />)
    expect(container.firstChild).toHaveClass('my-empty')
    rerender(<ChartRenderer config={baseConfig()} data={rows} loading className="my-load" />)
    expect(screen.getByText('正在渲染图表...').closest('div')).toBeTruthy()
    expect(container.firstChild).toHaveClass('my-load')
  })
  it('ResizeObserver observe/disconnect 在挂载/卸载时调用', () => {
    const instances: Array<{ observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = []
    const Orig = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      observe = vi.fn(); disconnect = vi.fn(); unobserve = vi.fn()
      constructor() { instances.push(this as never) }
    } as never
    const { unmount } = render(<ChartRenderer config={baseConfig()} data={rows} />)
    expect(instances.length).toBeGreaterThan(0)
    expect(instances[0].observe).toHaveBeenCalled()
    unmount()
    expect(instances[0].disconnect).toHaveBeenCalled()
    globalThis.ResizeObserver = Orig
  })
})

describe('ChartRenderer - 标题与尺寸透传', () => {
  it('渲染 config.title', () => {
    render(<ChartRenderer config={baseConfig({ title: '本季度营收' })} data={rows} />)
    expect(screen.getByText('本季度营收')).toBeInTheDocument()
  })
  it('有 subtitle 时渲染副标题，无时不渲染', () => {
    const { rerender } = render(<ChartRenderer config={baseConfig({ subtitle: '按月汇总' })} data={rows} />)
    expect(screen.getByText('按月汇总')).toBeInTheDocument()
    rerender(<ChartRenderer config={baseConfig()} data={rows} />)
    expect(screen.queryByText('按月汇总')).not.toBeInTheDocument()
  })
  it('config.height 透传到图表容器 style，未配置默认 400', () => {
    const { container, rerender } = render(<ChartRenderer config={baseConfig({ height: 280 })} data={rows} />)
    expect(container.querySelector('div[style]')).toBeTruthy()
    expect(Array.from(container.querySelectorAll('div')).some(d => (d as HTMLElement).style.height === '280px')).toBe(true)
    rerender(<ChartRenderer config={baseConfig({ height: undefined })} data={rows} />)
    expect(Array.from(container.querySelectorAll('div')).some(d => (d as HTMLElement).style.height === '400px')).toBe(true)
  })
  it('className 透传到正常渲染的外层容器', () => {
    const { container } = render(<ChartRenderer config={baseConfig()} data={rows} className="chart-wrap" />)
    expect(container.firstChild).toHaveClass('chart-wrap')
  })
})

describe('ChartRenderer - 按类型分发', () => {
  it('line: 渲染 svg、折线 path、数据点 circle 与 X 标签', () => {
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'line' })} data={rows} />)
    const svg = container.querySelector('svg')
    expect(svg).toBeTruthy()
    expect(svg?.querySelector('path')).toBeTruthy()
    expect(svg?.querySelectorAll('circle').length).toBe(3)
    expect(screen.getByText('2026-01')).toBeInTheDocument()
    expect(screen.getByText('2026-03')).toBeInTheDocument()
  })
  it('line: Y 轴标签用 toLocaleString 格式化最大值', () => {
    render(<ChartRenderer config={baseConfig({ type: 'line' })} data={rows} />)
    expect(screen.getAllByText('2,500').length).toBeGreaterThan(0)
    expect(screen.getAllByText('0').length).toBeGreaterThan(0)
  })
  it('line: 长 X 标签 (>8) 截断为前8 + ...', () => {
    const data = [{ month: 'abcdefghijklmnop', sales: 10 }, { month: '2026-02', sales: 20 }]
    render(<ChartRenderer config={baseConfig({ type: 'line' })} data={data} />)
    expect(screen.getByText('abcdefgh...')).toBeInTheDocument()
    expect(screen.queryByText('abcdefghijklmnop')).not.toBeInTheDocument()
  })
  it('line: 单点数据不抛错，仍渲染 path 与 1 个数据点', () => {
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'line' })} data={[rows[0]]} />)
    expect(container.querySelector('svg path')).toBeTruthy()
    expect(container.querySelectorAll('circle').length).toBe(1)
  })
  it('line: 非数值 y 经 Number()||0 降级不抛错', () => {
    const data = [{ month: 'a', sales: 'bad' as never }, { month: 'b', sales: 50 }]
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'line' })} data={data} />)
    expect(container.querySelectorAll('circle').length).toBe(2)
  })
  it('line: 缺 xAxis/yAxis 时回退字段 x/y', () => {
    const cfg = baseConfig({ type: 'line' }); delete cfg.xAxis; delete cfg.yAxis
    const { container } = render(<ChartRenderer config={cfg} data={[{ x: 'A', y: 5 }, { x: 'B', y: 9 }]} />)
    expect(screen.getByText('A')).toBeInTheDocument()
    expect(container.querySelectorAll('circle').length).toBe(2)
  })
  it('bar: 每行渲染一个 rect 柱子并显示 X 标签 (7字符截断)', () => {
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'bar' })} data={rows} />)
    expect(container.querySelectorAll('svg rect').length).toBe(3)
    // '2026-01' 长度 7 > 6，bar 标签截断为前6 + '..'
    expect(screen.getAllByText('2026-0..').length).toBe(3)
  })
  it('bar: 长标签 (>6) 截断为前6 + ..', () => {
    const data = [{ month: 'abcdefghij', sales: 10 }, { month: 'b', sales: 20 }]
    render(<ChartRenderer config={baseConfig({ type: 'bar' })} data={data} />)
    expect(screen.getByText('abcdef..')).toBeInTheDocument()
  })
  it('bar: 自定义 colors 按类别循环取色 (首根 rect fill)', () => {
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'bar', colors: ['#ff0000', '#00ff00'] })} data={rows} />)
    expect(container.querySelector('svg rect')?.getAttribute('fill')).toBe('#ff0000')
  })
  it('bar: 无 colors 时回退默认色 #06b6d4', () => {
    const cfg = baseConfig({ type: 'bar' }); delete cfg.colors
    const { container } = render(<ChartRenderer config={cfg} data={rows} />)
    expect(container.querySelector('svg rect')?.getAttribute('fill')).toBe('#06b6d4')
  })
  it('bar: 单点渲染 1 根柱子不抛错', () => {
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'bar' })} data={[rows[0]]} />)
    expect(container.querySelectorAll('svg rect').length).toBe(1)
  })
  it('pie: 渲染扇形 path 与图例 "label: pct%"', () => {
    const data = [{ month: 'A', sales: 60 }, { month: 'B', sales: 40 }]
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'pie' })} data={data} />)
    expect(container.querySelectorAll('svg path').length).toBe(2)
    expect(screen.getByText('A: 60.0%')).toBeInTheDocument()
    expect(screen.getByText('B: 40.0%')).toBeInTheDocument()
  })
  it('pie: 单点 100.0%', () => {
    render(<ChartRenderer config={baseConfig({ type: 'pie' })} data={[{ month: 'only', sales: 42 }]} />)
    expect(screen.getByText('only: 100.0%')).toBeInTheDocument()
  })
  it('area: 复用 LineChart 渲染 path 与数据点', () => {
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'area' })} data={rows} />)
    expect(container.querySelector('svg path')?.getAttribute('fill')).toBe('none')
    expect(container.querySelectorAll('circle').length).toBe(3)
  })
  it('scatter: 每行渲染 1 个 r=6 circle，无折线 path', () => {
    const data = [{ month: 1, sales: 10 }, { month: 2, sales: 20 }, { month: 3, sales: 30 }]
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'scatter' })} data={data} />)
    const circles = container.querySelectorAll('svg circle')
    expect(circles.length).toBe(3)
    expect(circles[0]?.getAttribute('r')).toBe('6')
    expect(container.querySelector('svg path')).toBeNull()
  })
  it('scatter: 非数值坐标降级为 0 不抛错', () => {
    const data = [{ month: 'x' as never, sales: 'y' as never }, { month: 2, sales: 5 }]
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'scatter' })} data={data} />)
    expect(container.querySelectorAll('circle').length).toBe(2)
  })
  it('heatmap: 降级为 DataTable (表格)', () => {
    const { container } = render(<ChartRenderer config={baseConfig({ type: 'heatmap' })} data={rows} />)
    expect(container.querySelector('table')).toBeTruthy()
    expect(screen.getByText('month')).toBeInTheDocument()
  })
  it('table: 表头为字段名，单元格数值 toLocaleString', () => {
    render(<ChartRenderer config={baseConfig({ type: 'table' })} data={rows} />)
    expect(screen.getByText('sales')).toBeInTheDocument()
    expect(screen.getByText('2,500')).toBeInTheDocument()
    expect(screen.getByText('2026-01')).toBeInTheDocument()
  })
  it('未知类型 fallback 到 DataTable', () => {
    const cfg = baseConfig({ type: 'unknown-xyz' as never })
    const { container } = render(<ChartRenderer config={cfg} data={rows} />)
    expect(container.querySelector('table')).toBeTruthy()
    expect(screen.getByText('2,500')).toBeInTheDocument()
  })
})

describe('ChartRenderer - DataTable 单元格格式化', () => {
  const renderTable = (data: Record<string, unknown>[]) =>
    render(<ChartRenderer config={baseConfig({ type: 'table' })} data={data} />)
  it('null/undefined -> -', () => {
    renderTable([{ a: null, b: undefined, c: 'x' }])
    expect(screen.getAllByText('-').length).toBe(2)
  })
  it('boolean -> 是/否', () => {
    renderTable([{ ok: true, no: false }])
    expect(screen.getByText('是')).toBeInTheDocument()
    expect(screen.getByText('否')).toBeInTheDocument()
  })
  it('object -> JSON.stringify', () => {
    renderTable([{ v: { x: 1 } }])
    expect(screen.getByText('{"x":1}')).toBeInTheDocument()
  })
  it('array -> JSON.stringify, string 原样', () => {
    renderTable([{ arr: [1, 2], s: 'hello' }])
    expect(screen.getByText('[1,2]')).toBeInTheDocument()
    expect(screen.getByText('hello')).toBeInTheDocument()
  })
  it('仅展示前 50 行 (slice 边界)', () => {
    const data = Array.from({ length: 60 }, (_, i) => ({ n: i }))
    const { container } = renderTable(data)
    expect(container.querySelectorAll('tbody tr').length).toBe(50)
  })
  it('单行单列正常渲染', () => {
    renderTable([{ only: 7 }])
    expect(screen.getByText('only')).toBeInTheDocument()
    expect(screen.getByText('7')).toBeInTheDocument()
  })
})

describe('recommendChartType', () => {
  it('trend -> line', () => expect(recommendChartType('trend', 3, 1)).toBe('line'))
  it('distribution 数据>5 -> pie', () => expect(recommendChartType('distribution', 6, 1)).toBe('pie'))
  it('distribution 边界=5 -> bar (非 >5)', () => expect(recommendChartType('distribution', 5, 1)).toBe('bar'))
  it('comparison -> bar', () => expect(recommendChartType('comparison', 10, 2)).toBe('bar'))
  it('ranking -> bar', () => expect(recommendChartType('ranking', 10, 1)).toBe('bar'))
  it('aggregation 多维度(>1) -> bar', () => expect(recommendChartType('aggregation', 10, 2)).toBe('bar'))
  it('aggregation 单维度 -> table', () => expect(recommendChartType('aggregation', 10, 1)).toBe('table'))
  it('未知意图 数据>20 -> line', () => expect(recommendChartType('unknown', 21, 1)).toBe('line'))
  it('未知意图 数据<=20 -> bar', () => expect(recommendChartType('unknown', 20, 1)).toBe('bar'))
  it('空字符串意图走默认分支', () => expect(recommendChartType('', 100, 1)).toBe('line'))
})

describe('generateChartConfig', () => {
  const pq = (o: Partial<{ intent: string; dimensions: string[]; metrics: string[] }> = {}) => ({
    intent: 'trend', dimensions: ['month'], metrics: ['sales'], ...o,
  })
  it('trend 生成 line 配置，含标题/responsive/height=400', () => {
    const c = generateChartConfig(rows, pq(), '我的标题')
    expect(c.type).toBe('line'); expect(c.title).toBe('我的标题')
    expect(c.responsive).toBe(true); expect(c.height).toBe(400)
  })
  it('空数据提前返回，series 为空且无轴配置', () => {
    const c = generateChartConfig([], pq(), '空')
    expect(c.series).toEqual([]); expect(c.xAxis).toBeUndefined(); expect(c.colors).toBeUndefined()
  })
  it('distribution 数据>5 生成 pie', () => {
    const data = Array.from({ length: 6 }, (_, i) => ({ cat: `c${i}`, v: i + 1 }))
    const c = generateChartConfig(data, pq({ intent: 'distribution', dimensions: ['cat'], metrics: ['v'] }), '占比')
    expect(c.type).toBe('pie')
  })
  it('字符串维度字段被选为 xAxis (category)，数值字段为 yAxis', () => {
    const c = generateChartConfig(rows, pq(), 't')
    expect(c.xAxis?.field).toBe('month'); expect(c.xAxis?.type).toBe('category')
    expect(c.yAxis?.field).toBe('sales'); expect(c.yAxis?.type).toBe('value')
  })
  it('字段名含 date 时 xAxis.type=time', () => {
    const c = generateChartConfig([{ date: '2026-01-01', v: 3 }], pq({ dimensions: ['date'], metrics: ['v'] }), 't')
    expect(c.xAxis?.field).toBe('date'); expect(c.xAxis?.type).toBe('time')
  })
  it('series 类型随 chartType (line->line, 非line->bar)，smooth=true', () => {
    const line = generateChartConfig(rows, pq(), 't')
    expect(line.series[0]).toMatchObject({ type: 'line', smooth: true })
    const bar = generateChartConfig(rows, pq({ intent: 'comparison' }), 't')
    expect(bar.series[0].type).toBe('bar')
  })
  it('配置 7 色板、legend(bottom)、tooltip', () => {
    const c = generateChartConfig(rows, pq(), 't')
    expect(c.colors?.length).toBe(7); expect(c.colors?.[0]).toBe('#06b6d4')
    expect(c.legend).toMatchObject({ show: true, position: 'bottom' })
    expect(c.tooltip?.show).toBe(true)
  })
  it('全数值字段时维度回退 fields[0]，数值字段同为首个数值字段', () => {
    // 源码: dimension=find(string||date/time)||fields[0]; metric=find(number)||fields[1]
    const c = generateChartConfig([{ a: 1, b: 2 }], pq({ dimensions: ['a'], metrics: ['b'] }), 't')
    expect(c.xAxis?.field).toBe('a')
    expect(c.yAxis?.field).toBe('a')
  })
  it('字符串字段被选为维度、数值字段被选为指标 (先到先得)', () => {
    const c = generateChartConfig([{ a: 1, b: 's' }], pq({ dimensions: ['a'], metrics: ['b'] }), 't')
    expect(c.xAxis?.field).toBe('b')
    expect(c.yAxis?.field).toBe('a')
  })
})
