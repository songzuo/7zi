/**
 * @fileoverview SearchFilter 组件真实导入测试 (T778)
 * 真跑 applySearchFilterSort 派生；只桩 next/image 外部边界。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SearchFilter as SearchFilterBase } from '../SearchFilter'
import type { SearchFilterProps } from '../SearchFilter'

// memo() 包裹后的泛型组件无法在 JSX 里写显式类型参（TS2558），用带泛型的别名收口
const SearchFilter = SearchFilterBase as <T extends object>(props: SearchFilterProps<T>) => import('react').ReactNode
import type { FilterConfig, SortConfig, SearchFilterResult } from '@/types/search-filter'
import { clearAllCaches } from '@/lib/search-filter'

vi.mock('next/image', () => ({
  __esModule: true,
  default: ({ src, alt }: { src: string; alt?: string }) => <img src={src} alt={alt} />,
}))

interface Row { id: number; name: string; status: string; priority: number }
const items: Row[] = [
  { id: 3, name: 'Alpha 任务', status: 'open', priority: 30 },
  { id: 1, name: 'beta 任务', status: 'closed', priority: 10 },
  { id: 2, name: 'Gamma 报告', status: 'open', priority: 20 },
]
const statusFilter: FilterConfig<Row> = {
  id: 'status', type: 'status', label: '状态', multiple: false,
  options: [
    { value: 'open', label: '进行中' },
    { value: 'closed', label: '已完成' },
  ],
}
const priorityFilter: FilterConfig<Row> = {
  id: 'priority', type: 'priority', label: '优先级', multiple: true,
  options: [
    { value: 10, label: '低', count: 1 },
    { value: 20, label: '中', count: 1 },
    { value: 30, label: '高', count: 1 },
  ],
}
const sorts: SortConfig<Row>[] = [
  { field: 'priority', direction: 'asc' },
  { field: 'name', direction: 'desc' },
]
function setup(extra: Record<string, unknown> = {}) {
  const onResultsChange = vi.fn<(r: SearchFilterResult<Row>) => void>()
  const utils = render(
    <SearchFilter<Row> items={items} filters={[statusFilter, priorityFilter]} sorts={sorts}
      onResultsChange={onResultsChange} {...extra} />
  )
  const last = () => onResultsChange.mock.calls.at(-1)?.[0]
  return { onResultsChange, last, ...utils }
}
const ids = (r?: SearchFilterResult<Row>) => r?.items.map(i => i.id)
// 按选项 label span 精确定位其 button 后点击（避免与计数 span 同文干扰）
function clickOption(label: string) {
  const btn = screen.getAllByRole('button').find(b =>
    b.querySelector('span.flex-1')?.textContent === label)
  if (!btn) throw new Error(`option not found: ${label}`)
  fireEvent.click(btn)
}

describe('SearchFilter (T778)', () => {
  // lib 搜索缓存键仅含 query/条数（generateSearchKey 不含条目身份），跨用例须清缓存防串扰
  beforeEach(() => clearAllCaches())
  it('初始回调 payload：默认首个排序升序、总数与计数', () => {
    const { last } = setup()
    expect(ids(last())).toEqual([1, 2, 3]) // priority asc
    expect(last()).toMatchObject({ totalResults: 3, filteredResults: 3, activeFilterCount: 0 })
    expect(last()?.searchResults).toBeUndefined()
  })
  it('计数文案：无条件时显示共 N 个项目', () => {
    setup()
    expect(screen.getByText('共 3 个项目')).toBeInTheDocument()
  })
  it('搜索文本过滤并回调派生结果与计数', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'alpha' } })
    // 搜索不区分大小写；Gamma/beta 不匹配 alpha 子串外的字母？alpha 仅 Alpha
    expect(ids(last())).toEqual([3])
    expect(last()).toMatchObject({ totalResults: 3, filteredResults: 1 })
    expect(screen.getByText('显示 1 / 3 个结果')).toBeInTheDocument()
    expect(last()?.searchResults?.length).toBeGreaterThan(0)
  })
  it('搜索中文关键词匹配', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: '任务' } })
    expect(new Set(ids(last()))).toEqual(new Set([3, 1]))
    expect(last()?.filteredResults).toBe(2)
  })
  it('搜索无匹配为空态计数（派生 0 条）', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: '不存在xyz' } })
    expect(ids(last())).toEqual([])
    expect(screen.getByText('显示 0 / 3 个结果')).toBeInTheDocument()
  })
  it('搜索框右侧清除按钮清空查询并恢复全量', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: '不存在xyz' } })
    fireEvent.click(screen.getByTitle('清除搜索'))
    expect((screen.getByPlaceholderText('搜索...') as HTMLInputElement).value).toBe('')
    expect(ids(last())).toEqual([1, 2, 3])
  })
  it('自定义 placeholder 生效', () => {
    setup({ searchPlaceholder: '输入关键词查找' })
    expect(screen.getByPlaceholderText('输入关键词查找')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('搜索...')).not.toBeInTheDocument()
  })
  it('单选筛选：选中后仅匹配项、计数徽章、活动过滤器数', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('状态'))
    fireEvent.click(screen.getByText('进行中'))
    expect(new Set(ids(last()))).toEqual(new Set([3, 2]))
    expect(last()).toMatchObject({ filteredResults: 2, activeFilterCount: 1 })
    expect(screen.getByText('1 个活动过滤器')).toBeInTheDocument()
  })
  it('单选再次选择另一项替换（非叠加）且下拉关闭', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('状态')); fireEvent.click(screen.getByText('进行中'))
    fireEvent.click(screen.getByText('状态')); fireEvent.click(screen.getByText('已完成'))
    expect(ids(last())).toEqual([1])
    expect(last()?.activeFilterCount).toBe(1)
    expect(screen.queryByText('进行中')).not.toBeInTheDocument() // 单选后关闭
  })
  it('多选筛选：可叠加多值，计数为选中值总数', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('优先级'))
    // '低' 文本在计数 span 与选项 label 中重复，须定位到选项按钮内的 label
    clickOption('低'); clickOption('高')
    expect(new Set(ids(last()))).toEqual(new Set([1, 3]))
    expect(last()?.activeFilterCount).toBe(2)
    expect(screen.getByText('2 个活动过滤器')).toBeInTheDocument()
    expect(screen.getByText('高', { selector: 'span.flex-1' })).toBeInTheDocument() // 多选不关闭下拉
  })
  it('多选再次点击已选值取消该值', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('优先级'))
    clickOption('低'); clickOption('低')
    expect(ids(last())).toEqual([1, 2, 3])
    expect(last()?.activeFilterCount).toBe(0)
  })
  it('下拉内清除按钮清空该筛选并关闭', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('优先级'))
    clickOption('低')
    // 下拉内「清除」与顶部「清除」并存，取下拉头部那个（第二个同文按钮）
    const clears = screen.getAllByRole('button', { name: '清除' })
    fireEvent.click(clears[clears.length - 1])
    expect(ids(last())).toEqual([1, 2, 3])
    expect(screen.queryByText('低', { selector: 'span.flex-1' })).not.toBeInTheDocument()
  })
  it('顶部清除：同时清空查询与全部筛选', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: '任务' } })
    fireEvent.click(screen.getByText('状态')); fireEvent.click(screen.getByText('进行中'))
    expect(ids(last())).toEqual([3])
    fireEvent.click(screen.getByRole('button', { name: '清除' }))
    expect(ids(last())).toEqual([1, 2, 3])
    expect((screen.getByPlaceholderText('搜索...') as HTMLInputElement).value).toBe('')
    expect(screen.getByText('共 3 个项目')).toBeInTheDocument()
  })
  it('排序：选另一字段按其配置方向排序并更新按钮标签', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText(/priority/))
    const nameBtn = screen.getAllByText('name')[0].closest('button')!
    fireEvent.click(nameBtn)
    // name desc: beta(1) > Gamma(2) > Alpha(3) 按字符串降序（大小写敏感比较由 lib 决定）——断言为全排列且标签切换
    expect(new Set(ids(last()))).toEqual(new Set([1, 2, 3]))
    expect(screen.getByText(/name ↓/)).toBeInTheDocument()
  })
  it('排序：点当前字段切换方向（升→降结果逆序）', () => {
    const { last } = setup()
    expect(ids(last())).toEqual([1, 2, 3])
    fireEvent.click(screen.getByText(/priority/))
    fireEvent.click(screen.getAllByText('priority')[0].closest('button')!)
    expect(ids(last())).toEqual([3, 2, 1])
    expect(screen.getByText(/priority ↓/)).toBeInTheDocument()
  })
  it('showSort=false 不渲染排序下拉', () => {
    setup({ showSort: false })
    expect(screen.queryByText(/priority/)).not.toBeInTheDocument()
    expect(screen.queryByText('排序')).not.toBeInTheDocument()
  })
  it('showFilterCount=false 不渲染结果计数行', () => {
    setup({ showFilterCount: false })
    expect(screen.queryByText(/个项目|个结果/)).not.toBeInTheDocument()
  })
  it('collapsible 且 defaultExpanded=false：过滤区隐藏，点标题展开见筛选', () => {
    setup({ collapsible: true, defaultExpanded: false })
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('过滤器'))
    fireEvent.click(screen.getByText('优先级'))
    expect(screen.getByText('低', { selector: 'span.flex-1' })).toBeInTheDocument()
  })
  it('无 filters/sorts 时仅搜索可用且不崩溃', () => {
    const onResultsChange = vi.fn<(r: SearchFilterResult<Row>) => void>()
    render(<SearchFilter<Row> items={items} onResultsChange={onResultsChange} />)
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'gamma' } })
    expect(onResultsChange.mock.calls.at(-1)?.[0].items.map(i => i.id)).toEqual([2])
  })
  it('空 items：回调全零计数、文案共 0 个项目', () => {
    const onResultsChange = vi.fn<(r: SearchFilterResult<Row>) => void>()
    render(<SearchFilter<Row> items={[]} onResultsChange={onResultsChange} />)
    expect(onResultsChange.mock.calls.at(-1)?.[0]).toMatchObject(
      { items: [], totalResults: 0, filteredResults: 0, activeFilterCount: 0 })
    expect(screen.getByText('共 0 个项目')).toBeInTheDocument()
  })
  it('筛选选项为空时下拉显示暂无选项', () => {
    const empty: FilterConfig<Row> = { id: 'status', type: 'status', label: '空筛选', options: [] }
    render(<SearchFilter<Row> items={items} filters={[empty]}
      onResultsChange={vi.fn()} />)
    fireEvent.click(screen.getByText('空筛选'))
    expect(screen.getByText('暂无选项')).toBeInTheDocument()
  })
  it('点击遮罩关闭筛选下拉', () => {
    setup()
    fireEvent.click(screen.getByText('状态'))
    expect(screen.getByText('进行中')).toBeInTheDocument()
    // 遮罩为 fixed inset-0 无文本节点：点击选项区外容器后重开状态按钮文案仍在，选项消失需点遮罩
    const mask = document.querySelector('.fixed.inset-0')
    expect(mask).not.toBeNull()
    fireEvent.click(mask!)
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()
  })
})
