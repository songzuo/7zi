/**
 * T555 新增覆盖：breakpoints / perf / math / ui / clone / format / async 边界
 * 真实引用生产实现；时间相关一律 fake timers。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { BREAKPOINTS, isBelowBreakpoint, isAtLeastBreakpoint, getCurrentBreakpoint } from '../breakpoints'
import { optimizeImageUrl, preloadResources, lazyLoadComponent } from '../perf'
import { clamp, mapRange, lerp } from '../math'
import { cn } from '../ui'
import { deepClone } from '../clone'
import { formatFileSize, formatNumber } from '../format'
import { throttle, debounce } from '../async'

describe('T555 breakpoints', () => {
  it('BREAKPOINTS 与 Tailwind 标准值一致', () => {
    expect(BREAKPOINTS).toEqual({ sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 })
  })

  it('视口恰等于断点时 isAtLeastBreakpoint 为 true、isBelow 为 false', () => {
    Object.defineProperty(window, 'innerWidth', { value: 768, configurable: true })
    expect(isAtLeastBreakpoint('md')).toBe(true)
    expect(isBelowBreakpoint('md')).toBe(false)
  })

  it('视口比断点小 1px 时 isBelow 为 true', () => {
    Object.defineProperty(window, 'innerWidth', { value: 767, configurable: true })
    expect(isBelowBreakpoint('md')).toBe(true)
    expect(isAtLeastBreakpoint('md')).toBe(false)
  })

  it('getCurrentBreakpoint 各档边界', () => {
    const cases: Array<[number, string]> = [
      [500, 'sm'], [639, 'sm'], [640, 'sm'], [767, 'sm'], [768, 'md'],
      [1023, 'md'], [1024, 'lg'], [1279, 'lg'], [1280, 'xl'], [1535, 'xl'], [1536, '2xl'], [4096, '2xl'],
    ]
    for (const [w, bp] of cases) {
      Object.defineProperty(window, 'innerWidth', { value: w, configurable: true })
      expect(getCurrentBreakpoint(), `width=${w}`).toBe(bp)
    }
  })
})

describe('T555 perf.optimizeImageUrl', () => {
  it('默认参数拼出 /api/image?url=..&w=800&q=75', () => {
    expect(optimizeImageUrl('https://x.com/a b.jpg')).toBe(
      `/api/image?url=${encodeURIComponent('https://x.com/a b.jpg')}&w=800&q=75`
    )
  })

  it('URL 特殊字符被 encode', () => {
    const out = optimizeImageUrl('https://x.com/a?x=1&y=2', 400, 60)
    expect(out).toContain('w=400&q=60')
    expect(out).not.toContain('&y=2&')
    expect(out).toContain(encodeURIComponent('https://x.com/a?x=1&y=2'))
  })

  it('空 url 仍输出编码后的空参数', () => {
    expect(optimizeImageUrl('', 100, 50)).toBe('/api/image?url=&w=100&q=50')
  })
})

describe('T555 perf.preloadResources / lazyLoadComponent', () => {
  beforeEach(() => { document.head.innerHTML = '' })

  it('逐条创建 link[rel=preload] 并透传 as/type', () => {
    preloadResources([
      { href: '/app.js', as: 'script' },
      { href: '/style.css', as: 'style', type: 'text/css' },
      { href: '/font.woff2', as: 'font' },
    ])
    const links = document.head.querySelectorAll('link[rel="preload"]')
    expect(links.length).toBe(3)
    expect(links[0].getAttribute('href')).toBe('/app.js')
    expect(links[1].getAttribute('as')).toBe('style')
    expect(links[1].getAttribute('type')).toBe('text/css')
    expect(links[2].getAttribute('href')).toBe('/font.woff2')
  })

  it('空数组是 no-op，不抛错', () => {
    expect(() => preloadResources([])).not.toThrow()
    expect(document.head.querySelectorAll('link').length).toBe(0)
  })

  it('lazyLoadComponent 原样返回 import 函数', async () => {
    const mod = { default: () => null }
    const loader = lazyLoadComponent(async () => mod)
    expect(await loader()).toBe(mod)
  })
})

describe('T555 math', () => {
  it('clamp 在区间内原样返回，越界钳制', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-5, 0, 10)).toBe(0)
    expect(clamp(15, 0, 10)).toBe(10)
  })

  it('clamp 恰在端点上保持端点', () => {
    expect(clamp(0, 0, 10)).toBe(0)
    expect(clamp(10, 0, 10)).toBe(10)
  })

  it('clamp min>max 时以 max 为准（Math.min 外层）', () => {
    // 实现: Math.min(Math.max(v,min),max)。v=5,min=10,max=0 -> Math.min(10,0)=0
    expect(clamp(5, 10, 0)).toBe(0)
  })

  it('clamp 支持负区间与小数', () => {
    expect(clamp(-3.5, -2, 2)).toBe(-2)
    expect(clamp(1.25, 0, 1)).toBe(1)
  })

  it('mapRange 端点与中点', () => {
    expect(mapRange(0, 0, 10, 0, 100)).toBe(0)
    expect(mapRange(10, 0, 10, 0, 100)).toBe(100)
    expect(mapRange(5, 0, 10, 0, 100)).toBe(50)
  })

  it('mapRange 反向区间（outMin>outMax）', () => {
    expect(mapRange(0, 0, 10, 100, 0)).toBe(100)
    expect(mapRange(10, 0, 10, 100, 0)).toBe(0)
    expect(mapRange(5, 0, 10, 100, 0)).toBe(50)
  })

  it('mapRange 输入越界时按比例外推（不钳制）', () => {
    expect(mapRange(20, 0, 10, 0, 100)).toBe(200)
    expect(mapRange(-5, 0, 10, 0, 100)).toBe(-50)
  })

  it('lerp t=0/t=1/中点及越界外推', () => {
    expect(lerp(0, 100, 0)).toBe(0)
    expect(lerp(0, 100, 1)).toBe(100)
    expect(lerp(0, 100, 0.25)).toBe(25)
    expect(lerp(10, 20, 2)).toBe(30)
  })
})

describe('T555 cn', () => {
  it('字符串合并并保持顺序', () => {
    expect(cn('foo', 'bar')).toBe('foo bar')
  })

  it('重复类去重、多次空格被折叠', () => {
    expect(cn('foo  bar', 'foo', 'bar')).toBe('foo bar')
  })

  it('忽略 undefined/null/false/空串', () => {
    expect(cn('a', undefined, null, false, '', 'b')).toBe('a b')
    expect(cn()).toBe('')
  })

  it('对象形式只保留 truthy 的 key', () => {
    expect(cn({ active: true, hidden: false, big: 1 as unknown as boolean })).toBe('active big')
  })

  it('字符串与对象混合去重', () => {
    expect(cn('px-2', { 'px-2': true, 'py-1': true })).toBe('px-2 py-1')
  })
})

describe('T555 deepClone 边界', () => {
  it('循环引用克隆后仍自引用且不与原对象同体', () => {
    const a: Record<string, unknown> = { name: 'a' }
    a.self = a
    const c = deepClone(a)
    expect(c).not.toBe(a)
    expect(c.self).toBe(c)
    expect(c.name).toBe('a')
  })

  it('共享引用在克隆后保持共享（同一克隆体）', () => {
    const shared = { v: 1 }
    const src = { x: shared, y: shared }
    const c = deepClone(src)
    expect(c.x).toBe(c.y)
    expect(c.x).not.toBe(shared)
  })

  it('RegExp 克隆保留 source/flags 且是新实例', () => {
    const re = /ab+c/gi
    const c = deepClone(re)
    expect(c).toBeInstanceOf(RegExp)
    expect(c.source).toBe('ab+c')
    expect(c.flags).toBe('gi')
    expect(c).not.toBe(re)
  })

  it('Map 中对象 key 被深克隆', () => {
    const key = { id: 1 }
    const m = new Map([[key, 'val']])
    const c = deepClone(m)
    const clonedKey = [...c.keys()][0]
    expect(clonedKey).toEqual({ id: 1 })
    expect(clonedKey).not.toBe(key)
    expect(c.get(clonedKey)).toBe('val')
  })

  it('Set 中对象被深克隆', () => {
    const item = { n: 1 }
    const s = new Set([item])
    const c = deepClone(s)
    const clonedItem = [...c][0]
    expect(clonedItem).toEqual({ n: 1 })
    expect(clonedItem).not.toBe(item)
  })

  it('Symbol 键属性被克隆', () => {
    const sym = Symbol('s')
    const src = { [sym]: { deep: 1 }, plain: 2 }
    const c = deepClone(src)
    expect(c[sym]).toEqual({ deep: 1 })
    expect(c[sym]).not.toBe(src[sym])
  })

  it('克隆后修改克隆体不影响原对象', () => {
    const src = { nested: { arr: [1, 2] } }
    const c = deepClone(src)
    c.nested.arr.push(3)
    // 克隆体上新增一个原对象没有的键，验证深拷贝隔离
    Object.assign(c.nested, { extra: 9 })
    expect(src.nested.arr).toEqual([1, 2])
    expect('extra' in src.nested).toBe(false)
  })
})

describe('T555 format 边界', () => {
  it('formatFileSize 各数量级恰在阈值处进位', () => {
    expect(formatFileSize(1023)).toBe('1023.0 B')
    expect(formatFileSize(1024)).toBe('1.0 KB')
    expect(formatFileSize(1048576)).toBe('1.0 MB')
    expect(formatFileSize(1073741824)).toBe('1.0 GB')
  })

  it('formatFileSize(0) 走零分支，NaN/Infinity 有哨兵', () => {
    expect(formatFileSize(0)).toBe('0.0 B')
    expect(formatFileSize(0, 0)).toBe('0 B')
    expect(formatFileSize(NaN)).toBe('NaN B')
    expect(formatFileSize(Infinity)).toBe('Infinity B')
    expect(formatFileSize(-Infinity)).toBe('Infinity B')
  })

  it('formatFileSize 负数：带符号绝对值格式化（实现契约）', () => {
    expect(formatFileSize(-1024)).toBe('-1.0 KB')
    expect(formatFileSize(-512)).toBe('-512.0 B')
  })

  it('formatFileSize decimals 参数', () => {
    expect(formatFileSize(1536, 2)).toBe('1.50 KB')
    expect(formatFileSize(1536, 0)).toBe('2 KB')
  })

  it('formatNumber 负数、小数、自定义分隔符', () => {
    expect(formatNumber(-1234567)).toBe('-1,234,567')
    expect(formatNumber(1234567.89)).toBe('1,234,567.89')
    expect(formatNumber(1000000, '.')).toBe('1.000.000')
    expect(formatNumber(-9876.5, ' ')).toBe('-9 876.5')
  })

  it('formatNumber 0 与不足三位无分隔符', () => {
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(999)).toBe('999')
    expect(formatNumber(1000)).toBe('1,000')
  })
})

describe('T555 async throttle/debounce 边界（fake timers）', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('throttle 窗口内调用在窗末以最新参数执行 trailing', () => {
    const fn = vi.fn()
    const th = throttle(fn, 100)
    th('a')
    th('b')
    th('c')
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(100)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn).toHaveBeenNthCalledWith(2, 'c')
  })

  it('throttle 窗口空白后下一次调用立即执行', () => {
    const fn = vi.fn()
    const th = throttle(fn, 100)
    th('a')
    vi.advanceTimersByTime(150)
    th('b')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn).toHaveBeenNthCalledWith(2, 'b')
  })

  it('throttle limit<=0 每次直通', () => {
    const fn = vi.fn()
    const th = throttle(fn, 0)
    th(1); th(2); th(3)
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('throttle cancel 后窗口重置且 trailing 丢弃', () => {
    const fn = vi.fn()
    const th = throttle(fn, 100)
    th('a'); th('b')
    th.cancel()
    vi.advanceTimersByTime(200)
    expect(fn).toHaveBeenCalledTimes(1)
    th('c')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn).toHaveBeenNthCalledWith(2, 'c')
  })

  it('debounce 连发只在静默 wait 后以最后参数执行一次', () => {
    const fn = vi.fn()
    const d = debounce(fn, 200)
    d('a')
    vi.advanceTimersByTime(100)
    d('b')
    vi.advanceTimersByTime(100)
    d('c')
    vi.advanceTimersByTime(199)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('c')
  })

  it('debounce flush 立即执行且不重复', () => {
    const fn = vi.fn()
    const d = debounce(fn, 200)
    d('x')
    expect(d.pending()).toBe(true)
    d.flush()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(d.pending()).toBe(false)
    vi.advanceTimersByTime(500)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('debounce cancel 后永不执行', () => {
    const fn = vi.fn()
    const d = debounce(fn, 100)
    d('x')
    d.cancel()
    vi.advanceTimersByTime(500)
    expect(fn).not.toHaveBeenCalled()
  })
})
