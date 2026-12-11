/**
 * T864 — src/lib/agents/scheduler/config/environment.ts
 *
 * 纯配置模块：只读 process.env，无副作用（除 console.warn）。
 * 三份常量在模块求值时读取 process.env，因此涉及 env 变量的断言用
 * vi.resetModules() + 动态 import 重新求值模块；其余用静态 import。
 *
 * 铁律：不改被测源码；断言与源码现状一致（现状 quirks 见各 it 注释）。
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  developmentConfig,
  testingConfig,
  productionConfig,
  getEnvironmentConfig,
  validateEnvironment,
  DEFAULT_TEST_PORT,
  default as defaultExport,
  type Environment,
} from '../environment'

// ---------------------------------------------------------------------------
// 环境复位：所有 process.env 改动必须用 stubEnv，并在每例后 unstub。
// ---------------------------------------------------------------------------
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

/** 重新求值被测模块（用于读取模块顶层的 process.env 快照） */
async function freshModule() {
  vi.resetModules()
  return await import('../environment')
}

describe('T864 developmentConfig 常量', () => {
  it('env 为 development', () => {
    expect(developmentConfig.env).toBe('development')
  })

  it('debug=true / scheduleInterval=60000 / maxConcurrency=2 / taskTimeout=1800000', () => {
    expect(developmentConfig.debug).toBe(true)
    expect(developmentConfig.scheduleInterval).toBe(60000)
    expect(developmentConfig.maxConcurrency).toBe(2)
    expect(developmentConfig.taskTimeout).toBe(1800000)
  })

  it('database.poolSize=5', () => {
    expect(developmentConfig.database.poolSize).toBe(5)
  })

  it('redis.enabled=false 且 prefix=scheduler:dev: 且无 url', () => {
    expect(developmentConfig.redis.enabled).toBe(false)
    expect(developmentConfig.redis.prefix).toBe('scheduler:dev:')
    expect(developmentConfig.redis.url).toBeUndefined()
  })

  it('api.port=3001 / rateLimit=1000 / corsOrigins 为两个本地地址', () => {
    expect(developmentConfig.api.port).toBe(3001)
    expect(developmentConfig.api.rateLimit).toBe(1000)
    expect(developmentConfig.api.corsOrigins).toEqual([
      'http://localhost:3000',
      'http://localhost:5173',
    ])
  })

  it('monitoring.enabled=true / logLevel=debug / 无 metricsPort', () => {
    expect(developmentConfig.monitoring.enabled).toBe(true)
    expect(developmentConfig.monitoring.logLevel).toBe('debug')
    expect(developmentConfig.monitoring.metricsPort).toBeUndefined()
  })
})

describe('T864 testingConfig 常量', () => {
  it('env 为 testing', () => {
    expect(testingConfig.env).toBe('testing')
  })

  it('debug=true / scheduleInterval=10000 / maxConcurrency=3 / taskTimeout=600000', () => {
    expect(testingConfig.debug).toBe(true)
    expect(testingConfig.scheduleInterval).toBe(10000)
    expect(testingConfig.maxConcurrency).toBe(3)
    expect(testingConfig.taskTimeout).toBe(600000)
  })

  it('database.poolSize=3', () => {
    expect(testingConfig.database.poolSize).toBe(3)
  })

  it('redis.enabled=false 且 prefix=scheduler:test: 且无 url', () => {
    expect(testingConfig.redis.enabled).toBe(false)
    expect(testingConfig.redis.prefix).toBe('scheduler:test:')
    expect(testingConfig.redis.url).toBeUndefined()
  })

  it('api.port=3002（SCHEDULER_TEST_PORT 未设时缺省）/ rateLimit=5000 / corsOrigins=[\'*\']', () => {
    expect(testingConfig.api.port).toBe(3002)
    expect(testingConfig.api.rateLimit).toBe(5000)
    expect(testingConfig.api.corsOrigins).toEqual(['*'])
  })

  it('monitoring.enabled=false / logLevel=info / 无 metricsPort', () => {
    expect(testingConfig.monitoring.enabled).toBe(false)
    expect(testingConfig.monitoring.logLevel).toBe('info')
    expect(testingConfig.monitoring.metricsPort).toBeUndefined()
  })
})

describe('T864 productionConfig 常量', () => {
  it('env 为 production', () => {
    expect(productionConfig.env).toBe('production')
  })

  it('debug=false / scheduleInterval=30000 / maxConcurrency=5 / taskTimeout=3600000', () => {
    expect(productionConfig.debug).toBe(false)
    expect(productionConfig.scheduleInterval).toBe(30000)
    expect(productionConfig.maxConcurrency).toBe(5)
    expect(productionConfig.taskTimeout).toBe(3600000)
  })

  it('database.poolSize=20', () => {
    expect(productionConfig.database.poolSize).toBe(20)
  })

  it('redis.enabled=true / prefix=scheduler:prod:', () => {
    expect(productionConfig.redis.enabled).toBe(true)
    expect(productionConfig.redis.prefix).toBe('scheduler:prod:')
  })

  it('api.rateLimit=100', () => {
    expect(productionConfig.api.rateLimit).toBe(100)
  })

  it('monitoring.enabled=true / metricsPort=9090 / logLevel=info', () => {
    expect(productionConfig.monitoring.enabled).toBe(true)
    expect(productionConfig.monitoring.metricsPort).toBe(9090)
    expect(productionConfig.monitoring.logLevel).toBe('info')
  })
})

describe('T864 三份常量的 env 依赖默认值（模块重新求值）', () => {
  it('DATABASE_URL 未设时三份 config 使用各自默认库名', async () => {
    vi.stubEnv('DATABASE_URL', undefined)
    const mod = await freshModule()
    expect(mod.developmentConfig.database.url).toBe(
      'postgresql://localhost:5432/agent_scheduler_dev'
    )
    expect(mod.testingConfig.database.url).toBe(
      'postgresql://localhost:5432/agent_scheduler_test'
    )
    expect(mod.productionConfig.database.url).toBe(
      'postgresql://localhost:5432/agent_scheduler_prod'
    )
  })

  it('DATABASE_URL 已设时三份 config 的 database.url 均取该值', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://db.example:5432/custom')
    const mod = await freshModule()
    expect(mod.developmentConfig.database.url).toBe('postgresql://db.example:5432/custom')
    expect(mod.testingConfig.database.url).toBe('postgresql://db.example:5432/custom')
    expect(mod.productionConfig.database.url).toBe('postgresql://db.example:5432/custom')
  })

  it('REDIS_URL 未设时 production redis.url 回落到 redis://localhost:6379', async () => {
    vi.stubEnv('REDIS_URL', undefined)
    const mod = await freshModule()
    expect(mod.productionConfig.redis.url).toBe('redis://localhost:6379')
  })

  it('REDIS_URL 已设时 production redis.url 取该值', async () => {
    vi.stubEnv('REDIS_URL', 'redis://cache.example:6380')
    const mod = await freshModule()
    expect(mod.productionConfig.redis.url).toBe('redis://cache.example:6380')
  })

  it('PORT 未设时 production api.port=3000', async () => {
    vi.stubEnv('PORT', undefined)
    const mod = await freshModule()
    expect(mod.productionConfig.api.port).toBe(3000)
  })

  it('PORT 已设时 production api.port 取该数值', async () => {
    vi.stubEnv('PORT', '8080')
    const mod = await freshModule()
    expect(mod.productionConfig.api.port).toBe(8080)
  })

  it('PORT 为非数值字符串时 parseInt 得 NaN（锁定源码现状，非数字不校验）', async () => {
    vi.stubEnv('PORT', 'not-a-number')
    const mod = await freshModule()
    expect(mod.productionConfig.api.port).toBeNaN()
  })

  it('CORS_ORIGINS 未设时 production corsOrigins 默认 [\'https://7zi.com\']', async () => {
    vi.stubEnv('CORS_ORIGINS', undefined)
    const mod = await freshModule()
    expect(mod.productionConfig.api.corsOrigins).toEqual(['https://7zi.com'])
  })

  it('CORS_ORIGINS 以逗号分隔时被 split 成数组', async () => {
    vi.stubEnv('CORS_ORIGINS', 'https://a.com,https://b.com')
    const mod = await freshModule()
    expect(mod.productionConfig.api.corsOrigins).toEqual(['https://a.com', 'https://b.com'])
  })

  it('CORS_ORIGINS 为单个值时 split 结果为单元素数组', async () => {
    vi.stubEnv('CORS_ORIGINS', 'https://only.com')
    const mod = await freshModule()
    expect(mod.productionConfig.api.corsOrigins).toEqual(['https://only.com'])
  })
})

describe('T864 testingConfig.api.port 的 SCHEDULER_TEST_PORT 解析（模块重新求值）', () => {
  it('SCHEDULER_TEST_PORT 未设时 port 缺省 3002', async () => {
    vi.stubEnv('SCHEDULER_TEST_PORT', undefined)
    const mod = await freshModule()
    expect(mod.testingConfig.api.port).toBe(3002)
    expect(mod.DEFAULT_TEST_PORT).toBe(3002)
  })

  it('SCHEDULER_TEST_PORT 合法数值时 port 取该值', async () => {
    vi.stubEnv('SCHEDULER_TEST_PORT', '3102')
    const mod = await freshModule()
    expect(mod.testingConfig.api.port).toBe(3102)
  })

  it('SCHEDULER_TEST_PORT 为边界值 1 / 65535 时原样采用', async () => {
    vi.stubEnv('SCHEDULER_TEST_PORT', '1')
    expect((await freshModule()).testingConfig.api.port).toBe(1)
    vi.stubEnv('SCHEDULER_TEST_PORT', '65535')
    expect((await freshModule()).testingConfig.api.port).toBe(65535)
  })

  it('SCHEDULER_TEST_PORT 为非数字字符串时回退 3002', async () => {
    vi.stubEnv('SCHEDULER_TEST_PORT', 'not-a-number')
    const mod = await freshModule()
    expect(mod.testingConfig.api.port).toBe(3002)
  })

  it('SCHEDULER_TEST_PORT 越界（0 / 65536 / 负数）时回退 3002', async () => {
    for (const raw of ['0', '65536', '-1']) {
      vi.stubEnv('SCHEDULER_TEST_PORT', raw)
      expect((await freshModule()).testingConfig.api.port).toBe(3002)
    }
  })

  it('SCHEDULER_TEST_PORT 为空字符串 / 小数时回退 3002', async () => {
    vi.stubEnv('SCHEDULER_TEST_PORT', '')
    expect((await freshModule()).testingConfig.api.port).toBe(3002)
    vi.stubEnv('SCHEDULER_TEST_PORT', '3002.5')
    expect((await freshModule()).testingConfig.api.port).toBe(3002)
  })

  it('DEFAULT_TEST_PORT 常量为 3002 且静态 import 的 testingConfig.port 受其约束', () => {
    expect(DEFAULT_TEST_PORT).toBe(3002)
    expect(testingConfig.api.port).toBe(DEFAULT_TEST_PORT)
  })
})

describe('T864 getEnvironmentConfig 显式传参', () => {
  const cases: Array<[Environment, 'developmentConfig' | 'testingConfig' | 'productionConfig']> = [
    ['development', 'developmentConfig'],
    ['testing', 'testingConfig'],
    ['production', 'productionConfig'],
  ]

  it.each(cases)('传 %s 返回对应常量（引用相等）', (env, key) => {
    const expected =
      key === 'developmentConfig'
        ? developmentConfig
        : key === 'testingConfig'
          ? testingConfig
          : productionConfig
    expect(getEnvironmentConfig(env)).toBe(expected)
  })

  it('传 development 时 NODE_ENV=production 也不影响（显式参数优先）', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(getEnvironmentConfig('development')).toBe(developmentConfig)
  })

  it('传 testing 时 NODE_ENV=development 也不影响（显式参数优先）', () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect(getEnvironmentConfig('testing')).toBe(testingConfig)
  })

  it('返回对象的 env 字段与入参一致', () => {
    expect(getEnvironmentConfig('production').env).toBe('production')
    expect(getEnvironmentConfig('testing').env).toBe('testing')
    expect(getEnvironmentConfig('development').env).toBe('development')
  })
})

describe('T864 getEnvironmentConfig 按 NODE_ENV 解析', () => {
  const cases: Array<[string, 'developmentConfig' | 'testingConfig' | 'productionConfig']> = [
    ['development', 'developmentConfig'],
    ['testing', 'testingConfig'],
    ['production', 'productionConfig'],
  ]

  it.each(cases)('NODE_ENV=%s 时不传参返回对应常量', (nodeEnv, key) => {
    vi.stubEnv('NODE_ENV', nodeEnv)
    const expected =
      key === 'developmentConfig'
        ? developmentConfig
        : key === 'testingConfig'
          ? testingConfig
          : productionConfig
    expect(getEnvironmentConfig()).toBe(expected)
  })

  it('NODE_ENV 未定义时回落到 developmentConfig', () => {
    vi.stubEnv('NODE_ENV', undefined)
    expect(getEnvironmentConfig()).toBe(developmentConfig)
  })

  it('NODE_ENV 为未知值 staging 时回落到 developmentConfig 并调用 console.warn', () => {
    vi.stubEnv('NODE_ENV', 'staging')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(getEnvironmentConfig()).toBe(developmentConfig)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('Unknown environment: staging, falling back to development')
  })

  it('NODE_ENV 未知时不抛错', () => {
    vi.stubEnv('NODE_ENV', 'staging')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => getEnvironmentConfig()).not.toThrow()
    warn.mockRestore()
  })

  it('NODE_ENV 为空字符串时 falsy → 回落 developmentConfig', () => {
    vi.stubEnv('NODE_ENV', '')
    expect(getEnvironmentConfig()).toBe(developmentConfig)
  })
})

describe('T864 validateEnvironment', () => {
  it('DATABASE_URL 存在时 valid=true 且 missing 为空', () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/x')
    vi.stubEnv('NODE_ENV', 'development')
    const result = validateEnvironment()
    expect(result.valid).toBe(true)
    expect(result.missing).toEqual([])
  })

  it('DATABASE_URL 缺失时 valid=false 且 missing 含 DATABASE_URL', () => {
    vi.stubEnv('DATABASE_URL', undefined)
    vi.stubEnv('NODE_ENV', 'development')
    const result = validateEnvironment()
    expect(result.valid).toBe(false)
    expect(result.missing).toEqual(['DATABASE_URL'])
  })

  it('DATABASE_URL 为空字符串时视为缺失', () => {
    vi.stubEnv('DATABASE_URL', '')
    vi.stubEnv('NODE_ENV', 'development')
    const result = validateEnvironment()
    expect(result.valid).toBe(false)
    expect(result.missing).toContain('DATABASE_URL')
  })

  it('非 production 下不校验 REDIS_URL / CORS_ORIGINS', () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/x')
    vi.stubEnv('NODE_ENV', 'testing')
    vi.stubEnv('REDIS_URL', undefined)
    vi.stubEnv('CORS_ORIGINS', undefined)
    const result = validateEnvironment()
    expect(result.valid).toBe(true)
    expect(result.missing).toEqual([])
  })

  it('production 下三项齐全 → valid=true', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/x')
    vi.stubEnv('REDIS_URL', 'redis://localhost:6379')
    vi.stubEnv('CORS_ORIGINS', 'https://7zi.com')
    const result = validateEnvironment()
    expect(result.valid).toBe(true)
    expect(result.missing).toEqual([])
  })

  it('production 下缺 REDIS_URL → invalid 且 missing 精确为 [REDIS_URL]', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/x')
    vi.stubEnv('REDIS_URL', undefined)
    vi.stubEnv('CORS_ORIGINS', 'https://7zi.com')
    const result = validateEnvironment()
    expect(result.valid).toBe(false)
    expect(result.missing).toEqual(['REDIS_URL'])
  })

  it('production 下缺 CORS_ORIGINS → invalid 且 missing 精确为 [CORS_ORIGINS]', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/x')
    vi.stubEnv('REDIS_URL', 'redis://localhost:6379')
    vi.stubEnv('CORS_ORIGINS', undefined)
    const result = validateEnvironment()
    expect(result.valid).toBe(false)
    expect(result.missing).toEqual(['CORS_ORIGINS'])
  })

  it('production 下 REDIS_URL 与 CORS_ORIGINS 都缺 → missing 含且仅含这两项', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/x')
    vi.stubEnv('REDIS_URL', undefined)
    vi.stubEnv('CORS_ORIGINS', undefined)
    const result = validateEnvironment()
    expect(result.valid).toBe(false)
    expect(result.missing).toEqual(['REDIS_URL', 'CORS_ORIGINS'])
  })

  it('production 下 DATABASE_URL 也缺 → missing 精确为三项', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DATABASE_URL', undefined)
    vi.stubEnv('REDIS_URL', undefined)
    vi.stubEnv('CORS_ORIGINS', undefined)
    const result = validateEnvironment()
    expect(result.valid).toBe(false)
    expect(result.missing).toEqual(['DATABASE_URL', 'REDIS_URL', 'CORS_ORIGINS'])
  })
})

describe('T864 模块导出形态', () => {
  it('default 导出即 getEnvironmentConfig', () => {
    expect(defaultExport).toBe(getEnvironmentConfig)
  })

  it('default 导出可按显式 env 返回对应常量', () => {
    expect(defaultExport('testing')).toBe(testingConfig)
  })

  it('默认导出与具名导出行为一致', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(defaultExport()).toBe(getEnvironmentConfig())
  })
})
