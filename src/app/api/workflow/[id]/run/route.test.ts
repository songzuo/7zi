import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))
import { POST } from './route'
import { NextRequest } from 'next/server'

// Mock workflow executor
vi.mock('@/lib/workflow/executor', () => ({
  WorkflowExecutor: {
    create: vi.fn().mockImplementation(() => ({
      execute: vi.fn().mockResolvedValue({ 
        success: true, 
        executionId: 'exec-123',
        result: { output: 'test-output' }
      })
    }))
  }
}))

describe('POST /api/workflow/[id]/run', () => {
  let mockRequest: NextRequest

  beforeEach(() => {
    mockRequest = new NextRequest('http://localhost:3000/api/workflow/123/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: { test: 'data' } })
    })
  })

  it('should execute workflow and return execution id', async () => {
    const response = await POST(mockRequest, { params: Promise.resolve({ id: '123' }) })
    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.success).toBe(true)
    expect(data.data.instanceId).toBeDefined()
    expect(typeof data.data.instanceId).toBe('string')
  })

  it('should validate required workflow id', async () => {
    const response = await POST(mockRequest, { params: Promise.resolve({ id: '' }) })
    expect(response.status).toBe(400)
  })
})
