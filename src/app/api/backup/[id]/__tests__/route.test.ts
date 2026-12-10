import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/backup/backup-core', () => ({ getBackup: vi.fn(), deleteBackup: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))
import { GET, DELETE } from '../route'
import { getBackup, deleteBackup } from '@/lib/backup/backup-core'
const mGet = vi.mocked(getBackup), mDel = vi.mocked(deleteBackup)
beforeEach(() => vi.clearAllMocks())
const req = (m = 'GET') => new NextRequest('http://localhost/api/backup/x', { method: m })
const p = (id: string) => ({ params: Promise.resolve({ id }) })
const found = { metadata: { filename: 'backup-1.json', id: 'b1' }, data: { data: { users: 3 }, _system: { v: 1 } } }

describe('GET /api/backup/[id]', () => {
  it('found -> 200 download with headers & payload reshaping', async () => {
    mGet.mockResolvedValue(found as never)
    const r = await GET(req(), p('b1')); expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toContain('application/json')
    expect(r.headers.get('content-disposition')).toContain('backup-1.json')
    const j = JSON.parse(await r.text()); expect(j.data).toEqual({ users: 3 }); expect(j._system).toEqual({ v: 1 }); expect(j.metadata.id).toBe('b1')
  })
  it('not found -> 404', async () => {
    mGet.mockResolvedValue(null as never)
    const r = await GET(req(), p('nope')); expect(r.status).toBe(404); expect(mGet).toHaveBeenCalledWith('nope')
  })
  it('empty/odd id passed through to core (no local validation) -> 404 when core null', async () => {
    mGet.mockResolvedValue(undefined as never)
    const r = await GET(req(), p('')); expect(r.status).toBe(404); expect(mGet).toHaveBeenCalledWith('')
  })
  it('core throws -> 500', async () => {
    mGet.mockRejectedValue(new Error('read fail'))
    const r = await GET(req(), p('b1')); expect(r.status).toBe(500)
    expect((await r.json()).success).toBe(false)
  })
})
describe('DELETE /api/backup/[id]', () => {
  it('deleted -> 200 message', async () => {
    mDel.mockResolvedValue(true as never)
    const r = await DELETE(req('DELETE'), p('b1')); expect(r.status).toBe(200)
    const j = await r.json(); expect(j.success).toBe(true); expect(j.data.message).toMatch(/deleted/i)
  })
  it('not found (false) -> 404', async () => {
    mDel.mockResolvedValue(false as never)
    const r = await DELETE(req('DELETE'), p('x')); expect(r.status).toBe(404)
  })
  it('core throws -> 500', async () => {
    mDel.mockRejectedValue(new Error('rm fail'))
    const r = await DELETE(req('DELETE'), p('b1')); expect(r.status).toBe(500)
  })
  it('passes exact id to core', async () => {
    mDel.mockResolvedValue(true as never)
    await DELETE(req('DELETE'), p('abc-123')); expect(mDel).toHaveBeenCalledWith('abc-123')
  })
})
