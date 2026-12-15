/**
 * R280-A — PluginUtilsImpl.deepClone 委托中央实现的契约测试。
 *
 * 背景：src/lib/plugins/PluginSDK.ts 原先内联了一份 JSON 往返实现的
 * deepClone（`JSON.parse(JSON.stringify(obj))` 风格），会静默：
 *   - 丢弃 undefined 值与函数；
 *   - 把 Date 变成 ISO 字符串、RegExp 变成 {}、Map/Set 变成 {}；
 *   - 遇到循环引用直接抛 TypeError。
 * 现改为委托中央实现 `@/lib/utils/clone` 的 deepClone。
 *
 * 本文件锁定「委托后必须比旧实现更安全」这一语义：
 *   1. 保留 Date / RegExp / Map / Set 的类型与值；
 *   2. 保留 undefined 值与 Symbol 键；
 *   3. 循环引用不抛异常，且克隆体内部自洽（a.self === a'）；
 *   4. 深拷贝隔离（改克隆不影响原对象）；
 *   5. 签名与 PluginUtils 接口一致（deepClone<T>(obj: T): T）。
 */
import { describe, it, expect } from 'vitest'
import { PluginUtilsImpl } from '../PluginSDK'
import { deepClone as centralDeepClone } from '@/lib/utils/clone'
import type { PluginUtils } from '../types'

describe('PluginUtilsImpl.deepClone（R280-A 委托中央实现）', () => {
  it('签名满足 PluginUtils 接口 deepClone<T>(obj: T): T', () => {
    const u = new PluginUtilsImpl()
    // 编译期约束：PluginUtilsImpl 必须可赋给 PluginUtils
    const asInterface: PluginUtils = u
    const out: { a: number } = asInterface.deepClone({ a: 1 })
    expect(out).toEqual({ a: 1 })

    // 泛型透传：T 保持字面量类型
    const literal = asInterface.deepClone('abc' as const)
    expect(literal).toBe('abc')
  })

  it('与中央实现返回等价结果（委托而非重实现）', () => {
    const u = new PluginUtilsImpl()
    const src = { a: 1, b: { c: [1, 2, 3] } }
    expect(u.deepClone(src)).toEqual(centralDeepClone(src))
  })

  it('保留 Date（不被字符串化）', () => {
    const u = new PluginUtilsImpl()
    const d = new Date('2026-12-16T00:00:00.000Z')
    const cloned = u.deepClone({ d })
    expect(cloned.d).toBeInstanceOf(Date)
    expect(cloned.d.getTime()).toBe(d.getTime())
    expect(cloned.d).not.toBe(d)
    // 旧 JSON 往返会把它变成 ISO 字符串；委托后必须仍是对象
    expect(typeof cloned.d).toBe('object')
    expect(cloned.d).not.toBe(d.toISOString())
  })

  it('保留 RegExp / Map / Set 的类型与内容', () => {
    const u = new PluginUtilsImpl()
    const re = /abc/gi
    const map = new Map<string, number>([['k', 1]])
    const set = new Set<number>([1, 2])

    const cloned = u.deepClone({ re, map, set })

    expect(cloned.re).toBeInstanceOf(RegExp)
    expect(cloned.re.source).toBe('abc')
    expect(cloned.re.flags).toBe('gi')

    expect(cloned.map).toBeInstanceOf(Map)
    expect(cloned.map.get('k')).toBe(1)
    expect(cloned.map).not.toBe(map)

    expect(cloned.set).toBeInstanceOf(Set)
    expect(Array.from(cloned.set).sort()).toEqual([1, 2])
    expect(cloned.set).not.toBe(set)
  })

  it('保留 undefined 值与 Symbol 键（JSON 往返会丢）', () => {
    const u = new PluginUtilsImpl()
    const sym = Symbol('tag')
    const src = { keep: undefined, [sym]: 'sym-value' }
    const cloned = u.deepClone(src)

    expect('keep' in cloned).toBe(true)
    expect(cloned.keep).toBeUndefined()
    expect(cloned[sym]).toBe('sym-value')
  })

  it('循环引用不抛异常，且克隆体内部自洽', () => {
    const u = new PluginUtilsImpl()
    const a: Record<string, unknown> = { name: 'a' }
    a.self = a

    let cloned: Record<string, unknown>
    expect(() => {
      cloned = u.deepClone(a)
    }).not.toThrow()

    expect(cloned!.name).toBe('a')
    expect(cloned!.self).toBe(cloned!)
    expect(cloned!.self).not.toBe(a)
  })

  it('深拷贝隔离：修改克隆不影响原对象', () => {
    const u = new PluginUtilsImpl()
    const src = { a: { b: 1 }, list: [1, 2] }
    const cloned = u.deepClone(src)

    cloned.a.b = 99
    cloned.list.push(3)

    expect(src.a.b).toBe(1)
    expect(src.list).toEqual([1, 2])
  })

  it('基本类型与 null/undefined 原样返回', () => {
    const u = new PluginUtilsImpl()
    expect(u.deepClone(42)).toBe(42)
    expect(u.deepClone('hello')).toBe('hello')
    expect(u.deepClone(true)).toBe(true)
    expect(u.deepClone(null)).toBe(null)
    expect(u.deepClone(undefined)).toBe(undefined)
  })

  it('数组深拷贝：嵌套对象隔离、长度保持', () => {
    const u = new PluginUtilsImpl()
    const src = [{ x: 1 }, { x: 2 }]
    const cloned = u.deepClone(src)
    expect(cloned).toEqual(src)
    expect(cloned).not.toBe(src)
    expect(cloned[0]).not.toBe(src[0])
    cloned[0].x = 99
    expect(src[0].x).toBe(1)
  })
})
