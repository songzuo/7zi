/**
 * R324-A 单测：`src/lib/api/read-json-body.ts` 公共 helper。
 *
 * 覆盖：正常对象 / 空 body / 语法非法 / null / 数字 / 数组 / allowArray /
 *       allowEmpty / 仅实现 json() 的 mock / text() 抛错。
 */

import { describe, it, expect } from 'vitest'
import {
  readJsonBody,
  INVALID_JSON_MESSAGE,
  INVALID_BODY_MESSAGE,
  type ReadJsonBodyResult,
} from '../read-json-body'

/** 构造一个只有 text() 的请求对象（最常见路径） */
function textRequest(raw: string): Request {
  return {
    text: async () => raw,
  } as unknown as Request
}

/** 构造一个只有 json() 的请求对象（兼容 mock） */
function jsonOnlyRequest(value: unknown): Request {
  return {
    json: async () => value,
  } as unknown as Request
}

describe('readJsonBody', () => {
  describe('正常路径', () => {
    it('正常对象 → ok:true，data 为解析结果', async () => {
      const result = await readJsonBody(textRequest('{"a":1,"b":"x"}'))

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual({ a: 1, b: 'x' })
    })

    it('正常对象 → ok:true，空对象也合法', async () => {
      const result = await readJsonBody(textRequest('{}'))

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual({})
    })

    it('支持泛型类型标注，data 保持原样', async () => {
      const result = await readJsonBody<{ id: string }>(textRequest('{"id":"wf_1"}'))

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data.id).toBe('wf_1')
    })
  })

  describe('非法 JSON', () => {
    it('语法非法 → invalid-json', async () => {
      const result = await readJsonBody(textRequest('not-json'))

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })

    it('截断的 JSON → invalid-json', async () => {
      const result = await readJsonBody(textRequest('{"a":'))

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })

    it('空 body（无空白）→ invalid-json', async () => {
      const result = await readJsonBody(textRequest(''))

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })

    it('只有空白的 body → invalid-json', async () => {
      const result = await readJsonBody(textRequest('   \n\t  '))

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })
  })

  describe('合法 JSON 但不是对象', () => {
    it('null → invalid-body', async () => {
      const result = await readJsonBody(textRequest('null'))

      expect(result).toEqual({ ok: false, reason: 'invalid-body' })
    })

    it('数字 → invalid-body', async () => {
      const result = await readJsonBody(textRequest('123'))

      expect(result).toEqual({ ok: false, reason: 'invalid-body' })
    })

    it('字符串 → invalid-body', async () => {
      const result = await readJsonBody(textRequest('"hello"'))

      expect(result).toEqual({ ok: false, reason: 'invalid-body' })
    })

    it('布尔 → invalid-body', async () => {
      const result = await readJsonBody(textRequest('true'))

      expect(result).toEqual({ ok: false, reason: 'invalid-body' })
    })

    it('数组 → invalid-body（默认不放开）', async () => {
      const result = await readJsonBody(textRequest('[1,2,3]'))

      expect(result).toEqual({ ok: false, reason: 'invalid-body' })
    })
  })

  describe('allowArray', () => {
    it('数组 + allowArray:true → ok:true，data 为数组', async () => {
      const result = await readJsonBody(textRequest('[1,2,3]'), { allowArray: true })

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual([1, 2, 3])
    })

    it('数组 + allowArray:true + 空数组 → ok:true', async () => {
      const result = await readJsonBody(textRequest('[]'), { allowArray: true })

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual([])
    })

    it('allowArray 不影响 null / 标量（仍为 invalid-body）', async () => {
      expect(await readJsonBody(textRequest('null'), { allowArray: true })).toEqual({
        ok: false,
        reason: 'invalid-body',
      })
      expect(await readJsonBody(textRequest('7'), { allowArray: true })).toEqual({
        ok: false,
        reason: 'invalid-body',
      })
    })
  })

  describe('allowEmpty', () => {
    it('空 body + allowEmpty:true → ok:true，data 为 {}', async () => {
      const result = await readJsonBody(textRequest(''), { allowEmpty: true })

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual({})
    })

    it('空 body + allowEmpty:true + emptyValue → ok:true，返回默认值', async () => {
      const result = await readJsonBody(textRequest(''), {
        allowEmpty: true,
        emptyValue: { userId: 'system' },
      })

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual({ userId: 'system' })
    })

    it('空白 body + allowEmpty:true → ok:true', async () => {
      const result = await readJsonBody(textRequest('  '), { allowEmpty: true })

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual({})
    })

    it('allowEmpty 不影响语法非法的 body（仍为 invalid-json）', async () => {
      expect(await readJsonBody(textRequest('not-json'), { allowEmpty: true })).toEqual({
        ok: false,
        reason: 'invalid-json',
      })
    })
  })

  describe('仅实现 json() 的 mock 请求对象', () => {
    it('json() 返回对象 → ok:true', async () => {
      const result = await readJsonBody(jsonOnlyRequest({ a: 1 }))

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual({ a: 1 })
    })

    it('json() 返回数组 → invalid-body（默认）', async () => {
      const result = await readJsonBody(jsonOnlyRequest([1, 2]))

      expect(result).toEqual({ ok: false, reason: 'invalid-body' })
    })

    it('json() 返回数组 + allowArray:true → ok:true', async () => {
      const result = await readJsonBody(jsonOnlyRequest([1, 2]), { allowArray: true })

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual([1, 2])
    })

    it('json() 返回 null → invalid-body', async () => {
      const result = await readJsonBody(jsonOnlyRequest(null))

      expect(result).toEqual({ ok: false, reason: 'invalid-body' })
    })

    it('json() 抛错 → invalid-json', async () => {
      const request = {
        json: async () => {
          throw new SyntaxError('Unexpected token')
        },
      } as unknown as Request

      const result = await readJsonBody(request)

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })
  })

  describe('text() 抛错', () => {
    it('text() 抛错 → invalid-json', async () => {
      const request = {
        text: async () => {
          throw new Error('stream already consumed')
        },
      } as unknown as Request

      const result = await readJsonBody(request)

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })

    it('text() 抛错 + allowEmpty:true → 仍为 invalid-json', async () => {
      const request = {
        text: async () => {
          throw new Error('stream already consumed')
        },
      } as unknown as Request

      const result = await readJsonBody(request, { allowEmpty: true })

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })
  })

  describe('常量与类型', () => {
    it('导出的错误文案常量稳定', () => {
      expect(INVALID_JSON_MESSAGE).toBe('Invalid JSON body')
      expect(INVALID_BODY_MESSAGE).toBe('Invalid request body')
    })

    it('结果类型可窄化区分失败原因', () => {
      const results: ReadJsonBodyResult[] = [
        { ok: false, reason: 'invalid-json' },
        { ok: false, reason: 'invalid-body' },
      ]

      expect(results.every((r) => r.ok === false)).toBe(true)
    })

    it('真实 Request 对象（body 为非法 JSON）→ invalid-json', async () => {
      const request = new Request('http://localhost/api/x', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json',
      })

      const result = await readJsonBody(request)

      expect(result).toEqual({ ok: false, reason: 'invalid-json' })
    })

    it('真实 Request 对象（body 为正常 JSON）→ ok:true', async () => {
      const request = new Request('http://localhost/api/x', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"a":1}',
      })

      const result = await readJsonBody(request)

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.data).toEqual({ a: 1 })
    })
  })
})
