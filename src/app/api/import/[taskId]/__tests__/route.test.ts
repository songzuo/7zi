/**
 * R317-A — GET/DELETE /api/import/[taskId] 契约测试
 *
 * 实现要点（以 src/app/api/import/[taskId]/route.ts 为准）：
 * - 动态路由 params 是 Promise，必须 await params。
 * - 鉴权走 requireBearerAuth：无/非 Bearer/空 token → 401；token 无效 → 401。
 * - GET：空 taskId → 400 { error: '缺少 taskId 参数' }（R318-B D4，与同族路由口径对齐）；
 *   getTask 返回 undefined → 404 { error: '任务不存在' }；
 *   成功 → 200 { success, task, progress }（progress 来自 getProgress(taskId)）。
 * - DELETE：空 taskId → 400 { error: '缺少 taskId 参数' }；cancelTask 返回 false → 400 { error: '无法取消任务' }；
 *   成功 → 200 { success, message: '任务已取消' }。
 * - 异常 → 500 { error: <原始 error.message> }。
 *
 * mock 边界：@/lib/auth/service（token 校验）、@/lib/import（dataImportService）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
  getTask: vi.fn(),
  getProgress: vi.fn(),
  cancelTask: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: (...a: unknown[]) => h.authenticateToken(...a),
}))

vi.mock('@/lib/import', () => ({
  dataImportService: {
    getTask: (...a: unknown[]) => h.getTask(...a),
    getProgress: (...a: unknown[]) => h.getProgress(...a),
    cancelTask: (...a: unknown[]) => h.cancelTask(...a),
  },
}))

import { GET, DELETE } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function importReq(method: 'GET' | 'DELETE', token?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/import/task-1', {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const params = (taskId: string) => ({ params: Promise.resolve({ taskId }) })

const task = {
  id: 'task-1',
  fileName: 'data.csv',
  fileSize: 1024,
  filePath: '/tmp/data.csv',
  status: 'processing',
  progress: 42,
  totalRows: 100,
  processedRows: 42,
  successRows: 40,
  failedRows: 2,
  skippedRows: 0,
}

beforeEach(() => {
  vi.clearAllMocks()
  h.authenticateToken.mockResolvedValue({
    user: { id: 'user-1' },
    context: { userId: 'user-1', email: 'a@b.c', role: 'user', roles: ['user'], permissions: [] },
  })
  // 真实实现是 Map 查找：未知 id → undefined
  h.getTask.mockImplementation((taskId: string) => (taskId === '' ? undefined : { ...task, id: taskId }))
  h.getProgress.mockReturnValue({
    taskId: 'task-1',
    status: 'processing',
    progress: 42,
    totalRows: 100,
    processedRows: 42,
    successRows: 40,
    failedRows: 2,
    skippedRows: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
  })
  h.cancelTask.mockReturnValue(true)
})

describe('GET /api/import/[taskId] —— 成功路径', () => {
  it('任务存在 → 200，回显 task 与 progress', async () => {
    const res = await GET(importReq('GET', VALID_TOKEN), params('task-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.task.id).toBe('task-1')
    expect(body.task.fileName).toBe('data.csv')
    expect(body.progress.progress).toBe(42)
    expect(h.getTask).toHaveBeenCalledWith('task-1')
    expect(h.getProgress).toHaveBeenCalledWith('task-1')
  })

  it('params 为 Promise：await 后取到的 taskId 正确传入服务层', async () => {
    const res = await GET(importReq('GET', VALID_TOKEN), { params: Promise.resolve({ taskId: 'task-9' }) })
    expect(res.status).toBe(200)
    expect(h.getTask).toHaveBeenCalledWith('task-9')
  })
})

describe('GET /api/import/[taskId] —— 鉴权失败', () => {
  it('无 Authorization → 401 且不查任务', async () => {
    const res = await GET(importReq('GET'), params('task-1'))
    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/import/task-1', {
        headers: { authorization: 'Token abcdefghij' },
      }),
      params('task-1')
    )
    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
  })

  it('Bearer 后为空串 → 401', async () => {
    const res = await GET(importReq('GET', '   '), params('task-1'))
    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
  })

  it('token 校验失败 → 401', async () => {
    h.authenticateToken.mockResolvedValue(null)
    const res = await GET(importReq('GET', VALID_TOKEN), params('task-1'))
    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
  })

  it('DELETE 无 Authorization → 401 且不取消任务', async () => {
    const res = await DELETE(importReq('DELETE'), params('task-1'))
    expect(res.status).toBe(401)
    expect(h.cancelTask).not.toHaveBeenCalled()
  })
})

describe('GET /api/import/[taskId] —— 边界与异常', () => {
  it('任务不存在 → 404', async () => {
    h.getTask.mockReturnValue(undefined)
    const res = await GET(importReq('GET', VALID_TOKEN), params('ghost'))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('任务不存在')
  })

  it('【修复后】空 taskId → 400 且不查任务（与同族路由 export/jobs/[jobId]、audit/logs/[id] 口径对齐）', async () => {
    const res = await GET(importReq('GET', VALID_TOKEN), params(''))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少 taskId 参数')
    expect(h.getTask).not.toHaveBeenCalled()
    expect(h.getProgress).not.toHaveBeenCalled()
  })

  it('超长 / 特殊字符 taskId 原样透传（不做形态校验）', async () => {
    const weird = 'x'.repeat(512)
    const res = await GET(importReq('GET', VALID_TOKEN), params(weird))
    expect(res.status).toBe(200)
    expect(h.getTask).toHaveBeenCalledWith(weird)
  })

  it('服务层抛错 → 500 且回显原始 error.message', async () => {
    h.getTask.mockImplementation(() => {
      throw new Error('store down')
    })
    const res = await GET(importReq('GET', VALID_TOKEN), params('task-1'))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('store down')
  })
})

describe('DELETE /api/import/[taskId] —— 取消', () => {
  it('取消成功 → 200 { success, message: "任务已取消" }', async () => {
    const res = await DELETE(importReq('DELETE', VALID_TOKEN), params('task-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.message).toBe('任务已取消')
    expect(h.cancelTask).toHaveBeenCalledWith('task-1')
  })

  it('无法取消（任务不存在或已结束）→ 400', async () => {
    h.cancelTask.mockReturnValue(false)
    const res = await DELETE(importReq('DELETE', VALID_TOKEN), params('task-1'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('无法取消任务')
  })

  it('【修复后】空 taskId → 400 且不调用 cancelTask', async () => {
    const res = await DELETE(importReq('DELETE', VALID_TOKEN), params(''))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少 taskId 参数')
    expect(h.cancelTask).not.toHaveBeenCalled()
  })

  it('取消抛错 → 500 且回显原始 error.message', async () => {
    h.cancelTask.mockImplementation(() => {
      throw new Error('store down')
    })
    const res = await DELETE(importReq('DELETE', VALID_TOKEN), params('task-1'))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('store down')
  })
})
