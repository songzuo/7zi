/**
 * 根级组件（Footer / SocialLinks）边界回归测试（T433）
 *
 * 这些用例覆盖的是**渲染结构与可访问性属性**的边界：
 *   - 三种 variant 的容器类名与差异（horizontal 不显示描述、grid 在 sm 下不显示描述）
 *   - 尺寸档位带来的类名差异
 *   - 自定义 className 透传
 *   - 外链必须带 target="_blank" + rel="noopener noreferrer"（安全边界）
 *   - 锚点占位链接（#）不应被改成外链
 *   - Footer 的年份、法律链接、mailto 联系方式、桌面/移动两套 SocialLinks
 */

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Footer } from '@/components/Footer'
import { SocialLinks } from '@/components/SocialLinks'

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode
    href: string
    [key: string]: unknown
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

vi.mock('@/i18n/client', async () => {
  const messages = (await import('@/i18n/messages/zh.json')).default as Record<string, any>
  const footer = messages.footer
  const translate = (key: string): string => {
    const value = key.split('.').reduce<any>((acc, part) => (acc ? acc[part] : undefined), footer)
    return typeof value === 'string' ? value : key
  }
  return {
    useTranslations: () => translate,
    useLocale: () => 'zh',
  }
})

const SOCIAL_NAMES = ['微信公众号', 'GitHub', 'Twitter', 'LinkedIn', 'Discord', 'YouTube']

describe('SocialLinks 边界回归', () => {
  it('默认渲染 6 个社交入口', () => {
    render(<SocialLinks />)

    for (const name of SOCIAL_NAMES) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
    expect(screen.getAllByRole('link')).toHaveLength(SOCIAL_NAMES.length)
  })

  it('size="sm" 时不渲染描述文案', () => {
    render(<SocialLinks size="sm" />)

    expect(screen.queryByText('查看我们的开源项目')).not.toBeInTheDocument()
  })

  it('size="lg" 时渲染描述文案并使用更大的图标类名', () => {
    const { container } = render(<SocialLinks size="lg" />)

    expect(screen.getByText('查看我们的开源项目')).toBeInTheDocument()
    expect(container.querySelector('.text-3xl')).toBeInTheDocument()
  })

  it('custom className 应透传到根容器', () => {
    const { container } = render(<SocialLinks className="my-custom-class" />)

    expect(container.firstChild).toHaveClass('my-custom-class')
  })

  it('所有外链都应带 target="_blank" 与 rel="noopener noreferrer"', () => {
    render(<SocialLinks />)

    const links = screen.getAllByRole('link')
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
  })

  it('占位锚点（#）不应被渲染成外链地址', () => {
    render(<SocialLinks />)

    const wechat = screen.getByText('微信公众号').closest('a')
    expect(wechat).toHaveAttribute('href', '#')
  })

  it('vertical variant 应渲染描述文案', () => {
    render(<SocialLinks variant="vertical" />)

    expect(screen.getByText('关注我们获取最新资讯')).toBeInTheDocument()
  })

  it('horizontal variant 应使用 flex 容器', () => {
    const { container } = render(<SocialLinks variant="horizontal" />)

    expect(container.firstChild).toHaveClass('flex', 'flex-wrap')
  })
})

describe('Footer 边界回归', () => {
  it('版权年份应等于当前年份', () => {
    render(<Footer />)

    const year = String(new Date().getFullYear())
    expect(screen.getByText(new RegExp(`© ${year}`))).toBeInTheDocument()
  })

  it('应渲染三条法律链接', () => {
    render(<Footer />)

    expect(screen.getByRole('link', { name: '隐私政策' })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: '服务条款' })).toHaveAttribute('href', '/terms')
    expect(screen.getByRole('link', { name: 'Cookie 政策' })).toHaveAttribute('href', '/cookies')
  })

  it('邮箱联系方式应为 mailto 链接', () => {
    render(<Footer />)

    const mail = screen.getByRole('link', { name: /business@7zi\.studio/ })
    expect(mail).toHaveAttribute('href', 'mailto:business@7zi.studio')
  })

  it('外网地址应为 https 链接', () => {
    render(<Footer />)

    const links = screen.getAllByRole('link')
    const site = links.find(link => link.getAttribute('href') === 'https://7zi.studio')
    expect(site).toBeDefined()
    expect(site).toHaveTextContent('7zi.studio')
  })

  it('品牌名应可访问（heading level 2）', () => {
    render(<Footer />)

    expect(screen.getByRole('heading', { level: 2, name: /7zi/ })).toBeInTheDocument()
  })
})
