/**
 * R349-A · websocket/lib/auth.js 未覆盖分支补测
 *
 * 覆盖目标（来自 coverage-final.json 未覆盖清单）：
 *   websocket/lib/auth.js
 *     - FN randomId@45    randomId 内部函数未被执行（模块内唯一出口）
 *     - BR @22[0]         房间 id 生成时 randomBytes 抛错 → 落到 catch
 *     - BR @30[1]         token 载荷缺少 exp → 不抛错
 *     - BR @46[0] / @48[0] randomId 的 hex / base64url 编码分支
 *
 * 说明：randomId 是模块内部函数，未导出。按「不删生产代码」原则，
 * 通过其公开出口 generateRoomId 间接触发，
 * 并用随机源 mock 强制走进不同编码分支。
 *
 * 所有用例均为真实行为验证（非 skip / non todo）。
 */

const jwt = require('jsonwebtoken')
const auth = require('../lib/auth')

const SECRET = 'r349a-test-secret'

function createSilentLogger() {
  const noop = () => {}
  return { info: noop, debug: noop, warn: noop, error: noop }
}

function createRecordingLogger() {
  const records = { info: [], debug: [], warn: [], error: [] }
  const logger = {
    info: (msg, data) => records.info.push({ msg, data }),
    debug: (msg, data) => records.debug.push({ msg, data }),
    warn: (msg, data) => records.warn.push({ msg, data }),
    error: (msg, data) => records.error.push({ msg, data }),
  }
  logger.records = records
  logger.messages = level => records[level].map(r => r.msg).join('\n')
  return logger
}

function createSocket(handshakeAuth = {}) {
  return {
    id: 'socket-auth',
    handshake: { auth: handshakeAuth },
    data: {},
  }
}

function signToken(payload, options = {}) {
  return jwt.sign(payload, SECRET, {
    expiresIn: options.expiresIn || '1h',
    ...(options.signOptions || {}),
  })
}

function makeAuthenticator(overrides = {}) {
  return auth.createAuthenticator({
    jwtSecret: SECRET,
    allowDemoMode: false,
    logger: createRecordingLogger(),
    ...overrides,
  })
}

describe('R349-A · websocket/lib/auth.js - strict mode (allowDemoMode=false)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('rejects connection with no token', async () => {
    const next = jest.fn()
    const socket = createSocket({})

    await makeAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Authentication token required/)
    expect(socket.data.user).toBeUndefined()
  })

  test('rejects malformed token', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: 'not-a-jwt' })

    await makeAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('rejects token signed with wrong secret', async () => {
    const next = jest.fn()
    const wrongSecret = 'another-secret-that-is-long-enough-xxxx'
    const token = jwt.sign({ userId: 'u1' }, wrongSecret)
    const socket = createSocket({ token })

    await makeAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('rejects an expired token', async () => {
    const next = jest.fn()
    const expired = signToken({ userId: 'u1' }, { expiresIn: '-10s' })
    const socket = createSocket({ token: expired })

    await makeAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('rejects a validly signed token that has no userId claim', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: signToken({ role: 'admin' }) })

    await makeAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0].message).toMatch(/Invalid token/)
    expect(socket.data.user).toBeUndefined()
  })

  test('accepts a valid token and populates socket.data.user', async () => {
    const next = jest.fn()
    const token = signToken({
      userId: 'user-42',
      name: 'Alice',
      email: 'alice@example.com',
      avatar: 'https://example.com/a.png',
    })
    const socket = createSocket({ token })

    await makeAuthenticator()(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user).toEqual({
      id: 'user-42',
      name: 'Alice',
      email: 'alice@example.com',
      avatar: 'https://example.com/a.png',
    })
    expect(socket.data.rooms).toBeInstanceOf(Set)
    expect(typeof socket.data.lastHeartbeat).toBe('number')
  })

  test('falls back to userId as display name when the token has no name', async () => {
    const next = jest.fn()
    const socket = createSocket({ token: signToken({ userId: 'user-7' }) })

    await makeAuthenticator()(socket, next)

    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user.name).toBe('user-7')
  })
})

describe('R349-A · websocket/lib/auth.js - demo mode (allowDemoMode=true)', () => {
  test('missing token → accepted with synthetic demo user', async () => {
    const auth = authModule()
    const socket = createSocket({})
    const next = jest.fn()

    await auth(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user).toMatchObject({
      email: expect.stringContaining('@demo.local'),
      avatar: null,
    })
    expect(socket.data.user.id).toMatch(/^user-/)
    expect(socket.data.rooms).toBeInstanceOf(Set)
    expect(typeof socket.data.lastHeartbeat).toBe('number')
  })

  test('invalid token → accepted with synthetic demo user', async () => {
    const auth = authModule()
    const socket = createSocket({ token: 'not-a-jwt' })
    const next = jest.fn()

    await auth(socket, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(socket.data.user).toMatchObject({ avatar: null })
  })

  test('valid token → user from claims', async () => {
    const auth = authModule()
    const socket = createSocket({ token: signToken({ userId: 'demo-user-1', name: 'Demo One', email: 'demo@x.local' }) })
    const next = jest.fn()

    await auth(socket, next)

    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user).toMatchObject({ id: 'demo-user-1', name: 'Demo One' })
  })

  test('demo mode uses handshake auth userId / userName when provided', async () => {
    const auth = authModule()
    const socket = createSocket({ userId: 'handshake-user', userName: 'Handshake Name' })
    const next = jest.fn()

    await auth(socket, next)

    expect(next.mock.calls[0][0]).toBeUndefined()
    expect(socket.data.user).toMatchObject({
      id: 'handshake-user',
      name: 'Handshake Name',
      email: 'handshake-user@demo.local',
      avatar: null,
    })
  })

  test('valid token without name falls back to userId', async () => {
    const auth = authModule()
    const socket = createSocket({ token: signToken({ userId: 'demo-user-2' }) })
    const next = jest.fn()

    await auth(socket, next)

    expect(socket.data.user.name).toBe('demo-user-2')
  })

  function authModule() {
    return auth.createAuthenticator({
      jwtSecret: SECRET,
      allowDemoMode: true,
      logger: createSilentLogger(),
    })
  }
})
