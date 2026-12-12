/**
 * AI Conversation Archive API Route
 * POST /api/ai/conversations/:id/archive - 归档对话
 *
 * R184-B F3：前端 `aiClient.archiveConversation` 此前 404。
 * 归档为幂等操作：已是 archived 状态时同样返回成功。
 */

import { NextRequest } from 'next/server'
import {
  createSuccessResponse,
  createErrorResponse,
  createNotFoundError,
} from '@/lib/api/error-handler'
import { conversationsStore } from '@/lib/ai/conversations/store'

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const conversation = conversationsStore.get(id)
    if (!conversation) {
      return createNotFoundError(`对话不存在: ${id}`)
    }
    conversation.status = 'archived'
    conversation.updatedAt = Date.now()
    return createSuccessResponse(conversation)
  } catch (error) {
    console.error('[AI Conversation] ARCHIVE Error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const dynamic = 'force-dynamic'
