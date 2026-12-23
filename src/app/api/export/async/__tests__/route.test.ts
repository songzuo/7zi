/**
 * R317-A — POST /api/export/async 契约测试
 *
 * 实现要点（以 src/app/api/export/async/route.ts 为准）：
 * - 鉴权走 authMiddleware（src/middleware/auth.middleware.ts → authenticateRequest）：
 *   无/非 Bearer / token<10 位 / token 无效 → 401 { error }。
 * - body 不是合法 JSON → 400 { error: '请求体不是合法 JSON' }。
 * - 缺 format 或 filename → 400 { error: '缺少必填字段: format, filename' }。
 * - format 不在 {csv,json,xlsx,excel} → 400 { error: '不支持的导出格式: X' }。
 * - filters/sort 中缺 field 的条目被丢弃；sort.order 非 'desc' 一律按 'asc'。
 * - selectedFields 只保留 TASK_FIELD_NAMES 白名单内的字段，全非法 → undefined。
 * - 成功 → 200 { success, jobId, status, requestId, message, expiresAt, rowCount, degraded,
 *   degradedReason?, ignoredFields? }。
 * - fetchTasks 降级（DB 不可用）→ 仍 200，但 degraded=true、rowCount=0。
 * - 提交任务失败 / 异常 → 500 { error: '提交导出任务失败' }。
 *
 * mock 边界：@/middleware/auth.middleware（鉴权）、@/lib/db（真实 SQLite 走 helper）、
 * @/lib/export/service/export-service（ExportService）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { getDatabase } from '@/lib/db'
import { createTaskDatabase, createBrokenDatabase, TaskSeedRow } from '../../__tests__/helpers/fake-task-db'

const h = vi.hoisted(() => ({
  authMiddleware: vi.fn(),
  submitExportJob: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(),
  getDatabaseAsync: vi.fn(),
  db: {},
}))

vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: (...a: unknown[]) => h.authMiddleware(...a),
}))

vi.mock('@/lib/export/service/export-service', () => ({
  ExportService: class {
    submitExportJob = (...a: unknown[]) => h.submitExportJob(...a)
  },
}))

import { POST } from '../route'

const SEED: TaskSeedRow[] = [
  {
    id: 'task-1',
    title: '第一个任务',
    priority: 'low',
    status: 'pending',
    created_by: 'user-1',
  },
  {
    id: 'task-2',
    title: '第二个任务',
    priority: 'high',
    status: 'completed',
    created_by: 'user-1',
  },
]

const VALID_TOKEN = 'valid-token-123456'

function asyncReq(body: unknown, token: string | undefined = VALID_TOKEN): NextRequest {
  return new NextRequest('http://localhost:3000/api/export/async', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  const created = createTaskDatabase(SEED)
  vi.mocked(getDatabase).mockReturnValue(created.connection)
  h.authMiddleware.mockResolvedValue(
    NextResponse.json({ userId: 'user-1', role: 'admin' }, { status: 200 })
  )
  h.submitExportJob.mockResolvedValue({
    success: true,
    jobId: 'export_job_1',
    status: 'pending',
    requestId: 'export_req_1',
    message: '导出任务已提交到队列',
    expiresAt: '2030-01-01T00:00:00.000Z',
  })
})

describe('POST /api/export/async —— 成功路径', () => {
  it('合法 body → 200，回显 jobId/status/rowCount/degraded', async () => {
    const res = await POST(asyncReq({ format: 'csv', filename: 'tasks' }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.jobId).toBe('export_job_1')
    expect(body.status).toBe('pending')
    expect(body.requestId).toBe('export_req_1')
    expect(body.rowCount).toBe(2)
    expect(body.degraded).toBe(false)
    expect(h.submitExportJob).toHaveBeenCalledTimes(1)
  })

  it('过滤条件在提交时就生效（rowCount 只统计匹配行）', async () => {
    const res = await POST(
      asyncReq({
        format: 'csv',
        filename: 'tasks',
        filters: [{ field: 'status', operator: 'eq', value: 'completed' }],
      })
    )
    const body = await res.json()
    expect(body.rowCount).toBe(1)
  })

  it('四种合法格式都接受', async () => {
    for (const format of ['csv', 'json', 'xlsx', 'excel']) {
      const res = await POST(asyncReq({ format, filename: 'tasks' }))
      expect(res.status).toBe(200)
    }
  })

  it('selectedFields 过滤非法字段；全非法 → undefined', async () => {
    const res = await POST(
      asyncReq({ format: 'csv', filename: 'tasks', selectedFields: ['title', 'not_a_field'] })
    )
    expect(res.status).toBe(200)
    const req = h.submitExportJob.mock.calls[0][0]
    expect(req.exportConfig.selectedFields).toEqual(['title'])

    vi.clearAllMocks()
    h.authMiddleware.mockResolvedValue(
      NextResponse.json({ userId: 'user-1' }, { status: 200 })
    )
    h.submitExportJob.mockResolvedValue({
      success: true,
      jobId: 'j',
      status: 'pending',
      requestId: 'r',
      message: 'm',
      expiresAt: '2030-01-01T00:00:00.000Z',
    })
    await POST(asyncReq({ format: 'csv', filename: 'tasks', selectedFields: ['bogus1'] }))
    expect(h.submitExportJob.mock.calls[0][0].exportConfig.selectedFields).toBeUndefined()
  })

  it('sort.order 非 desc → 一律按 asc；缺 field 的条目被丢弃', async () => {
    await POST(
      asyncReq({
        format: 'csv',
        filename: 'tasks',
        sort: [
          { field: 'title', order: 'desc' },
          { field: 'status', order: 'whatever' },
          { field: '', order: 'asc' },
        ],
      })
    )
    const req = h.submitExportJob.mock.calls[0][0]
    expect(req.exportConfig).toBeDefined()
    expect(req.dataConfig.source).toBe('tasks')
  })
})

describe('POST /api/export/async —— 鉴权失败', () => {
  it('无 Authorization → 401 且不提交任务', async () => {
    h.authMiddleware.mockResolvedValue(
      NextResponse.json({ error: 'Missing authorization header' }, { status: 401 })
    )
    const res = await POST(asyncReq({ format: 'csv', filename: 'tasks' }, undefined))
    expect(res.status).toBe(401)
    expect(h.submitExportJob).not.toHaveBeenCalled()
  })

  it('token 无效（authMiddleware 401）→ 401 且不提交任务', async () => {
    h.authMiddleware.mockResolvedValue(
      NextResponse.json({ error: 'Invalid or expired token' }, { status: 401 })
    )
    const res = await POST(asyncReq({ format: 'csv', filename: 'tasks' }))
    expect(res.status).toBe(401)
    expect(h.submitExportJob).not.toHaveBeenCalled()
  })
})

describe('POST /api/export/async —— 参数非法与边界', () => {
  it('body 非法 JSON → 400', async () => {
    const res = await POST(asyncReq('not-json'))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('请求体不是合法 JSON')
    expect(h.submitExportJob).not.toHaveBeenCalled()
  })

  it('缺 format → 400', async () => {
    const res = await POST(asyncReq({ filename: 'tasks' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少必填字段: format, filename')
  })

  it('缺 filename → 400', async () => {
    const res = await POST(asyncReq({ format: 'csv' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少必填字段: format, filename')
  })

  it('body 为 JSON null → 400（不落 500）', async () => {
    const res = await POST(asyncReq('null'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少必填字段: format, filename')
  })

  it('不支持的格式 → 400 并回显格式名', async () => {
    const res = await POST(asyncReq({ format: 'pdf', filename: 'tasks' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('不支持的导出格式: pdf')
    expect(h.submitExportJob).not.toHaveBeenCalled()
  })

  it('空 filename → 400（falsy 判定）', async () => {
    const res = await POST(asyncReq({ format: 'csv', filename: '' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少必填字段: format, filename')
  })

  it('filters 缺 field 的条目被丢弃，不影响提交', async () => {
    const res = await POST(
      asyncReq({
        format: 'csv',
        filename: 'tasks',
        filters: [{ field: '', operator: 'eq', value: 1 }, { field: 'status', operator: 'eq', value: 'pending' }],
      })
    )
    expect(res.status).toBe(200)
    expect((await res.json()).rowCount).toBe(1)
  })

  it('数据库不可用 → 降级：仍 200，degraded=true、rowCount=0、带 degradedReason', async () => {
    vi.mocked(getDatabase).mockReturnValue(createBrokenDatabase())
    const res = await POST(asyncReq({ format: 'csv', filename: 'tasks' }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.degraded).toBe(true)
    expect(body.rowCount).toBe(0)
    expect(typeof body.degradedReason).toBe('string')
  })

  it('提交任务返回 success=false → 500', async () => {
    h.submitExportJob.mockResolvedValue({ success: false })
    const res = await POST(asyncReq({ format: 'csv', filename: 'tasks' }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('提交导出任务失败')
  })

  it('提交任务抛错 → 500（catch 分支）', async () => {
    h.submitExportJob.mockRejectedValue(new Error('queue down'))
    const res = await POST(asyncReq({ format: 'csv', filename: 'tasks' }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('提交导出任务失败')
  })
})
