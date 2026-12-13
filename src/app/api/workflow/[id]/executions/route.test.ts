import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))
import { GET } from './route'
import { NextRequest } from 'next/server'

// Mock workflow monitoring (路由实际依赖 workflowMonitoring.getExecutions)
const mockGetExecutions = vi.fn()

vi.mock('@/lib/workflow/monitoring', () => ({
  workflowMonitoring: {
    getExecutions: (...args: unknown[]) => mockGetExecutions(...args),
  },
}))

describe('GET /api/workflow/[id]/executions', () => {
  beforeEach(() => {
    mockGetExecutions.mockReset()
    mockGetExecutions.mockReturnValue({
      executions: [
        { id: 'exec-1', workflowId: '123', status: 'completed', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'exec-2', workflowId: '123', status: 'failed', createdAt: '2026-01-02T00:00:00.000Z' },
      ],
      total: 2,
    })
  })

  it('T1005：非法 status/triggerType/orderBy/order → 忽略过滤并回落默认排序', async () => {
    const response = await GET(new NextRequest('http://localhost:3000/api/workflow/123/executions?status=bogus&triggerType=banana&orderBy=evil&order=sideways'), { params: Promise.resolve({ id: '123' }) })
    expect(response.status).toBe(200)
    const arg = mockGetExecutions.mock.calls.at(-1)![0] as Record<string, unknown>
    // 路由以 `status: status || undefined` 透传；断言「属性值为 undefined」而非不存在
    expect(arg.status).toBeUndefined()
    expect(arg.triggerType).toBeUndefined()
    expect(arg.orderBy).toBeUndefined()
    expect(arg.order).toBeUndefined()
  })

  it('should return list of executions', async () => {
    const response = await GET(new NextRequest('http://localhost:3000/api/workflow/123/executions'), { params: Promise.resolve({ id: '123' }) })
    expect(response.status).toBe(200)
    const data = await response.json()
    // 统一信封：{ success, data, timestamp }
    expect(data.success).toBe(true)
    expect(Array.isArray(data.data.executions)).toBe(true)
    expect(data.data.executions).toHaveLength(2)
    expect(data.data.executions[0].id).toBe('exec-1')
    expect(data.data.total).toBe(2)
  })
})

// POST handler not implemented in route.ts - test removed
