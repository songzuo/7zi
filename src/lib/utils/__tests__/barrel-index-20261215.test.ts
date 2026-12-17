/**
 * Barrel (index.ts) re-export contract tests.
 *
 * src/lib/utils/index.ts is the backward-compat central entry point
 * (`@/lib/utils`); it has no dedicated coverage. A dropped/renamed/mis-bound
 * re-export here silently breaks every importer while the origin modules'
 * own tests stay green, so this file locks:
 *  - every documented export actually exists and is callable/usable;
 *  - barrel bindings are identical (===) to the origin module exports
 *    (guards against accidental shadowing, e.g. the two same-named
 *    formatFileSize/formatNumber families in utils/format vs lib/number-i18n);
 *  - smoke behaviour through the barrel for pure functions from each group.
 */
import { describe, it, expect } from 'vitest'
import * as barrel from '../index'
import * as numberI18n from '../../number-i18n'
import * as asyncMod from '../async'
import * as cloneMod from '../clone'
import * as formatMod from '../format'
import * as idMod from '../id'
import * as cacheMod from '../cache'
import * as dateMod from '../../date'
import * as arrayMod from '../array'
import * as mathMod from '../math'
import * as stringMod from '../string'
import * as textMod from '../text'
import * as validationMod from '../validation'
import * as envMod from '../env'
import * as domMod from '../dom'
import * as browserMod from '../browser'
import * as perfMod from '../perf'
import * as uiMod from '../ui'

describe('utils barrel: all documented exports present', () => {
  const expectedFunctions = [
    // async
    'debounce', 'throttle', 'memoize', 'sleep', 'retry',
    // clone
    'deepClone',
    // format (utils/format family — NOT lib/number-i18n)
    'formatFileSize', 'formatNumber',
    // id
    'generateId', 'generateUUID',
    // date
    'formatTimeAgo', 'formatDate', 'formatDateTime', 'isToday', 'isYesterday',
    // array
    'batch', 'shuffle', 'randomItem', 'unique', 'groupBy', 'pick', 'omit',
    // math
    'clamp', 'mapRange', 'lerp',
    // string
    'escapeRegExp', 'truncate', 'slugify', 'capitalize',
    // text
    'normalizeWhitespace', 'toTitleCase', 'stripHtml', 'truncateWords', 'highlight',
    // validation (subset re-exported by the barrel)
    'isEmpty', 'isValidEmail', 'isValidUrl',
    // env
    'isClient', 'isServer', 'isBrowser', 'isNode', 'isTouchDevice',
    'getDeviceType', 'prefersReducedMotion', 'prefersDarkMode', 'prefersLightMode',
    'getViewportSize',
    // dom
    'isInViewport', 'scrollToElement', 'addEventListener', 'getElementById',
    'querySelector', 'querySelectorAll', 'debounceDOM', 'throttleDOM',
    'observeIntersection', 'observeResize', 'addClassWithDelay', 'toggleClass',
    'hasAllClasses', 'hasAnyClass', 'getComputedStyleValue',
    // browser
    'copyToClipboard', 'readFromClipboard', 'downloadFile',
    'getQueryParams', 'updateQueryParams',
    // perf
    'optimizeImageUrl', 'preloadResources', 'lazyLoadComponent',
    // ui
    'cn',
  ] as const

  it('exposes every documented function export', () => {
    for (const name of expectedFunctions) {
      expect(typeof (barrel as Record<string, unknown>)[name], name).toBe('function')
    }
  })

  it('exposes cache constructor/factory', () => {
    expect(typeof barrel.LRUCache).toBe('function')
    expect(typeof barrel.createCache).toBe('function')
  })
})

describe('utils barrel: bindings identical to origin modules', () => {
  it('async / clone / format / id / cache', () => {
    expect(barrel.debounce).toBe(asyncMod.debounce)
    expect(barrel.throttle).toBe(asyncMod.throttle)
    expect(barrel.memoize).toBe(asyncMod.memoize)
    expect(barrel.sleep).toBe(asyncMod.sleep)
    expect(barrel.retry).toBe(asyncMod.retry)
    expect(barrel.deepClone).toBe(cloneMod.deepClone)
    expect(barrel.formatFileSize).toBe(formatMod.formatFileSize)
    expect(barrel.formatNumber).toBe(formatMod.formatNumber)
    expect(barrel.generateId).toBe(idMod.generateId)
    expect(barrel.generateUUID).toBe(idMod.generateUUID)
    expect(barrel.LRUCache).toBe(cacheMod.LRUCache)
    expect(barrel.createCache).toBe(cacheMod.createCache)
  })

  it('date / array / math / string / validation', () => {
    expect(barrel.formatTimeAgo).toBe(dateMod.formatTimeAgo)
    expect(barrel.formatDate).toBe(dateMod.formatDate)
    expect(barrel.formatDateTime).toBe(dateMod.formatDateTime)
    expect(barrel.isToday).toBe(dateMod.isToday)
    expect(barrel.isYesterday).toBe(dateMod.isYesterday)
    expect(barrel.batch).toBe(arrayMod.batch)
    expect(barrel.shuffle).toBe(arrayMod.shuffle)
    expect(barrel.randomItem).toBe(arrayMod.randomItem)
    expect(barrel.unique).toBe(arrayMod.unique)
    expect(barrel.groupBy).toBe(arrayMod.groupBy)
    expect(barrel.pick).toBe(arrayMod.pick)
    expect(barrel.omit).toBe(arrayMod.omit)
    expect(barrel.clamp).toBe(mathMod.clamp)
    expect(barrel.mapRange).toBe(mathMod.mapRange)
    expect(barrel.lerp).toBe(mathMod.lerp)
    expect(barrel.escapeRegExp).toBe(stringMod.escapeRegExp)
    expect(barrel.truncate).toBe(stringMod.truncate)
    expect(barrel.slugify).toBe(stringMod.slugify)
    expect(barrel.capitalize).toBe(stringMod.capitalize)
    expect(barrel.isEmpty).toBe(validationMod.isEmpty)
    expect(barrel.isValidEmail).toBe(validationMod.isValidEmail)
    expect(barrel.isValidUrl).toBe(validationMod.isValidUrl)
  })

  it('env / dom / browser / perf / ui', () => {
    expect(barrel.isClient).toBe(envMod.isClient)
    expect(barrel.isServer).toBe(envMod.isServer)
    expect(barrel.getViewportSize).toBe(envMod.getViewportSize)
    expect(barrel.isInViewport).toBe(domMod.isInViewport)
    expect(barrel.scrollToElement).toBe(domMod.scrollToElement)
    expect(barrel.hasAllClasses).toBe(domMod.hasAllClasses)
    expect(barrel.copyToClipboard).toBe(browserMod.copyToClipboard)
    expect(barrel.getQueryParams).toBe(browserMod.getQueryParams)
    expect(barrel.optimizeImageUrl).toBe(perfMod.optimizeImageUrl)
    expect(barrel.preloadResources).toBe(perfMod.preloadResources)
    expect(barrel.lazyLoadComponent).toBe(perfMod.lazyLoadComponent)
    expect(barrel.cn).toBe(uiMod.cn)
  })

  it('barrel formatNumber is the utils/format variant (separator arg, no locale)', () => {
    // Signature-distinguishing check: utils/format joins with a custom
    // separator; lib/number-i18n.formatNumber(num, locale) would not.
    expect(barrel.formatNumber(1000000, '.')).toBe('1.000.000')
    expect(barrel.formatNumber(1000000)).toBe('1,000,000')
  })
})

// 完整绑定表：barrel 的每一个再导出 -> 源模块。
// 上面的分组用例只逐条断言了其中一部分；本表覆盖 barrel 的**全部** 73 个
// 导出，任何一个被改名/漏掉/错绑源模块都会立刻失败。
const BINDINGS: Array<{ name: string; origin: Record<string, unknown> }> = [
  // async
  { name: 'debounce', origin: asyncMod },
  { name: 'throttle', origin: asyncMod },
  { name: 'memoize', origin: asyncMod },
  { name: 'sleep', origin: asyncMod },
  { name: 'retry', origin: asyncMod },
  // clone
  { name: 'deepClone', origin: cloneMod },
  // format
  { name: 'formatFileSize', origin: formatMod },
  { name: 'formatNumber', origin: formatMod },
  // id
  { name: 'generateId', origin: idMod },
  { name: 'generateUUID', origin: idMod },
  // cache
  { name: 'LRUCache', origin: cacheMod },
  { name: 'createCache', origin: cacheMod },
  // date
  { name: 'formatTimeAgo', origin: dateMod },
  { name: 'formatDate', origin: dateMod },
  { name: 'formatDateTime', origin: dateMod },
  { name: 'isToday', origin: dateMod },
  { name: 'isYesterday', origin: dateMod },
  // array
  { name: 'batch', origin: arrayMod },
  { name: 'shuffle', origin: arrayMod },
  { name: 'randomItem', origin: arrayMod },
  { name: 'unique', origin: arrayMod },
  { name: 'groupBy', origin: arrayMod },
  { name: 'pick', origin: arrayMod },
  { name: 'omit', origin: arrayMod },
  // math
  { name: 'clamp', origin: mathMod },
  { name: 'mapRange', origin: mathMod },
  { name: 'lerp', origin: mathMod },
  // string
  { name: 'escapeRegExp', origin: stringMod },
  { name: 'truncate', origin: stringMod },
  { name: 'slugify', origin: stringMod },
  { name: 'capitalize', origin: stringMod },
  // text
  { name: 'normalizeWhitespace', origin: textMod },
  { name: 'toTitleCase', origin: textMod },
  { name: 'stripHtml', origin: textMod },
  { name: 'truncateWords', origin: textMod },
  { name: 'highlight', origin: textMod },
  // validation
  { name: 'isEmpty', origin: validationMod },
  { name: 'isValidEmail', origin: validationMod },
  { name: 'isValidUrl', origin: validationMod },
  // env
  { name: 'isClient', origin: envMod },
  { name: 'isServer', origin: envMod },
  { name: 'isBrowser', origin: envMod },
  { name: 'isNode', origin: envMod },
  { name: 'isTouchDevice', origin: envMod },
  { name: 'getDeviceType', origin: envMod },
  { name: 'prefersReducedMotion', origin: envMod },
  { name: 'prefersDarkMode', origin: envMod },
  { name: 'prefersLightMode', origin: envMod },
  { name: 'getViewportSize', origin: envMod },
  // dom
  { name: 'isInViewport', origin: domMod },
  { name: 'scrollToElement', origin: domMod },
  { name: 'addEventListener', origin: domMod },
  { name: 'getElementById', origin: domMod },
  { name: 'querySelector', origin: domMod },
  { name: 'querySelectorAll', origin: domMod },
  { name: 'debounceDOM', origin: domMod },
  { name: 'throttleDOM', origin: domMod },
  { name: 'observeIntersection', origin: domMod },
  { name: 'observeResize', origin: domMod },
  { name: 'addClassWithDelay', origin: domMod },
  { name: 'toggleClass', origin: domMod },
  { name: 'hasAllClasses', origin: domMod },
  { name: 'hasAnyClass', origin: domMod },
  { name: 'getComputedStyleValue', origin: domMod },
  // browser
  { name: 'copyToClipboard', origin: browserMod },
  { name: 'readFromClipboard', origin: browserMod },
  { name: 'downloadFile', origin: browserMod },
  { name: 'getQueryParams', origin: browserMod },
  { name: 'updateQueryParams', origin: browserMod },
  // perf
  { name: 'optimizeImageUrl', origin: perfMod },
  { name: 'preloadResources', origin: perfMod },
  { name: 'lazyLoadComponent', origin: perfMod },
  // ui
  { name: 'cn', origin: uiMod },
]

describe('utils barrel: 完整绑定表（每个再导出 === 源模块导出）', () => {
  it.each(BINDINGS)('$name 与源模块是同一引用', ({ name, origin }) => {
    expect(barrel[name as keyof typeof barrel]).toBe(origin[name])
  })

  it('barrel 导出集合与绑定表完全一致（不多不少）', () => {
    const barrelKeys = Object.keys(barrel).sort()
    const tableKeys = BINDINGS.map(b => b.name).sort()
    expect(barrelKeys).toEqual(tableKeys)
  })

  it('绑定表覆盖 barrel 的全部导出，无遗漏', () => {
    // 双重保险：即使上面两条被同时改动，这里也会因数量不符而失败。
    expect(BINDINGS).toHaveLength(Object.keys(barrel).length)
    expect(new Set(BINDINGS.map(b => b.name)).size).toBe(BINDINGS.length)
  })
})

describe('utils barrel: 同名不同义导出不得被误遮蔽', () => {
  it('barrel.formatFileSize 绑定 utils/format 版，而非 lib/number-i18n 版', () => {
    expect(barrel.formatFileSize).not.toBe(numberI18n.formatFileSize)
    expect(barrel.formatFileSize).toBe(formatMod.formatFileSize)
    // 行为差异：utils/format 固定 1 位小数，number-i18n 走 Intl（默认 2 位）
    expect(barrel.formatFileSize(1024)).toBe('1.0 KB')
    expect(numberI18n.formatFileSize(1024)).toBe('1 KB')
    expect(barrel.formatFileSize(0)).toBe('0.0 B')
    expect(numberI18n.formatFileSize(0)).toBe('0 B')
  })

  it('barrel.formatNumber 绑定 utils/format 版（分隔符参数），而非 locale 参数版', () => {
    expect(barrel.formatNumber).not.toBe(numberI18n.formatNumber)
    expect(barrel.formatNumber).toBe(formatMod.formatNumber)
    // 行为差异 1：utils/format 第二参是自定义分隔符；number-i18n 第二参是 locale
    //（'.' 不是合法 locale，会直接抛 RangeError）——这是两者不可能互换的硬证据。
    expect(barrel.formatNumber(1000000, '.')).toBe('1.000.000')
    expect(() => numberI18n.formatNumber(1000000, '.')).toThrow(RangeError)
    // 行为差异 2：小数位处理不同（utils/format 不限位，number-i18n 默认 2 位）
    expect(barrel.formatNumber(1.234)).toBe('1.234')
    expect(numberI18n.formatNumber(1.234)).toBe('1.23')
  })

  it('barrel 未把 number-i18n 的其它导出泄漏进来（保持 utils 家族边界）', () => {
    const leaked = ['formatCurrency', 'formatPercent', 'formatNumberShort'].filter(name =>
      name in (barrel as Record<string, unknown>)
    )
    expect(leaked).toEqual([])
  })
})

describe('utils barrel: smoke behaviour through the barrel', () => {
  it('pure helpers work via barrel bindings', () => {
    expect(barrel.cn('foo', 'foo bar', { baz: true, off: false })).toBe('foo bar baz')
    expect(barrel.clamp(15, 0, 10)).toBe(10)
    expect(barrel.lerp(0, 100, 0.5)).toBe(50)
    expect(barrel.batch([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    expect(barrel.unique([1, 1, 2])).toEqual([1, 2])
    expect(barrel.truncate('hello world', 5)).toBe('hell…')
    expect(barrel.capitalize('abc')).toBe('Abc')
    expect(barrel.isEmpty('')).toBe(true)
    expect(barrel.isValidEmail('a@b.co')).toBe(true)
    expect(barrel.isValidUrl('https://example.com')).toBe(true)
    expect(barrel.formatFileSize(1024)).toBe('1.0 KB')
    expect(barrel.optimizeImageUrl('https://x.test/a.jpg', 100, 80)).toContain('w=100')
  })

  it('createCache via barrel yields a working cache instance', () => {
    const cache = barrel.createCache<number>(60_000)
    cache.set('a', 1)
    expect(cache.get('a')).toBe(1)
  })

  it('env detectors return booleans under jsdom', () => {
    expect(typeof barrel.isClient()).toBe('boolean')
    expect(typeof barrel.isBrowser()).toBe('boolean')
    expect(barrel.isServer()).toBe(!barrel.isClient())
    const vp = barrel.getViewportSize()
    expect(typeof vp.width).toBe('number')
    expect(typeof vp.height).toBe('number')
  })
})
