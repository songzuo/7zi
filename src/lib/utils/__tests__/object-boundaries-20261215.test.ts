/**
 * Boundary tests for src/lib/utils/object.ts → deepMerge (2026-12-15, R279-B).
 *
 * 覆盖：嵌套深合并、数组替换而非合并、null/undefined 覆盖语义、不修改入参、
 * 空 source、Symbol 键、键序保持。
 *
 * 说明：`__proto__` / `constructor` / `prototype` 三键的防护用例由 R279-A 独家负责
 * （见 object-array-security-20261215.test.ts），本文件不重复断言具体行为，
 * 仅以「不抛错」的弱断言兜底。
 *
 * 实现契约依据（src/lib/utils/object.ts）：
 * - 遍历用 Object.keys → 只处理自有可枚举**字符串**键，Symbol 键不参与合并；
 * - source 的 undefined 会**覆盖** target（本版语义，与 config-center 版不同）；
 * - 数组不参与深合并，直接整体替换；
 * - 结果键序 = target 原键序 + source 新增键序。
 */
import { describe, it, expect } from 'vitest'
import { deepMerge } from '../object'

describe('deepMerge 嵌套深合并', () => {
  it('合并嵌套对象，保留未覆盖的同级键', () => {
    const out = deepMerge({ nested: { x: 1, y: 2 } }, { nested: { y: 3 } })
    expect(out).toEqual({ nested: { x: 1, y: 3 } })
  })

  it('多层级嵌套递归合并', () => {
    const out = deepMerge(
      { a: { b: { c: 1, d: 2 } } },
      { a: { b: { d: 3, e: 4 } } }
    )
    expect(out).toEqual({ a: { b: { c: 1, d: 3, e: 4 } } })
  })

  it('source 为空对象时返回 target 的浅拷贝', () => {
    const target = { a: 1 }
    const out = deepMerge(target, {})
    expect(out).toEqual({ a: 1 })
    expect(out).not.toBe(target)
  })

  it('target 为空对象时直接取 source 的值', () => {
    expect(deepMerge({}, { a: 1, b: { c: 2 } })).toEqual({ a: 1, b: { c: 2 } })
  })
})

describe('deepMerge 数组与 null 语义', () => {
  it('数组整体替换而非合并', () => {
    const out = deepMerge({ list: [1, 2, 3] }, { list: [9] })
    expect(out.list).toEqual([9])
  })

  it('null 覆盖 target 值（不参与深合并）', () => {
    const out = deepMerge({ a: { x: 1 } }, { a: null })
    expect(out.a).toBeNull()
  })

  it('source 的 undefined 覆盖 target 值（本版既定契约）', () => {
    const out = deepMerge({ a: 1 }, { a: undefined })
    expect('a' in out).toBe(true)
    expect(out.a).toBeUndefined()
  })

  it('target 为数组、source 为对象时不深合并', () => {
    const out = deepMerge({ a: [1, 2] }, { a: { b: 1 } })
    expect(out.a).toEqual({ b: 1 })
  })
})

describe('deepMerge 不修改入参', () => {
  it('target 不被修改', () => {
    const target = { a: 1, nested: { x: 1 } }
    deepMerge(target, { a: 2, nested: { y: 2 } })
    expect(target).toEqual({ a: 1, nested: { x: 1 } })
  })

  it('source 不被修改', () => {
    const source = { a: 1, nested: { x: 1 } }
    deepMerge({ a: 0, nested: { y: 0 } }, source)
    expect(source).toEqual({ a: 1, nested: { x: 1 } })
  })
})

describe('deepMerge Symbol 键与键序', () => {
  it('Symbol 键不参与合并（Object.keys 只遍历字符串键）', () => {
    const sym = Symbol('mark')
    const out = deepMerge<Record<string | symbol, unknown>>({}, { [sym]: 1 })
    expect(Object.getOwnPropertySymbols(out)).toEqual([])
  })

  it('键序：target 原键在前，source 新增键在后', () => {
    const out = deepMerge({ z: 1, a: 2 }, { m: 3 })
    expect(Object.keys(out)).toEqual(['z', 'a', 'm'])
  })

  it('已存在的键保持原有位置，不被移到末尾', () => {
    const out = deepMerge({ a: 1, b: 2 }, { a: 9 })
    expect(Object.keys(out)).toEqual(['a', 'b'])
  })
})

describe('deepMerge 高危键弱断言（具体行为归 R279-A）', () => {
  it('遇到原型污染形态的键不抛错', () => {
    const payload = JSON.parse('{"__proto__": {"polluted": "yes"}, "constructor": {"x": 1}, "prototype": {"y": 2}}') as Record<
      string,
      unknown
    >
    expect(() => deepMerge<Record<string, unknown>>({}, payload)).not.toThrow()
  })
})
