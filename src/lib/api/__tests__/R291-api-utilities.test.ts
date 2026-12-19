/**
 * R291-B —— `src/lib/api/` 工具层公共契约直测
 *
 * 覆盖目标：
 * - src/lib/api/pagination.ts   （四个解析器 + 常量清单）
 * - src/lib/api/utils.ts        （邮箱/密码校验、Cookie、响应构造、分页参数）
 * - src/lib/api/validation.ts   （Zod schema、日期校验、validateQuery/Body、withQueryValidation）
 * - src/lib/api/timeout-wrapper.ts（超时包装族）
 *
 * 契约来源：直接阅读生产源码 + 临时探针实测（探针已删除）。
 * 本文件只锁定**现状行为**，不修改任何生产代码。
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import {
  parseBoundedIntParam,
  parseBoundedFloatParam,
  parseIntParamStrict,
  parseFloatParamStrict,
  API_MAX_LIMIT,
  API_MAX_OFFSET,
  API_MIN_LIMIT,
  API_MIN_OFFSET,
  API_MAX_TIMESTAMP,
  API_MIN_TIMESTAMP,
  API_MAX_TREND_DAYS,
  API_MIN_TREND_DAYS,
  API_MAX_BOTTLENECK_LIMIT,
  SEARCH_LIST_MAX_LIMIT,
  SEARCH_LIST_MAX_OFFSET,
  AUTOCOMPLETE_MAX_LIMIT,
} from '../pagination'

import {
  validateEmail,
  validatePasswordStrength,
  setAuthCookies,
  clearAuthCookies,
  createSuccessResponse,
  createPaginatedSuccessResponse,
  createSimpleSuccessResponse,
  createErrorResponse,
  parsePaginationParams,
} from '../utils'

import {
  emailSchema,
  passwordSchema,
  booleanQuerySchema,
  dateStringSchema,
  isValidDateString,
  DEFAULT_GITHUB_OWNER,
  DEFAULT_GITHUB_REPO,
  resolveGitHubOwner,
  resolveGitHubRepo,
  paginationSchema,
  ownerRepoSchema,
  GITHUB_OWNER_RE,
  GITHUB_REPO_RE,
  databaseActionSchema,
  jsonRpcRequestSchema,
  jsonRpcBatchRequestSchema,
  jsonRpcResponseSchema,
  csrfTokenSchema,
  successResponseSchema,
  paginatedResponseSchema,
  validateQuery,
  validateBody,
  formatValidationErrors,
  withQueryValidation,
} from '../validation'

import {
  TimeoutError,
  withTimeout,
  withTimeoutPromise,
  withTimeoutApi,
  withTimeoutDefault,
  withMeasurement,
  withTimeoutAndMeasurement,
  TimeoutPresets,
} from '../timeout-wrapper'

// ─────────────────────────────────────────────────────────────
// 1. pagination.ts
// ─────────────────────────────────────────────────────────────

describe('R291-B pagination — parseBoundedIntParam', () => {
  const opts = { defaultValue: 20, min: 1, max: 100 }

  it('缺失（undefined / null）返回 defaultValue', () => {
    expect(parseBoundedIntParam(undefined, opts)).toBe(20)
    expect(parseBoundedIntParam(null, opts)).toBe(20)
  })

  it('空串与纯空白返回 defaultValue', () => {
    expect(parseBoundedIntParam('', opts)).toBe(20)
    expect(parseBoundedIntParam('   ', opts)).toBe(20)
    expect(parseBoundedIntParam('\t\n ', opts)).toBe(20)
  })

  it('非数字 / 尾随垃圾 / 非有限值返回 defaultValue', () => {
    expect(parseBoundedIntParam('abc', opts)).toBe(20)
    expect(parseBoundedIntParam('10abc', opts)).toBe(20)
    // Number() 全串语义：十六进制字面量 "0x10" 是合法数字（=16），不是非法值
    expect(parseBoundedIntParam('0x10', opts)).toBe(16)
    expect(parseBoundedIntParam(Number.NaN, opts)).toBe(20)
    expect(parseBoundedIntParam(Number.POSITIVE_INFINITY, opts)).toBe(20)
    expect(parseBoundedIntParam(Number.NEGATIVE_INFINITY, opts)).toBe(20)
  })

  it('有限值钳制到 [min, max]', () => {
    expect(parseBoundedIntParam(0, opts)).toBe(1)
    expect(parseBoundedIntParam(-5, opts)).toBe(1)
    expect(parseBoundedIntParam(999, opts)).toBe(100)
    expect(parseBoundedIntParam(1000000, opts)).toBe(100)
  })

  it('小数向零截断（负数 -1.9 → -1）', () => {
    expect(parseBoundedIntParam(5.9, opts)).toBe(5)
    // min=1 的 opts 会把 -1 钳到 1；用允许负数的区间验证「向零截断」
    expect(parseBoundedIntParam(-1.9, { defaultValue: 0, min: -100, max: 100 })).toBe(-1)
    expect(parseBoundedIntParam('7.9', opts)).toBe(7)
  })

  it('字符串数字 "42" → 42', () => {
    expect(parseBoundedIntParam('42', opts)).toBe(42)
    expect(parseBoundedIntParam(' 42 ', opts)).toBe(42)
    expect(parseBoundedIntParam('-42', { defaultValue: 0, min: -100, max: 100 })).toBe(-42)
  })

  it('limit=0 在 min=0 的语义下保留 0', () => {
    expect(parseBoundedIntParam(0, { defaultValue: 20, min: API_MIN_LIMIT, max: API_MAX_LIMIT })).toBe(0)
  })
})

describe('R291-B pagination — parseBoundedFloatParam', () => {
  const opts = { defaultValue: 0.7, min: 0, max: 1 }

  it('缺失 / 空串 / 纯空白返回 defaultValue', () => {
    expect(parseBoundedFloatParam(undefined, opts)).toBe(0.7)
    expect(parseBoundedFloatParam(null, opts)).toBe(0.7)
    expect(parseBoundedFloatParam('', opts)).toBe(0.7)
    expect(parseBoundedFloatParam('  ', opts)).toBe(0.7)
  })

  it('非数字 / 尾随垃圾 / 非有限值返回 defaultValue', () => {
    expect(parseBoundedFloatParam('abc', opts)).toBe(0.7)
    expect(parseBoundedFloatParam('0.5abc', opts)).toBe(0.7)
    expect(parseBoundedFloatParam(Number.NaN, opts)).toBe(0.7)
    expect(parseBoundedFloatParam(Number.POSITIVE_INFINITY, opts)).toBe(0.7)
    expect(parseBoundedFloatParam(Number.NEGATIVE_INFINITY, opts)).toBe(0.7)
  })

  it('钳制到 [min, max] 且不截断小数', () => {
    expect(parseBoundedFloatParam(0.25, opts)).toBe(0.25)
    expect(parseBoundedFloatParam(-1, opts)).toBe(0)
    expect(parseBoundedFloatParam(5, opts)).toBe(1)
  })

  it('字符串数字保留小数', () => {
    expect(parseBoundedFloatParam('0.42', opts)).toBe(0.42)
    expect(parseBoundedFloatParam('42', opts)).toBe(1)
  })
})

describe('R291-B pagination — parseIntParamStrict', () => {
  const opts = { defaultValue: 1 }

  it('缺失 / 空串 / 纯空白返回 defaultValue', () => {
    expect(parseIntParamStrict(undefined, opts)).toBe(1)
    expect(parseIntParamStrict(null, opts)).toBe(1)
    expect(parseIntParamStrict('', opts)).toBe(1)
    expect(parseIntParamStrict('   ', opts)).toBe(1)
  })

  it('非法输入返回 NaN', () => {
    expect(parseIntParamStrict('abc', opts)).toBeNaN()
    expect(parseIntParamStrict('10abc', opts)).toBeNaN()
    expect(parseIntParamStrict(Number.NaN, opts)).toBeNaN()
    expect(parseIntParamStrict(Number.POSITIVE_INFINITY, opts)).toBeNaN()
    expect(parseIntParamStrict(Number.NEGATIVE_INFINITY, opts)).toBeNaN()
  })

  it('越界不钳制，原值返回', () => {
    expect(parseIntParamStrict(999999, opts)).toBe(999999)
    expect(parseIntParamStrict(-1, opts)).toBe(-1)
    expect(parseIntParamStrict(0, opts)).toBe(0)
  })

  it('小数向零截断', () => {
    expect(parseIntParamStrict(5.9, opts)).toBe(5)
    expect(parseIntParamStrict(-1.9, opts)).toBe(-1)
    expect(parseIntParamStrict('42', opts)).toBe(42)
  })
})

describe('R291-B pagination — parseFloatParamStrict', () => {
  const opts = { defaultValue: 1 }

  it('缺失 / 空串 / 纯空白返回 defaultValue', () => {
    expect(parseFloatParamStrict(undefined, opts)).toBe(1)
    expect(parseFloatParamStrict(null, opts)).toBe(1)
    expect(parseFloatParamStrict('', opts)).toBe(1)
    expect(parseFloatParamStrict('  ', opts)).toBe(1)
  })

  it('非法输入返回 NaN（含 "0.5abc"）', () => {
    expect(parseFloatParamStrict('abc', opts)).toBeNaN()
    expect(parseFloatParamStrict('0.5abc', opts)).toBeNaN()
    expect(parseFloatParamStrict(Number.NaN, opts)).toBeNaN()
    expect(parseFloatParamStrict(Number.POSITIVE_INFINITY, opts)).toBeNaN()
  })

  it('小数保留原值，不截断', () => {
    expect(parseFloatParamStrict(0.5, opts)).toBe(0.5)
    expect(parseFloatParamStrict('0.5', opts)).toBe(0.5)
    expect(parseFloatParamStrict(-1.9, opts)).toBe(-1.9)
  })

  it('越界不钳制', () => {
    expect(parseFloatParamStrict(100.5, opts)).toBe(100.5)
    expect(parseFloatParamStrict(-100.5, opts)).toBe(-100.5)
  })
})

describe('R291-B pagination — 常量导出', () => {
  it('分页上下限常量取值正确', () => {
    expect(API_MAX_LIMIT).toBe(1000)
    expect(API_MAX_OFFSET).toBe(100_000)
    expect(API_MIN_LIMIT).toBe(0)
    expect(API_MIN_OFFSET).toBe(0)
  })

  it('时间戳 / 趋势天数 / 瓶颈常量取值正确', () => {
    expect(API_MAX_TIMESTAMP).toBe(8_640_000_000_000_000)
    expect(API_MIN_TIMESTAMP).toBe(0)
    expect(API_MAX_TREND_DAYS).toBe(365)
    expect(API_MIN_TREND_DAYS).toBe(1)
    expect(API_MAX_BOTTLENECK_LIMIT).toBe(100)
  })

  it('搜索列表与自动补全上限常量取值正确', () => {
    expect(SEARCH_LIST_MAX_LIMIT).toBe(1000)
    expect(SEARCH_LIST_MAX_OFFSET).toBe(1000)
    expect(AUTOCOMPLETE_MAX_LIMIT).toBe(100)
  })
})

// ─────────────────────────────────────────────────────────────
// 2. utils.ts
// ─────────────────────────────────────────────────────────────

describe('R291-B utils — validateEmail', () => {
  it('合法邮箱返回 true', () => {
    expect(validateEmail('user@example.com')).toBe(true)
    expect(validateEmail('a.b+tag@sub.domain.cn')).toBe(true)
  })

  it('非法邮箱返回 false', () => {
    expect(validateEmail('user@example')).toBe(false)
    expect(validateEmail('user example.com')).toBe(false)
    expect(validateEmail('')).toBe(false)
    expect(validateEmail('@example.com')).toBe(false)
  })
})

describe('R291-B utils — validatePasswordStrength', () => {
  it('满足全部要求时 isValid 为 true 且 errors 为空', () => {
    const r = validatePasswordStrength('Abcdefg1')
    expect(r.isValid).toBe(true)
    expect(r.errors).toEqual([])
  })

  it('过短时返回长度错误', () => {
    const r = validatePasswordStrength('Abc1')
    expect(r.isValid).toBe(false)
    expect(r.errors).toContain('Password must be at least 8 characters long')
  })

  it('缺大写 / 小写 / 数字时分别返回对应错误', () => {
    expect(validatePasswordStrength('abcdefg1').errors).toContain(
      'Password must contain at least one uppercase letter'
    )
    expect(validatePasswordStrength('ABCDEFG1').errors).toContain(
      'Password must contain at least one lowercase letter'
    )
    expect(validatePasswordStrength('Abcdefgh').errors).toContain(
      'Password must contain at least one number'
    )
  })
})

describe('R291-B utils — Cookie 读写', () => {
  it('setAuthCookies 设置 httpOnly + strict 的 auth_token（1 小时）', () => {
    const res = NextResponse.json({})
    setAuthCookies(res, 'token-1')
    const cookie = res.cookies.get('auth_token')
    expect(cookie?.value).toBe('token-1')
    expect(cookie?.maxAge).toBe(3600)
    expect(cookie?.httpOnly).toBe(true)
    expect(cookie?.sameSite).toBe('strict')
    expect(cookie?.path).toBe('/')
  })

  it('rememberMe=true 时 refresh_token 有效期为 7 天；false 时为 2 小时', () => {
    const a = NextResponse.json({})
    setAuthCookies(a, 't', 'r', true)
    expect(a.cookies.get('refresh_token')?.maxAge).toBe(86400 * 7)

    const b = NextResponse.json({})
    setAuthCookies(b, 't', 'r', false)
    expect(b.cookies.get('refresh_token')?.maxAge).toBe(3600 * 2)
  })

  it('未传 refreshToken 时不设置 refresh_token cookie', () => {
    const res = NextResponse.json({})
    setAuthCookies(res, 'token-only')
    expect(res.cookies.get('refresh_token')).toBeUndefined()
  })

  it('clearAuthCookies 把两个 cookie 置为过期', () => {
    const res = NextResponse.json({})
    setAuthCookies(res, 't', 'r')
    clearAuthCookies(res)
    expect(res.cookies.get('auth_token')?.value).toBe('')
    expect(res.cookies.get('refresh_token')?.value).toBe('')
  })
})

describe('R291-B utils — 响应构造', () => {
  it('createSuccessResponse 包裹 data 并返回 200', async () => {
    const res = createSuccessResponse({ id: 1 })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.success).toBe(true)
    expect(body.data).toEqual({ id: 1 })
    expect(typeof body.timestamp).toBe('string')
  })

  it('createSuccessResponse 支持自定义状态码', () => {
    expect(createSuccessResponse({ ok: true }, 201).status).toBe(201)
  })

  it('createPaginatedSuccessResponse 自动计算 total_pages', async () => {
    const res = createPaginatedSuccessResponse([1, 2], { page: 1, per_page: 2, total: 5 })
    const body = (await res.json()) as {
      data: { items: number[]; pagination: { total_pages: number } }
    }
    expect(body.data.items).toEqual([1, 2])
    expect(body.data.pagination.total_pages).toBe(3)
  })

  it('createPaginatedSuccessResponse 显式 total_pages 优先', async () => {
    const res = createPaginatedSuccessResponse([1], {
      page: 1,
      per_page: 2,
      total: 5,
      total_pages: 9,
    })
    const body = (await res.json()) as { data: { pagination: { total_pages: number } } }
    expect(body.data.pagination.total_pages).toBe(9)
  })

  it('createSimpleSuccessResponse 只返回 success + timestamp', async () => {
    const res = createSimpleSuccessResponse()
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.success).toBe(true)
    expect(body.data).toBeUndefined()
  })

  it('createErrorResponse：Error 取 message，字符串原样返回', async () => {
    const res = createErrorResponse(new Error('boom'), 400)
    expect(res.status).toBe(400)
    const body = (await res.json()) as { success: boolean; error: { message: string; code?: string } }
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('boom')
    expect(body.error.code).toBeUndefined()

    const res2 = createErrorResponse('plain message')
    const body2 = (await res2.json()) as { error: { message: string } }
    expect(body2.error.message).toBe('plain message')
    expect(res2.status).toBe(500)
  })

  it('createErrorResponse：普通对象带 code 时回填 code，message 回退 Unknown error', async () => {
    const res = createErrorResponse({ code: 'E_BAD', extra: 1 })
    const body = (await res.json()) as { error: { message: string; code?: string } }
    expect(body.error.code).toBe('E_BAD')
    expect(body.error.message).toBe('Unknown error')
  })
})

describe('R291-B utils — parsePaginationParams', () => {
  it('缺失参数时使用默认值', () => {
    expect(parsePaginationParams(new URL('http://x/api'))).toEqual({ page: 1, per_page: 20 })
  })

  it('合法值原样返回', () => {
    expect(parsePaginationParams(new URL('http://x/api?page=3&per_page=50'))).toEqual({
      page: 3,
      per_page: 50,
    })
  })

  it('page 低于 1 钳到 1；非法 page 回退 1（R293-B：NaN 缺陷已修复，非法值回退默认值）', () => {
    expect(parsePaginationParams(new URL('http://x/api?page=0')).page).toBe(1)
    expect(parsePaginationParams(new URL('http://x/api?page=-3')).page).toBe(1)
    // R293-B：NaN 缺陷已修复，非法值回退默认值（统一语义基准 src/lib/api/pagination.ts）
    expect(parsePaginationParams(new URL('http://x/api?page=abc')).page).toBe(1)
  })

  it('per_page 钳制到 [1, maxPerPage]', () => {
    expect(parsePaginationParams(new URL('http://x/api?per_page=0')).per_page).toBe(1)
    expect(parsePaginationParams(new URL('http://x/api?per_page=-5')).per_page).toBe(1)
    expect(parsePaginationParams(new URL('http://x/api?per_page=999')).per_page).toBe(100)
  })

  it('自定义 defaultPerPage / maxPerPage 生效', () => {
    expect(parsePaginationParams(new URL('http://x/api'), 30, 50)).toEqual({ page: 1, per_page: 30 })
    expect(parsePaginationParams(new URL('http://x/api?per_page=200'), 30, 50).per_page).toBe(50)
  })
})

// ─────────────────────────────────────────────────────────────
// 3. validation.ts
// ─────────────────────────────────────────────────────────────

describe('R291-B validation — 基础 schema', () => {
  it('emailSchema 接受合法邮箱、拒绝非法邮箱', () => {
    expect(emailSchema.safeParse('a@b.co').success).toBe(true)
    expect(emailSchema.safeParse('a@b').success).toBe(false)
    expect(emailSchema.safeParse('').success).toBe(false)
  })

  it('passwordSchema 拒绝缺大写/小写/数字的密码', () => {
    expect(passwordSchema.safeParse('Abcdefg1').success).toBe(true)
    expect(passwordSchema.safeParse('abcdefg1').success).toBe(false)
    expect(passwordSchema.safeParse('ABCDEFG1').success).toBe(false)
    expect(passwordSchema.safeParse('Abcdefgh').success).toBe(false)
    expect(passwordSchema.safeParse('Ab1').success).toBe(false)
  })

  it('booleanQuerySchema 只接受 true/false/1/0', () => {
    expect(booleanQuerySchema.safeParse('true').success).toBe(true)
    expect(booleanQuerySchema.safeParse('false').success).toBe(true)
    expect(booleanQuerySchema.safeParse('1').success).toBe(true)
    expect(booleanQuerySchema.safeParse('0').success).toBe(true)
    expect(booleanQuerySchema.safeParse('invalid').success).toBe(false)
    expect(booleanQuerySchema.safeParse('True').success).toBe(false)
  })

  it('databaseActionSchema 只接受枚举内的 action', () => {
    expect(databaseActionSchema.safeParse({ action: 'stats' }).success).toBe(true)
    expect(databaseActionSchema.safeParse({ action: 'drop' }).success).toBe(false)
    expect(databaseActionSchema.safeParse({}).success).toBe(false)
  })

  it('csrfTokenSchema 要求长度为 64', () => {
    expect(csrfTokenSchema.safeParse({ csrfToken: 'a'.repeat(64) }).success).toBe(true)
    expect(csrfTokenSchema.safeParse({ csrfToken: 'a'.repeat(63) }).success).toBe(false)
  })
})

describe('R291-B validation — isValidDateString / dateStringSchema', () => {
  it('接受 ISO 日期与 ISO 8601 datetime', () => {
    expect(isValidDateString('2024-01-01')).toBe(true)
    expect(isValidDateString('2024-01-01T10:00:00Z')).toBe(true)
    expect(isValidDateString('2024-01-01T10:00:00')).toBe(true)
    expect(isValidDateString('2024-01-01T10:00:00.123Z')).toBe(true)
  })

  it('拒绝不存在的日历日期与非法时刻', () => {
    expect(isValidDateString('2024-13-45')).toBe(false)
    expect(isValidDateString('2024-02-30')).toBe(false)
    expect(isValidDateString('2024-01-01T25:00:00Z')).toBe(false)
    expect(isValidDateString('not-a-date')).toBe(false)
    expect(isValidDateString('')).toBe(false)
  })

  it('dateStringSchema 与 isValidDateString 结论一致', () => {
    expect(dateStringSchema.safeParse('2024-01-01').success).toBe(true)
    expect(dateStringSchema.safeParse('2024-13-45').success).toBe(false)
  })
})

describe('R291-B validation — GitHub owner/repo', () => {
  it('resolveGitHubOwner / resolveGitHubRepo 返回默认常量', () => {
    expect(resolveGitHubOwner()).toBe(DEFAULT_GITHUB_OWNER)
    expect(resolveGitHubRepo()).toBe(DEFAULT_GITHUB_REPO)
  })

  it('环境变量可覆盖默认 owner/repo', () => {
    vi.stubEnv('NEXT_PUBLIC_GITHUB_OWNER', '  custom-owner  ')
    vi.stubEnv('NEXT_PUBLIC_GITHUB_REPO', 'custom-repo')
    expect(resolveGitHubOwner()).toBe('custom-owner')
    expect(resolveGitHubRepo()).toBe('custom-repo')
    vi.unstubAllEnvs()
  })

  it('ownerRepoSchema 缺省时套用默认 owner/repo', () => {
    const result = ownerRepoSchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.owner).toBe(DEFAULT_GITHUB_OWNER)
      expect(result.data.repo).toBe(DEFAULT_GITHUB_REPO)
    }
  })

  it('ownerRepoSchema 拒绝非法字符与 . / ..', () => {
    expect(ownerRepoSchema.safeParse({ owner: '-bad-' }).success).toBe(false)
    expect(ownerRepoSchema.safeParse({ owner: 'a/b' }).success).toBe(false)
    expect(ownerRepoSchema.safeParse({ repo: 'a b' }).success).toBe(false)
    expect(ownerRepoSchema.safeParse({ repo: '.' }).success).toBe(false)
    expect(ownerRepoSchema.safeParse({ repo: '..' }).success).toBe(false)
  })

  it('GITHUB_OWNER_RE / GITHUB_REPO_RE 正则行为', () => {
    expect(GITHUB_OWNER_RE.test('songzhuo')).toBe(true)
    expect(GITHUB_OWNER_RE.test('song-zhuo')).toBe(true)
    expect(GITHUB_OWNER_RE.test('-song')).toBe(false)
    expect(GITHUB_REPO_RE.test('openclaw-workspace')).toBe(true)
    expect(GITHUB_REPO_RE.test('a.b_c-d')).toBe(true)
    expect(GITHUB_REPO_RE.test('a/b')).toBe(false)
  })
})

describe('R291-B validation — 分页与 JSON-RPC schema', () => {
  it('paginationSchema 缺省为 page=1 / per_page=20', () => {
    const result = paginationSchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.per_page).toBe(20)
    }
  })

  it('paginationSchema 拒绝 page=0 与 per_page=101', () => {
    expect(paginationSchema.safeParse({ page: 0 }).success).toBe(false)
    expect(paginationSchema.safeParse({ per_page: 101 }).success).toBe(false)
  })

  it('jsonRpcRequestSchema 校验 jsonrpc 版本与 method 非空', () => {
    expect(jsonRpcRequestSchema.safeParse({ jsonrpc: '2.0', method: 'x' }).success).toBe(true)
    expect(jsonRpcRequestSchema.safeParse({ jsonrpc: '1.0', method: 'x' }).success).toBe(false)
    expect(jsonRpcRequestSchema.safeParse({ jsonrpc: '2.0', method: '' }).success).toBe(false)
  })

  it('jsonRpcBatchRequestSchema 至少要有一个元素', () => {
    expect(jsonRpcBatchRequestSchema.safeParse([{ jsonrpc: '2.0', method: 'x' }]).success).toBe(true)
    expect(jsonRpcBatchRequestSchema.safeParse([]).success).toBe(false)
  })

  it('jsonRpcResponseSchema 要求 jsonrpc 字段且 id 允许 null', () => {
    expect(jsonRpcResponseSchema.safeParse({ jsonrpc: '2.0', id: null }).success).toBe(true)
    expect(jsonRpcResponseSchema.safeParse({ jsonrpc: '2.0', id: 1 }).success).toBe(true)
    expect(jsonRpcResponseSchema.safeParse({ id: 1 }).success).toBe(false)
  })
})

describe('R291-B validation — 响应 schema 工厂', () => {
  it('successResponseSchema 校验 success 字面量与 ISO timestamp', () => {
    const schema = successResponseSchema(z.object({ id: z.number() }))
    const ok = schema.safeParse({ success: true, data: { id: 1 }, timestamp: new Date().toISOString() })
    expect(ok.success).toBe(true)
    expect(schema.safeParse({ success: false, data: { id: 1 }, timestamp: new Date().toISOString() }).success).toBe(false)
    expect(schema.safeParse({ success: true, data: { id: 1 }, timestamp: 'nope' }).success).toBe(false)
  })

  it('paginatedResponseSchema 校验 items 与 pagination 元数据', () => {
    const schema = paginatedResponseSchema(z.object({ id: z.number() }))
    const ok = schema.safeParse({
      success: true,
      data: {
        items: [{ id: 1 }],
        pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
      },
      timestamp: new Date().toISOString(),
    })
    expect(ok.success).toBe(true)
    const bad = schema.safeParse({
      success: true,
      data: { items: [{ id: 'x' }], pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 } },
      timestamp: new Date().toISOString(),
    })
    expect(bad.success).toBe(false)
  })
})

describe('R291-B validation — validateQuery / validateBody / formatValidationErrors', () => {
  it('validateQuery 成功时返回 data', () => {
    const result = validateQuery(new URLSearchParams('page=2&per_page=10'), paginationSchema)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data).toEqual({ page: 2, per_page: 10 })
    }
  })

  it('validateQuery 失败时返回 errors', () => {
    const result = validateQuery(new URLSearchParams('page=0'), paginationSchema)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.errors.issues.length).toBeGreaterThan(0)
    }
  })

  it('validateQuery 把同名参数聚合成数组', () => {
    const schema = z.object({ tag: z.array(z.string()).optional() })
    const result = validateQuery(new URLSearchParams('tag=a&tag=b'), schema)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.tag).toEqual(['a', 'b'])
    }
  })

  it('validateBody 成功/失败分别返回 data / errors', () => {
    const ok = validateBody({ a: 1 }, z.object({ a: z.number() }))
    expect(ok.success).toBe(true)
    const bad = validateBody({ a: 'x' }, z.object({ a: z.number() }))
    expect(bad.success).toBe(false)
  })

  it('formatValidationErrors 把 issues 映射成 path → message', () => {
    const result = paginationSchema.safeParse({ page: 0 })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(formatValidationErrors(result.error)).toHaveProperty('page')
      expect(typeof formatValidationErrors(result.error).page).toBe('string')
    }
  })
})

describe('R291-B validation — withQueryValidation', () => {
  it('参数合法时透传校验后的 data 给 handler', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withQueryValidation(paginationSchema, handler)
    const res = await wrapped(new Request('http://x/api?page=3&per_page=10'))
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0][0]).toEqual({ page: 3, per_page: 10 })
  })

  it('参数非法时返回 400 且不调用 handler', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withQueryValidation(paginationSchema, handler)
    const res = await wrapped(new Request('http://x/api?page=0'))
    expect(res.status).toBe(400)
    expect(handler).not.toHaveBeenCalled()
    const body = (await res.json()) as { success: boolean; error: { type: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
  })
})

// ─────────────────────────────────────────────────────────────
// 4. timeout-wrapper.ts
// ─────────────────────────────────────────────────────────────

describe('R291-B timeout-wrapper', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('TimeoutError 默认消息与 name', () => {
    const err = new TimeoutError()
    expect(err.name).toBe('TimeoutError')
    expect(err.message).toBe('Operation timed out')
    expect(new TimeoutError('自定义').message).toBe('自定义')
  })

  it('withTimeout 正常路径返回结果并透传参数', async () => {
    const fn = withTimeout(async (a: unknown, b: unknown) => `${a}-${b}`, 1000)
    await expect(fn('x', 'y')).resolves.toBe('x-y')
  })

  it('withTimeout 超时抛出 TimeoutError 且消息含毫秒数', async () => {
    const fn = withTimeout(() => new Promise(r => setTimeout(r, 5000)), 100)
    const assertion = expect(fn()).rejects.toThrow(/Operation timed out after 100ms/)
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(150)
    await assertion
  })

  it('withTimeout 透传非超时异常', async () => {
    const fn = withTimeout(async () => {
      throw new Error('inner boom')
    }, 1000)
    await expect(fn()).rejects.toThrow('inner boom')
  })

  it('withTimeoutPromise 成功时 resolve 原值', async () => {
    await expect(withTimeoutPromise(Promise.resolve(7), 1000)).resolves.toBe(7)
  })

  it('withTimeoutPromise 超时时 reject TimeoutError', async () => {
    vi.useFakeTimers()
    const assertion = expect(
      withTimeoutPromise(new Promise(() => {}), 100)
    ).rejects.toBeInstanceOf(TimeoutError)
    await vi.advanceTimersByTimeAsync(150)
    await assertion
  })

  it('withTimeoutApi 超时时返回 503 而不是抛错', async () => {
    const wrapped = withTimeoutApi(() => new Promise(() => {}), 10)
    const res = await wrapped()
    expect(res.status).toBe(503)
    const body = (await res.json()) as { success: boolean; error: { type: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('SERVICE_UNAVAILABLE')
  })

  it('withTimeoutApi 正常路径透传 handler 的响应', async () => {
    const wrapped = withTimeoutApi(async () => NextResponse.json({ ok: true }), 1000)
    const res = await wrapped()
    expect(res.status).toBe(200)
  })

  it('withTimeoutDefault 超时时返回默认值，普通异常继续抛出', async () => {
    await expect(withTimeoutDefault(async () => 'ok', 1000, 'fallback')).resolves.toBe('ok')

    const boom = async () => {
      throw new Error('boom')
    }
    await expect(withTimeoutDefault(boom, 1000, 'fallback')).rejects.toThrow('boom')
  })

  it('withMeasurement / withTimeoutAndMeasurement 返回结果', async () => {
    await expect(withMeasurement(async () => 42, 'fn')).resolves.toBe(42)
    await expect(withTimeoutAndMeasurement(async () => 42, 1000, 'fn')).resolves.toBe(42)
  })

  it('TimeoutPresets 预设值稳定', () => {
    expect(TimeoutPresets.veryFast).toBe(500)
    expect(TimeoutPresets.fast).toBe(2000)
    expect(TimeoutPresets.medium).toBe(10000)
    expect(TimeoutPresets.long).toBe(30000)
    expect(TimeoutPresets.veryLong).toBe(60000)
    expect(TimeoutPresets.extraLong).toBe(120000)
  })
})
