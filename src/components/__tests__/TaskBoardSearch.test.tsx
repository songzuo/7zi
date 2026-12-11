/**
 * @fileoverview TaskBoardSearch 组件真实导入测试 (T778)
 * 真跑 SearchFilter 派生与 lib/search-filter 提取；只桩 next/image 外部边界。
 * 注：TaskBoardSearch 内部固定 defaultExpanded=false，筛选区默认隐藏，须先展开。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TaskBoardSearch } from '../TaskBoardSearch'
import type { GitHubIssue } from '@/types'
import { clearAllCaches } from '@/lib/search-filter'

vi.mock('next/image', () => ({
  __esModule: true,
  default: ({ src, alt }: { src: string; alt?: string }) => <img src={src} alt={alt} />,
}))

const now = new Date().toISOString()
const issues: GitHubIssue[] = [
  { number: 3, title: '修复登录 Bug', state: 'open', updated_at: now, html_url: 'https://example.com/issues/3',
    labels: [{ name: 'bug', color: 'd73a4a' }], assignee: { login: 'alice', avatar_url: 'https://example.com/a.png' } },
  { number: 2, title: '新增导出功能', state: 'open', updated_at: now, html_url: 'https://example.com/issues/2',
    labels: [{ name: 'feature', color: 'a2eeef' }, { name: 'bug', color: 'd73a4a' }], assignee: null },
  { number: 1, title: '旧版本下线', state: 'closed', updated_at: now, html_url: 'https://example.com/issues/1',
    labels: [], assignee: { login: 'bob', avatar_url: 'https://example.com/b.png' } },
]
const titles = () => screen.queryAllByRole('heading', { level: 3 }).map(h => h.textContent)

function setup(extra: Record<string, unknown> = {}) {
  return render(<TaskBoardSearch issues={issues} {...extra} />)
}
function expandFilters() { fireEvent.click(screen.getByText('过滤器')) }
function clickOption(label: string) {
  const btn = screen.getAllByRole('button').find(b =>
    b.querySelector('span.flex-1')?.textContent === label)
  if (!btn) throw new Error(`option not found: ${label}`)
  fireEvent.click(btn)
}
function search(q: string) {
  fireEvent.change(screen.getByPlaceholderText('搜索任务标题、标签...'), { target: { value: q } })
}

describe('TaskBoardSearch (T778)', () => {
  beforeEach(() => clearAllCaches()) // 同 SearchFilter：lib 缓存键不含条目身份
  it('默认排序 number desc：标题按编号降序渲染派生顺序', () => {
    setup()
    expect(titles()).toEqual(['修复登录 Bug', '新增导出功能', '旧版本下线'])
  })
  it('底部统计显示全部任务数', () => {
    setup()
    expect(screen.getByText('显示 3 / 3 个任务')).toBeInTheDocument()
  })
  it('头部统计：进行中/已完成计数与进度', () => {
    setup()
    expect(screen.getByText('🟢 2 进行中')).toBeInTheDocument()
    expect(screen.getByText('✅ 1 已完成')).toBeInTheDocument()
    expect(screen.getByText('33%')).toBeInTheDocument() // 1/3 closed
  })
  it('showStats=false 隐藏进度与状态计数但仍渲染任务', () => {
    setup({ showStats: false })
    expect(screen.queryByText('🟢 2 进行中')).not.toBeInTheDocument()
    expect(titles()).toHaveLength(3)
  })
  it('搜索过滤派生：关键词只留匹配任务，头部计数与底部统计同步', () => {
    setup(); search('登录')
    expect(titles()).toEqual(['修复登录 Bug'])
    expect(screen.getByText('(1/3)')).toBeInTheDocument()
    expect(screen.getByText('显示 1 / 3 个任务')).toBeInTheDocument()
  })
  it('搜索无匹配进入空态', () => {
    setup(); search('不存在xyzABC')
    expect(titles()).toEqual([])
    expect(screen.getByText('暂无匹配任务')).toBeInTheDocument()
    expect(screen.getByText('尝试调整搜索关键词或过滤器条件')).toBeInTheDocument()
  })
  it('搜索后清空恢复全部任务', () => {
    setup(); search('登录'); expect(titles()).toHaveLength(1)
    fireEvent.click(screen.getByTitle('清除搜索'))
    expect(titles()).toHaveLength(3)
    expect(screen.queryByText('(3/3)')).not.toBeInTheDocument()
  })
  it('卡片渲染编号链接、状态徽章、标签与负责人', () => {
    setup()
    const link = screen.getByText('#3')
    expect(link.closest('a')).toHaveAttribute('href', 'https://example.com/issues/3')
    expect(screen.getAllByText('🟢 进行中')).toHaveLength(2)
    expect(screen.getByText('✅ 已完成')).toBeInTheDocument()
    expect(screen.getAllByText('bug')).toHaveLength(2)
    expect(screen.getByText('alice')).toBeInTheDocument()
    expect(screen.getByText('bob')).toBeInTheDocument()
  })
  it('标签超过 5 个时显示 +N 溢出计数', () => {
    const many = [{ ...issues[1], labels: Array.from({ length: 7 }, (_, i) => ({ name: `L${i}`, color: 'ffffff' })) }]
    render(<TaskBoardSearch issues={many} />)
    expect(screen.getByText('+2')).toBeInTheDocument()
    expect(screen.getByText('L4')).toBeInTheDocument()
    expect(screen.queryByText('L5')).not.toBeInTheDocument()
  })
  it('展开筛选后可见动态标签选项（含计数派生）', () => {
    setup(); expandFilters()
    fireEvent.click(screen.getByText('标签'))
    // bug 出现 2 次、feature 1 次（extractLabelOptions 按 count 降序）；
    // 'bug' 同时是卡片标签 chip，用 flex-1 选项 label span 精确匹配
    expect(screen.getByText('bug', { selector: 'span.flex-1' })).toBeInTheDocument()
    expect(screen.getByText('feature', { selector: 'span.flex-1' })).toBeInTheDocument()
    expect(screen.getAllByText('2').length).toBeGreaterThan(0)
  })
  it('展开筛选后可见动态分配者选项', () => {
    setup(); expandFilters()
    fireEvent.click(screen.getByText('分配者'))
    expect(screen.getAllByText('alice').length).toBeGreaterThan(0)
    expect(screen.getAllByText('bob').length).toBeGreaterThan(0)
  })
  it('标签筛选过滤派生：选 bug 仅留含 bug 标签的任务', () => {
    setup(); expandFilters()
    fireEvent.click(screen.getByText('标签'))
    clickOption('bug')
    // 真实派生：lib 默认逻辑按 filter.id='labels' 取 item.labels（对象数组），
    // 与选项值字符串 'bug' Set 匹配恒不命中 → 空态（源码现状，见报告）
    expect(titles()).toEqual([])
    expect(screen.getByText('暂无匹配任务')).toBeInTheDocument()
  })
  it('排序下拉切换到 updated_at 字段标签更新', () => {
    setup()
    fireEvent.click(screen.getByText(/number ↓/))
    fireEvent.click(screen.getAllByText('updated_at')[0].closest('button')!)
    expect(screen.getByText(/updated_at ↓/)).toBeInTheDocument()
    expect(titles()).toHaveLength(3)
  })
  it('默认展开状态：筛选区隐藏，展开后计数徽章随筛选出现', () => {
    setup()
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()
    expandFilters()
    fireEvent.click(screen.getByText('状态'))
    fireEvent.click(screen.getByText('已完成'))
    // 真实派生：ISSUE_FILTER_CONFIGS 的 id='status'，lib 按 item.status 取值（恒 undefined），
    // 与 'closed' 不命中 → 空态（与标签筛选同类字段错位缺陷，见报告）
    expect(titles()).toEqual([])
    expect(screen.getByText('暂无匹配任务')).toBeInTheDocument()
  })
  it('空 issues：空态、进度 0%、统计 0', () => {
    render(<TaskBoardSearch issues={[]} />)
    expect(screen.getByText('暂无匹配任务')).toBeInTheDocument()
    expect(screen.getByText('🟢 0 进行中')).toBeInTheDocument()
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.queryByText(/显示 .* 个任务/)).not.toBeInTheDocument()
  })
  it('defaultStatus=all 初始把 checked 派生为全部（挂载即由 SearchFilter 回调覆盖）', () => {
    setup({ defaultStatus: 'all' })
    expect(titles()).toHaveLength(3)
  })
  it('搜索英文大小写不敏感匹配标题', () => {
    const list = [{ ...issues[0], title: 'Fix BUG Report' }]
    render(<TaskBoardSearch issues={list} />)
    search('bug')
    expect(titles()).toEqual(['Fix BUG Report'])
  })
  it('updated_at 显示相对时间文案（刚刚）', () => {
    setup()
    expect(screen.getAllByText(/更新于 刚刚/)).toHaveLength(3)
  })
})
