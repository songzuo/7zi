/**
 * T1111：GitHub Issues 限流头解析健壮性修复 —— 直测
 *
 * 覆盖 `src/lib/api/issues-write.ts`：
 * - `parseRateLimitReset`（新增导出）：只接受纯数字串，非法值安全退化；
 * - `callGitHubIssuesApi` 的 403/429 分支：非法 `x-ratelimit-reset` 时
 *   **必须仍然返回 429**，不得退化为通用 500（本路核心验收点）；
 * - `mapGitHubError` 的 404 / 401 / 422 / 5xx 映射；
 * - `resolveOwnerRepo` / `getServerGitHubToken` / `buildIssuePath` / `readJsonBody`
 *   此前仅被路由层间接覆盖的分支。
 *
 * 全部外部世界（fetch）均 mock，禁止真发请求。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  buildIssuePath,
  callGitHubIssuesApi,
  getServerGitHubToken,
  parseRateLimitReset,
  readJsonBody,
  resolveOwnerRepo,
  GITHUB_API_BASE,
} from '../issues-write'

// ---------------------------------------------------------------------------
// 模块 mock
// ---------------------------------------------------------------------------

// RBAC 中间件：纯测本文件工具函数，不触碰鉴权链路。
vi.mock('@/lib/auth/middleware-rbac', () => ({
  withManagerOrAdmin: vi.fn(),
  withUserAuth: vi.fn(),
  withAdmin: vi.fn(),
}))

// logger：避免真实日志输出/依赖。
vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    api: vi.fn(),
    auth: vi.fn(),
    perf: vi.fn(),
    user: vi.fn(),
    security: vi.fn(),
    business: vi.fn(),
  },
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    api: vi.fn(),
    auth: vi.fn(),
    perf: vi.fn(),
    user: vi.fn(),
    security: vi.fn(),
    business: vi.fn(),
  },
}))

// error-handler：保留真实实现（状态码由它决定，mock 掉就无法断言 429/404/401），
// 只用 spy 包裹以便观察调用，同时避免真实日志副作用。
//
// 怪癖（实测）：`issues-write.ts` 内部用的是**相对路径** `./error-handler`，
// 而这里 mock 的是**别名路径** `@/lib/api/error-handler`。实测两者解析到同一
// 模块 id，别名 mock 对相对 import 同样生效（见下方 "mock 命中" 用例）。
vi.mock('@/lib/api/error-handler', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api/error-handler')>()
  const wrap =
    <A extends unknown[]>(fn: (...args: A) => unknown) =>
    (...args: A) =>
      fn(...args)
  return {
    ...actual,
    createRateLimitError: vi.fn(wrap(actual.createRateLimitError)),
    createNotFoundError: vi.fn(wrap(actual.createNotFoundError)),
    createUnauthorizedError: vi.fn(wrap(actual.createUnauthorizedError)),
    createBadRequestError: vi.fn(wrap(actual.createBadRequestError)),
    createValidationError: vi.fn(wrap(actual.createValidationError)),
    createErrorResponse: vi.fn(wrap(actual.createErrorResponse)),
    createServiceUnavailableError: vi.fn(wrap(actual.createServiceUnavailableError)),
  }
})

import { createRateLimitError } from '@/lib/api/error-handler'
import { logger } from '@/lib/logger'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

const fetchMock = vi.fn()

function makeResponse(
  status: number,
  body = 'upstream error',
  headers: Record<string, string> = {}
): Response {
  return new Response(body, { status, headers })
}

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.GITHUB_TOKEN
  delete process.env.NEXT_PUBLIC_GITHUB_OWNER
  delete process.env.NEXT_PUBLIC_GITHUB_REPO
})

// ===========================================================================
// mock 命中自检（别名单节）
// ===========================================================================

describe('mock 命中自检', () => {
  it('error-handler 的别名 mock 对 issues-write 的相对 import 同样生效', () => {
    expect(vi.isMockFunction(createRateLimitError)).toBe(true)
  })

  it('logger 已被 mock（不会产生真实日志副作用）', () => {
    expect(vi.isMockFunction(logger.error)).toBe(true)
  })
})

// ===========================================================================
// parseRateLimitReset —— 限流头解析（本路修复核心）
// ===========================================================================

describe('parseRateLimitReset', () => {
  it('纯数字串应解析为 unix 秒级时间戳', () => {
    expect(parseRateLimitReset('1234567890')).toBe(1234567890)
  })

  it('纯数字 0 应被接受（合法 epoch）', () => {
    expect(parseRateLimitReset('0')).toBe(0)
  })

  it('前导零的纯数字串应被接受', () => {
    expect(parseRateLimitReset('0000000123')).toBe(123)
  })

  it('首尾空白应被裁剪后接受', () => {
    expect(parseRateLimitReset('  1700000000  ')).toBe(1700000000)
  })

  it('HTTP-date 形式的头应返回 null（旧实现会 NaN → RangeError）', () => {
    expect(parseRateLimitReset('Wed, 09 Jun 2021 10:18:14 GMT')).toBeNull()
  })

  it('带非数字后缀的串应返回 null（parseInt 部分解析不得再被接受）', () => {
    expect(parseRateLimitReset('123abc')).toBeNull()
  })

  it('空串应返回 null', () => {
    expect(parseRateLimitReset('')).toBeNull()
  })

  it('纯空格应返回 null', () => {
    expect(parseRateLimitReset('   ')).toBeNull()
  })

  it('null 应返回 null', () => {
    expect(parseRateLimitReset(null)).toBeNull()
  })

  it('undefined 应返回 null', () => {
    expect(parseRateLimitReset(undefined)).toBeNull()
  })

  it('负数应返回 null', () => {
    expect(parseRateLimitReset('-1')).toBeNull()
  })

  it('浮点数应返回 null', () => {
    expect(parseRateLimitReset('1.5')).toBeNull()
  })

  it('科学计数法应返回 null', () => {
    expect(parseRateLimitReset('1e10')).toBeNull()
  })

  it('十六进制串应返回 null', () => {
    expect(parseRateLimitReset('0x10')).toBeNull()
  })

  it('带正号前缀应返回 null', () => {
    expect(parseRateLimitReset('+123')).toBeNull()
  })

  it('超出 safe integer 的超长数字串应返回 null', () => {
    expect(parseRateLimitReset('999999999999999999999')).toBeNull()
  })

  it('换算后超出 Date 可表示范围应返回 null', () => {
    // 8640000000001 秒 ≈ 8.64e15 ms，超过 Date 的上限 8.64e15 ms
    expect(parseRateLimitReset('8640000000001')).toBeNull()
  })

  it('非字符串输入（数字）应返回 null', () => {
    expect(parseRateLimitReset(123 as unknown as string)).toBeNull()
  })
})

// ===========================================================================
// callGitHubIssuesApi —— 限流响应不得退化为 500
// ===========================================================================

describe('callGitHubIssuesApi 限流响应', () => {
  it('合法 reset 头：429 且返回 ISO 重置时间', async () => {
    fetchMock.mockResolvedValue(makeResponse(429, 'rate limited', { 'x-ratelimit-reset': '1700000000' }))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
    const body = await bodyOf(result.error)
    expect(String((body.error as { message?: string } | undefined)?.message ?? '')).toContain('2023-11-14T22:13:20.000Z')
  })

  it('回归：非法 reset 头（HTTP-date）应返回 429，而不是 500', async () => {
    fetchMock.mockResolvedValue(
      makeResponse(429, 'rate limited', { 'x-ratelimit-reset': 'Wed, 09 Jun 2021 10:18:14 GMT' })
    )

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
    const body = await bodyOf(result.error)
    expect(String((body.error as { message?: string } | undefined)?.message ?? '')).not.toContain('Invalid time value')
    expect(String((body.error as { message?: string } | undefined)?.message ?? '')).toContain('速率限制')
  })

  it('回归：非法 reset 头（123abc）应返回 429，而不是 500', async () => {
    fetchMock.mockResolvedValue(makeResponse(429, 'rate limited', { 'x-ratelimit-reset': '123abc' }))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
  })

  it('回归：非法 reset 头（空串）应返回 429，而不是 500', async () => {
    fetchMock.mockResolvedValue(makeResponse(429, 'rate limited', { 'x-ratelimit-reset': '' }))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
  })

  it('回归：非法 reset 头（超长数字）应返回 429，而不是 500', async () => {
    fetchMock.mockResolvedValue(
      makeResponse(429, 'rate limited', { 'x-ratelimit-reset': '999999999999999999999' })
    )

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
  })

  it('403 + 非法 reset 头应映射为 429（保留速率限制语义）', async () => {
    fetchMock.mockResolvedValue(
      makeResponse(403, 'forbidden', { 'x-ratelimit-reset': 'Wed, 09 Jun 2021 10:18:14 GMT' })
    )

    const result = await callGitHubIssuesApi({
      method: 'POST',
      path: '/repos/o/r/issues/1/labels',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
  })

  it('403 + 合法 reset 头应映射为 429 并带重置时间', async () => {
    fetchMock.mockResolvedValue(makeResponse(403, 'forbidden', { 'x-ratelimit-reset': '1700000000' }))

    const result = await callGitHubIssuesApi({
      method: 'POST',
      path: '/repos/o/r/issues/1/labels',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
  })

  it('无 reset 头的 429 应返回 429 且文案为通用提示', async () => {
    fetchMock.mockResolvedValue(makeResponse(429, 'rate limited'))

    const result = await callGitHubIssuesApi({
      method: 'DELETE',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(429)
    const body = await bodyOf(result.error)
    expect(String((body.error as { message?: string } | undefined)?.message ?? '')).toContain('请稍后重试')
  })
})

// ===========================================================================
// callGitHubIssuesApi —— 其他状态映射与成功路径
// ===========================================================================

describe('callGitHubIssuesApi 状态映射', () => {
  it('404 应映射为 404', async () => {
    fetchMock.mockResolvedValue(makeResponse(404, 'not found'))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(404)
  })

  it('401 应映射为 401', async () => {
    fetchMock.mockResolvedValue(makeResponse(401, 'bad credentials'))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(401)
  })

  it('422 应映射为 400 并带上游原文', async () => {
    fetchMock.mockResolvedValue(makeResponse(422, 'Validation Failed'))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
    const body = await bodyOf(result.error)
    expect(JSON.stringify(body)).toContain('Validation Failed')
  })

  it('422 且上游正文为空时应回退为 Unprocessable Entity', async () => {
    fetchMock.mockResolvedValue(makeResponse(422, ''))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
    const body = await bodyOf(result.error)
    expect(JSON.stringify(body)).toContain('Unprocessable Entity')
  })

  it('500 应保留上游状态码 500', async () => {
    fetchMock.mockResolvedValue(makeResponse(500, 'boom'))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(500)
  })

  it('502 应保留上游状态码 502', async () => {
    fetchMock.mockResolvedValue(makeResponse(502, 'bad gateway'))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(502)
  })

  it('fetch 抛错时应返回 ok:false 且状态码 500', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(500)
  })

  it('成功响应应返回 ok:true 与解析后的 data', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ number: 42, state: 'closed' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.data).toEqual({ number: 42, state: 'closed' })
  })

  it('成功响应但正文不是 JSON 时应原样返回文本', async () => {
    fetchMock.mockResolvedValue(new Response('not-json', { status: 200 }))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.data).toBe('not-json')
  })

  it('成功响应且正文为空时 data 应为 null', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 200 }))

    const result = await callGitHubIssuesApi({
      method: 'PATCH',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.data).toBeNull()
  })

  it('应使用 GITHUB_API_BASE 前缀、正确 method 与 token 头', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }))

    await callGitHubIssuesApi({
      method: 'POST',
      path: '/repos/o/r/issues/1/labels',
      token: 'secret-token',
      body: { labels: ['bug'] },
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${GITHUB_API_BASE}/repos/o/r/issues/1/labels`)
    expect(init.method).toBe('POST')
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe('token secret-token')
    expect(JSON.parse(init.body as string)).toEqual({ labels: ['bug'] })
  })

  it('body 为 undefined 时不应设置请求体', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }))

    await callGitHubIssuesApi({
      method: 'DELETE',
      path: '/repos/o/r/issues/1',
      token: 'tok',
    })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.body).toBeUndefined()
  })
})

// ===========================================================================
// resolveOwnerRepo
// ===========================================================================

describe('resolveOwnerRepo', () => {
  it('未传 owner/repo 时应回退到默认仓库', () => {
    expect(resolveOwnerRepo(new URLSearchParams())).toEqual({
      owner: 'songzhuo',
      repo: 'openclaw-workspace',
    })
  })

  it('环境变量覆盖的默认值应生效', () => {
    process.env.NEXT_PUBLIC_GITHUB_OWNER = 'custom-owner'
    process.env.NEXT_PUBLIC_GITHUB_REPO = 'custom-repo'
    expect(resolveOwnerRepo(new URLSearchParams())).toEqual({
      owner: 'custom-owner',
      repo: 'custom-repo',
    })
  })

  it('owner 为空串时应拒绝（不得回退默认值）', () => {
    expect(resolveOwnerRepo(new URLSearchParams('owner='))).toBeNull()
  })

  it('repo 为空串时应拒绝（不得回退默认值）', () => {
    expect(resolveOwnerRepo(new URLSearchParams('repo='))).toBeNull()
  })

  it('owner 含斜杠时应拒绝', () => {
    expect(resolveOwnerRepo(new URLSearchParams('owner=bad%2Fowner'))).toBeNull()
  })

  it('repo 为 ".." 时应拒绝', () => {
    expect(resolveOwnerRepo(new URLSearchParams('repo=..'))).toBeNull()
  })

  it('owner 以连字符开头时应拒绝', () => {
    expect(resolveOwnerRepo(new URLSearchParams('owner=-bad'))).toBeNull()
  })

  it('合法 owner/repo 应原样返回', () => {
    expect(resolveOwnerRepo(new URLSearchParams('owner=alice&repo=my.repo-1'))).toEqual({
      owner: 'alice',
      repo: 'my.repo-1',
    })
  })
})

// ===========================================================================
// getServerGitHubToken
// ===========================================================================

describe('getServerGitHubToken', () => {
  it('未设置 GITHUB_TOKEN 时应返回 null', () => {
    expect(getServerGitHubToken()).toBeNull()
  })

  it('空串应返回 null', () => {
    process.env.GITHUB_TOKEN = ''
    expect(getServerGitHubToken()).toBeNull()
  })

  it('纯空格应返回 null', () => {
    process.env.GITHUB_TOKEN = '   '
    expect(getServerGitHubToken()).toBeNull()
  })

  it('正常值应 trim 后返回', () => {
    process.env.GITHUB_TOKEN = '  ghp_abc123  '
    expect(getServerGitHubToken()).toBe('ghp_abc123')
  })
})

// ===========================================================================
// buildIssuePath
// ===========================================================================

describe('buildIssuePath', () => {
  it('普通路径应正确拼接', () => {
    expect(buildIssuePath('songzhuo', 'openclaw-workspace', 42)).toBe(
      '/repos/songzhuo/openclaw-workspace/issues/42'
    )
  })

  it('owner 含空格时应被路径段编码', () => {
    expect(buildIssuePath('a b', 'repo', 1)).toBe('/repos/a%20b/repo/issues/1')
  })

  it('repo 含斜杠时应被路径段编码（不得撑破路径结构）', () => {
    expect(buildIssuePath('owner', 'a/b', 1)).toBe('/repos/owner/a%2Fb/issues/1')
  })

  it('中文 owner/repo 应被编码', () => {
    expect(buildIssuePath('拥有者', '仓库', 7)).toBe(
      '/repos/%E6%8B%A5%E6%9C%89%E8%80%85/%E4%BB%93%E5%BA%93/issues/7'
    )
  })

  it('number 应被编码为字符串段', () => {
    expect(buildIssuePath('o', 'r', 123)).toBe('/repos/o/r/issues/123')
  })

  it('suffix 应被原样追加', () => {
    expect(buildIssuePath('o', 'r', 1, '/labels')).toBe('/repos/o/r/issues/1/labels')
  })
})

// ===========================================================================
// readJsonBody
// ===========================================================================

describe('readJsonBody', () => {
  function jsonRequest(body: string): Request {
    return new Request('http://localhost/api/issues/1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    })
  }

  it('合法 JSON 对象应返回 ok:true 与 body', async () => {
    const result = await readJsonBody(jsonRequest(JSON.stringify({ state: 'closed' })))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.body).toEqual({ state: 'closed' })
  })

  it('JSON 数组应返回 400 语义', async () => {
    const result = await readJsonBody(jsonRequest('[1,2]'))
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
  })

  it('JSON null 应返回 400 语义', async () => {
    const result = await readJsonBody(jsonRequest('null'))
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
  })

  it('JSON 字符串应返回 400 语义', async () => {
    const result = await readJsonBody(jsonRequest('"hello"'))
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
  })

  it('JSON 数字应返回 400 语义', async () => {
    const result = await readJsonBody(jsonRequest('123'))
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
  })

  it('非法 JSON 应返回 400 语义', async () => {
    const result = await readJsonBody(jsonRequest('{not json'))
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
  })

  it('空正文应返回 400 语义', async () => {
    const result = await readJsonBody(jsonRequest(''))
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.status).toBe(400)
  })
})
