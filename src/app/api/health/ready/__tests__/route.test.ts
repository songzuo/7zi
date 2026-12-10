/**
 * Tests for Readiness Check Endpoint
 */

import { GET } from '../route'

describe('GET /api/health/ready', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should return 200 OK when ready', async () => {
    const response = await GET()

    expect(response.status).toBe(200)
  })

  it('should return JSON content', async () => {
    const response = await GET()

    expect(response.headers.get('Content-Type')).toBe('application/json')
  })

  it('should include ready status', async () => {
    const response = await GET()
    const data = await response.json()

    expect(data).toHaveProperty('ready')
    expect(data.ready).toBe(true)
  })

  it('should not leak detailed diagnostic fields (T636)', async () => {
    const response = await GET()
    const data = await response.json()

    // 免鉴权探针只能出最小就绪信号；环境名/版本/子检查项属于详细诊断，留在 /detailed
    expect(data).not.toHaveProperty('environment')
    expect(data).not.toHaveProperty('version')
    expect(data).not.toHaveProperty('checks')
    expect(data).not.toHaveProperty('uptime')
  })

  it('should include timestamp', async () => {
    const response = await GET()
    const data = await response.json()

    expect(data).toHaveProperty('timestamp')
    expect(new Date(data.timestamp)).toBeInstanceOf(Date)
  })
})
