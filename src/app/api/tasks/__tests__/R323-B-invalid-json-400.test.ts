/**
 * R323-B 契约测试：tasks 子树 —— 非法 JSON / 非对象 body 语义应为 400（非 500）。
 *
 * 覆盖的改动点：
 *   - POST /api/tasks （src/app/api/tasks/route.ts）
 *
 * 覆盖：非法 JSON → 400、null body → 400、数组/标量 body → 400、
 *       正常 body → 201（成功路径语义不变）、鉴权失败 → 401。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  getDatabase: vi.fn(),
  withAuth: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  getDatabase: h.getDatabase,
}))

vi.mock('@/middleware/auth', () => ({
  withAuth: h.withAuth,
}))

vi.mock('@/lib/logger', async (importOriginal) => {
  const actual = (await importOriginal()) as any
  return {
    ...actual,
    default: {
      ...actual.default,
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    },
  }
})

import { POST } from '../route'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

let mockDb: any

beforeEach(() => {
  mockDb = {
    exec: vi.fn(),
    prepare: vi.fn().mockReturnValue({
      run: vi.fn(),
      get: vi.fn(),
      all: vi.fn(),
    }),
  }
  h.getDatabase.mockReturnValue(mockDb)
  // 默认：鉴权通过
  h.withAuth.mockImplementation((request: Request, handler: (req: Request, userId: string) => unknown) =>
    handler(request, 'user-123')
  )
})

afterEach(() => {
  vi.clearAllMocks()
})

function rawRequest(rawBody: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/tasks', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: rawBody,
  } as any)
}

describe('R323-B: tasks 子树 —— 非法 JSON body 语义（500 → 400）', () => {
  it('非法 JSON → 400，且不写库', async () => {
    const res = await POST(rawRequest('not-json'))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.success).toBe(false)
    expect(mockDb.exec).not.toHaveBeenCalled()
  })

  it('null body → 400，且不写库', async () => {
    const res = await POST(rawRequest('null'))
    expect(res.status).toBe(400)
    expect(mockDb.exec).not.toHaveBeenCalled()
  })

  it('数组 body → 400，且不写库', async () => {
    const res = await POST(rawRequest('[]'))
    expect(res.status).toBe(400)
    expect(mockDb.exec).not.toHaveBeenCalled()
  })

  it('标量 body → 400，且不写库', async () => {
    const res = await POST(rawRequest('42'))
    expect(res.status).toBe(400)
    expect(mockDb.exec).not.toHaveBeenCalled()
  })

  it('正常 body → 201（成功路径语义不变）', async () => {
    mockDb.prepare.mockReturnValue({
      run: vi.fn(),
      get: vi.fn().mockReturnValue({
        id: 'task-new',
        title: 'New Task',
        description: null,
        priority: 'medium',
        status: 'pending',
        due_date: null,
        created_by: 'user-123',
        assigned_to: null,
        created_at: '2026-03-23T10:00:00Z',
        updated_at: '2026-03-23T10:00:00Z',
      }),
    })

    const res = await POST(rawRequest(JSON.stringify({ title: 'New Task' })))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(body.data.title).toBe('New Task')
  })

  it('鉴权失败 → 401（维持既有语义）', async () => {
    h.withAuth.mockImplementation((request: Request) =>
      Promise.resolve(
        new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
          status: 401,
          headers: JSON_HEADERS,
        })
      )
    )

    const res = await POST(rawRequest('not-json'))
    expect(res.status).toBe(401)
    expect(mockDb.exec).not.toHaveBeenCalled()
  })
})
