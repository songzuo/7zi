/**
 * A2A Message Queue API Route
 * GET    /api/a2a/queue - Get queue status and statistics
 * POST   /api/a2a/queue - Enqueue a new message
 * DELETE /api/a2a/queue - Clear the queue
 */

import { NextRequest, NextResponse } from 'next/server'
import { getMessageQueue } from '@/lib/agents/a2a/message-queue'
import { QueueMessage } from '@/lib/agents/a2a/types'
import type { TaskPriority } from '@/lib/agents/a2a/types'
import { logger } from '@/lib/logger'
import { withA2AAuth } from '@/lib/agents/a2a/auth'
import { readJsonBody } from '@/lib/api/read-json-body'
import { v4 as uuidv4 } from 'uuid'

/**
 * R329-B: POST /api/a2a/queue 的 body 形状。
 */
interface QueuePostBody {
  id?: string
  taskId?: string
  agentId?: string
  priority?: TaskPriority
  payload?: Record<string, unknown>
  createdAt?: string
  attempts?: number
  maxAttempts?: number
  nextRetryAt?: string
}

/**
 * GET /api/a2a/queue
 * Get queue status and statistics
 */
export async function GET(request: NextRequest) {
  // A2A 路由必须自己守门：仓库没有根 middleware.ts，没有全局鉴权层。
  // 队列里是待执行的任务消息，属于管理面数据。
  return withA2AAuth(request, GETHandler)
}

/**
 * GET /api/a2a/queue
 * Get queue status and statistics
 */
async function GETHandler() {
  try {
    const queue = getMessageQueue()
    const stats = queue.getStats()

    // Peek at next message
    const nextMessage = queue.peek()

    return NextResponse.json({
      status: 'ok',
      stats: {
        total: stats.total,
        byPriority: stats.byPriority,
        byAgent: stats.byAgent,
      },
      nextMessage,
      config: queue.getConfig(),
    })
  } catch (error) {
    console.error('Queue GET error:', error)
    return NextResponse.json(
      {
        error: 'Failed to get queue status',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    )
  }
}

/**
 * POST /api/a2a/queue
 * Enqueue a new message
 */
export async function POST(request: NextRequest) {
  return withA2AAuth(request, POSTHandler)
}

/**
 * POST /api/a2a/queue
 * Enqueue a new message
 */
async function POSTHandler(request: NextRequest) {
  try {
    const parsed = await readJsonBody<QueuePostBody>(request)
    if (!parsed.ok) {
      return NextResponse.json(
        {
          error: 'Invalid request body',
          message:
            parsed.reason === 'invalid-json'
              ? 'Request body is not valid JSON'
              : 'Request body must be a JSON object',
        },
        { status: 400 }
      )
    }
    const body = parsed.data

    // Basic validation
    if (!body.taskId || !body.agentId) {
      return NextResponse.json(
        {
          error: 'Validation error',
          message: 'Missing required fields: taskId, agentId',
        },
        { status: 400 }
      )
    }

    const message: QueueMessage = {
      // QueueMessage.id 是必填 string；调用方未给 id 时服务端生成 uuid
      // （与 message-queue 内部的兜底逻辑一致，保证响应里 id 非 undefined）。
      id: body.id || uuidv4(),
      taskId: body.taskId,
      agentId: body.agentId,
      priority: body.priority || 'normal',
      payload: body.payload || {},
      createdAt: body.createdAt || new Date().toISOString(),
      attempts: body.attempts || 0,
      maxAttempts: body.maxAttempts || 3,
      nextRetryAt: body.nextRetryAt,
    }

    const queue = getMessageQueue()
    queue.enqueue(message)

    return NextResponse.json(
      {
        message: 'Message enqueued successfully',
        queueSize: queue.size(),
        queuedMessage: message,
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('Queue POST error:', error)
    return NextResponse.json(
      {
        error: 'Failed to enqueue message',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/a2a/queue
 * Clear all messages from the queue
 */
export async function DELETE(request: NextRequest) {
  return withA2AAuth(request, DELETEHandler)
}

/**
 * DELETE /api/a2a/queue
 * Clear all messages from the queue
 */
async function DELETEHandler(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const agentId = searchParams.get('agentId')
    const priority = searchParams.get('priority')

    const queue = getMessageQueue()

    if (agentId) {
      // Remove all messages for a specific agent
      const messages = queue.getMessagesByAgent(agentId)
      let removed = 0
      for (const message of messages) {
        if (queue.remove(message.id)) {
          removed++
        }
      }
      return NextResponse.json({
        message: `Removed ${removed} messages for agent ${agentId}`,
        removed,
        queueSize: queue.size(),
      })
    } else if (priority) {
      // T1003：路由层校验 priority（复用 lib 既有 isValidPriority），非法直接 400；
      // 不再以 200「Removed 0」掩盖无效删除，也不再回显未校验原值。
      const VALID_PRIORITIES: TaskPriority[] = ['low', 'normal', 'high', 'critical']
      if (!VALID_PRIORITIES.includes(priority as TaskPriority)) {
        return NextResponse.json(
          { error: 'Invalid priority', message: `Priority must be one of: ${VALID_PRIORITIES.join(', ')}` },
          { status: 400 }
        )
      }
      // Remove all messages with a specific priority
      const messages = queue.getMessagesByPriority(priority as TaskPriority)
      let removed = 0
      for (const message of messages) {
        if (queue.remove(message.id)) {
          removed++
        }
      }
      return NextResponse.json({
        message: `Removed ${removed} messages with priority ${priority}`,
        removed,
        queueSize: queue.size(),
      })
    } else {
      // Clear the entire queue
      queue.clear()
      return NextResponse.json({
        message: 'Queue cleared successfully',
        queueSize: queue.size(),
      })
    }
  } catch (error) {
    logger.error('Queue DELETE error', error)
    return NextResponse.json(
      {
        error: 'Failed to clear queue',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    )
  }
}
