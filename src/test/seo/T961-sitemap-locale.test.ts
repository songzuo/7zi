/**
 * R196-B 直测：sitemap locale 前缀 / canonical / baseUrl 去尾斜杠
 *
 * 覆盖三个改动点：
 * 1. src/app/sitemap.ts —— locale 段必须取自 src/i18n/config.ts 的 locales
 *    （7 语种），不能出现 `zh-CN` 这种非路由段；mainPages 必须带 locale 前缀。
 * 2. src/lib/seo/metadata.ts —— 未传 alternates 时用 path 兜底出 canonical，
 *    openGraph 必须带 url。
 * 3. src/lib/seo-metadata.ts / src/lib/seo/metadata.ts 的 baseUrl 去尾斜杠，
 *    拼接结果不得出现 `//path` 双斜杠。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import sitemap from '@/app/sitemap'
import { locales, defaultLocale, localePrefix } from '@/i18n/config'
import { generatePageMetadata, pageMetadataConfig, siteConfig } from '@/lib/seo/metadata'
import { seoConfig } from '@/lib/seo-metadata'

describe('R196-B sitemap locale 前缀', () => {
  let entries: ReturnType<typeof sitemap>

  beforeAll(() => {
    entries = sitemap()
  })

  it('URL 的 locale 段全部来自 i18n config 的 locales（7 语种）', () => {
    expect(locales).toEqual(['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de'])

    const localeSegment = /\/([a-z]{2})(?:\/|$)/
    for (const entry of entries) {
      const path = entry.url.replace(/^https?:\/\/[^/]+/, '')
      const m = path.match(localeSegment)
      if (!m) continue
      expect(locales as readonly string[]).toContain(m[1])
    }
  })

  it('不得出现 zh-CN 这种非路由 locale 段', () => {
    for (const entry of entries) {
      expect(entry.url).not.toContain('/zh-CN/')
    }
  })

  it('7 个语种都在 sitemap 中出现', () => {
    for (const locale of locales) {
      const found = entries.some(e => e.url.includes(`/${locale}/`) || e.url.endsWith(`/${locale}`))
      expect(found, `locale ${locale} 缺失`).toBe(true)
    }
  })

  it('localePrefix=always 时主要页面必须带 locale 前缀', () => {
    expect(localePrefix).toBe('always')

    const mainPaths = [
      '/image-optimization-demo',
      '/notification-demo',
      '/design-system',
      '/feedback',
      '/i18n-demo',
      '/dark-mode-demo',
      '/websocket-status-demo',
      '/monitoring-example',
    ]

    for (const route of mainPaths) {
      for (const locale of locales) {
        const found = entries.some(e => e.url.endsWith(`/${locale}${route}`))
        expect(found, `缺少 ${locale}${route}`).toBe(true)
      }
    }
  })

  it('不存在无 locale 前缀的主要页面（与 localePrefix=always 冲突）', () => {
    for (const entry of entries) {
      const path = entry.url.replace(/^https?:\/\/[^/]+/, '')
      if (path === '' || path === '/') continue
      expect(path.startsWith('/')).toBe(true)
      const firstSegment = path.split('/').filter(Boolean)[0]
      // 第一段要么是合法 locale，要么是被 robots 屏蔽的路径（不存在）
      expect(locales as readonly string[]).toContain(firstSegment)
    }
  })

  it('多语言条目带 alternates.languages，覆盖 7 语种 + x-default', () => {
    const localized = entries.filter(e => e.alternates?.languages)
    expect(localized.length).toBeGreaterThan(0)

    for (const entry of localized) {
      const languages = entry.alternates!.languages!
      for (const locale of locales) {
        const hit = Object.values(languages).some(v => v.includes(`/${locale}`) || v.endsWith(`/${locale}`))
        expect(hit, `alternates 缺少 ${locale}`).toBe(true)
      }
      expect(languages['x-default']).toContain(`/${defaultLocale}`)
    }
  })

  it('URL 不含双斜杠，且不出现 /api/ /admin/', () => {
    for (const entry of entries) {
      expect(entry.url.replace(/^https?:\/\//, '')).not.toContain('//')
      expect(entry.url).not.toContain('/api/')
      expect(entry.url).not.toContain('/admin/')
    }
  })
})

describe('R196-B canonical 与 openGraph.url', () => {
  it('传 path 时生成 canonical', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', path: '/about' })
    expect(meta.alternates?.canonical).toBe(`${siteConfig.url}/about`)
  })

  it('path 缺前导斜杠也会被规范化', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', path: 'about' })
    expect(meta.alternates?.canonical).toBe(`${siteConfig.url}/about`)
  })

  it('根路径 path 生成站点根 canonical（不带多余尾斜杠）', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', path: '/' })
    expect(meta.alternates?.canonical).toBe(siteConfig.url)
  })

  it('显式 alternates.canonical 优先于 path', () => {
    const meta = generatePageMetadata({
      title: 'T',
      description: 'D',
      path: '/about',
      alternates: { canonical: 'https://example.test/custom' },
    })
    expect(meta.alternates?.canonical).toBe('https://example.test/custom')
  })

  it('openGraph 必须带 url 字段', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', path: '/about' })
    expect((meta.openGraph as { url?: string })?.url).toBe(`${siteConfig.url}/about`)
  })

  it('pageMetadataConfig 每一项都有 canonical（配置表已补 path）', () => {
    for (const [key, config] of Object.entries(pageMetadataConfig)) {
      const meta = generatePageMetadata(config)
      expect(meta.alternates?.canonical, key).toBeTruthy()
    }
  })
})

describe('R196-B baseUrl 去尾斜杠', () => {
  const originalUrl = process.env.NEXT_PUBLIC_SITE_URL

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = originalUrl
    }
    vi.resetModules()
  })

  it('NEXT_PUBLIC_SITE_URL 带尾斜杠时，seo-metadata 与 sitemap 均不产生双斜杠', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://example.test///'
    vi.resetModules()

    const seoMeta = await import('@/lib/seo-metadata')
    const sitemapModule = await import('@/app/sitemap')

    expect(seoMeta.seoConfig.zh.ogImage.startsWith('https://example.test/')).toBe(true)
    expect(seoMeta.seoConfig.zh.ogImage).not.toContain('//og-image')

    for (const entry of sitemapModule.default()) {
      expect(entry.url.replace(/^https?:\/\//, '')).not.toContain('//')
    }
  })

  it('NEXT_PUBLIC_SITE_URL 带尾斜杠时，canonical 不产生双斜杠', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://example.test/'
    vi.resetModules()

    const mod = await import('@/lib/seo/metadata')
    expect(mod.siteConfig.url).toBe('https://example.test')

    const meta = mod.generatePageMetadata({ title: 'T', description: 'D', path: '/about' })
    expect(meta.alternates?.canonical).toBe('https://example.test/about')
    expect(String((meta.openGraph as { url?: string })?.url).replace(/^https?:\/\//, '')).not.toContain('//')
  })
})
