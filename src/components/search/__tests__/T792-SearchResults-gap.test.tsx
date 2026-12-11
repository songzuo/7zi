/**
 * T792：SearchResults 缺口补充（基线 __tests__/SearchResults.test.tsx 12 条已覆盖分组/高亮上限2/
 * 点击回调/单类型筛选开关/分页基本禁用/空态）。
 * 新增未覆盖：score 派生(0/0.85/未定义)、全类型关闭回落空态、筛选后 filteredTotal 推导分页、
 * priority/status 兜底分支类名、描述/Updated 分支、无 onPageChange/onResultClick 不抛错、
 * 分组计数、展开图标切换、className 透传、total=0 优先于 filteredTotal。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SearchResults } from '../SearchResults'

const mk = (item: any, extra: any = {}) => ({ item, matchedFields: [], highlights: [], score: 0.9, ...extra })
const task = (over: any = {}, extra: any = {}) =>
  mk({ id: '1', type: 'task', name: 'Write docs', description: 'Long description', status: 'open', priority: 'high', assignee: 'Alice', updatedAt: '2026-01-02T00:00:00Z', ...over }, extra)

describe('T792 SearchResults score 派生', () => {
  it('score=0.856 → Relevance: 86%', () => {
    render(<SearchResults results={[task({}, { score: 0.856 })]} />)
    expect(screen.getByText('Relevance: 86%')).toBeInTheDocument()
  })
  it('score=0 → Relevance: 0%（0 不被当作未定义）', () => {
    render(<SearchResults results={[task({}, { score: 0 })]} />)
    expect(screen.getByText('Relevance: 0%')).toBeInTheDocument()
  })
  it('score 未定义：不渲染 Relevance 行', () => {
    const r = task(); delete (r as any).score
    render(<SearchResults results={[r]} />)
    expect(screen.queryByText(/Relevance:/)).toBeNull()
  })
})

describe('T792 SearchResults 类型过滤与计数', () => {
  it('关闭全部四类过滤后回落空态「No results found」，且标题计数 0 found', async () => {
    const user = userEvent.setup()
    render(<SearchResults results={[task(), mk({ id: '9', type: 'agent', name: 'Bot' })]} />)
    for (const label of [/Tasks/, /AI Agents/]) {
      const pill = screen.getAllByRole('button').filter(b => label.test(b.textContent || ''))[0]
      await user.click(pill)
    }
    expect(screen.getByText('No results found')).toBeInTheDocument()
    expect(screen.getByText('0 found')).toBeInTheDocument()
  })
  it('过滤后 filteredTotal 推导分页：25 条 task pageSize=10 → Page 1 of 3（无 total prop）', () => {
    const results = Array.from({ length: 25 }, (_, i) => task({ id: String(i), name: `T${i}` }))
    render(<SearchResults results={results} page={1} pageSize={10} />)
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByText('25 found')).toBeInTheDocument()
  })
  it('total=0 时以 0 为准而非 filteredTotal：显示 0 found 且无分页', () => {
    render(<SearchResults results={[task()]} total={0} />)
    expect(screen.getByText('0 found')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
  })
  it('同类多条：分组标题计数 (3)', () => {
    const results = [1, 2, 3].map(i => task({ id: String(i), name: `T${i}` }))
    render(<SearchResults results={results} />)
    expect(screen.getByText('(3)')).toBeInTheDocument()
  })
  it('展开/收起切换后再次点击可重新展开', async () => {
    const user = userEvent.setup()
    render(<SearchResults results={[task()]} />)
    const sectionBtn = screen.getAllByRole('button').find(b => /Tasks/.test(b.textContent || '') && /\(1\)/.test(b.textContent || ''))!
    await user.click(sectionBtn)
    expect(screen.queryByText('Write docs')).toBeNull()
    await user.click(sectionBtn)
    expect(screen.getByText('Write docs')).toBeInTheDocument()
  })
})

describe('T792 SearchResults 派生分支与容错', () => {
  it('priority=medium 黄色系、status≠open 灰色系类名', () => {
    render(<SearchResults results={[task({ status: 'closed', priority: 'medium' })]} />)
    expect(screen.getByText('medium').className).toContain('bg-yellow-100')
    expect(screen.getByText('closed').className).toContain('bg-zinc-100')
  })
  it('无 description 的 task 不渲染描述行，但名称仍在', () => {
    render(<SearchResults results={[task({ description: undefined })]} />)
    expect(screen.getByText('Write docs')).toBeInTheDocument()
    expect(screen.queryByText('Long description')).toBeNull()
  })
  it('task/project 显示 Updated 日期；agent 有 updatedAt 也不显示', () => {
    const proj = mk({ id: '2', type: 'project', name: 'Apollo', updatedAt: '2026-03-04T00:00:00Z' })
    const agent = mk({ id: '4', type: 'agent', name: 'Bot', updatedAt: '2026-03-04T00:00:00Z' })
    render(<SearchResults results={[proj, agent]} />)
    expect(screen.getByText(`Updated: ${new Date('2026-03-04T00:00:00Z').toLocaleDateString()}`)).toBeInTheDocument()
    expect(screen.getAllByText(/Updated:/).length).toBe(1)
  })
  it('highlights 为空数组与未定义均不渲染高亮区', () => {
    const a = task({ id: 'a' }, { highlights: [] })
    const b = task({ id: 'b', name: 'B2' }); delete (b as any).highlights
    const { container } = render(<SearchResults results={[a, b]} />)
    expect(container.querySelectorAll('mark').length).toBe(0)
  })
  it('无 onResultClick 点击结果不抛错', async () => {
    const user = userEvent.setup()
    render(<SearchResults results={[task()]} />)
    await expect(user.click(screen.getByText('Write docs'))).resolves.not.toThrow()
  })
  it('无 onPageChange 时 Next 可点（不抛错）', async () => {
    const user = userEvent.setup()
    render(<SearchResults results={[task()]} total={40} page={1} pageSize={20} />)
    await expect(user.click(screen.getByRole('button', { name: 'Next' }))).resolves.not.toThrow()
  })
  it('className 透传到根容器', () => {
    const { container } = render(<SearchResults className="my-wrap extra" results={[task()]} />)
    expect((container.firstChild as HTMLElement).className).toContain('my-wrap')
    expect((container.firstChild as HTMLElement).className).toContain('extra')
  })
  it('类型徽章文案派生：project→Projects、member→Team Members、agent→AI Agents', () => {
    render(<SearchResults results={[
      mk({ id: '2', type: 'project', name: 'Apollo' }),
      mk({ id: '3', type: 'member', name: 'Bob', login: 'bob' }),
      mk({ id: '4', type: 'agent', name: 'Bot' }),
    ]} />)
    expect(screen.getAllByText('Projects').length).toBeGreaterThanOrEqual(2) // pill + badge
    expect(screen.getAllByText('Team Members').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('AI Agents').length).toBeGreaterThanOrEqual(2)
  })
})
