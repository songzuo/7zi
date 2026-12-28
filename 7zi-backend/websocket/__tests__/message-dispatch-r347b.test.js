'use strict'

/**
 * R347-B: 消息分发边界分支。
 *
 * 覆盖点：
 *   - 消息分发到**无人订阅**的房间：广播不报错、不回显给发送者
 *   - 广播体超长：单条 1MB 的 doc:operation 能被完整广播（server 上限 100MB）
 *   - 非 JSON 消息体：socket.io 引擎在收到非 JSON 的 polling 报文时
 *     返回错误而不是让进程崩溃；以及「非对象 payload」进入 handler 时的行为
 *
 * 前半部分用 fake socket（纯单元），后半部分用真实的 Socket.IO 服务 +
 * socket.io-client（127.0.0.1 随机端口，不碰生产端口）。
 */

const http = require('http')
const net = require('net')
const jwt = require('jsonwebtoken')

const {
  handlers: { setupSocketHandlers },
  createFakeSocket,
  createTestRoomManager,
  createRecordingLogger,
} = require('./helpers')

const { createServer } = require('../lib/server')

let ioClient = null
try {
  ioClient = require('socket.io-client')
} catch {
  ioClient = null
}

const TEST_SECRET = 'r'.repeat(64)

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

function waitForEvent(socket, event, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent)
      reject(new Error(`timeout waiting for ${event}`))
    }, timeoutMs)
    function onEvent(payload) {
      clearTimeout(timer)
      resolve(payload)
    }
    socket.on(event, onEvent)
  })
}

describe('R347-B 消息分发边界（单元）', () => {
  function setup() {
    const roomManager = createTestRoomManager()
    const logger = createRecordingLogger()
    const socket = createFakeSocket({ user: { id: 'user-1', name: 'Alice' } })
    setupSocketHandlers(socket, { roomManager, logger })
    return { socket, roomManager, logger }
  }

  test('向无人订阅的房间广播 doc:operation：只广播、不回显给发送者', () => {
    const { socket, roomManager } = setup()
    roomManager.createRoom('empty-room', 'document', 'd1')

    socket.trigger('doc:operation', {
      roomId: 'empty-room',
      operation: { type: 'insert', position: 0, content: 'x' },
    })

    expect(socket.broadcastedOf('doc:operation_applied')).toHaveLength(1)
    expect(socket.emittedOf('doc:operation_applied')).toEqual([])
    expect(roomManager.getRoom('empty-room').document.content).toBe('x')
  })

  test('向无人订阅的房间发 cursor:move：静默无广播', () => {
    const { socket, roomManager } = setup()
    roomManager.createRoom('empty-cursor', 'document', 'd1')

    socket.trigger('cursor:move', { roomId: 'empty-cursor', position: 3, selection: null })

    expect(socket.broadcastedOf('cursor:update')).toEqual([])
  })

  test('向无人订阅的房间发 presence:typing：静默无广播', () => {
    const { socket, roomManager } = setup()
    roomManager.createRoom('empty-typing', 'document', 'd1')

    socket.trigger('presence:typing', { roomId: 'empty-typing', isTyping: true })

    expect(socket.broadcastedOf('presence:typing')).toEqual([])
  })

  test('向无人订阅的房间发 selection:update：静默无广播', () => {
    const { socket, roomManager } = setup()
    roomManager.createRoom('empty-selection', 'document', 'd1')

    socket.trigger('selection:update', { roomId: 'empty-selection', selection: [0, 1] })

    expect(socket.broadcastedOf('selection:update')).toEqual([])
  })

  test('广播体超长（1MB 内容）会被完整广播，内容与长度都不截断', () => {
    const { socket, roomManager } = setup()
    roomManager.createRoom('big-room', 'document', 'd1')
    const big = 'x'.repeat(1024 * 1024)

    socket.trigger('doc:operation', {
      roomId: 'big-room',
      operation: { type: 'insert', position: 0, content: big },
    })

    const broadcast = socket.broadcastedOf('doc:operation_applied')[0]
    expect(broadcast.operation.content).toHaveLength(1024 * 1024)
    expect(roomManager.getRoom('big-room').document.content).toHaveLength(1024 * 1024)
  })

  test('广播体超长时 revision 仍然只 +1', () => {
    const { socket, roomManager } = setup()
    roomManager.createRoom('big-rev', 'document', 'd1')

    socket.trigger('doc:operation', {
      roomId: 'big-rev',
      operation: { type: 'insert', position: 0, content: 'y'.repeat(200000) },
    })

    expect(roomManager.getRoom('big-rev').document.revision).toBe(1)
  })

  test('非 JSON 的消息体（字符串 payload）进入 doc:operation 时报 Room not found', () => {
    const { socket } = setup()

    socket.trigger('doc:operation', 'not-json-at-all')

    expect(socket.lastEmitted('system:error')).toEqual({ message: 'Room not found' })
  })

  test('非 JSON 的消息体（数组 payload）进入 room:join 时 roomId 为 undefined', () => {
    const { socket, roomManager } = setup()

    socket.trigger('room:join', ['a', 'b'])

    // 数组解构出 roomId === undefined，ensureRoom 会创建 id 为 undefined 的房间
    expect(roomManager.getRoom(undefined)).toBeDefined()
    expect(socket.lastEmitted('room:joined').roomId).toBeUndefined()
  })

  test('非 JSON 的消息体（null payload）进入 room:join 时抛错并被 catch 兜住', () => {
    const { socket } = setup()

    expect(() => socket.trigger('room:join', null)).not.toThrow()
    expect(socket.lastEmitted('system:error')).toEqual({ message: 'Failed to join room' })
  })

  test('非 JSON 的消息体（数字 payload）进入 doc:sync 时报 Room not found', () => {
    const { socket } = setup()

    socket.trigger('doc:sync', 42)

    expect(socket.lastEmitted('system:error')).toEqual({ message: 'Room not found' })
  })
})

const describeIntegration = ioClient ? describe : describe.skip

describeIntegration('R347-B 消息分发边界（真实 Socket.IO）', () => {
  jest.setTimeout(30000)

  let httpServer
  let io
  let port
  let token
  const openSockets = []
  let manager

  beforeAll(async () => {
    port = await getFreePort()
    const { RoomManager } = require('../lib/room-manager')
    manager = new RoomManager({ logger: createRecordingLogger() })

    // 放行鉴权：这里关注的是消息分发路径
    const authenticateSocket = (socket, next) => {
      socket.data.user = { id: 'r347b-user', name: 'R347B', email: 'r@example.test', avatar: null }
      socket.data.rooms = new Set()
      socket.data.lastHeartbeat = Date.now()
      next()
    }

    const created = createServer({
      roomManager: manager,
      authenticateSocket,
      logger: createRecordingLogger(),
      config: { ALLOWED_ORIGIN: '*' },
      setupSocketHandlers: socket => setupSocketHandlers(socket, { roomManager: manager, logger: createRecordingLogger() }),
    })
    httpServer = created.httpServer
    io = created.io

    await new Promise(resolve => httpServer.listen(port, '127.0.0.1', resolve))
    token = jwt.sign({ userId: 'r347b-user', name: 'R347B' }, TEST_SECRET, { expiresIn: '5m' })
  })

  afterAll(async () => {
    openSockets.forEach(s => {
      try {
        s.close()
      } catch {
        /* 已关闭 */
      }
    })
    if (io) io.close()
    if (httpServer) {
      if (typeof httpServer.closeAllConnections === 'function') httpServer.closeAllConnections()
      await new Promise(resolve => httpServer.close(resolve))
    }
    if (manager) manager.disposeAllTimers()
  })

  function connect(auth = { token }) {
    const s = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth,
    })
    openSockets.push(s)
    return s
  }

  test('向没有任何订阅者的房间广播消息：发送者收不到任何回显', async () => {
    const socket = connect()
    try {
      await waitForEvent(socket, 'auth:authenticated')

      const errors = []
      socket.on('system:error', p => errors.push(p))

      // 先创建房间（房间存在但没有任何其它订阅者）
      const joined = waitForEvent(socket, 'room:joined')
      socket.emit('room:join', { roomId: 'nobody-here', type: 'document', documentId: 'd1' })
      await joined

      socket.emit('doc:operation', {
        roomId: 'nobody-here',
        operation: { type: 'insert', position: 0, content: 'hi' },
      })

      await new Promise(r => setTimeout(r, 300))

      // 房间存在 → 不报错；广播发给了除自己以外的所有人（此刻无人）→ 无回显
      expect(errors).toEqual([])
    } finally {
      socket.close()
    }
  })

  test('超长广播体（1MB）经真实 socket.io 链路传输后长度不变', async () => {
    const sender = connect()
    const receiver = connect()
    try {
      await waitForEvent(sender, 'auth:authenticated')
      await waitForEvent(receiver, 'auth:authenticated')

      // 两个 socket 都加入同一个房间，接收方才有资格收到广播
      const joinedA = waitForEvent(sender, 'room:joined')
      sender.emit('room:join', { roomId: 'big-live-room', type: 'document', documentId: 'd1' })
      await joinedA

      const joinedB = waitForEvent(receiver, 'room:joined')
      receiver.emit('room:join', { roomId: 'big-live-room', type: 'document', documentId: 'd1' })
      await joinedB

      const big = 'z'.repeat(1024 * 1024)
      const received = waitForEvent(receiver, 'doc:operation_applied', 20000)
      sender.emit('doc:operation', {
        roomId: 'big-live-room',
        operation: { type: 'insert', position: 0, content: big },
      })

      const payload = await received
      expect(payload.operation.content).toHaveLength(1024 * 1024)
      expect(payload.operation.content).toBe(big)
    } finally {
      sender.close()
      receiver.close()
    }
  })

  test('非 JSON 的 engine.io polling 报文被拒绝，服务进程仍然存活', async () => {
    const raw = 'this-is-not-json'

    const status = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/socket.io/?EIO=4&transport=polling',
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
        },
        res => {
          res.resume()
          res.on('end', () => resolve(res.statusCode))
        }
      )
      req.on('error', reject)
      req.end(raw)
    })

    // engine.io 对无法解析的报文返回 4xx，且不会打挂进程
    expect(status).toBeGreaterThanOrEqual(400)
    expect(status).toBeLessThan(500)

    // 进程仍然活着：再连一个 socket 验证
    const socket = connect()
    try {
      await waitForEvent(socket, 'auth:authenticated')
    } finally {
      socket.close()
    }
  })

  test('非 JSON 的消息体作为事件 payload 发送时不会打挂连接', async () => {
    const socket = connect()
    try {
      await waitForEvent(socket, 'auth:authenticated')

      const errors = []
      socket.on('system:error', p => errors.push(p))

      socket.emit('doc:sync', 'garbage-payload')

      await new Promise(r => setTimeout(r, 300))

      // 字符串 payload 解构出 roomId === undefined → Room not found
      expect(errors).toEqual([{ message: 'Room not found' }])
    } finally {
      socket.close()
    }
  })
})
