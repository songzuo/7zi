/**
 * R188-A 直测: src/app/manifest.ts 生成的 PWA manifest 图标不得 404。
 *
 * 缺陷背景（修复前）: manifest.ts 指向 `/icons/icon-192x192.png`、
 * `/icons/icon-512x512.png`，但 public/ 下没有 icons/ 目录，真实文件是
 * `/icon-192.png`（192x192）、`/icon-512.png`（512x512）、
 * `/maskable-icon-512.png`。且原 purpose 两项都是 'maskable'，缺 'any'，
 * 部分浏览器会拒装/不显示。
 */
import { describe, it, expect } from 'vitest'
import { existsSync } from 'fs'
import { join } from 'path'
import manifest from '@/app/manifest'

describe('SEO - PWA manifest (src/app/manifest.ts)', () => {
  const m = manifest()

  it('所有 icon src 在 public/ 下真实存在（不 404）', () => {
    expect(m.icons?.length).toBeGreaterThan(0)
    for (const icon of m.icons!) {
      expect(icon.src.startsWith('/'), icon.src).toBe(true)
      expect(existsSync(join(process.cwd(), 'public', icon.src)), icon.src).toBe(true)
    }
  })

  it('192 与 512 尺寸各自有对应图标', () => {
    const sizes = (m.icons ?? []).map(i => i.sizes)
    expect(sizes).toContain('192x192')
    expect(sizes).toContain('512x512')
  })

  it('purpose 覆盖 any 与 maskable（PWA 可安装性）', () => {
    const purposes = (m.icons ?? []).flatMap(i => (i.purpose ?? 'any').split(/\s+/))
    expect(purposes).toContain('any')
    expect(purposes).toContain('maskable')
  })

  it('theme_color 与静态 manifest.json / viewport 口径一致 (#06b6d4)', () => {
    expect(m.theme_color).toBe('#06b6d4')
  })
})
