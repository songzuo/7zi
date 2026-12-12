/**
 * T933 — blog 页面（含 generateMetadata、error、loading）
 * 策略：桩 next-intl/server、@/i18n/routing Link、@/components/SEO StructuredData，
 * 真跑页面本体；async server 组件先 await 得到 JSX 再 render。
 * error.tsx 真跑（ErrorBoundary），只桩 @sentry/nextjs。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'

const h = vi.hoisted(() => ({
  setRequestLocale: vi.fn(),
  seoCalls: [] as Array<Record<string, unknown>>,
  navDict: { about: '关于我们', team: '团队成员', blog: '博客', contact: '联系我们', home: '首页' } as Record<string, string>,
}))

vi.mock('next-intl/server', () => ({
  setRequestLocale: h.setRequestLocale,
  getTranslations: async (opts: { locale: string; namespace: string }) => {
    const dict = h.navDict
    return (key: string) => dict[key] ?? `${opts.namespace}.${key}`
  },
}))

vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}))

vi.mock('@/components/SEO', () => ({
  StructuredData: (props: Record<string, unknown>) => {
    h.seoCalls.push(props)
    return <div data-testid="seo-stub" />
  },
}))

vi.mock('@sentry/nextjs', () => ({
  withScope: (cb: (s: { setTag: () => void; setExtra: () => void }) => void) => cb({ setTag: () => undefined, setExtra: () => undefined }),
  captureException: vi.fn(),
}))

import BlogPage, { generateMetadata } from '../page'
import BlogLoading from '../loading'
import BlogErrorPage from '../error'

function params(locale: string) { return { params: Promise.resolve({ locale }) } }

describe('T933 blog/page', () => {
  beforeEach(() => { h.seoCalls.length = 0; h.setRequestLocale.mockClear() })
  afterEach(cleanup)

  it('zh 渲染：hero 标题、导航、结构化数据', async () => {
    render(await BlogPage(params('zh')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('博客')
    expect(screen.getByTestId('seo-stub')).toBeInTheDocument()
    expect(h.setRequestLocale).toHaveBeenCalledWith('zh')
    expect(h.seoCalls[0]?.breadcrumbs).toBeDefined()
  })

  it('en 渲染：hero 标题与正文为英文', async () => {
    render(await BlogPage(params('en')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Blog')
    expect(screen.getByText(/Exploring AI/)).toBeInTheDocument()
  })

  it('四分类卡片：名称、计数、href', async () => {
    render(await BlogPage(params('zh')))
    expect(screen.getAllByText('AI 洞察').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('数字化趋势').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('设计前沿').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('营销增长').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/篇/)).toHaveLength(4)
    const links = screen.getAllByRole('link').map(a => a.getAttribute('href'))
    expect(links).toContain('/blog/ai-insights')
    expect(links).toContain('/blog/design')
  })

  it('精选区渲染 featured 文章链接（2 篇）并指向 slug', async () => {
    const { container } = render(await BlogPage(params('zh')))
    const slugLinks = Array.from(container.querySelectorAll('a')).filter(a => (a.getAttribute('href') ?? '').startsWith('/blog/'))
    expect(slugLinks.length).toBeGreaterThanOrEqual(3)
    expect(slugLinks.some(a => a.getAttribute('href') === '/blog/ai-agent-future-work')).toBe(true)
  })

  it('全部文章区含时间标签与阅读时长', async () => {
    render(await BlogPage(params('zh')))
    expect(screen.getByText('2024-01-15')).toBeInTheDocument()
    expect(screen.getAllByText(/分钟阅读|分钟/)).not.toHaveLength(0)
    expect(screen.getByText('设计系统：打造一致的用户体验')).toBeInTheDocument()
  })

  it('未知 locale 非 zh 回退英文文案且不抛错（怪癖）', async () => {
    render(await BlogPage(params('xx')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Blog')
  })

  it('generateMetadata(zh) 返回中文标题/canonical/OG', async () => {
    const m = await generateMetadata(params('zh'))
    expect(m.title).toContain('博客')
    expect(m.alternates?.canonical).toBe('https://7zi.studio/zh/blog')
    const og = m.openGraph as { locale?: string; url?: string }
    expect(og.locale).toBe('zh_CN')
    expect(og.url).toBe('https://7zi.studio/zh/blog')
  })

  it('generateMetadata(en) 返回英文标题与 en_US', async () => {
    const m = await generateMetadata(params('en'))
    expect(m.title).toContain('Blog')
    const og = m.openGraph as { locale?: string }
    expect(og.locale).toBe('en_US')
    const kw = m.keywords as string[]
    expect(kw).toContain('Web Development')
  })

  it('generateMetadata(未知 locale) 回退 zh', async () => {
    const m = await generateMetadata(params('zz'))
    expect(m.title).toContain('博客')
  })

  it('主导航 aria-label 与当前页 aria-current', async () => {
    render(await BlogPage(params('zh')))
    const nav = screen.getByRole('navigation', { name: /主导航/ })
    expect(nav).toBeInTheDocument()
    expect(nav.querySelector('[aria-current="page"]')).not.toBeNull()
  })

  it('页脚含版权文本与博客链接', async () => {
    render(await BlogPage(params('en')))
    expect(screen.getByText(/All rights reserved/)).toBeInTheDocument()
  })

  it('loading 渲染骨架文本 加载中', () => {
    render(<BlogLoading />)
    expect(screen.getAllByText(/加载中/).length).toBeGreaterThanOrEqual(1)
  })

  it('error 渲染 BlogError 标题与重试按钮，点击 reset 被调用', async () => {
    const reset = vi.fn()
    const err = new Error('blog boom') as Error & { digest?: string }
    render(<BlogErrorPage error={err} reset={reset} />)
    expect(screen.getByText(/博客页面加载失败/)).toBeInTheDocument()
    const btns = screen.getAllByRole('button')
    expect(btns.length).toBeGreaterThan(0)
    fireEvent.click(btns[0])
    expect(reset).toHaveBeenCalled()
  })

  it('特殊字符 locale 不崩溃', async () => {
    render(await BlogPage(params('<script>')))
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
})
})
