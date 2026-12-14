/**
 * Tests for src/lib/agents/a2a/auth.ts
 *
 * Covers the A2A request authentication layer:
 *   - Bearer JWT (via @/lib/auth/service authenticateToken)
 *   - X-API-Key (via A2A_API_KEY / A2A_API_KEYS env vars)
 *   - withA2AAuth wrapper (401 shape + pass-through)
 *   - canAccessAgent authorization rule
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import {
  authenticateA2ARequest,
  withA2AAuth,
  canAccessAgent,
  type A2AAuthContext,
} from '../auth'

const mockAuthenticateToken = vi.fn()

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: (...args: unknown[]) => mockAuthenticateToken(...args),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock('@/lib/agents/a2a/agent-registry', () => ({
  getAgentRegistry: vi.fn(() => ({
    list: vi.fn(() => []),
    get: vi.fn(() => undefined),
  })),
}))

function makeRequest(headers: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost/api/a2a/registry', {
    method: 'GET',
    headers,
  })
}

describe('authenticateA2ARequest', () => {
  const savedEnv = { ...process.env }

  beforeEach(() => {
    mockAuthenticateToken.mockReset()
    delete process.env.A2A_API_KEY
    delete process.env.A2A_API_KEYS
    delete process.env.A2A_AGENT_ID
  })

  afterEach(() => {
    process.env = { ...savedEnv }
  })

  describe('Bearer JWT', () => {
    it('should accept a valid Bearer token and return the jwt method', async () => {
      mockAuthenticateToken.mockResolvedValue({ user: { id: 'user-1' } })

      const auth = await authenticateA2ARequest(
        makeRequest({ authorization: 'Bearer valid-token-value' })
      )

      expect(auth).toEqual({ method: 'jwt', userId: 'user-1' })
      expect(mockAuthenticateToken).toHaveBeenCalledWith('valid-token-value')
    })

    it('should reject a Bearer token that authenticateToken rejects', async () => {
      mockAuthenticateToken.mockResolvedValue(null)

      const auth = await authenticateA2ARequest(
        makeRequest({ authorization: 'Bearer invalid-token-value' })
      )

      expect(auth).toBeNull()
    })

    it('should reject a too-short Bearer token without calling authenticateToken', async () => {
      const auth = await authenticateA2ARequest(
        makeRequest({ authorization: 'Bearer short' })
      )

      expect(auth).toBeNull()
      expect(mockAuthenticateToken).not.toHaveBeenCalled()
    })

    it('should reject an empty Bearer token', async () => {
      const auth = await authenticateA2ARequest(
        makeRequest({ authorization: 'Bearer ' })
      )

      expect(auth).toBeNull()
      expect(mockAuthenticateToken).not.toHaveBeenCalled()
    })

    it('should ignore a non-Bearer authorization header and fall through to no-credentials', async () => {
      const auth = await authenticateA2ARequest(
        makeRequest({ authorization: 'Basic dXNlcjpwYXNz' })
      )

      expect(auth).toBeNull()
      expect(mockAuthenticateToken).not.toHaveBeenCalled()
    })
  })

  describe('X-API-Key', () => {
    it('should accept the single A2A_API_KEY and expose A2A_AGENT_ID', async () => {
      process.env.A2A_API_KEY = 'single-key'
      process.env.A2A_AGENT_ID = 'agent-42'

      const auth = await authenticateA2ARequest(makeRequest({ 'x-api-key': 'single-key' }))

      expect(auth).toEqual({ method: 'apiKey', agentId: 'agent-42' })
    })

    it('should accept a key listed in A2A_API_KEYS with a key:agentId mapping', async () => {
      process.env.A2A_API_KEYS = 'key-a:agent-a,key-b:agent-b'

      const auth = await authenticateA2ARequest(makeRequest({ 'x-api-key': 'key-b' }))

      expect(auth).toEqual({ method: 'apiKey', agentId: 'agent-b' })
    })

    it('should accept a bare key in A2A_API_KEYS without an agent mapping', async () => {
      process.env.A2A_API_KEYS = 'bare-key'
      process.env.A2A_AGENT_ID = 'fallback-agent'

      const auth = await authenticateA2ARequest(makeRequest({ 'x-api-key': 'bare-key' }))

      expect(auth).toEqual({ method: 'apiKey', agentId: 'fallback-agent' })
    })

    it('should ignore empty entries in A2A_API_KEYS', async () => {
      process.env.A2A_API_KEYS = ' , ,key-c:agent-c'

      const auth = await authenticateA2ARequest(makeRequest({ 'x-api-key': 'key-c' }))

      expect(auth).toEqual({ method: 'apiKey', agentId: 'agent-c' })
    })

    it('should reject an API key that is not configured', async () => {
      process.env.A2A_API_KEY = 'the-only-key'

      const auth = await authenticateA2ARequest(makeRequest({ 'x-api-key': 'wrong-key' }))

      expect(auth).toBeNull()
    })

    it('should reject any API key when no keys are configured at all', async () => {
      const auth = await authenticateA2ARequest(makeRequest({ 'x-api-key': 'anything' }))

      expect(auth).toBeNull()
    })
  })

  it('should return null when no credentials are provided', async () => {
    const auth = await authenticateA2ARequest(makeRequest({}))

    expect(auth).toBeNull()
  })
})

describe('withA2AAuth', () => {
  beforeEach(() => {
    mockAuthenticateToken.mockReset()
  })

  it('should call the handler and pass the auth context through', async () => {
    mockAuthenticateToken.mockResolvedValue({ user: { id: 'user-9' } })

    const handler = vi.fn(async (_req: unknown, _auth: unknown) => new Response('ok'))
    const response = await withA2AAuth(
      makeRequest({ authorization: 'Bearer good-token-value' }),
      handler
    )

    expect(response.status).toBe(200)
    await expect(response.text()).resolves.toBe('ok')
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0][1]).toEqual({ method: 'jwt', userId: 'user-9' })
  })

  it('should return a 401 with the unified error shape when credentials are missing', async () => {
    const handler = vi.fn(async () => new Response('ok'))
    const response = await withA2AAuth(makeRequest({}), handler)

    expect(response.status).toBe(401)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(handler).not.toHaveBeenCalled()

    const body = JSON.parse(await response.text())
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('UNAUTHORIZED')
    expect(typeof body.error.message).toBe('string')
    expect(typeof body.error.timestamp).toBe('string')
  })
})

describe('canAccessAgent', () => {
  it('should allow a jwt caller to access any agent', () => {
    const auth: A2AAuthContext = { method: 'jwt', userId: 'user-1' }

    expect(canAccessAgent(auth, 'agent-1')).toBe(true)
    expect(canAccessAgent(auth, 'agent-2')).toBe(true)
  })

  it('should allow an apiKey caller bound to the same agent', () => {
    const auth: A2AAuthContext = { method: 'apiKey', agentId: 'agent-1' }

    expect(canAccessAgent(auth, 'agent-1')).toBe(true)
  })

  it('should deny an apiKey caller bound to a different agent', () => {
    const auth: A2AAuthContext = { method: 'apiKey', agentId: 'agent-1' }

    expect(canAccessAgent(auth, 'agent-2')).toBe(false)
  })

  it('should allow an apiKey caller without a bound agent id', () => {
    const auth: A2AAuthContext = { method: 'apiKey' }

    expect(canAccessAgent(auth, 'agent-any')).toBe(true)
  })
})
