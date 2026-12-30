// 自动生成于 R352（2026-12-29）：seo/metadata.ts 静态函数测试
import { describe, it, expect } from 'vitest'
import { generatePageMetadata, pageMetadataConfig } from '../metadata'

function firstImageUrl(images: unknown): string {
  const arr = Array.isArray(images) ? images : [images]
  return String(arr[0])
}

describe('generatePageMetadata', () => {
  it('title 带站点名后缀，无标题时不报错', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc' })
    expect(meta.title).toBe('首页 | 7zi Frontend')
  })

  it('description 原样透传', () => {
    const desc = '7zi Frontend 描述'
    const meta = generatePageMetadata({ title: '首页', description: desc })
    expect(meta.description).toBe(desc)
  })

  it('keywords 提供时包含在 metadata 中', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc', keywords: ['a', 'b'] })
    expect(meta.keywords).toEqual(['a', 'b'])
  })

  it('keywords 未提供时为 undefined', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc' })
    expect(meta.keywords).toBeUndefined()
  })

  it('自定义 image 拼接完整 ogImage URL', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc', image: '/images/foo.jpg' })
    expect(Array.isArray(meta.openGraph?.images)).toBe(true)
    expect(firstImageUrl(meta.openGraph?.images)).toContain('/images/foo.jpg')
  })

  it('未提供 image 时回退默认 ogImage', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc' })
    expect(firstImageUrl(meta.openGraph?.images)).toContain('/images/og-default.jpg')
  })

  it('noIndex=true 时 robots 禁止索引与跟随', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc', noIndex: true })
    expect(meta.robots).toEqual({ index: false, follow: false })
  })

  it('noIndex=false/未提供时 robots 允许索引与跟随', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc', noIndex: false })
    expect(meta.robots).toEqual({ index: true, follow: true })
  })

  it('alternates canonical 透传', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc', alternates: { canonical: 'https://7zi.com/home' } })
    expect(meta.alternates?.canonical).toBe('https://7zi.com/home')
  })

  it('openGraph 与 Twitter 元数据完整呈现', () => {
    const meta = generatePageMetadata({ title: '首页', description: 'desc' })
    expect(meta.title).toBe('首页 | 7zi Frontend')
    expect(Array.isArray(meta.openGraph?.images)).toBe(true)
    expect(meta.robots).toBeDefined()
    expect(meta.twitter?.creator).toBe('@7zi_dev')
  })

  it('pageMetadataConfig 命名页均能生成合法 metadata', () => {
    for (const [key, page] of Object.entries(pageMetadataConfig)) {
      const meta = generatePageMetadata(page)
      expect(meta.title).toContain(page.title)
      expect(meta.title).toContain('7zi Frontend')
      expect(key).toBeDefined()
    }
  })
})
