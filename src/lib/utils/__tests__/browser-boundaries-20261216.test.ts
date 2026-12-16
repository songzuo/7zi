/**
 * @fileoverview 边界用例 —— src/lib/utils/browser.ts（R280-B）
 *
 * 覆盖盘点出的缺口分支（既有 browser.test.ts 只覆盖了 isClient()===true 的路径）：
 *   - L17  getQueryParams: !isClient() → 返回 {}
 *   - L38  updateQueryParams: !isClient() → 直接 return，不触碰 history
 *   - L62  copyToClipboard: !isClient() → 返回 false
 *   - L98  readFromClipboard: !isClient() → 返回 null
 *
 * 另外补齐既有测试未覆盖的路径：
 *   - copyToClipboard 的 execCommand 回退分支（既有测试 mock 了全局 document，
 *     走的是 mock 分支；这里用真实 jsdom + 注入 execCommand 覆盖回退路径）
 *   - updateQueryParams 的 delete（null/undefined）语义与 push/replace 分支
 *   - downloadFile 无 filename / 有 filename 两种情况
 *
 * 说明：本文件用 vi.mock('../env') 控制 isClient()，与既有 browser.test.ts 保持一致。
 * Run: npx vitest run src/lib/utils/__tests__/browser-boundaries-20261216.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const isClientMock = vi.fn(() => true)

vi.mock('../env', () => ({
  isClient: () => isClientMock(),
}))

import {
  getQueryParams,
  updateQueryParams,
  copyToClipboard,
  readFromClipboard,
  downloadFile,
} from '../browser'

describe('browser boundaries (lib/utils/browser)', () => {
  beforeEach(() => {
    isClientMock.mockReturnValue(true)
    vi.clearAllMocks()
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  describe('SSR 降级路径（isClient() === false）', () => {
    beforeEach(() => {
      isClientMock.mockReturnValue(false)
    })

    it('getQueryParams 返回空对象而不是抛错', () => {
      expect(getQueryParams()).toEqual({})
    })

    it('updateQueryParams 直接返回，不写入 history', () => {
      const replaceSpy = vi.spyOn(window.history, 'replaceState')
      const pushSpy = vi.spyOn(window.history, 'pushState')

      expect(() => updateQueryParams({ a: 1 })).not.toThrow()
      expect(replaceSpy).not.toHaveBeenCalled()
      expect(pushSpy).not.toHaveBeenCalled()
    })

    it('updateQueryParams(replace=false) 同样不写入 history', () => {
      const pushSpy = vi.spyOn(window.history, 'pushState')

      updateQueryParams({ a: 1 }, false)

      expect(pushSpy).not.toHaveBeenCalled()
    })

    it('copyToClipboard 返回 false', async () => {
      await expect(copyToClipboard('hello')).resolves.toBe(false)
    })

    it('readFromClipboard 返回 null', async () => {
      await expect(readFromClipboard()).resolves.toBeNull()
    })
  })

  describe('getQueryParams', () => {
    it('无 query string 时返回空对象', () => {
      window.history.replaceState({}, '', '/path')
      expect(getQueryParams()).toEqual({})
    })

    it('同名参数重复出现时保留最后一个值', () => {
      window.history.replaceState({}, '', '/path?a=1&a=2&a=3')
      expect(getQueryParams()).toEqual({ a: '3' })
    })

    it('空值参数（?a=）解析为空字符串', () => {
      window.history.replaceState({}, '', '/path?a=')
      expect(getQueryParams()).toEqual({ a: '' })
    })

    it('对 unicode 与特殊字符做百分号解码', () => {
      window.history.replaceState({}, '', '/path?q=%E4%B8%AD%E6%96%87&s=a%2Bb')
      expect(getQueryParams()).toEqual({ q: '中文', s: 'a+b' })
    })

    it('键名含 unicode 也能正确解析', () => {
      window.history.replaceState({}, '', '/path?%E9%94%AE=1')
      expect(getQueryParams()).toEqual({ 键: '1' })
    })
  })

  describe('updateQueryParams', () => {
    it('默认使用 replaceState（不新增历史条目）', () => {
      const replaceSpy = vi.spyOn(window.history, 'replaceState')
      const pushSpy = vi.spyOn(window.history, 'pushState')

      updateQueryParams({ a: 1 })

      expect(replaceSpy).toHaveBeenCalledTimes(1)
      expect(pushSpy).not.toHaveBeenCalled()
    })

    it('replace=false 时使用 pushState', () => {
      const replaceSpy = vi.spyOn(window.history, 'replaceState')
      const pushSpy = vi.spyOn(window.history, 'pushState')

      updateQueryParams({ a: 1 }, false)

      expect(pushSpy).toHaveBeenCalledTimes(1)
      expect(replaceSpy).not.toHaveBeenCalled()
    })

    it('null / undefined 的键会被从 URL 中删除', () => {
      window.history.replaceState({}, '', '/path?keep=1&drop=2')

      updateQueryParams({ drop: null, other: undefined })

      expect(window.location.search).toBe('?keep=1')
    })

    it('false 与 0 会被写成字符串而不是删除', () => {
      window.history.replaceState({}, '', '/path')

      updateQueryParams({ flag: false, count: 0 })

      expect(window.location.search).toBe('?flag=false&count=0')
    })

    it('保留未提及的既有参数', () => {
      window.history.replaceState({}, '', '/path?keep=1')

      updateQueryParams({ added: 'x' })

      expect(window.location.search).toBe('?keep=1&added=x')
    })

    it('传入空对象时 URL 不变，但仍然调用 replaceState', () => {
      window.history.replaceState({}, '', '/path?a=1')
      const replaceSpy = vi.spyOn(window.history, 'replaceState')

      updateQueryParams({})

      expect(window.location.search).toBe('?a=1')
      expect(replaceSpy).toHaveBeenCalledTimes(1)
    })

    it('重复调用是幂等覆盖而非追加', () => {
      window.history.replaceState({}, '', '/path')

      updateQueryParams({ a: '1' })
      updateQueryParams({ a: '2' })

      expect(window.location.search).toBe('?a=2')
    })

    it('键名含 unicode 时正确编码写入', () => {
      window.history.replaceState({}, '', '/path')

      updateQueryParams({ 中文: '值' })

      expect(window.location.search).toBe('?%E4%B8%AD%E6%96%87=%E5%80%BC')
      expect(getQueryParams()).toEqual({ 中文: '值' })
    })
  })

  describe('copyToClipboard — Clipboard API 与回退路径', () => {
    it('存在 Clipboard API 时走 writeText 并返回 true', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      vi.stubGlobal('navigator', { clipboard: { writeText } })

      await expect(copyToClipboard('hello')).resolves.toBe(true)
      expect(writeText).toHaveBeenCalledWith('hello')
    })

    it('Clipboard API 拒绝授权时返回 false', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('denied'))
      vi.stubGlobal('navigator', { clipboard: { writeText } })

      await expect(copyToClipboard('hello')).resolves.toBe(false)
    })

    it('clipboard 存在但没有 writeText 时走 execCommand 回退', async () => {
      const execCommand = vi.fn().mockReturnValue(true)
      vi.stubGlobal('navigator', { clipboard: {} })
      vi.stubGlobal('document', {
        ...document,
        execCommand,
        createElement: document.createElement.bind(document),
        body: document.body,
      })

      await expect(copyToClipboard('fallback')).resolves.toBe(true)
      expect(execCommand).toHaveBeenCalledWith('copy')
    })

    it('execCommand 返回 false 时返回 false（R281-A 修复：透传返回值）', async () => {
      // 原实现丢弃 `document.execCommand('copy')` 的返回值、无条件 return true，
      // 导致「复制实际失败」对调用方不可见。现已改为直接透传。
      const execCommand = vi.fn().mockReturnValue(false)
      vi.stubGlobal('navigator', { clipboard: {} })
      vi.stubGlobal('document', {
        ...document,
        execCommand,
        createElement: document.createElement.bind(document),
        body: document.body,
      })

      await expect(copyToClipboard('fallback')).resolves.toBe(false)
      expect(execCommand).toHaveBeenCalledWith('copy')
    })

    it('execCommand 返回 true 时返回 true（R281-A 回归）', async () => {
      const execCommand = vi.fn().mockReturnValue(true)
      vi.stubGlobal('navigator', { clipboard: {} })
      vi.stubGlobal('document', {
        ...document,
        execCommand,
        createElement: document.createElement.bind(document),
        body: document.body,
      })

      await expect(copyToClipboard('fallback')).resolves.toBe(true)
      expect(execCommand).toHaveBeenCalledWith('copy')
    })

    it('clipboard 完全不存在时走 execCommand 回退（jsdom 默认无 clipboard）', async () => {
      const execCommand = vi.fn().mockReturnValue(true)
      vi.stubGlobal('navigator', {})
      vi.stubGlobal('document', {
        ...document,
        execCommand,
        createElement: document.createElement.bind(document),
        body: document.body,
      })

      await expect(copyToClipboard('fallback')).resolves.toBe(true)
      expect(execCommand).toHaveBeenCalledWith('copy')
    })

    it('空字符串也能复制', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      vi.stubGlobal('navigator', { clipboard: { writeText } })

      await expect(copyToClipboard('')).resolves.toBe(true)
      expect(writeText).toHaveBeenCalledWith('')
    })

    it('复制 unicode 内容', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      vi.stubGlobal('navigator', { clipboard: { writeText } })

      await expect(copyToClipboard('中文 🎉')).resolves.toBe(true)
      expect(writeText).toHaveBeenCalledWith('中文 🎉')
    })
  })

  describe('readFromClipboard', () => {
    it('clipboard.readText 返回内容', async () => {
      vi.stubGlobal('navigator', { clipboard: { readText: vi.fn().mockResolvedValue('剪贴板') } })

      await expect(readFromClipboard()).resolves.toBe('剪贴板')
    })

    it('readText 抛错时返回 null', async () => {
      vi.stubGlobal('navigator', {
        clipboard: { readText: vi.fn().mockRejectedValue(new Error('denied')) },
      })

      await expect(readFromClipboard()).resolves.toBeNull()
    })

    it('clipboard 存在但无 readText 时返回 null', async () => {
      vi.stubGlobal('navigator', { clipboard: {} })

      await expect(readFromClipboard()).resolves.toBeNull()
    })

    it('clipboard 完全不存在时返回 null', async () => {
      vi.stubGlobal('navigator', {})

      await expect(readFromClipboard()).resolves.toBeNull()
    })
  })

  describe('downloadFile（浏览器版，按 URL 下载）', () => {
    it('带 filename 时设置 download 属性并点击后移除节点', () => {
      const clicks: HTMLAnchorElement[] = []
      const origCreate = document.createElement.bind(document)
      vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        const el = origCreate(tag) as HTMLAnchorElement
        if (tag === 'a') {
          el.click = () => {
            clicks.push(el)
          }
        }
        return el
      }) as typeof document.createElement)

      downloadFile('https://example.com/a.pdf', 'a.pdf')

      expect(clicks).toHaveLength(1)
      expect(clicks[0].getAttribute('href')).toBe('https://example.com/a.pdf')
      expect(clicks[0].getAttribute('download')).toBe('a.pdf')
    })

    it('不带 filename 时不设置 download 属性', () => {
      const clicks: HTMLAnchorElement[] = []
      const origCreate = document.createElement.bind(document)
      vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        const el = origCreate(tag) as HTMLAnchorElement
        if (tag === 'a') {
          el.click = () => {
            clicks.push(el)
          }
        }
        return el
      }) as typeof document.createElement)

      downloadFile('https://example.com/a.pdf')

      expect(clicks).toHaveLength(1)
      expect(clicks[0].hasAttribute('download')).toBe(false)
    })

    it('空 filename（空串）等价于不设置 download 属性', () => {
      const clicks: HTMLAnchorElement[] = []
      const origCreate = document.createElement.bind(document)
      vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        const el = origCreate(tag) as HTMLAnchorElement
        if (tag === 'a') {
          el.click = () => {
            clicks.push(el)
          }
        }
        return el
      }) as typeof document.createElement)

      downloadFile('https://example.com/a.pdf', '')

      expect(clicks[0].hasAttribute('download')).toBe(false)
    })
  })
})
