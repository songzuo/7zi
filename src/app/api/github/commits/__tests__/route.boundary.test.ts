/**
 * GitHub Commits API Route - 边界回归测试
 *
 * 覆盖既有 route.test.ts 未覆盖的边界：
 * - 参数组合 / 额外未知参数
 * - GitHub 各错误码的响应体与状态码
 * - 非数组响应 → 502
 * - x-ratelimit-reset 存在时提示包含 ISO 时间
 * - 未配置 GITHUB_TOKEN 时的 warn 日志与仍可用的请求
 * - fetch 抛错 → 500
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '../route'
import { logger } from '@/lib/logger'

vi.mock('@/lib/api/validation', () => ({
  githubCommitsQuerySchema: { parse: vi.fn() },
  validateQuery: vi.fn((searchParams: URLSearchParams) => {
    const raw = Object.fromEntries(searchParams)
    const owner = raw.owner
    const repo = raw.repo
    if (!owner || !repo) {
      return { success: false, errors: [{ message: 'owner and repo are required' }] }
    }
    const perPage = parseInt(raw.per_page ?? '30')
    const page = parseInt(raw.page ?? '1')
    if (Number.isNaN(perPage) || perPage < 1 || perPage > 100) {
      return { success: false, errors: [{ message: 'per_page must be between 1 and 100' }] }
    }
    if (Number.isNaN(page) || page < 1) {
      return { success: false, errors: [{ message: 'page must be greater than 0' }] }
    }
    return {
      success: true,
      data: {
        owner,
        repo,
        per_page: perPage,
        page,
        sha: raw.sha || undefined,
        path: raw.path || undefined,
        since: raw.since || undefined,
        until: raw.until || undefined,
      },
    }
  }),
  formatValidationErrors: vi.fn((errors: any[]) => errors.map(e => e.message)),
}))

vi.mock('@/lib/api/error-handler', () => {
  const jsonResponse = (body: Record<string, unknown>, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  return {
    createValidationError: vi.fn((message: string, context?: any) => {
      const fields = context?.fields
      const detail = Array.isArray(fields) ? fields.join('; ') : ''
      return jsonResponse(
        { success: false, error: detail ? `${message}: ${detail}` : message },
        400
      )
    }),
    createUnauthorizedError: vi.fn((message: string) =>
      jsonResponse({ success: false, error: message }, 401)
    ),
    createNotFoundError: vi.fn((message: string, context?: any) =>
      jsonResponse({ success: false, error: message, ...context }, 404)
    ),
    createRateLimitError: vi.fn((message: string) =>
      jsonResponse({ success: false, error: message }, 429)
    ),
    createErrorResponse: vi.fn((error: Error, status?: number) =>
      jsonResponse({ success: false, error: error.message }, status || 500)
    ),
  }
})

vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}))

global.fetch = vi.fn()

function makeRequest(query: string): NextRequest {
  return new NextRequest(`http://localhost/api/github/commits${query}`, { method: 'GET' })
}

function okResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    headers: new Headers(headers),
  } as unknown as Response
}

describe('GitHub commits 边界回归', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GITHUB_TOKEN = 'test-token'
  })

  afterEach(() => {
    delete process.env.GITHUB_TOKEN
  })

  it('未知查询参数应被忽略且不传给 GitHub', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    const response = await GET(makeRequest('?owner=o&repo=r&unknown=1'))

    expect(response.status).toBe(200)
    expect(vi.mocked(global.fetch).mock.calls[0][0]).not.toContain('unknown=')
  })

  it('所有过滤参数应同时出现在 GitHub 请求 URL 中', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(
      makeRequest(
        '?owner=o&repo=r&per_page=5&page=2&sha=abc&path=src/a.ts&since=2024-01-01&until=2024-12-31'
      )
    )

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('per_page=5')
    expect(url).toContain('page=2')
    expect(url).toContain('sha=abc')
    expect(url).toContain('path=src%2Fa.ts')
    expect(url).toContain('since=2024-01-01')
    expect(url).toContain('until=2024-12-31')
  })

  it('owner/repo 中的特殊字符应被 URL 编码', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(makeRequest('?owner=my%20org&repo=re%2Fpo'))

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('/repos/my%20org/')
  })

  it('owner/repo 中的斜杠与问号应被编码，不得破坏 URL 路径结构', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(makeRequest('?owner=a%2Fb&repo=c%3Fd'))

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('/repos/a%2Fb/c%3Fd/commits')
    // 原始斜杠不应把路径撑出 /repos/<owner>/<repo>/commits 结构
    expect(url.match(/\/repos\//g)?.length).toBe(1)
  })

  it('owner/repo 中的 # 片段符应被编码', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(makeRequest('?owner=a%23b&repo=d'))

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('/repos/a%23b/d/commits')
  })

  it('per_page=100 上边界应放行', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    const response = await GET(makeRequest('?owner=o&repo=r&per_page=100'))

    expect(response.status).toBe(200)
  })

  it('per_page=101 应返回 400 且不发起请求', async () => {
    const response = await GET(makeRequest('?owner=o&repo=r&per_page=101'))

    expect(response.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('page=0 应返回 400', async () => {
    const response = await GET(makeRequest('?owner=o&repo=r&page=0'))

    expect(response.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('缺少 owner 或 repo 应返回 400', async () => {
    const response = await GET(makeRequest('?repo=r'))

    expect(response.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('GitHub 401 应返回 401 且不泄露 token', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => 'Bad credentials',
      headers: new Headers(),
    } as unknown as Response)

    const response = await GET(makeRequest('?owner=o&repo=r'))
    const data: any = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toContain('invalid or expired')
    expect(JSON.stringify(data)).not.toContain('test-token')
  })

  it('GitHub 403 带 x-ratelimit-reset 时提示应包含 ISO 时间', async () => {
    const reset = Math.floor(Date.now() / 1000) + 3600
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => 'rate limit exceeded',
      headers: new Headers({ 'x-ratelimit-reset': String(reset) }),
    } as unknown as Response)

    const response = await GET(makeRequest('?owner=o&repo=r'))
    const data: any = await response.json()

    expect(response.status).toBe(429)
    expect(data.error).toContain('rate limit exceeded')
    expect(data.error).toContain(new Date(reset * 1000).toISOString())
  })

  it('GitHub 403 无 reset 头时提示应包含重试建议', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => 'rate limit exceeded',
      headers: new Headers(),
    } as unknown as Response)

    const response = await GET(makeRequest('?owner=o&repo=r'))
    const data: any = await response.json()

    expect(response.status).toBe(429)
    expect(data.error).toContain('try again later')
  })

  it('GitHub 404 应返回 404 并带上 owner/repo', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: async () => 'Not Found',
      headers: new Headers(),
    } as unknown as Response)

    const response = await GET(makeRequest('?owner=nobody&repo=missing'))
    const data: any = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toContain('nobody/missing')
    expect(data.owner).toBe('nobody')
    expect(data.repo).toBe('missing')
  })

  it('GitHub 返回非数组时应返回 502 并记录错误日志', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse({ not: 'an array' }))

    const response = await GET(makeRequest('?owner=o&repo=r'))

    expect(response.status).toBe(502)
    expect(logger.error).toHaveBeenCalled()
  })

  it('fetch 抛网络错误时应返回 500 并记录错误日志', async () => {
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('Network error'))

    const response = await GET(makeRequest('?owner=o&repo=r'))

    expect(response.status).toBe(500)
    expect(logger.error).toHaveBeenCalled()
  })

  it('未配置 GITHUB_TOKEN 时应告警但请求仍成功', async () => {
    delete process.env.GITHUB_TOKEN
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    const response = await GET(makeRequest('?owner=o&repo=r'))

    expect(response.status).toBe(200)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('GITHUB_TOKEN not configured')
    )
    const headers = (vi.mocked(global.fetch).mock.calls[0][1] as any).headers
    expect(headers.Authorization).toBeUndefined()
  })

  it('响应为空数组时应返回 success 且 data 为空数组', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    const response = await GET(makeRequest('?owner=o&repo=r'))
    const data: any = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toEqual([])
    expect(data.pagination).toMatchObject({ page: 1, per_page: 30, total: 0 })
  })

  it('pagination 应回显请求的 page 与 per_page', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    const response = await GET(makeRequest('?owner=o&repo=r&page=4&per_page=7'))
    const data: any = await response.json()

    expect(data.pagination.page).toBe(4)
    expect(data.pagination.per_page).toBe(7)
  })

  it('Link header 存在时 pagination.total 仍为 0（现行契约不解析 total）', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      okResponse([], {
        link: '<https://api.github.com/repos/o/r/commits?page=2>; rel="next", <https://api.github.com/repos/o/r/commits?page=5>; rel="last"',
      })
    )

    const response = await GET(makeRequest('?owner=o&repo=r'))
    const data: any = await response.json()

    // 现行契约：GitHub Link header 不含总数，parseTotalFromLinkHeader 恒返回 0
    expect(data.pagination.total).toBe(0)
    expect(data.pagination).not.toHaveProperty('total_pages')
  })

  it('没有 Link header 时 pagination.total 为 0', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    const response = await GET(makeRequest('?owner=o&repo=r'))
    const data: any = await response.json()

    expect(data.pagination.total).toBe(0)
  })
})
