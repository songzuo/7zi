/**
 * readJsonBody 契约测试（R323-C）
 *
 * 覆盖：
 * - 非法 JSON → invalid-json（调用方应返回 400）
 * - null / 数组 / 标量 body → invalid-body（调用方应返回 400）
 * - 正常对象 body → ok
 * - allowArray 选项 → 数组视为合法
 */

import { describe, it, expect } from 'vitest'
import { readJsonBody } from '../read-json-body'

function req(body: string): Request {
  return new Request('http://localhost/api/test', {
    method: 'POST',
    body,
  })
}

describe('readJsonBody（R323-C）', () => {
  it('正常对象 body 应返回 ok', async () => {
    const result = await readJsonBody<{ a: number }>(req(JSON.stringify({ a: 1 })))

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.a).toBe(1)
    }
  })

  it('非法 JSON 应返回 invalid-json', async () => {
    const result = await readJsonBody(req('not-json'))

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('invalid-json')
    }
  })

  it('空 body 应返回 invalid-json', async () => {
    const result = await readJsonBody(req(''))

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('invalid-json')
    }
  })

  it('null body 应返回 invalid-body', async () => {
    const result = await readJsonBody(req('null'))

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('invalid-body')
    }
  })

  it('数组 body 应返回 invalid-body', async () => {
    const result = await readJsonBody(req('[1,2,3]'))

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('invalid-body')
    }
  })

  it('标量 body 应返回 invalid-body', async () => {
    for (const raw of ['"hello"', '123', 'true']) {
      const result = await readJsonBody(req(raw))

      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('invalid-body')
      }
    }
  })

  it('allowArray 时数组 body 应返回 ok', async () => {
    const result = await readJsonBody<unknown[]>(req('[1,2,3]'), { allowArray: true })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data).toEqual([1, 2, 3])
    }
  })

  it('allowEmpty 时空 body 应返回默认值', async () => {
    const result = await readJsonBody(req(''), { allowEmpty: true, emptyValue: { x: 1 } })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data).toEqual({ x: 1 })
    }
  })
})
