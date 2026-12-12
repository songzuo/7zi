/**
 * AI Conversations API Route
 * GET /api/ai/conversations - 获取对话列表
 * GET /api/ai/conversations/[id] - 获取单个对话
 * DELETE /api/ai/conversations/[id] - 删除对话
 * PATCH /api/ai/conversations/[id] - 更新对话
 * POST /api/ai/conversations/[id]/archive - 归档对话
 *
 * v1.12.x
 */

import { NextRequest } from 'next/server'
import { createSuccessResponse, createErrorResponse } from '@/lib/api/error-handler'
import { conversationsStore, type AIConversation } from '@/lib/ai/conversations/store'

// ============================================
// GET /api/ai/conversations
// ============================================

export async function GET(request: NextRequest) {
  try {
    const url = new URL(request.url)
    const status = url.searchParams.get('status') as 'active' | 'archived' | null
    const limit = parseInt(url.searchParams.get('limit') || '20', 10)
    const offset = parseInt(url.searchParams.get('offset') || '0', 10)

    let conversations = Array.from(conversationsStore.values())

    // 过滤状态
    if (status) {
      conversations = conversations.filter((c) => c.status === status)
    }

    // 排序（最新优先）
    conversations.sort((a, b) => b.updatedAt - a.updatedAt)

    // 分页
    const total = conversations.length
    const paginatedConversations = conversations.slice(offset, offset + limit)

    // 返回摘要（不含完整消息）
    const summaries = paginatedConversations.map((c) => ({
      id: c.id,
      title: c.title,
      messageCount: c.messages.length,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      status: c.status,
      tags: c.tags,
    }))

    return createSuccessResponse({
      conversations: summaries,
      total,
      limit,
      offset,
    })
  } catch (error) {
    console.error('[AI Conversations] GET Error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const dynamic = 'force-dynamic'
