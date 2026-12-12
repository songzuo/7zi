import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Footer } from './Footer'

// Mock next/link
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
  }: {
    children: React.ReactNode
    href: string
    className?: string
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}))


// Footer 通过 @/i18n/client 使用 next-intl；根 setup 的全局 mock 对 footer.*
// 按键名回落（footer:quickLinks.home），与本文件按真实中文文案断言不一致。
// 这里只在本文件内补齐 footer 命名空间的真实中文文案，不改全局 mock。
vi.mock('next-intl', () => ({
  useTranslations: (namespace?: string) => (key: string) => {
    const full = namespace ? `${namespace}.${key}` : key
    const strings: Record<string, string> = {
      'footer.brandDescription': '由 11 位专业 AI 代理组成的创新数字工作室，提供网站开发、品牌设计、营销推广等全方位数字化服务。',
      'footer.followUs': '关注我们',
      'footer.quickLinks.title': '快速链接',
      'footer.quickLinks.home': '首页',
      'footer.quickLinks.about': '关于我们',
      'footer.quickLinks.team': '团队成员',
      'footer.quickLinks.blog': '博客',
      'footer.quickLinks.contact': '联系我们',
      'footer.quickLinks.dashboard': 'Dashboard',
      'footer.services.title': '服务项目',
      'footer.services.webDevelopment': '网站开发',
      'footer.services.brandDesign': '品牌设计',
      'footer.services.seoOptimization': 'SEO 优化',
      'footer.services.marketing': '营销推广',
      'footer.services.uiuxDesign': 'UI/UX 设计',
      'footer.services.aiSolutions': 'AI 解决方案',
      'footer.contact.title': '联系方式',
      'footer.contact.email': '邮箱',
      'footer.contact.website': '网站',
      'footer.contact.address': '地址',
      'footer.aiPowered': '由 AI 代理团队驱动 · 创新无限可能',
      'footer.legal.privacyPolicy': '隐私政策',
      'footer.legal.termsOfService': '服务条款',
      'footer.legal.cookiePolicy': 'Cookie 政策',
    }
    return strings[full] ?? (namespace ? `${namespace}:${key}` : key)
  },
  useLocale: () => 'zh',
}))

// Mock SocialLinks
vi.mock('./SocialLinks', () => ({
  SocialLinks: ({ variant, size }: { variant?: string; size?: string }) => (
    <div data-testid="social-links" data-variant={variant} data-size={size}>
      社交链接
    </div>
  ),
}))

describe('Footer', () => {
  describe('渲染测试', () => {
    it('应该渲染品牌名称', () => {
      render(<Footer />)
      // 使用更精确的选择器查找 h2 标题
      const brandTitle = screen.getByRole('heading', { level: 2, name: /7zi/ })
      expect(brandTitle).toBeInTheDocument()
      expect(screen.getByText('Studio')).toBeInTheDocument()
    })

    it('应该渲染品牌描述', () => {
      render(<Footer />)
      expect(screen.getByText(/由 11 位专业 AI 代理组成/)).toBeInTheDocument()
    })

    it('应该渲染社交链接组件', () => {
      render(<Footer />)
      expect(screen.getAllByTestId('social-links')).toHaveLength(2)
    })
  })

  describe('快速链接', () => {
    it('应该渲染快速链接标题', () => {
      render(<Footer />)
      expect(screen.getByText('快速链接')).toBeInTheDocument()
    })

    it('应该渲染所有快速链接', () => {
      render(<Footer />)
      expect(screen.getByRole('link', { name: '首页' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '关于我们' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '团队成员' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '博客' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '联系我们' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
    })

    it('快速链接应该有正确的 href', () => {
      render(<Footer />)
      expect(screen.getByRole('link', { name: '首页' })).toHaveAttribute('href', '/')
      expect(screen.getByRole('link', { name: '关于我们' })).toHaveAttribute('href', '/about')
      expect(screen.getByRole('link', { name: '团队成员' })).toHaveAttribute('href', '/team')
      expect(screen.getByRole('link', { name: '博客' })).toHaveAttribute('href', '/blog')
      expect(screen.getByRole('link', { name: '联系我们' })).toHaveAttribute('href', '/contact')
      expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard')
    })
  })

  describe('服务项目', () => {
    it('应该渲染服务项目标题', () => {
      render(<Footer />)
      expect(screen.getByText('服务项目')).toBeInTheDocument()
    })

    it('应该渲染所有服务项目', () => {
      render(<Footer />)
      expect(screen.getByRole('link', { name: '网站开发' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '品牌设计' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'SEO 优化' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '营销推广' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'UI/UX 设计' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'AI 解决方案' })).toBeInTheDocument()
    })

    it('服务项目链接应该指向 #services', () => {
      render(<Footer />)
      const serviceLinks = [
        '网站开发',
        '品牌设计',
        'SEO 优化',
        '营销推广',
        'UI/UX 设计',
        'AI 解决方案',
      ]

      serviceLinks.forEach(name => {
        expect(screen.getByRole('link', { name })).toHaveAttribute('href', '#services')
      })
    })
  })

  describe('联系方式', () => {
    it('应该渲染联系方式标题', () => {
      render(<Footer />)
      expect(screen.getByText('联系方式')).toBeInTheDocument()
    })

    it('应该渲染邮箱信息', () => {
      render(<Footer />)
      expect(screen.getByText('📧')).toBeInTheDocument()
      expect(screen.getByText('business@7zi.studio')).toBeInTheDocument()
    })

    it('应该渲染网站信息', () => {
      render(<Footer />)
      expect(screen.getByText('🌐')).toBeInTheDocument()
      expect(screen.getByText('7zi.com')).toBeInTheDocument()
    })

    it('应该渲染地址信息', () => {
      render(<Footer />)
      expect(screen.getByText('📍')).toBeInTheDocument()
      expect(screen.getByText('Global')).toBeInTheDocument()
    })

    it('邮箱链接应该是 mailto:', () => {
      render(<Footer />)
      const emailLink = screen.getByRole('link', { name: /business@7zi\.studio/ })
      expect(emailLink).toHaveAttribute('href', 'mailto:business@7zi.studio')
    })

    it('网站链接应该指向正确 URL', () => {
      render(<Footer />)
      // 使用更精确的选择器，排除 mailto 链接
      const websiteLink = screen.getByRole('link', { name: /7zi\.com/ })
      const httpsLink = websiteLink.getAttribute('href') === 'https://7zi.com' ? websiteLink : undefined
      expect(httpsLink).toBeDefined()
      expect(httpsLink).toHaveAttribute('href', 'https://7zi.com')
    })
  })

  describe('版权信息', () => {
    it('应该显示当前年份', () => {
      render(<Footer />)
      const currentYear = new Date().getFullYear()
      expect(screen.getByText(new RegExp(`© ${currentYear}`))).toBeInTheDocument()
    })

    it('应该显示版权声明', () => {
      render(<Footer />)
      expect(screen.getByText(/All rights reserved/)).toBeInTheDocument()
    })

    it('应该显示 AI 驱动声明', () => {
      render(<Footer />)
      expect(screen.getByText(/由 AI 代理团队驱动/)).toBeInTheDocument()
    })
  })

  describe('法律链接', () => {
    it('应该渲染隐私政策链接', () => {
      render(<Footer />)
      expect(screen.getByRole('link', { name: '隐私政策' })).toHaveAttribute('href', '/privacy')
    })

    it('应该渲染服务条款链接', () => {
      render(<Footer />)
      expect(screen.getByRole('link', { name: '服务条款' })).toHaveAttribute('href', '/terms')
    })

    it('应该渲染 Cookie 政策链接', () => {
      render(<Footer />)
      expect(screen.getByRole('link', { name: 'Cookie 政策' })).toHaveAttribute('href', '/cookies')
    })
  })
})
