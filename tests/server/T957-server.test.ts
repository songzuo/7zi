/**
 * T957 — server/lib/server.js
 *
 * 覆盖：/health 与 /stats 路由响应、默认响应、Socket.IO CORS 选项、
 *      鉴权中间件注册、connection 事件、心跳超时断连、优雅关闭清理。
 *
 * 只 mock 外部世界：socket.io（Server 类）与 http server 的监听端口行为。
 * 本文件**不真正 listen()**，只直接调用 httpServer 的 request 监听器，
 * 因此不产生任何真实网络请求 / 真实端口。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  setCjsMock,
  clearCjsMock,
  createSilentLogger,
  FakeResponse,
  fakeRequest,
  FakeSocketIOServer,
} from './T957-helpers'

interface FakeIoCtor {
  new (httpServer: unknown, options: Record<string, unknown>): FakeSocketIOServer
  instances: FakeSocketIOServer[]
}

function createFakeIoCtor(): FakeIoCtor {
  const instances: FakeSocketIOServer[] = []
  const ctor = function (this: unknown, httpServer: unknown, options: Record<string, unknown>) {
    const inst = new FakeSocketIOServer(httpServer, options)
    instances.push(inst)
    return inst
  } as unknown as FakeIoCtor
  ctor.instances = instances
  return ctor
}

const ioCtor = createFakeIoCtor()

async function loadServerModule() {
  vi.resetModules()
  setCjsMock('socket.io', { Server: ioCtor })
  const mod = await import('../../server/lib/server.js')
  return mod.default
}

type ServerModule = typeof import('../../server/lib/server.js')['default']

function createRoomManagerStub() {
  const rooms = new Map<string, { id: string; name: string; type: string; userCount: number }>()
  return {
    rooms,
    getAllRooms: vi.fn(() => Array.from(rooms.values())),
  }
}

/** 从 httpServer 上取回 request 监听器并直接调用，不 listen、不发网络请求。 */
function invokeRequest(
  httpServer: { listeners: (event: string) => Array<(req: unknown, res: unknown) => void> },
  url: string
): FakeResponse {
  const handler = httpServer.listeners('request')[0]
  if (!handler) throw new Error('no request listener registered')
  const res = new FakeResponse()
  handler(fakeRequest(url), res)
  return res
}

describe('T957 server.createServer — 基本装配', () => {
  let serverMod: ServerModule
  let logger: ReturnType<typeof createSilentLogger>

  beforeEach(async () => {
    ioCtor.instances.length = 0
    serverMod = await loadServerModule()
    logger = createSilentLogger()
  })

  afterEach(() => {
    clearCjsMock('socket.io')
    vi.resetModules()
  })

  it('返回 httpServer 与 io 两个对象', async () => {
    const { httpServer, io } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    expect(httpServer).toBeDefined()
    expect(io).toBeDefined()
    expect(ioCtor.instances).toHaveLength(1)
  })

  it('httpServer.io 指向创建的 io 实例', async () => {
    const { httpServer, io } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    expect((httpServer as unknown as { io: unknown }).io).toBe(io)
  })

  it('socket.io 收到的 CORS 配置来自 config.ALLOWED_ORIGIN', async () => {
    serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
      config: { ALLOWED_ORIGIN: 'https://cors.example' },
    })
    const options = ioCtor.instances[0].options as {
      cors: { origin: string; methods: string[]; credentials: boolean }
      transports: string[]
      pingTimeout: number
      pingInterval: number
      maxHttpBufferSize: number
    }
    expect(options.cors.origin).toBe('https://cors.example')
    expect(options.cors.methods).toEqual(['GET', 'POST'])
    expect(options.cors.credentials).toBe(true)
    expect(options.transports).toEqual(['websocket', 'polling'])
    expect(options.pingTimeout).toBe(120000)
    expect(options.pingInterval).toBe(25000)
    expect(options.maxHttpBufferSize).toBe(1e8)
  })

  it('config 缺省时 origin 回退到 http://localhost:3000', async () => {
    serverMod.createServer({ roomManager: createRoomManagerStub(), logger })
    const options = ioCtor.instances[0].options as { cors: { origin: string } }
    expect(options.cors.origin).toBe('http://localhost:3000')
  })

  it('提供 authenticateSocket 时注册为 io 中间件', async () => {
    const authenticateSocket = vi.fn()
    const { io } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
      authenticateSocket,
    })
    expect(io.middlewares).toHaveLength(1)
    expect(io.middlewares[0]).toBe(authenticateSocket)
  })

  it('不提供 authenticateSocket 时不注册中间件', async () => {
    const { io } = serverMod.createServer({ roomManager: createRoomManagerStub(), logger })
    expect(io.middlewares).toHaveLength(0)
  })

  it('提供 setupSocketHandlers 时 connection 事件会调用它', async () => {
    const setupSocketHandlers = vi.fn()
    const { io } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
      setupSocketHandlers,
    })
    const socket = { id: 's1' }
    io.connectionHandlers[0](socket)
    expect(setupSocketHandlers).toHaveBeenCalledWith(socket)
  })

  it('不提供 setupSocketHandlers 时 connection 事件不报错', async () => {
    const { io } = serverMod.createServer({ roomManager: createRoomManagerStub(), logger })
    expect(() => io.connectionHandlers[0]({ id: 's1' })).not.toThrow()
  })
})

describe('T957 server — /health 路由', () => {
  let serverMod: ServerModule
  let logger: ReturnType<typeof createSilentLogger>
  let roomManager: ReturnType<typeof createRoomManagerStub>
  let httpServer: { listeners: (event: string) => Array<(req: unknown, res: unknown) => void> }
  let io: FakeSocketIOServer

  beforeEach(async () => {
    ioCtor.instances.length = 0
    serverMod = await loadServerModule()
    logger = createSilentLogger()
    roomManager = createRoomManagerStub()
    const created = serverMod.createServer({ roomManager, logger })
    httpServer = created.httpServer
    io = created.io as unknown as FakeSocketIOServer
  })

  afterEach(() => {
    clearCjsMock('socket.io')
    vi.resetModules()
  })

  it('/health 返回 200 与 JSON', () => {
    const res = invokeRequest(httpServer, '/health')
    expect(res.statusCode).toBe(200)
    expect(res.headers['Content-Type']).toBe('application/json')
    expect(() => res.json()).not.toThrow()
  })

  it('/health 返回 status=ok 与 ISO 时间戳', () => {
    const payload = invokeRequest(httpServer, '/health').json() as {
      status: string
      timestamp: string
    }
    expect(payload.status).toBe('ok')
    expect(new Date(payload.timestamp).toString()).not.toBe('Invalid Date')
  })

  it('/health 同时给出 roomCount 与向后兼容别名 rooms（均为数字）', () => {
    roomManager.rooms.set('r1', { id: 'r1', name: 'R', type: 'document', userCount: 0 })
    const payload = invokeRequest(httpServer, '/health').json() as {
      roomCount: number
      rooms: number
      connections: number
    }
    expect(payload.roomCount).toBe(1)
    expect(payload.rooms).toBe(1)
    expect(typeof payload.rooms).toBe('number')
    expect(payload.connections).toBe(0)
  })

  it('/health 的 connections 统计已连接的 socket 数', () => {
    io.sockets.sockets.set('s1', { id: 's1', data: {}, disconnect: vi.fn() })
    const res = invokeRequest(httpServer, '/health')
    const payload = res.json() as { connections: number }
    expect(payload.connections).toBe(1)
  })

  it('/health 不含 query string 时仍命中（req.url 精确匹配 /health）', () => {
    const res = invokeRequest(httpServer, '/health?x=1')
    expect(res.statusCode).toBe(200)
    expect(res.headers['Content-Type']).toBe('text/plain')
  })
})

describe('T957 server — /stats 路由', () => {
  let serverMod: ServerModule
  let logger: ReturnType<typeof createSilentLogger>
  let roomManager: ReturnType<typeof createRoomManagerStub>
  let httpServer: { listeners: (event: string) => Array<(req: unknown, res: unknown) => void> }
  let io: FakeSocketIOServer

  beforeEach(async () => {
    ioCtor.instances.length = 0
    serverMod = await loadServerModule()
    logger = createSilentLogger()
    roomManager = createRoomManagerStub()
    const created = serverMod.createServer({ roomManager, logger })
    httpServer = created.httpServer
    io = created.io as unknown as FakeSocketIOServer
  })

  afterEach(() => {
    clearCjsMock('socket.io')
    vi.resetModules()
  })

  it('/stats 返回 200 与 JSON', () => {
    const res = invokeRequest(httpServer, '/stats')
    expect(res.statusCode).toBe(200)
    expect(res.headers['Content-Type']).toBe('application/json')
    expect(() => res.json()).not.toThrow()
  })

  it('/stats 的 roomCount 是房间数量，rooms 是房间数组（两者不再互相覆盖）', () => {
    roomManager.rooms.set('r1', { id: 'r1', name: 'R1', type: 'document', userCount: 2 })
    roomManager.rooms.set('r2', { id: 'r2', name: 'R2', type: 'project', userCount: 3 })
    const payload = invokeRequest(httpServer, '/stats').json() as {
      roomCount: number
      rooms: Array<{ id: string }>
      totalUsers: number
      connections: number
    }
    expect(payload.roomCount).toBe(2)
    expect(Array.isArray(payload.rooms)).toBe(true)
    expect(payload.rooms).toHaveLength(2)
    expect(payload.totalUsers).toBe(5)
  })

  it('/stats 无房间时 roomCount=0 totalUsers=0 rooms=[]', () => {
    const payload = invokeRequest(httpServer, '/stats').json() as {
      roomCount: number
      totalUsers: number
      rooms: unknown[]
    }
    expect(payload.roomCount).toBe(0)
    expect(payload.totalUsers).toBe(0)
    expect(payload.rooms).toEqual([])
  })

  it('/stats 的 connections 统计已连接的 socket 数', () => {
    io.sockets.sockets.set('a', { id: 'a', data: {}, disconnect: vi.fn() })
    io.sockets.sockets.set('b', { id: 'b', data: {}, disconnect: vi.fn() })
    const payload = invokeRequest(httpServer, '/stats').json() as { connections: number }
    expect(payload.connections).toBe(2)
  })
})

describe('T957 server — 默认路由与关闭行为', () => {
  let serverMod: ServerModule
  let logger: ReturnType<typeof createSilentLogger>

  beforeEach(async () => {
    ioCtor.instances.length = 0
    serverMod = await loadServerModule()
    logger = createSilentLogger()
  })

  afterEach(() => {
    clearCjsMock('socket.io')
    vi.resetModules()
  })

  it('未知路径返回 200 text/plain 与运行提示', () => {
    const { httpServer } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    const res = invokeRequest(httpServer, '/whatever')
    expect(res.statusCode).toBe(200)
    expect(res.headers['Content-Type']).toBe('text/plain')
    expect(res.body).toContain('WebSocket server is running')
  })

  it('根路径 / 也走默认响应', () => {
    const { httpServer } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    const res = invokeRequest(httpServer, '/')
    expect(res.body).toContain('WebSocket server is running')
  })

  it('httpServer close 事件会清理心跳与清理间隔（不抛错）', () => {
    const { httpServer } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    expect(() =>
      (httpServer as unknown as { emit: (e: string) => void }).emit('close')
    ).not.toThrow()
  })
})

describe('T957 server — 心跳超时监控（fake timers）', () => {
  let serverMod: ServerModule
  let logger: ReturnType<typeof createSilentLogger>

  beforeEach(async () => {
    ioCtor.instances.length = 0
    serverMod = await loadServerModule()
    logger = createSilentLogger()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    clearCjsMock('socket.io')
    vi.resetModules()
  })

  it('超过 60 秒无心跳的客户端被断开', () => {
    const { io } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    const disconnect = vi.fn()
    io.sockets.sockets.set('stale', {
      id: 'stale',
      data: { lastHeartbeat: 0, user: { id: 'u1' } },
      disconnect,
    })
    vi.advanceTimersByTime(60000)
    expect(disconnect).toHaveBeenCalledWith(true)
  })

  it('心跳新鲜的客户端不被断开', () => {
    const { io } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    const disconnect = vi.fn()
    io.sockets.sockets.set('fresh', {
      id: 'fresh',
      data: { lastHeartbeat: Date.now() },
      disconnect,
    })
    vi.advanceTimersByTime(60000)
    expect(disconnect).not.toHaveBeenCalled()
  })

  it('心跳超时会产生 logger.warn 记录', () => {
    const { io } = serverMod.createServer({
      roomManager: createRoomManagerStub(),
      logger,
    })
    io.sockets.sockets.set('stale', {
      id: 'stale',
      data: { lastHeartbeat: 0 },
      disconnect: vi.fn(),
    })
    vi.advanceTimersByTime(60000)
    expect(logger.warn).toHaveBeenCalled()
    expect(logger.warn.mock.calls[0][0]).toContain('heartbeat timeout')
  })

  it('房间清理间隔会周期性调用 logger.debug', () => {
    serverMod.createServer({ roomManager: createRoomManagerStub(), logger })
    vi.advanceTimersByTime(60000)
    expect(logger.debug).toHaveBeenCalled()
    expect(logger.debug.mock.calls[0][0]).toBe('Room cleanup check')
  })
})

describe('T957 server — 常量导出', () => {
  it('HEARTBEAT_TIMEOUT_MS / INTERVAL / CLEANUP_INTERVAL 常量正确', async () => {
    const mod = await loadServerModule()
    expect(mod.HEARTBEAT_TIMEOUT_MS).toBe(60000)
    expect(mod.HEARTBEAT_INTERVAL_MS).toBe(10000)
    expect(mod.ROOM_CLEANUP_INTERVAL_MS).toBe(60000)
    clearCjsMock('socket.io')
    vi.resetModules()
  })
})
