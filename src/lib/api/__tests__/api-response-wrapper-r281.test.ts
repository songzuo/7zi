/**
 * R281-B —— `src/lib/api/api-response-wrapper.ts` 直测覆盖
 *
 * 契约来源：直接阅读生产源码 + 临时探针实测（探针已删除）。
 * 本文件只锁定**现状行为**，不修改任何生产代码。
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  success,
  error,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  tooManyRequests,
  internalError,
  serviceUnavailable,
  withApiHandler,
  isSuccessResponse,
  isErrorResponse,
  parseResponse,
} from '../api-response-wrapper'
import { ApiError, ApiErrorCode } from '../api-error'
import type { ApiErrorResponse, ApiSuccessResponse } from '../api-error'

const request = () => new Request('http://localhost/api/test')

describe('R281-B api-response-wrapper', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('success', () => {
    it('默认 200，body 含 success/data/timestamp', async () => {
      const res = success({ a: 1 })
      expect(res.status).toBe(200)
      const body = (await res.json()) as ApiSuccessResponse<{ a: number }>
      expect(body.success).toBe(true)
      expect(body.data).toEqual({ a: 1 })
      expect(typeof body.timestamp).toBe('string')
      expect(new Date(body.timestamp).toString()).not.toBe('Invalid Date')
    })

    it('meta 透传到 body', async () => {
      const res = success([1, 2, 3], { total: 3, page: 1, pageSize: 10, totalPages: 1 })
      const body = (await res.json()) as ApiSuccessResponse<number[]>
      expect(body.meta).toEqual({ total: 3, page: 1, pageSize: 10, totalPages: 1 })
    })

    it('未传 meta 时 body 不含 meta 键', async () => {
      const res = success('x')
      const body = (await res.json()) as Record<string, unknown>
      expect('meta' in body).toBe(false)
    })

    it('显式 status 生效', async () => {
      expect(success({ x: 1 }, undefined, { status: 201 }).status).toBe(201)
    })

    it('显式 requestId 同时进入 body 与 X-Request-ID 头', async () => {
      const res = success({ x: 1 }, undefined, { requestId: 'rid-9' })
      const body = (await res.json()) as ApiSuccessResponse<{ x: number }>
      expect(body.requestId).toBe('rid-9')
      expect(res.headers.get('X-Request-ID')).toBe('rid-9')
    })

    it('未传 requestId 时：body 不含 requestId，但响应头自动生成一个', async () => {
      const res = success('x')
      const body = (await res.json()) as ApiSuccessResponse<string>
      // 现状：success() 的 body.requestId 只取 options.requestId，未传时为 undefined
      expect(body.requestId).toBeUndefined()
      const headerId = res.headers.get('X-Request-ID')
      expect(headerId).toMatch(/^\d+-[a-z0-9]+$/)
    })

    it('Content-Type 为 application/json', async () => {
      expect(success('x').headers.get('Content-Type')).toBe('application/json')
    })
  })

  describe('error', () => {
    it('普通 Error → 500 / UNKNOWN_ERROR，detail 为堆栈', async () => {
      const res = error(new Error('boom'))
      expect(res.status).toBe(500)
      const body = (await res.json()) as ApiErrorResponse
      expect(body.code).toBe(ApiErrorCode.UNKNOWN_ERROR)
      expect(body.message).toBe('boom')
      expect(body.detail).toContain('boom')
    })

    it('非 Error 值 → 500 / UNKNOWN_ERROR，message 为 String(value)', async () => {
      const res = error(42)
      expect(res.status).toBe(500)
      const body = (await res.json()) as ApiErrorResponse
      expect(body.code).toBe(ApiErrorCode.UNKNOWN_ERROR)
      expect(body.message).toBe('42')
    })

    it('字符串错误同样被转成 Error 语义响应', async () => {
      const res = error('plain string')
      const body = (await res.json()) as ApiErrorResponse
      expect(body.message).toBe('plain string')
      expect(res.status).toBe(500)
    })

    it('ApiError 保留自身 code / statusCode / detail / errors', async () => {
      const apiError = new ApiError({
        code: ApiErrorCode.CONFLICT,
        message: 'conf',
        detail: '明细',
        errors: { f: ['required'] },
      })
      const res = error(apiError)
      expect(res.status).toBe(409)
      const body = (await res.json()) as ApiErrorResponse
      expect(body.code).toBe(ApiErrorCode.CONFLICT)
      expect(body.message).toBe('conf')
      expect(body.detail).toBe('明细')
      expect(body.errors).toEqual({ f: ['required'] })
    })

    it('options.status 覆盖 ApiError 自带状态码', async () => {
      const apiError = new ApiError({ code: ApiErrorCode.CONFLICT, message: 'conf' })
      expect(error(apiError, { status: 418 }).status).toBe(418)
    })

    it('options.requestId 同时进入 body 与响应头', async () => {
      const res = error(new Error('x'), { requestId: 'rid-err' })
      const body = (await res.json()) as ApiErrorResponse
      expect(body.requestId).toBe('rid-err')
      expect(res.headers.get('X-Request-ID')).toBe('rid-err')
    })

    it('ApiError 自带 requestId 时优先于自动生成', async () => {
      const apiError = new ApiError({
        code: ApiErrorCode.BAD_REQUEST,
        message: 'bad',
        requestId: 'api-err-rid',
      })
      const res = error(apiError)
      const body = (await res.json()) as ApiErrorResponse
      expect(body.requestId).toBe('api-err-rid')
      expect(res.headers.get('X-Request-ID')).toBe('api-err-rid')
    })

    it('requestId 为空字符串时按 falsy 处理，自动生成一个新的', async () => {
      const res = error(new Error('x'), { requestId: '' })
      const body = (await res.json()) as ApiErrorResponse
      // 现状：requestId 用 `||` 串联，空串会被跳过
      expect(body.requestId).toMatch(/^\d+-[a-z0-9]+$/)
      expect(res.headers.get('X-Request-ID')).toBe(body.requestId)
    })

    it('未传 requestId 时自动生成', async () => {
      const res = error(new Error('x'))
      const body = (await res.json()) as ApiErrorResponse
      expect(body.requestId).toMatch(/^\d+-[a-z0-9]+$/)
      expect(res.headers.get('X-Request-ID')).toBe(body.requestId)
    })

    it('development 环境返回 stack 字段', async () => {
      vi.stubEnv('NODE_ENV', 'development')
      try {
        const res = error(new Error('boom'))
        const body = (await res.json()) as ApiErrorResponse
        expect(typeof body.stack).toBe('string')
        expect(body.stack).toContain('boom')
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('非 development 环境不返回 stack 字段', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      try {
        const res = error(new Error('boom'))
        const body = (await res.json()) as ApiErrorResponse
        expect(body.stack).toBeUndefined()
      } finally {
        vi.unstubAllEnvs()
      }
    })
  })

  describe('语义化错误快捷函数', () => {
    const cases = [
      ['badRequest', badRequest, 400, ApiErrorCode.BAD_REQUEST, '请求参数错误'],
      ['unauthorized', unauthorized, 401, ApiErrorCode.UNAUTHORIZED, '未授权，请登录'],
      ['forbidden', forbidden, 403, ApiErrorCode.FORBIDDEN, '没有权限执行此操作'],
      ['notFound', notFound, 404, ApiErrorCode.NOT_FOUND, '请求的资源不存在'],
      ['conflict', conflict, 409, ApiErrorCode.CONFLICT, '资源冲突'],
      ['tooManyRequests', tooManyRequests, 429, ApiErrorCode.TOO_MANY_REQUESTS, '请求过于频繁，请稍后再试'],
      ['internalError', internalError, 500, ApiErrorCode.INTERNAL_SERVER_ERROR, '服务器内部错误'],
      ['serviceUnavailable', serviceUnavailable, 503, ApiErrorCode.SERVICE_UNAVAILABLE, '服务暂时不可用'],
    ] as const

    for (const [name, fn, status, code, message] of cases) {
      it(`${name} 返回 ${status} 且 code/message 正确`, async () => {
        const res = fn()
        expect(res.status).toBe(status)
        const body = (await res.json()) as ApiErrorResponse
        expect(body.code).toBe(code)
        expect(body.message).toBe(message)
      })
    }

    it('badRequest 支持自定义消息与字段级 errors', async () => {
      const res = badRequest('参数不对', { name: ['必填'], age: ['必须为数字'] })
      const body = (await res.json()) as ApiErrorResponse
      expect(res.status).toBe(400)
      expect(body.message).toBe('参数不对')
      expect(body.errors).toEqual({ name: ['必填'], age: ['必须为数字'] })
    })

    it('各快捷函数接受 requestId 并写入 body 与响应头', async () => {
      const res = notFound('没了', { requestId: 'rid-404' })
      const body = (await res.json()) as ApiErrorResponse
      expect(body.requestId).toBe('rid-404')
      expect(res.headers.get('X-Request-ID')).toBe('rid-404')
    })
  })

  describe('withApiHandler', () => {
    it('成功时透传响应并补齐 X-Request-ID', async () => {
      const handler = withApiHandler(async () => success({ ok: 1 }))
      const res = await handler(request())
      expect(res.status).toBe(200)
      expect(res.headers.get('X-Request-ID')).toMatch(/^\d+-[a-z0-9]+$/)
    })

    it('响应未带 X-Request-ID 时补一个', async () => {
      const handler = withApiHandler(async () => new Response('x') as never)
      const res = await handler(request())
      expect(res.headers.get('X-Request-ID')).toMatch(/^\d+-[a-z0-9]+$/)
    })

    it('响应已带 X-Request-ID 时不覆盖', async () => {
      const handler = withApiHandler(
        async () => new Response('x', { headers: { 'X-Request-ID': 'preset' } }) as never
      )
      const res = await handler(request())
      expect(res.headers.get('X-Request-ID')).toBe('preset')
    })

    it('handler 抛错时转成 500 错误响应', async () => {
      const handler = withApiHandler(async () => {
        throw new Error('kaput')
      })
      const res = await handler(request())
      expect(res.status).toBe(500)
      const body = (await res.json()) as ApiErrorResponse
      expect(body.code).toBe(ApiErrorCode.UNKNOWN_ERROR)
      expect(body.message).toBe('kaput')
      expect(body.requestId).toMatch(/^\d+-[a-z0-9]+$/)
    })

    it('handler 抛 ApiError 时保留其状态码', async () => {
      const handler = withApiHandler(async () => {
        throw new ApiError({ code: ApiErrorCode.NOT_FOUND, message: '不存在' })
      })
      const res = await handler(request())
      expect(res.status).toBe(404)
      const body = (await res.json()) as ApiErrorResponse
      expect(body.code).toBe(ApiErrorCode.NOT_FOUND)
    })
  })

  describe('类型守卫', () => {
    it('isSuccessResponse 对 success:true 为真', () => {
      expect(isSuccessResponse({ success: true, data: 1, timestamp: 'x' })).toBe(true)
    })

    it('isSuccessResponse 对错误响应为假', () => {
      expect(
        isSuccessResponse({ code: ApiErrorCode.NOT_FOUND, message: 'm', timestamp: 'x' } as never)
      ).toBe(false)
    })

    it('isErrorResponse 与 isSuccessResponse 互斥', () => {
      const err = { code: ApiErrorCode.NOT_FOUND, message: 'm', timestamp: 'x' } as never
      expect(isErrorResponse(err)).toBe(true)
      expect(isErrorResponse({ success: true, data: 1, timestamp: 'x' })).toBe(false)
    })
  })

  describe('parseResponse', () => {
    it('成功响应返回 data', async () => {
      const res = new Response(JSON.stringify({ success: true, data: { z: 9 } }))
      await expect(parseResponse(res)).resolves.toEqual({ z: 9 })
    })

    it('失败响应抛出 ApiError，带 code/message/statusCode', async () => {
      const res = new Response(
        JSON.stringify({ code: ApiErrorCode.NOT_FOUND, message: 'no', timestamp: 'x' })
      )
      const err = (await parseResponse(res).catch(e => e)) as ApiError
      expect(err).toBeInstanceOf(ApiError)
      expect(err.code).toBe(ApiErrorCode.NOT_FOUND)
      expect(err.message).toBe('no')
      expect(err.statusCode).toBe(404)
    })

    it('非 JSON 响应抛 SyntaxError', async () => {
      const res = new Response('notjson')
      const err = (await parseResponse(res).catch(e => e)) as Error
      expect(err).toBeInstanceOf(SyntaxError)
    })
  })
})
