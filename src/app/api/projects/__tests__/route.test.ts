/**
 * Projects API Route Tests
 *
 * 测试项目管理 API 路由的权限控制和响应
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST } from '../route'
import { __resetProjectsStore } from '../store'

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
          'x-user-id': 'user-2',
        },
      })

      const response = await GET(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.data).toBeDefined()
      expect(Array.isArray(data.data)).toBe(true)
    })

    it('should return 401 when user id missing', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {},
      })

      const response = await GET(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(401)
      expect(data.success).toBe(false)
      expect(data.error).toContain('not found')
    })

    it('should return 401 when user not found', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'x-user-id': 'non-existent',
        },
      })

      const response = await GET(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(401)
      expect(data.success).toBe(false)
      expect(data.error).toContain('not found')
    })

    it('should include owner information in project list', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'x-user-id': 'user-2',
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
          'x-user-id': 'user-1',
        },
      })

      const response = await GET(mockRequest)

      expect(response.status).toBe(200)
    })

    it('should allow developer to list projects', async () => {
      const mockRequest = new NextRequest('http://localhost:3000/api/projects', {
        headers: {
          'x-user-id': 'user-3',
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
          'x-user-id': 'user-2',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'New Project',
          description: 'A new test project',
        }),
      })

      const response = await POST(mockRequest)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.data).toHaveProperty('id')
      expect(data.data.name).toBe('New Project')
      expect(data.data.description).toBe('A new test project')
    })

    it('should return 401 when user id missing', async () => {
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
          'x-user-id': 'non-existent',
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
          'x-user-id': 'user-3',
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