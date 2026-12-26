/**
 * Task Status Update Demo API
 *
 * Simulates task status updates and broadcasts them via WebSocket.
 * This endpoint demonstrates the broadcastTaskStatusUpdate function.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { broadcastTaskStatusUpdate, broadcastTaskStatusToUser } from '@/lib/websocket/server'
import { readJsonBody } from '@/lib/api/read-json-body'
import type { TaskStatusUpdate } from '@/lib/websocket/task-status'

/**
 * R329-B: POST /api/demo/task-status 的 body 形状。
 */
interface TaskStatusPostBody {
  taskId?: string
  status?: string
  state?: TaskStatusUpdate['state']
  userId?: string
  projectId?: string
  metadata?: Record<string, unknown>
}

export async function POST(req: NextRequest) {
  const auth = await requireBearerAuth(req)
  if (!auth.ok) return auth.response
  try {
    const parsed = await readJsonBody<TaskStatusPostBody>(req)
    if (!parsed.ok) {
      return NextResponse.json(
        {
          error:
            parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body',
        },
        { status: 400 }
      )
    }
    const body = parsed.data
    const { taskId, status, state, userId, projectId, metadata } = body

    // Validate required fields
    if (!taskId || !status || !state) {
      return NextResponse.json({ error: 'taskId, status, and state are required' }, { status: 400 })
    }

    // Validate state
    const validStates = ['submitted', 'running', 'completed', 'failed', 'cancelled']
    if (!validStates.includes(state)) {
      return NextResponse.json(
        { error: `Invalid state. Must be one of: ${validStates.join(', ')}` },
        { status: 400 }
      )
    }

    const update = {
      taskId,
      status,
      state,
      timestamp: new Date().toISOString(),
      userId,
      projectId,
      metadata,
    }

    // Broadcast to all clients
    await broadcastTaskStatusUpdate(update)

    // If userId provided, also send to specific user
    if (userId) {
      await broadcastTaskStatusToUser(userId, update)
    }

    return NextResponse.json({
      success: true,
      message: 'Task status update broadcasted',
      update,
    })
  } catch (error) {
    console.error('Error broadcasting task status update:', error)
    return NextResponse.json({ error: 'Failed to broadcast task status update' }, { status: 500 })
  }
}

// GET endpoint for testing
export async function GET(req: NextRequest) {
  const auth = await requireBearerAuth(req)
  if (!auth.ok) return auth.response
  return NextResponse.json({
    endpoint: 'Task Status Update Demo API',
    usage: {
      method: 'POST',
      body: {
        taskId: 'string (required)',
        status: 'string (required)',
        state: 'string (required) - submitted|running|completed|failed|cancelled',
        userId: 'string (optional)',
        projectId: 'string (optional)',
        metadata: 'object (optional)',
      },
    },
  })
}
