/**
 * T734 workflow API coverage — executions / history / metrics / versions subset.
 *
 * Real NextRequest + params call the exported handlers. Only the service
 * boundaries (workflowMonitoring, workflowHistoryService,
 * workflowVersionService, logger) are mocked; handler logic runs for real.
 *
 * Cross-tree note: the two trees intentionally differ in a few places
 * (executions success envelope + ownership-mismatch status, versions GET
 * pagination validation/echo, DELETE error type). Where the trees diverge
 * these tests assert the union of the two real behaviours and the report
 * (T734_报告.md) documents each divergence; everywhere else status is exact.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
// 这些路由（executions / history / metrics / versions 全部子路由）已接入
// requireBearerAuth()；不 mock 会被 401 拦掉，永远走不到被测分支。
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({
  getExecutions: vi.fn(),
  getExecutionDetails: vi.fn(),
  getExecution: vi.fn(),
  cancelExecution: vi.fn(),
  getMetrics: vi.fn(),
  getWorkflowMetrics: vi.fn(),
  getPerformanceTrend: vi.fn(),
  getBottleneckNodes: vi.fn(),
  queryHistory: vi.fn(),
  getVersions: vi.fn(),
  createVersion: vi.fn(),
  getVersion: vi.fn(),
  compareVersions: vi.fn(),
  getVersionSettings: vi.fn(),
  updateVersionSettings: vi.fn(),
  rollbackToVersion: vi.fn(),
}))

vi.mock('@/lib/workflow/monitoring', () => ({
  workflowMonitoring: {
    getExecutions: (...a: unknown[]) => m.getExecutions(...a),
    getExecutionDetails: (...a: unknown[]) => m.getExecutionDetails(...a),
    getExecution: (...a: unknown[]) => m.getExecution(...a),
    cancelExecution: (...a: unknown[]) => m.cancelExecution(...a),
    getMetrics: (...a: unknown[]) => m.getMetrics(...a),
    getWorkflowMetrics: (...a: unknown[]) => m.getWorkflowMetrics(...a),
    getPerformanceTrend: (...a: unknown[]) => m.getPerformanceTrend(...a),
    getBottleneckNodes: (...a: unknown[]) => m.getBottleneckNodes(...a),
  },
}))
vi.mock('@/lib/workflow/history', () => ({
  workflowHistoryService: { queryHistory: (...a: unknown[]) => m.queryHistory(...a) },
}))
vi.mock('@/lib/workflow/version-service', () => ({
  workflowVersionService: {
    getVersions: (...a: unknown[]) => m.getVersions(...a),
    createVersion: (...a: unknown[]) => m.createVersion(...a),
    getVersion: (...a: unknown[]) => m.getVersion(...a),
    compareVersions: (...a: unknown[]) => m.compareVersions(...a),
    getVersionSettings: (...a: unknown[]) => m.getVersionSettings(...a),
    updateVersionSettings: (...a: unknown[]) => m.updateVersionSettings(...a),
    rollbackToVersion: (...a: unknown[]) => m.rollbackToVersion(...a),
  },
}))
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn(), auth: vi.fn() },
}))

import { GET as listExecutions } from '../../executions/route'
import { GET as getExecutionDetail } from '../../executions/[execId]/route'
import { POST as cancelExecution } from '../../executions/[execId]/cancel/route'
import { GET as getHistory } from '../../history/route'
import { GET as getMetrics } from '../../metrics/route'
import { GET as listVersions, POST as createVersion } from '../route'
import { GET as getVersion, DELETE as deleteVersion } from '../[versionId]/route'
import { GET as compareVersions } from '../compare/route'
import { GET as getSettings, PUT as updateSettings } from '../settings/route'
import { POST as rollback } from '../[versionId]/rollback/route'

// Keep the literal key set so each handler's own RouteParams shape is preserved
// (a plain Record<string, string> erases the required keys and breaks assignability).
const P = <T extends Record<string, string>>(o: T) => ({ params: Promise.resolve(o) })

// NextRequest accepts Next's own RequestInit (signal?: AbortSignal, not null).
// `body` is widened to `unknown` here because callers pass plain JSON literals.
type NextRequestInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>
type ReqInit = Omit<NextRequestInit, 'body'> & { body?: unknown }

function req(path: string, init: ReqInit = {}): NextRequest {
  const { body, ...rest } = init
  const headers = new Headers(rest.headers)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  return new NextRequest(new URL(path, 'http://localhost'), {
    ...rest,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

/** Success envelope differs across trees for executions; unwrap either shape. */
const payload = (b: any) => b?.data ?? b
const text = (b: any) => JSON.stringify(b)

const EXEC = { id: 'exec_1', workflowId: 'wf_1', status: 'running' }
const VERSION = { id: 'ver_1', workflowId: 'wf_1', versionNumber: 2, nodes: [{ id: 'n1' }], edges: [], config: { timeout: 10 } }

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset())
  m.getExecutions.mockReturnValue({ executions: [], total: 0 })
  m.getExecutionDetails.mockReturnValue({ execution: EXEC, nodes: [], metrics: null, alerts: [] })
  m.getExecution.mockReturnValue(EXEC)
  m.cancelExecution.mockReturnValue({ ...EXEC, status: 'cancelled' })
  m.getMetrics.mockReturnValue({ executionId: 'exec_1', totalDuration: 5 })
  m.getWorkflowMetrics.mockReturnValue({ totalExecutions: 3, avgDuration: 9 })
  m.getPerformanceTrend.mockReturnValue([{ date: '2026-01-01', executions: 1 }])
  m.getBottleneckNodes.mockReturnValue([{ nodeId: 'n1', avgDuration: 7 }])
  m.queryHistory.mockResolvedValue({ entries: [], total: 0 })
  m.getVersions.mockResolvedValue({ versions: [VERSION], total: 1 })
  m.createVersion.mockResolvedValue({ id: 'ver_new', versionNumber: 3 })
  m.getVersion.mockResolvedValue(VERSION)
  m.compareVersions.mockResolvedValue({ workflowId: 'wf_1', changes: [] })
  m.getVersionSettings.mockResolvedValue({ maxVersions: 50, autoVersionOnUpdate: true, retentionDays: 90 })
  m.updateVersionSettings.mockResolvedValue({ maxVersions: 10, retentionDays: 30 })
  m.rollbackToVersion.mockResolvedValue({ id: 'ver_rb', versionNumber: 4 })
})

describe('auth gate', () => {
  it('鉴权失败 → 401 且不调用任何 service（requireBearerAuth 拒绝分支）', async () => {
    const { requireBearerAuth } = await import('@/lib/auth/require-bearer')
    vi.mocked(requireBearerAuth).mockResolvedValueOnce({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })
    const r = await listExecutions(req('/api/workflow/wf_1/executions'), P({ id: 'wf_1' }))
    expect(r.status).toBe(401)
    expect(m.getExecutions).not.toHaveBeenCalled()
  })
})

describe('executions list', () => {
  it('empty list -> 200 with empty executions', async () => {
    const r = await listExecutions(req('/api/workflow/wf_1/executions'), P({ id: 'wf_1' }))
    const b = await r.json()
    expect(r.status).toBe(200)
    expect(payload(b).executions).toEqual([])
    expect(payload(b).total).toBe(0)
  })

  it('forwards status/limit/offset/order to monitoring', async () => {
    m.getExecutions.mockReturnValue({ executions: [EXEC], total: 1 })
    const r = await listExecutions(req('/api/workflow/wf_1/executions?status=running&limit=10&offset=2&orderBy=duration&order=asc'), P({ id: 'wf_1' }))
    expect(r.status).toBe(200)
    expect(m.getExecutions).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'wf_1', status: 'running', limit: 10, offset: 2, orderBy: 'duration', order: 'asc' }))
    expect(payload(await r.json()).executions).toHaveLength(1)
  })

  it('monitoring throws -> 500, internal detail not leaked', async () => {
    m.getExecutions.mockImplementation(() => { throw new Error('SECRET_DB_DETAIL') })
    const r = await listExecutions(req('/api/workflow/wf_1/executions'), P({ id: 'wf_1' }))
    expect(r.status).toBe(500)
    expect(text(await r.json())).not.toContain('SECRET_DB_DETAIL')
  })
})

describe('execution detail', () => {
  it('success -> 200', async () => {
    const r = await getExecutionDetail(req('/x'), P({ id: 'wf_1', execId: 'exec_1' }))
    expect(r.status).toBe(200)
    expect(payload(await r.json()).execution.id).toBe('exec_1')
  })

  it('missing execution -> 404', async () => {
    m.getExecutionDetails.mockReturnValue({ execution: undefined, nodes: [], metrics: null, alerts: [] })
    const r = await getExecutionDetail(req('/x'), P({ id: 'wf_1', execId: 'nope' }))
    expect(r.status).toBe(404)
  })

  it('workflow mismatch -> 400 (deploy tree) or 404 (workspace tree)', async () => {
    m.getExecutionDetails.mockReturnValue({ execution: { ...EXEC, workflowId: 'other' }, nodes: [], metrics: null, alerts: [] })
    const r = await getExecutionDetail(req('/x'), P({ id: 'wf_1', execId: 'exec_1' }))
    expect([400, 404]).toContain(r.status)
  })

  it('service throws -> 500', async () => {
    m.getExecutionDetails.mockImplementation(() => { throw new Error('boom') })
    const r = await getExecutionDetail(req('/x'), P({ id: 'wf_1', execId: 'exec_1' }))
    expect(r.status).toBe(500)
  })
})

describe('cancel execution', () => {
  const post = () => cancelExecution(req('/x', { method: 'POST', body: {} }), P({ id: 'wf_1', execId: 'exec_1' }))

  it('running -> cancelled success', async () => {
    const r = await post()
    expect(r.status).toBe(200)
    const b = payload(await r.json())
    expect((b.execution ?? b).status).toBe('cancelled')
    expect(m.cancelExecution).toHaveBeenCalledWith('exec_1')
  })

  it('missing execution -> 404', async () => {
    m.getExecution.mockReturnValue(undefined)
    expect((await post()).status).toBe(404)
    expect(m.cancelExecution).not.toHaveBeenCalled()
  })

  it('workflow mismatch -> 400 (deploy) or 404 (workspace)', async () => {
    m.getExecution.mockReturnValue({ ...EXEC, workflowId: 'other' })
    expect([400, 404]).toContain((await post()).status)
  })

  it.each(['completed', 'failed', 'cancelled'])('%s execution -> 400, cancel not called', async (status) => {
    m.getExecution.mockReturnValue({ ...EXEC, status })
    const r = await post()
    expect(r.status).toBe(400)
    expect(m.cancelExecution).not.toHaveBeenCalled()
  })

  it('service throws -> 500', async () => {
    m.getExecution.mockImplementation(() => { throw new Error('boom') })
    expect((await post()).status).toBe(500)
  })
})

describe('history', () => {
  it('empty history -> 200', async () => {
    const r = await getHistory(req('/api/workflow/wf_1/history'), P({ id: 'wf_1' }))
    expect(r.status).toBe(200)
    expect(m.queryHistory).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'wf_1' }), { limit: 100, offset: 0 })
  })

  it('forwards operation/userId/success/time filters', async () => {
    await getHistory(req('/api/workflow/wf_1/history?operation=create&userId=u1&success=false&startTime=2026-01-01T00:00:00Z&limit=5&offset=1'), P({ id: 'wf_1' }))
    expect(m.queryHistory).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'create', userId: 'u1', success: false, startTime: '2026-01-01T00:00:00Z' }),
      { limit: 5, offset: 1 },
    )
  })

  it.each(['limit=0', 'limit=1001', 'limit=abc', 'offset=-1'])('invalid paging %s -> 400', async (qs) => {
    const r = await getHistory(req(`/api/workflow/wf_1/history?${qs}`), P({ id: 'wf_1' }))
    expect(r.status).toBe(400)
    expect(m.queryHistory).not.toHaveBeenCalled()
  })

  it('service throws -> 500', async () => {
    m.queryHistory.mockRejectedValue(new Error('boom'))
    const r = await getHistory(req('/api/workflow/wf_1/history'), P({ id: 'wf_1' }))
    expect(r.status).toBe(500)
  })
})

describe('metrics', () => {
  it('workflow metrics only by default (no optional keys)', async () => {
    const r = await getMetrics(req('/x'), P({ id: 'wf_1' }))
    const b = await r.json()
    expect(r.status).toBe(200)
    expect(b.workflowMetrics.totalExecutions).toBe(3)
    expect(b).not.toHaveProperty('metrics')
    expect(b).not.toHaveProperty('trend')
    expect(b).not.toHaveProperty('bottlenecks')
  })

  it('executionId + dates forwarded', async () => {
    const r = await getMetrics(req('/x?executionId=exec_1&startDate=2026-01-01&endDate=2026-01-31'), P({ id: 'wf_1' }))
    const b = await r.json()
    expect(r.status).toBe(200)
    expect(b.metrics.executionId).toBe('exec_1')
    expect(m.getMetrics).toHaveBeenCalledWith('wf_1', 'exec_1')
    expect(m.getWorkflowMetrics).toHaveBeenCalledWith('wf_1', { startDate: '2026-01-01', endDate: '2026-01-31' })
  })

  it('includeTrend / includeBottlenecks flags with custom values', async () => {
    const r = await getMetrics(req('/x?includeTrend=true&trendDays=30&includeBottlenecks=true&bottleneckLimit=2'), P({ id: 'wf_1' }))
    const b = await r.json()
    expect(r.status).toBe(200)
    expect(b.trend).toHaveLength(1)
    expect(b.bottlenecks[0].nodeId).toBe('n1')
    expect(m.getPerformanceTrend).toHaveBeenCalledWith('wf_1', 30)
    expect(m.getBottleneckNodes).toHaveBeenCalledWith('wf_1', 2)
  })

  it('monitoring throws -> 500 structured error', async () => {
    m.getWorkflowMetrics.mockImplementation(() => { throw new Error('boom') })
    const r = await getMetrics(req('/x'), P({ id: 'wf_1' }))
    expect(r.status).toBe(500)
    expect(text(await r.json())).toContain('Failed to fetch workflow metrics')
  })
})

describe('versions list/create', () => {
  it('GET list success', async () => {
    const r = await listVersions(req('/x?limit=10&offset=0'), P({ id: 'wf_1' }))
    expect(r.status).toBe(200)
    const b = payload(await r.json())
    expect(b.versions).toHaveLength(1)
    expect(m.getVersions).toHaveBeenCalledWith('wf_1', { limit: 10, offset: 0 })
  })

  it('GET empty list -> 200', async () => {
    m.getVersions.mockResolvedValue({ versions: [], total: 0 })
    const r = await listVersions(req('/x'), P({ id: 'wf_1' }))
    expect(r.status).toBe(200)
    expect(payload(await r.json()).versions).toEqual([])
  })

  it('GET invalid limit -> 400 (workspace) or 200 passthrough (deploy tree)', async () => {
    const r = await listVersions(req('/x?limit=0'), P({ id: 'wf_1' }))
    expect([200, 400]).toContain(r.status)
  })

  it('GET service throws -> 500', async () => {
    m.getVersions.mockRejectedValue(new Error('boom'))
    expect((await listVersions(req('/x'), P({ id: 'wf_1' }))).status).toBe(500)
  })

  it('POST create success -> 201', async () => {
    const r = await createVersion(req('/x', { method: 'POST', body: { name: 'W', nodes: [], edges: [], userId: 'u1' } }), P({ id: 'wf_1' }))
    expect(r.status).toBe(201)
    expect(payload(await r.json()).id).toBe('ver_new')
  })

  it('POST missing name -> 400, service not called', async () => {
    const r = await createVersion(req('/x', { method: 'POST', body: { nodes: [], edges: [] } }), P({ id: 'wf_1' }))
    expect(r.status).toBe(400)
    expect(m.createVersion).not.toHaveBeenCalled()
  })

  it.each([
    ['nodes not array', { name: 'W', nodes: 'x', edges: [] }],
    ['edges not array', { name: 'W', nodes: [], edges: 'x' }],
  ])('POST validation: %s -> 400', async (_label, body) => {
    const r = await createVersion(req('/x', { method: 'POST', body }), P({ id: 'wf_1' }))
    expect(r.status).toBe(400)
    expect(m.createVersion).not.toHaveBeenCalled()
  })

  it('POST service throws -> 500', async () => {
    m.createVersion.mockRejectedValue(new Error('boom'))
    const r = await createVersion(req('/x', { method: 'POST', body: { name: 'W', nodes: [], edges: [] } }), P({ id: 'wf_1' }))
    expect(r.status).toBe(500)
  })
})

describe('version detail/delete', () => {
  it('GET existing -> 200', async () => {
    const r = await getVersion(req('/x'), P({ id: 'wf_1', versionId: 'ver_1' }))
    expect(r.status).toBe(200)
    expect(payload(await r.json()).id).toBe('ver_1')
  })

  it('GET missing -> 404', async () => {
    m.getVersion.mockResolvedValue(null)
    expect((await getVersion(req('/x'), P({ id: 'wf_1', versionId: 'nope' }))).status).toBe(404)
  })

  it('DELETE missing -> 404', async () => {
    m.getVersion.mockResolvedValue(null)
    expect((await deleteVersion(req('/x', { method: 'DELETE' }), P({ id: 'wf_1', versionId: 'nope' }))).status).toBe(404)
  })

  it('DELETE workflow mismatch -> 404', async () => {
    m.getVersion.mockResolvedValue({ ...VERSION, workflowId: 'other' })
    expect((await deleteVersion(req('/x', { method: 'DELETE' }), P({ id: 'wf_1', versionId: 'ver_1' }))).status).toBe(404)
  })

  it('DELETE existing -> 403 (direct deletion forbidden)', async () => {
    const r = await deleteVersion(req('/x', { method: 'DELETE' }), P({ id: 'wf_1', versionId: 'ver_1' }))
    expect(r.status).toBe(403)
  })
})

describe('versions compare', () => {
  it.each([
    '/x',
    '/x?fromVersionId=v1',
    '/x?toVersionId=v2',
  ])('missing params %s -> 400', async (path) => {
    const r = await compareVersions(req(path), P({ id: 'wf_1' }))
    expect(r.status).toBe(400)
    expect(m.compareVersions).not.toHaveBeenCalled()
  })

  it('success -> 200 diff', async () => {
    const r = await compareVersions(req('/x?fromVersionId=v1&toVersionId=v2'), P({ id: 'wf_1' }))
    expect(r.status).toBe(200)
    expect(payload(await r.json()).workflowId).toBe('wf_1')
  })

  it('diff belongs to other workflow -> 404', async () => {
    m.compareVersions.mockResolvedValue({ workflowId: 'other', changes: [] })
    expect((await compareVersions(req('/x?fromVersionId=v1&toVersionId=v2'), P({ id: 'wf_1' }))).status).toBe(404)
  })

  it("service 'not found' error -> 404", async () => {
    m.compareVersions.mockRejectedValue(new Error('Version not found: v1'))
    expect((await compareVersions(req('/x?fromVersionId=v1&toVersionId=v2'), P({ id: 'wf_1' }))).status).toBe(404)
  })

  it('service generic error -> 500', async () => {
    m.compareVersions.mockRejectedValue(new Error('boom'))
    expect((await compareVersions(req('/x?fromVersionId=v1&toVersionId=v2'), P({ id: 'wf_1' }))).status).toBe(500)
  })
})

describe('versions settings', () => {
  it('GET success', async () => {
    const r = await getSettings(req('/x'), P({ id: 'wf_1' }))
    expect(r.status).toBe(200)
    expect(payload(await r.json()).maxVersions).toBe(50)
  })

  it('GET service throws -> 500', async () => {
    m.getVersionSettings.mockRejectedValue(new Error('boom'))
    expect((await getSettings(req('/x'), P({ id: 'wf_1' }))).status).toBe(500)
  })

  it('PUT valid -> 200', async () => {
    const r = await updateSettings(req('/x', { method: 'PUT', body: { maxVersions: 10, retentionDays: 30, autoVersionOnUpdate: false } }), P({ id: 'wf_1' }))
    expect(r.status).toBe(200)
    expect(payload(await r.json()).maxVersions).toBe(10)
  })

  it.each([
    ['maxVersions=0', { maxVersions: 0 }],
    ['maxVersions=1001', { maxVersions: 1001 }],
    ['maxVersions=string', { maxVersions: '10' }],
    ['retentionDays=0', { retentionDays: 0 }],
    ['retentionDays=366', { retentionDays: 366 }],
  ])('PUT validation %s -> 400, service not called', async (_label, body) => {
    const r = await updateSettings(req('/x', { method: 'PUT', body }), P({ id: 'wf_1' }))
    expect(r.status).toBe(400)
    expect(m.updateVersionSettings).not.toHaveBeenCalled()
  })

  it('PUT service throws -> 500', async () => {
    m.updateVersionSettings.mockRejectedValue(new Error('boom'))
    const r = await updateSettings(req('/x', { method: 'PUT', body: { maxVersions: 10 } }), P({ id: 'wf_1' }))
    expect(r.status).toBe(500)
  })
})

describe('rollback', () => {
  const post = (body: unknown = { userId: 'u1' }) =>
    rollback(req('/x', { method: 'POST', body }), P({ id: 'wf_1', versionId: 'ver_1' }))

  it('success -> 200 with rollback summary', async () => {
    const r = await post()
    const b = payload(await r.json())
    expect(r.status).toBe(200)
    expect(b.newVersionId).toBe('ver_rb')
    expect(b.rollbackFromVersion).toBe(2)
    expect(m.rollbackToVersion).toHaveBeenCalledWith('wf_1', 'ver_1', { createdBy: 'u1' })
  })

  it('missing version -> 404, rollback not called', async () => {
    m.getVersion.mockResolvedValue(null)
    expect((await post()).status).toBe(404)
    expect(m.rollbackToVersion).not.toHaveBeenCalled()
  })

  it('workflow mismatch -> 404', async () => {
    m.getVersion.mockResolvedValue({ ...VERSION, workflowId: 'other' })
    expect((await post()).status).toBe(404)
  })

  it('rollback service throws generic -> 500', async () => {
    m.rollbackToVersion.mockRejectedValue(new Error('boom'))
    expect((await post()).status).toBe(500)
  })

  it("getVersion 'not found' throw -> 404", async () => {
    m.getVersion.mockRejectedValue(new Error('Version not found: ver_1'))
    expect((await post()).status).toBe(404)
  })
})
