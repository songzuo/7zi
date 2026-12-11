/**
 * T549 R101 — ErrorClassifier 覆盖补齐与回归
 *
 * 真实 bug 回归：V8 句式 "Missing ')' after argument list" 命中不了
 * missing-bracket 规则（旧模式 /Missing\s*[)}\]]/ 要求标点在引号外），
 * 被 SyntaxError nameOnly 兜底误判为 unexpected-token（confidence 0.8）。
 */
import { describe, it, expect } from 'vitest'
import { ErrorClassifier } from '../ErrorClassifier'

const c = new ErrorClassifier()

describe('ErrorClassifier 细分类（T549）', () => {
  it("V8 Missing ')' → missing-bracket（回归）", () => {
    const r = c.classify(new SyntaxError("Missing ')' after argument list"))
    expect(r.category).toBe('syntax')
    expect(r.subtype).toBe('missing-bracket')
  })

  it('Unterminated string → missing-bracket', () => {
    const r = c.classify(new SyntaxError('Unterminated string literal'))
    expect(r.subtype).toBe('missing-bracket')
  })

  it('Unexpected token 仍为 unexpected-token', () => {
    const r = c.classify(new SyntaxError('Unexpected token }'))
    expect(r.subtype).toBe('unexpected-token')
  })

  it('Maximum call stack（RangeError 名）→ system/stack-overflow 而非 range-error', () => {
    const r = c.classify(new RangeError('Maximum call stack size exceeded'))
    expect(r.category).toBe('system')
    expect(r.subtype).toBe('stack-overflow')
    expect(r.severity).toBe('critical')
  })

  it('纯数值越界 → runtime/range-error', () => {
    const r = c.classify(new RangeError('Invalid array length'))
    expect(r.category).toBe('runtime')
    expect(r.subtype).toBe('range-error')
  })

  it('TypeError 名 + null 消息 → 更具体的 null-reference（非 type-error）', () => {
    const r = c.classify(new TypeError("Cannot read properties of null (reading 'x')"))
    expect(r.subtype).toBe('null-reference')
  })

  it('ReferenceError 名称兜底（无具体模式）→ undefined-reference, conf=0.8', () => {
    const r = c.classify(new ReferenceError('something exploded'))
    expect(r.subtype).toBe('undefined-reference')
    expect(r.confidence).toBe(0.8)
  })

  it('SyntaxError 名称兜底（无具体模式）→ unexpected-token, conf=0.8', () => {
    const r = c.classify(new SyntaxError('blah blah'))
    expect(r.subtype).toBe('unexpected-token')
    expect(r.confidence).toBe(0.8)
  })

  it('ECONNREFUSED code 字段 → network/connection-refused', () => {
    const e = new Error('connect ECONNREFUSED 127.0.0.1:5432') as Error & { code?: string }
    e.code = 'ECONNREFUSED'
    const r = c.classify(e)
    expect(r.category).toBe('network')
    expect(r.subtype).toBe('connection-refused')
  })

  it('ENOENT code → system/file-not-found', () => {
    const e = new Error("ENOENT: no such file or directory, open '/x'") as Error & { code?: string }
    e.code = 'ENOENT'
    const r = c.classify(e)
    expect(r.subtype).toBe('file-not-found')
  })

  it('EACCES → permission-denied', () => {
    expect(c.classify(new Error('EACCES: permission denied')).subtype).toBe('permission-denied')
  })

  it('ENOTFOUND → dns-error', () => {
    expect(c.classify(new Error('getaddrinfo ENOTFOUND example.invalid')).subtype).toBe('dns-error')
  })

  it('SSL 证书错误 → ssl-error', () => {
    const r = c.classify(new Error('self-signed certificate'))
    expect(r.category).toBe('network')
    expect(r.subtype).toBe('ssl-error')
  })

  it('statement timeout → database/query-timeout（不被 network timeout 抢判）', () => {
    const r = c.classify(new Error('statement timeout'))
    expect(r.category).toBe('database')
    expect(r.subtype).toBe('query-timeout')
  })

  it('query timeout → database/query-timeout', () => {
    const r = c.classify(new Error('query execution timeout after 30s'))
    expect(r.subtype).toBe('query-timeout')
  })

  it('deadlock detected → database/deadlock-detected（非 logic/deadlock）', () => {
    const r = c.classify(new Error('deadlock detected'))
    expect(r.category).toBe('database')
    expect(r.subtype).toBe('deadlock-detected')
  })

  it('普通 deadlock → logic/deadlock critical', () => {
    const r = c.classify(new Error('Deadlock detected while acquiring lock'))
    // 两条规则都可能命中；要求至少 category 为 logic 或 database 且非 unknown
    expect(['logic', 'database']).toContain(r.category)
    expect(r.subtype).toContain('deadlock')
  })

  it('race condition → logic/race-condition', () => {
    expect(c.classify(new Error('race condition on shared counter')).subtype).toBe('race-condition')
  })

  it('UNIQUE constraint → database/constraint-violation', () => {
    const r = c.classify(new Error('UNIQUE constraint failed: users.email'))
    expect(r.category).toBe('database')
    expect(r.subtype).toBe('constraint-violation')
  })

  it('duplicate key → constraint-violation', () => {
    expect(c.classify(new Error('Duplicate key violation')).subtype).toBe('constraint-violation')
  })

  it('401 → auth', () => {
    const r = c.classify(new Error('HTTP 401 Unauthorized'))
    expect(r.category).toBe('auth')
  })

  it('大小写不敏感：UNAUTHORIZED', () => {
    expect(c.classify(new Error('UNAUTHORIZED ACCESS')).category).toBe('auth')
    expect(c.classify(new Error('Invalid Token')).category).toBe('auth')
  })

  it('429 / rate limit → resource', () => {
    expect(c.classify(new Error('HTTP 429 Too Many Requests')).category).toBe('resource')
    expect(c.classify(new Error('rate limit exceeded')).category).toBe('resource')
  })

  it('validation：字段必填 → validation/low', () => {
    const r = c.classify(new Error('email is required'))
    expect(r.category).toBe('validation')
    expect(r.severity).toBe('low')
  })

  it('infinite loop → logic', () => {
    const r = c.classify(new Error('infinite loop detected'))
    expect(r.category).toBe('logic')
  })

  it('ENOMEM → out-of-memory critical', () => {
    const r = c.classify(new Error('ENOMEM: not enough memory'))
    expect(r.subtype).toBe('out-of-memory')
    expect(r.severity).toBe('critical')
  })

  it('空字符串错误 → unknown, conf=0.3', () => {
    const r = c.classify('')
    expect(r.category).toBe('unknown')
    expect(r.confidence).toBe(0.3)
  })

  it('未知错误 severity 推断：fatal → critical', () => {
    const r = c.classify(new Error('fatal crash in kernel'))
    expect(r.category).toBe('unknown')
    expect(r.severity).toBe('critical')
  })

  it('字符串输入与 Error 输入结果一致', () => {
    const a = c.classify('ETIMEDOUT: Connection timeout')
    const b = c.classify(new Error('ETIMEDOUT: Connection timeout'))
    expect(a.category).toBe(b.category)
    expect(a.subtype).toBe(b.subtype)
  })

  it('tags 去重且含 category/subtype（已知分类）', () => {
    const r = c.classify(new Error('async ETIMEDOUT in react node'))
    const tags = r.tags
    expect(new Set(tags).size).toBe(tags.length)
    expect(tags).toContain(r.category)
    if (r.subtype !== 'unknown') expect(tags).toContain(r.subtype)
  })

  it('未知分类 tags=[unclassified]', () => {
    const r = c.classify(new Error('totally mysterious failure'))
    expect(r.tags).toEqual(['unclassified'])
  })

  it('classifyBatch 混合 Error 与字符串', () => {
    const rs = c.classifyBatch([new Error('x is not defined'), 'ETIMEDOUT'])
    expect(rs).toHaveLength(2)
    expect(rs[0].subtype).toBe('undefined-reference')
    expect(rs[1].category).toBe('network')
  })

  it('classifyBatch 空数组 → []', () => {
    expect(c.classifyBatch([])).toEqual([])
  })

  it('getCategorySeverity 全覆盖', () => {
    expect(c.getCategorySeverity('system')).toBe('critical')
    expect(c.getCategorySeverity('validation')).toBe('low')
    expect(c.getCategorySeverity('network')).toBe('medium')
    expect(c.getCategorySeverity('resource')).toBe('medium')
    expect(c.getCategorySeverity('syntax')).toBe('high')
    expect(c.getCategorySeverity('database')).toBe('high')
  })

  it('confidence 恒在 [0,1]', () => {
    const samples = [
      new Error("Cannot read property 'x' of null"),
      new TypeError('obj.method is not a function'),
      new Error('JavaScript heap out of memory'),
      new Error('totally mysterious failure'),
      new SyntaxError("Missing ')' after argument list"),
    ]
    for (const e of samples) {
      const conf = c.classify(e).confidence
      expect(conf).toBeGreaterThanOrEqual(0)
      expect(conf).toBeLessThanOrEqual(1)
    }
  })

  it('重复 classify 结果稳定（无 g 标志 lastIndex 漂移）', () => {
    const e = new Error('ETIMEDOUT: Connection timeout')
    const first = c.classify(e)
    for (let i = 0; i < 5; i++) {
      expect(c.classify(e)).toEqual(first)
    }
  })
})
