'use strict'

/**
 * R347-B: websocket-service 鉴权失败分支（demo 模式**关闭**）。
 *
 * src/index.js 在模块加载时读取一次 WS_ALLOW_DEMO，所以要测「demo 关闭」
 * 下的鉴权拒绝路径，必须跑在独立进程里（本文件即该进程）。
 *
 * 覆盖点：
 *   - 过期 token → connect_error
 *   - 签名错 → connect_error
 *   - 缺 token → connect_error
 *   - token payload 缺 userId → connect_error
 *   - token 类型错（非字符串）→ connect_error
 *   - 有效 token → 连接成功
 *
 * 使用 node:test；由 test/run.js 以子进程方式调度。
 */

const { test, describe, before, after } = require('node:test')
const assert = require('node:assert')
const net = require('net')
const jwt = require('jsonwebtoken')
const { io } = require('socket.io-client')

const JWT_SECRET = 'r'.repeat(64)

// demo 关闭 —— 本文件的核心前提
process.env.WS_ALLOW_DEMO = 'false'
process.env.JWT_SECRET = JWT_SECRET
process.env.LOG_LEVEL = 'error'

const { createServer } = require('../src/index.js')

const openSockets = []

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

describe('R347-B websocket-service JWT 鉴权失败（demo 关闭）', () => {
  let httpServer
  let port

  before(async () => {
    port = await findFreePort(3113)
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

  test('缺 token 时连接被拒绝（connect_error）', async () => {
    const socket = connect({})

    const err = await once(socket, 'connect_error')
    assert.ok(err)
  })

  test('过期 token 时连接被拒绝（connect_error）', async () => {
    const expired = jwt.sign({ userId: 'u1' }, JWT_SECRET, { expiresIn: '-10s' })
    const socket = connect({ token: expired })

    const err = await once(socket, 'connect_error')
    assert.ok(err)
  })

  test('签名错误的 token 时连接被拒绝（connect_error）', async () => {
    const bad = jwt.sign({ userId: 'u1' }, 'wrong-secret-that-is-long-enough-xxxxxxxxxxxxxxxxxxxxxx')
    const socket = connect({ token: bad })

    const err = await once(socket, 'connect_error')
    assert.ok(err)
  })

  test('token payload 缺 userId 时连接被拒绝（connect_error）', async () => {
    const noUser = jwt.sign({ name: 'no-user-id' }, JWT_SECRET, { expiresIn: '5m' })
    const socket = connect({ token: noUser })

    const err = await once(socket, 'connect_error')
    assert.ok(err)
  })

  test('token 类型错（非字符串）时连接被拒绝（connect_error）', async () => {
    const socket = connect({ token: 12345 })

    const err = await once(socket, 'connect_error')
    assert.ok(err)
  })

  test('token 为空字符串时连接被拒绝（connect_error）', async () => {
    const socket = connect({ token: '' })

    const err = await once(socket, 'connect_error')
    assert.ok(err)
  })

  test('有效 token 时连接成功并收到 auth:authenticated', async () => {
    const good = jwt.sign({ userId: 'u-ok', name: 'OK' }, JWT_SECRET, { expiresIn: '5m' })
    const socket = connect({ token: good })

    const auth = await once(socket, 'auth:authenticated')
    assert.strictEqual(auth.userId, 'u-ok')
    assert.strictEqual(auth.name, 'OK')
  })
})
