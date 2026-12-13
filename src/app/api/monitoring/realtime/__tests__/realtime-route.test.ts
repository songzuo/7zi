/**
 * T1012 — GET /api/monitoring/realtime 路由测试
 *
 * 契约来源：src/app/api/monitoring/realtime/route.ts
 * - GET 返回说明性 JSON（Next.js App Router 不直接支持 WS 升级）
 * - getSocketIOServer(server) 懒创建 Socket.IO 实例并初始化三个监控服务
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const boundary = vi.hoisted(() => ({
  socketCtor: vi.fn(),
  dashboardInit: vi.fn(),
  metricsInit: vi.fn(),
  alertInit: vi.fn(),
}))

vi.mock('socket.io', () => ({
  Server: class {
    constructor(server: unknown, opts: unknown) {
      boundary.socketCtor(server, opts)
    }
  },
}))

vi.mock('@/lib/monitoring/realtime-dashboard', () => ({
  realTimeDashboard: { initialize: boundary.dashboardInit },
}))

vi.mock('@/lib/monitoring/enhanced-metrics-collector', () => ({
  enhancedMetricsCollector: { initialize: boundary.metricsInit },
}))

vi.mock('@/lib/monitoring/alert-manager-enhanced', () => ({
  alertManager: { initialize: boundary.alertInit },
}))

import { GET } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  vi.resetModules()
})

describe('GET /api/monitoring/realtime', () => {
  it('返回 200 与说明性 JSON（WS 端点在 /api/monitoring/ws）', async () => {
    const res = await GET(new NextRequest('http://localhost/api/monitoring/realtime'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    const body = (await res.json()) as { message: string; status: string }
    expect(body.status).toBe('ok')
    expect(body.message).toContain('/api/monitoring/ws')
  })

  it('GET 不触发 Socket.IO 初始化', async () => {
    await GET(new NextRequest('http://localhost/api/monitoring/realtime'))
    expect(boundary.socketCtor).not.toHaveBeenCalled()
    expect(boundary.dashboardInit).not.toHaveBeenCalled()
  })

  it('GET 响应体不是标准信封（裸 JSON，无 success/data 字段）', async () => {
    const res = await GET(new NextRequest('http://localhost/api/monitoring/realtime'))
    const body = (await res.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('success')
    expect(body).not.toHaveProperty('data')
    expect(Object.keys(body).sort()).toEqual(['message', 'status'])
  })
})

describe('getSocketIOServer', () => {
  it('首次调用创建 Socket.IO 实例（path=/api/monitoring/ws）并初始化三个服务', async () => {
    vi.resetModules()
    const mod = await import('../route')
    const fakeServer = { fake: 'http-server' }
    const io = mod.getSocketIOServer(fakeServer as never)
    expect(io).toBeTruthy()
    expect(boundary.socketCtor).toHaveBeenCalledTimes(1)
    const [, opts] = boundary.socketCtor.mock.calls[0] as [unknown, { path: string; transports: string[] }]
    expect(opts.path).toBe('/api/monitoring/ws')
    expect(opts.transports).toEqual(['websocket', 'polling'])
    expect(boundary.dashboardInit).toHaveBeenCalledTimes(1)
    expect(boundary.metricsInit).toHaveBeenCalledTimes(1)
    expect(boundary.alertInit).toHaveBeenCalledTimes(1)
  })

  it('重复调用复用同一实例（单例），不重复初始化', async () => {
    vi.resetModules()
    const mod = await import('../route')
    const fakeServer = { fake: 'http-server' }
    const first = mod.getSocketIOServer(fakeServer as never)
    const second = mod.getSocketIOServer(fakeServer as never)
    expect(second).toBe(first)
    expect(boundary.socketCtor).toHaveBeenCalledTimes(1)
    expect(boundary.dashboardInit).toHaveBeenCalledTimes(1)
  })

  it('CORS origin 取自 NEXT_PUBLIC_APP_URL，未设置时回退为 *', async () => {
    vi.resetModules()
    const mod = await import('../route')
    mod.getSocketIOServer({} as never)
    const [, opts] = boundary.socketCtor.mock.calls[0] as [unknown, { cors: { origin: string } }]
    expect(opts.cors.origin).toBe('*')
  })
})
