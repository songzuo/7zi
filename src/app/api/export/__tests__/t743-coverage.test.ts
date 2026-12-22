/**
 * T743 — export async / jobs/[jobId] / jobs/[jobId]/download 真实 handler 覆盖
 *
 * 边界 mock（只 mock 外部边界）：
 *  - @/middleware/auth.middleware → authMiddleware（本域三路由的鉴权边界）
 *  - @/lib/export/service/export-service → ExportService（队列/存储边界）
 *  - @/lib/logger → logger（日志边界）
 *  - fs.promises（download 路由的文件存储边界）
 *  - @/lib/db → getDatabase（仅 workspace 树的 task-repository DB 边界；根目录
 *    ../lib/task-repository 只存在于 workspace 树，project 树 async 路由用内存
 *    假数据，故对该模块采用「按路径条件 mock + vi.mock 工厂永不求值」的写法：
 *    用 vi.mock('@/lib/db') 拦截即可，project 树该模块从未被引用，拦截无副作用）
 *
 * 树差异（双树分别运行后实测锁定）：
 *  - workspace 树 async：含真实 DB 仓储 fetchTasks（模块 ../lib/task-repository，
 *    内部调 @/lib/db 的 getDatabase）、json 解析错误 400、VALID_FORMATS 格式校验、
 *    成功响应多 rowCount/degraded/degradedReason/ignoredFields 字段。
 *  - project 树 async：内存假数据（100 条），无格式校验、无 json 错误专门分支
 *    （落入外层 catch 500），成功响应无上述字段。
 *  - workspace 树 download：jobId 严格格式校验（`export_\d+_[0-9a-z]+$`）+ realpath
 *    目录校验；project 树：直接 path.join(`${jobId}.xlsx`)，无格式校验。
 *
 * params 形状：export jobs/download 用 `{ params: Promise.resolve({ jobId }) }`
 * （Next 16 运行时 params 为 Promise，源码 await 后取值）；workflow run/stream 同理。
 */
import { existsSync } from 'node:fs'
import path from 'path'
import { NextRequest } from 'next/server'

const hasTaskRepo = existsSync(path.join(process.cwd(), 'src/app/api/export/lib/task-repository.ts'))

vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: vi.fn(),
}))
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))
vi.mock('@/lib/export/service/export-service', () => ({
  ExportService: vi.fn(),
}))
vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(),
}))
const fsPromiseMocks = vi.hoisted(() => ({ access: vi.fn(), readFile: vi.fn(), stat: vi.fn(), realpath: vi.fn() }))
vi.mock('fs', async (importOriginal) => {
  const actual: any = await importOriginal()
  return { ...actual, promises: fsPromiseMocks, default: { ...actual, promises: fsPromiseMocks } }
})
vi.mock('fs/promises', () => fsPromiseMocks)

import { NextResponse } from 'next/server'
import { authMiddleware } from '@/middleware/auth.middleware'
import { ExportService } from '@/lib/export/service/export-service'
import { getDatabase } from '@/lib/db'
import * as fsPromisesRaw from 'fs'

import { POST as asyncPOST } from '@/app/api/export/async/route'
import { GET as jobGET, DELETE as jobDELETE } from '@/app/api/export/jobs/[jobId]/route'
import { GET as downloadGET } from '@/app/api/export/jobs/[jobId]/download/route'

const authMock = vi.mocked(authMiddleware)
const svcMock = vi.mocked(ExportService)
const dbMock = vi.mocked(getDatabase)
const fsp: any = fsPromiseMocks

let submitExportJob: any, getJobStatus: any, cancelJob: any, deleteJob: any
let currentImpl: any = {}

function mkReq(url: string, body?: unknown, rawBody?: string): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
  })
}
const mkGet = (url: string) => new NextRequest(url, { method: 'GET' })
const mkDel = (url: string) => new NextRequest(url, { method: 'DELETE' })

async function readJson(res: any) {
  // NextResponse.json 真跑时 res.json() 为方法；若测试环境 mock 了则取属性
  if (typeof res?.json === 'function') return await res.json()
  return res?.json
}

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue(NextResponse.json({ userId: 'u1' }, { status: 200 }))
  submitExportJob = vi.fn().mockResolvedValue({
    success: true, jobId: 'export_1_abc', status: 'pending',
    requestId: 'export_1_abc', message: '已提交', expiresAt: '2099-01-01T00:00:00.000Z',
  })
  getJobStatus = vi.fn()
  cancelJob = vi.fn()
  deleteJob = vi.fn()
  // 路由用 `new ExportService(...)` 并缓存单例，故给 mock 一个真实构造实现；
  // 构造器每次赋值最新一组 vi.fn 句柄，但单例只构造一次 —— 为让每例的句柄组生效，
  // 句柄函数体委托到模块级可变引用（currentImpl），实例方法转发到它。
  currentImpl = { submitExportJob, getJobStatus, cancelJob, deleteJob }
  svcMock.mockImplementation(function (this: any) {
    this.submitExportJob = (...a: any[]) => currentImpl.submitExportJob(...a)
    this.getJobStatus = (...a: any[]) => currentImpl.getJobStatus(...a)
    this.cancelJob = (...a: any[]) => currentImpl.cancelJob(...a)
    this.deleteJob = (...a: any[]) => currentImpl.deleteJob(...a)
  })
})

// 受保护的 DB 桩：workspace 树 fetchTasks 会真实调用 getDatabase().exec()+prepare()；
// 用内存假表让真跑的 SQL/映射代码通过。project 树无此路径，桩不被触达。
function stubDbWithRows(rows: any[]) {
  const stmt = {
    all: vi.fn(() => rows),
    get: vi.fn(() => rows[0]),
    run: vi.fn(() => ({ changes: 1 })),
  }
  dbMock.mockReturnValue({ exec: vi.fn(), prepare: vi.fn(() => stmt) } as any)
  return stmt
}

// ==================== export/async POST ====================
describe('T743 export/async POST', () => {
  it('未登录（auth 非 200）→ 直接透传鉴权响应，不进入业务', async () => {
    authMock.mockResolvedValue(NextResponse.json({ error: '无令牌' }, { status: 401 }))
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'csv', filename: 'a' }))
    expect(res.status).toBe(401)
    expect(submitExportJob).not.toHaveBeenCalled()
    expect(dbMock).not.toHaveBeenCalled()
  })

  it('缺少 format/filename → 400', async () => {
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { filename: 'a' }))
    expect(res.status).toBe(400)
    expect((await readJson(res)).error).toContain('缺少必填字段')
  })

  it('缺少 filename → 400', async () => {
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'csv' }))
    expect(res.status).toBe(400)
  })

  it('空 body → 400', async () => {
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', {}))
    expect(res.status).toBe(400)
  })

  it('合法 csv → 200 success 且回显 jobId/status/requestId/message/expiresAt', async () => {
    stubDbWithRows([])
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'csv', filename: 'tasks' }))
    expect(res.status).toBe(200)
    const data = await readJson(res)
    expect(data.success).toBe(true)
    expect(data.jobId).toBe('export_1_abc')
    expect(data.status).toBe('pending')
    expect(data.requestId).toBe('export_1_abc')
    expect(data.message).toBe('已提交')
    expect(data.expiresAt).toBe('2099-01-01T00:00:00.000Z')
    expect(submitExportJob).toHaveBeenCalledTimes(1)
    const arg = submitExportJob.mock.calls[0][0]
    expect(arg.format).toBe('csv')
    expect(arg.background).toBe(true)
    expect(typeof arg.dataConfig.dataProvider).toBe('function')
    if (hasTaskRepo) {
      expect(data).toHaveProperty('rowCount')
      expect(data.degraded).toBe(false)
    }
  })

  it('合法 json/xlsx/excel 格式均可提交（workspace 含格式白名单校验，三者皆在内）', async () => {
    stubDbWithRows([])
    for (const format of ['json', 'xlsx', 'excel']) {
      const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format, filename: 'f' }))
      expect(res.status).toBe(200)
    }
    expect(submitExportJob).toHaveBeenCalledTimes(3)
    expect(submitExportJob.mock.calls.map((c: any[]) => c[0].format)).toEqual(['json', 'xlsx', 'excel'])
  })

  it('非法格式 yaml → workspace 树 400 不支持的导出格式；project 树无校验直通 200（锁定树差异）', async () => {
    stubDbWithRows([])
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'yaml', filename: 'f' }))
    if (hasTaskRepo) {
      expect(res.status).toBe(400)
      expect((await readJson(res)).error).toContain('不支持的导出格式')
      expect(submitExportJob).not.toHaveBeenCalled()
    } else {
      expect(res.status).toBe(200)
      expect(submitExportJob.mock.calls[0][0].format).toBe('yaml')
    }
  })

  it('非合法 JSON 请求体 → workspace 树 400 请求体不是合法 JSON；project 树落外层 catch → 500', async () => {
    stubDbWithRows([])
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', undefined, '{not-json'))
    if (hasTaskRepo) {
      expect(res.status).toBe(400)
      expect((await readJson(res)).error).toContain('请求体不是合法 JSON')
    } else {
      expect(res.status).toBe(500)
      expect((await readJson(res)).error).toBe('提交导出任务失败')
    }
    expect(submitExportJob).not.toHaveBeenCalled()
  })

  it('selectedFields/filters/sort/page/pageSize/callbackUrl 透传到导出请求', async () => {
    stubDbWithRows([])
    await asyncPOST(mkReq('http://localhost/api/export/async', {
      format: 'csv', filename: 'f',
      selectedFields: ['title', 'status'],
      filters: [{ field: 'status', operator: 'eq', value: 'pending' }],
      sort: [{ field: 'createdAt', order: 'desc' }],
      page: 2, pageSize: 50,
      callbackUrl: 'https://example.com/cb',
    }))
    const arg = submitExportJob.mock.calls[0][0]
    expect(arg.callbackUrl).toBe('https://example.com/cb')
    if (hasTaskRepo) {
      // workspace 树走 fetchTasks 真仓储，分页不进 exportRequest
      expect(arg.exportConfig.selectedFields).toEqual(['title', 'status'])
      expect(arg.filters).toBeUndefined()
    } else {
      expect(arg.exportConfig.selectedFields).toEqual(['title', 'status'])
      expect(arg.filters).toEqual([{ field: 'status', operator: 'eq', value: 'pending' }])
      expect(arg.pagination).toEqual({ page: 2, pageSize: 50 })
    }
  })

  it('pageSize 超大 → project 树 clamp 到 100000；workspace 树分页在 SQL 层上限 1000（以请求不报错为准）', async () => {
    stubDbWithRows([])
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'csv', filename: 'f', page: 1, pageSize: 999999 }))
    expect(res.status).toBe(200)
    if (!hasTaskRepo) {
      expect(submitExportJob.mock.calls[0][0].pagination.pageSize).toBe(100000)
    } else {
      // pageSize 透传给 fetchTasks，由仓储层 clamp
      expect(dbMock).toHaveBeenCalled()
    }
  })

  it('submitExportJob 返回 success=false → 500 提交导出任务失败', async () => {
    stubDbWithRows([])
    submitExportJob.mockResolvedValue({ success: false })
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'csv', filename: 'f' }))
    expect(res.status).toBe(500)
    expect((await readJson(res)).error).toBe('提交导出任务失败')
  })

  it('submitExportJob 抛错 → 外层 catch 500', async () => {
    stubDbWithRows([])
    submitExportJob.mockRejectedValue(new Error('队列爆炸'))
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'csv', filename: 'f' }))
    expect(res.status).toBe(500)
    expect((await readJson(res)).error).toBe('提交导出任务失败')
  })

  it('workspace 树：DB 读取抛错时 fetchTasks 降级 → 仍 200 且 degraded=true mismatch', async () => {
    if (!hasTaskRepo) return
    dbMock.mockImplementation(() => { throw new Error('无数据库文件') })
    const res: any = await asyncPOST(mkReq('http://localhost/api/export/async', { format: 'csv', filename: 'f' }))
    expect(res.status).toBe(200)
    const data = await readJson(res)
    expect(data.success).toBe(true)
    expect(data.degraded).toBe(true)
    expect(data.rowCount).toBe(0)
    // dataProvider 真跑时返回降级空行
    const rows = await submitExportJob.mock.calls[0][0].dataConfig.dataProvider()
    expect(rows).toEqual([])
  })
})

// ==================== export/jobs/[jobId] GET/DELETE ====================
describe('T743 export/jobs/[jobId] GET', () => {
  it('任务存在 → 200 回显状态字段全集（jobId/status/requestId/message/progress/resultUrl/expiresAt）', async () => {
    getJobStatus.mockResolvedValue({
      jobId: 'job-9', status: 'completed', requestId: 'req-9', message: '完成',
      progress: 100, resultUrl: '/api/export/jobs/job-9/download', expiresAt: '2099-01-01',
    })
    const res: any = await jobGET(mkGet('http://localhost/api/export/jobs/job-9'), { params: Promise.resolve({ jobId: 'job-9' }) })
    expect(res.status).toBe(200)
    const data = await readJson(res)
    expect(data).toMatchObject({ success: true, jobId: 'job-9', status: 'completed', progress: 100 })
    expect(data.resultUrl).toContain('job-9')
    expect(getJobStatus).toHaveBeenCalledWith('job-9')
  })

  it.each(['pending', 'running', 'failed'])('状态 %s 原样回显', async (status) => {
    getJobStatus.mockResolvedValue({ jobId: 'j', status, requestId: 'r', message: 'm', progress: 0, resultUrl: undefined, expiresAt: undefined })
    const res: any = await jobGET(mkGet('http://localhost/api/export/jobs/j'), { params: Promise.resolve({ jobId: 'j' }) })
    expect(res.status).toBe(200)
    expect((await readJson(res)).status).toBe(status)
  })

  it('任务不存在（getJobStatus 返回 null）→ 404 任务不存在', async () => {
    getJobStatus.mockResolvedValue(null)
    const res: any = await jobGET(mkGet('http://localhost/api/export/jobs/nope'), { params: Promise.resolve({ jobId: 'nope' }) })
    expect(res.status).toBe(404)
    expect((await readJson(res)).error).toBe('任务不存在')
  })

  it('jobId 为空 → 400 缺少 jobId 参数（不查服务）', async () => {
    const res: any = await jobGET(mkGet('http://localhost/api/export/jobs/'), { params: Promise.resolve({ jobId: '' }) })
    expect(res.status).toBe(400)
    expect(getJobStatus).not.toHaveBeenCalled()
  })

  it('getJobStatus 抛错 → 500 查询任务状态失败', async () => {
    getJobStatus.mockRejectedValue(new Error('存储挂了'))
    const res: any = await jobGET(mkGet('http://localhost/api/export/jobs/j'), { params: Promise.resolve({ jobId: 'j' }) })
    expect(res.status).toBe(500)
    expect((await readJson(res)).error).toBe('查询任务状态失败')
  })

  it('未登录 → 401 透传，不查服务', async () => {
    authMock.mockResolvedValue(NextResponse.json({ error: '无令牌' }, { status: 401 }))
    const res: any = await jobGET(mkGet('http://localhost/api/export/jobs/j'), { params: Promise.resolve({ jobId: 'j' }) })
    expect(res.status).toBe(401)
    expect(getJobStatus).not.toHaveBeenCalled()
  })
})

describe('T743 export/jobs/[jobId] DELETE', () => {
  it('可取消 → 200 任务已取消（不调 deleteJob）', async () => {
    cancelJob.mockResolvedValue(true)
    const res: any = await jobDELETE(mkDel('http://localhost/api/export/jobs/j1'), { params: Promise.resolve({ jobId: 'j1' }) })
    expect(res.status).toBe(200)
    expect((await readJson(res)).message).toBe('任务已取消')
    expect(deleteJob).not.toHaveBeenCalled()
  })

  it('不可取消但可删除 → 200 任务已删除', async () => {
    cancelJob.mockResolvedValue(false)
    deleteJob.mockResolvedValue(true)
    const res: any = await jobDELETE(mkDel('http://localhost/api/export/jobs/j2'), { params: Promise.resolve({ jobId: 'j2' }) })
    expect(res.status).toBe(200)
    expect((await readJson(res)).message).toBe('任务已删除')
    expect(cancelJob).toHaveBeenCalledWith('j2')
    expect(deleteJob).toHaveBeenCalledWith('j2')
  })

  it('不可取消且不可删除 → 404 任务不存在或无法取消', async () => {
    cancelJob.mockResolvedValue(false)
    deleteJob.mockResolvedValue(false)
    const res: any = await jobDELETE(mkDel('http://localhost/api/export/jobs/j3'), { params: Promise.resolve({ jobId: 'j3' }) })
    expect(res.status).toBe(404)
    expect((await readJson(res)).error).toBe('任务不存在或无法取消')
  })

  it('jobId 为空 → 400', async () => {
    const res: any = await jobDELETE(mkDel('http://localhost/api/export/jobs/'), { params: Promise.resolve({ jobId: '' }) })
    expect(res.status).toBe(400)
    expect(cancelJob).not.toHaveBeenCalled()
  })

  it('cancelJob 抛错 → 500 取消/删除任务失败', async () => {
    cancelJob.mockRejectedValue(new Error('挂了'))
    const res: any = await jobDELETE(mkDel('http://localhost/api/export/jobs/j4'), { params: Promise.resolve({ jobId: 'j4' }) })
    expect(res.status).toBe(500)
    expect((await readJson(res)).error).toBe('取消/删除任务失败')
  })

  it('未登录 → 401 透传', async () => {
    authMock.mockResolvedValue(NextResponse.json({ error: '无令牌' }, { status: 401 }))
    const res: any = await jobDELETE(mkDel('http://localhost/api/export/jobs/j5'), { params: Promise.resolve({ jobId: 'j5' }) })
    expect(res.status).toBe(401)
    expect(cancelJob).not.toHaveBeenCalled()
  })
})

// ==================== export/jobs/[jobId]/download GET ====================
describe('T743 export/jobs/[jobId]/download GET', () => {
  const XLSX_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

  function stubFileOk(content = Buffer.from('PK-fake-xlsx'), size = 12) {
    if (hasTaskRepo) {
      // workspace 树：realpath(EXPORT_DIR) + realpath(file) 后做目录内校验
      fsp.realpath.mockImplementation(async (p: string) => p)
    }
    fsp.access.mockResolvedValue(undefined)
    fsp.readFile.mockResolvedValue(content)
    fsp.stat.mockResolvedValue({ size })
  }

  it('文件存在 → 200 且 Content-Type 为 xlsx、Content-Disposition 附件、Cache-Control no-cache、长度正确、内容一致', async () => {
    stubFileOk()
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/export_1700000000001_job1/download'), { params: Promise.resolve({ jobId: 'export_1700000000001_job1' }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe(XLSX_CT)
    expect(res.headers.get('Content-Disposition')).toContain('attachment')
    expect(res.headers.get('Content-Disposition')).toContain('export_1700000000001_job1.xlsx')
    expect(res.headers.get('Cache-Control')).toBe('no-cache')
    expect(res.headers.get('Content-Length')).toBe('12')
    const buf = Buffer.from(await res.arrayBuffer())
    expect(buf.toString()).toBe('PK-fake-xlsx')
  })

  it('文件名回显：不同 jobId → disposition 含该文件名', async () => {
    stubFileOk(Buffer.from('x'), 1)
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/export_42_abc/download'), { params: Promise.resolve({ jobId: 'export_42_abc' }) })
    expect(res.headers.get('Content-Disposition')).toContain('export_42_abc.xlsx')
  })

  it('文件不存在（access 抛错）→ 404 文件不存在或已过期', async () => {
    if (hasTaskRepo) fsp.realpath.mockRejectedValue(new Error('ENOENT'))
    fsp.access.mockRejectedValue(new Error('ENOENT'))
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/ghost/download'), { params: Promise.resolve({ jobId: 'export_1700000000002_ghost' }) })
    expect(res.status).toBe(404)
    expect((await readJson(res)).error).toContain('文件不存在')
  })

  it('jobId 为空 → 400 缺少 jobId 参数', async () => {
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs//download'), { params: Promise.resolve({ jobId: '' }) })
    expect(res.status).toBe(400)
    expect(fsp.access).not.toHaveBeenCalled()
  })

  it('未登录 → 401 透传，不读文件', async () => {
    authMock.mockResolvedValue(NextResponse.json({ error: '无令牌' }, { status: 401 }))
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/j/download'), { params: Promise.resolve({ jobId: 'j' }) })
    expect(res.status).toBe(401)
    expect(fsp.access).not.toHaveBeenCalled()
  })

  it('readFile 抛错（access 通过后读失败）→ 500 下载文件失败', async () => {
    stubFileOk()
    fsp.readFile.mockRejectedValue(new Error('IO error'))
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/jobE/download'), { params: Promise.resolve({ jobId: 'export_1700000000003_jobe' }) })
    expect(res.status).toBe(500)
    expect((await readJson(res)).error).toBe('下载文件失败')
  })

  it('stat 抛错 → 500', async () => {
    stubFileOk()
    fsp.stat.mockRejectedValue(new Error('stat fail'))
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/jobS/download'), { params: Promise.resolve({ jobId: 'export_1700000000004_jobs' }) })
    expect(res.status).toBe(500)
  })

  it('路径穿越 jobId（../secret）→ workspace 树 400 jobId 参数格式非法且不读文件；project 树拼为 /tmp/exports/../secret.xlsx 并走 access（mock 成功则 200，锁定差异）', async () => {
    stubFileOk()
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/x/download'), { params: Promise.resolve({ jobId: '../secret' }) })
    if (hasTaskRepo) {
      expect(res.status).toBe(400)
      expect((await readJson(res)).error).toContain('参数格式非法')
      expect(fsp.access).not.toHaveBeenCalled()
      expect(fsp.readFile).not.toHaveBeenCalled()
    } else {
      // project 树无格式校验：access 被调，路径应拼出 .. 段（path.join 归一为 /tmp/secret.xlsx）
      expect(fsp.access).toHaveBeenCalled()
      const arg = String(fsp.access.mock.calls[0][0])
      expect(arg).not.toContain('/tmp/exports/secret')
    }
  })

  it('含斜杠/编码残留的 jobId → workspace 树 400；project 树无此门禁（仅断言其不做格式拒绝）', async () => {
    stubFileOk()
    const malicious = 'a%2fb'
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/x/download'), { params: Promise.resolve({ jobId: malicious }) })
    if (hasTaskRepo) {
      expect(res.status).toBe(400)
      expect(fsp.readFile).not.toHaveBeenCalled()
    } else {
      expect(fsp.access).toHaveBeenCalled()
    }
  })

  it('合法 export_<ts>_<base36> jobId 在双树均可下载', async () => {
    stubFileOk()
    const res: any = await downloadGET(mkGet('http://localhost/api/export/jobs/export_1700000000000_x7k2/download'), { params: Promise.resolve({ jobId: 'export_1700000000000_x7k2' }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Disposition')).toContain('export_1700000000000_x7k2.xlsx')
  })
})
