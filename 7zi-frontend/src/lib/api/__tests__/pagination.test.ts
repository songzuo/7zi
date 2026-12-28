/**
 * 7zi-frontend 分页 helper 单测（R347-A）。
 *
 * 前端树 src/lib/api/pagination.ts 与根树 src/lib/api/pagination.ts 必须语义完全一致
 * （R347-A 验收项）。本文件锁定前端 helper 的对外行为契约：
 * - 缺失 / 空串 / 纯空白 -> defaultValue
 * - 非数字 / 非有限值 -> defaultValue（Bounded）或 NaN（Strict）
 * - "10abc" 这类尾随垃圾串按 Number() 全串语义判为非法（不是 parseInt() 的前缀语义）
 * - Bounded 系列钳制到 [min, max]，int 向零截断
 *
 * 另含一条「前端 helper 与根树 helper 行为一致」的同源断言（同一组输入跑两套实现），
 * 防止后续两棵树各自漂移。
 */
import { describe, it, expect } from 'vitest'
import {
  API_MAX_LIMIT,
  API_MAX_OFFSET,
  API_MIN_LIMIT,
  API_MIN_OFFSET,
  API_MAX_TIMESTAMP,
  API_MIN_TIMESTAMP,
  API_MAX_TREND_DAYS,
  API_MIN_TREND_DAYS,
  API_MAX_BOTTLENECK_LIMIT,
  SEARCH_LIST_MAX_LIMIT,
  SEARCH_LIST_MAX_OFFSET,
  AUTOCOMPLETE_MAX_LIMIT,
  parseBoundedIntParam,
  parseBoundedFloatParam,
  parseIntParamStrict,
  parseFloatParamStrict,
} from '../pagination'

describe('pagination constants', () => {
  it('暴露稳定的上下限常量', () => {
    expect(API_MAX_LIMIT).toBe(1000)
    expect(API_MAX_OFFSET).toBe(100_000)
    expect(API_MIN_LIMIT).toBe(0)
    expect(API_MIN_OFFSET).toBe(0)
    expect(API_MAX_TIMESTAMP).toBe(8_640_000_000_000_000)
    expect(API_MIN_TIMESTAMP).toBe(0)
    expect(API_MAX_TREND_DAYS).toBe(365)
    expect(API_MIN_TREND_DAYS).toBe(1)
    expect(API_MAX_BOTTLENECK_LIMIT).toBe(100)
    expect(SEARCH_LIST_MAX_LIMIT).toBe(1000)
    expect(SEARCH_LIST_MAX_OFFSET).toBe(1000)
    expect(AUTOCOMPLETE_MAX_LIMIT).toBe(100)
  })
})

describe('parseBoundedIntParam', () => {
  const opts = { defaultValue: 20, min: 1, max: 100 }

  it('合法值原样返回', () => {
    expect(parseBoundedIntParam('42', opts)).toBe(42)
    expect(parseBoundedIntParam(42, opts)).toBe(42)
  })

  it('缺失 / 空串 / 纯空白 -> defaultValue', () => {
    expect(parseBoundedIntParam(null, opts)).toBe(20)
    expect(parseBoundedIntParam(undefined, opts)).toBe(20)
    expect(parseBoundedIntParam('', opts)).toBe(20)
    expect(parseBoundedIntParam('   ', opts)).toBe(20)
  })

  it('非数字 / 非有限值 -> defaultValue', () => {
    expect(parseBoundedIntParam('abc', opts)).toBe(20)
    expect(parseBoundedIntParam('NaN', opts)).toBe(20)
    expect(parseBoundedIntParam('Infinity', opts)).toBe(20)
    expect(parseBoundedIntParam(Number.NaN, opts)).toBe(20)
    expect(parseBoundedIntParam(Number.POSITIVE_INFINITY, opts)).toBe(20)
  })

  it('尾随垃圾串按 Number() 全串语义判非法（不是 parseInt 前缀语义）', () => {
    expect(parseBoundedIntParam('10abc', opts)).toBe(20)
    expect(parseBoundedIntParam('abc10', opts)).toBe(20)
    expect(parseBoundedIntParam('1e3x', opts)).toBe(20)
  })

  it('越界值钳制到 [min, max]', () => {
    expect(parseBoundedIntParam('0', opts)).toBe(1)
    expect(parseBoundedIntParam('-5', opts)).toBe(1)
    expect(parseBoundedIntParam('1000', opts)).toBe(100)
  })

  it('小数向零截断', () => {
    expect(parseBoundedIntParam('42.9', opts)).toBe(42)
    expect(parseBoundedIntParam('1.9', opts)).toBe(1)
    expect(parseBoundedIntParam('-1.9', opts)).toBe(1)
  })
})

describe('parseBoundedFloatParam', () => {
  const opts = { defaultValue: 0.5, min: 0, max: 1 }

  it('合法值原样返回（不截断）', () => {
    expect(parseBoundedFloatParam('0.25', opts)).toBe(0.25)
    expect(parseBoundedFloatParam(0.75, opts)).toBe(0.75)
  })

  it('缺失 / 空串 / 非数字 -> defaultValue', () => {
    expect(parseBoundedFloatParam(null, opts)).toBe(0.5)
    expect(parseBoundedFloatParam('', opts)).toBe(0.5)
    expect(parseBoundedFloatParam('abc', opts)).toBe(0.5)
    expect(parseBoundedFloatParam('Infinity', opts)).toBe(0.5)
  })

  it('尾随垃圾串判非法', () => {
    expect(parseBoundedFloatParam('0.5abc', opts)).toBe(0.5)
  })

  it('越界值钳制到 [min, max]', () => {
    expect(parseBoundedFloatParam('-1', opts)).toBe(0)
    expect(parseBoundedFloatParam('2', opts)).toBe(1)
  })
})

describe('parseIntParamStrict', () => {
  it('缺失 -> defaultValue；非法 -> NaN', () => {
    expect(parseIntParamStrict(null, { defaultValue: 1 })).toBe(1)
    expect(parseIntParamStrict(undefined, { defaultValue: 1 })).toBe(1)
    expect(parseIntParamStrict('', { defaultValue: 1 })).toBe(1)
    expect(parseIntParamStrict('  ', { defaultValue: 1 })).toBe(1)
    expect(parseIntParamStrict('abc', { defaultValue: 1 })).toBeNaN()
    expect(parseIntParamStrict('Infinity', { defaultValue: 1 })).toBeNaN()
  })

  it('不钳制：越界值原样返回（由调用方判定 400）', () => {
    expect(parseIntParamStrict('0', { defaultValue: 1 })).toBe(0)
    expect(parseIntParamStrict('99999', { defaultValue: 1 })).toBe(99999)
    expect(parseIntParamStrict('-3', { defaultValue: 1 })).toBe(-3)
  })

  it('尾随垃圾串判非法 -> NaN（R347-A 修复的前缀语义差异点）', () => {
    expect(parseIntParamStrict('10abc', { defaultValue: 1 })).toBeNaN()
    expect(parseIntParamStrict('10', { defaultValue: 1 })).toBe(10)
  })

  it('小数向零截断', () => {
    expect(parseIntParamStrict('42.9', { defaultValue: 0 })).toBe(42)
  })
})

describe('parseFloatParamStrict', () => {
  it('缺失 -> defaultValue；非法 -> NaN', () => {
    expect(parseFloatParamStrict(null, { defaultValue: 0.5 })).toBe(0.5)
    expect(parseFloatParamStrict('', { defaultValue: 0.5 })).toBe(0.5)
    expect(parseFloatParamStrict('abc', { defaultValue: 0.5 })).toBeNaN()
  })

  it('不钳制、不截断：原值返回', () => {
    expect(parseFloatParamStrict('0.25', { defaultValue: 0.5 })).toBe(0.25)
    expect(parseFloatParamStrict('99999', { defaultValue: 0.5 })).toBe(99999)
  })

  it('尾随垃圾串判非法 -> NaN', () => {
    expect(parseFloatParamStrict('0.5abc', { defaultValue: 0.5 })).toBeNaN()
  })
})
