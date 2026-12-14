/**
 * @fileoverview Tests for object utilities (deepMerge)
 *
 * deepMerge is the canonical implementation converged at src/lib/utils/object.ts
 * (re-exported by src/lib/log-aggregator/utils/helpers.ts). Note its semantics
 * differ from ConfigCenterUtils.deepMerge: here `undefined`/`null` in source
 * OVERWRITE target values (recursion only when both sides are plain objects).
 */
import { describe, it, expect } from 'vitest'
import { deepMerge } from '../object'

describe('deepMerge', () => {
  it('merges top-level primitive keys, source wins', () => {
    // deepMerge 的 source 形参类型是 Partial<T>，新增键 c 不在 T 中属于 excess property；
    // 这里显式声明联合类型让 c 进入 T，不改变运行时行为。
    expect(deepMerge<{ a: number; b: number } & { c: number }>({ a: 1, b: 2 } as { a: number; b: number } & { c: number }, { b: 3, c: 4 })).toEqual({ a: 1, b: 3, c: 4 })
  })

  it('recursively merges nested plain objects', () => {
    const target = { cfg: { host: 'a', port: 80, opts: { tls: false, retry: 1 } } }
    const source = { cfg: { port: 443, opts: { tls: true } } }
    // deepMerge 的 Partial<T> 是浅层的：嵌套 cfg 需完整形状，source 只给部分子字段，
    // 故此处按真实契约补齐类型（运行时不受影响，仍只覆盖给定键）。
    const merged = deepMerge(
      target,
      source as unknown as Partial<{ cfg: { host: string; port: number; opts: { tls: boolean; retry: number } } }>
    )
    expect(merged).toEqual({
      cfg: { host: 'a', port: 443, opts: { tls: true, retry: 1 } },
    })
  })

  it('does not mutate target or its nested objects', () => {
    const target = { cfg: { host: 'a', port: 80 } }
    const out = deepMerge(target, { cfg: { port: 443 } } as unknown as Partial<typeof target>)
    expect(target).toEqual({ cfg: { host: 'a', port: 80 } })
    expect(out.cfg).not.toBe(target.cfg)
  })

  it('empty source returns an equal but new object', () => {
    const target = { a: 1 }
    const out = deepMerge(target, {})
    expect(out).toEqual(target)
    expect(out).not.toBe(target)
  })

  it('arrays are replaced, not merged/concatenated', () => {
    expect(deepMerge<{ list: number[] }>({ list: [1, 2, 3] }, { list: [4] })).toEqual({ list: [4] })
    // array in source over object in target, and vice versa
    expect(deepMerge<{ v: { x: number } | number[] }>({ v: { x: 1 } }, { v: [1, 2] })).toEqual({ v: [1, 2] })
    expect(deepMerge<{ v: { x: number } | number[] }>({ v: [1, 2] }, { v: { x: 1 } })).toEqual({ v: { x: 1 } })
  })

  it('null in source overwrites object in target (no recursion into null)', () => {
    expect(deepMerge<{ v: { x: number } | null }>({ v: { x: 1 } }, { v: null })).toEqual({ v: null })
    expect(deepMerge<{ v: number | null }>({ v: 1 }, { v: null })).toEqual({ v: null })
  })

  it('object in source replaces null/scalar target value', () => {
    expect(deepMerge<{ v: { x: number } | null }>({ v: null }, { v: { x: 1 } })).toEqual({ v: { x: 1 } })
    expect(deepMerge<{ v: { x: number } | string }>({ v: 's' }, { v: { x: 1 } })).toEqual({ v: { x: 1 } })
  })

  it('undefined in source overwrites (differs from config-center deepMerge)', () => {
    const out = deepMerge<{ a: number | undefined; b: number }>({ a: 1, b: 2 }, { a: undefined })
    expect(Object.prototype.hasOwnProperty.call(out, 'a')).toBe(true)
    expect(out.a).toBeUndefined()
    expect(out.b).toBe(2)
  })

  it('ignores inherited properties of source (hasOwnProperty guard)', () => {
    const source = Object.create({ inherited: 'nope' }) as Record<string, unknown>
    source.own = 'yes'
    const out = deepMerge<{ inherited: string; own?: string }>({ inherited: 'orig' }, source)
    expect(out).toEqual({ inherited: 'orig', own: 'yes' })
  })

  it('preserves falsy scalar values (0, false, empty string)', () => {
    expect(deepMerge<{ a: number; b: boolean; c: string }>({ a: 9, b: true, c: 'x' }, { a: 0, b: false, c: '' })).toEqual({
      a: 0,
      b: false,
      c: '',
    })
  })

  it('adds new nested branches absent from target', () => {
    expect(deepMerge<{ a: number; n?: { deep: { leaf: boolean } } }>({ a: 1 }, { n: { deep: { leaf: true } } })).toEqual({
      a: 1,
      n: { deep: { leaf: true } },
    })
  })
})
