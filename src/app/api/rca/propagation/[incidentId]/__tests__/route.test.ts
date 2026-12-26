/**
 * RCA Propagation Tests
 * /api/rca/propagation/[incidentId] - Propagation chain
 *
 * R321-A：原文件从 '../propagation/[incidentId]/route' 引入路由 —— 但本文件位于
 * propagation/[incidentId]/__tests__/ 下，'..' 已经是 [incidentId] 目录，
 * 路径解析为 propagation/[incidentId]/propagation/[incidentId]/route（不存在）
 * → Failed to resolve import。现改为从 '../route' 引入。
 *
 * 鉴权说明：路由用 requireBearerAuth 守门，只有 401（无/无效 token），没有 403 分支。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'unauthorized',
  analyzePropagationChain: vi.fn(),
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
    analyzePropagationChain: boundary.analyzePropagationChain,
  }),
}))

import { NextRequest } from 'next/server'
import { GET, POST } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.analyzePropagationChain.mockReturnValue({
    nodes: [{ id: 'n1', service: 'api-gateway' }],
    edges: [],
  })
})

const mkGet = (id = 'sample', qs = '') =>
  new NextRequest(`http://localhost/api/rca/propagation/${id}${qs}`, { method: 'GET' })

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/rca/propagation/sample', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const ctx = (incidentId: string) => ({ params: Promise.resolve({ incidentId }) })

describe('GET /api/rca/propagation/[incidentId]', () => {
  it('返回传播链分析', async () => {
    const res = await GET(mkGet('sample'), ctx('sample'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.incidentId).toBe('sample')
    expect(data.propagationChain.nodes).toHaveLength(1)
  })

  it('鉴权失败 401：无凭据不分析', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet('sample'), ctx('sample'))
    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(boundary.analyzePropagationChain).not.toHaveBeenCalled()
  })

  it('参数非法/边界：symptoms 参数非法 JSON → 回退到 sample symptoms', async () => {
    const res = await GET(mkGet('sample', '?symptoms=not-json'), ctx('sample'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.analyzePropagationChain).toHaveBeenCalledTimes(1)
  })

  it('参数非法/边界：symptoms 非数组 → 回退到 sample symptoms', async () => {
    const res = await GET(mkGet('sample', '?symptoms={"a":1}'), ctx('sample'))
    expect(res.status).toBe(200)
    expect(boundary.analyzePropagationChain).toHaveBeenCalledTimes(1)
  })

  it('参数非法/边界：空 incidentId 仍返回传播链（incidentId 原样透传）', async () => {
    const res = await GET(mkGet(''), ctx(''))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.incidentId).toBe('')
  })

  it('参数非法：分析抛异常 → 500', async () => {
    boundary.analyzePropagationChain.mockImplementation(() => {
      throw new Error('propagation boom')
    })
    const res = await GET(mkGet('sample'), ctx('sample'))
    expect(res.status).toBe(500)
    const data = await res.json()
    expect(data.error).toBe('Failed to analyze propagation chain')
  })
})

describe('POST /api/rca/propagation/[incidentId]', () => {
  it('分析成功', async () => {
    const res = await POST(mkPost({ symptoms: [{ id: 's1', name: 'latency' }] }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.propagationChain.nodes).toHaveLength(1)
  })

  it('鉴权失败 401：无凭据不分析', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST(mkPost({ symptoms: [] }))
    expect(res.status).toBe(401)
    expect(boundary.analyzePropagationChain).not.toHaveBeenCalled()
  })

  it('参数非法：缺 symptoms → 400', async () => {
    const res = await POST(mkPost({}))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('Invalid symptoms data')
    expect(boundary.analyzePropagationChain).not.toHaveBeenCalled()
  })

  it('参数非法：symptoms 非数组 → 400', async () => {
    const res = await POST(mkPost({ symptoms: 'nope' }))
    expect(res.status).toBe(400)
    expect(boundary.analyzePropagationChain).not.toHaveBeenCalled()
  })

  it('参数非法：body 不是 JSON → 400（R329-A 新契约）', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/rca/propagation/sample', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not-json',
      })
    )
    expect(res.status).toBe(400)
    expect(boundary.analyzePropagationChain).not.toHaveBeenCalled()
  })
})
