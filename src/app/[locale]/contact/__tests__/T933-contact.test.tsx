import { cleanup, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import ContactPage from '../page'

const h = vi.hoisted(() => ({
  currentLocale: 'zh' as 'zh' | 'en',
}))

const translations: Record<'zh' | 'en', Record<string, unknown>> = {
  zh: {
    nav: {
      home: '首页',
      about: '关于我们',
      team: '团队成员',
      blog: '博客',
      portfolio: '作品案例',
      dashboard: '控制台',
      contact: '联系我们',
    },
    contact: {
      title: '联系我们',
      description: '联系 7zi Studio - AI 驱动的创新数字工作室。商务合作、技术支持、项目咨询，我们 24 小时内回复。',
      hero: { title: '联系', description: '有任何问题或合作意向？我们随时准备为您服务' },
      form: { title: '发送消息' },
      info: {
        title: '邮箱联系',
        business: { title: '商务合作', email: 'business@7zi.studio', description: '项目咨询、商务合作' },
        support: { title: '技术支持', email: 'support@7zi.studio', description: '技术问题、售后服务' },
        careers: { title: '加入我们', email: 'careers@7zi.studio', description: 'AI 合作伙伴招募' },
      },
      social: { title: '关注我们' },
      response: { title: '响应时间', description: '我们通常在 24 小时内回复您的消息。工作日期间响应更快！' },
      faq: {
        title: '常见问题',
        items: [{ question: '如何开始合作？', answer: '填写联系表单或发送邮件与我们取得联系。' }],
      },
      cta: { title: '还在犹豫？', description: '立即开始您的数字项目', emailButton: '发送邮件', homeButton: '返回首页' },
    },
    footer: { copyright: '© 2024 7zi Studio. All rights reserved.' },
  },
  en: {
    nav: {
      home: 'Home',
      about: 'About',
      team: 'Team',
      blog: 'Blog',
      portfolio: 'Portfolio',
      dashboard: 'Dashboard',
      contact: 'Contact',
    },
    contact: {
      title: 'Contact Us',
      description: 'Contact 7zi Studio - AI-powered digital innovation studio.',
      hero: { title: 'Contact', description: 'Have questions or partnership ideas?' },
      form: { title: 'Send Message' },
      info: {
        title: 'Email Contact',
        business: { title: 'Business Cooperation', email: 'business@7zi.studio', description: 'Project consultation, business cooperation' },
        support: { title: 'Technical Support', email: 'support@7zi.studio', description: 'Technical issues, after-sales service' },
        careers: { title: 'Join Us', email: 'careers@7zi.studio', description: 'AI partner recruitment' },
      },
      social: { title: 'Follow Us' },
      response: { title: 'Response Time', description: 'We typically respond within 24 hours.' },
      faq: { title: 'FAQ', items: [{ question: 'How to start collaboration?', answer: 'Contact us by email.' }] },
      cta: { title: 'Still Hesitating?', description: 'Start your digital project', emailButton: 'Send Email', homeButton: 'Back to Home' },
    },
    footer: { copyright: '© 2024 7zi Studio. All rights reserved.' },
  },
}

function makeTranslator(namespace: string) {
  const table = translations[h.currentLocale][namespace] as Record<string, unknown> | undefined
  const t = Object.assign(
    (key: string) => {
      const value = key.split('.').reduce<unknown>((acc, part) => {
        if (acc && typeof acc === 'object' && part in (acc as Record<string, unknown>)) {
          return (acc as Record<string, unknown>)[part]
        }
        return undefined
      }, table)
      return typeof value === 'string' ? value : key
    },
    {
      raw: (key: string) => {
        const value = key.split('.').reduce<unknown>((acc, part) => {
          if (acc && typeof acc === 'object' && part in (acc as Record<string, unknown>)) {
            return (acc as Record<string, unknown>)[part]
          }
          return undefined
        }, table)
        return value
      },
    },
  )
  return t
}

vi.mock('next-intl/server', () => ({
  setRequestLocale: vi.fn((locale: 'zh' | 'en') => {
    h.currentLocale = locale
  }),
  getTranslations: vi.fn(async ({ namespace }: { namespace: string }) => makeTranslator(namespace)),
}))

vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

vi.mock('@/components/SEO', () => ({
  StructuredData: () => <div data-testid="structured-data-mock" />,
}))

vi.mock('@/components/ContactForm', () => ({ ContactForm: () => <div data-testid="contact-form-mock" /> }))
vi.mock('@/components/LanguageSwitcher', () => ({ LanguageSwitcher: () => <div data-testid="language-switcher-mock" /> }))
vi.mock('@/components/ThemeToggle', () => ({ ThemeToggle: () => <div data-testid="theme-toggle-mock" /> }))
vi.mock('@/components/MobileMenu', () => ({
  default: () => <div data-testid="mobile-menu-mock" />,
  MobileMenu: () => <div data-testid="mobile-menu-mock" />,
}))
vi.mock('@/components/SocialLinks', () => ({
  default: () => <div data-testid="social-links-mock" />,
  SocialLinks: () => <div data-testid="social-links-mock" />,
}))

async function renderContact(locale: 'zh' | 'en') {
  h.currentLocale = locale
  return render(await ContactPage({ params: Promise.resolve({ locale }) }))
}

describe('T933 Contact Page Tests', () => {
  afterEach(cleanup)

  it('renders successfully for zh locale', async () => {
    await renderContact('zh')
    // hero h1 是「联系 + 7zi Studio」拼接名；用完整名避开 info 区同名 heading。
    expect(screen.getByRole('heading', { name: /联系\s*7zi Studio/ })).toBeInTheDocument()
  })

  it('renders successfully for en locale', async () => {
    await renderContact('en')
    expect(screen.getByRole('heading', { name: /Contact\s*7zi Studio/ })).toBeInTheDocument()
  })

  it('shows correct title in zh locale (hero title)', async () => {
    await renderContact('zh')
    // 页面正文没有完整 metadata 标题；只能断言 hero 标题与描述。
    expect(screen.getByText(/有任何问题或合作意向/)).toBeInTheDocument()
  })

  it('shows contact form section', async () => {
    await renderContact('zh')
    expect(screen.getByTestId('contact-form-mock')).toBeInTheDocument()
  })

  it('renders contact info cards (business, support, careers)', async () => {
    await renderContact('zh')
    expect(screen.getByRole('heading', { name: '商务合作' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '技术支持' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '加入我们' })).toBeInTheDocument()
  })

  it('renders language switcher component', async () => {
    await renderContact('zh')
    expect(screen.getAllByTestId('language-switcher-mock').length).toBeGreaterThanOrEqual(1)
  })

  it('renders theme toggle component', async () => {
    await renderContact('zh')
    expect(screen.getAllByTestId('theme-toggle-mock').length).toBeGreaterThanOrEqual(1)
  })

  it('renders social links component', async () => {
    await renderContact('zh')
    expect(screen.getByTestId('social-links-mock')).toBeInTheDocument()
  })

  it('renders navigation links', async () => {
    await renderContact('zh')
    expect(screen.getAllByRole('link', { name: /关于我们|团队成员|博客|控制台|联系我们/ }).length).toBeGreaterThanOrEqual(5)
  })

  it('footer shows correct copyright text', async () => {
    await renderContact('zh')
    expect(screen.getByText('© 2024 7zi Studio. All rights reserved.')).toBeInTheDocument()
  })

  it('CTA section contains email button', async () => {
    await renderContact('zh')
    const ctaButton = screen.getByRole('link', { name: /发送邮件/ })
    expect(ctaButton).toHaveAttribute('href', 'mailto:business@7zi.studio')
    expect(ctaButton).toHaveTextContent('✉️')
  })

  it('response time section shows relevant text', async () => {
    await renderContact('zh')
    expect(screen.getByText(/响应时间/)).toBeInTheDocument()
  })

  it('renders mobile menu component', async () => {
    await renderContact('zh')
    expect(screen.getByTestId('mobile-menu-mock')).toBeInTheDocument()
  })
})
