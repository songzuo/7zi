/**
 * GitHub Issues API Route - 边界回归测试
 *
 * 该路由此前没有任何测试覆盖。覆盖要点：
 * - 参数校验失败 → 400，且不发起上游请求
 * - owner/repo 特殊字符必须做路径段编码（防路径穿越 / URL 结构破坏）
 * - GitHub 各错误码 → 401 / 403 / 404 / 5xx 映射
 * - 非数组响应 → 502
 * - pull request 应从 issues 结果中过滤掉
 * - Link header 不提供总数，pagination.total 恒为 0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '../route'
import { logger } from '@/lib/logger'

vi.mock('@/lib/api/validation', () => ({
  githubIssuesQuerySchema: { parse: vi.fn() },
  validateQuery: vi.fn((searchParams: URLSearchParams) => {
    const raw = Object.fromEntries(searchParams)
    if (!raw.owner || !raw.repo) {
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
        owner: raw.owner,
        repo: raw.repo,
        per_page: perPage,
        page,
        state: raw.state || 'all',
        labels: raw.labels || undefined,
        sort: raw.sort || 'created',
        direction: raw.direction || 'desc',
        since: raw.since || undefined,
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
  return new NextRequest(`http://localhost/api/github/issues${query}`, { method: 'GET' })
}

function okResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    headers: new Headers(headers),
  } as unknown as Response
}

describe('GitHub issues 边界回归', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GITHUB_TOKEN = 'test-token'
  })

  afterEach(() => {
    delete process.env.GITHUB_TOKEN
  })

  it('缺少 owner/repo 应返回 400 且不发起请求', async () => {
    const response = await GET(makeRequest(''))

    expect(response.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('owner 中的斜杠应被编码，不得撑破 URL 路径', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(makeRequest('?owner=a%2Fb&repo=c'))

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('/repos/a%2Fb/c/issues')
    expect(url.match(/\/repos\//g)?.length).toBe(1)
  })

  it('repo 中的空格应被编码为 %20', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(makeRequest('?owner=o&repo=my%20repo'))

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('/repos/o/my%20repo/issues')
  })

  it('默认分页参数应为 per_page=30&page=1&state=all', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(makeRequest('?owner=o&repo=r'))

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('per_page=30')
    expect(url).toContain('page=1')
    expect(url).toContain('state=all')
  })

  it('labels 与 since 应透传给 GitHub', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    await GET(makeRequest('?owner=o&repo=r&labels=bug&since=2024-01-01'))

    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('labels=bug')
    expect(url).toContain('since=2024-01-01')
  })

  it('pull request 应从结果中过滤掉', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      okResponse([
        { id: 1, number: 1, title: 'issue', state: 'open' },
        { id: 2, number: 2, title: 'pr', state: 'open', pull_request: { html_url: 'x' } },
      ])
    )

    const response = await GET(makeRequest('?owner=o&repo=r'))
    const data: any = await response.json()

    expect(response.status).toBe(200)
    expect(data.data).toHaveLength(1)
    expect(data.data[0].title).toBe('issue')
  })

  it('Link header 存在时 pagination.total 仍为 0（现行契约不解析 total）', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      okResponse([], {
        link: '<https://api.github.com/repos/o/r/issues?page=2>; rel="next", <https://api.github.com/repos/o/r/issues?page=7>; rel="last"',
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
    expect(data.owner).toBe('nobody')
    expect(data.repo).toBe('missing')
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
    expect(JSON.stringify(data)).not.toContain('test-token')
  })

  it('GitHub 403 应返回 429 并含重试建议', async () => {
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

  it('GitHub 500 应透传状态码', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'boom',
      headers: new Headers(),
    } as unknown as Response)

    const response = await GET(makeRequest('?owner=o&repo=r'))

    expect(response.status).toBe(500)
  })

  it('GitHub 返回非数组时应返回 502 并记录错误日志', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse({ nope: true }))

    const response = await GET(makeRequest('?owner=o&repo=r'))

    expect(response.status).toBe(502)
    expect(logger.error).toHaveBeenCalled()
  })

  it('fetch 抛错时应返回 500', async () => {
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('Network error'))

    const response = await GET(makeRequest('?owner=o&repo=r'))

    expect(response.status).toBe(500)
    expect(logger.error).toHaveBeenCalled()
  })

  it('未配置 GITHUB_TOKEN 时不应发送 Authorization 头', async () => {
    delete process.env.GITHUB_TOKEN
    vi.mocked(global.fetch).mockResolvedValueOnce(okResponse([]))

    const response = await GET(makeRequest('?owner=o&repo=r'))

    expect(response.status).toBe(200)
    const headers = (vi.mocked(global.fetch).mock.calls[0][1] as any).headers
    expect(headers.Authorization).toBeUndefined()
    expect(logger.warn).toHaveBeenCalled()
  })
})
