/**
 * rate-limit/config.ts 单元测试（R253 测试补强）
 *
 * 被测模块：src/lib/rate-limit/config.ts —— RateLimitPresets 预设表、RouteRateLimits
 * 路由映射、getRateLimitForPath（精确匹配 / 动态段模式匹配 / 默认回落）。
 * 说明：此前零覆盖（src/lib/rate-limit/ 下仅 limiter.test.ts 与 memory-storage.test.ts，
 * 未覆盖 config 模块）。纯函数 + 确定性输出、无 IO，可完全离线测。
 */
import { describe, it, expect } from 'vitest'
import { RateLimitPresets, RouteRateLimits, getRateLimitForPath } from '../config'

describe('RateLimitPresets 预设表', () => {
  it('包含全部 7 个预设', () => {
    expect(Object.keys(RateLimitPresets).sort()).toEqual(
      ['api', 'auth', 'default', 'passwordReset', 'permissive', 'registration', 'strict'].sort()
    )
  })

  it.each([
    ['default', 60 * 1000, 100],
    ['strict', 60 * 1000, 5],
    ['auth', 60 * 1000, 5],
    ['registration', 60 * 60 * 1000, 3],
    ['passwordReset', 60 * 60 * 1000, 3],
    ['api', 60 * 60 * 1000, 1000],
    ['permissive', 60 * 1000, 1000],
  ] as const)('%s → windowMs %i, maxRequests %i', (preset, windowMs, maxRequests) => {
    expect(RateLimitPresets[preset].windowMs).toBe(windowMs)
    expect(RateLimitPresets[preset].maxRequests).toBe(maxRequests)
  })

  it('所有预设均为内存存储（useRedis=false）且窗口/上限为正数', () => {
    for (const preset of Object.values(RateLimitPresets)) {
      expect(preset.useRedis).toBe(false)
      expect(preset.windowMs).toBeGreaterThan(0)
      expect(preset.maxRequests).toBeGreaterThan(0)
    }
  })

  it('严格档（strict）比默认档更严：同窗口下上限更小', () => {
    expect(RateLimitPresets.strict.maxRequests).toBeLessThan(RateLimitPresets.default.maxRequests)
  })
})

describe('RouteRateLimits 路由映射', () => {
  it('映射值均为已存在的预设名', () => {
    for (const presetName of Object.values(RouteRateLimits)) {
      expect(RateLimitPresets).toHaveProperty(presetName)
    }
  })

  it('认证端点映射到严格档', () => {
    expect(RouteRateLimits['/api/auth/login']).toBe('auth')
    expect(RouteRateLimits['/api/auth/register']).toBe('registration')
    expect(RouteRateLimits['/api/auth/forgot-password']).toBe('passwordReset')
    expect(RouteRateLimits['/api/auth/reset-password']).toBe('passwordReset')
  })

  it('通知端点映射到宽松档，MCP 映射到 api 档', () => {
    expect(RouteRateLimits['/api/notifications']).toBe('permissive')
    expect(RouteRateLimits['/api/notifications/[id]']).toBe('permissive')
    expect(RouteRateLimits['/api/mcp/rpc']).toBe('api')
  })
})

describe('getRateLimitForPath — 精确匹配', () => {
  it.each([
    ['/api/auth/login', 'auth'],
    ['/api/auth/register', 'registration'],
    ['/api/auth/logout', 'auth'],
    ['/api/auth/refresh', 'auth'],
    ['/api/auth/forgot-password', 'passwordReset'],
    ['/api/auth/reset-password', 'passwordReset'],
    ['/api/users', 'default'],
    ['/api/projects', 'default'],
    ['/api/notifications', 'permissive'],
    ['/api/mcp/rpc', 'api'],
  ] as const)('%s → 预设 %s（同引用）', (pathname, preset) => {
    expect(getRateLimitForPath(pathname)).toBe(RateLimitPresets[preset])
  })
})

describe('getRateLimitForPath — 动态路由段模式匹配', () => {
  it('单段动态 id 命中对应预设', () => {
    expect(getRateLimitForPath('/api/users/123')).toBe(RateLimitPresets.default)
    expect(getRateLimitForPath('/api/projects/abc-def')).toBe(RateLimitPresets.default)
    expect(getRateLimitForPath('/api/notifications/42')).toBe(RateLimitPresets.permissive)
  })

  it('动态段值可为任意无斜杠字符串', () => {
    expect(getRateLimitForPath('/api/users/me')).toBe(RateLimitPresets.default)
    expect(getRateLimitForPath('/api/users/a.b_c-1')).toBe(RateLimitPresets.default)
  })
})

describe('getRateLimitForPath — 默认回落与边界', () => {
  it('未映射路径回落 default 预设', () => {
    expect(getRateLimitForPath('/api/unknown')).toBe(RateLimitPresets.default)
    expect(getRateLimitForPath('/')).toBe(RateLimitPresets.default)
    expect(getRateLimitForPath('')).toBe(RateLimitPresets.default)
  })

  it('现状回归（疑似缺陷）：多段路径不被单段 [id] 模式匹配，回落 default', () => {
    // [id] 被替换为 [^/]+，仅匹配一段；两段路径不应命中 /api/users/[id]。
    // 此处恰好与默认档同值（default），故结果与回落一致 —— 仅断言现状行为。
    expect(getRateLimitForPath('/api/users/123/posts')).toBe(RateLimitPresets.default)
  })

  it('现状回归（疑似缺陷）：尾部斜杠不命中动态模式，回落 default', () => {
    // 正则 ^...$ 锚定，尾斜杠导致失配；通知路径本应 permissive。
    // 现状：返回 default 预设。若后续修复尾斜杠归一化，本断言需同步更新。
    expect(getRateLimitForPath('/api/notifications/')).toBe(RateLimitPresets.default)
    expect(getRateLimitForPath('/api/notifications/42/')).toBe(RateLimitPresets.default)
  })

  it('现状回归（疑似缺陷）：空动态段（双斜杠）不匹配，回落 default', () => {
    expect(getRateLimitForPath('/api/users//posts')).toBe(RateLimitPresets.default)
  })

  it('预设对象引用稳定：两次查询返回同一对象引用', () => {
    const first = getRateLimitForPath('/api/auth/login')
    expect(getRateLimitForPath('/api/auth/login')).toBe(first)
    expect(getRateLimitForPath('/unknown')).toBe(RateLimitPresets.default)
  })
})
