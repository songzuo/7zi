/**
 * T989 — 分页/范围参数统一契约测试（表驱动）。
 *
 * 覆盖 parseBoundedIntParam / parseBoundedFloatParam / parseIntParamStrict
 * 在缺失、空串、纯空白、非数字、尾随垃圾、"0"、负数、小数、科学计数、
 * NaN/Infinity、超界、"007"、"+5"、"-0" 等输入下的精确语义。
 * 语义基准：Number() 解析（非 parseInt 前缀语义）。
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
  API_MAX_TIMESTAMP,
  API_MIN_TIMESTAMP,
  API_MAX_TREND_DAYS,
  API_MIN_TREND_DAYS,
} from '../pagination'

const intOpts = { defaultValue: 50, min: 0, max: 1000 } as const
const intOptsMin1 = { defaultValue: 20, min: 1, max: 100 } as const
const floatOpts = { defaultValue: 0.3, min: 0, max: 1 } as const

type Raw = string | number | null | undefined

interface Row {
  name: string
  raw: Raw
  int: number
  intMin1: number
  float: number
  strict: number // NaN 用 NaN 表示比较
}

const NAN = Number.NaN
const ROWS: Row[] = [
  { name: '缺失 null', raw: null, int: 50, intMin1: 20, float: 0.3, strict: 20 },
  { name: '缺失 undefined', raw: undefined, int: 50, intMin1: 20, float: 0.3, strict: 20 },
  { name: '空串', raw: '', int: 50, intMin1: 20, float: 0.3, strict: 20 },
  { name: '纯空白', raw: '   ', int: 50, intMin1: 20, float: 0.3, strict: 20 },
  { name: '空白制表', raw: '\t\n ', int: 50, intMin1: 20, float: 0.3, strict: 20 },
  { name: '非数字 abc', raw: 'abc', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '尾随垃圾 10abc', raw: '10abc', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '前导垃圾 abc10', raw: 'abc10', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '零 0', raw: '0', int: 0, intMin1: 1, float: 0, strict: 0 },
  { name: '负数 -5', raw: '-5', int: 0, intMin1: 1, float: 0, strict: -5 },
  { name: '-0', raw: '-0', int: 0, intMin1: 1, float: 0, strict: -0 },
  { name: '小数 10.9', raw: '10.9', int: 10, intMin1: 10, float: 1, strict: 10 },
  { name: '小数 0.5', raw: '0.5', int: 0, intMin1: 1, float: 0.5, strict: 0 },
  { name: '科学计数 1e3', raw: '1e3', int: 1000, intMin1: 100, float: 1, strict: 1000 },
  { name: 'NaN 字符串', raw: 'NaN', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: 'Infinity 字符串', raw: 'Infinity', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '-Infinity 字符串', raw: '-Infinity', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '超上界 1001', raw: '1001', int: 1000, intMin1: 100, float: 1, strict: 1001 },
  { name: '超下界 -1001', raw: '-1001', int: 0, intMin1: 1, float: 0, strict: -1001 },
  { name: '前导零 007', raw: '007', int: 7, intMin1: 7, float: 1, strict: 7 },
  { name: '带符号 +5', raw: '+5', int: 5, intMin1: 5, float: 1, strict: 5 },
  { name: '两端空白 " 12 "', raw: ' 12 ', int: 12, intMin1: 12, float: 1, strict: 12 },
  { name: '十六进制 0x10', raw: '0x10', int: 16, intMin1: 16, float: 1, strict: 16 },
  { name: '下划线分隔符 1_000', raw: '1_000', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '溢出科学计数 1e400', raw: '1e400', int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '数字 42', raw: 42, int: 42, intMin1: 42, float: 1, strict: 42 },
  { name: '数字小数 42.9', raw: 42.9, int: 42, intMin1: 42, float: 1, strict: 42 },
  { name: '数字 0', raw: 0, int: 0, intMin1: 1, float: 0, strict: 0 },
  { name: '数字 -0', raw: -0, int: 0, intMin1: 1, float: 0, strict: -0 },
  { name: '数字 NaN', raw: NaN, int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '数字 Infinity', raw: Infinity, int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '数字 -Infinity', raw: -Infinity, int: 50, intMin1: 20, float: 0.3, strict: NAN },
  { name: '数字超大', raw: 999_999_999, int: 1000, intMin1: 100, float: 1, strict: 999_999_999 },
]

describe('分页契约表（T989）', () => {
  it.each(ROWS)('parseBoundedIntParam: $name', ({ raw, int }) => {
    const got = parseBoundedIntParam(raw, intOpts)
    expect(Number.isFinite(got)).toBe(true)
    expect(Number.isInteger(got)).toBe(true)
    // toBe 用 Object.is：用 +0/期望值直接比较；-0 情况期望为 +0
    expect(got).toBe(int)
  })

  it.each(ROWS)('parseBoundedIntParam(min=1,max=100): $name', ({ raw, intMin1 }) => {
    expect(parseBoundedIntParam(raw, intOptsMin1)).toBe(intMin1)
  })

  it.each(ROWS)('parseBoundedFloatParam: $name', ({ raw, float }) => {
    const got = parseBoundedFloatParam(raw, floatOpts)
    expect(Number.isFinite(got)).toBe(true)
    expect(got).toBe(float)
  })

  it.each(ROWS)('parseIntParamStrict(default=20): $name', ({ raw, strict }) => {
    const got = parseIntParamStrict(raw, { defaultValue: 20 })
    if (Number.isNaN(strict)) {
      expect(Number.isNaN(got)).toBe(true)
    } else if (Object.is(strict, -0)) {
      expect(Object.is(got, -0)).toBe(true)
    } else {
      expect(got).toBe(strict)
      expect(Number.isInteger(got)).toBe(true)
    }
  })

  it('不变量：bounded 两函数永不返回 NaN/Infinity/null/undefined', () => {
    for (const r of ROWS) {
      const i = parseBoundedIntParam(r.raw, intOpts)
      const f = parseBoundedFloatParam(r.raw, floatOpts)
      expect(i === null || i === undefined).toBe(false)
      expect(Number.isFinite(i)).toBe(true)
      expect(Number.isFinite(f)).toBe(true)
      expect(i).toBeGreaterThanOrEqual(0)
      expect(i).toBeLessThanOrEqual(1000)
      expect(f).toBeGreaterThanOrEqual(0)
      expect(f).toBeLessThanOrEqual(1)
    }
  })

  it('不变量：strict 仅对非法输入返回 NaN，合法输入永不 NaN', () => {
    for (const r of ROWS) {
      const got = parseIntParamStrict(r.raw, { defaultValue: 20 })
      if (Number.isNaN(r.strict)) expect(Number.isNaN(got)).toBe(true)
      else expect(Number.isNaN(got)).toBe(false)
    }
  })

  it('浮点不截断：0.999 不被 trunc 成整数', () => {
    expect(parseBoundedFloatParam('0.999', floatOpts)).toBe(0.999)
    expect(parseBoundedFloatParam(0.123456, floatOpts)).toBe(0.123456)
  })

  it('整数向零截断：-1.9 -> -1（再钳制）', () => {
    expect(parseBoundedIntParam('-1.9', { defaultValue: 9, min: -10, max: 10 })).toBe(-1)
    expect(parseIntParamStrict('-1.9', { defaultValue: 9 })).toBe(-1)
  })

  it('常量 sanity', () => {
    expect(API_MAX_LIMIT).toBe(1000)
    expect(API_MIN_LIMIT).toBe(0)
    expect(API_MAX_OFFSET).toBe(100_000)
    expect(API_MIN_OFFSET).toBe(0)
    expect(API_MAX_TIMESTAMP).toBe(8_640_000_000_000_000)
    expect(API_MIN_TIMESTAMP).toBe(0)
    expect(API_MAX_TREND_DAYS).toBe(365)
    expect(API_MIN_TREND_DAYS).toBe(1)
  })
})
