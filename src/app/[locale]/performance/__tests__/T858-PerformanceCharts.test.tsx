/**
 * T858 — PerformanceCharts 直测
 * 仅桩 recharts（手写 recording stub，渲染 data-testid 占位），组件逻辑真实运行。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const rec = vi.hoisted(() => ({
  calls: [] as { comp: string; props: Record<string, unknown> }[],
}))

function stub(name: string) {
  const C = (props: Record<string, unknown>) => {
    rec.calls.push({ comp: name, props })
    const { children, ...rest } = props as { children?: React.ReactNode } & Record<string, unknown>
    // 过滤不可序列化/函数 prop 传给 DOM 仅保留 data-* 与字符串化展示
    const dataAttrs: Record<string, string> = {}
    for (const [k, v] of Object.entries(rest)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
        dataAttrs[`data-${k.toLowerCase()}`] = String(v)
    }
    return (
      <div data-testid={`stub-${name.toLowerCase()}`} {...dataAttrs}>
        {children as React.ReactNode}
      </div>
    )
  }
  C.displayName = name
  return C
}

vi.mock('recharts', () => ({
  AreaChart: stub('AreaChart'),
  Area: stub('Area'),
  XAxis: stub('XAxis'),
  YAxis: stub('YAxis'),
  CartesianGrid: stub('CartesianGrid'),
  Tooltip: stub('Tooltip'),
  ResponsiveContainer: stub('ResponsiveContainer'),
}))

import PerformanceCharts from '../PerformanceCharts'

const DATA = [
  { timestamp: 1700000000000, value: 12.345 },
  { timestamp: 1700000060000, value: 99 },
  { timestamp: 1700000120000, value: 0 },
]
const base = { data: DATA, chartType: 'area' as const, xKey: 'timestamp', yKey: 'value' }

beforeEach(() => {
  rec.calls.length = 0
})
const find = (comp: string) => rec.calls.filter((c) => c.comp === comp)
const one = (comp: string) => {
  const a = find(comp)
  expect(a.length).toBeGreaterThanOrEqual(1)
  return a[a.length - 1].props
}

describe('T858 PerformanceCharts — 渲染分支', () => {
  it('area: 渲染 AreaChart 且在 ResponsiveContainer 内', () => {
    render(<PerformanceCharts {...base} />)
    expect(screen.getByTestId('stub-areachart')).toBeTruthy()
    expect(screen.getByTestId('stub-responsivecontainer')).toBeTruthy()
    expect(screen.getByTestId('stub-responsivecontainer').contains(screen.getByTestId('stub-areachart'))).toBe(true)
  })
  it('area: ResponsiveContainer width/height=100%', () => {
    render(<PerformanceCharts {...base} />)
    const p = one('ResponsiveContainer')
    expect(p.width).toBe('100%')
    expect(p.height).toBe('100%')
  })
  it.each(['line', 'bar'] as const)('chartType=%s: 不渲染 AreaChart（当前源码仅实现 area 分支，返回 null）', (chartType) => {
    render(<PerformanceCharts {...base} chartType={chartType} />)
    expect(screen.queryByTestId('stub-areachart')).toBeNull()
    expect(screen.getByTestId('stub-responsivecontainer')).toBeTruthy()
    expect(find('Area').length).toBe(0)
  })
  it('area: 渲染 Area/XAxis/YAxis/CartesianGrid/Tooltip 各一次', () => {
    render(<PerformanceCharts {...base} />)
    for (const c of ['Area', 'XAxis', 'YAxis', 'CartesianGrid', 'Tooltip']) expect(find(c).length).toBe(1)
  })
  it('area: AreaChart 收到原始 data 引用', () => {
    render(<PerformanceCharts {...base} />)
    expect(one('AreaChart').data).toBe(DATA)
  })
  it('空数据 area: 仍渲染完整图表结构', () => {
    render(<PerformanceCharts {...base} data={[]} />)
    expect(screen.getByTestId('stub-areachart')).toBeTruthy()
    expect(one('AreaChart').data).toEqual([])
  })
  it('单点数据 area: 正常渲染', () => {
    render(<PerformanceCharts {...base} data={[DATA[0]]} />)
    expect(screen.getByTestId('stub-area')).toBeTruthy()
  })
})

describe('T858 — Area / 渐变 / 颜色参数化', () => {
  it('默认 color=#3b82f6', () => {
    render(<PerformanceCharts {...base} />)
    expect(one('Area').stroke).toBe('#3b82f6')
  })
  it.each(['#ef4444', '#10b981', 'red', 'url(#x)'])('color=%s 透传到 Area.stroke 与 fill 渐变引用', (color) => {
    render(<PerformanceCharts {...base} color={color} />)
    expect(one('Area').stroke).toBe(color)
    expect(one('Area').fill).toBe('url(#gradient-default)')
  })
  it('Area: type=monotone fillOpacity=1', () => {
    render(<PerformanceCharts {...base} />)
    const p = one('Area')
    expect(p.type).toBe('monotone')
    expect(p.fillOpacity).toBe(1)
  })
  it('自定义 name: gradientId=gradient-<name> 且 Area.fill 引用之', () => {
    const { container } = render(<PerformanceCharts {...base} name="cpu" />)
    expect(one('Area').fill).toBe('url(#gradient-cpu)')
    expect(container.querySelector('linearGradient')?.getAttribute('id')).toBe('gradient-cpu')
  })
  it.each(['mem', 'network-io', ''])('name=%j → gradient id', (name) => {
    const { container } = render(<PerformanceCharts {...base} name={name} />)
    const expected = `gradient-${name || 'default'}`
    expect(container.querySelector('linearGradient')?.getAttribute('id')).toBe(expected)
    expect(one('Area').fill).toBe(`url(#${expected})`)
  })
  it('无 name: gradientId=gradient-default', () => {
    const { container } = render(<PerformanceCharts {...base} />)
    expect(container.querySelector('linearGradient')?.getAttribute('id')).toBe('gradient-default')
  })
  it('渐变 stops: 5% opacity .3 / 95% opacity 0 且 stopColor=color', () => {
    const { container } = render(<PerformanceCharts {...base} color="#abc" />)
    const stops = Array.from(container.querySelectorAll('stop'))
    expect(stops.map((s) => s.getAttribute('offset'))).toEqual(['5%', '95%'])
    expect(stops.map((s) => s.getAttribute('stop-color'))).toEqual(['#abc', '#abc'])
    expect(stops.map((s) => s.getAttribute('stop-opacity'))).toEqual(['0.3', '0'])
  })
  it('渐变方向 x1/y1=0 x2=0 y2=1（纵向）', () => {
    const { container } = render(<PerformanceCharts {...base} />)
    const g = container.querySelector('linearGradient')!
    expect([g.getAttribute('x1'), g.getAttribute('y1'), g.getAttribute('x2'), g.getAttribute('y2')]).toEqual(['0', '0', '0', '1'])
  })
  it('name 变化重渲染更新 gradientId', () => {
    const { rerender, container } = render(<PerformanceCharts {...base} name="a" />)
    expect(container.querySelector('linearGradient')?.getAttribute('id')).toBe('gradient-a')
    rerender(<PerformanceCharts {...base} name="b" />)
    expect(container.querySelector('linearGradient')?.getAttribute('id')).toBe('gradient-b')
  })
})

describe('T858 — 坐标轴 / 网格 / Tooltip 配置', () => {
  it('XAxis: dataKey=xKey type=number domain=[dataMin,dataMax]', () => {
    render(<PerformanceCharts {...base} xKey="time" yKey="v" />)
    const p = one('XAxis')
    expect(p.dataKey).toBe('time')
    expect(p.type).toBe('number')
    expect(p.domain).toEqual(['dataMin', 'dataMax'])
  })
  it.each(['timestamp', 't', 'date'])('XAxis dataKey 参数化: %s', (xKey) => {
    render(<PerformanceCharts {...base} xKey={xKey} />)
    expect(one('XAxis').dataKey).toBe(xKey)
  })
  it('Area dataKey=yKey 参数化', () => {
    render(<PerformanceCharts {...base} yKey="latency" />)
    expect(one('Area').dataKey).toBe('latency')
  })
  it('CartesianGrid: strokeDasharray=3 3 stroke=currentColor', () => {
    render(<PerformanceCharts {...base} />)
    const p = one('CartesianGrid')
    expect(p.strokeDasharray).toBe('3 3')
    expect(p.stroke).toBe('currentColor')
  })
  it('XAxis/YAxis stroke=currentColor', () => {
    render(<PerformanceCharts {...base} />)
    expect(one('XAxis').stroke).toBe('currentColor')
    expect(one('YAxis').stroke).toBe('currentColor')
  })
  it('Tooltip contentStyle 三字段', () => {
    render(<PerformanceCharts {...base} />)
    expect(one('Tooltip').contentStyle).toEqual({
      backgroundColor: 'rgba(255, 255, 255, 0.9)',
      border: '1px solid #e5e7eb',
      borderRadius: '0.5rem',
    })
  })
})

describe('T858 — formatter 真实逻辑（捕获 props 直接调用）', () => {
  it('XAxis tickFormatter: 时间戳→本地时间串', () => {
    render(<PerformanceCharts {...base} />)
    const f = one('XAxis').tickFormatter as (v: number) => string
    expect(f(1700000000000)).toBe(new Date(1700000000000).toLocaleTimeString())
    expect(f(0)).toBe(new Date(0).toLocaleTimeString())
  })
  it('Tooltip labelFormatter: 值→toLocaleString', () => {
    render(<PerformanceCharts {...base} />)
    const f = one('Tooltip').labelFormatter as (v: unknown) => string
    expect(f(1700000000000)).toBe(new Date(1700000000000).toLocaleString())
    expect(f('2023-01-01')).toBe(new Date('2023-01-01' as string).toLocaleString())
  })
  it.each([
    [12.345, '12.35'],
    [99, '99.00'],
    [0, '0.00'],
    [1.005, '1.00'], // toFixed 舍入怪癖锁定
    [-3.456, '-3.46'],
  ])('Tooltip formatter 数字 %s → [%s, Value]（无 name）', (v, exp) => {
    render(<PerformanceCharts {...base} />)
    const f = one('Tooltip').formatter as (v: unknown) => [string, string]
    expect(f(v)).toEqual([exp, 'Value'])
  })
  it.each([
    ['7.891', '7.89'],
    ['abc', 'NaN'], // parseFloat('abc')=NaN → toFixed(2)='NaN' 怪癖锁定
    ['12x', '12.00'],
  ])('Tooltip formatter 字符串 %j → [%s, Value]', (v, exp) => {
    render(<PerformanceCharts {...base} />)
    const f = one('Tooltip').formatter as (v: unknown) => [string, string]
    expect(f(v)).toEqual([exp, 'Value'])
  })
  it('Tooltip formatter 非数非串 (null/undefined/object/boolean) → [0.00, Value]', () => {
    render(<PerformanceCharts {...base} />)
    const f = one('Tooltip').formatter as (v: unknown) => [string, string]
    for (const v of [null, undefined, {}, true, []]) expect(f(v)).toEqual(['0.00', 'Value'])
  })
  it('Tooltip formatter 第二元: name 优先，否则 Value', () => {
    const { rerender } = render(<PerformanceCharts {...base} name="cpu" />)
    let f = one('Tooltip').formatter as (v: unknown) => [string, string]
    expect(f(1)).toEqual(['1.00', 'cpu'])
    rec.calls.length = 0
    rerender(<PerformanceCharts {...base} />)
    f = one('Tooltip').formatter as (v: unknown) => [string, string]
    expect(f(1)).toEqual(['1.00', 'Value'])
  })
  it.each([
    ['', 'Value'],
    ['0', '0'],
  ])('name=%j 怪癖: formatter 第二元 = name||Value（字符串 "0" 为真值）', (name, exp) => {
    render(<PerformanceCharts {...base} name={name} />)
    const f = one('Tooltip').formatter as (v: unknown) => [string, string]
    expect(f(2)[1]).toBe(exp)
  })
})

describe('T858 — 重渲染', () => {
  it('rerender 切换 chartType area→line 消失图表、→area 恢复', () => {
    const { rerender } = render(<PerformanceCharts {...base} />)
    expect(screen.getByTestId('stub-areachart')).toBeTruthy()
    rerender(<PerformanceCharts {...base} chartType="bar" />)
    expect(screen.queryByTestId('stub-areachart')).toBeNull()
    rerender(<PerformanceCharts {...base} chartType="area" />)
    expect(screen.getByTestId('stub-areachart')).toBeTruthy()
  })
  it('rerender data 变化透传新引用', () => {
    const d2 = [{ timestamp: 1, value: 2 }]
    const { rerender } = render(<PerformanceCharts {...base} />)
    rerender(<PerformanceCharts {...base} data={d2} />)
    expect(one('AreaChart').data).toBe(d2)
  })
})
