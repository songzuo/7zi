/**
 * A2A Agent Heartbeat API Route
 * POST /api/a2a/registry/[id]/heartbeat - Update agent heartbeat
 */

import { NextRequest, NextResponse } from 'next/server'
import { withA2AAuth } from '@/lib/agents/a2a/auth'
import { getAgentRegistry } from '@/lib/agents/a2a/agent-registry'
import { readJsonBody } from '@/lib/api/read-json-body'
import type { AgentRegistration } from '@/lib/agents/a2a/types'

/**
 * R329-B: POST /api/a2a/registry/[id]/heartbeat 的 body 形状。
 */
interface HeartbeatPostBody {
  status?: AgentRegistration['status']
  load?: number
}

interface RouteContext {
  // Next.js 15+ / 16：动态路由段的 params 是 Promise，必须 await。
  // 旧同步语义会让 id 恒为 undefined → updateHeartbeat(undefined) 必然 404。
  params: Promise<{
    id: string
  }>
}

export async function POST(request: NextRequest, context: RouteContext) {
  return withA2AAuth(request, (req) => POSTHandler(req, context))
}

/**
 * POST /api/a2a/registry/[id]/heartbeat
 * Update agent heartbeat and status
 */
async function POSTHandler(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params
    const parsed = await readJsonBody<HeartbeatPostBody>(request)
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

    const registry = getAgentRegistry()

    // Update heartbeat
    const updated = registry.updateHeartbeat(id)

    if (!updated) {
      return NextResponse.json(
        {
          error: 'Agent not found',
          message: `No agent found with ID: ${id}`,
        },
        { status: 404 }
      )
    }

    // Optionally update status if provided
    if (body.status) {
      registry.updateStatus(id, body.status)
    }

    // Optionally update load if provided (in-place; unregister/register would
    // reset the heartbeat and leave a disappearance window)
    if (body.load !== undefined) {
      registry.updateLoad(id, body.load)
    }

    return NextResponse.json({
      message: 'Heartbeat updated successfully',
      agent: registry.get(id),
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Agent Heartbeat POST error:', error)
    return NextResponse.json(
      {
        error: 'Failed to update heartbeat',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    )
  }
}
