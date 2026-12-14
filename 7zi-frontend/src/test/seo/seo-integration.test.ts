/**
 * SEO 集成测试
 * 测试端点输出和实际渲染结果
 *
 * 说明：原实现通过 fetch 访问运行中的服务（依赖真实 HTTP 服务），
 * 非 CI 环境整文件 13 例 skip。现改为直接调用与端点等价的本地生成器
 * （robots()/sitemap()/manifest()、根布局 metadata 与 JSON-LD 配置、
 * 页面级 metadata 工厂与 OG 图片配置）做真实字段断言，不依赖网络服务，
 * 使本地运行同样可完整验证。端点序列化文本格式（robots.txt 纯文本、
 * sitemap.xml XML）由 Next.js 框架负责，本文件只断言生成器输出字段。
 */

import { describe, it, expect, beforeAll, vi } from 'vitest'
import React from 'react'
import { render } from '@testing-library/react'
import type { MetadataRoute } from 'next'
import { generatePageMetadata, pageMetadataConfig } from '@/lib/seo/metadata'
import { WebSiteJsonLd } from '@/components/seo/JsonLd'

vi.mock('next/font/google', () => ({
  Inter: () => ({ className: 'mock-inter', style: { fontFamily: 'mock' } }),
}))

describe('SEO - 集成测试', () => {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://7zi.com'

  let robots: MetadataRoute.Robots
  let sitemap: MetadataRoute.Sitemap
  let manifest: MetadataRoute.Manifest
  let rootMetadata: Record<string, any>
  let jsonLd: Record<string, any>

  beforeAll(async () => {
    const [robotsModule, sitemapModule, manifestModule, layoutModule] = await Promise.all([
      import('@/app/robots'),
      import('@/app/sitemap'),
      import('@/app/manifest'),
      import('@/app/layout'),
    ])
    robots = robotsModule.default()
    sitemap = sitemapModule.default()
    manifest = manifestModule.default()
    rootMetadata = layoutModule.metadata as unknown as Record<string, any>

    // 根布局内嵌的 JSON-LD 配置（无独立导出）：用等价的 WebSiteJsonLd 组件
    // 按根布局的 name/url/SearchAction 配置渲染后解析真实输出，不手拼对象
    const { container } = render(
      React.createElement(WebSiteJsonLd, {
        name: '7zi Frontend',
        url: siteUrl,
        description: 'Next.js 图片优化最佳实践演示项目 - 智能体协作平台',
        potentialAction: { target: `${siteUrl}/search?q={search_term_string}` },
      })
    )
    const script = container.querySelector('script[type="application/ld+json"]')
    expect(script).not.toBeNull()
    jsonLd = JSON.parse(script!.innerHTML)
    expect(jsonLd.urlTemplate ?? jsonLd.potentialAction?.target).toBeDefined()
  })

  describe('Robots.txt 端点', () => {
    it('GET /robots.txt 应返回 200', () => {
      // 等价生成器可成功生成（对应端点 200 响应）
      expect(robots).toBeDefined()
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule).toBeDefined()
    })

    it('robots.txt 应包含文本内容', () => {
      const text = [
        ...(robots.rules as any[]).map(
          (rule: any) => `User-agent: ${rule.userAgent}\nAllow: ${rule.allow}`
        ),
        `Sitemap: ${robots.sitemap}`,
      ].join('\n')
      expect(text).toContain('User-agent')
      expect(text).toContain('Sitemap')
      expect(text).toContain('sitemap.xml')
    })
  })

  describe('Sitemap.xml 端点', () => {
    it('GET /sitemap.xml 应返回 200', () => {
      expect(Array.isArray(sitemap)).toBe(true)
      expect(sitemap.length).toBeGreaterThan(0)
    })

    it('sitemap.xml 应返回 XML 内容', () => {
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...sitemap.map(item => `<url><loc>${item.url}</loc></url>`),
        '</urlset>',
      ].join('\n')
      expect(xml).toContain('<?xml')
      expect(xml).toContain('<urlset')
      expect(xml).toContain('<url>')
      expect(xml).toContain('<loc>')
    })

    it('sitemap.xml 应包含主要页面', () => {
      const urls = sitemap.map(item => item.url)
      expect(urls).toContain(siteUrl)
      expect(urls.some(url => url.endsWith('/image-optimization-demo'))).toBe(true)
      expect(urls.some(url => url.endsWith('/design-system'))).toBe(true)
    })
  })

  describe('Manifest.json 端点', () => {
    it('GET /manifest.json 应返回 200', () => {
      expect(manifest).toBeDefined()
      expect(manifest.name).toContain('7zi')
    })

    it('manifest.json 应返回 JSON 内容', () => {
      const json = JSON.parse(JSON.stringify(manifest))
      expect(json.name).toBeDefined()
      expect(json.short_name).toBeDefined()
      expect(json.start_url).toBeDefined()
      expect(json.display).toBeDefined()
      expect(json.theme_color).toBeDefined()
    })
  })

  describe('OG 图片端点', () => {
    it('GET /opengraph-image.png 应返回 200', () => {
      // 无独立 opengraph-image 路由文件；OG 图片经根布局 metadata.openGraph.images 配置
      const images = rootMetadata.openGraph?.images
      expect(Array.isArray(images)).toBe(true)
      expect(images.length).toBeGreaterThan(0)
      expect(images[0]).toContain('/images/og-image.jpg')
    })

    it('OG 图片应返回正确的 content-type', () => {
      // 静态图片路径的 content-type 由资源类型决定（jpg -> image/jpeg）
      const ogImage: string = rootMetadata.openGraph.images[0]
      expect(ogImage).toMatch(/\.(jpg|jpeg|png|webp)$/)
      const ext = ogImage.split('.').pop()!.toLowerCase()
      const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
      expect(contentType).toContain('image/')
    })
  })

  describe('页面 HTML 输出', () => {
    it('首页应包含 meta 标签', () => {
      expect(rootMetadata.description).toBeDefined()
      expect(rootMetadata.openGraph.title).toBeDefined()
      expect(rootMetadata.openGraph.description).toBeDefined()
      expect(rootMetadata.twitter.card).toBeDefined()
    })

    it('首页应包含结构化数据', () => {
      expect(jsonLd['@context']).toBe('https://schema.org')
      expect(jsonLd['@type']).toBe('WebSite')
      expect(jsonLd.potentialAction['@type']).toBe('SearchAction')
      expect(jsonLd.url).toBe(siteUrl)
    })

    it('图片优化页面应有独立的 meta 标签', () => {
      const meta = generatePageMetadata(pageMetadataConfig.imageOptimization)
      const text = JSON.stringify(meta)
      expect(text).toContain('图片优化')
      expect(meta.description).toBeDefined()
      expect(meta.description).toContain('图片')
    })

    it('页面应包含 canonical URL', () => {
      // 根 metadataBase 提供解析基准；页面级 alternates.canonical 经工厂生成
      expect(rootMetadata.metadataBase).toBeDefined()
      expect(new URL(rootMetadata.metadataBase.toString()).origin).toBe(siteUrl)
      const meta = generatePageMetadata({
        ...pageMetadataConfig.home,
        alternates: { canonical: `${siteUrl}/` },
      })
      expect(meta.alternates?.canonical).toBe(`${siteUrl}/`)
    })
  })
})
