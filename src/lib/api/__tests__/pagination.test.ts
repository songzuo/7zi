/**
 * T986 — 统一分页/范围参数解析模块单测。
 *
 * 覆盖 parseBoundedIntParam / parseBoundedFloatParam / parseIntParamStrict：
 * 缺失、空串、空白、非数字、NaN、Infinity、-Infinity、负数、小数、
 * 超上界、超下界、"10abc"。
 */
import { describe, it, expect } from 'vitest'
import {
  parseBoundedIntParam,
  parseBoundedFloatParam,
  parseIntParamStrict,
  API_MAX_LIMIT,
  API_MAX_OFFSET,
  API_MIN_LIMIT,
  API_MIN_OFFSET,
  API_MAX_TREND_DAYS,
  API_MIN_TREND_DAYS,
  API_MAX_TIMESTAMP,
  API_MIN_TIMESTAMP,
  API_MAX_BOTTLENECK_LIMIT,
  SEARCH_LIST_MAX_LIMIT,
  SEARCH_LIST_MAX_OFFSET,
  AUTOCOMPLETE_MAX_LIMIT,
} from '../pagination'

const intOpts = { defaultValue: 50, min: 0, max: 1000 }
const floatOpts = { defaultValue: 0.3, min: 0, max: 1 }

describe('parseBoundedIntParam', () => {
  it('缺失（null / undefined）-> defaultValue', () => {
    expect(parseBoundedIntParam(null, intOpts)).toBe(50)
    expect(parseBoundedIntParam(undefined, intOpts)).toBe(50)
  })

  it('空串 -> defaultValue', () => {
    expect(parseBoundedIntParam('', intOpts)).toBe(50)
  })

  it('纯空白 -> defaultValue', () => {
    expect(parseBoundedIntParam('   ', intOpts)).toBe(50)
    expect(parseBoundedIntParam('\t\n ', intOpts)).toBe(50)
  })

  it('非数字 -> defaultValue', () => {
    expect(parseBoundedIntParam('abc', intOpts)).toBe(50)
    expect(parseBoundedIntParam('xyz', intOpts)).toBe(50)
  })

  it('NaN -> defaultValue', () => {
    expect(parseBoundedIntParam(Number.NaN, intOpts)).toBe(50)
    expect(parseBoundedIntParam('NaN', intOpts)).toBe(50)
  })

  it('±Infinity -> defaultValue', () => {
    expect(parseBoundedIntParam(Number.POSITIVE_INFINITY, intOpts)).toBe(50)
    expect(parseBoundedIntParam(Number.NEGATIVE_INFINITY, intOpts)).toBe(50)
    expect(parseBoundedIntParam('Infinity', intOpts)).toBe(50)
    expect(parseBoundedIntParam('-Infinity', intOpts)).toBe(50)
  })

  it('负数 -> 钳制到 min', () => {
    expect(parseBoundedIntParam('-1', intOpts)).toBe(0)
    expect(parseBoundedIntParam(-999, intOpts)).toBe(0)
  })

  it('小数 -> 向零截断', () => {
    expect(parseBoundedIntParam('10.9', intOpts)).toBe(10)
    expect(parseBoundedIntParam('10.1', intOpts)).toBe(10)
    expect(parseBoundedIntParam(10.99, intOpts)).toBe(10)
  })

  it('超上界 -> 钳制到 max', () => {
    expect(parseBoundedIntParam('1001', intOpts)).toBe(1000)
    expect(parseBoundedIntParam(999999, intOpts)).toBe(1000)
  })

  it('超下界 -> 钳制到 min', () => {
    expect(parseBoundedIntParam('-1001', intOpts)).toBe(0)
  })

  it('尾随垃圾 "10abc" -> defaultValue（Number 语义，非 parseInt 前缀语义）', () => {
    expect(parseBoundedIntParam('10abc', intOpts)).toBe(50)
    expect(parseBoundedIntParam('abc10', intOpts)).toBe(50)
  })

  it('合法数字原样返回', () => {
    expect(parseBoundedIntParam('10', intOpts)).toBe(10)
    expect(parseBoundedIntParam(10, intOpts)).toBe(10)
    expect(parseBoundedIntParam('0', intOpts)).toBe(0)
    expect(parseBoundedIntParam('1000', intOpts)).toBe(1000)
  })

  it('带符号 / 指数写法', () => {
    expect(parseBoundedIntParam('+20', intOpts)).toBe(20)
    expect(parseBoundedIntParam('1e2', intOpts)).toBe(100)
  })
})

describe('parseBoundedFloatParam', () => {
  it('缺失 / 空串 / 空白 -> defaultValue', () => {
    expect(parseBoundedFloatParam(null, floatOpts)).toBe(0.3)
    expect(parseBoundedFloatParam(undefined, floatOpts)).toBe(0.3)
    expect(parseBoundedFloatParam('', floatOpts)).toBe(0.3)
    expect(parseBoundedFloatParam('  ', floatOpts)).toBe(0.3)
  })

  it('非数字 / NaN / ±Infinity -> defaultValue', () => {
    expect(parseBoundedFloatParam('abc', floatOpts)).toBe(0.3)
    expect(parseBoundedFloatParam(Number.NaN, floatOpts)).toBe(0.3)
    expect(parseBoundedFloatParam(Number.POSITIVE_INFINITY, floatOpts)).toBe(0.3)
    expect(parseBoundedFloatParam(Number.NEGATIVE_INFINITY, floatOpts)).toBe(0.3)
  })

  it('"10abc" -> defaultValue', () => {
    expect(parseBoundedFloatParam('10abc', floatOpts)).toBe(0.3)
  })

  it('不截断小数', () => {
    expect(parseBoundedFloatParam('0.55', floatOpts)).toBe(0.55)
    expect(parseBoundedFloatParam(0.123, floatOpts)).toBe(0.123)
  })

  it('超上界 / 超下界 -> 钳制', () => {
    expect(parseBoundedFloatParam('5', floatOpts)).toBe(1)
    expect(parseBoundedFloatParam('-5', floatOpts)).toBe(0)
  })
})

describe('parseIntParamStrict', () => {
  it('缺失 -> defaultValue', () => {
    expect(parseIntParamStrict(null, { defaultValue: 100 })).toBe(100)
    expect(parseIntParamStrict(undefined, { defaultValue: 100 })).toBe(100)
  })

  it('空串 / 空白 -> defaultValue', () => {
    expect(parseIntParamStrict('', { defaultValue: 100 })).toBe(100)
    expect(parseIntParamStrict('  ', { defaultValue: 100 })).toBe(100)
  })

  it('非数字 / NaN / ±Infinity / "10abc" -> NaN（供调用方返回 400）', () => {
    expect(Number.isNaN(parseIntParamStrict('abc', { defaultValue: 100 }))).toBe(true)
    expect(Number.isNaN(parseIntParamStrict(Number.NaN, { defaultValue: 100 }))).toBe(true)
    expect(Number.isNaN(parseIntParamStrict(Number.POSITIVE_INFINITY, { defaultValue: 100 }))).toBe(true)
    expect(Number.isNaN(parseIntParamStrict(Number.NEGATIVE_INFINITY, { defaultValue: 100 }))).toBe(true)
    expect(Number.isNaN(parseIntParamStrict('10abc', { defaultValue: 100 }))).toBe(true)
  })

  it('合法值向零截断且不钳制（越界判断留给调用方）', () => {
    expect(parseIntParamStrict('10', { defaultValue: 0 })).toBe(10)
    expect(parseIntParamStrict('10.9', { defaultValue: 0 })).toBe(10)
    expect(parseIntParamStrict('0', { defaultValue: 50 })).toBe(0)
    expect(parseIntParamStrict('1001', { defaultValue: 0 })).toBe(1001)
    expect(parseIntParamStrict('-1', { defaultValue: 0 })).toBe(-1)
  })
})

describe('常量', () => {
  it('上限常量取值符合约定', () => {
    expect(API_MAX_LIMIT).toBe(1000)
    expect(API_MIN_LIMIT).toBe(0)
    expect(API_MIN_OFFSET).toBe(0)
    expect(API_MAX_OFFSET).toBeGreaterThan(0)
    expect(API_MAX_TREND_DAYS).toBe(365)
    expect(API_MIN_TREND_DAYS).toBe(1)
    expect(API_MAX_BOTTLENECK_LIMIT).toBe(100)
    expect(API_MIN_TIMESTAMP).toBe(0)
    expect(API_MAX_TIMESTAMP).toBe(8_640_000_000_000_000)
  })

  it('search 既有导出常量保持不变', () => {
    expect(SEARCH_LIST_MAX_LIMIT).toBe(1000)
    expect(SEARCH_LIST_MAX_OFFSET).toBe(1000)
    expect(AUTOCOMPLETE_MAX_LIMIT).toBe(100)
  })
})
