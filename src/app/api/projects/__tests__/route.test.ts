/**
 * Projects API Route Tests
 *
 * 测试项目管理 API 路由的权限控制和响应
 * 契约：Bearer Token 鉴权（requireBearerAuth）+ 权限点校验
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST } from '../route'
import { __resetProjectsStore } from '@/lib/projects'

// Mock requireBearerAuth to control authentication per test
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
    // Map known tokens to user contexts (only known users/auth tokens pass)
    const users: Record<string, { userId: string; permissions: string[] }> = {
      'user-1': { userId: 'user-1', permissions: ['project:read', 'project:create', 'project:manage'] },
      'user-2': { userId: 'user-2', permissions: ['project:read', 'project:create', 'project:manage'] },
      'user-3': { userId: 'user-3', permissions: ['project:read'] },
    }
    // Unknown tokens (including 'non-existent', 'ghost', etc.) fail auth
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

describe('Projects API Route', () => {
  beforeEach(() => {
    __resetProjectsStore()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('GET /api/projects', () => {
    it('should return list of projects', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'authorization': 'Bearer user-2',
        },
      })

      const response = await GET(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.data).toBeDefined()
      expect(Array.isArray(data.data)).toBe(true)
    })

    it('should return 401 when Authorization header missing', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {},
      })

      const response = await GET(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(401)
      expect(data.success).toBe(false)
      expect(data.error).toContain('Authorization')
    })

    it('should return 401 when user not found', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'authorization': 'Bearer non-existent',
        },
      })

      const response = await GET(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(401)
      expect(data.success).toBe(false)
      expect(data.error).toContain('Invalid or expired token')
    })

    it('should include owner information in project list', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'authorization': 'Bearer user-2',
        },
      })

      const response = await GET(mockRequest)
      const data = await response.json()

      expect(data.data[0]).toHaveProperty('id')
      expect(data.data[0]).toHaveProperty('name')
      expect(data.data[0]).toHaveProperty('description')
      expect(data.data[0]).toHaveProperty('ownerId')
      expect(data.data[0]).toHaveProperty('isOwner')
    })

    it('should allow super admin to list projects', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'authorization': 'Bearer user-1',
        },
      })

      const response = await GET(mockRequest)

      expect(response.status).toBe(200)
    })

    it('should allow developer to list projects', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'authorization': 'Bearer user-3',
        },
      })

      const response = await GET(mockRequest)

      expect(response.status).toBe(200)
    })
  })

  describe('POST /api/projects', () => {
    beforeEach(() => {
      __resetProjectsStore()
    })

    it('should create a new project with valid data', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        headers: {
          'authorization': 'Bearer user-2',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'New Project',
          description: 'A new test project',
        }),
      })

      const response = await POST(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(201)
      expect(data.success).toBe(true)
      expect(data.data).toHaveProperty('id')
      expect(data.data.name).toBe('New Project')
      expect(data.data.description).toBe('A new test project')
    })

    it('should return 401 when Authorization header missing', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Test' }),
      })

      const response = await POST(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(401)
      expect(data.success).toBe(false)
    })

    it('should return 401 when user not found', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        headers: {
          'authorization': 'Bearer non-existent',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Test Project',
          description: 'Test',
        }),
      })

      const response = await POST(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(401)
      expect(data.success).toBe(false)
    })

    it('should return 403 when developer tries to create', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        headers: {
          'authorization': 'Bearer user-3',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Test',
        }),
      })

      const response = await POST(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(403)
      expect(data.success).toBe(false)
      expect(data.error).toContain('project:create')
    })
  })
})