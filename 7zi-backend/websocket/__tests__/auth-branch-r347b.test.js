'use strict'

/**
 * R347-B: JWT 鉴权失败路径的分支用例。
 *
 * 覆盖点（对照 websocket/lib/auth.js 的每个早返回 / catch）：
 *   - 缺 token：空串 / null / false / 0（都被当成「没传」）
 *   - 签名错：算法不符（alg=none）、密钥缺失、错误密钥
 *   - token 类型错：payload 不是对象、userId 为假值、token 本身不是字符串
 *   - demo 模式：无效 token 的兜底路径，以及「有效签名但缺 userId」时
 *     demo 模式**不会**兜底（与无效 token 的行为不同，属易错分支）
 *
 * 与既有 auth.test.js / error-branches-r197b.test.js 不重复：那里覆盖的是
 * 「完全没 token / 字符串垃圾 token / 过期 token / 错密钥 / 缺 userId /
 * 内部异常」；这里覆盖的是**类型层面的非法输入**与 demo 模式的边界差异。
 */

const jwt = require('jsonwebtoken')
const { auth, TEST_SECRET, createRecordingLogger } = require('./helpers')

function createSocket(handshakeAuth) {
  return {
    id: 'socket-r347b',
    handshake: { auth: handshakeAuth },
    data: {},
  }
}

function strictAuthenticator(overrides = {}) {
  return auth.createAuthenticator({
    jwtSecret: TEST_SECRET,
    allowDemoMode: false,
    logger: createRecordingLogger(),
    randomId: () => 'random-user-id',
    ...overrides,
  })
}

function demoAuthenticator(overrides = {}) {
  return auth.createAuthenticator({
    jwtSecret: TEST_SECRET,
    allowDemoMode: true,
    logger: createRecordingLogger(),
    randomId: () => 'random-user-id',
    ...overrides,
  })
}

describe('R347-B JWT 鉴权失败分支', () => {
  // ── 缺 token：各种「假值」形态 ────────────────────────────────────────

  test('空字符串 token 被当作缺 token（Authentication token required）', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: '' })

    await strictAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Authentication token required/)
    expect(socket.data.user).toBeUndefined()
  })

  test('null token 被当作缺 token', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: null })

    await strictAuthenticator()(socket, next)

    expect(next.mock.calls[0][0].message).toMatch(/Authentication token required/)
    expect(socket.data.user).toBeUndefined()
  })

  test('数字 0 token 被当作缺 token（0 为假值）', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: 0 })

    await strictAuthenticator()(socket, next)

    expect(next.mock.calls[0][0].message).toMatch(/Authentication token required/)
    expect(socket.data.user).toBeUndefined()
  })

  // ── 签名错 ────────────────────────────────────────────────────────────

  test('alg=none 的无签名 token 被拒绝', async () => {
    const next = jest.fn()
    const unsigned = jwt.sign({ userId: 'u1' }, '', { algorithm: 'none' })
    const socket = createSocket({ token: unsigned })

    await strictAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('配置缺失 jwtSecret 时任何 token 都被拒绝', async () => {
    const next = jest.fn()
    const token = jwt.sign({ userId: 'u1' }, TEST_SECRET, { expiresIn: '1h' })
    const socket = createSocket({ token })

    await strictAuthenticator({ jwtSecret: undefined })(socket, next)

    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  // ── token 类型错 ──────────────────────────────────────────────────────

  test('payload 不是对象的 token（签名字符串）被拒绝', async () => {
    const next = jest.fn()
    // 字符串 payload 不能配 expiresIn（jsonwebtoken 直接抛错），故不带过期选项
    const token = jwt.sign('just-a-string-payload', TEST_SECRET)
    const socket = createSocket({ token })

    await strictAuthenticator()(socket, next)

    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('token 本身不是字符串（数字）时被拒绝', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: 12345 })

    await strictAuthenticator()(socket, next)

    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('userId 为数字 0（假值）的 token 被拒绝', async () => {
    const next = jest.fn()
    const token = jwt.sign({ userId: 0 }, TEST_SECRET, { expiresIn: '1h' })
    const socket = createSocket({ token })

    await strictAuthenticator()(socket, next)

    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('userId 为空字符串的 token 被拒绝', async () => {
    const next = jest.fn()
    const token = jwt.sign({ userId: '' }, TEST_SECRET, { expiresIn: '1h' })
    const socket = createSocket({ token })

    await strictAuthenticator()(socket, next)

    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  // ── demo 模式的边界差异 ───────────────────────────────────────────────

  test('demo 模式下签名有效但缺 userId 的 token 依然被拒绝（不兜底）', async () => {
    const next = jest.fn()
    const token = jwt.sign({ role: 'admin' }, TEST_SECRET, { expiresIn: '1h' })
    const socket = createSocket({ token, userId: 'demo-should-be-ignored' })

    await demoAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('demo 模式下非字符串 token 走无效 token 兜底并生成随机用户', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: 12345 })

    await demoAuthenticator({ randomId: () => 'r347b-demo-user' })(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user).toEqual({
      id: 'r347b-demo-user',
      name: expect.stringMatching(/^User \d+$/),
      email: 'r347b-demo-user@demo.local',
      avatar: null,
    })
  })

  test('demo 模式下过期 token 且未提供 userId 时使用随机 id 兜底', async () => {
    const next = jest.fn()
    const expired = jwt.sign({ userId: 'u1' }, TEST_SECRET, { expiresIn: '-10s' })
    const socket = createSocket({ token: expired })

    await demoAuthenticator({ randomId: () => 'r347b-expired-demo' })(socket, next)

    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user.id).toBe('r347b-expired-demo')
  })

  test('demo 模式下空字符串 token 走缺 token 兜底路径', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: '' })

    await demoAuthenticator({ randomId: () => 'r347b-empty-demo' })(socket, next)

    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user.id).toBe('r347b-empty-demo')
  })
})
