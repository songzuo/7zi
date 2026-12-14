/**
 * Data Import API Route Tests
 *
 * 测试数据导入 API 端点：
 * - POST /api/data/import (导入)
 * - GET /api/data/import (历史)
 */

import { POST, GET } from '../route'
import { NextRequest } from 'next/server'

// Mock auth middleware
vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: vi.fn(() => new Response(null, { status: 200 })),
}))

describe('Data Import API - POST /api/data/import', () => {
  it('未接入真实导入存储层时应明确返回 501', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import', {
      method: 'POST',
      headers: {
        'x-user-id': 'user-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: [
          { id: '1', name: 'Test 1' },
          { id: '2', name: 'Test 2' },
        ],
        format: 'json',
        options: {
          skipDuplicates: true,
          validate: true,
        },
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(501)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
    expect(JSON.stringify(data)).not.toContain('"imported"')
  })

  it('应该验证导入数据格式', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import', {
      method: 'POST',
      headers: {
        'x-user-id': 'user-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: 'invalid format',
        format: 'json',
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('应该拒绝空数据', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import', {
      method: 'POST',
      headers: {
        'x-user-id': 'user-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: [],
        format: 'json',
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('BAD_REQUEST')
  })

  it('CSV 格式合法时仍返回 501（未接线）', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import', {
      method: 'POST',
      headers: {
        'x-user-id': 'user-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: [
          { id: '1', name: 'Test 1' },
          { id: '2', name: 'Test 2' },
        ],
        format: 'csv',
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(501)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('应该拒绝无效的格式参数', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import', {
      method: 'POST',
      headers: {
        'x-user-id': 'user-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: [{ id: '1' }],
        format: 'invalid',
      }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })
})

describe('Data Import API - GET /api/data/import', () => {
  it('导入历史未接线时应明确返回 501', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import?page=1&limit=10', {
      headers: {
        'x-user-id': 'user-1',
      },
    })

    const response = await GET(request)
    const data = await response.json()

    expect(response.status).toBe(501)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('应该验证分页参数', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import?page=0', {
      headers: {
        'x-user-id': 'user-1',
      },
    })

    const response = await GET(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('应该限制每页结果数量', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import?limit=101', {
      headers: {
        'x-user-id': 'user-1',
      },
    })

    const response = await GET(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  // R256-A 回归：NaN 分页参数不能穿透原边界检查（NaN 比较恒为 false）
  it('非数字分页参数应返回 400', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import?page=abc&limit=xyz', {
      headers: { 'x-user-id': 'user-1' },
    })
    const response = await GET(request)
    const data = await response.json()
    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('默认分页参数合法但历史未接线仍返回 501', async () => {
    const request = new NextRequest('http://localhost:3000/api/data/import', {
      headers: {
        'x-user-id': 'user-1',
      },
    })

    const response = await GET(request)
    const data = await response.json()

    expect(response.status).toBe(501)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })
})
