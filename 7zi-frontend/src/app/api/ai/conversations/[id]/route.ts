/**
 * AI Conversation API Route（按 id）
 * GET    /api/ai/conversations/:id - 获取单个对话（含完整消息）
 * PATCH  /api/ai/conversations/:id - 更新对话标题
 * DELETE /api/ai/conversations/:id - 删除对话
 *
 * R184-B F3：前端 `components/ui/ai-chat/client.ts` 的 getConversation /
 * updateConversationTitle / deleteConversation 此前 404（后端只有列表路由）。
 * 与列表路由共享 `lib/ai/conversations/store` 的会话数据。
 */

import { NextRequest } from 'next/server'
import {
  createSuccessResponse,
  createErrorResponse,
  createNotFoundError,
  createValidationError,
} from '@/lib/api/error-handler'
import { conversationsStore } from '@/lib/ai/conversations/store'
import { readJsonBody } from '@/app/api/_lib/read-json-body'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const conversation = conversationsStore.get(id)
    if (!conversation) {
      return createNotFoundError(`对话不存在: ${id}`)
    }
    return createSuccessResponse(conversation)
  } catch (error) {
    console.error('[AI Conversation] GET Error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const conversation = conversationsStore.get(id)
    if (!conversation) {
      return createNotFoundError(`对话不存在: ${id}`)
    }

    // R323-C：非法 JSON / null / 数组 / 标量 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<{ title?: unknown }>(request)
    if (!parsed.ok) {
      return createValidationError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    if (typeof body.title === 'string') {
      const title = body.title.trim()
      if (!title) return createValidationError('title 不能为空')
      if (title.length > 200) return createValidationError('title 长度不能超过 200')
      conversation.title = title
      conversation.updatedAt = Date.now()
    }

    return createSuccessResponse(conversation)
  } catch (error) {
    console.error('[AI Conversation] PATCH Error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const existed = conversationsStore.delete(id)
    if (!existed) {
      return createNotFoundError(`对话不存在: ${id}`)
    }
    return createSuccessResponse({ id, deleted: true })
  } catch (error) {
    console.error('[AI Conversation] DELETE Error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const dynamic = 'force-dynamic'
