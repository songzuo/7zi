import type { IncomingMessage, ServerResponse } from 'node:http'
import { NextRequest } from 'next/server'

import {
  GET as registryGET,
  POST as registryPOST,
} from '@/app/api/a2a/registry/route'
import { GET as roomsGET, POST as roomsPOST } from '@/app/api/rooms/route'

/**
 * R270-C test-app adapter.
 *
 * Reverse-derived signature: the routes under test are Next.js App Router
 * handlers with the shape `(request: NextRequest) => Promise<Response>`
 * (see src/app/api/a2a/registry/route.ts and src/app/api/rooms/route.ts).
 * Supertest accepts a Node request handler, so createTestApp adapts a real
 * IncomingMessage to NextRequest and writes the returned Web Response back
 * to ServerResponse. It does not add an Express layer or replace handlers.
 *
 * Historical test paths are mapped to the current route implementations:
 * - /api/agents  -> /api/a2a/registry (agent list/create)
 * - /api/collab  -> /api/rooms (collaboration-room list/create)
 *
 * POST requests automatically receive the production CSRF double-submit
 * stub understood by src/lib/middleware/csrf.ts (same-origin Origin, a
 * csrf_token cookie and matching X-CSRF-Token header). Authentication is
 * not bypassed here; agents.test.ts mocks authenticateJWT at module level.
 */
export type TestApp = (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<void>

type RouteHandler = (request: NextRequest) => Promise<Response>

const routes: Record<string, Partial<Record<string, RouteHandler>>> = {
  '/api/agents': {
    GET: registryGET as unknown as RouteHandler,
    POST: registryPOST as unknown as RouteHandler,
  },
  '/api/collab': {
    GET: roomsGET as unknown as RouteHandler,
    POST: roomsPOST as unknown as RouteHandler,
  },
}

function csrfHeaders(): Record<string, string> {
  const signedToken = Buffer.from(
    `r270c-test-token:${Math.floor(Date.now() / 1000)}`,
  ).toString('base64')

  return {
    Origin: 'http://localhost',
    Cookie: `csrf_token=${signedToken}`,
    'X-CSRF-Token': signedToken,
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function toNextRequest(req: IncomingMessage, body: Buffer): NextRequest {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      value.forEach(v => headers.append(name, v))
    } else {
      headers.set(name, value)
    }
  }

  if (!headers.has('x-csrf-token')) {
    for (const [name, value] of Object.entries(csrfHeaders())) {
      headers.set(name, value)
    }
  }

  const method = (req.method || 'GET').toUpperCase()
  return new NextRequest(`http://localhost${req.url || '/'}`, {
    method,
    headers,
    ...(method !== 'GET' && method !== 'HEAD' && body.length > 0
      ? { body }
      : {}),
  })
}

async function writeResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status
  response.headers.forEach((value, name) => {
    res.setHeader(name, value)
  })
  res.end(await response.text())
}

export function createTestApp(): TestApp {
  return async (req, res) => {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname
      const handler = routes[pathname]?.[(req.method || 'GET').toUpperCase()]

      if (!handler) {
        res.statusCode = 404
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify({
            success: false,
            error: { type: 'NOT_FOUND', message: 'Not found' },
          }),
        )
        return
      }

      const body = await readBody(req)
      const response = await handler(toNextRequest(req, body))
      await writeResponse(res, response)
    } catch (error) {
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          success: false,
          error: {
            type: 'INTERNAL_ERROR',
            message: error instanceof Error ? error.message : 'Internal error',
          },
        }),
      )
    }
  }
}
