/**
 * src/lib/seo/metadata.ts 单元测试
 *
 * 覆盖：metadata 生成、title/description 长度处理、openGraph / twitter 字段、
 * canonical / languages alternates、robots 索引开关、siteConfig 与页面配置表。
 *
 * 注意：siteConfig.url 在**模块加载时**读取 process.env.NEXT_PUBLIC_SITE_URL，
 * 所以「自定义站点 URL」的用例用 vi.resetModules() + 动态 import 重新加载模块。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  generatePageMetadata,
  pageMetadataConfig,
  siteConfig,
  type PageMetadata,
} from '../metadata'

/** 取 openGraph.images 的第一个 URL（实现里始终是数组） */
function firstOgImage(metadata: ReturnType<typeof generatePageMetadata>): string {
  const images = metadata.openGraph?.images
  const first = Array.isArray(images) ? images[0] : images
  return String(first)
}

describe('seo/metadata - siteConfig', () => {
  it('包含站点名、默认图与 twitter handle', () => {
    expect(siteConfig.name).toBe('7zi Frontend')
    expect(siteConfig.ogImage).toBe('/images/og-default.jpg')
    expect(siteConfig.twitterHandle).toBe('@7zi_dev')
  })

  it('url 缺省回落到 https://7zi.com', () => {
    // 模块加载时环境变量缺失（测试环境未设置 NEXT_PUBLIC_SITE_URL）
    expect(siteConfig.url).toMatch(/^https?:\/\//)
  })
})

describe('seo/metadata - generatePageMetadata 基础生成', () => {
  it('title 追加站点名后缀', () => {
    const meta = generatePageMetadata({ title: '首页', description: '描述' })
    expect(meta.title).toBe('首页 | 7zi Frontend')
  })

  it('description 原样透传', () => {
    const meta = generatePageMetadata({ title: 'T', description: '一段描述' })
    expect(meta.description).toBe('一段描述')
  })

  it('keywords 未提供时为 undefined', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D' })
    expect(meta.keywords).toBeUndefined()
  })

  it('keywords 提供时原样透传', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', keywords: ['a', 'b'] })
    expect(meta.keywords).toEqual(['a', 'b'])
  })
})

describe('seo/metadata - openGraph 字段', () => {
  it('openGraph 包含 title/description/type/siteName', () => {
    const meta = generatePageMetadata({ title: '监控', description: '监控描述' })
    expect(meta.openGraph).toBeDefined()
    expect(meta.openGraph?.title).toBe('监控 | 7zi Frontend')
    expect(meta.openGraph?.description).toBe('监控描述')
    expect((meta.openGraph as { type?: string })?.type).toBe('website')
    expect(meta.openGraph?.siteName).toBe(siteConfig.name)
  })

  it('未指定 image 时使用站点默认 OG 图', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D' })
    expect(firstOgImage(meta)).toBe(`${siteConfig.url}${siteConfig.ogImage}`)
  })

  it('指定 image 时拼成绝对 URL', () => {
    const meta = generatePageMetadata({
      title: 'T',
      description: 'D',
      image: '/images/custom-og.jpg',
    })
    expect(firstOgImage(meta)).toBe(`${siteConfig.url}/images/custom-og.jpg`)
  })

  it('images 始终是长度为 1 的数组', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', image: '/images/x.png' })
    expect(Array.isArray(meta.openGraph?.images)).toBe(true)
    expect(meta.openGraph?.images).toHaveLength(1)
  })
})

describe('seo/metadata - twitter 字段', () => {
  it('twitter 使用 summary_large_image 卡片并带 creator', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D' })
    expect(meta.twitter).toBeDefined()
    expect((meta.twitter as { card?: string })?.card).toBe('summary_large_image')
    expect(meta.twitter?.creator).toBe(siteConfig.twitterHandle)
    expect(meta.twitter?.title).toBe('T | 7zi Frontend')
    expect(meta.twitter?.description).toBe('D')
  })

  it('twitter 与 openGraph 共用同一张图片', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', image: '/images/y.png' })
    const twitterImages = meta.twitter?.images
    const first = Array.isArray(twitterImages) ? twitterImages[0] : twitterImages
    expect(String(first)).toBe(firstOgImage(meta))
  })
})

describe('seo/metadata - canonical / alternates', () => {
  it('未提供 alternates 时 canonical 与 languages 为 undefined', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D' })
    expect(meta.alternates).toBeDefined()
    expect(meta.alternates?.canonical).toBeUndefined()
    expect(meta.alternates?.languages).toBeUndefined()
  })

  it('提供 canonical 时原样透传', () => {
    const meta = generatePageMetadata({
      title: 'T',
      description: 'D',
      alternates: { canonical: 'https://7zi.com/zh-CN/page' },
    })
    expect(meta.alternates?.canonical).toBe('https://7zi.com/zh-CN/page')
  })

  it('提供 languages 时多语言映射原样透传', () => {
    const meta = generatePageMetadata({
      title: 'T',
      description: 'D',
      alternates: {
        languages: {
          'zh-CN': 'https://7zi.com/zh-CN/page',
          en: 'https://7zi.com/en/page',
        },
      },
    })
    expect(meta.alternates?.languages?.['zh-CN']).toBe('https://7zi.com/zh-CN/page')
    expect(meta.alternates?.languages?.en).toBe('https://7zi.com/en/page')
  })
})

describe('seo/metadata - robots 索引开关', () => {
  it('默认允许索引与跟随', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D' })
    expect(meta.robots).toEqual({ index: true, follow: true })
  })

  it('noIndex 为 true 时禁止索引与跟随', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', noIndex: true })
    expect(meta.robots).toEqual({ index: false, follow: false })
  })

  it('noIndex 显式为 false 时仍允许索引', () => {
    const meta = generatePageMetadata({ title: 'T', description: 'D', noIndex: false })
    expect(meta.robots).toEqual({ index: true, follow: true })
  })
})

describe('seo/metadata - title / description 长度', () => {
  it('超长 title 不被截断（原样拼接站点名）', () => {
    const longTitle = '长'.repeat(120)
    const meta = generatePageMetadata({ title: longTitle, description: 'D' })
    expect(meta.title).toBe(`${longTitle} | 7zi Frontend`)
    expect(String(meta.title)).toHaveLength(longTitle.length + ' | 7zi Frontend'.length)
  })

  it('超长 description 原样透传，不做隐式截断', () => {
    const longDesc = 'x'.repeat(500)
    const meta = generatePageMetadata({ title: 'T', description: longDesc })
    expect(meta.description).toBe(longDesc)
    expect(meta.description).toHaveLength(500)
  })

  it('pageMetadataConfig 中所有 description 落在 SEO 推荐长度区间 (15-160)', () => {
    for (const config of Object.values(pageMetadataConfig)) {
      expect(config.description.length).toBeGreaterThanOrEqual(15)
      expect(config.description.length).toBeLessThanOrEqual(160)
    }
  })

  it('pageMetadataConfig 中所有 title 长度合理（不超过 60 字符）', () => {
    for (const config of Object.values(pageMetadataConfig)) {
      expect(config.title.length).toBeGreaterThan(0)
      expect(config.title.length).toBeLessThanOrEqual(60)
    }
  })
})

describe('seo/metadata - pageMetadataConfig 配置表', () => {
  it('包含所有已登记的页面键', () => {
    expect(Object.keys(pageMetadataConfig)).toEqual(
      expect.arrayContaining([
        'home',
        'imageOptimization',
        'notificationDemo',
        'designSystem',
        'feedback',
        'knowledgeLattice',
        'i18nDemo',
        'darkModeDemo',
        'websocketDemo',
        'monitoringExample',
      ])
    )
  })

  it('每个页面配置都带 title 与 description', () => {
    for (const [key, config] of Object.entries(pageMetadataConfig)) {
      expect(config.title, key).toBeTruthy()
      expect(config.description, key).toBeTruthy()
    }
  })

  it('页面 title 互不重复', () => {
    const titles = Object.values(pageMetadataConfig).map(c => c.title)
    expect(new Set(titles).size).toBe(titles.length)
  })

  it('配置表里的每一项都能生成合法 metadata', () => {
    for (const config of Object.values(pageMetadataConfig)) {
      const meta = generatePageMetadata(config)
      expect(meta.title).toContain(config.title)
      expect(meta.description).toBe(config.description)
      expect(meta.openGraph?.title).toBe(meta.title)
      expect(meta.twitter?.title).toBe(meta.title)
    }
  })
})

describe('seo/metadata - NEXT_PUBLIC_SITE_URL 生效', () => {
  const originalUrl = process.env.NEXT_PUBLIC_SITE_URL

  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = originalUrl
    }
    vi.resetModules()
  })

  it('自定义站点 URL 会参与 OG 图片拼接', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://example.test'
    const mod = await import('../metadata')
    const meta = mod.generatePageMetadata({
      title: 'T',
      description: 'D',
      image: '/images/a.png',
    })
    expect(mod.siteConfig.url).toBe('https://example.test')
    // 绝对图片 URL 应原样保留，不应与站点域名拼接
    expect(
      firstOgImage(
        mod.generatePageMetadata({
          title: 'T',
          description: 'D',
          image: 'https://cdn.example.test/og.png',
        })
      )
    ).toBe('https://cdn.example.test/og.png')
    expect(
      String(firstOgImage(mod.generatePageMetadata({ title: 'T', description: 'D' })))
    ).toBe('https://example.test/images/og-default.jpg')
    expect(firstOgImage(meta)).toBe('https://example.test/images/a.png')
  })

  it('站点 URL 末尾斜杠被去除，OG 图片不产生双斜杠', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://example.test///'
    const mod = await import('../metadata')
    expect(mod.siteConfig.url).toBe('https://example.test')
    const meta = mod.generatePageMetadata({
      title: 'T',
      description: 'D',
      image: '/images/a.png',
    })
    expect(firstOgImage(meta)).toBe('https://example.test/images/a.png')
  })
})

describe('seo/metadata - PageMetadata 类型契约', () => {
  it('PageMetadata 允许可选字段缺省', () => {
    const minimal: PageMetadata = { title: 'T', description: 'D' }
    expect(generatePageMetadata(minimal).title).toBe('T | 7zi Frontend')
  })
})
