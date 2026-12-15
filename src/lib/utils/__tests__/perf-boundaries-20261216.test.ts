/**
 * @fileoverview 边界用例 —— src/lib/utils/perf.ts（R280-B）
 *
 * 覆盖盘点出的缺口分支：
 *   - L33  preloadResources: typeof document === 'undefined' → 直接 return
 *   - L39/L40 preloadResources 的 as / type 可选属性分支
 *   - lazyLoadComponent 完全无直测（本文件补齐）
 *
 * 既有 perf-optimize-image-url.test.ts 只覆盖了 optimizeImageUrl。
 *
 * Run: npx vitest run src/lib/utils/__tests__/perf-boundaries-20261216.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { optimizeImageUrl, preloadResources, lazyLoadComponent } from '../perf'

describe('perf boundaries (lib/utils/perf)', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  describe('preloadResources', () => {
    it('为每个资源创建 rel=preload 的 <link> 并追加到 head', () => {
      preloadResources([
        { href: '/a.css', as: 'style', type: 'text/css' },
        { href: '/b.js', as: 'script' },
      ])

      const links = document.head.querySelectorAll('link')
      expect(links).toHaveLength(2)
      expect(links[0].getAttribute('rel')).toBe('preload')
      expect(links[0].getAttribute('href')).toBe('/a.css')
      expect(links[0].getAttribute('as')).toBe('style')
      expect(links[0].getAttribute('type')).toBe('text/css')
      expect(links[1].getAttribute('href')).toBe('/b.js')
      expect(links[1].getAttribute('as')).toBe('script')
    })

    it('未提供 as / type 时不写入这两个属性', () => {
      preloadResources([{ href: '/c.bin' }])

      const link = document.head.querySelector('link')
      expect(link).not.toBeNull()
      expect(link?.hasAttribute('as')).toBe(false)
      expect(link?.hasAttribute('type')).toBe(false)
    })

    it('只提供 as 时不写 type', () => {
      preloadResources([{ href: '/d.woff2', as: 'font' }])

      const link = document.head.querySelector('link')
      expect(link?.getAttribute('as')).toBe('font')
      expect(link?.hasAttribute('type')).toBe(false)
    })

    it('只提供 type 时不写 as', () => {
      preloadResources([{ href: '/e.wasm', type: 'application/wasm' }])

      const link = document.head.querySelector('link')
      expect(link?.getAttribute('type')).toBe('application/wasm')
      expect(link?.hasAttribute('as')).toBe(false)
    })

    it('空数组不追加任何节点', () => {
      preloadResources([])

      expect(document.head.querySelectorAll('link')).toHaveLength(0)
    })

    it('document 不存在时直接返回，不抛错', () => {
      vi.stubGlobal('document', undefined)

      expect(() => preloadResources([{ href: '/a.css', as: 'style' }])).not.toThrow()
    })

    it('重复调用会追加多个 link（不做去重）', () => {
      preloadResources([{ href: '/same.css', as: 'style' }])
      preloadResources([{ href: '/same.css', as: 'style' }])

      expect(document.head.querySelectorAll('link')).toHaveLength(2)
    })

    it('href 为空串时仍然创建节点', () => {
      preloadResources([{ href: '' }])

      const link = document.head.querySelector('link')
      expect(link).not.toBeNull()
      expect(link?.getAttribute('href')).toBe('')
    })
  })

  describe('lazyLoadComponent', () => {
    it('原样返回传入的动态 import 函数', () => {
      const importer = vi.fn(async () => ({ default: () => null }))
      expect(lazyLoadComponent(importer)).toBe(importer)
    })

    it('返回的函数可被调用并透传结果', async () => {
      const Comp = () => null
      const importer = vi.fn(async () => ({ default: Comp }))
      const lazy = lazyLoadComponent(importer)

      const mod = await lazy()

      expect(importer).toHaveBeenCalledTimes(1)
      expect(mod.default).toBe(Comp)
    })

    it('多次调用会重复触发 import（不做缓存，现状锁定）', async () => {
      const importer = vi.fn(async () => ({ default: () => null }))
      const lazy = lazyLoadComponent(importer)

      await lazy()
      await lazy()

      expect(importer).toHaveBeenCalledTimes(2)
    })

    it('import 失败时错误向上抛出', async () => {
      const importer = vi.fn(async () => {
        throw new Error('chunk load failed')
      })
      const lazy = lazyLoadComponent(importer)

      await expect(lazy()).rejects.toThrow('chunk load failed')
    })
  })

  describe('optimizeImageUrl — 边界补强', () => {
    it('空 url 仍然产出合法路径', () => {
      expect(optimizeImageUrl('')).toBe('/api/image?url=&w=800&q=75')
    })

    it('极小 width / quality 透传不做钳制', () => {
      expect(optimizeImageUrl('/a.jpg', -1, -1)).toBe('/api/image?url=%2Fa.jpg&w=-1&q=-1')
    })

    it('极大 width 不溢出', () => {
      expect(optimizeImageUrl('/a.jpg', Number.MAX_SAFE_INTEGER, 100)).toContain(
        `w=${Number.MAX_SAFE_INTEGER}`
      )
    })

    it('unicode 路径被百分号编码', () => {
      expect(optimizeImageUrl('/图片/测试.jpg')).toBe(
        '/api/image?url=%2F%E5%9B%BE%E7%89%87%2F%E6%B5%8B%E8%AF%95.jpg&w=800&q=75'
      )
    })

    it('重复调用结果一致（幂等）', () => {
      const first = optimizeImageUrl('https://x.com/a.jpg', 640, 80)
      const second = optimizeImageUrl('https://x.com/a.jpg', 640, 80)
      expect(second).toBe(first)
    })
  })
})
