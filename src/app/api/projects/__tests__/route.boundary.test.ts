/**
 * Projects API Route - 边界回归测试
 *
 * 覆盖既有 route.test.ts 未覆盖的边界：
 * - 缺少 Authorization header → 401
 * - 无 project:create 权限（developer）→ 403
 * - 空 name / 非字符串 name → 400
 * - 非字符串 description → 400
 * - name 首尾空白应被 trim
 * - 空 description 应被接受
 * - 新建项目 id 应自增且唯一
 * - createdAt / updatedAt 应为合法 ISO 时间
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST } from '../route'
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

function makeRequest(method: string, body?: string, token?: string): NextRequest {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['authorization'] = `Bearer ${token}`
  return new NextRequest('http://localhost:3000/api/projects', {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
  })
}

describe('Projects API 边界回归', () => {
  beforeEach(() => {
    __resetProjectsStore()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('缺少 Authorization header 时 GET 应返回 401', async () => {
    const response = await GET(makeRequest('GET'))
    const data: any = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
  })

  it('缺少 Authorization header 时 POST 应返回 401', async () => {
    const response = await POST(makeRequest('POST', JSON.stringify({ name: 'x' })))
    const data: any = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
  })

  it('未知 token 应返回 401', async () => {
    const response = await GET(makeRequest('GET', undefined, 'ghost'))
    const data: any = await response.json()

    expect(response.status).toBe(401)
    expect(data.error).toContain('Invalid or expired token')
  })

  it('developer（无 project:create）POST 应返回 403', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: 'Denied' }), 'user-3')
    )
    const data: any = await response.json()

    expect(response.status).toBe(403)
    expect(data.success).toBe(false)
    expect(data.error).toContain('project:create')
  })

  it('developer GET 应返回 200 且带 isOwner 标记', async () => {
    const response = await GET(makeRequest('GET', undefined, 'user-3'))
    const data: any = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data.every((p: any) => typeof p.isOwner === 'boolean')).toBe(true)
  })

  it('缺少 name 的 POST 应返回 400', async () => {
    const response = await POST(makeRequest('POST', JSON.stringify({}), 'user-2'))
    const data: any = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('name 为空字符串应返回 400', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: '   ' }), 'user-2')
    )

    expect(response.status).toBe(400)
  })

  it('name 为非字符串应返回 400', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: 123 }), 'user-2')
    )

    expect(response.status).toBe(400)
  })

  it('description 为非字符串应返回 400', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: 'ok', description: 42 }), 'user-2')
    )

    expect(response.status).toBe(400)
  })

  // R327-A：非法 JSON 属客户端输入错误 → 400（不再兜成 500）。
  it('非法 JSON 应返回 400 且 success 为 false', async () => {
    const response = await POST(makeRequest('POST', 'not-json', 'user-2'))
    const data: any = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('name 与 description 应被 trim', async () => {
    const response = await POST(
      makeRequest(
        'POST',
        JSON.stringify({ name: '  Trimmed  ', description: '  Desc  ' }),
        'user-2'
      )
    )
    const data: any = await response.json()

    expect(data.data.name).toBe('Trimmed')
    expect(data.data.description).toBe('Desc')
  })

  it('空 description 应被接受为空字符串', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: 'Empty', description: '' }), 'user-2')
    )
    const data: any = await response.json()

    expect(response.status).toBe(201)
    expect(data.data.description).toBe('')
  })

  it('省略 description 时应默认为空字符串', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: 'NoDesc' }), 'user-2')
    )
    const data: any = await response.json()

    expect(response.status).toBe(201)
    expect(data.data.description).toBe('')
  })

  it('新建项目 id 应符合 project-<数字> 且互不重复', async () => {
    const first = await POST(
      makeRequest('POST', JSON.stringify({ name: 'P1' }), 'user-2')
    )
    const second = await POST(
      makeRequest('POST', JSON.stringify({ name: 'P2' }), 'user-2')
    )
    const d1: any = await first.json()
    const d2: any = await second.json()

    expect(d1.data.id).toMatch(/^project-\d+$/)
    expect(d2.data.id).toMatch(/^project-\d+$/)
    expect(d1.data.id).not.toBe(d2.data.id)
  })

  it('新建项目的 ownerId 应等于请求用户', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: 'Owned' }), 'user-2')
    )
    const data: any = await response.json()

    expect(data.data.ownerId).toBe('user-2')
  })

  it('createdAt 与 updatedAt 应为合法 ISO 时间', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: 'Stamped' }), 'user-2')
    )
    const data: any = await response.json()

    expect(new Date(data.data.createdAt).toISOString()).toBe(data.data.createdAt)
    expect(new Date(data.data.updatedAt).toISOString()).toBe(data.data.updatedAt)
  })

  it('新建项目应出现在之后的 GET 列表中', async () => {
    await POST(makeRequest('POST', JSON.stringify({ name: 'Visible' }), 'user-2'))

    const listResponse = await GET(makeRequest('GET', undefined, 'user-2'))
    const list: any = await listResponse.json()

    expect(list.data.some((p: any) => p.name === 'Visible')).toBe(true)
  })

  it('响应体应始终包含 success 与 timestamp 字段', async () => {
    const response = await GET(makeRequest('GET', undefined, 'user-2'))
    const data: any = await response.json()

    expect(data).toHaveProperty('success')
    expect(data).toHaveProperty('timestamp')
  })

  it('JSON 数组 body 应返回 400（不是对象）', async () => {
    const response = await POST(makeRequest('POST', JSON.stringify(['a']), 'user-2'))
    const data: any = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('JSON null body 应返回 400', async () => {
    const response = await POST(makeRequest('POST', 'null', 'user-2'))
    const data: any = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('超长 name 应被接受但不截断（非空即合法）', async () => {
    const longName = 'n'.repeat(500)
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: longName }), 'user-2')
    )
    const data: any = await response.json()

    expect(response.status).toBe(201)
    expect(data.data.name).toHaveLength(500)
  })

  it('name 含中文与 emoji 应原样保留', async () => {
    const response = await POST(
      makeRequest('POST', JSON.stringify({ name: '环球旅行 🌍' }), 'user-2')
    )
    const data: any = await response.json()

    expect(response.status).toBe(201)
    expect(data.data.name).toBe('环球旅行 🌍')
  })

  it('store 重置后项目数应回到种子数量', async () => {
    await POST(makeRequest('POST', JSON.stringify({ name: 'Temp' }), 'user-2'))
    __resetProjectsStore()

    const listResponse = await GET(makeRequest('GET', undefined, 'user-2'))
    const list: any = await listResponse.json()

    expect(list.data).toHaveLength(2)
    expect(list.data.some((p: any) => p.name === 'Temp')).toBe(false)
  })
})