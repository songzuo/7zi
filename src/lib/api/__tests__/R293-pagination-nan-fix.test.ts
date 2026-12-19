/**
 * R293-B 回归测试：parsePaginationParams 的 NaN 缺陷修复。
 *
 * 统一语义基准：src/lib/api/pagination.ts（parseBoundedIntParam）。
 * 核心断言：返回值永远是有限数字，绝不为 NaN。
 */

import { describe, expect, it } from 'vitest'

import { parsePaginationParams } from '../utils'

/** 每次解析后统一断言「有限数字」。 */
function expectFinite(result: { page: number; per_page: number }): void {
  expect(Number.isFinite(result.page)).toBe(true)
  expect(Number.isFinite(result.per_page)).toBe(true)
  expect(result.page).not.toBeNaN()
  expect(result.per_page).not.toBeNaN()
}

describe('R293-B parsePaginationParams — page 语义', () => {
  it('page 缺失 -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=0 -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=0'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=-1 -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=-1'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=abc -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=abc'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=1.5.2 -> 1（非法）', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=1.5.2'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=NaN -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=NaN'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=Infinity -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=Infinity'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page= 空串 -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?page='))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page= 纯空白 -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=%20%20'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=10abc -> 1（尾随垃圾按非法处理，不再是 10）', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=10abc'))
    expect(r.page).toBe(1)
    expectFinite(r)
  })

  it('page=3.9 -> 3（向零截断）', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=3.9'))
    expect(r.page).toBe(3)
    expectFinite(r)
  })

  it('page 超上限 -> 钳制到 100000', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=999999999'))
    expect(r.page).toBe(100_000)
    expectFinite(r)
  })
})

describe('R293-B parsePaginationParams — per_page 语义', () => {
  it('per_page 缺失 -> defaultPerPage(20)', () => {
    const r = parsePaginationParams(new URL('http://x/api'))
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('per_page=0 -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=0'))
    expect(r.per_page).toBe(1)
    expectFinite(r)
  })

  it('per_page=-5 -> 1', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=-5'))
    expect(r.per_page).toBe(1)
    expectFinite(r)
  })

  it('per_page=abc -> defaultPerPage', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=abc'))
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('per_page=10abc -> defaultPerPage', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=10abc'))
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('per_page=NaN -> defaultPerPage', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=NaN'))
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('per_page= 空串 -> defaultPerPage', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page='))
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('per_page=999 -> 钳制到 maxPerPage(100)', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=999'))
    expect(r.per_page).toBe(100)
    expectFinite(r)
  })

  it('per_page=999 且 maxPerPage=50 -> 50', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=999'), 20, 50)
    expect(r.per_page).toBe(50)
    expectFinite(r)
  })

  it('per_page=3.9 -> 3（向零截断）', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=3.9'))
    expect(r.per_page).toBe(3)
    expectFinite(r)
  })
})

describe('R293-B parsePaginationParams — 参数防御与组合', () => {
  it('显式 defaultPerPage=30 时缺省返回 30', () => {
    const r = parsePaginationParams(new URL('http://x/api'), 30)
    expect(r).toEqual({ page: 1, per_page: 30 })
    expectFinite(r)
  })

  it('非法 defaultPerPage=NaN -> 回退 20', () => {
    const r = parsePaginationParams(new URL('http://x/api'), Number.NaN)
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('非法 defaultPerPage=0 -> 回退 20', () => {
    const r = parsePaginationParams(new URL('http://x/api'), 0)
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('非法 defaultPerPage=-1 -> 回退 20', () => {
    const r = parsePaginationParams(new URL('http://x/api'), -1)
    expect(r.per_page).toBe(20)
    expectFinite(r)
  })

  it('非法 maxPerPage=NaN -> 回退 100', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=999'), 20, Number.NaN)
    expect(r.per_page).toBe(100)
    expectFinite(r)
  })

  it('非法 maxPerPage=0 -> 回退 100', () => {
    const r = parsePaginationParams(new URL('http://x/api?per_page=999'), 20, 0)
    expect(r.per_page).toBe(100)
    expectFinite(r)
  })

  it('page 与 per_page 同时非法 -> { page: 1, per_page: 20 }', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=abc&per_page=xyz'))
    expect(r).toEqual({ page: 1, per_page: 20 })
    expectFinite(r)
  })

  it('maxPerPage=1 -> per_page 恒为 1', () => {
    const urls = [
      'http://x/api',
      'http://x/api?per_page=50',
      'http://x/api?per_page=abc',
      'http://x/api?per_page=0',
    ]
    for (const u of urls) {
      const r = parsePaginationParams(new URL(u), 20, 1)
      expect(r.per_page).toBe(1)
      expectFinite(r)
    }
  })

  it('合法值原样返回且保持有限', () => {
    const r = parsePaginationParams(new URL('http://x/api?page=3&per_page=15'))
    expect(r).toEqual({ page: 3, per_page: 15 })
    expectFinite(r)
  })
})
