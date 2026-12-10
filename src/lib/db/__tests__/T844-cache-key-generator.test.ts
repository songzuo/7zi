/**
 * T844 — src/lib/db/cache-key-generator.ts（cyrb53 内容哈希 + 缓存键生成）
 *
 * 源码契约（以实现为准，与早期记忆笔记不符处逐条核对）：
 *  - API：generateCacheKey(prefix, args: unknown[])、generateQueryKey(prefix, args, queryType?)、
 *    generateSyncCacheKey 同 generateCacheKey、CacheKeyBuilder（new(prefix) / add / addMany(...parts) /
 *    build() / reset() / static create(prefix, ...args) 直接返回 key 字符串，create 不返回 builder）。
 *  - cyrb53 返回 toString(16) 不做 padStart：实测长度 13–14 位 hex（首位取自
 *    `(2097151 & h2)` 与 `h1>>>0` 的拼接，前导零位数不保证 13 位）→ 断言 `^[0-9a-f]{1,14}$`，
 *    不能断言恰好 13 位（首测在该假设上翻车，已改正）。
 *  - 简单类型路径：null→'null'、undefined→'undefined'、boolean→'true'/'false'，均拼接不跳过；
 *    空串拼接为空段。复杂路径：simple arg 在哈希串中带引号（`"abc"`），
 *    与简单路径拼接形态不同——故断言用「格式/稳定性/顺序无关」，不断言拼接位与哈希位一致。
 *
 * 桩面：无（纯函数）。cyrb53 与对象遍历真跑。
 */

import { describe, it, expect } from 'vitest'
import {
  cyrb53,
  generateCacheKey,
  generateQueryKey,
  generateSyncCacheKey,
  CacheKeyBuilder,
} from '../cache-key-generator'

const HASH_RE = /^[0-9a-f]{1,14}$/

describe('T844 cache-key / cyrb53', () => {
  it('输出为 ≤14 位 hex（2^53 拼接，实测 13–14 位，无 padStart）', () => {
    expect(cyrb53('hello')).toMatch(HASH_RE)
    expect(cyrb53('cache-key')).toMatch(HASH_RE)
  })

  it('确定性：同输入同哈希', () => {
    expect(cyrb53('abc')).toBe(cyrb53('abc'))
    expect(cyrb53('')).toBe(cyrb53(''))
  })

  it('不同输入哈希不同（基本雪崩）', () => {
    const base = cyrb53('cache-key')
    for (const s of ['cache-keX', 'cache-key ', ' cache-key', 'CACHE-KEY']) {
      expect(cyrb53(s)).not.toBe(base)
    }
  })

  it('空串哈希稳定且为 hex', () => {
    expect(cyrb53('')).toMatch(HASH_RE)
  })

  it('种子（seed）改变结果', () => {
    expect(cyrb53('abc', 0)).toBe(cyrb53('abc')) // 默认 seed=0
    expect(cyrb53('abc', 42)).not.toBe(cyrb53('abc', 0))
    expect(cyrb53('abc', 42)).toBe(cyrb53('abc', 42))
  })

  it('大字符串哈希不抛且雪崩', () => {
    const a = cyrb53('x'.repeat(100_000))
    const b = cyrb53('x'.repeat(99_999) + 'y')
    expect(a).not.toBe(b)
    expect(a).toMatch(HASH_RE)
  })

  it('非 ASCII（中文/emoji）哈希稳定', () => {
    const a = cyrb53('缓存键🔑')
    expect(a).toBe(cyrb53('缓存键🔑'))
    expect(a).toMatch(HASH_RE)
    expect(a).not.toBe(cyrb53('缓存键'))
  })
})

describe('T844 cache-key / generateCacheKey 简单类型', () => {
  it('空 args 返回裸 prefix；空串 prefix 亦成立', () => {
    expect(generateCacheKey('cache', [])).toBe('cache')
    expect(generateCacheKey('', [])).toBe('')
  })

  it('单参数拼接', () => {
    expect(generateCacheKey('cache', ['users'])).toBe('cache:users')
  })

  it('多参数以冒号连接', () => {
    expect(generateCacheKey('a', ['b', 'c', 'd'])).toBe('a:b:c:d')
  })

  it('数字/布尔/null/undefined 均为简单类型，字面拼接不跳过（源码契约）', () => {
    expect(generateCacheKey('n', [0, false])).toBe('n:0:false')
    expect(generateCacheKey('n', [42, 3.14])).toBe('n:42:3.14')
    expect(generateCacheKey('n', [null, undefined])).toBe('n:null:undefined')
    expect(generateCacheKey('p', [null, 'v', undefined])).toBe('p:null:v:undefined')
  })

  it('空串参数被拼成双冒号（空段真实存在）', () => {
    expect(generateCacheKey('p', ['', 'v'])).toBe('p::v')
  })

  it('纯数字序列拼接', () => {
    expect(generateCacheKey('ids', [1, 2, 3])).toBe('ids:1:2:3')
  })

  it('prefix 本身含冒号时不转义（直接拼接，quirk 锁定）', () => {
    expect(generateCacheKey('a:b:c', ['x'])).toBe('a:b:c:x')
  })
})

describe('T844 cache-key / generateCacheKey 复杂对象', () => {
  it('对象走哈希：结果形如 prefix:<hex>（无 padStart）', () => {
    const key = generateCacheKey('cache', [{ a: 1 }])
    expect(key).toMatch(/^cache:[0-9a-f]{1,14}$/)
  })

  it('键顺序不影响哈希（对象键排序递归）', () => {
    const a = generateCacheKey('p', [{ x: 1, y: 2, z: { m: 1, n: 2 } }])
    const b = generateCacheKey('p', [{ z: { n: 2, m: 1 }, y: 2, x: 1 }])
    expect(a).toBe(b)
  })

  it('同对象不同内容哈希不同', () => {
    expect(generateCacheKey('p', [{ x: 1 }])).not.toBe(generateCacheKey('p', [{ x: 2 }]))
  })

  it('数组走哈希分支且同内容稳定', () => {
    const key = generateCacheKey('arr', [[1, 2, 3]])
    expect(key).toMatch(/^arr:[0-9a-f]{1,14}$/)
    expect(generateCacheKey('arr', [[1, 2, 3]])).toBe(key)
  })

  it('嵌套数组与对象混合哈希稳定', () => {
    const k1 = generateCacheKey('mix', [[{ a: [1, { b: 2 }] }, 's', null]])
    const k2 = generateCacheKey('mix', [[{ a: [1, { b: 2 }] }, 's', null]])
    expect(k1).toBe(k2)
    expect(k1).toMatch(/^mix:[0-9a-f]{1,14}$/)
  })

  it('Date 对象：objectToString 枚举自有键为空 → 与 {} 同哈希（quirk 锁定）', () => {
    const d = new Date('2026-01-15T00:00:00.000Z')
    expect(generateCacheKey('p', [d])).toBe(generateCacheKey('p', [{}]))
  })

  it('对象内 undefined 字段：不跳过，按字面 "undefined" 入哈希（与 {} 不同）', () => {
    const withUndef = generateCacheKey('p', [{ x: 1, y: undefined }])
    const without = generateCacheKey('p', [{ x: 1 }])
    expect(withUndef).not.toBe(without)
  })

  it('null 字段入哈希为字面 null', () => {
    expect(generateCacheKey('p', [{ x: null }])).not.toBe(generateCacheKey('p', [{ x: 'null' }]))
  })

  it('空对象/空数组哈希确定', () => {
    expect(generateCacheKey('p', [{}])).toBe(generateCacheKey('p', [{}]))
    expect(generateCacheKey('p', [{}])).toMatch(/^p:[0-9a-f]{1,14}$/)
    expect(generateCacheKey('p', [[]])).toBe(generateCacheKey('p', [[]]))
  })

  it('复杂路径：简单参数在哈希串中带引号，与简单路径拼接不构一致（形态约束）', () => {
    // ['mid', {k}] 混合 → 只产出一个哈希段
    const key = generateCacheKey('pre', ['mid', { k: 'v' }])
    expect(key).toMatch(/^pre:[0-9a-f]{1,14}$/)
    expect(key).toBe(generateCacheKey('pre', ['mid', { k: 'v' }]))
  })

  it('多复杂参数以 | 连接后哈希（顺序敏感）', () => {
    const a = generateCacheKey('p', [{ a: 1 }, { b: 2 }])
    const b = generateCacheKey('p', [{ b: 2 }, { a: 1 }])
    expect(a).not.toBe(b)
  })
})

describe('T844 cache-key / generateQueryKey & generateSyncCacheKey', () => {
  it('generateQueryKey 基础结构 query-less 前缀透传', () => {
    expect(generateQueryKey('users', [{ page: 1 }])).toMatch(/^users:[0-9a-f]{1,14}$/)
    expect(generateQueryKey('users', ['simple'])).toBe('users:simple')
  })

  it('generateQueryKey 带 queryType 时后缀拼接', () => {
    const withType = generateQueryKey('orders', [{ page: 2 }], 'list')
    const base = generateQueryKey('orders', [{ page: 2 }])
    expect(withType).toBe(`${base}:list`)
    expect(generateQueryKey('orders', ['simple'], 'list')).toBe('orders:simple:list')
  })

  it('generateQueryKey 与 generateCacheKey 同 args 产出相同（queryType 省略时）', () => {
    expect(generateQueryKey('t', [{ a: 1 }])).toBe(generateCacheKey('t', [{ a: 1 }]))
    expect(generateQueryKey('t', [])).toBe(generateCacheKey('t', []))
  })

  it('generateQueryKey 键序无关', () => {
    expect(generateQueryKey('t', [{ a: 1, b: 2 }])).toBe(generateQueryKey('t', [{ b: 2, a: 1 }]))
  })

  it('generateSyncCacheKey 与 generateCacheKey 同构', () => {
    expect(generateSyncCacheKey('cache', [])).toBe('cache')
    expect(generateSyncCacheKey('cache', ['users'])).toBe('cache:users')
    expect(generateSyncCacheKey('sync-cache', [{ a: 1 }])).toBe(generateCacheKey('sync-cache', [{ a: 1 }]))
  })

  it('generateSyncCacheKey 键序无关', () => {
    expect(generateSyncCacheKey('t', [{ a: 1, b: 2 }])).toBe(generateSyncCacheKey('t', [{ b: 2, a: 1 }]))
  })
})

describe('T844 cache-key / CacheKeyBuilder', () => {
  it('构造需 prefix；build 空 parts 返回裸 prefix', () => {
    expect(new CacheKeyBuilder('p').build()).toBe('p')
  })

  it('链式 add 累积拼接（实例方法）', () => {
    const key = new CacheKeyBuilder('cache').add('a').add('b').add(42).build()
    expect(key).toBe('cache:a:b:42')
  })

  it('addMany(...parts) 展开累积（变参签名）', () => {
    expect(new CacheKeyBuilder('p').addMany('a', 'b', 'c').build()).toBe('p:a:b:c')
    expect(new CacheKeyBuilder('p').addMany().add('x').build()).toBe('p:x')
  })

  it('add/addMany/reset 均返回 this', () => {
    const b = new CacheKeyBuilder('p')
    expect(b.add('x')).toBe(b)
    expect(b.addMany('y')).toBe(b)
    expect(b.reset()).toBe(b)
  })

  it('reset 清空 parts 后从 prefix 重来', () => {
    const b = new CacheKeyBuilder('p').add('a').add('b')
    expect(b.build()).toBe('p:a:b')
    b.reset()
    expect(b.build()).toBe('p')
    expect(b.add('c').build()).toBe('p:c')
  })

  it('reset 后可链式继续累积', () => {
    const b = new CacheKeyBuilder('p').add('a')
    expect(b.reset().add('z').build()).toBe('p:z')
  })

  it('builder 与 generateCacheKey 产出同构', () => {
    expect(new CacheKeyBuilder('p').add('a').add('b').build()).toBe(generateCacheKey('p', ['a', 'b']))
  })

  it('add 复杂对象走哈希段且稳定', () => {
    const b = new CacheKeyBuilder('p')
    const key = b.add({ k: 1 }).build()
    expect(key).toMatch(/^p:[0-9a-f]{1,14}$/)
    expect(new CacheKeyBuilder('p').add({ k: 1 }).build()).toBe(key)
  })

  it('static create(prefix, ...args) 直接返回 key 字符串（非 builder）', () => {
    const key = CacheKeyBuilder.create('myp', 'x')
    expect(typeof key).toBe('string')
    expect(key).toBe('myp:x')
    expect(CacheKeyBuilder.create('myp', [{ k: 1 }])).toMatch(/^myp:[0-9a-f]{1,14}$/)
  })

  it('静态 create 空 args 返回裸 prefix', () => {
    expect(CacheKeyBuilder.create('only')).toBe('only')
  })
})
