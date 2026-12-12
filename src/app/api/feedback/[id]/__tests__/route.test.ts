import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/db/index', () => ({ getDatabaseAsync: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))
vi.mock('@/lib/api/api-logger', () => ({ logRequestStart: vi.fn(() => ({})), logRequestComplete: vi.fn(), logRequestError: vi.fn() }))
vi.mock('@/lib/feedback/anti-spam', () => ({ detectSpam: vi.fn(async () => ({ is_spam: false, score: 0 })) }))
vi.mock('@/lib/db/query-optimizations', () => ({ getOptimizedFeedbackStats: vi.fn(async () => ({})) }))
vi.mock('@/lib/auth/jwt', () => ({ verify: vi.fn() }))

import { GET, PATCH, DELETE } from '../route'
import { getDatabaseAsync } from '@/lib/db/index'
import { verify } from '@/lib/auth/jwt'
const mDb = vi.mocked(getDatabaseAsync), mVerify = vi.mocked(verify)
const db: any = { queryRows: vi.fn(), exec: vi.fn() }
beforeEach(() => { vi.clearAllMocks(); mDb.mockResolvedValue(db) })
const p = (id: string) => ({ params: Promise.resolve({ id }) })
const admin = () => mVerify.mockResolvedValue({ valid: true, payload: { sub: 'a1', role: 'admin' } } as never)
const req = (method: string, body?: unknown, auth?: string) => new NextRequest('http://localhost/api/feedback/1', {
  method, body: body ? JSON.stringify(body) : undefined,
  headers: { ...(auth ? { authorization: auth } : {}), 'content-type': 'application/json' },
})
const row = { id: '1', status: 'pending', metadata: JSON.stringify({ k: 1 }), reviewed_at: null, resolved_at: null }

describe('GET /api/feedback/[id]', () => {
  it('found -> 200 parsed metadata', async () => {
    db.queryRows.mockReturnValueOnce([row])
    const r = await GET(req('GET'), p('1')); expect(r.status).toBe(200)
    const j = await r.json(); expect(j.data.metadata).toEqual({ k: 1 })
  })
  it('not found -> 404', async () => {
    db.queryRows.mockReturnValueOnce([])
    const r = await GET(req('GET'), p('999')); expect(r.status).toBe(404)
  })
  it('db error -> 500', async () => {
    db.queryRows.mockImplementationOnce(() => { throw new Error('db down') })
    const r = await GET(req('GET'), p('1')); expect(r.status).toBe(500)
  })
  it('null metadata stays undefined-ish (no parse crash)', async () => {
    db.queryRows.mockReturnValueOnce([{ ...row, metadata: null }])
    const r = await GET(req('GET'), p('1')); expect(r.status).toBe(200)
  })
})
describe('PATCH /api/feedback/[id] (no PUT exported)', () => {
  it('no auth header -> 401', async () => {
    const r = await PATCH(req('PATCH', { status: 'reviewed' }), p('1')); expect(r.status).toBe(401)
  })
  it('invalid token -> 401', async () => {
    mVerify.mockResolvedValue({ valid: false } as never)
    const r = await PATCH(req('PATCH', { status: 'reviewed' }, 'Bearer badtoken'), p('1')); expect(r.status).toBe(401)
  })
  it('non-admin role -> 403', async () => {
    mVerify.mockResolvedValue({ valid: true, payload: { sub: 'u', role: 'user' } } as never)
    const r = await PATCH(req('PATCH', { status: 'reviewed' }, 'Bearer tok'), p('1')); expect(r.status).toBe(403)
  })
  it('admin via roles[] -> reviewed sets reviewed_at once', async () => {
    mVerify.mockResolvedValue({ valid: true, payload: { sub: 'a', roles: ['admin'] } } as never)
    db.queryRows.mockReturnValueOnce([row]).mockReturnValueOnce([{ ...row, status: 'reviewed' }])
    const r = await PATCH(req('PATCH', { status: 'reviewed' }, 'Bearer tok'), p('1')); expect(r.status).toBe(200)
    expect(db.exec).toHaveBeenCalledWith(expect.stringContaining('reviewed_at = ?'), expect.any(Array))
  })
  it('resolved sets resolved_at; already-resolved does not re-set', async () => {
    admin()
    db.queryRows.mockReturnValueOnce([row]).mockReturnValueOnce([row])
    await PATCH(req('PATCH', { status: 'resolved' }, 'Bearer tok'), p('1'))
    expect(db.exec.mock.calls[0][0]).toContain('resolved_at = ?')
    vi.clearAllMocks(); admin()
    db.queryRows.mockReturnValueOnce([{ ...row, resolved_at: '2024-01-01' }]).mockReturnValueOnce([row])
    await PATCH(req('PATCH', { status: 'resolved' }, 'Bearer tok'), p('1'))
    expect(db.exec.mock.calls[0][0]).not.toContain('resolved_at = ?')
  })
  it('priority+admin_notes+metadata update', async () => {
    admin()
    db.queryRows.mockReturnValueOnce([row]).mockReturnValueOnce([row])
    const r = await PATCH(req('PATCH', { priority: 'high', admin_notes: 'n', metadata: { x: 1 } }, 'Bearer tok'), p('1'))
    expect(r.status).toBe(200); const sql = db.exec.mock.calls[0][0] as string
    expect(sql).toContain('priority = ?'); expect(sql).toContain('admin_notes = ?'); expect(sql).toContain('metadata = ?')
  })
  it('admin + not found -> 404', async () => {
    admin(); db.queryRows.mockReturnValueOnce([])
    const r = await PATCH(req('PATCH', { status: 'reviewed' }, 'Bearer tok'), p('999')); expect(r.status).toBe(404)
  })
})
describe('DELETE /api/feedback/[id]', () => {
  it('exists -> 200 and exec DELETE', async () => {
    admin()
    db.queryRows.mockReturnValueOnce([row])
    const r = await DELETE(req('DELETE', undefined, 'Bearer tok'), p('1')); expect(r.status).toBe(200)
    expect(db.exec).toHaveBeenCalledWith('DELETE FROM feedbacks WHERE id = ?', ['1'])
    expect((await r.json()).data.message).toMatch(/deleted/i)
  })
  it('no auth header -> 401, no db read/delete', async () => {
    const r = await DELETE(req('DELETE'), p('1')); expect(r.status).toBe(401)
    expect(db.queryRows).not.toHaveBeenCalled(); expect(db.exec).not.toHaveBeenCalled()
  })
  it('invalid token -> 401, no db read/delete', async () => {
    mVerify.mockResolvedValue({ valid: false } as never)
    const r = await DELETE(req('DELETE', undefined, 'Bearer badtoken'), p('1')); expect(r.status).toBe(401)
    expect(db.queryRows).not.toHaveBeenCalled(); expect(db.exec).not.toHaveBeenCalled()
  })
  it('non-admin role -> 403, no db read/delete', async () => {
    mVerify.mockResolvedValue({ valid: true, payload: { sub: 'u', role: 'user' } } as never)
    const r = await DELETE(req('DELETE', undefined, 'Bearer tok'), p('1')); expect(r.status).toBe(403)
    expect(db.queryRows).not.toHaveBeenCalled(); expect(db.exec).not.toHaveBeenCalled()
  })
  it('not found -> 404, no exec', async () => {
    admin()
    db.queryRows.mockReturnValueOnce([])
    const r = await DELETE(req('DELETE', undefined, 'Bearer tok'), p('9')); expect(r.status).toBe(404); expect(db.exec).not.toHaveBeenCalled()
  })
  it('db error -> 500', async () => {
    admin()
    db.queryRows.mockReturnValueOnce([row]); db.exec.mockImplementationOnce(() => { throw new Error('x') })
    const r = await DELETE(req('DELETE', undefined, 'Bearer tok'), p('1')); expect(r.status).toBe(500)
  })
})
