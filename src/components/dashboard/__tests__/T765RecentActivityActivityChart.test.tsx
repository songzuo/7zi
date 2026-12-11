/**
 * T765 RecentActivity + ActivityChart coverage
 * Real derivation: relative-time branches, locale fallback, sort/slice,
 * variants, click payloads, createMockActivities; chart stats totals,
 * formatValue (via captured YAxis tickFormatter), activeMetrics focus,
 * chartType dispatch, displayDate derivation (captured AreaChart data).
 * Only external drawing layer (recharts primitives) is stubbed, capturing props.
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const captured = vi.hoisted(() => ({
  areas: [] as any[], lines: [] as any[], bars: [] as any[],
  charts: [] as any[], xaxes: [] as any[], yaxes: [] as any[], legends: 0,
}))
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div data-testid="rc">{children}</div>,
  AreaChart: (p: any) => { captured.charts.push(p); return <div data-testid="area-chart">{p.children}</div> },
  LineChart: (p: any) => { captured.charts.push(p); return <div data-testid="line-chart">{p.children}</div> },
  BarChart: (p: any) => { captured.charts.push(p); return <div data-testid="bar-chart">{p.children}</div> },
  Area: (p: any) => { captured.areas.push(p); return <div data-testid="area" data-key={p.dataKey} /> },
  Line: (p: any) => { captured.lines.push(p); return <div data-testid="line" data-key={p.dataKey} /> },
  Bar: (p: any) => { captured.bars.push(p); return <div data-testid="bar" data-key={p.dataKey} /> },
  XAxis: (p: any) => { captured.xaxes.push(p); return <div data-testid="x-axis" /> },
  YAxis: (p: any) => { captured.yaxes.push(p); return <div data-testid="y-axis" /> },
  CartesianGrid: () => <div data-testid="grid" />,
  Tooltip: () => <div data-testid="tooltip" />,
  Legend: () => { captured.legends++; return <div data-testid="legend" /> },
}))
vi.mock('next/image', () => ({
  default: (p: any) => React.createElement('img', { src: p.src, alt: p.alt }),
}))
vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 's' })
  const out: any = { ...actual }
  for (const n of ['CheckCircle2','UserPlus','MessageSquare','FileText','Zap','Activity','Cpu','Users']) if (!out[n]) out[n] = Stub
  return out
})

import { RecentActivity, createMockActivities, type ActivityItem, type ActivityType } from '../RecentActivity'
import { ActivityChart, type ActivityDataPoint } from '../ActivityChart'

beforeEach(() => { captured.areas.length = 0; captured.lines.length = 0; captured.bars.length = 0; captured.charts.length = 0; captured.xaxes.length = 0; captured.yaxes.length = 0; captured.legends = 0 })

const minsAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString()
const act = (o: Partial<ActivityItem> = {}): ActivityItem => ({
  id: 'a1', type: 'task_created', title: '创建任务X', titleEn: 'Created X',
  description: '描述D', descriptionEn: 'DescEN',
  actor: { name: 'Alice', avatar: '/a.png' }, timestamp: minsAgo(5), ...o,
})

describe('T765 RecentActivity', () => {
  it('default variant: avatar alt, actor, separator time, desc', () => {
    render(<RecentActivity activities={[act()]} />)
    expect(screen.getByAltText('Alice')).toBeInTheDocument()
    expect(screen.getByText('Alice')).toBeInTheDocument()
    expect(screen.getByText('5分钟前')).toBeInTheDocument()
    expect(screen.getByText('描述D')).toBeInTheDocument()
  })
  it('all 8 activity types render their titles', () => {
    const types: ActivityType[] = ['task_created','task_completed','task_assigned','task_status_changed','member_joined','member_status_changed','comment','system']
    render(<RecentActivity activities={types.map((t,i)=>act({id:String(i),type:t,title:`T-${t}`,timestamp:minsAgo(i+1)}))} />)
    for (const t of types) expect(screen.getByText(`T-${t}`)).toBeInTheDocument()
  })
  it('en relative times: just now / m ago', () => {
    render(<RecentActivity locale="en" activities={[act({id:'1',title:'A',timestamp:minsAgo(0)}), act({id:'2',title:'B',timestamp:minsAgo(30)})]} />)
    expect(screen.getByText('Just now')).toBeInTheDocument(); expect(screen.getByText('30m ago')).toBeInTheDocument()
  })
  it('en relative times: h ago / d ago', () => {
    render(<RecentActivity locale="en" activities={[act({id:'1',title:'A',timestamp:minsAgo(180)}), act({id:'2',title:'B',timestamp:minsAgo(60*24*3)})]} />)
    expect(screen.getByText('3h ago')).toBeInTheDocument(); expect(screen.getByText('3d ago')).toBeInTheDocument()
  })
  it('zh boundaries: 59 min stays minutes, 60 min becomes 1 hour', () => {
    render(<RecentActivity activities={[act({id:'1',title:'A',timestamp:minsAgo(59)}), act({id:'2',title:'B',timestamp:minsAgo(60)})]} />)
    expect(screen.getByText('59分钟前')).toBeInTheDocument(); expect(screen.getByText('1小时前')).toBeInTheDocument()
  })
  it('>=7 days falls back to localized date string (en)', () => {
    const d = new Date(Date.now() - 9 * 86400000)
    render(<RecentActivity locale="en" activities={[act({timestamp:d.toISOString()})]} />)
    const expected = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    expect(screen.getByText(expected)).toBeInTheDocument()
    expect(screen.queryByText('9d ago')).not.toBeInTheDocument()
  })
  it('sorts newest-first regardless of input order', () => {
    render(<RecentActivity activities={[act({id:'o',title:'OLD',timestamp:minsAgo(500)}), act({id:'n',title:'NEW',timestamp:minsAgo(2)}), act({id:'m',title:'MID',timestamp:minsAgo(90)})]} />)
    const pos = (t:string)=>Array.from(document.querySelectorAll('p')).findIndex(e=>e.textContent===t)
    expect(pos('NEW')).toBeLessThan(pos('MID')); expect(pos('MID')).toBeLessThan(pos('OLD'))
  })
  it('default maxItems=10 slices 12 items to 10', () => {
    const items = Array.from({length:12},(_,i)=>act({id:String(i),title:`ITEM-${i}`,timestamp:minsAgo(i+1)}))
    render(<RecentActivity activities={items} />)
    expect(screen.getByText('ITEM-0')).toBeInTheDocument(); expect(screen.getByText('ITEM-9')).toBeInTheDocument()
    expect(screen.queryByText('ITEM-10')).not.toBeInTheDocument(); expect(screen.queryByText('ITEM-11')).not.toBeInTheDocument()
  })
  it('maxItems overflow does NOT show View-all (actual sliced-length branch)', () => {
    render(<RecentActivity maxItems={2} activities={[act({id:'1',title:'A'}),act({id:'2',title:'B'}),act({id:'3',title:'C'}),act({id:'4',title:'D'}),act({id:'5',title:'E'})]} />)
    expect(screen.queryByText('查看全部')).not.toBeInTheDocument()
    expect(screen.queryByText('View all')).not.toBeInTheDocument()
  })
  it('maxItems=0 yields empty state', () => {
    render(<RecentActivity maxItems={0} activities={[act()]} />)
    expect(screen.getByText('暂无活动记录')).toBeInTheDocument()
  })
  it('loading(en): header + exactly 5 skeleton pulses, items hidden', () => {
    const { container } = render(<RecentActivity loading locale="en" activities={[act()]} />)
    expect(screen.getByText('Recent Activity')).toBeInTheDocument()
    expect(container.querySelectorAll('.animate-pulse').length).toBe(5)
    expect(screen.queryByText('创建任务X')).not.toBeInTheDocument()
  })
  it('loading takes precedence over empty state', () => {
    render(<RecentActivity loading activities={[]} />)
    expect(screen.queryByText('暂无活动记录')).not.toBeInTheDocument()
  })
  it('minimal variant click payload carries clicked activity', () => {
    const fn = vi.fn(); const a = act({id:'m2',title:'MIN-T'})
    render(<RecentActivity variant="minimal" activities={[a]} onItemClick={fn} />)
    fireEvent.click(screen.getByText('MIN-T'))
    expect(fn).toHaveBeenCalledWith(expect.objectContaining({id:'m2'}))
  })
  it('compact variant: desc shown, actor hidden, click works', () => {
    const fn = vi.fn()
    render(<RecentActivity variant="compact" activities={[act()]} onItemClick={fn} />)
    expect(screen.getByText('描述D')).toBeInTheDocument(); expect(screen.queryByText('Alice')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('创建任务X')); expect(fn).toHaveBeenCalledTimes(1)
  })
  it('clicking second item dispatches that item, not first', () => {
    const fn = vi.fn()
    render(<RecentActivity activities={[act({id:'n1',title:'FIRST-NEW',timestamp:minsAgo(1)}), act({id:'n2',title:'SECOND',timestamp:minsAgo(10)})]} onItemClick={fn} />)
    fireEvent.click(screen.getByText('SECOND'))
    expect(fn.mock.calls[0][0]).toMatchObject({id:'n2'})
  })
  it('click without onItemClick handler does not throw', () => {
    render(<RecentActivity activities={[act()]} />)
    expect(() => fireEvent.click(screen.getByText('创建任务X'))).not.toThrow()
  })
  it('Date-object timestamp is accepted', () => {
    render(<RecentActivity activities={[act({timestamp:new Date(Date.now()-45*60000)})]} />)
    expect(screen.getByText('45分钟前')).toBeInTheDocument()
  })
  it("non-zh/en locale 'fr': en header/time but zh title (titleEn only for 'en')", () => {
    render(<RecentActivity locale="fr" activities={[act({timestamp:minsAgo(10)})]} />)
    expect(screen.getByText('Recent Activity')).toBeInTheDocument()
    expect(screen.getByText('创建任务X')).toBeInTheDocument()
    expect(screen.getByText('10m ago')).toBeInTheDocument()
  })
  it('string className is forwarded to Card root', () => {
    const { container } = render(<RecentActivity className="t765-cls" activities={[act()]} />)
    expect(container.querySelector('.t765-cls')).not.toBeNull()
  })
  it('createMockActivities(3): ids/titles/actors/timestamps', () => {
    const items = createMockActivities(3)
    expect(items).toHaveLength(3)
    items.forEach((it,i)=>{
      expect(it.id).toBe(`activity-${i}`); expect(it.title).toBe(`示例活动 ${i+1}`); expect(it.titleEn).toBe(`Sample Activity ${i+1}`)
      expect(['智能体世界专家','架构师','Executor']).toContain(it.actor?.name)
      expect(Number.isFinite(new Date(it.timestamp as string).getTime())).toBe(true)
      expect(['task_created','task_completed','task_assigned','task_status_changed','member_joined','comment']).toContain(it.type)
    })
  })
  it('createMockActivities(0) empty and default count=10', () => {
    expect(createMockActivities(0)).toHaveLength(0)
    expect(createMockActivities()).toHaveLength(10)
  })
})

const data: ActivityDataPoint[] = [
  { timestamp: '2024-01-01T00:00:00Z', date: 'Jan 1', agents: 500, users: 400, tokens: 1000000 },
  { timestamp: '2024-01-02T00:00:00Z', agents: 1000, users: 599, tokens: 1500000 },
]

describe('T765 ActivityChart', () => {
  it('defaults: area chart, default title, areas for agents/users/tokens with labels+colors', () => {
    render(<ActivityChart data={data} />)
    expect(screen.getByText('System Activity')).toBeInTheDocument()
    expect(screen.getByTestId('area-chart')).toBeInTheDocument()
    expect(captured.areas.map(a=>a.dataKey)).toEqual(['agents','users','tokens'])
    expect(captured.areas.map(a=>a.name)).toEqual(['Active Agents','Active Users','Tokens Used'])
    expect(captured.areas[0].stroke).toBe('#3b82f6'); expect(captured.areas[1].fillOpacity).toBe(0.3)
  })
  it('line chartType dispatch: LineChart + Line series, no Area', () => {
    render(<ActivityChart data={data} chartType="line" />)
    expect(screen.getByTestId('line-chart')).toBeInTheDocument()
    expect(captured.lines.map(l=>l.dataKey)).toEqual(['agents','users','tokens'])
    expect(captured.areas).toHaveLength(0)
  })
  it('bar chartType dispatch: BarChart + Bar series with radius', () => {
    render(<ActivityChart data={data} chartType="bar" />)
    expect(screen.getByTestId('bar-chart')).toBeInTheDocument()
    expect(captured.bars.map(b=>b.dataKey)).toEqual(['agents','users','tokens'])
    expect(captured.bars[0].radius).toEqual([4,4,0,0])
  })
  it('stat cards format totals via formatValue: 1.5k / 999 / 2.5M', () => {
    render(<ActivityChart data={data} />)
    expect(screen.getByText('1.5k')).toBeInTheDocument()   // agents 500+1000
    expect(screen.getByText('999')).toBeInTheDocument()    // users 400+599
    expect(screen.getByText('2.5M')).toBeInTheDocument()   // tokens 1M+1.5M
  })
  it('YAxis tickFormatter formatValue boundaries', () => {
    render(<ActivityChart data={data} />)
    const f = captured.yaxes[0].tickFormatter
    expect(f(0)).toBe('0'); expect(f(999)).toBe('999'); expect(f(1000)).toBe('1.0k')
    expect(f(1500)).toBe('1.5k'); expect(f(1000000)).toBe('1.0M'); expect(f(2500000)).toBe('2.5M')
  })
  it('undefined metric values ignored in totals; all-undefined gives 0', () => {
    render(<ActivityChart data={[{timestamp:'2024-01-01T00:00:00Z', agents:10},{timestamp:'2024-01-02T00:00:00Z'}]} metrics={['agents','errors']} />)
    expect(screen.getByText('10')).toBeInTheDocument()
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(1)
  })
  it('clicking stat card focuses single metric (1 series), clicking again restores all', () => {
    const { rerender } = render(<ActivityChart data={data} metrics={['agents','users']} />)
    expect(captured.areas).toHaveLength(2)
    captured.areas.length = 0
    fireEvent.click(screen.getByText('Active Users'))
    expect(captured.areas.map(a=>a.dataKey)).toEqual(['users'])
    captured.areas.length = 0
    fireEvent.click(screen.getByText('Active Users'))
    expect(captured.areas.map(a=>a.dataKey)).toEqual(['agents','users'])
    rerender(<ActivityChart data={data} metrics={['agents','users']} />)
  })
  it('chart-type button click only resets selectedMetric, does NOT switch chartType prop', () => {
    render(<ActivityChart data={data} metrics={['agents','users']} chartType="area" />)
    fireEvent.click(screen.getByText('Active Agents')) // focus agents
    captured.areas.length = 0
    fireEvent.click(screen.getByText('Line')) // button handler sets selected null only
    expect(screen.getByTestId('area-chart')).toBeInTheDocument()
    expect(captured.lines).toHaveLength(0)
    expect(captured.areas.map(a=>a.dataKey)).toEqual(['agents','users'])
  })
  it('showLegend=false hides legend but chart still renders series', () => {
    render(<ActivityChart data={data} showLegend={false} />)
    expect(screen.queryByTestId('legend')).not.toBeInTheDocument()
    expect(captured.areas).toHaveLength(3)
  })
  it('empty data: chart+axes render, card totals are 0, no crash', () => {
    render(<ActivityChart data={[]} />)
    expect(screen.getByTestId('area-chart')).toBeInTheDocument()
    expect(screen.getAllByText('0')).toHaveLength(3)
    expect(captured.charts[0].data).toEqual([])
  })
  it('custom height sets wrapper style; default height is 300px', () => {
    const { rerender } = render(<ActivityChart data={data} height={420} />)
    expect(screen.getByTestId('rc').parentElement?.style.height).toBe('420px')
    rerender(<ActivityChart data={data} />)
    expect(screen.getByTestId('rc').parentElement?.style.height).toBe('300px')
  })
  it('displayDate: explicit date wins, else locale-formatted timestamp (captured chart data)', () => {
    render(<ActivityChart data={data} locale="en-US" />)
    const d = captured.charts[0].data
    expect(d[0].displayDate).toBe('Jan 1')
    expect(d[1].displayDate).toBe(new Date('2024-01-02T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric'}))
    expect(captured.xaxes[0].dataKey).toBe('displayDate')
  })
  it('metrics >4: only 4 stat cards but all 5 series rendered (slice(0,4))', () => {
    render(<ActivityChart data={data} metrics={['agents','users','tokens','requests','errors']} />)
    expect(screen.getByText('Requests')).toBeInTheDocument()
    expect(screen.queryByText('Errors')).not.toBeInTheDocument() // 5th card sliced out (label in card only; series name is prop not text)
    expect(captured.areas.map(a=>a.dataKey)).toEqual(['agents','users','tokens','requests','errors'])
    expect(captured.areas.map(a=>a.name)).toContain('Errors')
  })
  it('custom title/subtitle/className and zh footer hint', () => {
    const { container } = render(<ActivityChart data={data} title="活跃度" subtitle="过去7天" className="t765-ac" locale="zh" />)
    expect(screen.getByText('活跃度')).toBeInTheDocument()
    expect(screen.getByText('过去7天')).toBeInTheDocument()
    expect(container.querySelector('.t765-ac')).not.toBeNull()
    expect(screen.getByText('点击上方卡片可聚焦查看单个指标')).toBeInTheDocument()
  })
  it('en footer hint when locale=en (default)', () => {
    render(<ActivityChart data={data} />)
    expect(screen.getByText('Click cards above to focus on a single metric')).toBeInTheDocument()
  })
  it('single data point: totals equal that point, one series point in chart data', () => {
    render(<ActivityChart data={[{timestamp:'2024-01-01T00:00:00Z', agents:42}]} metrics={['agents']} />)
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(captured.charts[0].data).toHaveLength(1)
  })
})
