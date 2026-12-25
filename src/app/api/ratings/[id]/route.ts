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
import { readJsonBody } from '@/lib/api/read-json-body'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // R324-A：统一走公共 helper 读取请求体（非法 JSON / 非对象 body → 400）
  const parsedResult = await readJsonBody(request)
  if (!parsedResult.ok) {
    return createValidationError(
      parsedResult.reason === 'invalid-json'
        ? 'Request body must be valid JSON'
        : 'Request body must be a JSON object'
    )
  }
  const parsed = parsedResult.data as unknown
  // Extract and merge id into the request body for the parent handler
  const body = parsed as Record<string, unknown>
  const updatedRequest = new NextRequest(request.url, {
    method: 'POST',
    body: JSON.stringify({ ...body, id }),
    headers: request.headers,
  })
  return POST(updatedRequest)
}
