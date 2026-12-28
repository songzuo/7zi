'use strict'

/**
 * R347-B: websocket-service 独立服务（src/index.js）的分支用例。
 *
 * 覆盖点：
 *   - JWT 鉴权失败：过期 token / 签名错 / 缺 token / token 类型错（payload 无 userId）
 *   - demo 模式边界：无效 token 在 demo 模式下被放行并生成随机用户
 *   - 房间加入 / 离开边界：加入不存在的房间 / 重复加入 / 离开未加入的房间 /
 *     离开不存在的房间
 *   - 消息分发：分发到无人订阅房间 / 广播体超长 / 非 JSON 消息体
 *
 * 与既有 test/integration.test.js、test/unit.test.js 不重复：那里覆盖的是
 * 正常路径（demo 连接、room:join/leave 正常流程、广播到其它用户）。
 *
 * 该服务是「独立实现」版本，与 7zi-backend/websocket/lib/* 不是同一份代码，
 * 因此这里的用例针对 src/index.js 自己的分支。
 *
 * 使用 node:test（与同目录其它文件一致），由 test/run.js 调度。
 */

const { test, describe, before, after } = require('node:test')
const assert = require('node:assert')
const net = require('net')
const http = require('http')
const jwt = require('jsonwebtoken')
const { io } = require('socket.io-client')

const JWT_SECRET = 'r'.repeat(64)

// ALLOW_DEMO_MODE 在 src/index.js 模块加载时读取一次，所以「关闭 demo」的
// 鉴权失败用例必须用一个**独立子进程**跑（见 auth-fail 子进程文件）。
// 本文件的其余用例跑在 demo 开启的服务上。
process.env.WS_ALLOW_DEMO = 'true'
process.env.JWT_SECRET = JWT_SECRET
process.env.LOG_LEVEL = 'error'

const { createServer } = require('../src/index.js')

const openSockets = []

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function findFreePort(startPort) {
  for (let p = startPort; p < startPort + 80; p++) {
    const free = await new Promise(resolve => {
      const srv = net.createServer()
      srv.once('error', () => resolve(false))
      srv.listen(p, '127.0.0.1', () => {
        srv.close(() => resolve(true))
      })
    })
    if (free) return p
  }
  throw new Error('no free port found')
}

// ── demo 开启的服务：房间与消息分发分支 ─────────────────────────────────

describe('R347-B websocket-service 分支（demo 模式）', () => {
  let httpServer
  let port

  before(async () => {
    port = await findFreePort(3013)
    process.env.PORT = String(port)
    httpServer = createServer()
    await new Promise(resolve => httpServer.listen(port, '127.0.0.1', resolve))
  })

  after(async () => {
    openSockets.forEach(s => {
      try {
        s.close()
      } catch {
        /* 已关闭 */
      }
    })
    if (httpServer) {
      httpServer.closeAllConnections?.()
      await new Promise(resolve => httpServer.close(resolve))
    }
  })

  function connect(auth = {}) {
    const socket = io(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth,
    })
    openSockets.push(socket)
    return socket
  }

  function once(socket, event, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs)
      socket.once(event, payload => {
        clearTimeout(timer)
        resolve(payload)
      })
    })
  }

  function ping(socket, t) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting for pong')), 8000)
      socket.emit('test:ping', { t }, resp => {
        clearTimeout(timer)
        resolve(resp)
      })
    })
  }

  // ── demo 模式边界 ─────────────────────────────────────────────────────

  test('demo 模式下过期 token 被放行，用户 id 为随机生成的 demo id', async () => {
    const expired = jwt.sign({ userId: 'u1' }, JWT_SECRET, { expiresIn: '-10s' })
    const socket = connect({ token: expired })

    const auth = await once(socket, 'auth:authenticated')
    assert.ok(auth.userId)
    assert.notStrictEqual(auth.userId, 'u1')
  })

  test('demo 模式下签名错误的 token 被放行', async () => {
    const bad = jwt.sign({ userId: 'u1' }, 'wrong-secret-that-is-long-enough-xxxxxxxxxxxxxxxxxxxxxx')
    const socket = connect({ token: bad })

    const auth = await once(socket, 'auth:authenticated')
    assert.ok(auth.userId)
  })

  test('demo 模式下缺 token 时使用 handshake 传入的 userId', async () => {
    const socket = connect({ userId: 'demo-user-x', userName: 'Demo X' })

    const auth = await once(socket, 'auth:authenticated')
    assert.strictEqual(auth.userId, 'demo-user-x')
    assert.strictEqual(auth.name, 'Demo X')
  })

  // ── 房间加入 / 离开边界 ───────────────────────────────────────────────

  test('加入一个尚不存在的房间会自动创建房间', async () => {
    const socket = connect({ userId: 'r347b-join', userName: 'Joiner' })
    await once(socket, 'auth:authenticated')

    const joined = once(socket, 'room:joined')
    socket.emit('room:join', { roomId: 'brand-new-room', type: 'document', documentId: 'd1' })
    const payload = await joined

    assert.strictEqual(payload.roomId, 'brand-new-room')
    assert.ok(Array.isArray(payload.users))
  })

  test('重复加入同一房间：用户列表不重复（按 id 去重）', async () => {
    const socket = connect({ userId: 'r347b-dup', userName: 'Duper' })
    await once(socket, 'auth:authenticated')

    const first = once(socket, 'room:joined')
    socket.emit('room:join', { roomId: 'dup-room-ws', type: 'document' })
    await first

    const second = once(socket, 'room:joined')
    socket.emit('room:join', { roomId: 'dup-room-ws', type: 'document' })
    const payload = await second

    const me = payload.users.filter(u => u.id === 'r347b-dup')
    assert.strictEqual(me.length, 1)
  })

  test('离开一个自己从未加入的房间：静默无 room:left 事件', async () => {
    const socket = connect({ userId: 'r347b-leave', userName: 'Leaver' })
    await once(socket, 'auth:authenticated')

    let gotLeft = false
    socket.on('room:left', () => {
      gotLeft = true
    })

    socket.emit('room:leave', { roomId: 'never-joined-room' })
    await wait(400)

    assert.strictEqual(gotLeft, false)
  })

  test('离开一个不存在的房间：静默无 room:left 事件', async () => {
    const socket = connect({ userId: 'r347b-leave2', userName: 'Leaver2' })
    await once(socket, 'auth:authenticated')

    let gotLeft = false
    socket.on('room:left', () => {
      gotLeft = true
    })

    socket.emit('room:leave', { roomId: 'totally-unknown-room' })
    await wait(400)

    assert.strictEqual(gotLeft, false)
  })

  test('先加入再离开：收到 room:left', async () => {
    const socket = connect({ userId: 'r347b-lv', userName: 'LV' })
    await once(socket, 'auth:authenticated')

    const joined = once(socket, 'room:joined')
    socket.emit('room:join', { roomId: 'lv-room', type: 'document' })
    await joined

    const left = once(socket, 'room:left')
    socket.emit('room:leave', { roomId: 'lv-room' })
    const payload = await left

    assert.strictEqual(payload.roomId, 'lv-room')
  })

  // ── 消息分发边界 ──────────────────────────────────────────────────────

  test('向无人订阅（房间存在但无其它成员）的房间发 doc:operation：不产生回显，也不报错', async () => {
    const socket = connect({ userId: 'r347b-dispatch', userName: 'Disp' })
    await once(socket, 'auth:authenticated')

    const errors = []
    socket.on('system:error', p => errors.push(p))

    let applied = false
    socket.on('doc:operation_applied', () => {
      applied = true
    })

    // 先用 doc:open 建房间（房间存在，但没有任何 socket 加入）
    const opened = once(socket, 'doc:opened')
    socket.emit('doc:open', { roomId: 'nobody-subscribed', documentId: 'd1' })
    await opened

    socket.emit('doc:operation', {
      roomId: 'nobody-subscribed',
      operation: { type: 'insert', position: 0, content: 'hi' },
    })
    await wait(400)

    assert.deepStrictEqual(errors, [])
    assert.strictEqual(applied, false)
    // 连接仍然可用
    const pong = await ping(socket, 1)
    assert.ok(pong)
  })

  test('向不存在的房间发 doc:operation：返回 Room not found 且不打挂连接', async () => {
    const socket = connect({ userId: 'r347b-noroom', userName: 'NoRoom' })
    await once(socket, 'auth:authenticated')

    const errors = []
    socket.on('system:error', p => errors.push(p))

    socket.emit('doc:operation', {
      roomId: 'room-that-never-existed',
      operation: { type: 'insert', position: 0, content: 'hi' },
    })
    await wait(400)

    assert.deepStrictEqual(errors, [{ message: 'Room not found' }])

    const pong = await ping(socket, 3)
    assert.ok(pong)
  })

  test('广播体超长（1MB）：内容完整送达接收方，不被截断', async () => {
    const sender = connect({ userId: 'r347b-big-s', userName: 'BigS' })
    const receiver = connect({ userId: 'r347b-big-r', userName: 'BigR' })
    await once(sender, 'auth:authenticated')
    await once(receiver, 'auth:authenticated')

    const joinedS = once(sender, 'room:joined')
    sender.emit('room:join', { roomId: 'big-room-ws', type: 'document', documentId: 'd1' })
    await joinedS

    const joinedR = once(receiver, 'room:joined')
    receiver.emit('room:join', { roomId: 'big-room-ws', type: 'document', documentId: 'd1' })
    await joinedR

    const big = 'q'.repeat(1024 * 1024)
    const received = once(receiver, 'doc:operation_applied', 20000)
    sender.emit('doc:operation', {
      roomId: 'big-room-ws',
      operation: { type: 'insert', position: 0, content: big },
    })

    const payload = await received
    assert.strictEqual(payload.operation.content.length, 1024 * 1024)
  })

  test('非 JSON 的消息体作为事件 payload：不会打挂连接', async () => {
    const socket = connect({ userId: 'r347b-json', userName: 'Json' })
    await once(socket, 'auth:authenticated')

    socket.emit('doc:sync', 'garbage-payload')
    await wait(400)

    // 连接仍然存活：ping/pong 正常
    const pong = await ping(socket, 2)
    assert.ok(pong)
  })

  test('非 JSON 的 engine.io polling 报文被拒绝，服务进程仍然存活', async () => {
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
      req.end('this-is-not-json')
    })

    assert.ok(status >= 400 && status < 500)

    // 进程仍存活：再连一个 socket 验证
    const socket = connect({ userId: 'r347b-alive', userName: 'Alive' })
    await once(socket, 'auth:authenticated')
  })
})
