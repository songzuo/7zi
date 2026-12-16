/**
 * @fileoverview 边界用例 —— src/lib/utils/env.ts（R280-B）
 *
 * 覆盖盘点出的缺口分支（既有 env.test.ts 只做 typeof 烟测，env-behavior.test.ts
 * 只覆盖 jsdom 客户端路径，SSR 分支完全没走到）：
 *   - L46  checkMediaQuery: typeof window === 'undefined' → false
 *         （经 prefersReducedMotion / prefersDarkMode / prefersLightMode 三个入口）
 *   - L79  isTouchDevice: typeof window === 'undefined' → false
 *   - L93  getDeviceType: typeof window === 'undefined' → 'desktop'
 *   - L113 getViewportSize: typeof window === 'undefined' → { width: 0, height: 0 }
 *   - L112/L117/L118 getViewportSize 的 innerWidth/innerHeight 与 clientWidth 兜底链
 *   - L36  isNode: process.versions 缺失时的分支
 *
 * 实现细节：env.ts 在函数体内直接读取 `typeof window`，
 * 因此这里用 vi.stubGlobal('window', undefined) 制造 SSR 环境。
 *
 * Run: npx vitest run src/lib/utils/__tests__/env-boundaries-20261216.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  isClient,
  isServer,
  isBrowser,
  isNode,
  prefersReducedMotion,
  prefersDarkMode,
  prefersLightMode,
  isTouchDevice,
  getDeviceType,
  getViewportSize,
} from '../env'

/** 切换到「无 window」的 SSR 环境。 */
function enterSSR() {
  vi.stubGlobal('window', undefined)
}

/** 恢复 jsdom 环境。 */
function exitSSR() {
  vi.unstubAllGlobals()
}

describe('env boundaries (lib/utils/env)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    exitSSR()
    vi.restoreAllMocks()
  })

  describe('客户端标志（jsdom）', () => {
    it('isClient 为 true、isServer 为 false、isBrowser 为 true', () => {
      expect(isClient()).toBe(true)
      expect(isServer()).toBe(false)
      expect(isBrowser()).toBe(true)
    })

    it('isNode 在 Node 运行时为 true', () => {
      expect(isNode()).toBe(true)
    })

    it('isNode 在 process.versions 缺失时为 false', () => {
      vi.stubGlobal('process', { versions: {} })
      expect(isNode()).toBe(false)
    })

    it('isNode 在 process 整体缺失时为 false', () => {
      vi.stubGlobal('process', undefined)
      expect(isNode()).toBe(false)
    })
  })

  describe('SSR 环境（无 window）', () => {
    beforeEach(() => {
      enterSSR()
    })

    it('isClient 为 false、isServer 为 true', () => {
      expect(isClient()).toBe(false)
      expect(isServer()).toBe(true)
    })

    it('isBrowser 为 false（window 不存在）', () => {
      expect(isBrowser()).toBe(false)
    })

    it('prefersReducedMotion / prefersDarkMode / prefersLightMode 全部为 false', () => {
      expect(prefersReducedMotion()).toBe(false)
      expect(prefersDarkMode()).toBe(false)
      expect(prefersLightMode()).toBe(false)
    })

    it('isTouchDevice 为 false', () => {
      expect(isTouchDevice()).toBe(false)
    })

    it('getDeviceType 回退为 desktop', () => {
      expect(getDeviceType()).toBe('desktop')
    })

    it('getViewportSize 返回 { width: 0, height: 0 }', () => {
      expect(getViewportSize()).toEqual({ width: 0, height: 0 })
    })
  })

  describe('isBrowser — document 缺失时为 false', () => {
    it('window 存在但 document 不存在时 isBrowser 为 false', () => {
      vi.stubGlobal('document', undefined)
      expect(isBrowser()).toBe(false)
    })

    it('window 存在且 document 存在时 isBrowser 为 true', () => {
      expect(isBrowser()).toBe(true)
    })
  })

  describe('getViewportSize — 尺寸兜底链', () => {
    it('优先使用 window.innerWidth / innerHeight', () => {
      Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true })

      expect(getViewportSize()).toEqual({ width: 1280, height: 720 })
    })

    it('innerWidth 为 0 时回退到 documentElement.clientWidth', () => {
      Object.defineProperty(window, 'innerWidth', { value: 0, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: 0, configurable: true })
      Object.defineProperty(document.documentElement, 'clientWidth', {
        value: 375,
        configurable: true,
      })
      Object.defineProperty(document.documentElement, 'clientHeight', {
        value: 667,
        configurable: true,
      })

      expect(getViewportSize()).toEqual({ width: 375, height: 667 })
    })

    it('innerWidth 与 clientWidth 都为 0 时返回 0', () => {
      Object.defineProperty(window, 'innerWidth', { value: 0, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: 0, configurable: true })
      Object.defineProperty(document.documentElement, 'clientWidth', {
        value: 0,
        configurable: true,
      })
      Object.defineProperty(document.documentElement, 'clientHeight', {
        value: 0,
        configurable: true,
      })

      expect(getViewportSize()).toEqual({ width: 0, height: 0 })
    })

    it('宽高分别独立兜底（宽取 innerWidth，高取 clientHeight）', () => {
      Object.defineProperty(window, 'innerWidth', { value: 100, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: 0, configurable: true })
      Object.defineProperty(document.documentElement, 'clientHeight', {
        value: 50,
        configurable: true,
      })

      expect(getViewportSize()).toEqual({ width: 100, height: 50 })
    })
  })

  describe('getDeviceType — UA 边界', () => {
    function setUA(ua: string) {
      Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
    }

    it('空 UA 回退为 desktop', () => {
      setUA('')
      expect(getDeviceType()).toBe('desktop')
    })

    it('iPad UA 判定为 tablet', () => {
      setUA('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Safari/604.1')
      expect(getDeviceType()).toBe('tablet')
    })

    it('iPhone UA 判定为 mobile', () => {
      setUA('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1')
      expect(getDeviceType()).toBe('mobile')
    })

    it('Android 平板（无 Mobile 标记）判定为 tablet', () => {
      setUA('Mozilla/5.0 (Linux; Android 13; SM-X710) Chrome/120.0 Safari/537.36')
      expect(getDeviceType()).toBe('tablet')
    })

    it('Android 手机（含 Mobile 标记）判定为 mobile', () => {
      setUA('Mozilla/5.0 (Linux; Android 13; SM-G991B) Chrome/120.0 Mobile Safari/537.36')
      expect(getDeviceType()).toBe('mobile')
    })

    it('iPod UA 判定为 mobile', () => {
      setUA('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X) Mobile/15E148')
      expect(getDeviceType()).toBe('mobile')
    })

    it('Windows 桌面 UA 判定为 desktop', () => {
      setUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36')
      expect(getDeviceType()).toBe('desktop')
    })

    it('UA 大小写不敏感（IPAD 小写仍判定为 tablet）', () => {
      setUA('Mozilla/5.0 (ipad; CPU OS 17_0 like Mac OS X) Safari/604.1')
      expect(getDeviceType()).toBe('tablet')
    })

    it('重复调用结果稳定（幂等）', () => {
      setUA('Mozilla/5.0 (Linux; Android 13; SM-G991B) Chrome/120.0 Mobile Safari/537.36')
      const first = getDeviceType()
      const second = getDeviceType()
      const third = getDeviceType()
      expect(first).toBe('mobile')
      expect(second).toBe(first)
      expect(third).toBe(first)
    })
  })

  describe('isTouchDevice — 触摸能力判定', () => {
    function setTouch(maxTouchPoints: number, ontouchstart: boolean) {
      Object.defineProperty(window.navigator, 'maxTouchPoints', {
        value: maxTouchPoints,
        configurable: true,
      })
      if (ontouchstart) {
        Object.defineProperty(window, 'ontouchstart', { value: null, configurable: true })
      } else {
        delete (window as unknown as Record<string, unknown>).ontouchstart
      }
    }

    it('桌面环境（maxTouchPoints=0 且无 ontouchstart）为 false', () => {
      setTouch(0, false)
      expect(isTouchDevice()).toBe(false)
    })

    it('maxTouchPoints > 0 时为 true', () => {
      setTouch(10, false)
      expect(isTouchDevice()).toBe(true)
    })

    it('存在 ontouchstart 时为 true（即使 maxTouchPoints=0）', () => {
      setTouch(0, true)
      expect(isTouchDevice()).toBe(true)
    })

    it('maxTouchPoints 为 undefined 时不抛错（现状锁定）', () => {
      Object.defineProperty(window.navigator, 'maxTouchPoints', {
        value: undefined,
        configurable: true,
      })
      delete (window as unknown as Record<string, unknown>).ontouchstart
      expect(() => isTouchDevice()).not.toThrow()
    })

    it('maxTouchPoints 为 null 时不抛错（现状锁定）', () => {
      Object.defineProperty(window.navigator, 'maxTouchPoints', {
        value: null,
        configurable: true,
      })
      delete (window as unknown as Record<string, unknown>).ontouchstart
      expect(() => isTouchDevice()).not.toThrow()
    })
  })

  describe('prefers* — matchMedia 查询串', () => {
    it('三个 helper 使用各自精确的媒体查询', () => {
      const mm = vi.fn().mockReturnValue({ matches: false })
      Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true })

      prefersReducedMotion()
      prefersDarkMode()
      prefersLightMode()

      expect(mm).toHaveBeenNthCalledWith(1, '(prefers-reduced-motion: reduce)')
      expect(mm).toHaveBeenNthCalledWith(2, '(prefers-color-scheme: dark)')
      expect(mm).toHaveBeenNthCalledWith(3, '(prefers-color-scheme: light)')
    })

    it('matchMedia 缺失时返回 false 而非抛错（R281-A 修复）', () => {
      // 原实现直接调用 window.matchMedia，老旧浏览器 / 某些测试环境缺少该 API 时会抛错。
      // 现已加防御：typeof window.matchMedia !== 'function' 时返回 false。
      Object.defineProperty(window, 'matchMedia', {
        value: undefined,
        configurable: true,
      })

      expect(prefersDarkMode()).toBe(false)
      expect(prefersReducedMotion()).toBe(false)
      expect(prefersLightMode()).toBe(false)
    })

    it('matchMedia 不是函数（如为字符串）时同样返回 false（R281-A）', () => {
      Object.defineProperty(window, 'matchMedia', {
        value: 'not-a-function',
        configurable: true,
      })

      expect(prefersDarkMode()).toBe(false)
    })
  })
})
