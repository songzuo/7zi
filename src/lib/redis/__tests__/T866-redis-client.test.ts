/**
 * T866 — src/lib/redis/client.ts 单元测试
 *
 * 被测文件：src/lib/redis/client.ts（181 行）
 *
 * 外部边界（允许桩）：
 *   - ioredis（Redis 构造器 + 客户端连接对象）—— 参考同目录 dbg.test.ts 的桩法
 *   - @/lib/logger（日志 sink）—— 桩掉，保证断言确定性且双树 logger 实现差异不影响结果
 *   - process.env（配置注入）—— vi.stubEnv / vi.unstubAllEnvs
 *
 * 被测逻辑（getRedisConfig / createRedisClient / 单例管理 / isRedisAvailable /
 * redisCommand / 优雅关闭 handler 注册）全部走生产实现，未做任何替换。
 *
 * 注意：模块顶层注册了 beforeExit / SIGINT / SIGTERM 三个 handler，
 * 每一次动态 import 都会再挂 3 个监听器；本文件用 process.setMaxListeners(0)
 * 抑制 MaxListenersExceededWarning，且从不真正派发信号。
 */

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'

// ---------------------------------------------------------------------------
// hoisted mocks
// ---------------------------------------------------------------------------

type Handler = (...args: unknown[]) => unknown

const h = vi.hoisted(() => {
  const state = {
    /** 每次 new Redis() 的构造参数 */
    constructorArgs: [] as unknown[][],
    /** 每次 new Redis() 产出的客户端对象 */
    instances: [] as FakeClient[],
    /** ping 的行为（可被用例替换） */
    ping: async (): Promise<string> => 'PONG',
    /** quit 的行为 */
    quit: async (): Promise<string> => 'OK',
  }

  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  }

  return { state, logger }
})

interface FakeClient {
  on: ReturnType<typeof vi.fn>
  ping: ReturnType<typeof vi.fn>
  quit: ReturnType<typeof vi.fn>
  handlers: Record<string, Handler>
}

vi.mock('ioredis', () => {
  const Redis = vi.fn(function RedisFake(...args: unknown[]) {
    h.state.constructorArgs.push(args)

    const handlers: Record<string, Handler> = {}
    const client: FakeClient = {
      handlers,
      on: vi.fn((event: string, cb: Handler) => {
        handlers[event] = cb
        return client
      }),
      ping: vi.fn(async () => h.state.ping()),
      quit: vi.fn(async () => h.state.quit()),
    }

    h.state.instances.push(client)
    return client
  })

  return { default: Redis, Redis }
})

vi.mock('@/lib/logger', () => ({
  logger: h.logger,
  default: h.logger,
  log: h.logger,
}))

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const REDIS_ENV_KEYS = ['REDIS_URL', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_PASSWORD', 'REDIS_DB']

/** 清空全部 Redis 相关环境变量（未定义即删除） */
function clearRedisEnv() {
  for (const key of REDIS_ENV_KEYS) vi.stubEnv(key, undefined)
}

/** 重新加载模块 → 干净的模块级单例（redisClient 是模块级变量） */
async function loadClient() {
  vi.resetModules()
  return (await import('@/lib/redis/client')) as typeof import('@/lib/redis/client')
}

/** 取构造器的第一个参数（URL 分支为 string，host 分支为 options 对象） */
function firstArg(): unknown {
  return h.state.constructorArgs[0]?.[0]
}

/** 取构造器的第二个参数（仅 URL 分支存在） */
function secondArg(): unknown {
  return h.state.constructorArgs[0]?.[1]
}

beforeAll(() => {
  // 每次动态 import 都会再注册 3 个 process 监听器，避免 MaxListeners 警告噪音。
  process.setMaxListeners(0)
})

beforeEach(() => {
  clearRedisEnv()
  h.state.constructorArgs.length = 0
  h.state.instances.length = 0
  h.state.ping = async () => 'PONG'
  h.state.quit = async () => 'OK'
  h.logger.debug.mockClear()
  h.logger.info.mockClear()
  h.logger.warn.mockClear()
  h.logger.error.mockClear()
  h.logger.fatal.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------

describe('T866 redis/client — 配置解析（getRedisConfig / createRedisClient）', () => {
  it('REDIS_URL 与 REDIS_HOST 均未配置时 getRedisClient 返回 undefined 且 logger.warn 被调用', async () => {
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeUndefined()
    expect(h.state.constructorArgs).toHaveLength(0)
    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Redis is not configured')
    )
  })

  it('未配置时每次调用 getRedisClient 都会重新告警（不缓存 undefined）', async () => {
    const { getRedisClient } = await loadClient()

    getRedisClient()
    getRedisClient()

    expect(h.logger.warn).toHaveBeenCalledTimes(2)
    expect(h.state.constructorArgs).toHaveLength(0)
  })

  it('配置 REDIS_URL 时使用 URL 字符串作为 ioredis 构造器第一个参数', async () => {
    vi.stubEnv('REDIS_URL', 'redis://:secret@127.0.0.1:6380/2')
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeDefined()
    expect(h.state.constructorArgs).toHaveLength(1)
    expect(firstArg()).toBe('redis://:secret@127.0.0.1:6380/2')
  })

  it('URL 分支的 options 含 maxRetriesPerRequest=3 与 enableReadyCheck=true', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = secondArg() as Record<string, unknown>
    expect(options.maxRetriesPerRequest).toBe(3)
    expect(options.enableReadyCheck).toBe(true)
    expect(typeof options.retryStrategy).toBe('function')
  })

  it('URL 分支的 options 不含 host/port/password/db 字段', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = secondArg() as Record<string, unknown>
    expect(options).not.toHaveProperty('host')
    expect(options).not.toHaveProperty('port')
    expect(options).not.toHaveProperty('password')
    expect(options).not.toHaveProperty('db')
  })

  it('REDIS_URL 优先于 REDIS_HOST（只走 URL 分支，不构造 host 对象）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379/1')
    vi.stubEnv('REDIS_HOST', 'ignored-host')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    expect(typeof firstArg()).toBe('string')
    expect(h.state.constructorArgs).toHaveLength(1)
  })

  it('只配置 REDIS_HOST 时用 host/port/password/db 对象构造（默认 port 6379、db 0）', async () => {
    vi.stubEnv('REDIS_HOST', 'redis.internal')
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeDefined()

    const options = firstArg() as Record<string, unknown>
    expect(options.host).toBe('redis.internal')
    expect(options.port).toBe(6379)
    expect(options.db).toBe(0)
    expect(options.password).toBeUndefined()
    expect(options.maxRetriesPerRequest).toBe(3)
    expect(options.enableReadyCheck).toBe(true)
    expect(typeof options.retryStrategy).toBe('function')
  })

  it('host 分支构造器只接受一个参数（无 URL 字符串）', async () => {
    vi.stubEnv('REDIS_HOST', 'redis.internal')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    expect(h.state.constructorArgs[0]).toHaveLength(1)
    expect(typeof firstArg()).toBe('object')
  })

  it('REDIS_HOST / REDIS_PORT / REDIS_PASSWORD / REDIS_DB 全部逐项生效', async () => {
    vi.stubEnv('REDIS_HOST', '10.0.0.9')
    vi.stubEnv('REDIS_PORT', '6381')
    vi.stubEnv('REDIS_PASSWORD', 'p@ss')
    vi.stubEnv('REDIS_DB', '4')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = firstArg() as Record<string, unknown>
    expect(options.host).toBe('10.0.0.9')
    expect(options.port).toBe(6381)
    expect(options.password).toBe('p@ss')
    expect(options.db).toBe(4)
  })

  it('REDIS_PORT / REDIS_DB 被数值化（字符串 → number）', async () => {
    vi.stubEnv('REDIS_HOST', 'h')
    vi.stubEnv('REDIS_PORT', '6380')
    vi.stubEnv('REDIS_DB', '7')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = firstArg() as Record<string, unknown>
    expect(typeof options.port).toBe('number')
    expect(typeof options.db).toBe('number')
    expect(options.port).toBe(6380)
    expect(options.db).toBe(7)
  })

  it('非法的 REDIS_PORT 字符串解析为 NaN（parseInt 现状，锁定断言）', async () => {
    vi.stubEnv('REDIS_HOST', 'h')
    vi.stubEnv('REDIS_PORT', 'not-a-port')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = firstArg() as Record<string, unknown>
    expect(options.port).toBeNaN()
  })

  it('非法的 REDIS_DB 字符串解析为 NaN（parseInt 现状，锁定断言）', async () => {
    vi.stubEnv('REDIS_HOST', 'h')
    vi.stubEnv('REDIS_DB', 'abc')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = firstArg() as Record<string, unknown>
    expect(options.db).toBeNaN()
  })

  it('REDIS_URL 为空字符串时视为未配置（falsy，回退到未配置分支）', async () => {
    vi.stubEnv('REDIS_URL', '')
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeUndefined()
    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Redis is not configured')
    )
  })

  it('URL 分支的 retryStrategy 退避为 min(times*50, 2000)', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = secondArg() as { retryStrategy: (times: number) => number }
    expect(options.retryStrategy(1)).toBe(50)
    expect(options.retryStrategy(4)).toBe(200)
    expect(options.retryStrategy(40)).toBe(2000)
    expect(options.retryStrategy(1000)).toBe(2000)
  })

  it('host 分支的 retryStrategy 退避同样为 min(times*50, 2000)', async () => {
    vi.stubEnv('REDIS_HOST', 'h')
    const { getRedisClient } = await loadClient()

    getRedisClient()

    const options = firstArg() as { retryStrategy: (times: number) => number }
    expect(options.retryStrategy(1)).toBe(50)
    expect(options.retryStrategy(10)).toBe(500)
    expect(options.retryStrategy(100)).toBe(2000)
  })
})

describe('T866 redis/client — 事件处理器注册与回调', () => {
  it('客户端注册了 connect/ready/error/close/reconnecting 五类事件处理器', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    const client = getRedisClient() as unknown as FakeClient
    const events = client.on.mock.calls.map((call) => call[0] as string)

    expect(events).toEqual(['connect', 'ready', 'error', 'close', 'reconnecting'])
  })

  it('connect 事件回调记录 logger.info', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    const client = getRedisClient() as unknown as FakeClient
    client.handlers.connect()

    expect(h.logger.info).toHaveBeenCalledWith('Redis client connected')
  })

  it('ready 事件回调记录 logger.info', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    const client = getRedisClient() as unknown as FakeClient
    client.handlers.ready()

    expect(h.logger.info).toHaveBeenCalledWith('Redis client ready')
  })

  it('error 事件回调记录 logger.error 并附带 error 对象', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    const client = getRedisClient() as unknown as FakeClient
    const boom = new Error('connection reset')
    client.handlers.error(boom)

    expect(h.logger.error).toHaveBeenCalledWith(
      'Redis client error',
      expect.objectContaining({ error: boom })
    )
  })

  it('close 事件回调记录 logger.warn', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    const client = getRedisClient() as unknown as FakeClient
    client.handlers.close()

    expect(h.logger.warn).toHaveBeenCalledWith('Redis client connection closed')
  })

  it('reconnecting 事件回调记录带延迟毫秒数的 logger.info', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    const client = getRedisClient() as unknown as FakeClient
    client.handlers.reconnecting(1500)

    expect(h.logger.info).toHaveBeenCalledWith('Redis client reconnecting in 1500ms')
  })
})

describe('T866 redis/client — 单例与生命周期', () => {
  it('多次调用 getRedisClient 返回同一实例（ioredis 构造器只被调用一次）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient } = await loadClient()

    const first = getRedisClient()
    const second = getRedisClient()

    expect(first).toBe(second)
    expect(h.state.constructorArgs).toHaveLength(1)
  })

  it('closeRedisClient 调用 quit 后重置单例（后续得到新实例，构造次数 +1）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient, closeRedisClient } = await loadClient()

    const first = getRedisClient() as unknown as FakeClient
    await closeRedisClient()

    expect(first.quit).toHaveBeenCalledTimes(1)

    const second = getRedisClient()
    expect(second).not.toBe(first)
    expect(h.state.constructorArgs).toHaveLength(2)
  })

  it('closeRedisClient 成功后记录 logger.info("Redis client closed")', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient, closeRedisClient } = await loadClient()

    getRedisClient()
    await closeRedisClient()

    expect(h.logger.info).toHaveBeenCalledWith('Redis client closed')
  })

  it('未创建客户端时 closeRedisClient 是安全的空操作（不抛错、不记录关闭日志）', async () => {
    const { closeRedisClient } = await loadClient()

    await expect(closeRedisClient()).resolves.toBeUndefined()
    expect(h.state.instances).toHaveLength(0)
    expect(h.logger.info).not.toHaveBeenCalledWith('Redis client closed')
  })

  it('closeRedisClient 可重复调用（第二次为 no-op）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient, closeRedisClient } = await loadClient()

    const first = getRedisClient() as unknown as FakeClient
    await closeRedisClient()
    await closeRedisClient()

    expect(first.quit).toHaveBeenCalledTimes(1)
  })

  it('模块加载时注册 beforeExit / SIGINT / SIGTERM 三个优雅关闭 handler', async () => {
    const beforeBeforeExit = process.listenerCount('beforeExit')
    const beforeSigint = process.listenerCount('SIGINT')
    const beforeSigterm = process.listenerCount('SIGTERM')

    await loadClient()

    expect(process.listenerCount('beforeExit')).toBe(beforeBeforeExit + 1)
    expect(process.listenerCount('SIGINT')).toBe(beforeSigint + 1)
    expect(process.listenerCount('SIGTERM')).toBe(beforeSigterm + 1)
  })

  it('优雅关闭 handler 指向 closeRedisClient（导入模块后导出函数存在且可执行）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient, closeRedisClient } = await loadClient()

    getRedisClient()
    await expect(closeRedisClient()).resolves.toBeUndefined()
    expect(typeof closeRedisClient).toBe('function')
  })
})

describe('T866 redis/client — isRedisAvailable', () => {
  it('没有客户端时返回 false（不调用 ping）', async () => {
    const { isRedisAvailable } = await loadClient()

    await expect(isRedisAvailable()).resolves.toBe(false)
    expect(h.state.instances).toHaveLength(0)
  })

  it('客户端存在且 ping 成功时返回 true', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { isRedisAvailable } = await loadClient()

    await expect(isRedisAvailable()).resolves.toBe(true)
    expect(h.state.instances[0].ping).toHaveBeenCalledTimes(1)
  })

  it('ping reject 时返回 false 并记录 logger.warn（含 error）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    h.state.ping = async () => {
      throw new Error('ECONNREFUSED')
    }
    const { isRedisAvailable } = await loadClient()

    await expect(isRedisAvailable()).resolves.toBe(false)
    expect(h.logger.warn).toHaveBeenCalledWith(
      'Redis is not available',
      expect.objectContaining({ error: expect.any(Error) })
    )
  })

  it('closeRedisClient 之后 isRedisAvailable 会重新创建客户端（构造次数 +1）并返回 true', async () => {
    // 锁定现状：closeRedisClient 只是把模块级单例置空，环境变量仍在时
    // 下一次 getRedisClient() 会重新构造一个客户端。
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient, closeRedisClient, isRedisAvailable } = await loadClient()

    getRedisClient()
    await closeRedisClient()
    expect(h.state.constructorArgs).toHaveLength(1)

    await expect(isRedisAvailable()).resolves.toBe(true)
    expect(h.state.constructorArgs).toHaveLength(2)
  })

  it('closeRedisClient 之后且环境变量被清空时 isRedisAvailable 返回 false', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { getRedisClient, closeRedisClient, isRedisAvailable } = await loadClient()

    getRedisClient()
    await closeRedisClient()

    vi.stubEnv('REDIS_URL', undefined)
    await expect(isRedisAvailable()).resolves.toBe(false)
  })
})

describe('T866 redis/client — redisCommand', () => {
  it('没有客户端时返回 fallback 且不执行命令', async () => {
    const { redisCommand } = await loadClient()

    const cmd = vi.fn(async () => 'never')
    await expect(redisCommand(cmd, 'fallback')).resolves.toBe('fallback')
    expect(cmd).not.toHaveBeenCalled()
  })

  it('没有客户端且未提供 fallback 时返回 undefined', async () => {
    const { redisCommand } = await loadClient()

    await expect(redisCommand(async () => 'x')).resolves.toBeUndefined()
  })

  it('客户端存在且命令 resolve 时透传命令的返回值', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { redisCommand } = await loadClient()

    await expect(redisCommand(async () => 42, 0)).resolves.toBe(42)
  })

  it('命令 resolve undefined 时返回值即为 undefined（不落 fallback）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { redisCommand } = await loadClient()

    await expect(redisCommand(async () => undefined, 'fallback')).resolves.toBeUndefined()
  })

  it('命令 reject 时返回 fallback 并记录 logger.error（含 error）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { redisCommand } = await loadClient()

    const cmd = vi.fn(async () => {
      throw new Error('boom')
    })

    await expect(redisCommand(cmd, 'fallback')).resolves.toBe('fallback')
    expect(h.logger.error).toHaveBeenCalledWith(
      'Redis command failed',
      expect.objectContaining({ error: expect.any(Error) })
    )
  })

  it('命令 reject 且未提供 fallback 时返回 undefined（并记录 error）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { redisCommand } = await loadClient()

    const cmd = vi.fn(async () => {
      throw new Error('boom')
    })

    await expect(redisCommand(cmd)).resolves.toBeUndefined()
    expect(h.logger.error).toHaveBeenCalledWith(
      'Redis command failed',
      expect.objectContaining({ error: expect.any(Error) })
    )
  })

  it('命令 reject 时 fallback 为 false（假值）依然被返回', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { redisCommand } = await loadClient()

    const cmd = vi.fn(async () => {
      throw new Error('boom')
    })

    await expect(redisCommand(cmd, false)).resolves.toBe(false)
  })

  it('命令只被调用一次且不传入客户端实例（签名约定）', async () => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379')
    const { redisCommand } = await loadClient()

    const cmd = vi.fn(async () => 'ok')
    await redisCommand(cmd)

    expect(cmd).toHaveBeenCalledTimes(1)
    expect(cmd).toHaveBeenCalledWith()
  })
})
