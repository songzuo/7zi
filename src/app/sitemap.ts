/**
 * Sitemap.xml 生成器
 * Next.js 15+ Metadata API
 *
 * R196-B：locale 段对齐 i18n 配置
 * ---------------------------------------------------------------
 * 路由结构是 src/app/[locale]/...，且 src/i18n/config.ts 里
 * localePrefix = 'always'（静态导出必须 always），因此：
 *   - URL 的 locale 段必须取自 src/i18n/config.ts 的 locales
 *     （zh/en/ja/ko/es/fr/de），不能硬编码、也不能用 hreflang 标签名
 *     `zh-CN` —— `zh-CN` 不是有效路由段，指向 404。
 *   - 所有页面（含主要页面）都要带 locale 前缀，
 *     否则会与 localePrefix='always' 冲突（无前缀 URL 不是规范路由）。
 */

import { MetadataRoute } from 'next'
import { defaultLocale, locales } from '@/i18n/config'

/** locale 路由段 → hreflang 标签名（标签名可以是区域码，路由段不行） */
const HREFLANG_BY_LOCALE: Record<string, string> = {
  zh: 'zh-CN',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  es: 'es',
  fr: 'fr',
  de: 'de',
}

/** 主要页面（挂在 [locale] 下，均需带 locale 前缀） */
const mainPages = [
  '',
  '/image-optimization-demo',
  '/notification-demo',
  '/notification-demo/enhanced',
  '/design-system',
  '/feedback',
  '/i18n-demo',
  '/dark-mode-demo',
  '/websocket-status-demo',
  '/monitoring-example',
]

/** 多语言内容页（同样挂在 [locale] 下） */
const localePages = ['/knowledge-lattice']

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://7zi.com').replace(/\/+$/, '')

  /** 生成某个路径的全部语言替代链接 */
  const buildAlternates = (route: string) => {
    const languages: Record<string, string> = {}
    for (const locale of locales) {
      languages[HREFLANG_BY_LOCALE[locale] ?? locale] = `${baseUrl}/${locale}${route}`
    }
    languages['x-default'] = `${baseUrl}/${defaultLocale}${route}`
    return { languages }
  }

  const routes: MetadataRoute.Sitemap = [
    // 根路径：/ 会 302 到 /<defaultLocale>，这里保留一条无前缀入口
    {
      url: baseUrl,
      lastModified: new Date(),
      changeFrequency: 'weekly' as const,
      priority: 1,
    },
    // 主要页面 + 多语言页面：按 i18n config 的 locales 逐语言展开
    ...locales.flatMap(locale =>
      [...mainPages, ...localePages].map(route => {
        const isMain = mainPages.includes(route)
        return {
          url: `${baseUrl}/${locale}${route}`,
          lastModified: new Date(),
          changeFrequency: 'weekly' as const,
          priority: route === '' ? 0.9 : isMain ? 0.8 : 0.7,
          alternates: buildAlternates(route),
        }
      })
    ),
  ]

  return routes
}
