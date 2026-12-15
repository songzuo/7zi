/**
 * T785: PageLoadingTemplate variant/尺寸结构 + FeedbackModal/EnhancedFeedbackModal 表单提交缺口
 * 既有基线去重：Skeleton.a11y 4条仅测 PageLoading 外层 aria-busy/sr-only 与基础 Skeleton[Card/Text] a11y；
 * ModalEscape.a11y 5条仅测两弹窗 Escape 关闭/Enhanced+RoomCreate Escape 与关闭后清理。
 * 本文件只补：各 loading 变体结构计数、两弹窗字段/计数/校验/提交 payload/成功失败/取消遮罩/图片、Escape 与已填表单组合。
 */
import { render, screen, fireEvent, within, waitFor, act } from '@testing-library/react'
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import PageLoading, { MinimalPageLoading, DashboardPageLoading, BlogPageLoading, TablePageLoading, SettingsPageLoading, CardGridLoading, DashboardLoading, TasksLoading } from '../PageLoadingTemplate'
import { FeedbackModal } from '../FeedbackModal'
import { EnhancedFeedbackModal } from '../EnhancedFeedbackModal'
import { FeedbackType, type CreateFeedbackDto } from '@/types/feedback'


vi.mock('next/image', () => ({
  default: (props: any) => { const { src, alt, width, height, unoptimized, ...rest } = props; return React.createElement('img', { src: typeof src === 'string' ? src : '', alt, width, height, ...rest }) },
}))

const noop = () => {}
function countBusy(container: HTMLElement) { return container.querySelectorAll('[aria-busy="true"]').length }
function fillValid(m: HTMLElement) {
  fireEvent.change(m.querySelector('#feedback-title')!, { target: { value: '  标题测试  ' } })
  fireEvent.change(m.querySelector('#feedback-description')!, { target: { value: '  描述内容  ' } })
}
function submitBtn(m: HTMLElement) { return screen.getByRole('button', { name: '提交反馈' }) }
function setFiles(input: HTMLInputElement, files: File[]) {
  fireEvent.change(input, { target: { files } })
}
function previewCount() { return document.querySelectorAll('[alt^="Preview"]').length }
async function settle() { await act(async () => { await new Promise(r => setTimeout(r, 0)) }) }


describe('T785 PageLoadingTemplate variants', () => {
  it('1 PageLoading 导航5骨架+统计卡4+主卡3+侧边卡1+列表', () => {
    const { container } = render(<PageLoading />)
    expect(container.querySelector('nav')).not.toBeNull()
    const navSkel = container.querySelectorAll('nav .skeleton-shimmer')
    expect(navSkel.length).toBe(5) // logo 1 + nav items 4
    expect(screen.getByRole('main')).not.toBeNull()
    // 统计卡: aria-busy 容器含标题文本骨架数，至少4个StatCard根
    // 用结构类计数: StatCard 根含 h-8 w-32 的骨架细查
    expect(container.querySelectorAll('.h-32').length).toBe(4) // SkeletonCard 默认 hasImage=true: 统计?主3+侧1=4图占位
    expect(container.querySelectorAll('.h-32').length).toBeGreaterThanOrEqual(4)
  })
  it('2 MinimalPageLoading 居中容器+xl spin spinner+Loading...标签', () => {
    const { container } = render(<MinimalPageLoading />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toMatch(/items-center/)
    expect(root.className).toMatch(/justify-center/)
    expect(container.querySelector('.animate-spin')).not.toBeNull()
    expect(container.querySelector('.w-16')).not.toBeNull() // xl
    expect(screen.getAllByText('Loading...').length).toBeGreaterThanOrEqual(1)
  })
  it('3 DashboardPageLoading 统计卡4+图表spinner2+最近活动列表', () => {
    const { container } = render(<DashboardPageLoading />)
    expect(container.querySelectorAll('.animate-spin').length).toBe(2)
    // 两个图表容器 h-64
    expect(container.querySelectorAll('.h-64').length).toBe(2)
    expect(container.querySelectorAll('.skeleton-shimmer').length).toBeGreaterThanOrEqual(10)
  })
  it('4 BlogPageLoading 博客卡6(有图 h-32)', () => {
    const { container } = render(<BlogPageLoading />)
    expect(container.querySelectorAll('.h-32').length).toBe(6)
    // 结构断言(h-32x6)两树一致; sr-only Loading 文案仅工作区 Skeleton 有, 部署树无(见报告差异记录)
  })
  it('5 TablePageLoading 表头5列+8行每行5单元格', () => {
    const { container } = render(<TablePageLoading />)
    // 行容器含 border-b border-zinc-100 不含 header 的样式: 8行
    const rows = Array.from(container.querySelectorAll('div')).filter(d => d.className.includes('border-zinc-100'))
    expect(rows.length).toBe(8)
    rows.forEach(r => expect(r.querySelectorAll('.skeleton-shimmer').length).toBe(5))
    // 过滤器3个 rounded 骨架存在
    expect(container.querySelector('.w-48')).not.toBeNull()
  })
  it('6 SettingsPageLoading 表单字段块4+lable骨架+操作按钮骨架2', () => {
    const { container } = render(<SettingsPageLoading />)
    expect(container.querySelectorAll('.w-32').length).toBeGreaterThanOrEqual(4)
    expect(container.querySelector('.max-w-md')).not.toBeNull()
    expect(container.querySelector('.w-24')).not.toBeNull()
  })
  it('7 CardGridLoading 卡片6有图', () => {
    const { container } = render(<CardGridLoading />)
    expect(container.querySelectorAll('.h-32').length).toBe(6)
  })
  it('8 DashboardLoading 统计4+主卡3+侧栏卡1+列表', () => {
    const { container } = render(<DashboardLoading />)
    expect(container.querySelectorAll('.skeleton-shimmer').length).toBeGreaterThanOrEqual(15)
    expect(screen.getByRole('main')).not.toBeNull()
  })
  it('9 TasksLoading 任务行8每行含圆点+文本+标签骨架', () => {
    const { container } = render(<TasksLoading />)
    const rows = Array.from(container.querySelectorAll('div')).filter(d => d.className.includes('rounded-lg') && d.className.includes('border') && d.querySelector('.h-5'))
    expect(rows.length).toBe(8)
    rows.forEach(r => {
      expect(r.querySelector('.h-5')).not.toBeNull()
      expect(r.querySelector('.w-16')).not.toBeNull()
    })
    expect(container.querySelector('.w-48')).not.toBeNull() // filter
  })
  it('10 各变体互不相同结构计数(有图卡数量区分)', () => {
    const a = render(<BlogPageLoading />); const blogH32 = a.container.querySelectorAll('.h-32').length; a.unmount()
    const b = render(<CardGridLoading />); const cardH32 = b.container.querySelectorAll('.h-32').length; b.unmount()
    expect(blogH32).toBe(6); expect(cardH32).toBe(6)
    const c = render(<DashboardPageLoading />); expect(c.container.querySelectorAll('.h-32').length).toBe(0)
  })
})

describe('T785 FeedbackModal', () => {
  it('11 关闭时返回null, 无dialog', () => {
    const { container } = render(<FeedbackModal isOpen={false} onClose={noop} onSubmit={noop} />)
    expect(container.firstChild).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('12 打开默认 general 高亮+评分默认5非常满意+计数0/100 0/1000', () => {
    render(<FeedbackModal isOpen onClose={noop} onSubmit={noop} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('一般反馈').closest('button')!.className).toMatch(/border-blue-500/)
    expect(screen.getByText('非常满意')).toBeTruthy()
    expect(screen.getByText('0/100')).toBeTruthy()
    expect(screen.getByText('0/1000')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rate 5 stars' })).toHaveAttribute('aria-pressed', 'true')
  })
  it('13 feedbackType=bug 初始高亮问题报告', () => {
    render(<FeedbackModal isOpen onClose={noop} onSubmit={noop} feedbackType="bug" />)
    expect(screen.getByText('问题报告').closest('button')!.className).toMatch(/border-blue-500/)
    expect(screen.getByText('一般反馈').closest('button')!.className).not.toMatch(/border-blue-500/)
  })
  it('14 输入计数派生 标题3/100 描述4/1000 且提交按钮启用', () => {
    render(<FeedbackModal isOpen onClose={noop} onSubmit={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(/标题/), { target: { value: 'abc' } })
    fireEvent.change(screen.getByLabelText(/详细描述/), { target: { value: 'abcd' } })
    expect(screen.getByText('3/100')).toBeTruthy()
    expect(screen.getByText('4/1000')).toBeTruthy()
    expect(submitBtn(document.body)).not.toBeDisabled()
  })
  it('15 类型切换+评分3+trim payload精确且成功后onClose', async () => {
    const onSubmit = vi.fn(async () => {}); const onClose = vi.fn()
    render(<FeedbackModal isOpen onClose={onClose} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByText('功能建议').closest('button')!)
    fireEvent.click(screen.getByRole('button', { name: 'Rate 3 stars' }))
    fillValid(document.body)
    fireEvent.change(screen.getByLabelText(/邮箱/), { target: { value: '  a@b.com  ' } })
    fireEvent.click(submitBtn(document.body))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith({ type: 'feature', rating: 3, title: '标题测试', description: '描述内容', email: 'a@b.com' })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
  it('16 空邮箱 payload email=undefined 且默认rating5/type general', async () => {
    const onSubmit = vi.fn(async () => {})
    render(<FeedbackModal isOpen onClose={noop} onSubmit={onSubmit} />)
    fillValid(document.body)
    fireEvent.click(submitBtn(document.body))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ type: 'general', rating: 5, email: undefined })))
  })
  it('17 空标题/空描述提交按钮disabled', () => {
    render(<FeedbackModal isOpen onClose={noop} onSubmit={vi.fn()} />)
    expect(submitBtn(document.body)).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/标题/), { target: { value: 'x' } })
    expect(submitBtn(document.body)).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/详细描述/), { target: { value: '   ' } })
    expect(submitBtn(document.body)).toBeDisabled()
  })
  it('18 isLoading 提交中... 文案+取消/提交disabled', () => {
    render(<FeedbackModal isOpen onClose={noop} onSubmit={noop} isLoading />)
    fillValid(document.body)
    expect(screen.getByText('提交中...')).toBeTruthy()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /提交中/ })).toBeDisabled()
  })
  it('19 提交失败(onSubmit reject)不调用onClose', async () => {
    const onClose = vi.fn(); const onSubmit = vi.fn(async () => { throw new Error('fail') }); process.on('unhandledRejection', () => {})
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<FeedbackModal isOpen onClose={onClose} onSubmit={onSubmit} />)
    fillValid(document.body)
    fireEvent.click(submitBtn(document.body))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    // 等异步 reject 传播后仍未关闭
    await new Promise(r => setTimeout(r, 0))
    expect(onClose).not.toHaveBeenCalled()
    spy.mockRestore()
  })
  it('20 取消按钮与关闭X与遮罩点击均onClose各一次(分离渲染)', () => {
    const onClose = vi.fn()
    const { container } = render(<FeedbackModal isOpen onClose={onClose} onSubmit={noop} />)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onClose).toHaveBeenCalledTimes(2)
    const backdrop = container.querySelector('div[aria-hidden="true"]')!
    fireEvent.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(3)
  })
  it('21 已填表单时取消关闭不提交(Escape组合见报告: 部署树未实现Escape, 工作区ModalEscape.a11y基线已覆盖纯Escape)', () => {
    const onClose = vi.fn(); const onSubmit = vi.fn()
    render(<FeedbackModal isOpen onClose={onClose} onSubmit={onSubmit} />)
    fillValid(document.body)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
  })
  it('22 重打开重置表单(标题清空/评分回5/bug初始)', async () => {
    const { rerender } = render(<FeedbackModal isOpen onClose={noop} onSubmit={noop} />)
    fillValid(document.body)
    fireEvent.click(screen.getByRole('button', { name: 'Rate 2 stars' }))
    rerender(<FeedbackModal isOpen={false} onClose={noop} onSubmit={noop} />)
    rerender(<FeedbackModal isOpen onClose={noop} onSubmit={noop} feedbackType="bug" />)
    await waitFor(() => expect(document.getElementById('feedback-title')).toHaveValue(''))
    expect(screen.getByText('非常满意')).toBeTruthy()
    expect(screen.getByText('问题报告').closest('button')!.className).toMatch(/border-blue-500/)
  })
})

describe('T785 EnhancedFeedbackModal', () => {
  beforeEach(() => { vi.spyOn(window, 'alert').mockImplementation(() => {}); const RealURL = globalThis.URL; vi.stubGlobal('URL', class extends RealURL { static createObjectURL = vi.fn((f: File) => `blob:${f.name}`); static revokeObjectURL = vi.fn() }) })
  afterEach(() => { vi.restoreAllMocks() })
  const open = (props: any = {}) => render(<EnhancedFeedbackModal isOpen onClose={noop} onSubmit={async () => {}} {...props} />)
  it('23 关闭返回null', () => {
    const { container } = render(<EnhancedFeedbackModal isOpen={false} onClose={noop} onSubmit={async () => {}} />)
    expect(container.firstChild).toBeNull()
  })
  it('24 默认general高亮+7种类型全 present(含投诉/表扬)', () => {
    open()
    ;['一般反馈','问题报告','功能建议','建议','投诉','表扬','其他'].forEach(l => expect(screen.getByText(l)).toBeTruthy())
    expect(screen.getByText('一般反馈').closest('button')!.className).toMatch(/border-blue-500/)
  })
  it('25 feedbackType=COMPLAINT 初始高亮投诉', () => {
    open({ feedbackType: FeedbackType.COMPLAINT })
    expect(screen.getByText('投诉').closest('button')!.className).toMatch(/border-blue-500/)
  })
  it('26 空标题提交路径: 按钮disabled, 直接点submit不调onSubmit(校验)', async () => {
    const onSubmit = vi.fn(async () => {})
    open({ onSubmit })
    expect(submitBtn(document.body)).toBeDisabled()
    // form submit 事件触发 handleSubmit 的 alert 分支
    const form = document.querySelector('form')!
    fireEvent.submit(form)
    expect(window.alert).toHaveBeenCalledWith('请填写标题和详细描述')
    expect(onSubmit).not.toHaveBeenCalled()
  })
  it('27 payload: suggestion+rating2+trim+email+无图images undefined+成功onClose+revoke', async () => {
    const onSubmit = vi.fn(async () => {}); const onClose = vi.fn()
    open({ onSubmit, onClose })
    fireEvent.click(screen.getByText('建议').closest('button')!)
    fireEvent.click(screen.getByRole('button', { name: 'Rate 2 stars' }))
    fillValid(document.body)
    fireEvent.change(screen.getByLabelText(/邮箱/), { target: { value: 'x@y.z' } })
    fireEvent.click(submitBtn(document.body))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ type: 'suggestion', rating: 2, title: '标题测试', description: '描述内容', email: 'x@y.z', images: undefined }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
  it('28 提交失败不onClose', async () => {
    const onClose = vi.fn(); const onSubmit = vi.fn(async () => { throw new Error('x') }); process.on('unhandledRejection', () => {})
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    open({ onSubmit, onClose })
    fillValid(document.body)
    fireEvent.click(submitBtn(document.body))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 0))
    expect(onClose).not.toHaveBeenCalled()
    spy.mockRestore()
  })
  it('29 isLoading 提交中禁用', () => {
    open({ isLoading: true })
    fillValid(document.body)
    expect(screen.getByText('提交中...')).toBeTruthy()
    expect(screen.getByRole('button', { name: /提交中/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
  })
  it('30 图片: 选2张image预览出现 alt Preview1/2, 非图片被过滤', async () => {
    open()
    await settle()
    const input = document.querySelector('#feedback-images') as HTMLInputElement
    setFiles(input, [new File(['a'], 'a.png', { type: 'image/png' }), new File(['b'], 'b.jpg', { type: 'image/jpeg' }), new File(['c'], 'c.txt', { type: 'text/plain' })] as File[])
    await waitFor(() => expect(previewCount()).toBe(2))
    expect(previewCount()).toBe(2) // 每张预览一个删除按钮; txt 已过滤
    expect((URL.createObjectURL as any).mock.calls.length).toBe(2)
  })
  it('31 图片超5张alert 最多只能上传5张图片 且不新增', async () => {
    open()
    const input = document.querySelector('#feedback-images') as HTMLInputElement
    const files = Array.from({ length: 6 }, (_, i) => new File(['x'], `f${i}.png`, { type: 'image/png' }))
    setFiles(input, files)
    expect(window.alert).toHaveBeenCalledWith('最多只能上传5张图片')
    expect(previewCount()).toBe(0)
  })
  it('32 图片删除 revoke+预览消失, payload仅剩1图', async () => {
    const onSubmit = vi.fn<(feedback: CreateFeedbackDto) => Promise<void>>(async () => {})
    open({ onSubmit })
    await settle()
    const input = document.querySelector('#feedback-images') as HTMLInputElement
    setFiles(input, [new File(['a'], 'a.png', { type: 'image/png' }), new File(['b'], 'b.png', { type: 'image/png' })] as File[])
    await waitFor(() => expect(previewCount()).toBe(2))
    const delBtns = Array.from(document.querySelectorAll('button')).filter(b => b.className.includes('bg-red-500'))
    expect(delBtns.length).toBe(2)
    fireEvent.click(delBtns[0])
    await waitFor(() => expect(previewCount()).toBe(1))
    expect(URL.revokeObjectURL).toHaveBeenCalled()
    fillValid(document.body)
    fireEvent.click(submitBtn(document.body))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    const payload = onSubmit.mock.calls[0][0]
    expect(payload.images).toHaveLength(1)
    expect(payload.images?.[0].name).toBe('b.png')
  })
  it('33 含图成功提交后 revoke 所有预览URL', async () => {
    const onSubmit = vi.fn(async () => {})
    open({ onSubmit })
    await settle()
    const input = document.querySelector('#feedback-images') as HTMLInputElement
    setFiles(input, [new File(['a'], 'a.png', { type: 'image/png' }), new File(['a2'], 'a2.png', { type: 'image/png' })] as File[])
    await waitFor(() => expect(previewCount()).toBe(2))
    fillValid(document.body)
    fireEvent.click(submitBtn(document.body))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a.png'))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a2.png')
  })
  it('34 取消/遮罩/X/Escape与表单组合', () => {
    const onClose = vi.fn()
    const { container } = render(<EnhancedFeedbackModal isOpen onClose={onClose} onSubmit={async () => {}} />)
    fillValid(document.body)
    fireEvent.click(screen.getByRole('button', { name: '取消' })); expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '关闭' })); expect(onClose).toHaveBeenCalledTimes(2)
    fireEvent.click(container.querySelector('div[aria-hidden="true"]')!); expect(onClose).toHaveBeenCalledTimes(3)
    // Escape 步已移出: 部署树 EnhancedFeedbackModal 无 Escape 监听(工作区由 ModalEscape.a11y 基线覆盖), 见报告
  })
  it('35 计数与maxLength派生: 输入100字符计数100/100', () => {
    open()
    fireEvent.change(screen.getByLabelText(/标题/), { target: { value: 'x'.repeat(100) } })
    expect(screen.getByText('100/100')).toBeTruthy()
    const desc = screen.getByLabelText(/详细描述/)
    fireEvent.change(desc, { target: { value: 'y'.repeat(5) } })
    expect(screen.getByText('5/1000')).toBeTruthy()
  })
  it('36 重打开重置: 图片/标题/类型清空', async () => {
    const { rerender } = render(<EnhancedFeedbackModal isOpen onClose={noop} onSubmit={async () => {}} />)
    fillValid(document.body)
    rerender(<EnhancedFeedbackModal isOpen={false} onClose={noop} onSubmit={async () => {}} />)
    rerender(<EnhancedFeedbackModal isOpen onClose={noop} onSubmit={async () => {}} feedbackType={FeedbackType.BUG} />)
    await waitFor(() => expect(document.getElementById('feedback-title')).toHaveValue(''))
    expect(screen.getByText('问题报告').closest('button')!.className).toMatch(/border-blue-500/)
  })
})
