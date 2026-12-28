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
import { conversationsStore } from '@/lib/ai/conversations/store'
import { parseIntParamStrict } from '@/lib/api/pagination'

// ============================================
// GET /api/ai/conversations
// ============================================

export async function GET(request: NextRequest) {
  try {
    const url = new URL(request.url)
    // 状态枚举白名单：合法值取自 store 中 AIConversation.status 定义，非法回落「不筛选」
    const rawStatus = url.searchParams.get('status')
    const status =
      rawStatus === 'active' || rawStatus === 'archived' ? rawStatus : null
    // R347-A：裸 parseInt 收敛到 @/lib/api/pagination。
    // 缺失 -> 默认值；非法 -> NaN -> 下方 isFinite 守卫回落默认值。
    // 语义差异（本次修复目标）："10abc" 这类尾随垃圾串不再被截前缀当成 10，而是 NaN -> 回落默认。
    const rawLimit = parseIntParamStrict(url.searchParams.get('limit'), { defaultValue: 20 })
    const rawOffset = parseIntParamStrict(url.searchParams.get('offset'), { defaultValue: 0 })
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0

    let conversations = Array.from(conversationsStore.values())

    // 过滤状态
    if (status) {
      conversations = conversations.filter(c => c.status === status)
    }

    // 排序（最新优先）
    conversations.sort((a, b) => b.updatedAt - a.updatedAt)

    // 分页
    const total = conversations.length
    const paginatedConversations = conversations.slice(offset, offset + limit)

    // 返回摘要（不含完整消息）
    const summaries = paginatedConversations.map(c => ({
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
