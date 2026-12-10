/**
 * T636 安全加固测试：metrics 端点鉴权
 *
 * metrics/prometheus 与 metrics/performance 暴露内部路由清单、速率限制
 * 统计、系统内存/版本等运维侦察面信息，此前完全无鉴权公开可读。
 * 现在与仓内已有范式（7zi-frontend/src/app/api/metrics/route.ts）一致：
 * 共享密钥 METRICS_TOKEN（Authorization: Bearer）。
 * - 配置了 METRICS_TOKEN：必须携带正确 Bearer，否则 401
 * - 未配置：非生产放行（本地开发），生产 fail-closed 返回 401
 */

import { NextRequest } from 'next/server'
import { GET as prometheusGET } from '@/app/api/metrics/prometheus/route'
import { GET as performanceGET } from '@/app/api/metrics/performance/route'

const ORIGINAL_ENV = { ...process.env }

function prometheusRequest(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/metrics/prometheus', { headers })
}

function performanceRequest(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/metrics/performance', { headers })
}

function setNodeEnv(value: string) {
  Object.defineProperty(process.env, 'NODE_ENV', {
    value,
    writable: true,
    configurable: true,
    enumerable: true,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.METRICS_TOKEN
  setNodeEnv('test')
})

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('GET /api/metrics/prometheus — 鉴权 (T636)', () => {
  it('未配置 METRICS_TOKEN 且非生产环境时放行（本地开发）', async () => {
    const response = await prometheusGET(prometheusRequest())

    expect(response.status).toBe(200)
  })

  it('METRICS_TOKEN 已配置但未携带 Bearer 时返回 401', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'

    const response = await prometheusGET(prometheusRequest())

    expect(response.status).toBe(401)
  })

  it('METRICS_TOKEN 错误时返回 401', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'

    const response = await prometheusGET(
      prometheusRequest({ authorization: 'Bearer wrong-token' })
    )

    expect(response.status).toBe(401)
  })

  it('携带正确 Bearer 时放行', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'

    const response = await prometheusGET(
      prometheusRequest({ authorization: 'Bearer secret-token-123' })
    )

    expect(response.status).toBe(200)
  })

  it('生产环境未配置 METRICS_TOKEN 时 fail-closed 返回 401', async () => {
    setNodeEnv('production')

    const response = await prometheusGET(prometheusRequest())

    expect(response.status).toBe(401)
  })
})

describe('GET /api/metrics/performance — 鉴权 (T636)', () => {
  it('未配置 METRICS_TOKEN 且非生产环境时放行（本地开发）', async () => {
    const response = await performanceGET(performanceRequest())

    expect(response.status).toBe(200)
  })

  it('METRICS_TOKEN 已配置但未携带 Bearer 时返回 401', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'

    const response = await performanceGET(performanceRequest())

    expect(response.status).toBe(401)
  })

  it('METRICS_TOKEN 错误时返回 401', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'

    const response = await performanceGET(
      performanceRequest({ authorization: 'Bearer wrong-token' })
    )

    expect(response.status).toBe(401)
  })

  it('携带正确 Bearer 时放行', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'

    const response = await performanceGET(
      performanceRequest({ authorization: 'Bearer secret-token-123' })
    )

    expect(response.status).toBe(200)
  })

  it('生产环境未配置 METRICS_TOKEN 时 fail-closed 返回 401', async () => {
    setNodeEnv('production')

    const response = await performanceGET(performanceRequest())

    expect(response.status).toBe(401)
  })

  it('category 非法值回退为 all 而非报错', async () => {
    const request = new NextRequest(
      'http://localhost/api/metrics/performance?category=__bogus__'
    )
    const response = await performanceGET(request)

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.data.apiPerformance).toBeDefined()
    expect(data.data.system).toBeDefined()
  })
})
