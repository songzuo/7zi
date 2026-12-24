/**
 * GET /api/ratings/[id]
 * Get single rating by ID
 */

import { NextRequest } from 'next/server'
import { createValidationError } from '@/lib/api/error-handler'
import { GET_RATING } from '../route'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return GET_RATING(request, { params })
}

/**
 * DELETE /api/ratings/[id]
 * Delete rating
 */

import { DELETE_RATING } from '../route'

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return DELETE_RATING(request, { params })
}

/**
 * PATCH /api/ratings/[id]
 * Update rating - delegating to POST /api/ratings with id in body
 */
import { POST } from '../route'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // R323-B：非法 JSON 属于客户端输入错误 → 400（不再冒泡成 500）
  let parsed: unknown
  try {
    parsed = await request.json()
  } catch {
    return createValidationError('Request body must be valid JSON')
  }
  // null / 数组 / 标量 body → 400，避免展开合并抛 TypeError
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return createValidationError('Request body must be a JSON object')
  }
  // Extract and merge id into the request body for the parent handler
  const body = parsed as Record<string, unknown>
  const updatedRequest = new NextRequest(request.url, {
    method: 'POST',
    body: JSON.stringify({ ...body, id }),
    headers: request.headers,
  })
  return POST(updatedRequest)
}
