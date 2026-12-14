/**
 * prototype-pollution-guard.ts 单元测试（R252 测试补强）
 *
 * 被测模块：src/lib/security/prototype-pollution-guard.ts
 *   sanitizeObjectFromPrototypePollution / safeAssign / safeParseJSON / isPolluted / safeMerge / protectPrototype
 * 说明：原先该目录仅有 headers.test.ts，本模块无任何测试覆盖。
 * 注意：
 *  - logger 被 mock，避免真实控制台噪音。
 *  - 故意不调用 protectPrototype() 做真实冻结断言之外的副作用验证之外的真实污染：
 *    Object.prototype 在 jsdom/vm 中为每 fork 独立，冻结后无法恢复，故仅做「不抛错」冒烟，
 *    且该用例放在文件末尾，避免影响同文件其它用例对 Object.prototype 写入/mutation 的预期。
 *  - 涉及 constructor/prototype 的用例均以 JSON.parse 或显式赋值构造普通对象。
 *  - R253-T1 已修复两个既有缺陷（R252 报告 §6）：① sanitize 对数组逐元素清理并保留数组语义
 *    （此前 {...arr} 展开把顶层数组「对象化」）；② isPolluted 改用自有属性检查
 *    （此前 `in` 命中继承的 Object.prototype.constructor，使 isPolluted({}) 误报 true）。
 *    相关「如实记录现状」用例已更新为正确期望，并补数组/空对象边界用例。
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'

// 被测模块在 import 时（typeof window !== 'undefined'）会自动调用 protectPrototype() -> logger.debug，
// 故 mock 函数必须用 vi.hoisted 提升到 vi.mock 工厂之前初始化，否则 TDZ ReferenceError。
const { mockWarn, mockError, mockDebug } = vi.hoisted(() => ({
  mockWarn: vi.fn(),
  mockError: vi.fn(),
  mockDebug: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (...args: unknown[]) => mockWarn(...args),
    error: (...args: unknown[]) => mockError(...args),
    debug: (...args: unknown[]) => mockDebug(...args),
    info: vi.fn(),
  },
}))

import {
  sanitizeObjectFromPrototypePollution,
  safeAssign,
  safeParseJSON,
  isPolluted,
  safeMerge,
  protectPrototype,
} from '../prototype-pollution-guard'

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  // 防御：若某用例意外污染（不应发生），清理测试对象自身添加的键
  delete (Object.prototype as Record<string, unknown>).polluted
  delete (Object.prototype as Record<string, unknown>).pwned
})

describe('sanitizeObjectFromPrototypePollution', () => {
  it('正常对象：返回等值浅拷贝，且不修改原对象', () => {
    const input = { a: 1, b: 'x', nested: { c: 2 } }
    const out = sanitizeObjectFromPrototypePollution(input)
    expect(out).toEqual(input)
    expect(out).not.toBe(input)
    expect(out.nested).not.toBe(input.nested) // 嵌套对象被递归重建
  })

  it('顶层 __proto__ 键（JSON.parse 构造）被移除并告警，原对象不被改动', () => {
    const input = JSON.parse('{"__proto__":{"polluted":true},"safe":1}') as Record<string, unknown>
    const out = sanitizeObjectFromPrototypePollution(input)
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(false)
    expect(out.safe).toBe(1)
    expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('__proto__'))
    // 原对象仍持有该键（纯函数：只删拷贝）
    expect(Object.prototype.hasOwnProperty.call(input, '__proto__')).toBe(true)
  })

  it('constructor / prototype 自有键被移除（`in` 仍命中原型链，须查自有属性）', () => {
    const input = { constructor: 'evil', prototype: 1, ok: 2 } as unknown as Record<string, unknown>
    const out = sanitizeObjectFromPrototypePollution(input)
    // 注意：普通对象上 'constructor' in out 恒为 true（继承自 Object.prototype），
    // 故必须用 hasOwnProperty 断言「自有键已被删除」
    expect(Object.prototype.hasOwnProperty.call(out, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(out, 'prototype')).toBe(false)
    expect(out.ok).toBe(2)
  })

  it('__defineGetter__ 等危险键被移除', () => {
    const input = JSON.parse(
      '{"__defineGetter__":1,"__defineSetter__":2,"__lookupGetter__":3,"__lookupSetter__":4,"keep":5}'
    ) as Record<string, unknown>
    const out = sanitizeObjectFromPrototypePollution(input)
    for (const k of ['__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']) {
      expect(Object.prototype.hasOwnProperty.call(out, k)).toBe(false)
    }
    expect(out.keep).toBe(5)
  })

  it('嵌套对象中的污染键被递归清理', () => {
    const input = JSON.parse('{"a":{"__proto__":{"x":1},"b":2},"c":3}') as Record<string, unknown>
    const out = sanitizeObjectFromPrototypePollution(input) as { a: Record<string, unknown>; c: number }
    expect(out.c).toBe(3)
    expect(out.a.b).toBe(2)
    expect(Object.prototype.hasOwnProperty.call(out.a, '__proto__')).toBe(false)
  })

  it('数组值逐元素清理：保留数组语义，元素污染键被清除', () => {
    const input = JSON.parse('{"list":[{"__proto__":{"x":1},"v":1},2],"n":1}') as Record<string, unknown>
    const out = sanitizeObjectFromPrototypePollution(input)
    expect(out.n).toBe(1)
    expect(Array.isArray(out.list)).toBe(true)
    const list = out.list as unknown[]
    expect(list).toHaveLength(2)
    expect((list[0] as Record<string, unknown>).v).toBe(1)
    expect(Object.prototype.hasOwnProperty.call(list[0], '__proto__')).toBe(false)
    expect(list[1]).toBe(2)
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })

  it('顶层数组入参：Array.isArray 保留，元素污染键被清除', () => {
    const arr = JSON.parse('[{"__proto__":1},2,{"constructor":"evil","ok":3}]') as unknown[]
    const out = sanitizeObjectFromPrototypePollution(arr as never) as unknown[]
    expect(Array.isArray(out)).toBe(true)
    expect(out).toHaveLength(3)
    expect(Object.prototype.hasOwnProperty.call(out[0], '__proto__')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(out[2], 'constructor')).toBe(false)
    expect((out[2] as Record<string, unknown>).ok).toBe(3)
    expect(out[1]).toBe(2)
  })

  it('异常输入：null / undefined / 非对象原样返回', () => {
    expect(sanitizeObjectFromPrototypePollution(null as never)).toBeNull()
    expect(sanitizeObjectFromPrototypePollution(undefined as never)).toBeUndefined()
    expect(sanitizeObjectFromPrototypePollution(42 as never)).toBe(42)
    expect(sanitizeObjectFromPrototypePollution('str' as never)).toBe('str')
  })

  it('空对象返回空对象', () => {
    expect(sanitizeObjectFromPrototypePollution({})).toEqual({})
  })
})

describe('safeAssign', () => {
  it('正常合并：后者覆盖同名键，不改动 target 原对象', () => {
    const target = { a: 1, b: 2 }
    const out = safeAssign(target, { b: 20, c: 3 } as Partial<typeof target>)
    expect(out).toEqual({ a: 1, b: 20, c: 3 })
    expect(target).toEqual({ a: 1, b: 2 })
    expect(out).not.toBe(target)
  })

  it('多个 source 按序应用', () => {
    const out = safeAssign({ a: 1 } as Record<string, unknown>, { a: 2 }, { a: 3, b: 4 })
    expect(out).toEqual({ a: 3, b: 4 })
  })

  it('JSON 构造的 __proto__ 源键被跳过，不污染 Object.prototype', () => {
    const evil = JSON.parse('{"__proto__":{"polluted":"yes"},"ok":1}')
    const out = safeAssign({ base: true } as Record<string, unknown>, evil)
    expect(out.ok).toBe(1)
    expect((out as Record<string, unknown>).base).toBe(true)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('constructor / prototype 源键被跳过', () => {
    const out = safeAssign(
      { keep: 1 } as Record<string, unknown>,
      { constructor: 'x', prototype: 'y', add: 2 } as unknown as Record<string, unknown>
    )
    expect(out.keep).toBe(1)
    expect(out.add).toBe(2)
    expect(Object.prototype.hasOwnProperty.call(out, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(out, 'prototype')).toBe(false)
  })

  it('异常输入：null/undefined/非对象 source 被忽略；无 source 时返回 target 拷贝', () => {
    const target = { a: 1 }
    expect(safeAssign(target, null as never, undefined as never)).toEqual({ a: 1 })
    expect(safeAssign(target, 42 as never, 's' as never)).toEqual({ a: 1 })
    expect(safeAssign(target)).toEqual({ a: 1 })
    expect(safeAssign(target)).not.toBe(target)
  })

  it('只复制自有属性：原型链上的属性不进入结果', () => {
    const proto = { inherited: 99 }
    const src = Object.create(proto) as Record<string, unknown>
    src.own = 1
    const out = safeAssign({} as Record<string, unknown>, src)
    expect(out.own).toBe(1)
    expect(Object.prototype.hasOwnProperty.call(out, 'inherited')).toBe(false)
  })
})

describe('safeParseJSON', () => {
  it('合法 JSON 对象：解析并清理污染键', () => {
    const out = safeParseJSON<Record<string, unknown>>('{"a":1,"__proto__":{"x":1}}')
    expect(out).not.toBeNull()
    expect(out?.a).toBe(1)
    expect(Object.prototype.hasOwnProperty.call(out as object, '__proto__')).toBe(false)
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })

  it('合法 JSON 嵌套污染被递归清理', () => {
    const out = safeParseJSON<Record<string, unknown>>('{"deep":{"prototype":1,"v":2}}')
    expect((out?.deep as Record<string, unknown>).v).toBe(2)
    expect('prototype' in (out?.deep as Record<string, unknown>)).toBe(false)
  })

  it('合法 JSON 顶层标量原样返回（不走清理）', () => {
    expect(safeParseJSON<number>('42')).toBe(42)
    expect(safeParseJSON<string>('"hello"')).toBe('hello')
    expect(safeParseJSON<boolean>('true')).toBe(true)
    expect(safeParseJSON<null>('null')).toBeNull()
  })

  it('合法 JSON 顶层数组：保留数组语义，元素污染键被逐元素清理（R253-T1 修复）', () => {
    const out = safeParseJSON<unknown[]>('[{"__proto__":{"p":1},"v":1},2,{"constructor":"evil","ok":3}]')
    expect(Array.isArray(out)).toBe(true)
    expect(out).toHaveLength(3)
    expect((out?.[0] as Record<string, unknown>).v).toBe(1)
    expect(Object.prototype.hasOwnProperty.call(out?.[0], '__proto__')).toBe(false)
    expect(out?.[1]).toBe(2)
    expect(Object.prototype.hasOwnProperty.call(out?.[2], 'constructor')).toBe(false)
    expect((out?.[2] as Record<string, unknown>).ok).toBe(3)
    expect(({} as Record<string, unknown>).p).toBeUndefined()
  })

  it('异常输入：非法 JSON 返回 null 并记录 error', () => {
    expect(safeParseJSON('{bad json')).toBeNull()
    expect(safeParseJSON('')).toBeNull()
    expect(safeParseJSON('undefined')).toBeNull()
    expect(mockError).toHaveBeenCalled()
  })
})

describe('isPolluted', () => {
  it('非对象输入一律 false', () => {
    expect(isPolluted(null)).toBe(false)
    expect(isPolluted(undefined)).toBe(false)
    expect(isPolluted(42)).toBe(false)
    expect(isPolluted('__proto__')).toBe(false)
    expect(isPolluted(true)).toBe(false)
  })

  it('JSON 构造的含 __proto__ 对象为 true', () => {
    const obj = JSON.parse('{"__proto__":{"a":1},"b":2}')
    expect(isPolluted(obj)).toBe(true)
  })

  it('显式赋值构造的含 constructor/prototype 自有键对象为 true', () => {
    expect(isPolluted({ constructor: 1 })).toBe(true)
    expect(isPolluted({ prototype: 1 })).toBe(true)
  })

  it('干净普通对象返回 false（R253-T1 修复：自有属性检查，不再被继承的 constructor 误报）', () => {
    // 背景对照：'constructor' in {} === true（继承自 Object.prototype），
    // 旧实现用 `in` 故 isPolluted({}) 恒为 true 的误报即源于此。
    expect('constructor' in {}).toBe(true)
    expect(isPolluted({})).toBe(false)
    expect(isPolluted({ a: 1 })).toBe(false)
    expect(isPolluted({ nested: { constructor: 1 } })).toBe(false) // 仅查自有顶层键，不递归
  })

  it('Object.create(null) 对象：无原型链，干净对象返回 false', () => {
    const clean = Object.create(null) as Record<string, unknown>
    clean.a = 1
    expect(isPolluted(clean)).toBe(false)
    const dirty = Object.create(null) as Record<string, unknown>
    dirty.__proto__ = { x: 1 } // null-proto 对象上为普通自有键
    expect(isPolluted(dirty)).toBe(true)
  })
})

describe('safeMerge', () => {
  it('浅层合并：source 覆盖同名标量，不改动 target', () => {
    const target: Record<string, unknown> = { a: 1, b: 2 }
    const out = safeMerge(target, { b: 20, c: 3 } as Record<string, unknown>)
    expect(out).toEqual({ a: 1, b: 20, c: 3 })
    expect(target).toEqual({ a: 1, b: 2 })
    expect(out).not.toBe(target)
  })

  it('深层合并：嵌套普通对象递归合并', () => {
    const target: Record<string, unknown> = { cfg: { x: 1, y: 2 }, top: 1 }
    const out = safeMerge(target, { cfg: { y: 20, z: 30 } } as Record<string, unknown>)
    expect(out).toEqual({ cfg: { x: 1, y: 20, z: 30 }, top: 1 })
    expect(target.cfg).toEqual({ x: 1, y: 2 })
  })

  it('数组值整体替换而非合并', () => {
    const out = safeMerge({ list: [1, 2, 3] }, { list: [9] })
    expect(out.list).toEqual([9])
  })

  it('source 中 target 无同名键的嵌套对象整体写入', () => {
    const out = safeMerge({ a: 1 } as Record<string, unknown>, { nested: { x: 1 } })
    expect(out).toEqual({ a: 1, nested: { x: 1 } })
  })

  it('JSON 构造的 __proto__ 源键被跳过且告警，不污染原型', () => {
    const evil = JSON.parse('{"__proto__":{"polluted":"yes"},"ok":1}')
    const out = safeMerge({ base: 1 } as Record<string, unknown>, evil)
    expect(out.ok).toBe(1)
    expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('__proto__'))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('嵌套层面的 constructor 键被跳过', () => {
    const target: Record<string, unknown> = { cfg: { keep: 1 } }
    const src = JSON.parse('{"cfg":{"constructor":"evil","add":2}}')
    const out = safeMerge(target, src)
    expect((out.cfg as Record<string, unknown>).keep).toBe(1)
    expect((out.cfg as Record<string, unknown>).add).toBe(2)
    expect(Object.prototype.hasOwnProperty.call(out.cfg, 'constructor')).toBe(false)
  })

  it('异常输入：null/undefined/非对象 source 返回 target 拷贝', () => {
    const target = { a: 1 }
    expect(safeMerge(target, null as never)).toEqual({ a: 1 })
    expect(safeMerge(target, undefined as never)).toEqual({ a: 1 })
    expect(safeMerge(target, 42 as never)).toEqual({ a: 1 })
    expect(safeMerge(target, null as never)).not.toBe(target)
  })

  it('只合并自有属性：原型链属性不进入结果', () => {
    const proto = { inherited: 99 }
    const src = Object.create(proto) as Record<string, unknown>
    src.own = 1
    const out = safeMerge({} as Record<string, unknown>, src)
    expect(out.own).toBe(1)
    expect(Object.prototype.hasOwnProperty.call(out, 'inherited')).toBe(false)
  })
})

describe('protectPrototype（末尾执行：会冻结本 fork 的 Object.prototype）', () => {
  it('不抛错，且 Object.prototype 被冻结', () => {
    expect(() => protectPrototype()).not.toThrow()
    expect(Object.isFrozen(Object.prototype)).toBe(true)
    expect(mockDebug).toHaveBeenCalledWith(expect.stringContaining('Object.prototype has been frozen'))
  })

  it('重复调用仍不抛错（已冻结时 freeze 幂等）', () => {
    expect(() => protectPrototype()).not.toThrow()
  })
})
