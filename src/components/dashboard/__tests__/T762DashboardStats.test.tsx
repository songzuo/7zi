/**
 * T762 DashboardStats tests (exclusive coverage, not indirect mentions)
 * Real rendering: derived stats via createDefaultStats, toLocaleString+unit
 * formatting, locale label switch, trend branches/colors, variant branches,
 * loading skeleton count, empty stats.
 */
import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual:any = await vi.importActual('lucide-react').catch(()=>({}))
  const Stub = (p:any) => React.createElement('span', {className:p?.className, 'data-icon':'stub'})
  const out:any = {...actual}
  for (const n of ['Activity','CheckCircle2','Users','Zap','TrendingUp','TrendingDown','Minus']) if (!out[n]) out[n]=Stub
  return out
})
import { DashboardStats, createDefaultStats, type StatItem } from '../DashboardStats'
import { Activity, Zap } from 'lucide-react'
const stat = (o: Partial<StatItem> = {}): StatItem => ({ id:'tasks', label:'活跃任务', labelEn:'Active Tasks', value:42, ...o })

describe('DashboardStats rendering & formatting', () => {
  it('renders label and plain value', () => {
    render(<DashboardStats stats={[stat()]} />)
    expect(screen.getByText('活跃任务')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
  })
  it('formats large numbers with toLocaleString separators and appends unit', () => {
    render(<DashboardStats stats={[stat({value:1234567, unit:'+'})]} />)
    expect(screen.getByText(/1,234,567\+/)).toBeInTheDocument()
  })
  it('zero and negative values render as-is', () => {
    const {rerender} = render(<DashboardStats stats={[stat({value:0})]} />)
    expect(screen.getByText('0')).toBeInTheDocument()
    rerender(<DashboardStats stats={[stat({value:-500})]} />)
    expect(screen.getByText('-500')).toBeInTheDocument()
  })
  it('multiple stats render one card each', () => {
    render(<DashboardStats stats={[stat(), stat({id:'completed', label:'已完成任务', value:7}), stat({id:'members', label:'在线成员', value:3})]} />)
    expect(screen.getByText('已完成任务')).toBeInTheDocument()
    expect(screen.getByText('在线成员')).toBeInTheDocument()
    expect(screen.getByText('7')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
  })
  it('empty stats array renders empty grid, no cards/labels', () => {
    const {container} = render(<DashboardStats stats={[]} />)
    expect(container.querySelectorAll('.animate-pulse').length).toBe(0)
    expect(screen.queryByText('活跃任务')).not.toBeInTheDocument()
  })
  it('locale=en switches to labelEn; falls back to label when labelEn missing', () => {
    const {rerender} = render(<DashboardStats stats={[stat()]} locale="en" />)
    expect(screen.getByText('Active Tasks')).toBeInTheDocument()
    rerender(<DashboardStats stats={[stat({labelEn:undefined})]} locale="en" />)
    expect(screen.getByText('活跃任务')).toBeInTheDocument()
  })
  it('default locale zh keeps Chinese label even with labelEn present', () => {
    render(<DashboardStats stats={[stat()]} />)
    expect(screen.queryByText('Active Tasks')).not.toBeInTheDocument()
  })
})
describe('DashboardStats trend & variant & color branches', () => {
  it('up/down/neutral trends show trendValue with respective color classes', () => {
    const {container, rerender} = render(<DashboardStats stats={[stat({trend:'up', trendValue:'+12%'})]} />)
    expect(screen.getByText('+12%')).toBeInTheDocument()
    expect(container.innerHTML).toContain('text-green-500')
    rerender(<DashboardStats stats={[stat({trend:'down', trendValue:'-3%'})]} />)
    expect(screen.getByText('-3%')).toBeInTheDocument()
    expect(container.innerHTML).toContain('text-red-500')
    rerender(<DashboardStats stats={[stat({trend:'neutral', trendValue:'0%'})]} />)
    expect(container.innerHTML).toContain('text-zinc-400')
  })
  it('no trend -> no trendValue rendered', () => {
    render(<DashboardStats stats={[stat()]} />)
    expect(screen.queryByText(/\+12%/)).not.toBeInTheDocument()
  })
  it('detailed variant shows description; default variant does not', () => {
    const {rerender} = render(<DashboardStats stats={[stat({description:'今日新增'} )]} />)
    expect(screen.queryByText('今日新增')).not.toBeInTheDocument()
    rerender(<DashboardStats stats={[stat({description:'今日新增'})]} variant="detailed" />)
    expect(screen.getByText('今日新增')).toBeInTheDocument()
  })
  it('compact variant renders label+value without trend/description', () => {
    render(<DashboardStats stats={[stat({trend:'up', trendValue:'+9%', description:'hidden desc'})]} variant="compact" />)
    expect(screen.getByText('活跃任务')).toBeInTheDocument()
    expect(screen.queryByText('+9%')).not.toBeInTheDocument()
    expect(screen.queryByText('hidden desc')).not.toBeInTheDocument()
  })
  it('color config applies text class per color; unknown id uses default icon branch without crash', () => {
    const {container} = render(<DashboardStats stats={[stat({id:'unknown-x', color:'purple'})]} />)
    expect(container.innerHTML).toContain('text-purple-700')
    expect(screen.getByText('活跃任务')).toBeInTheDocument()
  })
  it('custom icon overrides default icon', () => {
    const {container} = render(<DashboardStats stats={[stat({icon:Zap})]} />)
    expect(container.querySelector('svg')).not.toBeNull()
  })
})
describe('DashboardStats loading & columns & createDefaultStats derivation', () => {
  it('loading renders skeleton count equal to columns and hides values', () => {
    const {container} = render(<DashboardStats stats={[stat({value:999})]} loading columns={3} />)
    expect(container.querySelectorAll('.animate-pulse').length).toBe(3)
    expect(screen.queryByText('999')).not.toBeInTheDocument()
  })
  it('loading default columns=4 renders 4 skeletons; custom className applied', () => {
    const {container} = render(<DashboardStats stats={[]} loading className="my-grid" />)
    expect(container.querySelectorAll('.animate-pulse').length).toBe(4)
    expect(container.firstElementChild?.className).toContain('my-grid')
  })
  it('createDefaultStats() with no data defaults all values 0, 4 items, efficiency unit %', () => {
    const s = createDefaultStats()
    expect(s).toHaveLength(4)
    expect(s.map(x=>x.value)).toEqual([0,0,0,0])
    expect(s.find(x=>x.id==='efficiency')?.unit).toBe('%')
    expect(s.find(x=>x.id==='tasks')?.labelEn).toBe('Active Tasks')
  })
  it('createDefaultStats maps provided data and nullish-coalesces missing fields', () => {
    const s = createDefaultStats({activeTasks:10, completedTasks:20, onlineMembers:5, efficiency:98})
    expect(s.map(x=>x.value)).toEqual([10,20,5,98])
    const p = createDefaultStats({activeTasks:0})
    expect(p[0].value).toBe(0)
  })
  it('createDefaultStats output feeds DashboardStats rendering (integration)', () => {
    render(<DashboardStats stats={createDefaultStats({activeTasks:1234, efficiency:95})} />)
    expect(screen.getByText('活跃任务')).toBeInTheDocument()
    expect(screen.getByText(/1,234/)).toBeInTheDocument()
    expect(screen.getByText(/95%/)).toBeInTheDocument()
    expect(screen.getByText('+12%')).toBeInTheDocument()
  })
  it('columns=2 applies grid-cols-2 class', () => {
    const {container} = render(<DashboardStats stats={[stat()]} columns={2} />)
    expect(container.firstElementChild?.className).toContain('grid-cols-2')
  })
})
