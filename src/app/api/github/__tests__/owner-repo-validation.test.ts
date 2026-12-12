/**
 * GitHub commits/issues 路由真实参数校验回归（安全报告 #6）。
 *
 * 与 route.boundary.test.ts 的区别：本文件不 mock '@/lib/api/validation'，
 * 直接走真实 zod schema，验证 owner/repo 的路径穿越/结构字符
 * （/ ? # % . .. 等）在触达上游 fetch 之前即被 400 拦截。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { GET as commitsGET } from '../commits/route'
import { GET as issuesGET } from '../issues/route'

global.fetch = vi.fn()

function okResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    headers: new Headers(),
  } as unknown as Response
}

const BAD_VALUES = ['a/b', 'a?b', 'a#b', 'a b', 'a%b', '..']

beforeEach(() => {
  vi.clearAllMocks()
  process.env.GITHUB_TOKEN = 'test-token'
})

afterEach(() => {
  delete process.env.GITHUB_TOKEN
})

describe('GitHub 路由 owner/repo 真实校验（#6）', () => {
  it.each(BAD_VALUES)('commits: owner=%s 应返回 400 且不请求上游', async (owner) => {
    const res = await commitsGET(
      new NextRequest(`http://localhost/api/github/commits?owner=${encodeURIComponent(owner)}&repo=r`)
    )
    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it.each(BAD_VALUES)('commits: repo=%s 应返回 400 且不请求上游', async (repo) => {
    const res = await commitsGET(
      new NextRequest(`http://localhost/api/github/commits?owner=o&repo=${encodeURIComponent(repo)}`)
    )
    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it.each(BAD_VALUES)('issues: owner=%s 应返回 400 且不请求上游', async (owner) => {
    const res = await issuesGET(
      new NextRequest(`http://localhost/api/github/issues?owner=${encodeURIComponent(owner)}&repo=r`)
    )
    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it.each(BAD_VALUES)('issues: repo=%s 应返回 400 且不请求上游', async (repo) => {
    const res = await issuesGET(
      new NextRequest(`http://localhost/api/github/issues?owner=o&repo=${encodeURIComponent(repo)}`)
    )
    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('合法 owner/repo 仍可正常代理（含点号与下划线仓库名）', async () => {
    vi.mocked(global.fetch).mockResolvedValue(okResponse([]))

    const res = await issuesGET(
      new NextRequest('http://localhost/api/github/issues?owner=songzuo&repo=my_repo.js')
    )
    expect(res.status).toBe(200)
    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('/repos/songzuo/my_repo.js/issues')
  })

  it('缺省 owner/repo 时仍回退到公开默认值并可代理', async () => {
    vi.mocked(global.fetch).mockResolvedValue(okResponse([]))

    const res = await commitsGET(new NextRequest('http://localhost/api/github/commits'))
    expect(res.status).toBe(200)
    const url = vi.mocked(global.fetch).mock.calls[0][0] as string
    expect(url).toContain('/repos/songzhuo/openclaw-workspace/commits')
  })
})
