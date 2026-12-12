/**
 * T943 补充一致性测试（独立文件，不与现有 seo-* / metadata.test 重叠）
 * 聚焦跨文件不一致：域名回退、locale 段、sitemap↔robots、根路径 canonical。
 * 已知冲突用 expect(...) 记录现状（非理想），发现修复后此处需同步更新。
 */
import { describe, it, expect } from 'vitest'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'
import { siteConfig } from '@/lib/seo/metadata'
import { seoConfig } from '@/lib/seo-metadata'
import { locales } from '@/i18n/config'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

describe('T943 SEO 跨文件一致性', () => {
  it('robots.sitemap 与 sitemap 同源（同 baseUrl）', () => {
    const r = robots()
    const sm = sitemap()
    const origin = new URL(sm[0].url).origin
    expect(String(r.sitemap)).toBe(`${origin}/sitemap.xml`)
  })

  it('metadata.siteConfig.url 与 robots/sitemap 同源（回退域名一致）', () => {
    // 已统一：seo/metadata 与 seo-metadata 均回退 7zi.com 且去尾斜杠。
    expect(siteConfig.url).toBe(new URL(sitemap()[0].url).origin)
    expect(seoConfig.zh.ogImage.startsWith(siteConfig.url)).toBe(true)
    expect(seoConfig.zh.ogImage).not.toContain('//og-image.png')
  })

  it('sitemap locale 段应与 i18n locales 一致（zh vs zh-CN）', () => {
    // 路由段使用 i18n locales 的 zh/en；zh-CN 只保留为 hreflang 标签键。
    const hasZhCN = sitemap().some(e => e.url.includes('/zh-CN/'))
    const hasZh = sitemap().some(e => /\/(zh)\//.test(e.url))
    expect(locales).toContain('zh')
    expect(hasZhCN).toBe(false)
    expect(hasZh).toBe(true)
    for (const e of sitemap()) {
      const langUrl = e.alternates?.languages?.['zh-CN']
      if (langUrl) expect(langUrl).not.toContain('/zh-CN/')
    }
  })

  it('robots 屏蔽路径不应出现在 sitemap（/api/ /admin/）', () => {
    for (const e of sitemap()) {
      expect(e.url).not.toContain('/api/')
      expect(e.url).not.toContain('/admin/')
    }
  })

  it('静态 public SEO 文件不应遮蔽动态路由', () => {
    expect(existsSync(join(process.cwd(), 'public/robots.txt'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'public/sitemap.xml'))).toBe(false)
  })

  it('sitemap 无双斜杠、robots 无尾斜杠拼接', () => {
    for (const e of sitemap()) expect(e.url.replace(/^https:\/\//, '')).not.toContain('//')
    expect(String(robots().sitemap)).not.toContain('//sitemap')
  })
})
