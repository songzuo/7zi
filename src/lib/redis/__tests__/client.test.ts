/**
 * T501 — src/lib/redis/client.ts 单元测试
 *
 * 覆盖 getRedisClient / closeRedisClient / isRedisAvailable / redisCommand 四个公开 API，
 * 以及内部配置解析（REDIS_URL / REDIS_HOST / REDIS_PORT / REDIS_PASSWORD / REDIS_DB）。
 *
 * 外部边界（允许 mock）：
 *   - ioredis（Redis 构造函数与客户端连接）
 *   - @/lib/logger（日志 sink）
 *   - process.env（配置注入）
 *
 * 被测逻辑（getRedisConfig / 单例管理 / 错误兜底）全部走生产实现，未做任何替换。
 */

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'

// ---------------------------------------------------------------------------
// hoisted mocks
// ---------------------------------------------------------------------------

const h = vi.hoisted(() => {
  const state = {
    /** 每次 new Redis() 构造出的客户端实例（按构造顺序） */
    instances: [] as Array<Record<string, unknown>>,
    /** 每次 new Redis() 的构造参数 */
    constructorArgs: [] as unknown[][],
    /** ping 行为 */
    ping: async (): Promise<string> => 'PONG',
    /** quit 行为 */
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

vi.mock('ioredis', () => {
  // client.ts 用的是 `import Redis from 'ioredis'`（default import），
  // 所以必须同时提供 default 与具名导出。
  const Redis = vi.fn(function RedisFake(...args: unknown[]) {
    h.state.constructorArgs.push(args)

    const client: Record<string, unknown> = {
      on: vi.fn((..._handlerArgs: unknown[]) => client),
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

let savedEnv: Record<string, string | undefined>

function clearRedisEnv() {
  for (const key of REDIS_ENV_KEYS) delete process.env[key]
}

/** 重新加载模块，拿到干净的模块级单例（redisClient 是模块级变量） */
async function loadClient() {
  vi.resetModules()
  return (await import('@/lib/redis/client')) as typeof import('@/lib/redis/client')
}

beforeAll(() => {
  // 模块每被重新导入一次就会再挂 3 个 process 监听器（beforeExit/SIGINT/SIGTERM），
  // 避免触发 Node 的 MaxListenersExceededWarning 噪音。
  process.setMaxListeners(0)
})

beforeEach(() => {
  savedEnv = {}
  for (const key of REDIS_ENV_KEYS) savedEnv[key] = process.env[key]
  clearRedisEnv()
  h.state.instances.length = 0
  h.state.constructorArgs.length = 0
  h.state.ping = async () => 'PONG'
  h.state.quit = async () => 'OK'
  h.logger.info.mockClear()
  h.logger.warn.mockClear()
  h.logger.error.mockClear()
  h.logger.debug.mockClear()
})

afterEach(() => {
  for (const key of REDIS_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------

describe('redis/client — 配置解析', () => {
  it('未配置 REDIS_URL / REDIS_HOST 时 getRedisClient 返回 undefined 并告警', async () => {
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeUndefined()
    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Redis is not configured')
    )
  })

  it('配置 REDIS_URL 时按 URL 构造客户端并带上重试/就绪检查选项', async () => {
    process.env.REDIS_URL = 'redis://:secret@127.0.0.1:6380/2'
    const { getRedisClient } = await loadClient()

    const client = getRedisClient()
    expect(client).toBeDefined()
    expect(h.state.constructorArgs).toHaveLength(1)

    const [url, options] = h.state.constructorArgs[0] as [string, Record<string, unknown>]
    expect(url).toBe('redis://:secret@127.0.0.1:6380/2')
    expect(options.maxRetriesPerRequest).toBe(3)
    expect(options.enableReadyCheck).toBe(true)
    expect(typeof options.retryStrategy).toBe('function')
  })

  it('retryStrategy 退避延迟为 min(times*50, 2000)', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const { getRedisClient } = await loadClient()

    // client is lazily constructed as a singleton; must trigger construction
    // before inspecting the recorded constructor arguments.
    expect(getRedisClient()).toBeDefined()
    const [, options] = h.state.constructorArgs[0] as [string, Record<string, unknown>]
    const retryStrategy = options.retryStrategy as (times: number) => number

    expect(retryStrategy(1)).toBe(50)
    expect(retryStrategy(4)).toBe(200)
    expect(retryStrategy(100)).toBe(2000)
  })

  it('只配置 REDIS_HOST 时使用 host/port 默认值构造（localhost:6379/db 0）', async () => {
    process.env.REDIS_HOST = 'redis.internal'
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeDefined()
    expect(h.state.constructorArgs).toHaveLength(1)

    const [options] = h.state.constructorArgs[0] as [Record<string, unknown>]
    expect(options.host).toBe('redis.internal')
    expect(options.port).toBe(6379)
    expect(options.db).toBe(0)
    expect(options.maxRetriesPerRequest).toBe(3)
  })

  it('REDIS_HOST / REDIS_PORT / REDIS_PASSWORD / REDIS_DB 全部生效', async () => {
    process.env.REDIS_HOST = '10.0.0.9'
    process.env.REDIS_PORT = '6381'
    process.env.REDIS_PASSWORD = 'p@ss'
    process.env.REDIS_DB = '4'
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeDefined()

    const [options] = h.state.constructorArgs[0] as [Record<string, unknown>]
    expect(options.host).toBe('10.0.0.9')
    expect(options.port).toBe(6381)
    expect(options.password).toBe('p@ss')
    expect(options.db).toBe(4)
  })

  it('REDIS_URL 优先于 REDIS_HOST（只走 URL 分支）', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379/1'
    process.env.REDIS_HOST = 'ignored-host'
    const { getRedisClient } = await loadClient()

    expect(getRedisClient()).toBeDefined()
    expect(h.state.constructorArgs[0][0]).toBe('redis://127.0.0.1:6379/1')
  })

  it('客户端注册了 connect/ready/error/close/reconnecting 五类事件处理器', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const { getRedisClient } = await loadClient()

    const client = getRedisClient() as unknown as { on: ReturnType<typeof vi.fn> }
    const events = client.on.mock.calls.map((call) => call[0])

    expect(events).toEqual(
      expect.arrayContaining(['connect', 'ready', 'error', 'close', 'reconnecting'])
    )
  })
})

describe('redis/client — 单例与生命周期', () => {
  it('多次调用 getRedisClient 返回同一个单例实例（只构造一次）', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const { getRedisClient } = await loadClient()

    const first = getRedisClient()
    const second = getRedisClient()

    expect(first).toBe(second)
    expect(h.state.constructorArgs).toHaveLength(1)
  })

  it('closeRedisClient 调用 quit 并重置单例（后续调用得到新实例）', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const { getRedisClient, closeRedisClient } = await loadClient()

    const first = getRedisClient()
    await closeRedisClient()

    expect(first).toBeDefined()
    const quitMock = (first as unknown as { quit: ReturnType<typeof vi.fn> }).quit
    expect(quitMock).toHaveBeenCalledTimes(1)

    const second = getRedisClient()
    expect(second).not.toBe(first)
    expect(h.state.constructorArgs).toHaveLength(2)
  })

  it('未创建客户端时 closeRedisClient 是安全的空操作', async () => {
    const { closeRedisClient } = await loadClient()

    await expect(closeRedisClient()).resolves.toBeUndefined()
    expect(h.state.instances).toHaveLength(0)
  })

  it('模块加载时会注册 beforeExit / SIGINT / SIGTERM 优雅关闭处理器', async () => {
    const before = process.listenerCount('SIGINT')
    await loadClient()
    expect(process.listenerCount('SIGINT')).toBe(before + 1)
    expect(process.listenerCount('SIGTERM')).toBeGreaterThan(0)
    expect(process.listenerCount('beforeExit')).toBeGreaterThan(0)
  })
})

describe('redis/client — isRedisAvailable', () => {
  it('没有客户端时返回 false', async () => {
    const { isRedisAvailable } = await loadClient()

    await expect(isRedisAvailable()).resolves.toBe(false)
  })

  it('ping 成功时返回 true', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const { isRedisAvailable } = await loadClient()

    await expect(isRedisAvailable()).resolves.toBe(true)
  })

  it('ping 抛错时返回 false 并记录 warn', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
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
})

describe('redis/client — redisCommand', () => {
  it('没有客户端时返回 fallback', async () => {
    const { redisCommand } = await loadClient()

    const cmd = vi.fn(async () => 'never')
    await expect(redisCommand(cmd, 'fallback')).resolves.toBe('fallback')
    expect(cmd).not.toHaveBeenCalled()
  })

  it('没有客户端且未提供 fallback 时返回 undefined', async () => {
    const { redisCommand } = await loadClient()

    await expect(redisCommand(async () => 'x')).resolves.toBeUndefined()
  })

  it('命令成功时透传返回值', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const { redisCommand } = await loadClient()

    await expect(redisCommand(async () => 42, 0)).resolves.toBe(42)
  })

  it('命令抛错时返回 fallback 并记录 error', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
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

  it('命令抛错且未提供 fallback 时返回 undefined', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const { redisCommand } = await loadClient()

    const cmd = vi.fn(async () => {
      throw new Error('boom')
    })

    await expect(redisCommand(cmd)).resolves.toBeUndefined()
  })
})
