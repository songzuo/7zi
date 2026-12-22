/**
 * R155-T856 — export API 边界测试补强
 *
 * 现有覆盖（async-real-db / sync-real-db / pagination-caps* / t743 / download
 * 路径穿越）已锁：sync/async 的合法导出、分页上限、DB 降级、非法 JSON body、
 * job 状态查询/取消主路径、download 穿越。
 *
 * 本文件只补未覆盖的边界（源码逐行对照后确认）：
 *  1. 未授权透传：6 个入口（sync GET/POST、async POST、jobs GET、
 *     jobs/[jobId] GET/DELETE、download GET）在 auth 非 200 时原样透传
 *     （含 401 与 403 两种上游状态），且不进入业务（不查 DB / 不查服务 / 不读文件）。
 *     已有 t743 仅覆盖 async / jobId / download 的 401，此处补 sync 与 403，
 *     并断言业务 mock 零调用。
 *  2. GET /api/export/jobs（此前无任何直接测试）参数校验：
 *     status 白名单（非法 status → undefined，不报错）、page/pageSize
 *     清洗（NaN/非数字/0/负数回落默认，超上限截断到 1000）、
 *     queryJobs 抛错 → 500、服务返回原样回显。
 *  3. 不支持的 format / Content-Type：
 *     - sync POST 与 async POST：format 大小写敏感（CSV/YAML/PDF/空串/数字
 *       → 400「不支持的导出格式: X」）、缺失 → 400 必填字段；
 *     - sync GET：非法 format 静默回落 csv（200 + text/csv），不 400；
 *     - POST Content-Type 非 JSON（text/plain 纯文本体）：NextRequest.json()
 *       解析失败 → 400「请求体不是合法 JSON」（路由不校验 Content-Type 头，
 *       靠解析失败兜底），断言该真实行为；
 *     - POST body 为 JSON 数组 / 字符串 / 空对象：字段全 undefined →
 *       400 必填字段；JSON `null` 体经 T857 判空修复后 → 400 必填字段（不再 500）。
 *  4. jobId 边界（[jobId] GET/DELETE 与 download）：
 *     - GET/DELETE：不存在 → 404（DELETE 双失败文案不同于 GET）、
 *       whitespace-only jobId 不被 trim（透传给服务，服务返回 null → 404）；
 *     - download：大小写敏感（Export_ 前缀/大写 base36 → 400）、
 *       时间戳段非数字、base36 段为空、尾随换行/尾随点 → 400，
 *       且拒绝时不触达文件系统（realpath mock 零调用断言需 fs mock，
 *       此处以「不存在文件」环境 + 非 200 且不泄露为弱断言 ——
 *       真 fs 断言见 t644 的 download 测试，本文件不重复植文件）。
 *  5. 服务层失败回滚形：sync POST export() success=false → 500「导出失败」；
 *     submitExportJob 已有覆盖，此处补 sync 一侧。
 *
 * mock 策略（与 t743 同族）：只 mock 边界 —— auth.middleware、
 * ExportService（单例构造转发到模块级句柄组）、@/lib/db（fetchTasks 的 DB 边界）。
 * download 路由不 mock fs：非法 jobId 在文件访问前被拒，用真实 /tmp/exports
 * （不存在对应文件时合法 jobId → 404）区分 400/404 两条路径。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

vi.mock('@/middleware/auth.middleware', () => ({ authMiddleware: vi.fn() }))
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))
vi.mock('@/lib/export/service/export-service', () => ({ ExportService: vi.fn() }))
vi.mock('@/lib/db', () => ({ getDatabase: vi.fn() }))

import { authMiddleware } from '@/middleware/auth.middleware'
import { ExportService } from '@/lib/export/service/export-service'
import { getDatabase } from '@/lib/db'
import { GET as syncGET, POST as syncPOST } from '../sync/route'
import { POST as asyncPOST } from '../async/route'
import { GET as jobsGET } from '../jobs/route'
import { GET as jobGET, DELETE as jobDELETE } from '../jobs/[jobId]/route'
import { GET as downloadGET } from '../jobs/[jobId]/download/route'

const authMock = vi.mocked(authMiddleware)
const svcMock = vi.mocked(ExportService)
const dbMock = vi.mocked(getDatabase)

// 模块级可变句柄组：路由单例只构造一次，实例方法委托到当前组（t743 同款手法）
let currentImpl: any = {}
let queryJobs: any, getJobStatus: any, cancelJob: any, deleteJob: any, exportFn: any, submitExportJob: any

function stubDbWithRows(rows: any[]) {
  const stmt = {
    all: vi.fn(() => rows),
    get: vi.fn(() => rows[0]),
    run: vi.fn(() => ({ changes: 1 })),
  }
  dbMock.mockReturnValue({ exec: vi.fn(), prepare: vi.fn(() => stmt) } as any)
  return stmt
}

function allowAuth() {
  authMock.mockResolvedValue(NextResponse.json({ userId: 'u1' }, { status: 200 }))
}

beforeEach(() => {
  vi.clearAllMocks()
  allowAuth()
  queryJobs = vi.fn().mockResolvedValue({ jobs: [], total: 0, page: 1, pageSize: 20 })
  getJobStatus = vi.fn().mockResolvedValue(null)
  cancelJob = vi.fn().mockResolvedValue(false)
  deleteJob = vi.fn().mockResolvedValue(false)
  exportFn = vi.fn().mockResolvedValue({
    success: true, data: 'a,b\n1,2\n', filename: 'export.csv', mimeType: 'text/csv', size: 8,
  })
  submitExportJob = vi.fn().mockResolvedValue({
    success: true, jobId: 'export_1_abc', status: 'pending',
    requestId: 'export_1_abc', message: '已提交', expiresAt: '2099-01-01T00:00:00.000Z',
  })
  currentImpl = { queryJobs, getJobStatus, cancelJob, deleteJob, export: exportFn, submitExportJob }
  svcMock.mockImplementation(function (this: any) {
    for (const k of Object.keys(currentImpl)) this[k] = (...a: any[]) => currentImpl[k](...a)
  })
  stubDbWithRows([])
})

const req = (url: string, init?: any) => new NextRequest(url, init)
const postJson = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const params = (jobId: string) => ({ params: Promise.resolve({ jobId }) })

// ==================== 1. 未授权透传（401 / 403，业务零调用） ====================
describe('R155-T856 未授权透传：auth 非 200 原样返回且不进业务', () => {
  it.each([
    ['sync GET', () => syncGET(req('http://localhost/api/export/sync?format=csv'))],
    ['sync POST', () => syncPOST(postJson('http://localhost/api/export/sync', { format: 'csv', filename: 'x' }))],
    ['async POST', () => asyncPOST(postJson('http://localhost/api/export/async', { format: 'csv', filename: 'x' }))],
    ['jobs GET', () => jobsGET(req('http://localhost/api/export/jobs'))],
    ['job GET', () => jobGET(req('http://localhost/api/export/jobs/export_1_abc'), params('export_1_abc'))],
    ['job DELETE', () => jobDELETE(req('http://localhost/api/export/jobs/export_1_abc', { method: 'DELETE' }), params('export_1_abc'))],
    ['download GET', () => downloadGET(req('http://localhost/api/export/jobs/export_1_abc/download'), params('export_1_abc'))],
  ])('%s：401 透传且业务 mock 零调用', async (_label, call) => {
    authMock.mockResolvedValue(NextResponse.json({ error: '未登录' }, { status: 401 }))
    const res = await call()
    expect(res.status).toBe(401)
    expect(queryJobs).not.toHaveBeenCalled()
    expect(getJobStatus).not.toHaveBeenCalled()
    expect(cancelJob).not.toHaveBeenCalled()
    expect(deleteJob).not.toHaveBeenCalled()
    expect(exportFn).not.toHaveBeenCalled()
    expect(submitExportJob).not.toHaveBeenCalled()
    expect(dbMock).not.toHaveBeenCalled()
  })

  it('403 同样透传（不被业务层吞成 500/成功）：async POST', async () => {
    authMock.mockResolvedValue(NextResponse.json({ error: '无权限' }, { status: 403 }))
    const res = await asyncPOST(postJson('http://localhost/api/export/async', { format: 'csv', filename: 'x' }))
    expect(res.status).toBe(403)
    expect(submitExportJob).not.toHaveBeenCalled()
  })

  it('未授权优先于参数校验：非法 format + 401 → 401 而非 400', async () => {
    authMock.mockResolvedValue(NextResponse.json({ error: '未登录' }, { status: 401 }))
    const res = await syncPOST(postJson('http://localhost/api/export/sync', { format: 'yaml', filename: 'x' }))
    expect(res.status).toBe(401)
  })
})

// ==================== 2. GET /api/export/jobs 参数校验 ====================
describe('R155-T856 GET /api/export/jobs 参数清洗与失败', () => {
  it('合法 status 白名单透传给 queryJobs', async () => {
    for (const s of ['pending', 'processing', 'completed', 'failed', 'cancelled']) {
      await jobsGET(req(`http://localhost/api/export/jobs?status=${s}`))
      expect(queryJobs).toHaveBeenLastCalledWith(expect.objectContaining({ status: s }))
    }
  })

  it('非法 status（未知/大小写/空）→ undefined，不报错不 400', async () => {
    for (const q of ['status=running', 'status=PENDING', 'status=', 'status=%20pending']) {
      const res = await jobsGET(req(`http://localhost/api/export/jobs?${q}`))
      expect(res.status).toBe(200)
      expect(queryJobs).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined }))
    }
  })

  it('page/pageSize 缺省 → 1/20；显式合法值透传', async () => {
    await jobsGET(req('http://localhost/api/export/jobs'))
    expect(queryJobs).toHaveBeenLastCalledWith({ status: undefined, page: 1, pageSize: 20 })
    await jobsGET(req('http://localhost/api/export/jobs?page=3&pageSize=50'))
    expect(queryJobs).toHaveBeenLastCalledWith({ status: undefined, page: 3, pageSize: 50 })
  })

  it.each([
    ['page=0&pageSize=0', 1, 1],
    ['page=-2&pageSize=-9', 1, 1],
    ['page=abc&pageSize=xyz', 1, 20],
    ['page=&pageSize=', 1, 20],
    ['pageSize=99999', 1, 1000],
    ['page=99999', 99999, 20],
    ['page=2.9&pageSize=7.8', 2, 7],
  ])('清洗 %s → page/pageSize=%s/%s', async (q, page, pageSize) => {
    const res = await jobsGET(req(`http://localhost/api/export/jobs?${q}`))
    expect(res.status).toBe(200)
    expect(queryJobs).toHaveBeenCalledWith({ status: undefined, page, pageSize })
  })

  it('服务返回原样回显 success/jobs/total/page/pageSize', async () => {
    queryJobs.mockResolvedValueOnce({
      jobs: [{ jobId: 'export_1_a', status: 'completed' }], total: 42, page: 3, pageSize: 50,
    })
    const res = await jobsGET(req('http://localhost/api/export/jobs?page=3&pageSize=50'))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      success: true,
      jobs: [{ jobId: 'export_1_a', status: 'completed' }],
      total: 42, page: 3, pageSize: 50,
    })
  })

  it('queryJobs 抛错 → 500 查询任务列表失败（不泄露错误细节）', async () => {
    queryJobs.mockRejectedValueOnce(new Error('boom-secret-detail'))
    const res = await jobsGET(req('http://localhost/api/export/jobs'))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('查询任务列表失败')
    expect(JSON.stringify(body)).not.toContain('boom-secret-detail')
  })
})

// ==================== 3. 不支持的 format / Content-Type ====================
describe('R155-T856 format 与 Content-Type 边界', () => {
  it.each(['CSV', 'Csv', 'YAML', 'pdf', 'xml', 'csv ', ' csv'])(
    'sync POST 非法 format=%j → 400 不支持的导出格式',
    async (format) => {
      const res = await syncPOST(postJson('http://localhost/api/export/sync', { format, filename: 'x' }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe(`不支持的导出格式: ${format}`)
      expect(exportFn).not.toHaveBeenCalled()
    },
  )

  it.each(['YAML', 'PDF', 'txt', 'JSON'])(
    'async POST 非法 format=%j → 400 不支持的导出格式',
    async (format) => {
      const res = await asyncPOST(postJson('http://localhost/api/export/async', { format, filename: 'x' }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe(`不支持的导出格式: ${format}`)
      expect(submitExportJob).not.toHaveBeenCalled()
    },
  )

  it('format 为数字/布尔（JSON 可解析但类型非法）→ 400 而非 500', async () => {
    for (const format of [123, true, null]) {
      const res = await syncPOST(postJson('http://localhost/api/export/sync', { format, filename: 'x' }))
      expect(res.status).toBe(400)
    }
  })

  it.each(['csv', 'json', 'xlsx', 'excel'])('sync POST 合法 format=%s 可导出', async (format) => {
    const res = await syncPOST(postJson('http://localhost/api/export/sync', { format, filename: 'x' }))
    expect(res.status).toBe(200)
    expect(exportFn).toHaveBeenCalled()
  })

  it('sync GET 非法 format 静默回落 csv（200 + text/csv），不 400', async () => {
    const res = await syncGET(req('http://localhost/api/export/sync?format=yaml&filename=x'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/csv')
  })

  it('sync GET format 大小写敏感：CSV 回落 csv 而非按 CSV 处理（仍 200/text/csv）', async () => {
    const res = await syncGET(req('http://localhost/api/export/sync?format=CSV'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/csv')
  })

  it('POST Content-Type=text/plain + 纯文本体 → 解析失败 400 请求体不是合法 JSON', async () => {
    const res = await syncPOST(new NextRequest('http://localhost/api/export/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'format=csv&filename=x',
    }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('请求体不是合法 JSON')
    expect(exportFn).not.toHaveBeenCalled()
  })

  it('POST Content-Type 为 application/x-www-form-urlencoded 的 JSON 体仍可解析（路由不校验 CT 头）', async () => {
    const res = await asyncPOST(new NextRequest('http://localhost/api/export/async', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: JSON.stringify({ format: 'csv', filename: 'x' }),
    }))
    expect(res.status).toBe(200)
  })

  it.each([
    ['JSON 数组', '[1,2,3]'],
    ['JSON 字符串', '"hello"'],
    ['空对象', '{}'],
  ])('POST body 为 %s → 400 必填字段（不 500）', async (_label, raw) => {
    const res = await syncPOST(postJson('http://localhost/api/export/sync', raw))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('缺少必填字段')
  })

  it.each([
    ['sync', () => syncPOST(postJson('http://localhost/api/export/sync', 'null'))],
    ['async', () => asyncPOST(postJson('http://localhost/api/export/async', 'null'))],
  ])('POST body 为 JSON null（%s）→ 400 必填字段（T857 修复，不再 500）', async (_label, run) => {
    const res = await run()
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('缺少必填字段')
  })

  it('POST body 为 JSON 数组/字符串（async）→ 仍 400 必填字段（契约不破）', async () => {
    for (const raw of ['[1,2,3]', '"hello"', '123', 'true']) {
      const res = await asyncPOST(postJson('http://localhost/api/export/async', raw))
      expect(res.status).toBe(400)
    }
  })

  it('仅有 format 无 filename / 仅 filename 无 format → 400', async () => {
    expect((await syncPOST(postJson('http://localhost/api/export/sync', { format: 'csv' }))).status).toBe(400)
    expect((await syncPOST(postJson('http://localhost/api/export/sync', { filename: 'x' }))).status).toBe(400)
    expect((await asyncPOST(postJson('http://localhost/api/export/async', { format: 'csv' }))).status).toBe(400)
  })
})

// ==================== 4. jobId 边界 ====================
describe('R155-T856 jobId 不存在 / 格式边界', () => {
  it('GET 不存在任务 → 404 任务不存在；DELETE 双失败 → 404 任务不存在或无法取消', async () => {
    const g = await jobGET(req('http://localhost/api/export/jobs/nope'), params('nope'))
    expect(g.status).toBe(404)
    expect((await g.json()).error).toBe('任务不存在')
    const d = await jobDELETE(req('http://localhost/api/export/jobs/nope', { method: 'DELETE' }), params('nope'))
    expect(d.status).toBe(404)
    expect((await d.json()).error).toBe('任务不存在或无法取消')
  })

  it('DELETE：cancel=false 且 delete=true → 200 任务已删除（补 t743 之外的文案区分）', async () => {
    deleteJob.mockResolvedValueOnce(true)
    const res = await jobDELETE(req('http://localhost/api/export/jobs/export_1_abc', { method: 'DELETE' }), params('export_1_abc'))
    expect(res.status).toBe(200)
    expect((await res.json()).message).toBe('任务已删除')
  })

  it('whitespace-only jobId 不被 trim：原样透传服务并 404（[jobId] 路由无格式门）', async () => {
    const res = await jobGET(req('http://localhost/api/export/jobs/%20%20'), params('  '))
    expect(getJobStatus).toHaveBeenCalledWith('  ')
    expect(res.status).toBe(404)
  })

  it.each([
    ['大写前缀', 'Export_1735689600000_abc123'],
    ['大写 base36 段', 'export_1735689600000_ABC123'],
    ['时间戳段含字母', 'export_17356a89600000_abc123'],
    ['base36 段为空', 'export_1735689600000_'],
    ['缺时间戳段', 'export__abc123'],
    ['尾随点', 'export_1735689600000_abc123.'],
    ['尾随空格', 'export_1735689600000_abc123 '],
    ['连字符分隔', 'export-1735689600000-abc123'],
    ['下划线续段', 'export_1735689600000_abc_123'],
  ])('download jobId 非法（%s）→ 400 且不读文件路径', async (_label, jobId) => {
    const res = await downloadGET(req('http://localhost/api/export/jobs/x/download'), params(jobId))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('jobId 参数格式非法')
  })

  it('download 合法格式但文件不存在 → 404（与 400 区分）', async () => {
    const res = await downloadGET(
      req('http://localhost/api/export/jobs/x/download'),
      params('export_1735689600000_t856nonexistent'),
    )
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('文件不存在或已过期')
  })
})

// ==================== 5. 服务失败对称性 ====================
describe('R155-T856 服务失败回滚形', () => {
  it('sync POST export() success=false → 500 导出失败', async () => {
    exportFn.mockResolvedValueOnce({ success: false })
    const res = await syncPOST(postJson('http://localhost/api/export/sync', { format: 'csv', filename: 'x' }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('导出失败')
  })

  it('sync POST export() 抛错 → 外层 catch 500 导出失败', async () => {
    exportFn.mockRejectedValueOnce(new Error('kaboom'))
    const res = await syncPOST(postJson('http://localhost/api/export/sync', { format: 'csv', filename: 'x' }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('导出失败')
  })

  it('sync GET export() success=false → 500 导出失败', async () => {
    exportFn.mockResolvedValueOnce({ success: false })
    const res = await syncGET(req('http://localhost/api/export/sync?format=csv'))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('导出失败')
  })
})
