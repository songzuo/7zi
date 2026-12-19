import { describe, it, expect, vi } from 'vitest'
import { NextResponse } from 'next/server'
import {
  validateEmail, validatePasswordStrength, createSuccessResponse,
  createPaginatedSuccessResponse, parsePaginationParams,
  createSimpleSuccessResponse, createErrorResponse,
  setAuthCookies, clearAuthCookies,
} from '../utils'

describe('T553 api/utils validateEmail', () => {
  it('正常: 合法邮箱', () => expect(validateEmail('a.b@example.com')).toBe(true))
  it('边界: 空串不合法', () => expect(validateEmail('')).toBe(false))
  it('异常: 缺@或缺域名点不合法', () => {
    expect(validateEmail('no-at.com')).toBe(false)
    expect(validateEmail('a@nodot')).toBe(false)
    expect(validateEmail('a b@c.d')).toBe(false)
  })
})

describe('T553 api/utils validatePasswordStrength', () => {
  it('正常: 强密码无错误', () => {
    const r = validatePasswordStrength('Abcdef12')
    expect(r.isValid).toBe(true); expect(r.errors).toEqual([])
  })
  it('异常: 空密码报全部4类错误', () => expect(validatePasswordStrength('').errors).toHaveLength(4))
  it('边界: 恰好8位但缺大写仅报1错', () => {
    const r = validatePasswordStrength('abcd1234')
    expect(r.errors).toHaveLength(1); expect(r.errors[0]).toMatch(/uppercase/)
  })
  it('边界: 7位才差长度', () => {
    const r = validatePasswordStrength('Abc1234')
    expect(r.errors).toEqual(['Password must be at least 8 characters long'])
  })
})

describe('T553 api/utils responses', () => {
  it('正常: createSuccessResponse 默认200带success/data/timestamp', async () => {
    const res = createSuccessResponse({ id: 1 })
    expect(res.status).toBe(200)
    const b = await res.json()
    expect(b.success).toBe(true); expect(b.data).toEqual({ id: 1 }); expect(typeof b.timestamp).toBe('string')
  })
  it('正常: 自定义状态码透传', () => expect(createSuccessResponse({}, 201).status).toBe(201))
  it('边界: 分页 total_pages 自动 ceil 计算', async () => {
    const res = createPaginatedSuccessResponse([1, 2], { page: 1, per_page: 2, total: 5 })
    const b = await res.json()
    expect(b.data.pagination.total_pages).toBe(3); expect(b.data.items).toEqual([1, 2])
  })
  it('边界: 分页显式 total_pages 优先', async () => {
    const res = createPaginatedSuccessResponse([], { page: 1, per_page: 10, total: 0, total_pages: 9 })
    expect((await res.json()).data.pagination.total_pages).toBe(9)
  })
  it('简单成功响应无data字段', async () => {
    const b = await createSimpleSuccessResponse(201).json()
    expect(b.success).toBe(true); expect(b).not.toHaveProperty('data')
  })
  it('异常: createErrorResponse 字符串错误', async () => {
    const res = createErrorResponse('boom', 422)
    const b = await res.json()
    expect(res.status).toBe(422); expect(b.error.message).toBe('boom')
  })
  it('异常: createErrorResponse Error对象取message', async () => {
    expect((await createErrorResponse(new Error('db down')).json()).error.message).toBe('db down')
  })
  it('异常: createErrorResponse 普通对象message=Unknown error 且带code', async () => {
    const b = await createErrorResponse({ code: 'E_X' }).json()
    expect(b.error.message).toBe('Unknown error'); expect(b.error.code).toBe('E_X')
  })
})

describe('T553 api/utils parsePaginationParams', () => {
  it('正常: 解析 page/per_page', () => {
    expect(parsePaginationParams(new URL('http://x/?page=3&per_page=15'))).toEqual({ page: 3, per_page: 15 })
  })
  it('边界: 缺省 page=1 per_page=20', () => {
    expect(parsePaginationParams(new URL('http://x/'))).toEqual({ page: 1, per_page: 20 })
  })
  it('边界: per_page 超上限被 clamp 到100', () => {
    expect(parsePaginationParams(new URL('http://x/?per_page=9999')).per_page).toBe(100)
  })
  it('异常: page=0 被 clamp 到1', () => {
    expect(parsePaginationParams(new URL('http://x/?page=0')).page).toBe(1)
  })
  it('异常: 非数字 per_page 回退默认值(R293-B：NaN 缺陷已修复，非法值回退默认值)', () => {
    // R293-B：NaN 缺陷已修复，非法值回退默认值（统一语义基准 src/lib/api/pagination.ts）
    expect(parsePaginationParams(new URL('http://x/?per_page=abc')).per_page).toBe(20)
  })
})

describe('T553 api/utils auth cookies', () => {
  it('正常: setAuthCookies 写 auth_token 且 httpOnly', () => {
    const res = NextResponse.next()
    setAuthCookies(res, 'tok123')
    expect(res.cookies.get('auth_token')?.value).toBe('tok123')
    expect(res.cookies.get('auth_token')?.httpOnly).toBe(true)
    expect(res.cookies.get('refresh_token')?.value).toBeUndefined()
  })
  it('正常: rememberMe 时 refresh cookie 7天', () => {
    const res = NextResponse.next()
    setAuthCookies(res, 'a', 'r', true)
    expect(res.cookies.get('refresh_token')?.maxAge).toBe(86400 * 7)
  })
  it('边界: 非 rememberMe 时 refresh cookie 2小时', () => {
    const res = NextResponse.next()
    setAuthCookies(res, 'a', 'r')
    expect(res.cookies.get('refresh_token')?.maxAge).toBe(7200)
  })
  it('正常: clearAuthCookies 清空两cookie', () => {
    const res = NextResponse.next()
    setAuthCookies(res, 'a', 'r')
    clearAuthCookies(res)
    expect(res.cookies.get('auth_token')?.value).toBe('')
    expect(res.cookies.get('refresh_token')?.value).toBe('')
  })
})
