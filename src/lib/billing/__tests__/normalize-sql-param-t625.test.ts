/**
 * T625 — billing SQL 参数归一化回归测试
 *
 * 背景（见 service.ts 注释）：better-sqlite3 只接受 number/string/bigint/
 * buffer/null，直接绑定 boolean/undefined/Date 会抛 TypeError。
 * 现有 billing-service*.test.ts 经 FakeDB 间接覆盖了 checkUsageLimit 等
 * 业务路径，但导出的纯函数 normalizeSqlParam(s) 本身零直测 —— 若有人
 * 改动映射规则（如 boolean→'true' 字符串、undefined 透传），单测不会报警，
 * 真库上才会爆。本文件只补直测，不改任何业务逻辑。
 */
import { describe, it, expect } from 'vitest'
import { normalizeSqlParam, normalizeSqlParams } from '../service'

describe('normalizeSqlParam (T625)', () => {
  it('undefined → null（SQL NULL），而不是透传', () => {
    expect(normalizeSqlParam(undefined)).toBeNull()
  })

  it('boolean → 1 / 0（SQLite 布尔存储约定）', () => {
    expect(normalizeSqlParam(true)).toBe(1)
    expect(normalizeSqlParam(false)).toBe(0)
  })

  it('Date → ISO 字符串', () => {
    const d = new Date('2026-01-02T03:04:05.000Z')
    expect(normalizeSqlParam(d)).toBe('2026-01-02T03:04:05.000Z')
  })

  it('合法绑定类型原样透传：number/string/null/bigint 不变', () => {
    expect(normalizeSqlParam(42)).toBe(42)
    expect(normalizeSqlParam(0)).toBe(0)
    expect(normalizeSqlParam('tenant_1')).toBe('tenant_1')
    expect(normalizeSqlParam('')).toBe('')
    expect(normalizeSqlParam(null)).toBeNull()
    expect(normalizeSqlParam(9007199254740993n)).toBe(9007199254740993n)
  })

  it('结果全是 SQLite 可绑定类型（回归：防 bool/Date 漏网）', () => {
    const bindable = (v: unknown) =>
      v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint'
    for (const v of [undefined, true, false, new Date(), 1, 'x', null]) {
      expect(bindable(normalizeSqlParam(v))).toBe(true)
    }
  })
})

describe('normalizeSqlParams (T625)', () => {
  it('undefined 入参 → undefined（不伪造空数组，调用方靠它判无参数）', () => {
    expect(normalizeSqlParams(undefined)).toBeUndefined()
    expect(normalizeSqlParams()).toBeUndefined()
  })

  it('空数组 → 空数组', () => {
    expect(normalizeSqlParams([])).toEqual([])
  })

  it('混合参数逐项归一化且顺序不变', () => {
    const d = new Date('2026-12-09T00:00:00.000Z')
    expect(normalizeSqlParams([true, undefined, d, 'a', 7, null, false])).toEqual([
      1,
      null,
      '2026-12-09T00:00:00.000Z',
      'a',
      7,
      null,
      0,
    ])
  })
})
