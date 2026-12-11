/**
 * Tests for src/lib/security/websocket-security.ts (previously zero coverage)
 *
 * 真实引用生产实现；时间用 fake timers；每用例销毁单例重建，避免状态泄漏。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  getWSSecurityManager,
  destroyWSSecurityManager,
  getClientIP,
  createSecurityError,
  formatBytes,
} from '../websocket-security'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  destroyWSSecurityManager()
})

afterEach(() => {
  destroyWSSecurityManager()
  vi.useRealTimers()
})

describe('ws-security / connection limits', () => {
  it('allows connections under the per-IP limit', () => {
    const mgr = getWSSecurityManager({ maxConnectionsPerIP: 2 })
    expect(mgr.canConnect('1.1.1.1').allowed).toBe(true)
    mgr.recordConnection('1.1.1.1')
    expect(mgr.canConnect('1.1.1.1').allowed).toBe(true)
  })

  it('rejects connections at the per-IP limit with a reason', () => {
    const mgr = getWSSecurityManager({ maxConnectionsPerIP: 2 })
    mgr.recordConnection('1.1.1.1')
    mgr.recordConnection('1.1.1.1')
    const res = mgr.canConnect('1.1.1.1')
    expect(res.allowed).toBe(false)
    expect(res.reason).toContain('Too many connections')
  })

  it('per-IP limit does not block other IPs', () => {
    const mgr = getWSSecurityManager({ maxConnectionsPerIP: 1 })
    mgr.recordConnection('1.1.1.1')
    expect(mgr.canConnect('1.1.1.1').allowed).toBe(false)
    expect(mgr.canConnect('2.2.2.2').allowed).toBe(true)
  })

  it('rejects when the server is at global capacity', () => {
    const mgr = getWSSecurityManager({ maxConnectionsPerIP: 10, maxConcurrentConnections: 1 })
    mgr.recordConnection('1.1.1.1')
    const res = mgr.canConnect('2.2.2.2')
    expect(res.allowed).toBe(false)
    expect(res.reason).toContain('capacity')
  })

  it('recordDisconnection frees a slot and never goes below zero', () => {
    const mgr = getWSSecurityManager({ maxConnectionsPerIP: 1 })
    mgr.recordConnection('1.1.1.1')
    expect(mgr.canConnect('1.1.1.1').allowed).toBe(false)
    mgr.recordDisconnection('1.1.1.1')
    expect(mgr.canConnect('1.1.1.1').allowed).toBe(true)
    mgr.recordDisconnection('1.1.1.1')
    mgr.recordDisconnection('1.1.1.1')
    expect(mgr.canConnect('1.1.1.1').allowed).toBe(true)
    expect(mgr.getStats().activeConnections).toBe(0)
  })

  it('getStats counts connections, IPs and bans', () => {
    const mgr = getWSSecurityManager({})
    mgr.recordConnection('1.1.1.1')
    mgr.recordConnection('2.2.2.2')
    mgr.ban('3.3.3.3', 'test')
    const stats = mgr.getStats()
    expect(stats.activeConnections).toBe(2)
    expect(stats.totalIPs).toBe(3)
    expect(stats.bannedIPs).toBe(1)
  })
})

describe('ws-security / bans', () => {
  it('banned IP cannot connect or send', () => {
    const mgr = getWSSecurityManager({})
    mgr.ban('1.1.1.1', 'abuse')
    expect(mgr.isBanned('1.1.1.1')).toBe(true)
    expect(mgr.canConnect('1.1.1.1').allowed).toBe(false)
    expect(mgr.canSendMessage('1.1.1.1').allowed).toBe(false)
  })

  it('ban expires after its duration (fake timers)', () => {
    const mgr = getWSSecurityManager({})
    mgr.ban('1.1.1.1', 'short', 1000)
    expect(mgr.isBanned('1.1.1.1')).toBe(true)
    vi.advanceTimersByTime(1001)
    expect(mgr.isBanned('1.1.1.1')).toBe(false)
    expect(mgr.getStats().bannedIPs).toBe(0)
  })

  it('repeated malicious messages auto-ban at the warning threshold', () => {
    const mgr = getWSSecurityManager({ maxWarningsBeforeBan: 3 })
    mgr.recordMessage('1.1.1.1', '<script>alert(1)</script>')
    mgr.recordMessage('1.1.1.1', '<script>alert(1)</script>')
    expect(mgr.isBanned('1.1.1.1')).toBe(false)
    mgr.recordMessage('1.1.1.1', '<script>alert(1)</script>')
    expect(mgr.isBanned('1.1.1.1')).toBe(true)
  })

  it('benign messages never trigger warnings or bans', () => {
    const mgr = getWSSecurityManager({ maxWarningsBeforeBan: 2 })
    for (let i = 0; i < 5; i++) mgr.recordMessage('1.1.1.1', 'hello world')
    expect(mgr.isBanned('1.1.1.1')).toBe(false)
  })
})

describe('ws-security / message rate limiting', () => {
  it('allows messages under per-second and per-minute limits', () => {
    const mgr = getWSSecurityManager({ maxMessagesPerSecond: 10, maxMessagesPerMinute: 100 })
    expect(mgr.canSendMessage('1.1.1.1').allowed).toBe(true)
  })

  it('rejects bursts faster than the per-second interval', () => {
    const mgr = getWSSecurityManager({ maxMessagesPerSecond: 10, maxMessagesPerMinute: 1000 })
    mgr.recordMessage('1.1.1.1', 'hi')
    vi.advanceTimersByTime(10) // < 1000/10 = 100ms
    const res = mgr.canSendMessage('1.1.1.1')
    expect(res.allowed).toBe(false)
    expect(res.reason).toContain('too high')
  })

  it('allows again once the per-second interval has passed', () => {
    const mgr = getWSSecurityManager({ maxMessagesPerSecond: 10, maxMessagesPerMinute: 1000 })
    mgr.recordMessage('1.1.1.1', 'hi')
    vi.advanceTimersByTime(150)
    expect(mgr.canSendMessage('1.1.1.1').allowed).toBe(true)
  })

  it('rejects at the per-minute cap and reports retryAfter', () => {
    const mgr = getWSSecurityManager({
      maxMessagesPerSecond: 100000,
      maxMessagesPerMinute: 2,
      rateLimitWindowMs: 60000,
    })
    mgr.recordMessage('1.1.1.1', 'a')
    // per-second gate is checked BEFORE the per-minute cap; step past the
    // per-second interval (1000/100000 = 0.01ms) before the cap assertion
    vi.advanceTimersByTime(1000)
    mgr.recordMessage('1.1.1.1', 'b')
    vi.advanceTimersByTime(1)
    const res = mgr.canSendMessage('1.1.1.1')
    expect(res.allowed).toBe(false)
    expect(res.reason).toContain('limit exceeded')
    expect(typeof res.retryAfter).toBe('number')
  })
})

describe('ws-security / message size', () => {
  it('accepts small text, buffers and objects', () => {
    const mgr = getWSSecurityManager({})
    expect(mgr.validateMessageSize('hello').valid).toBe(true)
    expect(mgr.validateMessageSize(Buffer.from('hello')).valid).toBe(true)
    expect(mgr.validateMessageSize({ a: 1 }).valid).toBe(true)
  })

  it('rejects text over the text limit but accepts it as binary under the larger binary limit', () => {
    const mgr = getWSSecurityManager({ maxMessageSize: 8, maxBinaryMessageSize: 100 })
    expect(mgr.validateMessageSize('123456789').valid).toBe(false)
    expect(mgr.validateMessageSize('123456789', true).valid).toBe(true)
  })

  it('counts multibyte characters by bytes, not code units', () => {
    const mgr = getWSSecurityManager({ maxMessageSize: 5 })
    // '€' is 3 bytes in UTF-8: 2 chars = 6 bytes > 5
    expect(mgr.validateMessageSize('€€').valid).toBe(false)
    expect(mgr.validateMessageSize('€').valid).toBe(true)
  })
})

describe('ws-security / malicious pattern detection', () => {
  it('detects script / javascript: / eval / document.cookie payloads', () => {
    const mgr = getWSSecurityManager({})
    expect(mgr.checkMaliciousPatterns('<script>alert(1)</script>').detected).toBe(true)
    expect(mgr.checkMaliciousPatterns('javascript:alert(1)').detected).toBe(true)
    expect(mgr.checkMaliciousPatterns('eval(x)').detected).toBe(true)
    expect(mgr.checkMaliciousPatterns('document.cookie').detected).toBe(true)
    expect(mgr.checkMaliciousPatterns('plain benign text').detected).toBe(false)
  })

  it('detection can be disabled via config', () => {
    const mgr = getWSSecurityManager({ enableMaliciousDetection: false })
    expect(mgr.checkMaliciousPatterns('<script>alert(1)</script>').detected).toBe(false)
  })

  it('updateConfig can disable detection on a live manager', () => {
    const mgr = getWSSecurityManager({})
    mgr.updateConfig({ enableMaliciousDetection: false })
    expect(mgr.checkMaliciousPatterns('eval(x)').detected).toBe(false)
  })
})

describe('ws-security / utils', () => {
  it('getClientIP prefers handshake address, then x-forwarded-for, then socket, then unknown', () => {
    expect(getClientIP({ handshake: { address: '1.2.3.4' } })).toBe('1.2.3.4')
    expect(
      getClientIP({ handshake: { headers: { 'x-forwarded-for': '5.6.7.8, 9.9.9.9' } } })
    ).toBe('5.6.7.8')
    expect(getClientIP({ request: { socket: { remoteAddress: '10.0.0.1' } } })).toBe('10.0.0.1')
    expect(getClientIP({})).toBe('unknown')
  })

  it('handshake address wins over x-forwarded-for', () => {
    expect(
      getClientIP({
        handshake: { address: '1.1.1.1', headers: { 'x-forwarded-for': '2.2.2.2' } },
        request: { socket: { remoteAddress: '3.3.3.3' } },
      })
    ).toBe('1.1.1.1')
  })

  it('createSecurityError shapes the payload and omits retryAfter when absent', () => {
    const plain = createSecurityError('nope')
    expect(plain.success).toBe(false)
    expect(plain.error.type).toBe('SECURITY_ERROR')
    expect(plain.error.message).toBe('nope')
    expect('retryAfter' in plain.error).toBe(false)
    const withRetry = createSecurityError('slow down', 30)
    expect(withRetry.error.retryAfter).toBe(30)
  })

  it('formatBytes formats B/KB/MB/GB boundaries', () => {
    expect(formatBytes(0)).toBe('0.00 B')
    expect(formatBytes(512)).toBe('512.00 B')
    expect(formatBytes(1024)).toBe('1.00 KB')
    expect(formatBytes(1536)).toBe('1.50 KB')
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB')
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.00 GB')
  })
})
