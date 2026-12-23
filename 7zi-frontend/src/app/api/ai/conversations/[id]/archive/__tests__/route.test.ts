/**
 * AI Conversation Archive API Tests — POST /api/ai/conversations/[id]/archive
 *
 * 契约摘要（读 src/app/api/ai/conversations/[id]/archive/route.ts + src/lib/ai/conversations/store.ts 得到）：
 * - 无鉴权（无 JWT / 无 CSRF 校验）。
 * - 对话不存在 → 404 { success:false, error:{ type:'NOT_FOUND', message:'对话不存在: <id>' } }
 * - 归档成功 → 200 { success:true, data:<conversation>, timestamp }
 *   - conversation.status 被置为 'archived'，updatedAt 被刷新
 * - 归档为幂等操作：已是 archived 状态时同样返回 200
 *
 * Mock 策略：使用真实 conversationsStore（内存 Map），测试自行写入并在 afterEach 恢复，
 * 避免污染其它路由测试。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

import { conversationsStore, type AIConversation } from '@/lib/ai/conversations/store'
import { POST } from '../route'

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

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

function archiveReq(id: string) {
  return new NextRequest(`http://localhost:3000/api/ai/conversations/${id}/archive`, {
    method: 'POST',
  })
}

afterEach(() => {
  restoreStore()
})

describe('AI Conversation Archive API - POST /api/ai/conversations/[id]/archive', () => {
  // ---------------- 成功路径 ----------------
  it('已存在对话归档应返回 200 且 success=true', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a'))

    const response = await POST(archiveReq('conv_a'), params('conv_a'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeDefined()
  })

  it('归档后 status 应变为 archived', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a'))

    await POST(archiveReq('conv_a'), params('conv_a'))

    expect(conversationsStore.get('conv_a')!.status).toBe('archived')
  })

  it('成功响应中的 status 也应为 archived', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a'))

    const response = await POST(archiveReq('conv_a'), params('conv_a'))
    const data = await response.json()

    expect(data.data.status).toBe('archived')
    expect(data.data.id).toBe('conv_a')
  })

  it('归档应刷新 updatedAt', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a', { updatedAt: 1000 }))

    const response = await POST(archiveReq('conv_a'), params('conv_a'))
    const data = await response.json()

    expect(data.data.updatedAt).toBeGreaterThan(1000)
  })

  it('归档不应删除原有 messages', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a'))

    const response = await POST(archiveReq('conv_a'), params('conv_a'))
    const data = await response.json()

    expect(data.data.messages).toHaveLength(2)
    expect(conversationsStore.get('conv_a')!.messages).toHaveLength(2)
  })

  it('成功响应应带 timestamp', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a'))

    const response = await POST(archiveReq('conv_a'), params('conv_a'))
    const data = await response.json()

    expect(typeof data.timestamp).toBe('string')
  })

  it('归档为幂等：已是 archived 时再次归档仍返回 200', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a', { status: 'archived' }))

    const response = await POST(archiveReq('conv_a'), params('conv_a'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.status).toBe('archived')
  })

  // ---------------- 参数非法 / 鉴权路径 ----------------
  it('对话不存在应返回 404 NOT_FOUND 而非 500', async () => {
    const response = await POST(archiveReq('missing'), params('missing'))
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('NOT_FOUND')
    expect(data.error.message).toBe('对话不存在: missing')
  })

  it('空 id 应返回 404 而非 500', async () => {
    const response = await POST(archiveReq(''), params(''))
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.type).toBe('NOT_FOUND')
  })

  it('未认证请求同样可归档（本路由无鉴权）', async () => {
    conversationsStore.set('conv_a', makeConversation('conv_a'))

    const response = await POST(archiveReq('conv_a'), params('conv_a'))

    expect(response.status).toBe(200)
  })

  // ---------------- 边界值 ----------------
  it('空 store 下归档应返回 404 而非 500', async () => {
    conversationsStore.clear()

    const response = await POST(archiveReq('conv_a'), params('conv_a'))

    expect(response.status).toBe(404)
  })

  it('超长 id 应返回 404 而非 500', async () => {
    const longId = 'x'.repeat(5000)

    const response = await POST(archiveReq(longId), params(longId))

    expect(response.status).toBe(404)
  })

  it('无 messages 的对话归档应成功且 messages 仍为空数组', async () => {
    conversationsStore.set('conv_empty', makeConversation('conv_empty', { messages: [] }))

    const response = await POST(archiveReq('conv_empty'), params('conv_empty'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.messages).toEqual([])
  })
})
