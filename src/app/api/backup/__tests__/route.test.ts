import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/backup/backup-core', () => ({ listBackups: vi.fn(), createBackup: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))

import { GET, POST } from '../route'
import { listBackups, createBackup } from '@/lib/backup/backup-core'
const mList = vi.mocked(listBackups), mCreate = vi.mocked(createBackup)
const sample = [{ id: 'b1', filename: 'b1.json', size: 10 }]
beforeEach(() => vi.clearAllMocks())

describe('GET /api/backup', () => {
  it('returns backups list', async () => {
    mList.mockResolvedValue(sample as never)
    const r = await GET(new NextRequest('http://localhost/api/backup')); expect(r.status).toBe(200)
    const j = await r.json(); expect(j.success).toBe(true); expect(j.data.backups).toHaveLength(1); expect(j.data.backups[0].id).toBe('b1')
  })
  it('returns empty result', async () => {
    mList.mockResolvedValue([] as never)
    const r = await GET(new NextRequest('http://localhost/api/backup')); expect(r.status).toBe(200); expect((await r.json()).data.backups).toEqual([])
  })
  it('error -> 500 with error structure', async () => {
    mList.mockRejectedValue(new Error('disk fail'))
    const r = await GET(new NextRequest('http://localhost/api/backup')); expect(r.status).toBe(500)
    const j = await r.json(); expect(j.success).toBe(false); expect(j.error).toBeDefined()
  })
})
function postReq(body?: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/backup', { method: 'POST', body: raw ?? (body ? JSON.stringify(body) : undefined), headers: { 'content-type': 'application/json' } })
}
describe('POST /api/backup', () => {
  it('creates with userId -> 201', async () => {
    mCreate.mockResolvedValue({ id: 'n1' } as never)
    const r = await POST(postReq({ userId: 'u1' })); expect(r.status).toBe(201)
    expect(mCreate).toHaveBeenCalledWith({ userId: 'u-test' }); expect((await r.json()).data.backup.id).toBe('n1')
  })
  it('creates without body -> default {}', async () => {
    mCreate.mockResolvedValue({ id: 'n2' } as never)
    const r = await POST(postReq()); expect(r.status).toBe(201); expect(mCreate).toHaveBeenCalledWith({ userId: 'u-test' })
  })
  it('invalid JSON body falls back to default', async () => {
    mCreate.mockResolvedValue({ id: 'n3' } as never)
    const r = await POST(postReq(undefined, '{bad')); expect(r.status).toBe(201); expect(mCreate).toHaveBeenCalledWith({ userId: 'u-test' })
  })
  it('non-string userId ignored', async () => {
    mCreate.mockResolvedValue({ id: 'n4' } as never)
    const r = await POST(postReq({ userId: 42 })); expect(mCreate).toHaveBeenCalledWith({ userId: 'u-test' })
  })
  it('create failure -> 500', async () => {
    mCreate.mockRejectedValue(new Error('boom'))
    const r = await POST(postReq({})); expect(r.status).toBe(500); expect((await r.json()).success).toBe(false)
  })
})
