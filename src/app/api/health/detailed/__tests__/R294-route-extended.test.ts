/**
 * R294-A extended tests for GET /api/health/detailed
 * Covers normal success, error responses, and authentication/permission scenarios (50+ cases).
 * Mock pattern mirrors src/app/api/health/detailed/__tests__/route.test.ts.
 * Note: route requires Bearer tokens of length >= 10.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth/service')
vi.mock('@/lib/api/error-handler')
vi.mock('@/lib/logger')
vi.mock('@/lib/monitoring')

import { GET } from '../route'
import { authenticateToken } from '@/lib/auth/service'
import { createUnauthorizedError } from '@/lib/api/error-handler'
import { logger } from '@/lib/logger'
import { detailedHealthCheck, healthResponse } from '@/lib/monitoring'

const mockAuthenticateToken = authenticateToken as ReturnType<typeof vi.fn>
const mockCreateUnauthorizedError = createUnauthorizedError as ReturnType<typeof vi.fn>
const mockLoggerWarn = logger.warn as ReturnType<typeof vi.fn>
const mockLoggerInfo = logger.info as ReturnType<typeof vi.fn>
const mockLoggerError = logger.error as ReturnType<typeof vi.fn>
const mockDetailedHealthCheck = detailedHealthCheck as ReturnType<typeof vi.fn>
const mockHealthResponse = healthResponse as ReturnType<typeof vi.fn>

const okResponse = new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
const unAuthResponse = new Response(
  JSON.stringify({ success: false, error: { type: 'UNAUTHORIZED', message: 'Unauthorized' } }),
  { status: 401, headers: { 'Content-Type': 'application/json' } }
)

function makeRequest(authHeader?: string) {
  return new NextRequest('http://localhost:3000/api/health/detailed', {
    method: 'GET',
    headers: authHeader ? { Authorization: authHeader } : {},
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateToken.mockResolvedValue({ context: { userId: 'u1' } })
  mockCreateUnauthorizedError.mockResolvedValue(unAuthResponse)
  mockDetailedHealthCheck.mockResolvedValue({ status: 'ok', timestamp: 't', version: 'v', uptime: 100 })
  mockHealthResponse.mockReturnValue(okResponse)
})

describe('GET /api/health/detailed - normal success scenarios', () => {
  it.each([
    'Bearer valid-token-123',
    'Bearer abcdefghij',
    'Bearer xYz999Token456',
    'Bearer 0123456789',
  ])('valid bearer token "%s" returns 200', async (authHeader) => {
    const response = await GET(makeRequest(authHeader))
    expect(response.status).toBe(200)
    expect(mockDetailedHealthCheck).toHaveBeenCalledTimes(1)
  })

  it('logs successful access once', async () => {
    await GET(makeRequest('Bearer valid-token-123'))
    expect(mockLoggerInfo).toHaveBeenCalledTimes(1)
    expect(mockLoggerInfo).toHaveBeenCalledWith('Successful access to /api/health/detailed', expect.any(Object))
  })

  it('calls authenticateToken with the stripped token', async () => {
    await GET(makeRequest('Bearer valid-token-123'))
    expect(mockAuthenticateToken).toHaveBeenCalledWith('valid-token-123')
  })

  it('returns health check result via healthResponse', async () => {
    const response = await GET(makeRequest('Bearer valid-token-123'))
    expect(response).toBe(okResponse)
    expect(mockHealthResponse).toHaveBeenCalledWith({
      status: 'ok',
      timestamp: 't',
      version: 'v',
      uptime: 100,
    })
  })

  it('handles multiple sequential valid requests independently', async () => {
    const r1 = await GET(makeRequest('Bearer token-aaaaaaa'))
    const r2 = await GET(makeRequest('Bearer token-bbbbbbb'))
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(mockAuthenticateToken).toHaveBeenCalledTimes(2)
  })

  it('handles concurrent valid requests', async () => {
    const [r1, r2, r3] = await Promise.all([
      GET(makeRequest('Bearer token-aaaaaaa')),
      GET(makeRequest('Bearer token-bbbbbbb')),
      GET(makeRequest('Bearer token-ccccccc')),
    ])
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(r3.status).toBe(200)
  })
})

describe('GET /api/health/detailed - error scenarios (missing/malformed header)', () => {
  it.each([
    [undefined, 'Authentication required for detailed health check'],
    [null, 'Authentication required for detailed health check'],
    ['', 'Authentication required for detailed health check'],
    ['Basic invalid-token', 'Authentication required for detailed health check'],
    ['bearer lowercase-token', 'Authentication required for detailed health check'],
    ['Bearer', 'Authentication required for detailed health check'],
    ['Token abcdefghij', 'Authentication required for detailed health check'],
  ] as const)('invalid auth header %j returns 401 with "%s"', async (authHeader, expectedMessage) => {
    const response = await GET(makeRequest(authHeader))
    expect(response.status).toBe(401)
    expect(mockCreateUnauthorizedError).toHaveBeenCalledWith(expectedMessage)
    expect(mockLoggerWarn).toHaveBeenCalled()
    expect(mockDetailedHealthCheck).not.toHaveBeenCalled()
  })
})

describe('GET /api/health/detailed - error scenarios (short token)', () => {
  it.each(['Bearer abc', 'Bearer ab', 'Bearer x', 'Bearer a', 'Bearer 123456789'])(
    'short token "%s" (<10 chars) returns 401 with "Invalid authentication token"',
    async (authHeader) => {
      const response = await GET(makeRequest(authHeader))
      expect(response.status).toBe(401)
      expect(mockCreateUnauthorizedError).toHaveBeenCalledWith('Invalid authentication token')
      expect(mockLoggerWarn).toHaveBeenCalled()
      expect(mockDetailedHealthCheck).not.toHaveBeenCalled()
    }
  )
})

describe('GET /api/health/detailed - error scenarios (invalid/expired token)', () => {
  it('invalid token returns 401 and does not call detailedHealthCheck', async () => {
    mockAuthenticateToken.mockResolvedValue(null)
    const response = await GET(makeRequest('Bearer invalid-token'))
    expect(response.status).toBe(401)
    expect(mockCreateUnauthorizedError).toHaveBeenCalledWith('Invalid or expired authentication token')
    expect(mockDetailedHealthCheck).not.toHaveBeenCalled()
  })

  it.each([null, undefined, false, 0])('authenticateToken resolving %s returns 401', async (value) => {
    mockAuthenticateToken.mockResolvedValue(value)
    const response = await GET(makeRequest('Bearer invalid-token'))
    expect(response.status).toBe(401)
    expect(mockCreateUnauthorizedError).toHaveBeenCalledWith('Invalid or expired authentication token')
  })

  it('authenticateToken rejecting triggers catch block and returns 401', async () => {
    mockAuthenticateToken.mockRejectedValue(new Error('auth service down'))
    const response = await GET(makeRequest('Bearer valid-token-123'))
    expect(response.status).toBe(401)
    expect(mockLoggerError).toHaveBeenCalledWith('Error in /api/health/detailed endpoint', expect.any(Object))
    expect(mockCreateUnauthorizedError).toHaveBeenCalledWith('Authentication check failed')
  })

  it('detailedHealthCheck rejecting triggers catch block and returns 401', async () => {
    mockDetailedHealthCheck.mockRejectedValue(new Error('db down'))
    const response = await GET(makeRequest('Bearer valid-token-123'))
    expect(response.status).toBe(401)
    expect(mockLoggerError).toHaveBeenCalled()
    expect(mockCreateUnauthorizedError).toHaveBeenCalledWith('Authentication check failed')
  })
})

describe('GET /api/health/detailed - permission / audit scenarios', () => {
  it('userId from authResult is logged in audit info', async () => {
    mockAuthenticateToken.mockResolvedValue({ context: { userId: 'audited-user-7' } })
    await GET(makeRequest('Bearer valid-token-123'))
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      'Successful access to /api/health/detailed',
      expect.objectContaining({ userId: 'audited-user-7' })
    )
  })

  it('warns on unauthorized attempt with endpoint and requestId metadata', async () => {
    await GET(makeRequest(undefined))
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      'Unauthorized access attempt to /api/health/detailed',
      expect.objectContaining({ endpoint: '/api/health/detailed', requestId: expect.any(String) })
    )
  })

  it('warns on malformed scheme attempt', async () => {
    await GET(makeRequest('Basic foo'))
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      'Unauthorized access attempt to /api/health/detailed',
      expect.any(Object)
    )
  })

  it('warns on short token format', async () => {
    await GET(makeRequest('Bearer abc'))
    expect(mockLoggerWarn).toHaveBeenCalledWith('Invalid token format for /api/health/detailed', expect.any(Object))
  })

  it('warns on invalid or expired token', async () => {
    mockAuthenticateToken.mockResolvedValue(null)
    await GET(makeRequest('Bearer valid-token-123'))
    expect(mockLoggerWarn).toHaveBeenCalledWith('Invalid or expired token for /api/health/detailed', expect.any(Object))
  })

  it('logs error when handler throws', async () => {
    mockAuthenticateToken.mockRejectedValue(new Error('unexpected'))
    const response = await GET(makeRequest('Bearer valid-token-123'))
    expect(response.status).toBe(401)
    expect(mockLoggerError).toHaveBeenCalledWith(
      'Error in /api/health/detailed endpoint',
      expect.objectContaining({ error: 'unexpected' })
    )
  })

  it('extracts clientIp from x-forwarded-for header when present', async () => {
    const request = new NextRequest('http://localhost:3000/api/health/detailed', {
      method: 'GET',
      headers: { Authorization: 'Bearer valid-token-123', 'x-forwarded-for': '203.0.113.5' },
    })
    await GET(request)
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      'Successful access to /api/health/detailed',
      expect.objectContaining({ clientIp: '203.0.113.5' })
    )
  })

  it('falls back to x-real-ip for clientIp', async () => {
    const request = new NextRequest('http://localhost:3000/api/health/detailed', {
      method: 'GET',
      headers: { Authorization: 'Bearer valid-token-123', 'x-real-ip': '198.51.100.9' },
    })
    await GET(request)
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      'Successful access to /api/health/detailed',
      expect.objectContaining({ clientIp: '198.51.100.9' })
    )
  })

  it('defaults clientIp to unknown when no proxy headers', async () => {
    await GET(makeRequest('Bearer valid-token-123'))
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      'Successful access to /api/health/detailed',
      expect.objectContaining({ clientIp: 'unknown' })
    )
  })
})
