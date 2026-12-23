/**
 * R317-A — GET/DELETE /api/export/jobs/[jobId] 契约测试
 *
 * 实现要点（以 src/app/api/export/jobs/[jobId]/route.ts 为准）：
 * - 动态路由 params 是 Promise，必须 await params。
 * - 鉴权走 authMiddleware：失败 → 401（authMiddleware 返回非 200 的响应直接透传）。
 * - jobId 为空 → 400 { error: '缺少 jobId 参数' }。
 * - GET：getJobStatus 返回 null → 404 { error: '任务不存在' }；
 *   成功 → 200 { success, jobId, status, requestId, message, progress, resultUrl, expiresAt }。
 * - DELETE：cancelJob 返回 false → 退化尝试 deleteJob；仍失败 → 404 { error: '任务不存在或无法取消' }；
 *   deleteJob 成功 → 200 { success, message: '任务已删除' }；
 *   cancelJob 成功 → 200 { success, message: '任务已取消' }。
 * - 异常 → 500 { error: '查询任务状态失败' / '取消/删除任务失败' }。
 *
 * mock 边界：@/middleware/auth.middleware（鉴权）、@/lib/export/service/export-service（ExportService）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  authMiddleware: vi.fn(),
  getJobStatus: vi.fn(),
  cancelJob: vi.fn(),
  deleteJob: vi.fn(),
}))

vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: (...a: unknown[]) => h.authMiddleware(...a),
}))

vi.mock('@/lib/export/service/export-service', () => ({
  ExportService: class {
    getJobStatus = (...a: unknown[]) => h.getJobStatus(...a)
    cancelJob = (...a: unknown[]) => h.cancelJob(...a)
    deleteJob = (...a: unknown[]) => h.deleteJob(...a)
  },
}))

import { GET, DELETE } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function jobReq(method: 'GET' | 'DELETE', token?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/export/jobs/job-1', {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const params = (jobId: string) => ({ params: Promise.resolve({ jobId }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.authMiddleware.mockResolvedValue(
    NextResponse.json({ userId: 'user-1', role: 'admin' }, { status: 200 })
  )
  h.getJobStatus.mockResolvedValue({
    jobId: 'job-1',
    status: 'processing',
    requestId: 'export_req_1',
    message: '导出进行中',
    progress: { total: 100, processed: 10, percentage: 10, stage: 'exporting' },
    resultUrl: null,
    expiresAt: '2030-01-01T00:00:00.000Z',
  })
  h.cancelJob.mockResolvedValue(true)
  h.deleteJob.mockResolvedValue(true)
})

describe('GET /api/export/jobs/[jobId] —— 成功路径', () => {
  it('任务存在 → 200，回显 status/progress/resultUrl/expiresAt', async () => {
    const res = await GET(jobReq('GET', VALID_TOKEN), params('job-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.jobId).toBe('job-1')
    expect(body.status).toBe('processing')
    expect(body.progress.percentage).toBe(10)
    expect(body.expiresAt).toBe('2030-01-01T00:00:00.000Z')
    expect(h.getJobStatus).toHaveBeenCalledWith('job-1')
  })

  it('params 为 Promise：await 后取到的 jobId 正确传入服务层', async () => {
    const res = await GET(jobReq('GET', VALID_TOKEN), { params: Promise.resolve({ jobId: 'job-9' }) })
    expect(res.status).toBe(200)
    expect(h.getJobStatus).toHaveBeenCalledWith('job-9')
  })
})

describe('GET /api/export/jobs/[jobId] —— 鉴权失败', () => {
  it('无 Authorization → 401 且不查任务', async () => {
    h.authMiddleware.mockResolvedValue(
      NextResponse.json({ error: 'Missing authorization header' }, { status: 401 })
    )
    const res = await GET(jobReq('GET'), params('job-1'))
    expect(res.status).toBe(401)
    expect(h.getJobStatus).not.toHaveBeenCalled()
  })

  it('token 无效 → 401 且不查任务', async () => {
    h.authMiddleware.mockResolvedValue(
      NextResponse.json({ error: 'Invalid or expired token' }, { status: 401 })
    )
    const res = await GET(jobReq('GET', VALID_TOKEN), params('job-1'))
    expect(res.status).toBe(401)
    expect(h.getJobStatus).not.toHaveBeenCalled()
  })

  it('DELETE 无 Authorization → 401 且不取消任务', async () => {
    h.authMiddleware.mockResolvedValue(
      NextResponse.json({ error: 'Missing authorization header' }, { status: 401 })
    )
    const res = await DELETE(jobReq('DELETE'), params('job-1'))
    expect(res.status).toBe(401)
    expect(h.cancelJob).not.toHaveBeenCalled()
  })
})

describe('GET /api/export/jobs/[jobId] —— 边界与异常', () => {
  it('空 jobId → 400 { error: "缺少 jobId 参数" } 且不查任务', async () => {
    const res = await GET(jobReq('GET', VALID_TOKEN), params(''))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少 jobId 参数')
    expect(h.getJobStatus).not.toHaveBeenCalled()
  })

  it('任务不存在 → 404', async () => {
    h.getJobStatus.mockResolvedValue(null)
    const res = await GET(jobReq('GET', VALID_TOKEN), params('ghost'))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('任务不存在')
  })

  it('超长 / 特殊字符 jobId 原样透传（不做形态校验）', async () => {
    const weird = 'x'.repeat(512)
    const res = await GET(jobReq('GET', VALID_TOKEN), params(weird))
    expect(res.status).toBe(200)
    expect(h.getJobStatus).toHaveBeenCalledWith(weird)
  })

  it('服务层抛错 → 500', async () => {
    h.getJobStatus.mockRejectedValue(new Error('queue down'))
    const res = await GET(jobReq('GET', VALID_TOKEN), params('job-1'))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('查询任务状态失败')
  })
})

describe('DELETE /api/export/jobs/[jobId] —— 取消 / 删除', () => {
  it('取消成功 → 200 { success, message: "任务已取消" }', async () => {
    const res = await DELETE(jobReq('DELETE', VALID_TOKEN), params('job-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.message).toBe('任务已取消')
    expect(h.cancelJob).toHaveBeenCalledWith('job-1')
  })

  it('取消失败 → 退化删除；删除成功 → 200 "任务已删除"', async () => {
    h.cancelJob.mockResolvedValue(false)
    h.deleteJob.mockResolvedValue(true)

    const res = await DELETE(jobReq('DELETE', VALID_TOKEN), params('job-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.message).toBe('任务已删除')
    expect(h.cancelJob).toHaveBeenCalledWith('job-1')
    expect(h.deleteJob).toHaveBeenCalledWith('job-1')
  })

  it('取消与删除都失败 → 404', async () => {
    h.cancelJob.mockResolvedValue(false)
    h.deleteJob.mockResolvedValue(false)

    const res = await DELETE(jobReq('DELETE', VALID_TOKEN), params('job-1'))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('任务不存在或无法取消')
  })

  it('空 jobId → 400 且不调用取消/删除', async () => {
    const res = await DELETE(jobReq('DELETE', VALID_TOKEN), params(''))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('缺少 jobId 参数')
    expect(h.cancelJob).not.toHaveBeenCalled()
    expect(h.deleteJob).not.toHaveBeenCalled()
  })

  it('取消抛错 → 500', async () => {
    h.cancelJob.mockRejectedValue(new Error('queue down'))
    const res = await DELETE(jobReq('DELETE', VALID_TOKEN), params('job-1'))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('取消/删除任务失败')
  })
})
