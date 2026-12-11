// @ts-nocheck
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SearchResults } from '../SearchResults'

const mk = (item: any, extra: any = {}) => ({ item, matchedFields: [], highlights: [], score: 0.9, ...extra })
const task = mk({ id: '1', type: 'task', name: 'Write docs', description: 'Long description here', status: 'open', priority: 'high', assignee: 'Alice', updatedAt: '2026-01-02T00:00:00Z' })
const project = mk({ id: '2', type: 'project', name: 'Apollo', description: 'moonshot' })
const member = mk({ id: '3', type: 'member', name: 'Bob', login: 'bobdev' })
const agent = mk({ id: '4', type: 'agent', name: 'Helper Bot' })

describe('SearchResults rendering & grouping', () => {
  it('renders header with total found and grouped sections by type', () => {
    render(<SearchResults results={[task, project, member, agent]} />)
    expect(screen.getByText('Search Results')).toBeInTheDocument()
    expect(screen.getByText('4 found')).toBeInTheDocument()
    expect(screen.getAllByText('Tasks').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Write docs')).toBeInTheDocument()
    expect(screen.getByText('Apollo')).toBeInTheDocument()
  })
  it('empty state shows No results found guidance', () => {
    render(<SearchResults results={[]} />)
    expect(screen.getByText('0 found')).toBeInTheDocument()
    expect(screen.getByText('No results found')).toBeInTheDocument()
    expect(screen.getByText('Try adjusting your search or filters')).toBeInTheDocument()
  })
  it('uses explicit total prop over filtered count', () => {
    render(<SearchResults results={[task]} total={42} />)
    expect(screen.getByText('42 found')).toBeInTheDocument()
  })
  it('task badges: status, priority, assignee, relevance %', () => {
    render(<SearchResults results={[task]} />)
    expect(screen.getByText('open')).toBeInTheDocument()
    expect(screen.getByText('high')).toBeInTheDocument()
    expect(screen.getByText('Assignee: Alice')).toBeInTheDocument()
    expect(screen.getByText('Relevance: 90%')).toBeInTheDocument()
  })
  it('member shows @login, closed/low priority branches render', () => {
    const t2 = mk({ id: '5', type: 'task', name: 'Closed low', status: 'closed', priority: 'low' })
    render(<SearchResults results={[member, t2]} />)
    expect(screen.getByText('@bobdev')).toBeInTheDocument()
    expect(screen.getByText('closed')).toBeInTheDocument()
    expect(screen.getByText('low')).toBeInTheDocument()
  })
  it('shows highlights (max 2) with mark styling applied', () => {
    const r = mk({ id: '6', type: 'task', name: 'HL', status: 'open', priority: 'medium' }, {
      highlights: [
        { field: 'name', text: 'found <mark>docs</mark> here', start: 0, end: 1 },
        { field: 'desc', text: 'second <mark>hit</mark>', start: 0, end: 1 },
        { field: 'extra', text: 'THIRD_SHOULD_NOT_SHOW', start: 0, end: 1 },
      ],
    })
    const { container } = render(<SearchResults results={[r]} />)
    expect(screen.getByText('name:')).toBeInTheDocument()
    expect(container.querySelectorAll('mark').length).toBe(2)
    expect(screen.queryByText(/THIRD_SHOULD_NOT_SHOW/)).toBeNull()
    expect(screen.getByText('medium')).toBeInTheDocument()
  })
})

describe('SearchResults interactions', () => {
  it('clicking a result calls onResultClick with the result object', async () => {
    const user = userEvent.setup(); const cb = vi.fn()
    render(<SearchResults results={[task]} onResultClick={cb} />)
    await user.click(screen.getByText('Write docs'))
    expect(cb).toHaveBeenCalledWith(task)
  })
  it('type filter buttons toggle section visibility off/on', async () => {
    const user = userEvent.setup()
    render(<SearchResults results={[task, project]} />)
    expect(screen.getByText('Write docs')).toBeInTheDocument()
    // header filter pills contain icon+label; click the Tasks pill (first matching button group)
    const pills = screen.getAllByRole('button').filter(b => /Tasks/.test(b.textContent || ''))
    await user.click(pills[0])
    expect(screen.queryByText('Write docs')).toBeNull()
    expect(screen.getByText('Apollo')).toBeInTheDocument()
    await user.click(pills[0])
    expect(screen.getByText('Write docs')).toBeInTheDocument()
  })
  it('showTypeFilter=false hides filter pills', () => {
    render(<SearchResults results={[task]} showTypeFilter={false} />)
    // section header still shows Tasks label, but pill row absent: only 1 Tasks-ish button (section toggle)
    const taskButtons = screen.getAllByRole('button').filter(b => /Tasks/.test(b.textContent || ''))
    expect(taskButtons.length).toBe(1)
  })
  it('section expand/collapse toggles item visibility', async () => {
    const user = userEvent.setup()
    render(<SearchResults results={[task]} />)
    expect(screen.getByText('Write docs')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button').find(b => /Tasks/.test(b.textContent || ''))!)
    expect(screen.queryByText('Write docs')).toBeNull()
  })
  it('pagination: renders when >1 page, Next/Previous call onPageChange, disabled at bounds', async () => {
    const user = userEvent.setup(); const cb = vi.fn()
    const { rerender } = render(<SearchResults results={[task]} total={40} page={1} pageSize={20} onPageChange={cb} />)
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(cb).toHaveBeenCalledWith(2)
    rerender(<SearchResults results={[task]} total={40} page={2} pageSize={20} onPageChange={cb} />)
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Previous' }))
    expect(cb).toHaveBeenCalledWith(1)
  })
  it('no pagination when single page', () => {
    render(<SearchResults results={[task]} total={1} pageSize={20} />)
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
  })
})
