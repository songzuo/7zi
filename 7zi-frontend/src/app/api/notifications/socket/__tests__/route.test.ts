/**
 * Notification Socket API Tests — GET /api/notifications/socket + POST /api/notifications/socket
 *
 * 契约摘要（读 src/app/api/notifications/socket/route.ts 得到）：
 * - 鉴权：authenticateJWT(request)
 *   - 未认证 → GET: 401 UNAUTHORIZED；POST: 401 { success:false, error:'Unauthorized', message }
 * - 角色：仅 admin 可用；非 admin → 403 FORBIDDEN
 *   - GET: 'Admin role required to view socket status'
 *   - POST: 'Admin role required to initialize socket server'
 * - GET 成功 → 200 { success:true, data:{ initialized:boolean, message:string }, timestamp }
 *   - initialized 取决于 notificationService.getIO() 是否返回实例
 * - POST 成功 → 200 { success:true, data:{ message:'Socket.IO server initialized', port }, timestamp }
 *   - 已初始化 → 200 { success:true, data:{ message:'Socket.IO server already initialized', port } }
 *   - port 恒为 number：来自 process.env.NOTIFICATION_SOCKET_PORT（缺省 3001），
 *     环境变量非法/越界时回落 3001（修复前会在 string / number / undefined 之间漂移）
 * - initialize() 抛错 → 500 INTERNAL_ERROR（修复前未 await，误报 200）
 *
 * Mock 策略：mock '@/lib/auth/api-auth' 与 '@/lib/services/notification'。
 * 本文件不真实监听端口（mock 掉 http.createServer 与 notificationService.initialize）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth/api-auth', () => ({
  authenticateJWT: vi.fn(async (request: NextRequest) => {
    const userId = request.headers.get('x-mock-user-id')
    if (!userId) {
      return { authenticated: false, error: 'No JWT token provided' }
    }
    const role = request.headers.get('x-mock-role') ?? 'user'
    return { authenticated: true, userId, role, authMethod: 'jwt' }
  }),
}))

const getIO = vi.fn()
const initialize = vi.fn()
const cleanupExpired = vi.fn()

vi.mock('@/lib/services/notification', () => ({
  notificationService: {
    getIO: (...args: unknown[]) => getIO(...args),
    initialize: (...args: unknown[]) => initialize(...args),
    cleanupExpired: (...args: unknown[]) => cleanupExpired(...args),
  },
}))

const listen = vi.fn()

// Node 的 'http' 在 ESM interop 下同时提供具名导出与 default 导出。
// 这里若只给具名导出，传递依赖（socket.io 内部 `import http from 'http'`）
// 在 vitest 4 上会抛 `No "default" export is defined on the "http" mock`，
// 导致整个测试文件加载失败（vitest 5 宽容、vitest 4 严格 → 跨大版本结果不一致）。
// 补齐 default 导出（与真实模块形状一致）后，两个 vitest 大版本行为统一，
// 用例逻辑与断言均未改动。
vi.mock('http', () => {
  const createServer = vi.fn(() => ({
    listen: (...args: unknown[]) => listen(...args),
  }))
  return {
    createServer,
    default: { createServer },
  }
})

import { GET, POST } from '../route'

function req(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/notifications/socket', { headers })
}

function adminReq() {
  return req({ 'x-mock-user-id': 'admin-1', 'x-mock-role': 'admin' })
}

beforeEach(() => {
  vi.clearAllMocks()
  getIO.mockReturnValue(null)
  initialize.mockResolvedValue(undefined)
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Notification Socket API - GET /api/notifications/socket', () => {
  // ---------------- 成功路径 ----------------
  it('管理员访问应返回 200 且 success=true', async () => {
    const response = await GET(adminReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('未初始化时应返回 initialized=false 与提示文案', async () => {
    getIO.mockReturnValue(null)

    const response = await GET(adminReq())
    const data = await response.json()

    expect(data.data.initialized).toBe(false)
    expect(data.data.message).toBe('Socket.IO server not initialized yet')
  })

  it('已初始化时应返回 initialized=true 与运行中文案', async () => {
    getIO.mockReturnValue({ on: vi.fn(), emit: vi.fn() })

    const response = await GET(adminReq())
    const data = await response.json()

    expect(data.data.initialized).toBe(true)
    expect(data.data.message).toBe('Socket.IO server is running')
  })

  // ---------------- 鉴权 / 角色路径 ----------------
  it('未认证应返回 401 UNAUTHORIZED', async () => {
    const response = await GET(req())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('UNAUTHORIZED')
  })

  it('非 admin 角色应返回 403 FORBIDDEN', async () => {
    const response = await GET(req({ 'x-mock-user-id': 'user-1', 'x-mock-role': 'user' }))
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.type).toBe('FORBIDDEN')
    expect(data.error.message).toBe('Admin role required to view socket status')
  })

  it('未认证时不应访问 notificationService', async () => {
    await GET(req())

    expect(getIO).not.toHaveBeenCalled()
  })

  it('非 admin 时不应访问 notificationService', async () => {
    await GET(req({ 'x-mock-user-id': 'user-1', 'x-mock-role': 'user' }))

    expect(getIO).not.toHaveBeenCalled()
  })
})

describe('Notification Socket API - POST /api/notifications/socket', () => {
  // ---------------- 成功路径 ----------------
  it('管理员初始化应返回 200 且 success=true', async () => {
    const response = await POST(adminReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('首次初始化应返回 message 与 port（缺省 3001）', async () => {
    const response = await POST(adminReq())
    const data = await response.json()

    expect(data.data.message).toBe('Socket.IO server initialized')
    expect(data.data.port).toBe(3001)
  })

  it('【修复后】port 字段应恒为 number 类型', async () => {
    const response = await POST(adminReq())
    const data = await response.json()

    expect(typeof data.data.port).toBe('number')
  })

  it('已初始化时应返回 already initialized 且不重复初始化', async () => {
    getIO.mockReturnValue({ on: vi.fn(), emit: vi.fn() })

    const response = await POST(adminReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.message).toBe('Socket.IO server already initialized')
    expect(initialize).not.toHaveBeenCalled()
  })

  it('【修复后】已初始化分支也应返回 number 类型的 port', async () => {
    getIO.mockReturnValue({ on: vi.fn(), emit: vi.fn() })

    const response = await POST(adminReq())
    const data = await response.json()

    expect(typeof data.data.port).toBe('number')
  })

  it('初始化时应调用 notificationService.initialize 一次', async () => {
    await POST(adminReq())

    expect(initialize).toHaveBeenCalledTimes(1)
  })

  it('【修复后】应在 initialize 完成后才返回响应（await 语义）', async () => {
    let resolveInit: (() => void) | undefined
    initialize.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveInit = resolve
        })
    )

    let settled = false
    const pending = POST(adminReq()).then((response) => {
      settled = true
      return response
    })

    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(false)

    resolveInit?.()
    const response = await pending

    expect(settled).toBe(true)
    expect(response.status).toBe(200)
  })

  it('初始化时应注册周期清理定时器', async () => {
    await POST(adminReq())

    expect(vi.getTimerCount()).toBeGreaterThan(0)
  })

  it('【修复后】NOTIFICATION_SOCKET_PORT 环境变量应被采用并转成 number', async () => {
    const original = process.env.NOTIFICATION_SOCKET_PORT
    process.env.NOTIFICATION_SOCKET_PORT = '4321'
    try {
      const response = await POST(adminReq())
      const data = await response.json()

      expect(data.data.port).toBe(4321)
      expect(typeof data.data.port).toBe('number')
    } finally {
      if (original === undefined) delete process.env.NOTIFICATION_SOCKET_PORT
      else process.env.NOTIFICATION_SOCKET_PORT = original
    }
  })

  it('【修复后】非法 NOTIFICATION_SOCKET_PORT 应回落默认端口 3001', async () => {
    const original = process.env.NOTIFICATION_SOCKET_PORT
    process.env.NOTIFICATION_SOCKET_PORT = 'not-a-port'
    try {
      const response = await POST(adminReq())
      const data = await response.json()

      expect(data.data.port).toBe(3001)
      expect(typeof data.data.port).toBe('number')
    } finally {
      if (original === undefined) delete process.env.NOTIFICATION_SOCKET_PORT
      else process.env.NOTIFICATION_SOCKET_PORT = original
    }
  })

  // ---------------- 鉴权 / 角色路径 ----------------
  it('未认证应返回 401 且 error 为 Unauthorized', async () => {
    const response = await POST(req())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Unauthorized')
  })

  it('未认证时应带 message 字段', async () => {
    const response = await POST(req())
    const data = await response.json()

    expect(typeof data.message).toBe('string')
  })

  it('非 admin 角色应返回 403 FORBIDDEN', async () => {
    const response = await POST(req({ 'x-mock-user-id': 'user-1', 'x-mock-role': 'user' }))
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.type).toBe('FORBIDDEN')
    expect(data.error.message).toBe('Admin role required to initialize socket server')
  })

  it('非 admin 时不应调用 initialize', async () => {
    await POST(req({ 'x-mock-user-id': 'user-1', 'x-mock-role': 'user' }))

    expect(initialize).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('【修复后】initialize 抛错时应返回 500 而非误报 200', async () => {
    initialize.mockRejectedValue(new Error('socket init failed'))

    const response = await POST(adminReq())
    const data = await response.json()

    // 【修复后】实现已 await notificationService.initialize()，
    // 初始化失败会落入 catch → createErrorResponse → 500 INTERNAL_ERROR。
    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('getIO 抛错时应被兜住为 500 而非未捕获异常', async () => {
    getIO.mockImplementation(() => {
      throw new Error('getIO exploded')
    })

    const response = await POST(adminReq())

    expect(response.status).toBe(500)
  })
})
