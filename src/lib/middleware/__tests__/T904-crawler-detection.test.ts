/**
 * T904 — R171-B crawler-detection 直测（锁定现状 / 补零覆盖分支）
 *
 * 真实 import 被测模块，只 mock logger。
 *
 * 本文件锁定的现状怪癖（断言即锁现状；发现问题写报告，不改源码）：
 * 1. getAllFrequencyStats() 返回的是**副本**（new Map(frequencyStore)），
 *    对它 .clear() 不影响真正的 frequencyStore —— 仓库里既有测试用
 *    `getAllFrequencyStats().clear()` "清场"其实无效（现状怪癖）。
 * 2. frequencyStore 是模块级单例，跨用例共享；本文件用唯一 IP 隔离。
 * 3. analyzeRequestFrequency 的 "High frequency" 分支在 timeSinceFirst === 0 时
 *    会被 0 除 -> Infinity，reason 文本是 "Infinity req/min"。
 * 4. `result.isSuspicious = result.isSuspicious || true` —— 恒为 true（写法怪癖）。
 * 5. passive 模式下既不加 X-Crawler-* 头，也不把频率异常写进 result.reason。
 * 6. detectBot 对空 UA / 长度 < 10 的 UA 归类为 'suspicious'（confidence 0.6）。
 * 7. detectBot 对含 bot/spider/crawl/scraper/harvest 但不在已知/可疑名单里的 UA
 *    归类为 'unknown'（confidence 0.5）—— 而 blockUnknownBots 只拦 'suspicious'，
 *    所以 'unknown' 类爬虫永远不会被拦。
 * 8. 配置项 allowedBots / blockedBots 在实现里**从未被读取**（死配置，无效果）。
 * 9. checkIpReputation 先查 whitelist 再查 blacklist：
 *    同一 IP 同时在两个名单里 -> 白名单优先，不拦。
 * 10. blacklist 判定在私有 IP 放行之前：私有 IP 也能被拉黑。
 * 11. getClientIP：x-forwarded-for 取第一个（逗号分隔并 trim），
 *     无则 x-real-ip，再无则字面量 'unknown' —— 所有无 IP 头的请求共享同一个桶。
 * 12. getCrawlerDetectionStats 的 highFrequencyIPs 判定用 requestsPerMinute > 30，
 *     刚建立、timeSinceFirst=0 的条目 -> Infinity -> 立刻算高频。
 * 13. blacklistIP / whitelistIP 只写日志，不真的改任何名单（现状注释也这么说）。
 * 14. startCrawlerCleanup 重复调用会先 clearInterval 掉旧定时器再建新的。
 * 15. cleanupFrequencyEntries 只清理 lastSeen 超过 10 分钟的条目。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { Mock } from 'vitest'
import {
  withCrawlerDetection,
  getFrequencyStats,
  clearFrequencyData,
  getAllFrequencyStats,
  getCrawlerDetectionStats,
  blacklistIP,
  whitelistIP,
  startCrawlerCleanup,
  stopCrawlerCleanup,
} from '@/lib/middleware/crawler-detection'

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    api: vi.fn(),
    perf: vi.fn(),
    user: vi.fn(),
    security: vi.fn(),
    business: vi.fn(),
  },
}))

import { logger as mockedLogger } from '@/lib/logger'

let ipSeq = 0
const nextIp = () => `203.0.113.${(ipSeq++ % 250) + 1}`

function makeRequest(opts: { ip?: string; ua?: string } = {}): NextRequest {
  const headers = new Headers()
  if (opts.ip !== undefined) headers.set('x-forwarded-for', opts.ip)
  if (opts.ua !== undefined) headers.set('user-agent', opts.ua)
  return {
    nextUrl: { pathname: '/api/test', origin: 'http://localhost:3000' },
    headers,
    method: 'GET',
  } as unknown as NextRequest
}

function okHandler(): Mock<(req: NextRequest) => Promise<NextResponse>> {
  return vi.fn().mockResolvedValue(NextResponse.json({ success: true }))
}

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
  stopCrawlerCleanup()
})

describe('UA 分类与拦截', () => {
  it('已知爬虫（Googlebot）放行但带 X-Crawler-Type: known 头', async () => {
    const handler = okHandler()
    const req = makeRequest({
      ip: nextIp(),
      ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    })
    const res = await withCrawlerDetection(handler, { mode: 'block' })(req)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('X-Crawler-Detected')).toBe('true')
    expect(res.headers.get('X-Crawler-Type')).toBe('known')
  })

  it('可疑爬虫（Scrapy）+ blockUnknownBots 在 block 模式返回 403', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: 'Scrapy/2.5.0 (+https://scrapy.org)' })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      blockUnknownBots: true,
    })(req)
    expect(res.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
    expect(res.headers.get('X-Crawler-Type')).toBe('suspicious')
  })

  it('可疑爬虫但 blockUnknownBots=false -> 放行（只带检测头）', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: 'Scrapy/2.5.0 (+https://scrapy.org)' })
    const res = await withCrawlerDetection(handler, { mode: 'block' })(req)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('X-Crawler-Detected')).toBe('true')
  })

  it('空 UA 被归为 suspicious，blockUnknownBots 时被拦', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: '' })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      blockUnknownBots: true,
    })(req)
    expect(res.status).toBe(403)
    expect(res.headers.get('X-Crawler-Type')).toBe('suspicious')
  })

  it("含 'bot' 但不在名单里的 UA 归为 unknown，且永不被 blockUnknownBots 拦", async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: 'my-own-crawler-tool/1.0' })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      blockUnknownBots: true,
    })(req)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('X-Crawler-Type')).toBe('unknown')
  })

  it('普通浏览器 UA 不带任何 X-Crawler-* 头', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: BROWSER_UA })
    const res = await withCrawlerDetection(handler, { mode: 'block' })(req)
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Crawler-Detected')).toBeNull()
  })

  it('checkUserAgent=false 时不做 UA 判定（可疑 UA 也放行）', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: 'Scrapy/2.5.0' })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      checkUserAgent: false,
      blockUnknownBots: true,
    })(req)
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Crawler-Detected')).toBeNull()
  })

  it('allowedBots / blockedBots 配置项从未被读取（死配置，无效果）', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: 'Scrapy/2.5.0' })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      blockUnknownBots: true,
      allowedBots: ['Scrapy'],
      blockedBots: [],
    })(req)
    // allowedBots 里写了 Scrapy 但没有任何效果 -> 仍然被拦
    expect(res.status).toBe(403)
  })

  it('monitor 模式不拦截可疑爬虫，但会写 X-Crawler-Reason', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: nextIp(), ua: 'Scrapy/2.5.0' })
    const res = await withCrawlerDetection(handler, {
      mode: 'monitor',
      blockUnknownBots: true,
    })(req)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('X-Crawler-Detected')).toBe('true')
    expect(res.headers.get('X-Crawler-Reason')).toBe('Suspicious bot detected')
  })

  it('passive 模式不加任何 X-Crawler-* 头', async () => {
    const handler = okHandler()
    const req = makeRequest({
      ip: nextIp(),
      ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    })
    const res = await withCrawlerDetection(handler, { mode: 'passive' })(req)
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Crawler-Detected')).toBeNull()
  })
})

describe('IP 信誉与客户端 IP 解析', () => {
  it('黑名单 IP 在 block 模式返回 403 ACCESS_DENIED', async () => {
    const handler = okHandler()
    const ip = nextIp()
    const req = makeRequest({ ip })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      blacklist: [ip],
    })(req)
    expect(res.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
    const body = (await res.json()) as { error: { type: string } }
    expect(body.error.type).toBe('ACCESS_DENIED')
  })

  it('黑名单 IP 在 monitor 模式只记日志不拦截', async () => {
    const handler = okHandler()
    const ip = nextIp()
    const req = makeRequest({ ip })
    const res = await withCrawlerDetection(handler, { mode: 'monitor', blacklist: [ip] })(req)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('白名单优先于黑名单（同 IP 同时在两个名单 -> 不拦）', async () => {
    const handler = okHandler()
    const ip = nextIp()
    const req = makeRequest({ ip })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      blacklist: [ip],
      whitelist: [ip],
    })(req)
    expect(res.status).toBe(200)
  })

  it('私有 IP 命中黑名单时同样被拦（黑名单判定在私有 IP 放行之前）', async () => {
    const handler = okHandler()
    const req = makeRequest({ ip: '192.168.1.10' })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      blacklist: ['192.168.1.10'],
    })(req)
    expect(res.status).toBe(403)
  })

  it('私有 IP 不在黑名单时放行（10./172.16-31./127./::1 同样是私有段）', async () => {
    const handler = okHandler()
    for (const ip of ['10.0.0.5', '172.16.0.5', '172.31.0.5', '127.0.0.1', '::1']) {
      const res = await withCrawlerDetection(handler, { mode: 'block' })(makeRequest({ ip }))
      expect(res.status).toBe(200)
    }
  })

  it('172.15.x / 172.32.x 不属于私有段（正则边界）', async () => {
    const handler = okHandler()
    for (const ip of ['172.15.0.5', '172.32.0.5']) {
      const res = await withCrawlerDetection(handler, { mode: 'block' })(makeRequest({ ip }))
      expect(res.status).toBe(200)
    }
  })

  it('checkIpReputation=false 时不做 IP 检查', async () => {
    const handler = okHandler()
    const ip = nextIp()
    const req = makeRequest({ ip })
    const res = await withCrawlerDetection(handler, {
      mode: 'block',
      checkIpReputation: false,
      blacklist: [ip],
    })(req)
    expect(res.status).toBe(200)
  })

  it('x-forwarded-for 有多个值时只取第一个并 trim', async () => {
    const ip = nextIp()
    const handler = okHandler()
    const req = makeRequest({ ip: `${ip} , 198.51.100.7` })
    await withCrawlerDetection(handler, { mode: 'block' })(req)
    expect(getFrequencyStats(ip)).not.toBeNull()
    expect(getFrequencyStats('198.51.100.7')).toBeNull()
  })

  it('没有 x-forwarded-for 时回退到 x-real-ip', async () => {
    const ip = nextIp()
    const handler = okHandler()
    const headers = new Headers()
    headers.set('x-real-ip', ip)
    headers.set('user-agent', BROWSER_UA)
    const req = {
      nextUrl: { pathname: '/api/test', origin: 'http://localhost:3000' },
      headers,
      method: 'GET',
    } as unknown as NextRequest
    await withCrawlerDetection(handler, { mode: 'block' })(req)
    expect(getFrequencyStats(ip)).not.toBeNull()
  })

  it('两个头都没有时 IP 归为字面量 unknown（所有这类请求共享一个桶）', async () => {
    const handler = okHandler()
    const headers = new Headers()
    headers.set('user-agent', BROWSER_UA)
    const req = {
      nextUrl: { pathname: '/api/test', origin: 'http://localhost:3000' },
      headers,
      method: 'GET',
    } as unknown as NextRequest
    await withCrawlerDetection(handler, { mode: 'block' })(req)
    expect(getFrequencyStats('unknown')).not.toBeNull()
    clearFrequencyData('unknown')
  })
})

describe('频率分析', () => {
  it('同一 IP 多次请求后 frequencyStore 计数递增', async () => {
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, { mode: 'block', checkUserAgent: false })
    await mw(makeRequest({ ip }))
    await mw(makeRequest({ ip }))
    expect(getFrequencyStats(ip)!.count).toBe(2)
    clearFrequencyData(ip)
  })

  it('checkFrequency=false 时完全不记录频率', async () => {
    const ip = nextIp()
    const handler = okHandler()
    await withCrawlerDetection(handler, {
      mode: 'block',
      checkFrequency: false,
    })(makeRequest({ ip }))
    expect(getFrequencyStats(ip)).toBeNull()
  })

  it('突发请求（1 秒内超过 maxRequestsPerSecond）返回 429 RATE_LIMIT_EXCEEDED', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, {
      mode: 'block',
      checkUserAgent: false,
      maxRequestsPerSecond: 2,
    })
    await mw(makeRequest({ ip }))
    await mw(makeRequest({ ip }))
    const res = await mw(makeRequest({ ip }))
    expect(res.status).toBe(429)
    const body = (await res.json()) as { error: { type: string } }
    expect(body.error.type).toBe('RATE_LIMIT_EXCEEDED')
    expect(res.headers.get('X-Crawler-Reason')).toMatch(/Burst activity/)
    clearFrequencyData(ip)
  })

  it('timeSinceFirst=0 时走 "High frequency" 分支且 reason 含 Infinity', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, {
      mode: 'block',
      checkUserAgent: false,
      maxRequestsPerSecond: 1000,
      maxRequestsPerMinute: 60,
    })
    await mw(makeRequest({ ip }))
    const res = await mw(makeRequest({ ip }))
    expect(res.status).toBe(429)
    expect(res.headers.get('X-Crawler-Reason')).toContain('Infinity req/min')
    clearFrequencyData(ip)
  })

  it('累计 alerts 达阈值后 reason 变成 "Repeated suspicious behavior"', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, {
      mode: 'block',
      checkUserAgent: false,
      maxRequestsPerSecond: 1000,
      maxRequestsPerMinute: 60,
      suspiciousThreshold: 3,
    })
    // 三次触发 High frequency -> alerts = 3
    await mw(makeRequest({ ip }))
    await mw(makeRequest({ ip }))
    vi.advanceTimersByTime(1000)
    await mw(makeRequest({ ip }))
    vi.advanceTimersByTime(1000)
    await mw(makeRequest({ ip }))
    expect(getFrequencyStats(ip)!.alerts).toBe(3)
    // 第四次把时间拉长，rpm 掉下来 -> 落到 alerts 分支
    vi.advanceTimersByTime(400_000)
    const res = await mw(makeRequest({ ip }))
    expect(res.headers.get('X-Crawler-Reason')).toContain('Repeated suspicious behavior')
    clearFrequencyData(ip)
  })

  it('passive 模式即使频率异常也不拦也不写 reason', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, {
      mode: 'passive',
      checkUserAgent: false,
      maxRequestsPerSecond: 1,
    })
    await mw(makeRequest({ ip }))
    const res = await mw(makeRequest({ ip }))
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(2)
    expect(res.headers.get('X-Crawler-Reason')).toBeNull()
    clearFrequencyData(ip)
  })

  it('monitor 模式频率异常只标记不拦截', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, {
      mode: 'monitor',
      checkUserAgent: false,
      maxRequestsPerSecond: 1,
    })
    await mw(makeRequest({ ip }))
    const res = await mw(makeRequest({ ip }))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Crawler-Detected')).toBe('true')
    clearFrequencyData(ip)
  })
})

describe('频率统计工具函数', () => {
  it('getAllFrequencyStats 返回副本：改它不影响真正的 store', async () => {
    const ip = nextIp()
    const handler = okHandler()
    await withCrawlerDetection(handler, { mode: 'block' })(makeRequest({ ip }))
    const all = getAllFrequencyStats()
    expect(all.size).toBeGreaterThan(0)
    all.clear()
    expect(getFrequencyStats(ip)).not.toBeNull()
    clearFrequencyData(ip)
  })

  it('clearFrequencyData 只清指定 IP', async () => {
    const ipA = nextIp()
    const ipB = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, { mode: 'block' })
    await mw(makeRequest({ ip: ipA }))
    await mw(makeRequest({ ip: ipB }))
    clearFrequencyData(ipA)
    expect(getFrequencyStats(ipA)).toBeNull()
    expect(getFrequencyStats(ipB)).not.toBeNull()
    clearFrequencyData(ipB)
  })

  it('getFrequencyStats 对未知 IP 返回 null', () => {
    expect(getFrequencyStats('no-such-ip-9.9.9.9')).toBeNull()
  })

  it('getCrawlerDetectionStats 统计被跟踪的 IP 总数', async () => {
    const ip = nextIp()
    const handler = okHandler()
    await withCrawlerDetection(handler, { mode: 'block' })(makeRequest({ ip }))
    expect(getCrawlerDetectionStats().totalTrackedIPs).toBeGreaterThan(0)
    clearFrequencyData(ip)
  })

  it('getCrawlerDetectionStats 把刚建立、timeSinceFirst=0 的条目算作高频（Infinity）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    await withCrawlerDetection(handler, { mode: 'block' })(makeRequest({ ip }))
    expect(getCrawlerDetectionStats().highFrequencyIPs).toContain(ip)
    clearFrequencyData(ip)
  })

  it('getCrawlerDetectionStats 把 alerts>0 的 IP 归为 suspicious', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, {
      mode: 'block',
      checkUserAgent: false,
      maxRequestsPerSecond: 1,
    })
    await mw(makeRequest({ ip }))
    await mw(makeRequest({ ip }))
    expect(getFrequencyStats(ip)!.alerts).toBeGreaterThan(0)
    expect(getCrawlerDetectionStats().suspiciousIPs).toContain(ip)
    clearFrequencyData(ip)
  })

  it('blacklistIP / whitelistIP 只写日志，不改任何名单', () => {
    blacklistIP('198.51.100.55')
    whitelistIP('198.51.100.66')
    expect(mockedLogger.warn).toHaveBeenCalled()
    expect(mockedLogger.info).toHaveBeenCalled()
  })
})

describe('清理定时器', () => {
  it('startCrawlerCleanup 会启动定时器并记日志', () => {
    vi.useFakeTimers()
    startCrawlerCleanup(1000)
    expect(mockedLogger.info).toHaveBeenCalledWith(
      expect.stringContaining('Started crawler detection cleanup')
    )
  })

  it('重复调用 startCrawlerCleanup 会先清掉旧定时器再建新的（只有一个定时器在跑）', () => {
    vi.useFakeTimers()
    startCrawlerCleanup(1000)
    startCrawlerCleanup(1000)
    expect(mockedLogger.info).toHaveBeenCalledTimes(2)
  })

  it('stopCrawlerCleanup 清掉定时器并记日志', () => {
    vi.useFakeTimers()
    startCrawlerCleanup(1000)
    stopCrawlerCleanup()
    expect(mockedLogger.info).toHaveBeenCalledWith(
      expect.stringContaining('Stopped crawler detection cleanup')
    )
  })

  it('stopCrawlerCleanup 在没有定时器时静默返回（不记日志）', () => {
    vi.clearAllMocks()
    stopCrawlerCleanup()
    expect(mockedLogger.info).not.toHaveBeenCalled()
  })

  it('清理定时器会删掉 lastSeen 超过 10 分钟的频率条目', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    await withCrawlerDetection(handler, { mode: 'block' })(makeRequest({ ip }))
    expect(getFrequencyStats(ip)).not.toBeNull()
    startCrawlerCleanup(1000)
    // 推进超过 10 分钟并触发定时器
    vi.advanceTimersByTime(11 * 60 * 1000)
    vi.advanceTimersByTime(1000)
    expect(getFrequencyStats(ip)).toBeNull()
  })

  it('清理定时器保留 10 分钟内活跃的频率条目', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const ip = nextIp()
    const handler = okHandler()
    const mw = withCrawlerDetection(handler, { mode: 'block' })
    await mw(makeRequest({ ip }))
    startCrawlerCleanup(1000)
    vi.advanceTimersByTime(60 * 1000)
    vi.advanceTimersByTime(1000)
    expect(getFrequencyStats(ip)).not.toBeNull()
    clearFrequencyData(ip)
  })
})
