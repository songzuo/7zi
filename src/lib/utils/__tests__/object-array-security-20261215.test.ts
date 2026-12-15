/**
 * Security / robustness regression tests for src/lib/utils/object.ts + array.ts (R279-A).
 *
 * 1. deepMerge: 原型污染高危键（__proto__ / constructor / prototype）不得写入结果对象。
 * 2. omit: 改用 Reflect.ownKeys 后保留 Symbol 键（与 deepClone / pick 语义对齐）。
 *
 * 依据生产代码：
 * - src/lib/utils/object.ts（UNSAFE_KEYS / isUnsafeKey，R279-A 新增）
 * - src/lib/utils/array.ts（omit 使用 Reflect.ownKeys，R279-A 改动）
 */
import { describe, it, expect } from 'vitest'
import { deepMerge } from '../object'
import { omit } from '../array'

describe('deepMerge 原型污染防护', () => {
  it('跳过 __proto__ 键，不改写结果对象的原型', () => {
    const payload = JSON.parse('{"__proto__": {"polluted": "yes"}}') as Record<string, unknown>

    const out = deepMerge<Record<string, unknown>>({}, payload)

    expect((out as { polluted?: unknown }).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(false)
  })

  it('跳过 constructor / prototype 键', () => {
    const payload = JSON.parse('{"constructor": {"prototype": {"x": 1}}, "prototype": {"y": 2}}') as Record<
      string,
      unknown
    >

    const out = deepMerge<Record<string, unknown>>({}, payload)

    expect(Object.prototype.hasOwnProperty.call(out, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(out, 'prototype')).toBe(false)
    expect((out as { x?: unknown }).x).toBeUndefined()
    expect((out as { y?: unknown }).y).toBeUndefined()
  })

  it('合并普通键不受影响（防护不误伤）', () => {
    const out = deepMerge({ a: 1, nested: { x: 1 } }, { b: 2, nested: { y: 2 } })

    expect(out).toEqual({ a: 1, b: 2, nested: { x: 1, y: 2 } })
  })

  it('嵌套层级同样跳过高危键', () => {
    const payload = JSON.parse('{"outer": {"__proto__": {"polluted": "yes"}}}') as Record<string, unknown>

    const out = deepMerge<Record<string, unknown>>({}, payload)

    expect((out as { polluted?: unknown }).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
  })

  it('不修改入参', () => {
    const target = { a: 1 }
    const source = JSON.parse('{"__proto__": {"polluted": "yes"}}') as Record<string, unknown>

    deepMerge(target, source)

    expect(target).toEqual({ a: 1 })
    expect(Object.prototype.hasOwnProperty.call(target, '__proto__')).toBe(false)
  })
})

describe('omit 保留 Symbol 键', () => {
  const sym = Symbol('mark')

  it('非空排除列表仍保留未排除的 Symbol 键', () => {
    const obj = { a: 1, b: 2, [sym]: 3 }
    const out = omit(obj, ['a']) as Record<string | symbol, unknown>

    expect((out as Record<string, unknown>).a).toBeUndefined()
    expect((out as Record<string, unknown>).b).toBe(2)
    expect((out as Record<symbol, unknown>)[sym]).toBe(3)
  })

  it('空排除列表保留 Symbol 键', () => {
    const obj = { a: 1, [sym]: 2 }
    const out = omit(obj, []) as Record<string | symbol, unknown>

    expect((out as Record<symbol, unknown>)[sym]).toBe(2)
    expect(out).not.toBe(obj)
  })

  it('显式排除 Symbol 键时将其移除', () => {
    const obj = { a: 1, [sym]: 2 }
    const out = omit(obj, [sym as unknown as 'a']) as Record<string | symbol, unknown>

    expect(Object.getOwnPropertySymbols(out)).toEqual([])
    expect((out as Record<string, unknown>).a).toBe(1)
  })

  it('不修改源对象', () => {
    const obj = { a: 1, b: 2 }
    omit(obj, ['a'])

    expect(obj).toEqual({ a: 1, b: 2 })
  })
})
