/**
 * RCA Analyze Tests
 * /api/rca/analyze/[incidentId] - Analyze incident
 *
 * R321-A：原文件从 '../analyze/[incidentId]/route' 引入路由 —— 但本文件位于
 * analyze/[incidentId]/__tests__/ 下，'..' 已经是 [incidentId] 目录，
 * 路径解析为 analyze/[incidentId]/analyze/[incidentId]/route（不存在）→ Failed to resolve import。
 * 现改为从 '../route' 引入。
 *
 * 鉴权说明：路由用 requireBearerAuth 守门，只有 401（无/无效 token），没有 403 分支。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'unauthorized',
  analyze: vi.fn(),
}))

vi.mock('@/lib/auth/require-bearer', async () => {
  const { NextResponse } = await import('next/server')
  return {
    requireBearerAuth: async () => {
      if (boundary.authMode === 'unauthorized') {
        return {
          ok: false,
          response: NextResponse.json(
            { success: false, error: 'Missing or invalid Authorization header' },
            { status: 401 }
          ),
        }
      }
      return { ok: true, user: { userId: 'u1', roles: ['admin'] } }
    },
  }
})

vi.mock('@/lib/performance/root-cause-analysis', () => ({
  IntelligentRCA: class {},
  createIntelligentRCA: () => ({
    analyze: boundary.analyze,
  }),
}))

import { NextRequest } from 'next/server'
import { GET, POST } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.analyze.mockResolvedValue({
    rootCause: { summary: 'db index missing', confidence: 0.9 },
    recommendations: [],
  })
})

const mkGet = (id = 'sample') =>
  new NextRequest(`http://localhost/api/rca/analyze/${id}`, { method: 'GET' })

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/rca/analyze/sample', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const ctx = (incidentId: string) => ({ params: Promise.resolve({ incidentId }) })

const validIncident = {
  id: 'inc-1',
  title: 'boom',
  timestamp: 1700000000000,
  symptoms: [{ id: 's1', name: 'latency', value: 100, threshold: 50 }],
}

describe('GET /api/rca/analyze/[incidentId]', () => {
  it('返回分析报告', async () => {
    const res = await GET(mkGet('sample'), ctx('sample'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.report.rootCause.summary).toBe('db index missing')
    expect(boundary.analyze).toHaveBeenCalledTimes(1)
  })

  it('鉴权失败 401：无凭据不分析', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet('sample'), ctx('sample'))
    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(boundary.analyze).not.toHaveBeenCalled()
  })

  it('参数非法/边界：未知 incidentId → 404', async () => {
    const res = await GET(mkGet('does-not-exist'), ctx('does-not-exist'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error).toBe('Incident not found')
    expect(boundary.analyze).not.toHaveBeenCalled()
  })

  it('参数非法/边界：空 incidentId → 404', async () => {
    const res = await GET(mkGet(''), ctx(''))
    expect(res.status).toBe(404)
    expect(boundary.analyze).not.toHaveBeenCalled()
  })

  it('参数非法：分析抛异常 → 500', async () => {
    boundary.analyze.mockRejectedValue(new Error('analyze boom'))
    const res = await GET(mkGet('sample'), ctx('sample'))
    expect(res.status).toBe(500)
    const data = await res.json()
    expect(data.error).toBe('Failed to analyze incident')
  })
})

describe('POST /api/rca/analyze/[incidentId]', () => {
  it('分析成功', async () => {
    const res = await POST(mkPost(validIncident))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.analyze).toHaveBeenCalledTimes(1)
  })

  it('鉴权失败 401：无凭据不分析', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST(mkPost(validIncident))
    expect(res.status).toBe(401)
    expect(boundary.analyze).not.toHaveBeenCalled()
  })

  it('参数非法：缺 title → 400', async () => {
    const res = await POST(mkPost({ id: 'inc-1', timestamp: 1, symptoms: [] }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('Invalid incident data')
    expect(boundary.analyze).not.toHaveBeenCalled()
  })

  it('参数非法：symptoms 非数组 → 400', async () => {
    const res = await POST(
      mkPost({ id: 'inc-1', title: 't', timestamp: 1, symptoms: 'nope' })
    )
    expect(res.status).toBe(400)
    expect(boundary.analyze).not.toHaveBeenCalled()
  })

  it('参数非法：body 不是 JSON → 400（R329-A 新契约）', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/rca/analyze/sample', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not-json',
      })
    )
    expect(res.status).toBe(400)
    expect(boundary.analyze).not.toHaveBeenCalled()
  })
})
