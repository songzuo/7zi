/**
 * T957 — server/lib/jwt-secret.js
 *
 * 覆盖：生产缺省拒绝退出 / 开发缺省回退 / 长度校验（生产拒绝退出、开发仅告警）/
 *      空串与超长输入 / 注入 exit 与 logger 的行为。
 */

import { describe, it, expect, vi } from 'vitest'
import jwtSecretModule from '../../server/lib/jwt-secret.js'

const { getJWTSecret, MIN_SECRET_LENGTH, DEV_FALLBACK_SECRET } = jwtSecretModule

function makeLogger() {
  return {
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }
}

describe('T957 getJWTSecret — 常量导出', () => {
  it('MIN_SECRET_LENGTH 为 64', () => {
    expect(MIN_SECRET_LENGTH).toBe(64)
  })

  it('DEV_FALLBACK_SECRET 是非空字符串且不含真实业务语义', () => {
    expect(typeof DEV_FALLBACK_SECRET).toBe('string')
    expect(DEV_FALLBACK_SECRET.length).toBeGreaterThan(0)
    expect(DEV_FALLBACK_SECRET).toContain('dev-only')
  })
})

describe('T957 getJWTSecret — 生产环境缺省 secret', () => {
  it('生产 + 缺省 → logger.error 两次并 exit(1)', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const result = getJWTSecret({ env: { NODE_ENV: 'production' }, exit, logger })
    expect(exit).toHaveBeenCalledWith(1)
    expect(logger.error).toHaveBeenCalledTimes(2)
    expect(logger.error.mock.calls[0][0]).toContain('[FATAL]')
    expect(logger.error.mock.calls[1][0]).toContain('Generate a secure key')
    expect(result).toBeUndefined()
  })

  it('生产 + 缺省 → 不打 warn（只打 error）', () => {
    const logger = makeLogger()
    getJWTSecret({ env: { NODE_ENV: 'production' }, exit: vi.fn(), logger })
    expect(logger.warn).not.toHaveBeenCalled()
  })
})

describe('T957 getJWTSecret — 非生产环境缺省 secret', () => {
  it('开发 + 缺省 → warn 并返回 DEV_FALLBACK_SECRET', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const result = getJWTSecret({ env: { NODE_ENV: 'development' }, exit, logger })
    expect(result).toBe(DEV_FALLBACK_SECRET)
    expect(exit).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0][0]).toContain('[WARN]')
    expect(logger.warn.mock.calls[0][0]).toContain('DO NOT use in production')
  })

  it('NODE_ENV 完全缺省（undefined）时也走开发回退', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const result = getJWTSecret({ env: {}, exit, logger })
    expect(result).toBe(DEV_FALLBACK_SECRET)
    expect(exit).not.toHaveBeenCalled()
  })

  it('NODE_ENV=production 之外的值（如 staging）视为非生产', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const result = getJWTSecret({ env: { NODE_ENV: 'staging' }, exit, logger })
    expect(result).toBe(DEV_FALLBACK_SECRET)
    expect(exit).not.toHaveBeenCalled()
  })
})

describe('T957 getJWTSecret — secret 过短', () => {
  it('生产 + 过短 → error 并 exit(1)，返回 undefined', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const short = 'a'.repeat(MIN_SECRET_LENGTH - 1)
    const result = getJWTSecret({
      env: { NODE_ENV: 'production', JWT_SECRET: short },
      exit,
      logger,
    })
    expect(exit).toHaveBeenCalledWith(1)
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.error.mock.calls[0][0]).toContain('[ERROR]')
    expect(logger.error.mock.calls[0][0]).toContain(String(MIN_SECRET_LENGTH - 1))
    expect(result).toBeUndefined()
  })

  it('非生产 + 过短 → 仅 warn，不 exit，仍返回原 secret', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const short = 'b'.repeat(10)
    const result = getJWTSecret({
      env: { NODE_ENV: 'development', JWT_SECRET: short },
      exit,
      logger,
    })
    expect(result).toBe(short)
    expect(exit).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0][0]).toContain('[WARN]')
  })

  it('恰好等于 MIN_SECRET_LENGTH 时不告警也不退出', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const exact = 'c'.repeat(MIN_SECRET_LENGTH)
    const result = getJWTSecret({
      env: { NODE_ENV: 'production', JWT_SECRET: exact },
      exit,
      logger,
    })
    expect(result).toBe(exact)
    expect(exit).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })
})

describe('T957 getJWTSecret — 边界输入', () => {
  it('空字符串 secret 被当作缺省处理（生产退出 / 开发回退）', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const result = getJWTSecret({
      env: { NODE_ENV: 'production', JWT_SECRET: '' },
      exit,
      logger,
    })
    expect(exit).toHaveBeenCalledWith(1)
    expect(result).toBeUndefined()
  })

  it('空字符串 secret 在开发环境返回 DEV_FALLBACK_SECRET', () => {
    const logger = makeLogger()
    const result = getJWTSecret({ env: { NODE_ENV: 'development', JWT_SECRET: '' }, exit: vi.fn(), logger })
    expect(result).toBe(DEV_FALLBACK_SECRET)
  })

  it('超长 secret 原样返回，不截断', () => {
    const logger = makeLogger()
    const long = 'x'.repeat(100000)
    const result = getJWTSecret({ env: { NODE_ENV: 'production', JWT_SECRET: long }, exit: vi.fn(), logger })
    expect(result).toBe(long)
    expect(result.length).toBe(100000)
  })

  it('超长 secret 在非生产环境不告警', () => {
    const logger = makeLogger()
    const long = 'x'.repeat(5000)
    getJWTSecret({ env: { NODE_ENV: 'development', JWT_SECRET: long }, exit: vi.fn(), logger })
    expect(logger.warn).not.toHaveBeenCalled()
  })
})

describe('T957 getJWTSecret — 依赖注入默认行为', () => {
  it('不传 options 时不抛错（走默认 env / exit / logger）', () => {
    const original = process.env.JWT_SECRET
    const originalNodeEnv = process.env.NODE_ENV
    process.env.JWT_SECRET = 'z'.repeat(80)
    process.env.NODE_ENV = 'development'
    try {
      const result = getJWTSecret()
      expect(result).toBe('z'.repeat(80))
    } finally {
      if (original === undefined) delete process.env.JWT_SECRET
      else process.env.JWT_SECRET = original
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = originalNodeEnv
    }
  })

  it('注入的 exit 不会真的终止进程（返回 undefined 而非抛错）', () => {
    const logger = makeLogger()
    const exit = vi.fn()
    const result = getJWTSecret({ env: { NODE_ENV: 'production' }, exit, logger })
    expect(result).toBeUndefined()
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('logger 缺少 warn 方法时不抛错（只打 error）', () => {
    const logger = { error: vi.fn() }
    const exit = vi.fn()
    expect(() =>
      getJWTSecret({ env: { NODE_ENV: 'production' }, exit, logger })
    ).not.toThrow()
    expect(exit).toHaveBeenCalledWith(1)
  })
})
