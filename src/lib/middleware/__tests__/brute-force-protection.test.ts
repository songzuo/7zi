/**
 * 暴力破解防护回归测试（T613）
 *
 * 覆盖 src/lib/middleware/brute-force-protection.ts：
 * - checkBruteForceProtection / recordFailedAttempt / clearFailedAttempts
 * - 锁定阈值（默认 5 次）、CAPTCHA 阈值（3 次）
 * - 指数退避锁定时长、attemptWindow 过期重置
 * - trackByAccount=true 时按账号隔离计数
 * - withBruteForceProtection 429 响应与 Retry-After / X-Auth-* 头
 * - getBruteForceStats / cleanupExpiredEntries
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

import {
  checkBruteForceProtection,
  recordFailedAttempt,
  clearFailedAttempts,
  getBruteForceStatus,
  getBruteForceStats,
  cleanupExpiredEntries,
  withBruteForceProtection,
  type BruteForceConfig,
} from '../brute-force-protection'

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    api: vi.fn(),
  },
}))

const CFG: BruteForceConfig = {
  maxAttempts: 5,
  baseLockoutDuration: 5 * 60 * 1000,
  attemptWindow: 15 * 60 * 1000,
  captchaThreshold: 3,
  trackByAccount: true,
}

let ipSeq = 0
function req(ip: string, path = '/api/auth/login'): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'x-forwarded-for': ip },
  } as never)
}

function freshReq(path = '/api/auth/login'): { request: NextRequest; ip: string } {
  ipSeq += 1
  const ip = `10.99.${ipSeq}.1`
  return { request: req(ip, path), ip }
}

beforeEach(() => {
  cleanupExpiredEntries()
})

describe('checkBruteForceProtection / recordFailedAttempt', () => {
  it('无失败记录时未锁定、无需验证码', () => {
    const { request } = freshReq()
    const check = checkBruteForceProtection(request, CFG, 'u1@example.com')
    expect(check.blocked).toBe(false)
    expect(check.attempt).toBeNull()
    expect(check.requireCaptcha).toBe(false)
  })

  it('captchaThreshold 达到后 check.requireCaptcha=true', () => {
    const { request } = freshReq()
    recordFailedAttempt(request, CFG, 'u2@example.com')
    recordFailedAttempt(request, CFG, 'u2@example.com')
    expect(checkBruteForceProtection(request, CFG, 'u2@example.com').requireCaptcha).toBe(false)
    recordFailedAttempt(request, CFG, 'u2@example.com')
    expect(checkBruteForceProtection(request, CFG, 'u2@example.com').requireCaptcha).toBe(true)
  })

  it('达到 maxAttempts 时 recordFailedAttempt 返回 blocked 且 check 锁定', () => {
    const { request } = freshReq()
    let last: ReturnType<typeof recordFailedAttempt> | undefined
    for (let i = 0; i < 5; i++) {
      last = recordFailedAttempt(request, CFG, 'u3@example.com')
    }
    expect(last?.blocked).toBe(true)
    expect(last?.attemptCount).toBe(5)

    const check = checkBruteForceProtection(request, CFG, 'u3@example.com')
    expect(check.blocked).toBe(true)
    expect(check.reason).toMatch(/locked/i)
    expect(check.retryAfter).toBeGreaterThan(0)
    expect(check.requireCaptcha).toBe(true)
  })

  it('count 未达 maxAttempts 时 recordFailedAttempt 不锁定', () => {
    const { request } = freshReq()
    const r = recordFailedAttempt(request, CFG, 'u4@example.com')
    expect(r.blocked).toBe(false)
    expect(r.attemptCount).toBe(1)
  })

  it('trackByAccount=true 时不同账号计数隔离', () => {
    const { request } = freshReq()
    for (let i = 0; i < 5; i++) {
      recordFailedAttempt(request, CFG, 'victim@example.com')
    }
    expect(checkBruteForceProtection(request, CFG, 'victim@example.com').blocked).toBe(true)

    // 同一 IP、不同账号 → 独立计数，不被牵连
    const other = checkBruteForceProtection(request, CFG, 'innocent@example.com')
    expect(other.blocked).toBe(false)
    expect(other.requireCaptcha).toBe(false)
  })

  it('trackByAccount=false 时按 IP 计数（不区分账号）', () => {
    const { request } = freshReq()
    const cfg: BruteForceConfig = { ...CFG, trackByAccount: false }
    for (let i = 0; i < 5; i++) {
      recordFailedAttempt(request, cfg, `someone${i}@example.com`)
    }
    const check = checkBruteForceProtection(request, cfg, 'anyone@example.com')
    expect(check.blocked).toBe(true)
  })

  it('attemptWindow 过期后 check 重置计数', () => {
    const { request } = freshReq()
    vi.useFakeTimers()
    try {
      const now = Date.now()
      vi.setSystemTime(now)
      recordFailedAttempt(request, CFG, 'u5@example.com')
      expect(checkBruteForceProtection(request, CFG, 'u5@example.com').attempt?.count).toBe(1)
      vi.setSystemTime(now + CFG.attemptWindow + 1000)
      const check = checkBruteForceProtection(request, CFG, 'u5@example.com')
      expect(check.blocked).toBe(false)
      expect(check.attempt).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('指数退避：lockout 时长随 count 递增', () => {
    const { request } = freshReq()
    const cfg: BruteForceConfig = {
      maxAttempts: 2,
      baseLockoutDuration: 1000,
      attemptWindow: 60_000,
      captchaThreshold: 1,
      trackByAccount: true,
    }
    recordFailedAttempt(request, cfg, 'u6@example.com')
    const second = recordFailedAttempt(request, cfg, 'u6@example.com')
    expect(second.blocked).toBe(true)
    // count=2 → 2^(2-1) * 1000 = 2000ms
    expect(second.retryAfter).toBe(2)
  })

  it('clearFailedAttempts 清除后 check 恢复干净', () => {
    const { request } = freshReq()
    recordFailedAttempt(request, CFG, 'u7@example.com')
    clearFailedAttempts(request, CFG, 'u7@example.com')
    const check = checkBruteForceProtection(request, CFG, 'u7@example.com')
    expect(check.attempt).toBeNull()
    expect(check.blocked).toBe(false)
  })
})

describe('getBruteForceStatus / getBruteForceStats', () => {
  it('status 返回 remainingAttempts = maxAttempts - count', () => {
    const { request } = freshReq()
    recordFailedAttempt(request, CFG, 'u8@example.com')
    recordFailedAttempt(request, CFG, 'u8@example.com')
    const status = getBruteForceStatus(request, CFG, 'u8@example.com')
    expect(status.attemptCount).toBe(2)
    expect(status.remainingAttempts).toBe(3)
    expect(status.lockedUntil).toBeNull()
  })

  it('无记录时 status 为满额剩余', () => {
    const { request } = freshReq()
    const status = getBruteForceStatus(request, CFG, 'nobody@example.com')
    expect(status).toEqual({
      attemptCount: 0,
      remainingAttempts: CFG.maxAttempts,
      lockedUntil: null,
      requireCaptcha: false,
    })
  })

  it('stats 统计总条目与锁定数、按路径分组', () => {
    const { request } = freshReq('/api/auth/login')
    for (let i = 0; i < 5; i++) {
      recordFailedAttempt(request, CFG, 'stat@example.com')
    }
    const stats = getBruteForceStats()
    expect(stats.lockedCount).toBeGreaterThanOrEqual(1)
    expect(stats.entriesByPath['/api/auth/login']).toBeGreaterThanOrEqual(1)
  })

  it('cleanupExpiredEntries 不删除窗口内的条目', () => {
    const { request } = freshReq()
    recordFailedAttempt(request, CFG, 'fresh@example.com')
    const before = getBruteForceStats().totalTracked
    cleanupExpiredEntries()
    const after = getBruteForceStats().totalTracked
    expect(after).toBe(before)
  })
})

describe('withBruteForceProtection', () => {
  const failHandler = async () =>
    NextResponse.json({ success: false, error: { type: 'UNAUTHORIZED' } }, { status: 401 })
  const okHandler = async () => NextResponse.json({ success: true }, { status: 200 })

  it('成功响应（2xx）透传并带 X-Auth-Attempts-Remaining 头', async () => {
    const { request } = freshReq()
    const wrapped = withBruteForceProtection(okHandler, CFG)
    const res = await wrapped(request)
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Auth-Attempts-Remaining')).toBe(String(CFG.maxAttempts))
    expect(res.headers.get('X-Auth-Require-Captcha')).toBe('false')
  })

  it('失败响应累计计数：状态头递减', async () => {
    const { request } = freshReq()
    const wrapped = withBruteForceProtection(failHandler, CFG)
    const res = await wrapped(request)
    expect(res.status).toBe(401)
    expect(res.headers.get('X-Auth-Attempts-Remaining')).toBe(String(CFG.maxAttempts - 1))
  })

  it('达到 maxAttempts 的失败 → 429 且带 Retry-After 与 X-RateLimit 头', async () => {
    const { request } = freshReq()
    const wrapped = withBruteForceProtection(failHandler, {
      maxAttempts: 2,
      baseLockoutDuration: 1000,
      attemptWindow: 60_000,
      captchaThreshold: 1,
      trackByAccount: true,
    })
    await wrapped(request) // 第 1 次失败
    const res = await wrapped(request) // 第 2 次失败触发锁定
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    expect(res.headers.get('X-RateLimit-Limit')).toBe('2')
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0')
    const body = await res.json()
    expect(body.error.type).toBe('TOO_MANY_ATTEMPTS')
  })

  it('锁定期间新请求直接 429 且 handler 不被执行', async () => {
    const { request } = freshReq()
    const cfg: BruteForceConfig = { ...CFG, trackByAccount: false }
    for (let i = 0; i < 5; i++) {
      recordFailedAttempt(request, cfg, 'locked@example.com')
    }
    const spy = vi.fn(async () => NextResponse.json({ success: true }))
    const wrapped = withBruteForceProtection(spy as never, cfg)
    const res = await wrapped(request)
    expect(res.status).toBe(429)
    expect(spy).not.toHaveBeenCalled()
    const body = await res.json()
    expect(body.error.type).toBe('TOO_MANY_ATTEMPTS')
    expect(body.error.details.lockedUntil).toBeTruthy()
  })

  it('handler 抛错 → 记录失败并返回 500', async () => {
    const { request } = freshReq()
    const wrapped = withBruteForceProtection(
      (async () => {
        throw new Error('db down')
      }) as never,
      CFG
    )
    const res = await wrapped(request)
    expect(res.status).toBe(500)
    expect(res.headers.get('X-Auth-Attempts-Remaining')).toBe(String(CFG.maxAttempts - 1))
  })

  it('成功后清除该账号失败记录（trackByAccount 时）', async () => {
    const { request } = freshReq()
    const extract = async () => 'u9@example.com'
    recordFailedAttempt(request, CFG, 'u9@example.com')
    recordFailedAttempt(request, CFG, 'u9@example.com')
    const wrapped = withBruteForceProtection(okHandler, CFG, extract)
    const res = await wrapped(request)
    expect(res.status).toBe(200)
    expect(getBruteForceStatus(request, CFG, 'u9@example.com').attemptCount).toBe(0)
  })

  it('extractIdentifier 提供的 identifier 注入 context', async () => {
    const { request } = freshReq()
    let seenIdentifier: string | undefined
    const wrapped = withBruteForceProtection(
      (async (_req: NextRequest, context: { identifier?: string }) => {
        seenIdentifier = context.identifier
        return NextResponse.json({ success: true })
      }) as never,
      CFG,
      async () => 'ext@example.com'
    )
    await wrapped(request)
    expect(seenIdentifier).toBe('ext@example.com')
  })
})
