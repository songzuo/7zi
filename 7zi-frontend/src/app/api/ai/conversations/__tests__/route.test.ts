/**
 * AI Conversations API Tests — GET /api/ai/conversations
 *
 * 契约摘要（读 src/app/api/ai/conversations/route.ts + src/lib/ai/conversations/store.ts 得到）：
 * - 无鉴权。GET 返回 200 { success:true, data:{ conversations:Summary[], total, limit, offset }, timestamp }
 * - Summary: { id, title, messageCount, createdAt, updatedAt, status, tags }
 * - query：status 白名单 'active'|'archived'，非法值 → 不过滤；limit 缺省 20，
 *   上限 100，非正数/非法 → 回落 20；offset 缺省 0，负数/非法 → 回落 0
 * - store 预置 2 条样例会话：conv_sample_1(active) / conv_sample_2(archived)
 *
 * Mock 策略：使用真实 store（内存 Map），通过直接写入 conversationsStore 构造数据，
 * 用 afterEach 恢复，避免污染其他路由测试。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

import { conversationsStore, type AIConversation } from '@/lib/ai/conversations/store'
import { GET } from '../route'

const originalEntries = new Map(conversationsStore)

function restoreStore() {
  conversationsStore.clear()
  for (const [key, value] of originalEntries) {
    conversationsStore.set(key, value)
  }
}

function makeConversation(id: string, overrides: Partial<AIConversation> = {}): AIConversation {
  const now = Date.now()
  return {
    id,
    title: `标题-${id}`,
    messages: [
      { id: `${id}_m1`, role: 'user', content: '你好', timestamp: now },
      { id: `${id}_m2`, role: 'assistant', content: '在的', timestamp: now + 1 },
    ],
    createdAt: now,
    updatedAt: now,
    status: 'active',
    tags: ['t'],
    ...overrides,
  }
}

function conversationsReq(query = '') {
  return new NextRequest(`http://localhost:3000/api/ai/conversations${query}`)
}

afterEach(() => {
  restoreStore()
})

describe('AI Conversations API - GET /api/ai/conversations', () => {
  // ---------------- 成功路径 ----------------
  it('应返回 200 且 success=true', async () => {
    const response = await GET(conversationsReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应返回 conversations/total/limit/offset 四个字段', async () => {
    const response = await GET(conversationsReq())
    const data = await response.json()

    expect(Array.isArray(data.data.conversations)).toBe(true)
    expect(typeof data.data.total).toBe('number')
    expect(data.data.limit).toBe(20)
    expect(data.data.offset).toBe(0)
  })

  it('摘要应含 id/title/messageCount/createdAt/updatedAt/status/tags', async () => {
    const response = await GET(conversationsReq())
    const data = await response.json()
    const summary = data.data.conversations[0]

    expect(typeof summary.id).toBe('string')
    expect(typeof summary.title).toBe('string')
    expect(typeof summary.messageCount).toBe('number')
    expect(typeof summary.createdAt).toBe('number')
    expect(typeof summary.updatedAt).toBe('number')
    expect(['active', 'archived']).toContain(summary.status)
    expect(Array.isArray(summary.tags)).toBe(true)
  })

  it('摘要不应包含完整消息内容', async () => {
    const response = await GET(conversationsReq())
    const data = await response.json()

    expect(data.data.conversations[0].messages).toBeUndefined()
  })

  it('结果应按 updatedAt 倒序（最新优先）', async () => {
    conversationsStore.set('conv_old', makeConversation('conv_old', { updatedAt: 1000 }))
    conversationsStore.set('conv_new', makeConversation('conv_new', { updatedAt: 999999 }))

    const response = await GET(conversationsReq())
    const data = await response.json()
    const ids = data.data.conversations.map((c: { id: string }) => c.id)

    expect(ids.indexOf('conv_new')).toBeLessThan(ids.indexOf('conv_old'))
  })

  it('status=active 应只返回 active 会话', async () => {
    const response = await GET(conversationsReq('?status=active'))
    const data = await response.json()

    expect(data.data.conversations.length).toBeGreaterThan(0)
    expect(
      data.data.conversations.every((c: { status: string }) => c.status === 'active')
    ).toBe(true)
  })

  it('status=archived 应只返回 archived 会话', async () => {
    const response = await GET(conversationsReq('?status=archived'))
    const data = await response.json()

    expect(data.data.conversations.length).toBeGreaterThan(0)
    expect(
      data.data.conversations.every((c: { status: string }) => c.status === 'archived')
    ).toBe(true)
  })

  it('limit 应限制返回条数但 total 为过滤后总数', async () => {
    const response = await GET(conversationsReq('?limit=1'))
    const data = await response.json()

    expect(data.data.conversations.length).toBe(1)
    expect(data.data.limit).toBe(1)
    expect(data.data.total).toBeGreaterThanOrEqual(1)
  })

  it('offset 应生效', async () => {
    const response = await GET(conversationsReq('?offset=1'))
    const data = await response.json()

    expect(data.data.offset).toBe(1)
    expect(data.data.conversations.length).toBe(data.data.total - 1)
  })

  // ---------------- 参数非法路径 ----------------
  it('非法 status 应回落为不过滤而非 400', async () => {
    const response = await GET(conversationsReq('?status=bogus'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.conversations.length).toBe(data.data.total)
  })

  it('非法 limit 应回落为 20 而非 400', async () => {
    const response = await GET(conversationsReq('?limit=abc'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.limit).toBe(20)
  })

  it('limit 上限应被截断为 100', async () => {
    const response = await GET(conversationsReq('?limit=9999'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.limit).toBe(100)
  })

  // ---------------- 边界值 ----------------
  it('limit=0 应回落为 20', async () => {
    const response = await GET(conversationsReq('?limit=0'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.limit).toBe(20)
  })

  it('负数 offset 应回落为 0', async () => {
    const response = await GET(conversationsReq('?offset=-5'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.offset).toBe(0)
  })

  it('空 store 应返回空数组而非报错', async () => {
    conversationsStore.clear()

    const response = await GET(conversationsReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.conversations).toEqual([])
    expect(data.data.total).toBe(0)
  })

  it('超出总数的 offset 应返回空数组且不 500', async () => {
    const response = await GET(conversationsReq('?offset=99999'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.conversations).toEqual([])
  })

  it('无 messages 的会话 messageCount 应为 0', async () => {
    conversationsStore.set('conv_empty', makeConversation('conv_empty', { messages: [] }))

    const response = await GET(conversationsReq('?limit=100'))
    const data = await response.json()
    const empty = data.data.conversations.find((c: { id: string }) => c.id === 'conv_empty')

    expect(empty).toBeDefined()
    expect(empty.messageCount).toBe(0)
  })
})
