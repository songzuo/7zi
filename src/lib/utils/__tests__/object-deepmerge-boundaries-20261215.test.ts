/**
 * @fileoverview R279-B — deepMerge 边界与契约锁定测试（utils/object.ts）
 *
 * 目标：补齐 `src/lib/utils/object.ts` 中 `deepMerge` 的边界覆盖缺口。
 * 既有 `object.test.ts`（11 例）覆盖了「基本合并 / 递归 / 不改 target / 空 source /
 * 数组替换 / null 覆盖 / undefined 覆盖 / 继承属性 / falsy 值 / 新增分支」，
 * 但**没有**覆盖下列分支与语义：
 *   1. 三层及以上深合并（递归深度 > 2）
 *   2. 深合并时「只复制被写到的路径」，未写到的嵌套分支与 target **共享引用**
 *      （浅拷贝语义，容易被误用成 immutable merge）
 *   3. source 为 null/undefined 时抛 TypeError（Object.keys 不可用于 null/undefined）
 *   4. target 为 null/undefined 时展开成空对象后正常写入 source
 *   5. source 的 Symbol 键被忽略（Object.keys 只取字符串键），但 target 的 Symbol 键被保留
 *   6. 键序：target 已有键保持原位置，新键追加在尾部；数字类键按 JS 规则排在前面
 *   7. source 的不可枚举属性被忽略；source 的 getter 会被读取（求值）
 *   8. Date 等类实例按普通对象处理（会丢原型）
 *   9. source 入参本身不被修改
 *
 * ⚠️ 本文件**故意不涉及** `__proto__` / `constructor` / `prototype` 键 ——
 *    该修复由 R279 任务 A 独家负责，避免与并行子代理产生重复用例与并发依赖。
 *
 * 策略：只锁当前真实行为，不改生产代码；断言全部基于实测结论。
 */
import { describe, it, expect } from 'vitest'
import { deepMerge } from '../object'

describe('R279-B deepMerge 嵌套深合并', () => {
  it('三层嵌套递归合并，最深层字段被 source 覆盖', () => {
    const target = { a: { b: { c: { d: 1, e: 2 } } } }
    const source = { a: { b: { c: { d: 9 } } } }
    const out = deepMerge(target, source as unknown as Partial<typeof target>)
    expect(out).toEqual({ a: { b: { c: { d: 9, e: 2 } } } })
  })

  it('深合并时同层未出现在 source 的兄弟键被保留', () => {
    const target = { x: { y: 1, z: 2 } }
    const source = { x: { y: 9 } }
    const out = deepMerge(target, source as unknown as Partial<typeof target>)
    expect(out).toEqual({ x: { y: 9, z: 2 } })
  })

  it('source 中新增的深层分支被整体写入（target 无对应键，不做合并）', () => {
    const target = { top: 1 } as { top: number; n?: { deep: { leaf: number } } }
    const source = { n: { deep: { leaf: 42 } } }
    const out = deepMerge(target, source)
    expect(out).toEqual({ top: 1, n: { deep: { leaf: 42 } } })
  })

  it('source 为空对象时返回 target 的等价新对象（浅拷贝）', () => {
    const target = { a: 1, nested: { x: 1 } }
    const out = deepMerge(target, {})
    expect(out).toEqual(target)
    expect(out).not.toBe(target)
  })
})

describe('R279-B deepMerge 引用共享（浅拷贝语义）', () => {
  it('未出现在 source 的嵌套分支与 target 共享同一引用', () => {
    // 实现是 `{ ...target }` 的浅拷贝 + 「只对被写到的路径」递归复制，
    // 因此未被 source 触及的嵌套对象在结果里仍是 target 的同一个对象。
    const target = { cfg: { host: 'a' }, other: { deep: { leaf: 1 } } }
    const out = deepMerge(target, { cfg: { host: 'b' } } as unknown as Partial<typeof target>)
    expect(out.other).toBe(target.other)
    expect(out.other.deep).toBe(target.other.deep)
  })

  it('被 source 触及的嵌套分支会被复制（不再是 target 的同一引用）', () => {
    const target = { cfg: { host: 'a', port: 80 } }
    const out = deepMerge(target, { cfg: { host: 'b' } } as unknown as Partial<typeof target>)
    expect(out.cfg).not.toBe(target.cfg)
    expect(target.cfg).toEqual({ host: 'a', port: 80 })
  })

  it('source 未触及的数组也共享引用（数组不做拷贝）', () => {
    const list = [1, 2, 3]
    const target = { list, other: 1 }
    const out = deepMerge(target, { other: 2 } as unknown as Partial<typeof target>)
    expect(out.list).toBe(list)
  })

  it('source 中的数组按引用整体替换 target 的数组', () => {
    const sourceList = [4, 5]
    const target = { list: [1, 2, 3] }
    const out = deepMerge(target, { list: sourceList } as unknown as Partial<typeof target>)
    expect(out.list).toEqual([4, 5])
    expect(out.list).toBe(sourceList)
    expect(target.list).toEqual([1, 2, 3])
  })
})

describe('R279-B deepMerge null / undefined 入参', () => {
  it('source 为 null 或 undefined 时抛 TypeError（Object.keys 不可用于 null/undefined）', () => {
    expect(() => deepMerge({ a: 1 }, null as never)).toThrow(TypeError)
    expect(() => deepMerge({ a: 1 }, undefined as never)).toThrow(TypeError)
  })

  it('target 为 null 或 undefined 时展开成空对象，再写入 source 的键', () => {
    // `{ ...null }` / `{ ...undefined }` 都不抛错，结果为 {}，随后 source 的键被正常写入。
    expect(deepMerge(null as never, { a: 1 } as never)).toEqual({ a: 1 })
    expect(deepMerge(undefined as never, { a: 1 } as never)).toEqual({ a: 1 })
    expect(deepMerge(null as never, {} as never)).toEqual({})
  })

  it('嵌套层的 null 覆盖：整棵子树被替换为 null，不做深合并', () => {
    const target = { a: { b: { c: 1 } } }
    const out = deepMerge(target, { a: null } as unknown as Partial<typeof target>)
    expect(out).toEqual({ a: null })
  })

  it('嵌套层的 undefined 覆盖：键仍存在但值为 undefined', () => {
    const target = { a: { b: 1 } }
    const out = deepMerge(target, { a: { b: undefined } } as unknown as Partial<typeof target>)
    expect(Object.prototype.hasOwnProperty.call(out.a, 'b')).toBe(true)
    expect(out.a.b).toBeUndefined()
    expect(out.a).toEqual({ b: undefined })
  })
})

describe('R279-B deepMerge Symbol 键', () => {
  it('source 的 Symbol 键被忽略（Object.keys 只取字符串键）', () => {
    const sym = Symbol('source-only')
    const out = deepMerge({ a: 1 }, { [sym]: 'ignored' } as never)
    expect((out as unknown as Record<symbol, unknown>)[sym]).toBeUndefined()
    expect(Object.keys(out)).toEqual(['a'])
  })

  it('target 的 Symbol 键被保留（展开运算会拷贝自有可枚举 Symbol 键）', () => {
    const sym = Symbol('target-only')
    const target = { [sym]: 'kept', a: 1 }
    const out = deepMerge(target, { a: 2 } as never)
    expect((out as unknown as Record<symbol, unknown>)[sym]).toBe('kept')
    expect(Reflect.ownKeys(out)).toContain(sym)
  })

  it('Symbol 键不参与键序断言（Object.keys 始终只返回字符串键）', () => {
    const sym = Symbol('s')
    const out = deepMerge({ a: 1, [sym]: 2 } as never, { b: 3 } as never)
    expect(Object.keys(out)).toEqual(['a', 'b'])
  })
})

describe('R279-B deepMerge 键序保持', () => {
  it('target 已存在的键被覆盖时保持原位置，新键追加到尾部', () => {
    const out = deepMerge({ a: 1, b: 2 }, { b: 20, c: 3 } as never)
    expect(Object.keys(out)).toEqual(['a', 'b', 'c'])
    expect(out).toEqual({ a: 1, b: 20, c: 3 })
  })

  it('嵌套对象的键序同样是「target 在前、source 新键在后」', () => {
    const target = { x: { p: 1, q: 2 } }
    const out = deepMerge(target, { x: { q: 9, r: 3 } } as unknown as Partial<typeof target>)
    expect(Object.keys(out.x)).toEqual(['p', 'q', 'r'])
  })

  it('数字类键按 JS 规范排在字符串键之前', () => {
    const out = deepMerge({ b: 1, 2: 'x', 1: 'y' } as never, { a: 3, 1: 'z' } as never)
    expect(Object.keys(out)).toEqual(['1', '2', 'b', 'a'])
    expect(out).toEqual({ 1: 'z', 2: 'x', b: 1, a: 3 })
  })
})

describe('R279-B deepMerge 入参不可变性与属性可见性', () => {
  it('target 不被修改（含嵌套对象）', () => {
    const target = { a: 1, nested: { x: 1 } }
    deepMerge(target, { a: 2, nested: { y: 2 } } as unknown as Partial<typeof target>)
    expect(target).toEqual({ a: 1, nested: { x: 1 } })
  })

  it('source 不被修改', () => {
    const source = { a: 1, nested: { x: 1 } }
    deepMerge({ a: 0, nested: { y: 0 } }, source)
    expect(source).toEqual({ a: 1, nested: { x: 1 } })
  })

  it('source 的不可枚举属性被忽略', () => {
    const source: Record<string, unknown> = {}
    Object.defineProperty(source, 'hidden', { value: 1, enumerable: false })
    const out = deepMerge({ a: 1 }, source as never)
    expect(Object.prototype.hasOwnProperty.call(out, 'hidden')).toBe(false)
    expect(out).toEqual({ a: 1 })
  })

  it('source 的 getter 会被读取并把求值结果写入结果', () => {
    let read = 0
    const source = {
      get g() {
        read += 1
        return 42
      },
    }
    const out = deepMerge({ a: 1 }, source as never)
    expect(read).toBe(1)
    expect(out).toEqual({ a: 1, g: 42 })
  })

  it('Date 实例作为 source 值时会被当成普通对象深合并（丢失 Date 原型，怪癖）', () => {
    // Date 是「非 null、非数组的 object」→ 触发深合并分支；
    // 但 Date 没有自有可枚举属性，合并结果是 target 那个普通对象的浅拷贝，
    // Date 的原型与内部时间槽都丢了。
    const out = deepMerge({ d: { x: 1 } } as never, { d: new Date(0) } as never)
    expect(out.d).toEqual({ x: 1 })
    expect(out.d).not.toBeInstanceOf(Date)
    expect(typeof (out.d as Date).getTime).toBe('undefined')
  })

  it('target 是 Date、source 是普通对象时，结果是普通对象而非 Date', () => {
    const out = deepMerge({ d: new Date(0) } as never, { d: { x: 1 } } as never)
    expect(out.d).toEqual({ x: 1 })
    expect(out.d).not.toBeInstanceOf(Date)
  })
})
