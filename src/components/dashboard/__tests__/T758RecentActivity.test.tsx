/**
 * T758 RecentActivity tests
 * Real rendering: derived time labels, locale strings, sort/maxItems,
 * empty/loading states, variants, item click -> onItemClick payload.
 * Dates computed relative to real now (no internal mocking).
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const names = ['CheckCircle2','UserPlus','MessageSquare','FileText','Zap','Activity','GitCommit','AlertCircle']
  const out: any = { ...actual }
  for (const n of names) if (!out[n]) out[n] = Stub
  return out
})

import { RecentActivity, type ActivityItem } from '../RecentActivity'

const minsAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString()
const act = (over: Partial<ActivityItem> = {}): ActivityItem => ({
  id: 'a1', type: 'task_created', title: '创建了任务 X', titleEn: 'Created task X',
  description: '描述内容', descriptionEn: 'Desc EN',
  actor: { name: 'Alice' }, timestamp: minsAgo(5), ...over,
})

describe('RecentActivity rendering & time derivation', () => {
  it('renders header, title, description, actor and minute-ago label (zh)', () => {
    render(<RecentActivity activities={[act()]} />)
    expect(screen.getByText('最近活动')).toBeInTheDocument()
    expect(screen.getByText('创建了任务 X')).toBeInTheDocument()
    expect(screen.getByText('描述内容')).toBeInTheDocument()
    expect(screen.getByText('Alice')).toBeInTheDocument()
    expect(screen.getByText('5分钟前')).toBeInTheDocument()
  })
  it('just-now, hour-ago and day-ago branches (zh)', () => {
    render(<RecentActivity activities={[
      act({ id: '1', title: 'T1', timestamp: minsAgo(0) }),
      act({ id: '2', title: 'T2', timestamp: minsAgo(120) }),
      act({ id: '3', title: 'T3', timestamp: minsAgo(60 * 24 * 2) }),
    ]} />)
    expect(screen.getByText('刚刚')).toBeInTheDocument()
    expect(screen.getByText('2小时前')).toBeInTheDocument()
    expect(screen.getByText('2天前')).toBeInTheDocument()
  })
  it('english locale: header, titleEn/descriptionEn, time units', () => {
    render(<RecentActivity locale="en" activities={[act({ timestamp: minsAgo(90) })]} />)
    expect(screen.getByText('Recent Activity')).toBeInTheDocument()
    expect(screen.getByText('Created task X')).toBeInTheDocument()
    expect(screen.getByText('Desc EN')).toBeInTheDocument()
    expect(screen.getByText('1h ago')).toBeInTheDocument()
  })
  it('english falls back to zh title when titleEn missing', () => {
    render(<RecentActivity locale="en" activities={[act({ titleEn: undefined, descriptionEn: undefined })]} />)
    expect(screen.getByText('创建了任务 X')).toBeInTheDocument()
    expect(screen.getByText('描述内容')).toBeInTheDocument()
  })
  it('sorts newest first and slices to maxItems', () => {
    render(<RecentActivity maxItems={2} activities={[
      act({ id: 'old', title: 'OLD', timestamp: minsAgo(300) }),
      act({ id: 'new', title: 'NEW', timestamp: minsAgo(1) }),
      act({ id: 'mid', title: 'MID', timestamp: minsAgo(60) }),
    ]} />)
    expect(screen.getByText('NEW')).toBeInTheDocument()
    expect(screen.getByText('MID')).toBeInTheDocument()
    expect(screen.queryByText('OLD')).not.toBeInTheDocument()
    const first = screen.getByText('NEW').compareDocumentPosition(screen.getByText('MID'))
    expect(first & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
  it('many items do not break rendering (>=7 days uses date label, not relative)', () => {
    const old = new Date(Date.now() - 10 * 86400000)
    render(<RecentActivity activities={[act({ timestamp: old.toISOString() })]} />)
    expect(screen.queryByText('10天前')).not.toBeInTheDocument()
    expect(screen.getByText(/月|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec/)).toBeInTheDocument()
  })
})

describe('RecentActivity states & variants', () => {
  it('empty state zh, and hidden when showEmpty=false', () => {
    const { rerender } = render(<RecentActivity activities={[]} />)
    expect(screen.getByText('暂无活动记录')).toBeInTheDocument()
    rerender(<RecentActivity activities={[]} showEmpty={false} />)
    expect(screen.queryByText('暂无活动记录')).not.toBeInTheDocument()
  })
  it('empty state en', () => {
    render(<RecentActivity activities={[]} locale="en" />)
    expect(screen.getByText('No activity yet')).toBeInTheDocument()
  })
  it('loading shows header + skeleton, hides items', () => {
    render(<RecentActivity loading activities={[act()]} />)
    expect(screen.getByText('最近活动')).toBeInTheDocument()
    expect(screen.queryByText('创建了任务 X')).not.toBeInTheDocument()
  })
  it('minimal variant shows title+time only; compact shows description', () => {
    const { rerender } = render(<RecentActivity variant="minimal" activities={[act()]} />)
    expect(screen.getByText('创建了任务 X')).toBeInTheDocument()
    expect(screen.queryByText('描述内容')).not.toBeInTheDocument()
    expect(screen.queryByText('Alice')).not.toBeInTheDocument()
    rerender(<RecentActivity variant="compact" activities={[act()]} />)
    expect(screen.getByText('描述内容')).toBeInTheDocument()
    expect(screen.queryByText('Alice')).not.toBeInTheDocument()
  })
  it('clicking an item calls onItemClick with that activity', () => {
    const onItemClick = vi.fn()
    const a = act()
    render(<RecentActivity activities={[a]} onItemClick={onItemClick} />)
    fireEvent.click(screen.getByText('创建了任务 X'))
    expect(onItemClick).toHaveBeenCalledTimes(1)
    expect(onItemClick.mock.calls[0][0]).toMatchObject({ id: 'a1', type: 'task_created', title: '创建了任务 X' })
  })
  it('item without actor/description renders title only', () => {
    render(<RecentActivity activities={[act({ actor: undefined, description: undefined })]} />)
    expect(screen.getByText('创建了任务 X')).toBeInTheDocument()
    expect(screen.queryByText('Alice')).not.toBeInTheDocument()
  })
})
