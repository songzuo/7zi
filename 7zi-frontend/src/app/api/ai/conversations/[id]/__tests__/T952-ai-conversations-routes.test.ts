/**
 * T952 — AI 会话按 id 路由回归（R184-B F3）
 * 覆盖：GET 取完整会话、GET 未知 id 404、PATCH 改标题、PATCH 空标题 400、
 * PATCH 未知 id 404、DELETE 删除后 GET 404、POST archive 置为 archived（幂等）。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, PATCH, DELETE } from '../route'
import { POST as ARCHIVE } from '../archive/route'
import { GET as LIST } from '../../route'
import { conversationsStore } from '@/lib/ai/conversations/store'

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const req = (body?: unknown) =>
  new NextRequest('http://localhost/api/ai/conversations/x', {
    method: body ? 'PATCH' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

function seed(id: string) {
  conversationsStore.set(id, {
    id,
    title: '原始标题',
    messages: [{ id: 'm1', role: 'user', content: 'hi', timestamp: Date.now() }],
    createdAt: Date.now() - 1000,
    updatedAt: Date.now() - 1000,
    status: 'active',
  })
}

describe('T952 /api/ai/conversations/:id', () => {
  beforeEach(() => {
    conversationsStore.clear()
  })

  it('GET returns the full conversation', async () => {
    seed('c1')
    const res = await GET(req() as never, ctx('c1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data).toMatchObject({ id: 'c1', title: '原始标题' })
    expect(body.data.messages).toHaveLength(1)
  })

  it('GET unknown id returns 404', async () => {
    const res = await GET(req() as never, ctx('nope'))
    expect(res.status).toBe(404)
  })

  it('list route and [id] route share the same store', async () => {
    seed('c2')
    const listRes = await LIST(new NextRequest('http://localhost/api/ai/conversations'))
    const list = await listRes.json()
    expect(list.data.conversations.map((c: { id: string }) => c.id)).toContain('c2')
    const detail = await GET(req() as never, ctx('c2'))
    expect(detail.status).toBe(200)
  })

  it('PATCH updates the title', async () => {
    seed('c3')
    const res = await PATCH(req({ title: '新标题' }), ctx('c3'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.title).toBe('新标题')
    expect(conversationsStore.get('c3')?.title).toBe('新标题')
  })

  it('PATCH rejects empty title with 400', async () => {
    seed('c4')
    const res = await PATCH(req({ title: '   ' }), ctx('c4'))
    expect(res.status).toBe(400)
  })

  it('PATCH unknown id returns 404', async () => {
    const res = await PATCH(req({ title: 'x' }), ctx('missing'))
    expect(res.status).toBe(404)
  })

  it('DELETE removes the conversation and later GET is 404', async () => {
    seed('c5')
    const del = await DELETE(req() as never, ctx('c5'))
    expect(del.status).toBe(200)
    expect(conversationsStore.has('c5')).toBe(false)
    const after = await GET(req() as never, ctx('c5'))
    expect(after.status).toBe(404)
  })

  it('POST archive marks the conversation archived and is idempotent', async () => {
    seed('c6')
    const res = await ARCHIVE(req() as never, ctx('c6'))
    expect(res.status).toBe(200)
    expect((await res.json()).data.status).toBe('archived')
    const again = await ARCHIVE(req() as never, ctx('c6'))
    expect(again.status).toBe(200)
    expect(conversationsStore.get('c6')?.status).toBe('archived')
  })

  it('POST archive unknown id returns 404', async () => {
    const res = await ARCHIVE(req() as never, ctx('missing'))
    expect(res.status).toBe(404)
  })

  // R256-A searchParams 校验回归：非法状态枚举不筛选、NaN 分页回落、limit 上钳 100
  it('list: invalid status enum falls back to no filtering', async () => {
    seed('s1')
    const res = await LIST(new NextRequest('http://localhost/api/ai/conversations?status=bogus'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.conversations.map((c: { id: string }) => c.id)).toContain('s1')
  })

  it('list: valid status enum still filters', async () => {
    seed('s2')
    const res = await LIST(new NextRequest('http://localhost/api/ai/conversations?status=archived'))
    const body = await res.json()
    expect(body.data.conversations.map((c: { id: string }) => c.id)).not.toContain('s2')
  })

  it('list: NaN/negative limit & offset fall back to defaults', async () => {
    seed('s3')
    const res = await LIST(
      new NextRequest('http://localhost/api/ai/conversations?limit=abc&offset=-5')
    )
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.limit).toBe(20)
    expect(body.data.offset).toBe(0)
    expect(body.data.conversations.map((c: { id: string }) => c.id)).toContain('s3')
  })

  it('list: oversized limit is clamped to 100', async () => {
    seed('s4')
    const res = await LIST(new NextRequest('http://localhost/api/ai/conversations?limit=9999'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.limit).toBe(100)
  })
})
