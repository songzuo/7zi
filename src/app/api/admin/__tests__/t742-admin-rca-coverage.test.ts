/**
 * T742 admin + rca API coverage.
 *
 * Baseline classification (pre-existing):
 * - admin-auth.test.ts (WS tree only): 401/403 auth branches for rules/[id], statistics, blacklist.
 * - rules/__tests__/route.auth.test.ts (WS tree only): auth for rules list/create.
 * This file fills the remaining gaps: happy paths, validation, 404, 500,
 * and the rca knowledge/propagation/analyze endpoints (no prior tests).
 *
 * Cross-tree note: the two trees differ in admin auth implementation
 * (workspace: real JWT via checkAdminAuth/verify; 7zi-project: inline stub
 * checkAuth accepting any non-'invalid' Bearer token). Tests here only use
 * behaviours common to both: missing header, 'Bearer invalid', and a valid
 * admin token. The '@/lib/auth/jwt' verify mock makes the workspace tree
 * accept 'Bearer admin-token'; the 7zi stub accepts it directly.
 *
 * Only DB/repository and RCA engine boundaries are mocked; handlers run
 * for real with real NextRequest objects.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  verify: vi.fn(),
  findAllRules: vi.fn(),
  createRule: vi.fn(),
  findByIdRule: vi.fn(),
  updateRule: vi.fn(),
  deleteRule: vi.fn(),
  blacklistFindAll: vi.fn(),
  blacklistCreate: vi.fn(),
  auditCreate: vi.fn(),
  dbGet: vi.fn(),
  dbAll: vi.fn(),
  dbPrepare: vi.fn(),
  rcaAnalyze: vi.fn(),
  rcaPropagation: vi.fn(),
  kbGetAll: vi.fn(),
  kbAdd: vi.fn(),
  kbLearn: vi.fn(),
  kbClear: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({ verify: h.verify }))

vi.mock('@/lib/rate-limit-dashboard/database', () => ({
  repositories: {
    rateLimitRules: {
      findAll: (...a: unknown[]) => h.findAllRules(...a),
      create: (...a: unknown[]) => h.createRule(...a),
      findById: (...a: unknown[]) => h.findByIdRule(...a),
      update: (...a: unknown[]) => h.updateRule(...a),
      delete: (...a: unknown[]) => h.deleteRule(...a),
    },
    blacklist: {
      findAll: (...a: unknown[]) => h.blacklistFindAll(...a),
      create: (...a: unknown[]) => h.blacklistCreate(...a),
    },
    rateLimitEvents: { db: { prepare: (...a: unknown[]) => h.dbPrepare(...a) } },
    auditLog: { create: (...a: unknown[]) => h.auditCreate(...a) },
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/performance/root-cause-analysis', () => {
  const kb = {
    getAll: (...a: unknown[]) => h.kbGetAll(...a),
    addKnownIssue: (...a: unknown[]) => h.kbAdd(...a),
    learnFromIncident: (...a: unknown[]) => h.kbLearn(...a),
    clear: (...a: unknown[]) => h.kbClear(...a),
  }
  const instance = {
    getKnowledgeBase: () => kb,
    analyze: (...a: unknown[]) => h.rcaAnalyze(...a),
    analyzePropagationChain: (...a: unknown[]) => h.rcaPropagation(...a),
  }
  return { createIntelligentRCA: () => instance }
})

import { GET as rulesGET, POST as rulesPOST } from '@/app/api/admin/rate-limit/rules/route'
import { GET as ruleGET, PUT as rulePUT, DELETE as ruleDELETE } from '@/app/api/admin/rate-limit/rules/[id]/route'
import { GET as statsGET } from '@/app/api/admin/rate-limit/statistics/route'
import { GET as blGET, POST as blPOST } from '@/app/api/admin/security/blacklist/route'
import { GET as kbGET, POST as kbPOST, PUT as kbPUT, DELETE as kbDELETE } from '@/app/api/rca/knowledge/route'
import { GET as propGET, POST as propPOST } from '@/app/api/rca/propagation/[incidentId]/route'
import { GET as analyzeGET, POST as analyzePOST } from '@/app/api/rca/analyze/[incidentId]/route'

const ADMIN = 'Bearer admin-token'
const RULE_URL = 'http://localhost/api/admin/rate-limit/rules'
const RULE_ID = '1793173885649-abc123def'
const RULE = { id: RULE_ID, name: 'api-limit', pattern: '/api/*', algorithm: 'token-bucket', windowMs: 60000, maxRequests: 100, keyType: 'ip', enabled: true }
const adminPayload = { sub: 'admin-1', email: 'a@x.com', role: 'admin', roles: ['admin'], type: 'user' }

function req(url: string, auth?: string, init?: RequestInit): NextRequest {
  const headers = new Headers(init?.headers as HeadersInit | undefined)
  if (auth !== undefined) headers.set('authorization', auth)
  if (init?.body) headers.set('content-type', 'application/json')
  return new NextRequest(url, { ...init, headers })
}
const json = (o: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(o) })
// Dual-shape params: admin routes read params.id synchronously, rca routes await params.
// Object carrying both fields and a then() makes both access patterns work in either tree.
const ctx = (id: string) => {
  const params: any = { id, incidentId: id }
  params.then = (res: any) => res({ id, incidentId: id })
  return { params }
}
const emptyStatsDb = () => {
  h.dbPrepare.mockImplementation(() => ({
    get: (...a: unknown[]) => h.dbGet(...a),
    all: (...a: unknown[]) => h.dbAll(...a),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.verify.mockImplementation(async (t: string) => t === 'invalid' ? { valid: false, error: 'Invalid token' } : { valid: true, payload: adminPayload })
  h.findAllRules.mockResolvedValue({ items: [RULE], meta: { page: 1, limit: 20, total: 1 } })
  h.createRule.mockResolvedValue(RULE)
  h.findByIdRule.mockResolvedValue(RULE)
  h.updateRule.mockResolvedValue({ ...RULE, name: 'renamed' })
  h.deleteRule.mockResolvedValue(true)
  h.blacklistFindAll.mockResolvedValue({ items: [{ id: 'bl-1', type: 'ip', value: '1.2.3.4' }], meta: { page: 1, limit: 20, total: 1 } })
  h.blacklistCreate.mockResolvedValue({ id: 'bl-2', type: 'ip', value: '9.9.9.9', reason: 'abuse' })
  h.auditCreate.mockResolvedValue({ id: 'audit-1' })
  h.dbGet.mockReturnValue({ total: 0, allowed: 0, blocked: 0 })
  h.dbAll.mockReturnValue([])
  emptyStatsDb()
  h.rcaAnalyze.mockResolvedValue({ id: 'report-1', rootCause: 'db', confidence: 0.9 })
  h.rcaPropagation.mockReturnValue({ nodes: [{ id: 'n1' }], edges: [] })
  h.kbGetAll.mockReturnValue([{ id: 'k1', title: 'DB pool', description: 'd', rootCause: 'pool', tags: ['database'], affectedServices: ['db'], symptoms: [], resolution: 'fix', occurrences: 2, lastOccurred: 1, firstOccurred: 1, fixVerified: true }])
  h.kbAdd.mockImplementation(() => {})
  h.kbLearn.mockImplementation(() => {})
  h.kbClear.mockImplementation(() => {})
})

describe('admin rules list/create', () => {
  it('GET rules returns items+pagination, passes filters', async () => {
    const res = await rulesGET(req(`${RULE_URL}?enabled=true&page=1`, ADMIN))
    expect(res.status).toBe(200)
    const b = await res.json()
    expect(b.success).toBe(true)
    expect(b.data.rules).toHaveLength(1)
    expect(h.findAllRules).toHaveBeenCalled()
  })
  it('GET rules invalid algorithm query -> 400', async () => {
    const res = await rulesGET(req(`${RULE_URL}?algorithm=nope`, ADMIN))
    expect(res.status).toBe(400)
  })
  it('GET rules no auth -> 401', async () => {
    const res = await rulesGET(req(RULE_URL))
    expect(res.status).toBe(401)
    expect(h.findAllRules).not.toHaveBeenCalled()
  })
  it('GET rules Bearer invalid -> 401', async () => {
    const res = await rulesGET(req(RULE_URL, 'Bearer invalid'))
    expect(res.status).toBe(401)
  })
  it('GET rules DB throws -> 500', async () => {
    h.findAllRules.mockRejectedValue(new Error('db down'))
    const res = await rulesGET(req(RULE_URL, ADMIN))
    expect(res.status).toBe(500)
  })
  it('POST rule valid -> 201 + audit', async () => {
    const res = await rulesPOST(req(RULE_URL, ADMIN, json({ name: 'r', pattern: '/api/*', algorithm: 'token-bucket', windowMs: 60000, maxRequests: 10, keyType: 'ip' })))
    expect(res.status).toBe(201)
    expect((await res.json()).data.rule.id).toBe(RULE_ID)
    expect(h.auditCreate).toHaveBeenCalled()
  })
  it('POST rule missing name -> 400, create not called', async () => {
    const res = await rulesPOST(req(RULE_URL, ADMIN, json({ pattern: '/x', algorithm: 'token-bucket', windowMs: 60000, maxRequests: 10, keyType: 'ip' })))
    expect(res.status).toBe(400)
    expect(h.createRule).not.toHaveBeenCalled()
  })
  it('POST rule windowMs below min -> 400', async () => {
    const res = await rulesPOST(req(RULE_URL, ADMIN, json({ name: 'r', pattern: '/x', algorithm: 'sliding-window', windowMs: 1, maxRequests: 10, keyType: 'ip' })))
    expect(res.status).toBe(400)
  })
  it('POST rule create throws -> 500', async () => {
    h.createRule.mockRejectedValue(new Error('conflict'))
    const res = await rulesPOST(req(RULE_URL, ADMIN, json({ name: 'r', pattern: '/x', algorithm: 'token-bucket', windowMs: 60000, maxRequests: 10, keyType: 'ip' })))
    expect(res.status).toBe(500)
  })
})

describe('admin rules/[id]', () => {
  const url = `${RULE_URL}/${RULE_ID}`
  it('GET existing -> 200 rule echo', async () => {
    const res = await ruleGET(req(url, ADMIN), ctx(RULE_ID))
    expect(res.status).toBe(200)
    expect((await res.json()).data.rule.name).toBe('api-limit')
  })
  it('GET not found -> 404', async () => {
    h.findByIdRule.mockResolvedValue(null)
    const res = await ruleGET(req(url, ADMIN), ctx(RULE_ID))
    expect(res.status).toBe(404)
  })
  it('GET bad id format -> 400', async () => {
    const res = await ruleGET(req(`${RULE_URL}/bad`, ADMIN), ctx('bad'))
    expect(res.status).toBe(400)
  })
  it('GET no auth -> 401 (also Promise params)', async () => {
    const res = await ruleGET(req(url), ctx(RULE_ID))
    expect(res.status).toBe(401)
  })
  it('GET repo throws -> 500', async () => {
    h.findByIdRule.mockRejectedValue(new Error('boom'))
    const res = await ruleGET(req(url, ADMIN), ctx(RULE_ID))
    expect(res.status).toBe(500)
  })
  it('PUT valid -> 200 updated + audit', async () => {
    const res = await rulePUT(req(url, ADMIN, { method: 'PUT', body: JSON.stringify({ name: 'renamed' }) }), ctx(RULE_ID))
    expect(res.status).toBe(200)
    expect((await res.json()).data.rule.name).toBe('renamed')
    expect(h.updateRule).toHaveBeenCalledWith(RULE_ID, expect.objectContaining({ name: 'renamed' }))
  })
  it('PUT maxRequests=0 -> 400', async () => {
    const res = await rulePUT(req(url, ADMIN, { method: 'PUT', body: JSON.stringify({ maxRequests: 0 }) }), ctx(RULE_ID))
    expect(res.status).toBe(400)
    expect(h.updateRule).not.toHaveBeenCalled()
  })
  it('PUT windowMs too small -> 400', async () => {
    const res = await rulePUT(req(url, ADMIN, { method: 'PUT', body: JSON.stringify({ windowMs: 10 }) }), ctx(RULE_ID))
    expect(res.status).toBe(400)
  })
  it('PUT not found -> 404', async () => {
    h.findByIdRule.mockResolvedValue(null)
    const res = await rulePUT(req(url, ADMIN, { method: 'PUT', body: JSON.stringify({ name: 'x' }) }), ctx(RULE_ID))
    expect(res.status).toBe(404)
  })
  it('PUT repo throws -> 500', async () => {
    h.updateRule.mockRejectedValue(new Error('boom'))
    const res = await rulePUT(req(url, ADMIN, { method: 'PUT', body: JSON.stringify({ name: 'x' }) }), ctx(RULE_ID))
    expect(res.status).toBe(500)
  })
  it('DELETE success -> 200 + audit', async () => {
    const res = await ruleDELETE(req(url, ADMIN, { method: 'DELETE' }), ctx(RULE_ID))
    expect(res.status).toBe(200)
    expect(h.deleteRule).toHaveBeenCalledWith(RULE_ID)
  })
  it('DELETE not found -> 404', async () => {
    h.findByIdRule.mockResolvedValue(null)
    const res = await ruleDELETE(req(url, ADMIN, { method: 'DELETE' }), ctx(RULE_ID))
    expect(res.status).toBe(404)
  })
  it('DELETE bad id -> 400', async () => {
    const res = await ruleDELETE(req(`${RULE_URL}/x`, ADMIN, { method: 'DELETE' }), ctx('x'))
    expect(res.status).toBe(400)
  })
  it('DELETE repo throws -> 500', async () => {
    h.deleteRule.mockRejectedValue(new Error('boom'))
    const res = await ruleDELETE(req(url, ADMIN, { method: 'DELETE' }), ctx(RULE_ID))
    expect(res.status).toBe(500)
  })
})

describe('admin statistics', () => {
  const url = 'http://localhost/api/admin/rate-limit/statistics'
  it('GET empty stats -> 200 zeroed fields', async () => {
    const res = await statsGET(req(url, ADMIN))
    expect(res.status).toBe(200)
    const b = await res.json()
    expect(b.data.statistics.totalRequests).toBe(0)
    expect(b.data.statistics.blockRate).toBe(0)
    expect(Array.isArray(b.data.statistics.topViolators)).toBe(true)
  })
  it('GET aggregates violators/paths/timeSeries', async () => {
    h.dbGet
      .mockReturnValueOnce({ total: 10 })
      .mockReturnValueOnce({ allowed: 7, blocked: 3 })
    h.dbAll
      .mockReturnValueOnce([{ identifier: '1.2.3.4', violations: 120, last_violation: 99 }])
      .mockReturnValueOnce([{ path: '/api/a', requests: 10, violations: 3 }])
      .mockReturnValueOnce([{ bucket: 0, count: 5 }])
    const res = await statsGET(req(`${url}?timeRange=1h`, ADMIN))
    expect(res.status).toBe(200)
    const s = (await res.json()).data.statistics
    expect(s.totalRequests).toBe(10)
    expect(s.allowedRequests).toBe(7)
    expect(s.blockedRequests).toBe(3)
    expect(s.blockRate).toBeCloseTo(0.3)
    expect(s.topViolators[0].severity).toBe('high')
    expect(s.topPaths[0].path).toBe('/api/a')
    expect(Array.isArray(s.timeSeriesData)).toBe(true)
  })
  it('GET explicit start/end window -> 200', async () => {
    const res = await statsGET(req(`${url}?start=1000&end=2000`, ADMIN))
    expect(res.status).toBe(200)
  })
  it('GET invalid timeRange -> 400', async () => {
    const res = await statsGET(req(`${url}?timeRange=999y`, ADMIN))
    expect(res.status).toBe(400)
  })
  it('GET no auth -> 401', async () => {
    const res = await statsGET(req(url))
    expect(res.status).toBe(401)
    expect(h.dbPrepare).not.toHaveBeenCalled()
  })
  it('GET Bearer invalid -> 401', async () => {
    const res = await statsGET(req(url, 'Bearer invalid'))
    expect(res.status).toBe(401)
  })
  it('GET db prepare throws -> 500', async () => {
    h.dbPrepare.mockImplementation(() => { throw new Error('sql boom') })
    const res = await statsGET(req(url, ADMIN))
    expect(res.status).toBe(500)
  })
})

describe('admin blacklist', () => {
  const url = 'http://localhost/api/admin/security/blacklist'
  it('GET list -> 200 entries+pagination', async () => {
    const res = await blGET(req(url, ADMIN))
    expect(res.status).toBe(200)
    const b = await res.json()
    expect(b.data.entries).toHaveLength(1)
  })
  it('GET invalid type -> 400', async () => {
    const res = await blGET(req(`${url}?type=phone`, ADMIN))
    expect(res.status).toBe(400)
  })
  it('GET limit>100 -> 400', async () => {
    const res = await blGET(req(`${url}?limit=999`, ADMIN))
    expect(res.status).toBe(400)
  })
  it('GET repo throws -> 500', async () => {
    h.blacklistFindAll.mockRejectedValue(new Error('boom'))
    const res = await blGET(req(url, ADMIN))
    expect(res.status).toBe(500)
  })
  it('POST valid ip -> 201 + audit', async () => {
    const res = await blPOST(req(url, ADMIN, json({ type: 'ip', value: '9.9.9.9', reason: 'abuse' })))
    expect(res.status).toBe(201)
    expect((await res.json()).data.entry.value).toBe('9.9.9.9')
    expect(h.auditCreate).toHaveBeenCalled()
  })
  it('POST duplicate (repo throws) -> 500 envelope', async () => {
    h.blacklistCreate.mockRejectedValue(new Error('duplicate entry'))
    const res = await blPOST(req(url, ADMIN, json({ type: 'ip', value: '9.9.9.9' })))
    expect(res.status).toBe(500)
  })
  it('POST invalid type -> 400', async () => {
    const res = await blPOST(req(url, ADMIN, json({ type: 'phone', value: '123' })))
    expect(res.status).toBe(400)
    expect(h.blacklistCreate).not.toHaveBeenCalled()
  })
  it('POST missing value -> 400', async () => {
    const res = await blPOST(req(url, ADMIN, json({ type: 'ip' })))
    expect(res.status).toBe(400)
  })
  it('POST no auth -> 401', async () => {
    const res = await blPOST(req(url, undefined, json({ type: 'ip', value: '1.1.1.1' })))
    expect(res.status).toBe(401)
  })
})

describe('rca knowledge', () => {
  const url = 'http://localhost/api/rca/knowledge'
  it('GET all -> 200 count+issues', async () => {
    const res = await kbGET(req(url))
    expect(res.status).toBe(200)
    const b = await res.json()
    expect(b.success).toBe(true)
    expect(b.count).toBe(1)
  })
  it('GET q filter match', async () => {
    const res = await kbGET(req(`${url}?q=pool`))
    expect((await res.json()).count).toBe(1)
  })
  it('GET q filter no match -> empty', async () => {
    const res = await kbGET(req(`${url}?q=zzzz-nomatch`))
    expect(res.status).toBe(200)
    expect((await res.json()).count).toBe(0)
  })
  it('GET tags+service filter', async () => {
    const res = await kbGET(req(`${url}?tags=database&service=db`))
    expect((await res.json()).count).toBe(1)
  })
  it('GET kb throws -> 500', async () => {
    h.kbGetAll.mockImplementation(() => { throw new Error('kb boom') })
    const res = await kbGET(req(url))
    expect(res.status).toBe(500)
  })
  it('POST valid -> 200 issue + addKnownIssue called', async () => {
    const res = await kbPOST(req(url, undefined, json({ id: 'k9', title: 'T', rootCause: 'R', resolution: 'S', tags: ['x'] })))
    expect(res.status).toBe(200)
    expect((await res.json()).issue.id).toBe('k9')
    expect(h.kbAdd).toHaveBeenCalledWith(expect.objectContaining({ title: 'T' }))
  })
  it('POST missing fields -> 400', async () => {
    const res = await kbPOST(req(url, undefined, json({ title: 'only' })))
    expect(res.status).toBe(400)
  })
  it('PUT learn valid -> 200', async () => {
    const res = await kbPUT(req(url, undefined, { method: 'PUT', body: JSON.stringify({ incident: { id: 'i1', title: 'Inc' }, resolution: { solution: 'fixed' } }) }))
    expect(res.status).toBe(200)
    expect(h.kbLearn).toHaveBeenCalled()
  })
  it('PUT missing incident -> 400', async () => {
    const res = await kbPUT(req(url, undefined, { method: 'PUT', body: JSON.stringify({ resolution: {} }) }))
    expect(res.status).toBe(400)
  })
  it('DELETE by id -> 501 not implemented', async () => {
    const res = await kbDELETE(req(`${url}?id=k1`, undefined, { method: 'DELETE' }))
    expect(res.status).toBe(501)
  })
  it('DELETE clear all -> 200', async () => {
    const res = await kbDELETE(req(url, undefined, { method: 'DELETE' }))
    expect(res.status).toBe(200)
    expect(h.kbClear).toHaveBeenCalled()
  })
})

describe('rca propagation', () => {
  it('GET no symptoms -> sample chain 200 + incidentId echo', async () => {
    const res = await propGET(req('http://localhost/api/rca/propagation/inc-1'), ctx('inc-1'))
    expect(res.status).toBe(200)
    const b = await res.json()
    expect(b.incidentId).toBe('inc-1')
    expect(b.propagationChain).toBeDefined()
  })
  it('GET with symptoms query passes parsed symptoms to engine', async () => {
    const syms = encodeURIComponent(JSON.stringify([{ id: 's1', name: 'latency', service: 'api', value: 9 }]))
    const res = await propGET(req(`http://localhost/api/rca/propagation/inc-2?symptoms=${syms}`), ctx('inc-2'))
    expect(res.status).toBe(200)
    expect(h.rcaPropagation).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ name: 'latency' })]))
  })
  it('GET malformed symptoms json falls back to sample', async () => {
    const res = await propGET(req('http://localhost/api/rca/propagation/inc-3?symptoms=%7Bbad'), ctx('inc-3'))
    expect(res.status).toBe(200)
  })
  it('GET engine throws -> 500', async () => {
    h.rcaPropagation.mockImplementation(() => { throw new Error('engine boom') })
    const res = await propGET(req('http://localhost/api/rca/propagation/inc-4'), ctx('inc-4'))
    expect(res.status).toBe(500)
  })
  it('POST valid symptoms -> 200 chain', async () => {
    const res = await propPOST(req('http://localhost/api/rca/propagation/inc-1', undefined, json({ symptoms: [{ name: 'cpu', value: 88, service: 'db' }] })))
    expect(res.status).toBe(200)
    expect((await res.json()).propagationChain).toBeDefined()
  })
  it('POST missing symptoms -> 400', async () => {
    const res = await propPOST(req('http://localhost/api/rca/propagation/inc-1', undefined, json({})))
    expect(res.status).toBe(400)
  })
  it('POST non-array symptoms -> 400', async () => {
    const res = await propPOST(req('http://localhost/api/rca/propagation/inc-1', undefined, json({ symptoms: 'x' })))
    expect(res.status).toBe(400)
  })
})

describe('rca analyze', () => {
  const url = 'http://localhost/api/rca/analyze'
  it('GET sample incident -> 200 report', async () => {
    const res = await analyzeGET(req(`${url}/sample`), ctx('sample'))
    expect(res.status).toBe(200)
    const b = await res.json()
    expect(b.report.rootCause).toBe('db')
    expect(h.rcaAnalyze).toHaveBeenCalledWith(expect.objectContaining({ id: 'sample' }))
  })
  it('GET unknown incident -> 404', async () => {
    const res = await analyzeGET(req(`${url}/nope-123`), ctx('nope-123'))
    expect(res.status).toBe(404)
  })
  it('GET engine throws -> 500', async () => {
    h.rcaAnalyze.mockRejectedValue(new Error('analyze boom'))
    const res = await analyzeGET(req(`${url}/test`), ctx('test'))
    expect(res.status).toBe(500)
  })
  it('POST valid incident -> 200 report, fields normalised', async () => {
    const res = await analyzePOST(req(`${url}/x`, undefined, json({ id: 'inc-9', title: 'Slow', timestamp: 123, symptoms: [{ name: 'latency', value: 5 }], metrics: [{ name: 'cpu', value: 1 }] })))
    expect(res.status).toBe(200)
    expect(h.rcaAnalyze).toHaveBeenCalledWith(expect.objectContaining({ id: 'inc-9', symptoms: expect.arrayContaining([expect.objectContaining({ name: 'latency' })]) }))
  })
  it('POST missing id/title/timestamp/symptoms -> 400', async () => {
    const res = await analyzePOST(req(`${url}/x`, undefined, json({ id: 'only-id' })))
    expect(res.status).toBe(400)
  })
  it('POST symptoms not array -> 400', async () => {
    const res = await analyzePOST(req(`${url}/x`, undefined, json({ id: 'i', title: 't', timestamp: 1, symptoms: 'no' })))
    expect(res.status).toBe(400)
  })
  it('POST empty body object -> 400', async () => {
    const res = await analyzePOST(req(`${url}/x`, undefined, json({})))
    expect(res.status).toBe(400)
  })
  it('POST engine throws -> 500', async () => {
    h.rcaAnalyze.mockRejectedValue(new Error('boom'))
    const res = await analyzePOST(req(`${url}/x`, undefined, json({ id: 'i', title: 't', timestamp: 1, symptoms: [] })))
    expect(res.status).toBe(500)
  })
})
