/**
 * T933 — blog/[slug]/page.tsx（+ [slug]/error.tsx）
 * 桩 next/link、@/components/SEO ArticleSchema、NewsletterSubscribeForm、@sentry/nextjs；
 * 页面本体真跑（async server 组件 await 后 render）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'

const h = vi.hoisted(() => ({
  schemaCalls: [] as Array<Record<string, unknown>>,
}))

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}))

vi.mock('@/components/SEO', () => ({
  ArticleSchema: (props: Record<string, unknown>) => {
    h.schemaCalls.push(props)
    return <div data-testid="article-schema-stub" />
  },
}))

vi.mock('@/components/blog/NewsletterSubscribeForm', () => ({
  NewsletterSubscribeForm: () => <form data-testid="newsletter-form" aria-label="订阅表单" />,
}))

vi.mock('@sentry/nextjs', () => ({
  withScope: (cb: (s: { setTag: () => void; setExtra: () => void }) => void) => cb({ setTag: () => undefined, setExtra: () => undefined }),
  captureException: vi.fn(),
}))

import BlogPostPage from '../page'
import BlogSlugErrorPage from '../error'

function p(slug: string) { return { params: Promise.resolve({ slug }) } }

const TITLES: Record<string, string> = {
  'ai-agent-future-work': 'AI Agent 将如何改变未来的工作方式',
  'web-development-trends-2024': '2024 年 Web 开发趋势预测',
  'design-system-ux': '设计系统：打造一致的用户体验',
  'ai-content-marketing': '内容营销的 AI 革命',
}

describe('T933 blog/[slug]/page', () => {
  beforeEach(() => { h.schemaCalls.length = 0 })
  afterEach(cleanup)

  it('已知 slug 渲染对应标题与摘要', async () => {
    render(await BlogPostPage(p('ai-agent-future-work')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES['ai-agent-future-work'])
    expect(screen.getByText(/探索 AI 代理/)).toBeInTheDocument()
  })

  it.each(Object.keys(TITLES))('slug=%s 渲染对应标题', async slug => {
    render(await BlogPostPage(p(slug)))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES[slug])
  })

  it('未知 slug 回退首篇文章（怪癖：find 失败 || blogPosts[0]）', async () => {
    render(await BlogPostPage(p('no-such-slug')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES['ai-agent-future-work'])
  })

  it('空 slug 同样回退首篇', async () => {
    render(await BlogPostPage(p('')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES['ai-agent-future-work'])
  })

  it('ArticleSchema 收到正确 props', async () => {
    render(await BlogPostPage(p('web-development-trends-2024')))
    expect(h.schemaCalls).toHaveLength(1)
    const c = h.schemaCalls[0]
    expect(c.title).toBe(TITLES['web-development-trends-2024'])
    expect(c.url).toContain('/blog/web-development-trends-2024')
    expect(c.author).toBe('架构师')
  })

  it('分类徽章、日期、阅读时长、作者渲染', async () => {
    render(await BlogPostPage(p('ai-agent-future-work')))
    expect(screen.getByText('AI 洞察')).toBeInTheDocument()
    expect(screen.getByText('2024-01-15')).toBeInTheDocument()
    expect(screen.getByText(/5 分钟阅读/)).toBeInTheDocument()
    expect(screen.getByText('智能体世界专家')).toBeInTheDocument()
  })

  it('正文 HTML 经 dangerouslySetInnerHTML 渲染（h2 存在）', async () => {
    const { container } = render(await BlogPostPage(p('ai-agent-future-work')))
    const body = container.querySelector('.prose')
    expect(body?.querySelector('h2')?.textContent).toContain('引言')
    expect(body?.querySelectorAll('li').length).toBeGreaterThanOrEqual(4)
  })

  it('标签渲染（# 前缀）', async () => {
    render(await BlogPostPage(p('ai-agent-future-work')))
    expect(screen.getByText('#AI')).toBeInTheDocument()
    expect(screen.getByText('#未来工作')).toBeInTheDocument()
  })

  it('分享按钮组带 aria-labelledby 且含 3 个带 aria-label 按钮', async () => {
    render(await BlogPostPage(p('ai-agent-future-work')))
    const group = screen.getByRole('group', { name: /分享这篇文章/ })
    expect(group).toBeInTheDocument()
    const btns = screen.getAllByRole('button')
    expect(btns).toHaveLength(3)
    expect(screen.getByRole('button', { name: /Twitter/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /LinkedIn/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GitHub/ })).toBeInTheDocument()
  })

  it('分享按钮点击不抛错（当前实现无 onClick）', async () => {
    render(await BlogPostPage(p('ai-agent-future-work')))
    expect(() => fireEvent.click(screen.getByRole('button', { name: /Twitter/ }))).not.toThrow()
  })

  it('相关文章区渲染 2 篇且指向其它 slug', async () => {
    const { container } = render(await BlogPostPage(p('ai-agent-future-work')))
    expect(screen.getByText('相关文章')).toBeInTheDocument()
    const hrefs = Array.from(container.querySelectorAll('a')).map(a => a.getAttribute('href'))
    expect(hrefs).toContain('/blog/web-development-trends-2024')
    expect(hrefs).toContain('/blog/design-system-ux')
  })

  it('返回博客链接与导航链接存在', async () => {
    render(await BlogPostPage(p('design-system-ux')))
    expect(screen.getByRole('link', { name: /返回博客/ })).toHaveAttribute('href', '/blog')
    // 导航区与页脚区各有一份「关于我们」「团队成员」，用 getAll 锁定现行双份结构。
    expect(screen.getAllByRole('link', { name: '关于我们' }).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByRole('link', { name: '团队成员' }).length).toBeGreaterThanOrEqual(2)
  })

  it('订阅区标题与表单桩渲染', async () => {
    render(await BlogPostPage(p('ai-content-marketing')))
    expect(screen.getByText('订阅我们的更新')).toBeInTheDocument()
    expect(screen.getByTestId('newsletter-form')).toBeInTheDocument()
  })

  it('页脚版权文本', async () => {
    render(await BlogPostPage(p('ai-content-marketing')))
    expect(screen.getByText(/© 2024 7zi Studio/)).toBeInTheDocument()
  })

  it('[slug]/error 渲染 文章加载失败 并透传 reset', () => {
    const reset = vi.fn()
    render(<BlogSlugErrorPage error={new Error('slug boom')} reset={reset} />)
    expect(screen.getByText(/文章加载失败/)).toBeInTheDocument()
    const btns = screen.getAllByRole('button')
    fireEvent.click(btns[0])
    expect(reset).toHaveBeenCalled()
  })

  it('超长 slug 不崩溃并回退首篇', async () => {
    render(await BlogPostPage(p('x'.repeat(500))))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TITLES['ai-agent-future-work'])
  })
})
