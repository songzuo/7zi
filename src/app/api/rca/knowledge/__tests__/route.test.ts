/**
 * RCA Knowledge Tests
 * /api/rca/knowledge - Query / add / learn / delete knowledge base
 *
 * R321-A：原文件从 '../knowledge/route' 引入路由 —— 但本文件位于
 * knowledge/__tests__/ 下，'..' 已经是 knowledge 目录，
 * '../knowledge/route' 解析为 knowledge/knowledge/route（不存在）→ Failed to resolve import。
 * 现改为从 '../route' 引入。
 *
 * 鉴权说明：路由用 requireBearerAuth 守门，只有 401（无/无效 token），
 * 不做 RBAC，故没有 403 分支。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'unauthorized',
  kb: {
    getAll: vi.fn(),
    getById: vi.fn(),
    addKnownIssue: vi.fn(),
    removeById: vi.fn(),
    clear: vi.fn(),
    learnFromIncident: vi.fn(),
  },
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
    getKnowledgeBase: () => boundary.kb,
  }),
}))

import { NextRequest } from 'next/server'
import { GET, POST, PUT, DELETE } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.kb.getAll.mockReturnValue([])
  boundary.kb.removeById.mockReturnValue(true)
})

const mkGet = (qs = '') =>
  new NextRequest(`http://localhost/api/rca/knowledge${qs}`, { method: 'GET' })

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/rca/knowledge', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const mkPut = (body: unknown) =>
  new NextRequest('http://localhost/api/rca/knowledge', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const mkDelete = (qs = '') =>
  new NextRequest(`http://localhost/api/rca/knowledge${qs}`, { method: 'DELETE' })

const issue = (over: Record<string, unknown> = {}) => ({
  id: 'known-1',
  title: 'Database Connection Pool Exhaustion',
  description: 'Connection pool exhausted due to slow queries',
  rootCause: 'Missing database indexes',
  symptoms: ['high_latency'],
  resolution: 'Add appropriate indexes',
  occurrences: 5,
  lastOccurred: 1,
  firstOccurred: 2,
  tags: ['database', 'performance'],
  affectedServices: ['database', 'api-gateway'],
  fixVerified: true,
  ...over,
})

describe('GET /api/rca/knowledge', () => {
  it('查询知识库 → 200', async () => {
    boundary.kb.getAll.mockReturnValue([issue()])
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.count).toBe(1)
    expect(data.issues[0].id).toBe('known-1')
  })

  it('鉴权失败 401：无凭据不查库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet())
    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.success).toBe(false)
    expect(boundary.kb.getAll).not.toHaveBeenCalled()
  })

  it('参数非法/边界：按 q 过滤无命中 → count=0', async () => {
    boundary.kb.getAll.mockReturnValue([issue()])
    const res = await GET(mkGet('?q=zzzz-not-exist'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.count).toBe(0)
  })

  it('参数非法/边界：空 q 参数返回全量', async () => {
    boundary.kb.getAll.mockReturnValue([issue()])
    const res = await GET(mkGet('?q='))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.count).toBe(1)
  })

  it('参数非法：知识库读取异常 → 500', async () => {
    boundary.kb.getAll.mockImplementation(() => {
      throw new Error('kb boom')
    })
    const res = await GET(mkGet())
    expect(res.status).toBe(500)
    const data = await res.json()
    expect(data.error).toBe('Failed to query knowledge base')
  })
})

describe('POST /api/rca/knowledge', () => {
  it('新增知识 → 200', async () => {
    const res = await POST(
      mkPost({ title: 't', rootCause: 'rc', resolution: 'r', description: 'd' })
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.message).toBe('Knowledge added successfully')
    expect(boundary.kb.addKnownIssue).toHaveBeenCalledTimes(1)
    expect(data.issue.symptoms).toEqual([])
    expect(data.issue.tags).toEqual([])
    expect(data.issue.fixVerified).toBe(false)
  })

  it('鉴权失败 401：无凭据不写入', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST(mkPost({ title: 't', rootCause: 'rc', resolution: 'r' }))
    expect(res.status).toBe(401)
    expect(boundary.kb.addKnownIssue).not.toHaveBeenCalled()
  })

  it('参数非法：缺 title/rootCause/resolution → 400', async () => {
    const res = await POST(mkPost({ title: 't' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('Missing required fields: title, rootCause, resolution')
    expect(boundary.kb.addKnownIssue).not.toHaveBeenCalled()
  })

  it('参数非法：body 不是 JSON → 400（R329-A 新契约）', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/rca/knowledge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not-json',
      })
    )
    expect(res.status).toBe(400)
    expect(boundary.kb.addKnownIssue).not.toHaveBeenCalled()
  })
})

describe('PUT /api/rca/knowledge', () => {
  it('从事故学习 → 200', async () => {
    const res = await PUT(
      mkPut({
        incident: { id: 'inc-1', title: 'boom' },
        resolution: { solution: 'restart' },
      })
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.message).toBe('Learned from incident successfully')
    expect(boundary.kb.learnFromIncident).toHaveBeenCalledTimes(1)
  })

  it('鉴权失败 401：无凭据不学习', async () => {
    boundary.authMode = 'unauthorized'
    const res = await PUT(mkPut({ incident: { id: 'inc-1' }, resolution: { solution: 'x' } }))
    expect(res.status).toBe(401)
    expect(boundary.kb.learnFromIncident).not.toHaveBeenCalled()
  })

  it('参数非法：缺 incident/resolution → 400', async () => {
    const res = await PUT(mkPut({ incident: { id: 'inc-1' } }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('Missing required fields: incident, resolution')
    expect(boundary.kb.learnFromIncident).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/rca/knowledge', () => {
  it('按 id 删除 → 200', async () => {
    const res = await DELETE(mkDelete('?id=known-1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.id).toBe('known-1')
    expect(boundary.kb.removeById).toHaveBeenCalledWith('known-1')
  })

  it('鉴权失败 401：无凭据不删除', async () => {
    boundary.authMode = 'unauthorized'
    const res = await DELETE(mkDelete('?id=known-1'))
    expect(res.status).toBe(401)
    expect(boundary.kb.removeById).not.toHaveBeenCalled()
  })

  it('参数非法/边界：id 不存在 → 404', async () => {
    boundary.kb.removeById.mockReturnValue(false)
    const res = await DELETE(mkDelete('?id=missing'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error).toBe('Knowledge base entry not found: missing')
  })

  it('参数非法/边界：无 id → 清空整个知识库', async () => {
    const res = await DELETE(mkDelete())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.message).toBe('Knowledge base cleared')
    expect(boundary.kb.clear).toHaveBeenCalledTimes(1)
  })
})
