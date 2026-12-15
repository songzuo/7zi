/**
 * R280-A — normalizeNumericParam 抽取的行为等价性锁定测试。
 *
 * 背景：src/lib/api/pagination.ts 把四个公开解析器
 * （parseBoundedIntParam / parseBoundedFloatParam /
 *   parseIntParamStrict / parseFloatParamStrict）
 * 各自复制的「raw -> 有限数值」前置逻辑抽成单一 normalizeNumericParam，
 * 并把 missing（null/undefined/空串/纯空白）与 invalid（非数字/非有限值）
 * 区分成两个 kind —— 各解析器据此决定回退值。
 *
 * 风险点：missing 与 invalid 的区分一旦被改动，会让
 *   - strict 系列（parseIntParamStrict / parseFloatParamStrict）
 *     把「非法值应返回 NaN 交由调用方返回 400」变成「回退默认值」，
 *     即静默吞掉非法入参；
 *   - bounded 系列把 NaN（供 400）变成默认页码。
 *
 * 本文件用「拆分前的原始实现」作为参照物（reference implementation，
 * 逐行照抄抽取前的代码），对同一张输入表逐项比对四个解析器的输出，
 * 从而把「语义等价」从注释承诺变成可执行断言。
 */
import { describe, it, expect } from 'vitest'
import {
  parseBoundedIntParam,
  parseBoundedFloatParam,
  parseIntParamStrict,
  parseFloatParamStrict,
} from '../pagination'

const intOpts = { defaultValue: 50, min: 0, max: 1000 }
const intOptsMin1 = { defaultValue: 20, min: 1, max: 100 }
const floatOpts = { defaultValue: 0.3, min: 0, max: 1 }

// ---------------------------------------------------------------------------
// 参照实现：抽取 normalizeNumericParam 之前，每个解析器各抄的那段代码。
// 任何一行改动都会让等价性断言失败 —— 这正是本文件的目的。
// ---------------------------------------------------------------------------

function refBoundedInt(
  raw: string | number | null | undefined,
  opts: typeof intOpts
): number {
  let num: number
  if (raw === null || raw === undefined) {
    return opts.defaultValue
  }
  if (typeof raw === 'string') {
    if (raw.trim() === '') return opts.defaultValue
    num = Number(raw)
  } else {
    num = raw
  }
  if (!Number.isFinite(num)) {
    return opts.defaultValue
  }
  return Math.min(opts.max, Math.max(opts.min, Math.trunc(num)))
}

function refBoundedFloat(
  raw: string | number | null | undefined,
  opts: typeof floatOpts
): number {
  let num: number
  if (raw === null || raw === undefined) {
    return opts.defaultValue
  }
  if (typeof raw === 'string') {
    if (raw.trim() === '') return opts.defaultValue
    num = Number(raw)
  } else {
    num = raw
  }
  if (!Number.isFinite(num)) {
    return opts.defaultValue
  }
  return Math.min(opts.max, Math.max(opts.min, num))
}

function refIntStrict(
  raw: string | number | null | undefined,
  opts: { defaultValue: number }
): number {
  if (raw === null || raw === undefined) {
    return opts.defaultValue
  }
  let num: number
  if (typeof raw === 'string') {
    if (raw.trim() === '') return opts.defaultValue
    num = Number(raw)
  } else {
    num = raw
  }
  if (!Number.isFinite(num)) {
    return Number.NaN
  }
  return Math.trunc(num)
}

function refFloatStrict(
  raw: string | number | null | undefined,
  opts: { defaultValue: number }
): number {
  if (raw === null || raw === undefined) {
    return opts.defaultValue
  }
  let num: number
  if (typeof raw === 'string') {
    if (raw.trim() === '') return opts.defaultValue
    num = Number(raw)
  } else {
    num = raw
  }
  if (!Number.isFinite(num)) {
    return Number.NaN
  }
  return num
}

// ---------------------------------------------------------------------------
// 输入表：覆盖 missing / invalid / 合法 / 边界四类
// ---------------------------------------------------------------------------

type Raw = string | number | null | undefined

const INPUTS: Array<{ name: string; raw: Raw }> = [
  // missing 类
  { name: 'null', raw: null },
  { name: 'undefined', raw: undefined },
  { name: '空串', raw: '' },
  { name: '单空格', raw: ' ' },
  { name: '纯空白', raw: '   ' },
  { name: '制表+换行+空格', raw: '\t\n ' },
  // invalid 类（非数字 / 非有限）
  { name: 'abc', raw: 'abc' },
  { name: '尾随垃圾 10abc', raw: '10abc' },
  { name: '前导垃圾 abc10', raw: 'abc10' },
  { name: '数字 NaN', raw: Number.NaN },
  { name: '字符串 NaN', raw: 'NaN' },
  { name: '数字 Infinity', raw: Number.POSITIVE_INFINITY },
  { name: '数字 -Infinity', raw: Number.NEGATIVE_INFINITY },
  { name: '字符串 Infinity', raw: 'Infinity' },
  { name: '字符串 -Infinity', raw: '-Infinity' },
  { name: '溢出科学计数 1e400', raw: '1e400' },
  { name: '下划线分隔 1_000', raw: '1_000' },
  // 合法类
  { name: '字符串 0', raw: '0' },
  { name: '字符串 -0', raw: '-0' },
  { name: '字符串 10', raw: '10' },
  { name: '字符串 42', raw: '42' },
  { name: '字符串 -5', raw: '-5' },
  { name: '字符串 +5', raw: '+5' },
  { name: '字符串 007', raw: '007' },
  { name: '字符串 0x10', raw: '0x10' },
  { name: '字符串 1e3', raw: '1e3' },
  { name: '两端空白 " 12 "', raw: ' 12 ' },
  { name: '字符串 10.9', raw: '10.9' },
  { name: '字符串 0.5', raw: '0.5' },
  { name: '字符串 -1.9', raw: '-1.9' },
  { name: '字符串 1001', raw: '1001' },
  { name: '字符串 -1001', raw: '-1001' },
  { name: '数字 0', raw: 0 },
  { name: '数字 -0', raw: -0 },
  { name: '数字 42', raw: 42 },
  { name: '数字 42.9', raw: 42.9 },
  { name: '数字 -0', raw: -0 },
  { name: '数字 999999999', raw: 999_999_999 },
  { name: '数字 0.5', raw: 0.5 },
]

describe('pagination: normalizeNumericParam 抽取前后行为等价', () => {
  it.each(INPUTS)('parseBoundedIntParam: $name', ({ raw }) => {
    expect(parseBoundedIntParam(raw, intOpts)).toBe(refBoundedInt(raw, intOpts))
    expect(parseBoundedIntParam(raw, intOptsMin1)).toBe(refBoundedInt(raw, intOptsMin1))
  })

  it.each(INPUTS)('parseBoundedFloatParam: $name', ({ raw }) => {
    expect(parseBoundedFloatParam(raw, floatOpts)).toBe(refBoundedFloat(raw, floatOpts))
  })

  it.each(INPUTS)('parseIntParamStrict: $name', ({ raw }) => {
    const got = parseIntParamStrict(raw, { defaultValue: 20 })
    const want = refIntStrict(raw, { defaultValue: 20 })
    // NaN !== NaN，需特判
    if (Number.isNaN(want)) expect(got).toBeNaN()
    else expect(got).toBe(want)
  })

  it.each(INPUTS)('parseFloatParamStrict: $name', ({ raw }) => {
    const got = parseFloatParamStrict(raw, { defaultValue: 20 })
    const want = refFloatStrict(raw, { defaultValue: 20 })
    if (Number.isNaN(want)) expect(got).toBeNaN()
    else expect(got).toBe(want)
  })
})

describe('pagination: missing 与 invalid 的区分（回退值不得混淆）', () => {
  const MISSING: Raw[] = [null, undefined, '', '   ', '\t\n ']
  const INVALID: Raw[] = [
    'abc',
    '10abc',
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    'NaN',
    'Infinity',
    '-Infinity',
    '1e400',
  ]

  it('bounded 两解析器：missing 与 invalid 均回退 defaultValue', () => {
    for (const raw of [...MISSING, ...INVALID]) {
      expect(parseBoundedIntParam(raw, intOpts)).toBe(50)
      expect(parseBoundedFloatParam(raw, floatOpts)).toBe(0.3)
    }
  })

  it('strict 两解析器：missing -> defaultValue，invalid -> NaN（供调用方返回 400）', () => {
    for (const raw of MISSING) {
      expect(parseIntParamStrict(raw, { defaultValue: 20 })).toBe(20)
      expect(parseFloatParamStrict(raw, { defaultValue: 20 })).toBe(20)
    }
    for (const raw of INVALID) {
      expect(parseIntParamStrict(raw, { defaultValue: 20 })).toBeNaN()
      expect(parseFloatParamStrict(raw, { defaultValue: 20 })).toBeNaN()
    }
  })

  it('strict 解析器永不把非法入参静默回退成默认值（防止 400 退化为 200）', () => {
    for (const raw of INVALID) {
      expect(parseIntParamStrict(raw, { defaultValue: 20 })).not.toBe(20)
      expect(parseFloatParamStrict(raw, { defaultValue: 20 })).not.toBe(20)
    }
  })
})

describe('pagination: 截断与钳制差异（int 截断 / float 不截断 / bounded 钳制）', () => {
  it('int 解析器向零截断（-1.9 -> -1），float 解析器不截断（-1.9 保持）', () => {
    expect(parseIntParamStrict('-1.9', { defaultValue: 0 })).toBe(-1)
    expect(parseFloatParamStrict('-1.9', { defaultValue: 0 })).toBe(-1.9)
    expect(parseBoundedIntParam('-1.9', intOpts)).toBe(0)
    expect(parseBoundedFloatParam('-1.9', floatOpts)).toBe(0)
  })

  it('bounded 解析器钳制到 [min, max]，strict 解析器不钳制', () => {
    expect(parseBoundedIntParam('1001', intOpts)).toBe(1000)
    expect(parseBoundedIntParam('-1001', intOpts)).toBe(0)
    expect(parseBoundedIntParam('1001', intOptsMin1)).toBe(100)
    expect(parseIntParamStrict('1001', { defaultValue: 0 })).toBe(1001)
    expect(parseIntParamStrict('-1001', { defaultValue: 0 })).toBe(-1001)
  })

  it('min=1 的 bounded int：0 被钳到 1（不是回退默认值）', () => {
    expect(parseBoundedIntParam('0', intOptsMin1)).toBe(1)
    expect(parseBoundedIntParam(0, intOptsMin1)).toBe(1)
  })

  it('bounded 系列永不返回 NaN / Infinity；strict 系列仅对非法输入返回 NaN', () => {
    for (const { raw } of INPUTS) {
      const a = parseBoundedIntParam(raw, intOpts)
      const b = parseBoundedFloatParam(raw, floatOpts)
      expect(Number.isFinite(a)).toBe(true)
      expect(Number.isFinite(b)).toBe(true)

      const c = parseIntParamStrict(raw, { defaultValue: 20 })
      const d = parseFloatParamStrict(raw, { defaultValue: 20 })
      if (Number.isNaN(c)) expect(Number.isNaN(d)).toBe(true)
    }
  })
})
