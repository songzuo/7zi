/**
 * Projects Detail API Route Tests
 *
 * 契约：
 * - GET /api/projects/[id]：需 project:read，返回项目记录 + isOwner；不存在 → 404
 * - DELETE /api/projects/[id]：需 project:manage；不存在 → 404；成功 → success 信封
 * - 未认证（缺 Bearer）→ 401
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, DELETE } from '../route'
import { __resetProjectsStore } from '@/lib/projects'

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: vi.fn(async (request: NextRequest) => {
    const authHeader = request.headers.get('authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return {
        ok: false,
        response: Response.json(
          { success: false, error: 'Missing or invalid Authorization header' },
          { status: 401 },
        ),
      }
    }
    const token = authHeader.substring(7)
    const users: Record<string, { userId: string; permissions: string[] }> = {
      'user-1': { userId: 'user-1', permissions: ['project:read', 'project:create', 'project:manage'] },
      'user-2': { userId: 'user-2', permissions: ['project:read', 'project:create', 'project:manage'] },
      'user-3': { userId: 'user-3', permissions: ['project:read'] },
    }
    if (users[token]) {
      return { ok: true, user: users[token] }
    }
    return {
      ok: false,
      response: Response.json(
        { success: false, error: 'Invalid or expired token' },
        { status: 401 },
      ),
    }
  }),
}))

function makeRequest(method: string, id: string, token?: string): NextRequest {
  const headers: Record<string, string> = {}
  if (token) headers['authorization'] = `Bearer ${token}`
  return new NextRequest(`http://localhost:3000/api/projects/${id}`, { method, headers })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })

describe('Projects Detail API Route', () => {
  beforeEach(() => {
    __resetProjectsStore()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('GET /api/projects/[id]', () => {
    it('应返回指定项目并带 isOwner 标记', async () => {
      const response = await GET(makeRequest('GET', 'project-1', 'user-1'), params('project-1'))
      const data: any = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.data.id).toBe('project-1')
      expect(data.data.isOwner).toBe(true)
    })

    it('非拥有者读取时 isOwner 应为 false', async () => {
      const response = await GET(makeRequest('GET', 'project-1', 'user-2'), params('project-1'))
      const data: any = await response.json()

      expect(response.status).toBe(200)
      expect(data.data.isOwner).toBe(false)
    })

    it('项目不存在时应返回 404', async () => {
      const response = await GET(makeRequest('GET', 'ghost', 'user-1'), params('ghost'))
      const data: any = await response.json()

      expect(response.status).toBe(404)
      expect(data.success).toBe(false)
    })

    it('缺少 Authorization header 时应返回 401', async () => {
      const response = await GET(makeRequest('GET', 'project-1'), params('project-1'))
      const data: any = await response.json()

      expect(response.status).toBe(401)
      expect(data.success).toBe(false)
    })

    it('未知 token 应返回 401', async () => {
      const response = await GET(makeRequest('GET', 'project-1', 'nobody'), params('project-1'))

      expect(response.status).toBe(401)
    })
  })

  describe('DELETE /api/projects/[id]', () => {
    it('拥有 project:manage 的用户删除应成功', async () => {
      const response = await DELETE(makeRequest('DELETE', 'project-2', 'user-1'), params('project-2'))
      const data: any = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
    })

    it('删除后该项目应不再可读', async () => {
      await DELETE(makeRequest('DELETE', 'project-2', 'user-1'), params('project-2'))
      const response = await GET(makeRequest('GET', 'project-2', 'user-1'), params('project-2'))

      expect(response.status).toBe(404)
    })

    it('developer（无 project:manage）删除应返回 403', async () => {
      const response = await DELETE(makeRequest('DELETE', 'project-2', 'user-3'), params('project-2'))
      const data: any = await response.json()

      expect(response.status).toBe(403)
      expect(data.success).toBe(false)
      expect(data.error).toContain('project:manage')
    })

    it('删除不存在的项目应返回 404', async () => {
      const response = await DELETE(makeRequest('DELETE', 'ghost', 'user-1'), params('ghost'))
      const data: any = await response.json()

      expect(response.status).toBe(404)
      expect(data.success).toBe(false)
    })

    it('缺少 Authorization header 时应返回 401', async () => {
      const response = await DELETE(makeRequest('DELETE', 'project-2'), params('project-2'))

      expect(response.status).toBe(401)
    })
  })
})
