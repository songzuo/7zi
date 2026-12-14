// @vitest-environment node
/**
 * T993 — /api/export/sync 的 page/pageSize 解析迁移单测（GET query + POST body）。
 *
 * 路由真实 handler 直调，mock 三个外部边界：
 *  - @/middleware/auth.middleware（鉴权）
 *  - ../lib/task-repository（fetchTasks 仓储 + 常量原样转发真实值）
 *  - @/lib/export/service/export-service（ExportService 构造器）
 * 通过 fetchTasks 实际入参断言解析结果。
 *
 * 语义：保留「缺失/非法/≤0 → undefined（走仓储默认 page=1、pageSize=100）」
 * （既有 pagination-caps-route.test.ts 锁定 0/负数落回缺省 100 行）；
 * pageSize 新增上限钳制 FETCH_TASKS_MAX_PAGE_SIZE=1000（与仓储层同口径）；
 * page 钳制下界 1。详见 reports/t993-remaining-numeric-parse-migration-20261213.md。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  authMiddleware: vi.fn(),
  fetchTasks: vi.fn(),
  ExportService: vi.fn(),
}))

vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: h.authMiddleware,
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/export/service/export-service', () => ({
  ExportService: h.ExportService,
}))

// 仓储边界：只替换 fetchTasks 为捕获桩，常量保持真实值（与真实模块同口径）
vi.mock('../../lib/task-repository', async () => {
  const actual: any = await vi.importActual('../../lib/task-repository')
  return {
    ...actual,
    fetchTasks: h.fetchTasks,
  }
})

import { GET, POST } from '../route'

const exportMock = { success: true, data: 'x', filename: 'export.csv', mimeType: 'text/csv', size: 1 }

beforeEach(() => {
  vi.clearAllMocks()
  h.authMiddleware.mockResolvedValue(NextResponse.json({ userId: 'u1' }, { status: 200 }))
  h.fetchTasks.mockResolvedValue({ rows: [], degraded: false, ignoredFields: [] })
  h.ExportService.mockImplementation(function (this: any) {
    this.export = vi.fn(async () => exportMock)
  })
})

function fetchTasksArg(): any {
  expect(h.fetchTasks).toHaveBeenCalledTimes(1)
  return h.fetchTasks.mock.calls[0][0]
}

const getReq = (qs: string) => new NextRequest(`http://localhost/api/export/sync?format=csv&filename=tasks${qs}`)
const postReq = (body: Record<string, unknown>) =>
  new NextRequest('http://localhost/api/export/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('T993 export/sync GET page/pageSize（保留 undefined 分支 + pageSize 上限钳制）', () => {
  it.each<[string, number | undefined, number | undefined, string]>([
    // [query, 期望 page, 期望 pageSize, 备注]
    ['', undefined, undefined, '双缺失 → 双 undefined（仓储回落默认 1/100）'],
    ['&page=2&pageSize=50', 2, 50, '正常值原样（与旧一致）'],
    ['&page=1', 1, undefined, '仅 page'],
    ['&pageSize=3', undefined, 3, '仅 pageSize'],
    ['&page=abc&pageSize=abc', undefined, undefined, '非数字 → undefined（与旧 NaN falsy 兜底一致）'],
    ['&page=&pageSize=', undefined, undefined, '空串 → undefined'],
    ['&page=0&pageSize=0', undefined, undefined, '「0」→ undefined 回落缺省（与旧一致，锁定于 pagination-caps-route.test.ts）'],
    ['&page=-5&pageSize=-5', undefined, undefined, '负数 → undefined 回落缺省（与旧一致）'],
    ['&pageSize=1000', undefined, 1000, '上界原样'],
    ['&pageSize=1001', undefined, 1000, '超上界 → 钳 FETCH_TASKS_MAX_PAGE_SIZE=1000（新增钳制）'],
    ['&pageSize=100000', undefined, 1000, '远超上界 → 钳 1000（旧：透传 100000、仓储层再钳，最终行数一致）'],
    ['&page=999999', 999999, undefined, 'page 无上界钳制（与旧一致）'],
    // 与旧语义不一致的收紧点（旧为 parseInt 前缀接受）：
    ['&page=10abc&pageSize=10abc', undefined, undefined, '尾随垃圾 → undefined（旧前缀语义 → 10）'],
    ['&page=1e3&pageSize=1e3', 1000, 1000, '科学计数 → 1000（旧 parseInt 前缀 → 1）'],
    ['&page=2.9&pageSize=2.9', 2, 2, '小数 → 向零截断（与旧 parseInt 一致）'],
    ['&page=0x10&pageSize=0x10', 16, 16, '十六进制 → 16（旧 parseInt(…,10) → 0 → undefined）'],
  ])('GET %s → page=%s pageSize=%s（%s）', async (qs, page, pageSize) => {
    const res = await GET(getReq(qs))
    expect(res.status).toBe(200)
    const arg = fetchTasksArg()
    expect(arg.page).toBe(page)
    expect(arg.pageSize).toBe(pageSize)
  })
})

describe('T993 export/sync POST page/pageSize（body 数字同口径）', () => {
  it.each<[Record<string, unknown>, number | undefined, number | undefined, string]>([
    [{}, undefined, undefined, '双缺失 → 双 undefined'],
    [{ page: 2, pageSize: 50 }, 2, 50, '正常值原样'],
    [{ page: 0, pageSize: 0 }, undefined, undefined, '「0」→ undefined 回落缺省（与旧一致）'],
    [{ page: -5, pageSize: -5 }, undefined, undefined, '负数 → undefined 回落缺省（与旧一致）'],
    [{ pageSize: 100000 }, undefined, 1000, '超上界 → 钳 1000（新增）'],
    [{ page: 2.9, pageSize: 2.9 }, 2, 2, '小数 → 向零截断（与旧一致）'],
    [{ page: 'abc', pageSize: '10abc' }, undefined, undefined, '非法字符串 → undefined（旧：abc>0 为 false → undefined；10abc 同）'],
    [{ page: 1e3, pageSize: 1e3 }, 1000, 1000, '科学计数数值 → 1000（旧直通 1000，pageSize 旧直通未钳）'],
  ])('POST body=%j → page=%s pageSize=%s（%s）', async (body, page, pageSize) => {
    const res = await POST(postReq({ format: 'csv', filename: 'f', ...body }))
    expect(res.status).toBe(200)
    const arg = fetchTasksArg()
    expect(arg.page).toBe(page)
    expect(arg.pageSize).toBe(pageSize)
  })

  it('POST 非法 JSON → 400（与本次改动无关的既有语义保持）', async () => {
    const req = new NextRequest('http://localhost/api/export/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(h.fetchTasks).not.toHaveBeenCalled()
  })
})
