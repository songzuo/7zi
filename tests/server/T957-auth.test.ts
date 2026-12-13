/**
 * T957 — server/lib/auth.js
 *
 * 覆盖：严格模式（缺 token / 非法 token / 过期 token / 合法 token）、
 *      演示模式回退、WS_STRICT_AUTH 开关语义、demo 用户生成、边界输入。
 *
 * 注意：`server/lib/auth.js` 顶层 `require('jsonwebtoken')` 是原生 CJS require，
 * Vitest 的 `vi.mock()` 拦不住（实测 mock 工厂调用 0 次）。这里用
 * `Module._load` 钩子替换 jsonwebtoken（见 T957-helpers.ts）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setCjsMock, clearCjsMock, createSilentLogger, FakeSocket } from './T957-helpers'

interface JwtMock {
  verify: ReturnType<typeof vi.fn>
}

const jwtMock: JwtMock = {
  verify: vi.fn(),
}

async function loadAuthModule() {
  vi.resetModules()
  setCjsMock('jsonwebtoken', { verify: jwtMock.verify })
  const mod = await import('../../server/lib/auth.js')
  return mod.default
}

type AuthModule = typeof import('../../server/lib/auth.js')['default']

function runAuth(
  auth: (socket: FakeSocket, next: (err?: Error) => void) => void | Promise<void>,
  socket: FakeSocket
): Promise<Error | undefined> {
  return new Promise(resolve => {
    let settled = false
    const settle = (err?: Error) => {
      if (settled) return
      settled = true
      resolve(err)
    }
    // authenticator 是 async 函数：内部再抛错会变成 rejected promise。
    // 这里显式 catch，避免 unhandled rejection，同时把异常透出给断言。
    const ret = auth(socket, settle)
    if (ret && typeof ret.then === 'function') {
      ret.then(
        () => settle(undefined),
        (e: unknown) => settle(e instanceof Error ? e : new Error(String(e)))
      )
    }
  })
}

describe('T957 auth — 严格模式（allowDemoMode=false）', () => {
  let authModule: AuthModule
  let logger: ReturnType<typeof createSilentLogger>

  beforeEach(async () => {
    authModule = await loadAuthModule()
    logger = createSilentLogger()
    jwtMock.verify.mockReset()
  })

  afterEach(() => {
    clearCjsMock('jsonwebtoken')
    vi.resetModules()
  })

  it('合法 token → 通过并写入 socket.data.user', async () => {
    jwtMock.verify.mockReturnValue({ userId: 'u-1', name: 'Alice', email: 'a@b.c', avatar: null })
    const socket = new FakeSocket('s1', { token: 'valid-token' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err).toBeUndefined()
    expect(socket.data.user).toEqual({
      id: 'u-1',
      name: 'Alice',
      email: 'a@b.c',
      avatar: null,
    })
  })

  it('合法 token → 初始化 lastHeartbeat 与空 rooms Set', async () => {
    jwtMock.verify.mockReturnValue({ userId: 'u-1', name: 'Alice' })
    const socket = new FakeSocket('s1', { token: 'valid-token' })
    await runAuth(authModule.createAuthenticator({ jwtSecret: 'secret', logger }), socket)
    expect(socket.data.lastHeartbeat).toBeGreaterThan(0)
    expect(socket.data.rooms).toBeInstanceOf(Set)
    expect(socket.data.rooms.size).toBe(0)
  })

  it('token 缺省 → 拒绝并返回 Error("Authentication token required")', async () => {
    const socket = new FakeSocket('s1', {})
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err).toBeInstanceOf(Error)
    expect(err?.message).toBe('Authentication token required')
    expect(socket.data.user).toBeUndefined()
  })

  it('handshake.auth 完全缺失时同样按缺省 token 处理', async () => {
    const socket = new FakeSocket('s1')
    socket.handshake = { auth: undefined as unknown as Record<string, unknown> }
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err?.message).toBe('Authentication token required')
  })

  it('非法 token → 拒绝并返回 Error("Invalid token")', async () => {
    jwtMock.verify.mockImplementation(() => {
      throw new Error('jwt malformed')
    })
    const socket = new FakeSocket('s1', { token: 'bad-token' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err).toBeInstanceOf(Error)
    expect(err?.message).toBe('Invalid token')
  })

  it('过期 token（TokenExpiredError）→ 拒绝为 Invalid token', async () => {
    jwtMock.verify.mockImplementation(() => {
      throw new Error('jwt expired')
    })
    const socket = new FakeSocket('s1', { token: 'expired' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err?.message).toBe('Invalid token')
  })

  it('verify 返回空对象（缺 userId）→ 拒绝为 Invalid token', async () => {
    jwtMock.verify.mockReturnValue({})
    const socket = new FakeSocket('s1', { token: 'no-userid' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err?.message).toBe('Invalid token')
  })

  it('verify 返回 null → 拒绝为 Invalid token', async () => {
    jwtMock.verify.mockReturnValue(null)
    const socket = new FakeSocket('s1', { token: 'null-decoded' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err?.message).toBe('Invalid token')
  })

  it('合法 token 缺 name 时用 userId 作为 name', async () => {
    jwtMock.verify.mockReturnValue({ userId: 'only-id' })
    const socket = new FakeSocket('s1', { token: 'tok' })
    await runAuth(authModule.createAuthenticator({ jwtSecret: 'secret', logger }), socket)
    expect(socket.data.user?.name).toBe('only-id')
  })

  it('verify 收到的参数是 (token, jwtSecret)', async () => {
    jwtMock.verify.mockReturnValue({ userId: 'u-1' })
    const socket = new FakeSocket('s1', { token: 'my-token' })
    await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'my-secret', logger }),
      socket
    )
    expect(jwtMock.verify).toHaveBeenCalledWith('my-token', 'my-secret')
  })

  it('超长 token 字符串也交给 verify 处理（不预先截断）', async () => {
    const long = 'a'.repeat(100000)
    jwtMock.verify.mockReturnValue({ userId: 'u-1' })
    const socket = new FakeSocket('s1', { token: long })
    await runAuth(authModule.createAuthenticator({ jwtSecret: 'secret', logger }), socket)
    expect(jwtMock.verify.mock.calls[0][0]).toBe(long)
    expect((jwtMock.verify.mock.calls[0][0] as string).length).toBe(100000)
  })

  it('空字符串 token 被当作缺省 → Authentication token required', async () => {
    const socket = new FakeSocket('s1', { token: '' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger }),
      socket
    )
    expect(err?.message).toBe('Authentication token required')
  })
})

describe('T957 auth — 演示模式（allowDemoMode=true）', () => {
  let authModule: AuthModule
  let logger: ReturnType<typeof createSilentLogger>

  beforeEach(async () => {
    authModule = await loadAuthModule()
    logger = createSilentLogger()
    jwtMock.verify.mockReset()
  })

  afterEach(() => {
    clearCjsMock('jsonwebtoken')
    vi.resetModules()
  })

  it('缺 token → 连接被接受并生成 demo 用户', async () => {
    const socket = new FakeSocket('s1', {})
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', allowDemoMode: true, logger }),
      socket
    )
    expect(err).toBeUndefined()
    expect(socket.data.user).toBeDefined()
    expect(socket.data.user?.email).toContain('@demo.local')
  })

  it('非法 token → 连接被接受并生成 demo 用户', async () => {
    jwtMock.verify.mockImplementation(() => {
      throw new Error('jwt malformed')
    })
    const socket = new FakeSocket('s1', { token: 'bad' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', allowDemoMode: true, logger }),
      socket
    )
    expect(err).toBeUndefined()
    expect(socket.data.user).toBeDefined()
  })

  it('过期 token → 连接被接受并生成 demo 用户', async () => {
    jwtMock.verify.mockImplementation(() => {
      throw new Error('jwt expired')
    })
    const socket = new FakeSocket('s1', { token: 'expired' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', allowDemoMode: true, logger }),
      socket
    )
    expect(err).toBeUndefined()
  })

  it('demo 模式使用 auth.userId / auth.userName（若提供）', async () => {
    const socket = new FakeSocket('s1', { userId: 'demo-1', userName: 'Demo User' })
    await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', allowDemoMode: true, logger }),
      socket
    )
    expect(socket.data.user?.id).toBe('demo-1')
    expect(socket.data.user?.name).toBe('Demo User')
    expect(socket.data.user?.email).toBe('demo-1@demo.local')
  })

  it('demo 模式未提供 userId 时使用注入的 randomId', async () => {
    const randomId = vi.fn(() => 'random-xyz')
    const socket = new FakeSocket('s1', {})
    await runAuth(
      authModule.createAuthenticator({
        jwtSecret: 'secret',
        allowDemoMode: true,
        logger,
        randomId,
      }),
      socket
    )
    expect(randomId).toHaveBeenCalled()
    expect(socket.data.user?.id).toBe('random-xyz')
  })

  it('demo 模式也初始化 lastHeartbeat 与 rooms Set', async () => {
    const socket = new FakeSocket('s1', {})
    await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', allowDemoMode: true, logger }),
      socket
    )
    expect(socket.data.lastHeartbeat).toBeGreaterThan(0)
    expect(socket.data.rooms).toBeInstanceOf(Set)
  })

  it('demo 模式下 verify 返回缺 userId 的载荷仍被拒绝（怪癖：回退不覆盖该分支）', async () => {
    jwtMock.verify.mockReturnValue({})
    const socket = new FakeSocket('s1', { token: 'no-userid' })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', allowDemoMode: true, logger }),
      socket
    )
    expect(err).toBeInstanceOf(Error)
    expect(err?.message).toBe('Invalid token')
  })

  it('demo 模式下合法 token 依然使用真实用户信息', async () => {
    jwtMock.verify.mockReturnValue({ userId: 'real-1', name: 'Real' })
    const socket = new FakeSocket('s1', { token: 'good' })
    await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', allowDemoMode: true, logger }),
      socket
    )
    expect(socket.data.user?.id).toBe('real-1')
    expect(socket.data.user?.name).toBe('Real')
  })
})

describe('T957 auth — WS_STRICT_AUTH 开关语义（组合根约定）', () => {
  let authModule: AuthModule

  beforeEach(async () => {
    authModule = await loadAuthModule()
    jwtMock.verify.mockReset()
  })

  afterEach(() => {
    clearCjsMock('jsonwebtoken')
    vi.resetModules()
  })

  it('allowDemoMode 省略（默认 false）→ 等价于严格模式', async () => {
    const socket = new FakeSocket('s1', {})
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger: createSilentLogger() }),
      socket
    )
    expect(err?.message).toBe('Authentication token required')
  })

  it('allowDemoMode 为 truthy 非布尔值（如 "true"）→ 不等于 true，仍是严格模式', async () => {
    const socket = new FakeSocket('s1', {})
    const err = await runAuth(
      authModule.createAuthenticator({
        jwtSecret: 'secret',
        allowDemoMode: 'true' as unknown as boolean,
        logger: createSilentLogger(),
      }),
      socket
    )
    expect(err?.message).toBe('Authentication token required')
  })

  it('allowDemoMode=false 显式传入 → 严格模式', async () => {
    const socket = new FakeSocket('s1', {})
    const err = await runAuth(
      authModule.createAuthenticator({
        jwtSecret: 'secret',
        allowDemoMode: false,
        logger: createSilentLogger(),
      }),
      socket
    )
    expect(err?.message).toBe('Authentication token required')
  })

  it('allowDemoMode=true → 演示模式接受缺 token 连接', async () => {
    const socket = new FakeSocket('s1', {})
    const err = await runAuth(
      authModule.createAuthenticator({
        jwtSecret: 'secret',
        allowDemoMode: true,
        logger: createSilentLogger(),
      }),
      socket
    )
    expect(err).toBeUndefined()
  })
})

describe('T957 auth — 异常兜底与 logger 容错', () => {
  let authModule: AuthModule

  beforeEach(async () => {
    authModule = await loadAuthModule()
    jwtMock.verify.mockReset()
  })

  afterEach(() => {
    clearCjsMock('jsonwebtoken')
    vi.resetModules()
  })

  it('socket.handshake 抛错时严格模式返回 Invalid token', async () => {
    const socket = new FakeSocket('s1', {})
    Object.defineProperty(socket, 'handshake', {
      get() {
        throw new Error('handshake exploded')
      },
    })
    const err = await runAuth(
      authModule.createAuthenticator({ jwtSecret: 'secret', logger: createSilentLogger() }),
      socket
    )
    expect(err).toBeInstanceOf(Error)
    expect(err?.message).toBe('Invalid token')
  })

  it('socket.handshake 抛错时演示模式同样失败（怪癖：catch 分支里 buildDemoUser 再次访问 handshake 二次抛出）', async () => {
    const socket = new FakeSocket('s1', {})
    Object.defineProperty(socket, 'handshake', {
      get() {
        throw new Error('handshake exploded')
      },
    })
    const err = await runAuth(
      authModule.createAuthenticator({
        jwtSecret: 'secret',
        allowDemoMode: true,
        logger: createSilentLogger(),
      }),
      socket
    )
    expect(err).toBeInstanceOf(Error)
    expect(err?.message).toBe('handshake exploded')
  })

  it('logger 缺少 warn/error 方法时不抛错', async () => {
    const socket = new FakeSocket('s1', {})
    await expect(
      runAuth(
        authModule.createAuthenticator({
          jwtSecret: 'secret',
          logger: { info: vi.fn() },
        }),
        socket
      )
    ).resolves.toBeInstanceOf(Error)
  })

  it('不传 options 时也能构造 authenticator（不抛错）', () => {
    expect(() => authModule.createAuthenticator()).not.toThrow()
  })
})
