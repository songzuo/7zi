/**
 * T957 — server/lib/config.js
 *
 * 覆盖：端口解析（PORT 优先于 WS_PORT）、非法端口回退、origin 解析、log level 缺省。
 * 锁定当前实际行为（含怪癖），不改源文件。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import configModule from '../../server/lib/config.js'

const { loadConfig, DEFAULT_PORT, DEFAULT_ALLOWED_ORIGIN, DEFAULT_LOG_LEVEL } = configModule

describe('T957 config.loadConfig — 端口解析', () => {
  it('PORT 存在时优先使用 PORT', () => {
    const cfg = loadConfig({ PORT: '4001', WS_PORT: '4002' })
    expect(cfg.PORT).toBe(4001)
  })

  it('PORT 缺省时回退到 WS_PORT', () => {
    const cfg = loadConfig({ WS_PORT: '4002' })
    expect(cfg.PORT).toBe(4002)
  })

  it('PORT 与 WS_PORT 都缺省时回退到 DEFAULT_PORT(3002)', () => {
    const cfg = loadConfig({})
    expect(cfg.PORT).toBe(3002)
    expect(DEFAULT_PORT).toBe(3002)
  })

  it('端口为非法字符串时回退到 DEFAULT_PORT', () => {
    const cfg = loadConfig({ PORT: 'not-a-port' })
    expect(cfg.PORT).toBe(3002)
  })

  it('端口为空字符串时视为缺省并回退到 WS_PORT', () => {
    const cfg = loadConfig({ PORT: '', WS_PORT: '5555' })
    expect(cfg.PORT).toBe(5555)
  })

  it('端口为数字而非字符串时被 Number.parseInt 接受', () => {
    const cfg = loadConfig({ PORT: 8080 as unknown as string })
    expect(cfg.PORT).toBe(8080)
  })

  it('端口带尾部非数字字符时取前导数字（parseInt 语义）', () => {
    const cfg = loadConfig({ PORT: '3002abc' })
    expect(cfg.PORT).toBe(3002)
  })

  it('端口为 0 时被当作有效端口 0', () => {
    const cfg = loadConfig({ PORT: '0' })
    expect(cfg.PORT).toBe(0)
  })
})

describe('T957 config.loadConfig — origin / log level', () => {
  it('ALLOWED_ORIGIN 优先于 NEXT_PUBLIC_SITE_URL', () => {
    const cfg = loadConfig({
      ALLOWED_ORIGIN: 'https://a.example',
      NEXT_PUBLIC_SITE_URL: 'https://b.example',
    })
    expect(cfg.ALLOWED_ORIGIN).toBe('https://a.example')
  })

  it('ALLOWED_ORIGIN 缺省时用 NEXT_PUBLIC_SITE_URL', () => {
    const cfg = loadConfig({ NEXT_PUBLIC_SITE_URL: 'https://b.example' })
    expect(cfg.ALLOWED_ORIGIN).toBe('https://b.example')
  })

  it('两者都缺省时回退到模块加载期捕获的 DEFAULT_ALLOWED_ORIGIN', () => {
    const cfg = loadConfig({})
    expect(cfg.ALLOWED_ORIGIN).toBe(DEFAULT_ALLOWED_ORIGIN)
  })

  it('DEFAULT_ALLOWED_ORIGIN 至少是 http://localhost:3000', () => {
    expect(typeof DEFAULT_ALLOWED_ORIGIN).toBe('string')
    expect(DEFAULT_ALLOWED_ORIGIN.length).toBeGreaterThan(0)
  })

  it('LOG_LEVEL 缺省时为 info', () => {
    const cfg = loadConfig({})
    expect(cfg.LOG_LEVEL).toBe('info')
    expect(DEFAULT_LOG_LEVEL).toBe('info')
  })

  it('LOG_LEVEL 可被覆盖为 debug', () => {
    const cfg = loadConfig({ LOG_LEVEL: 'debug' })
    expect(cfg.LOG_LEVEL).toBe('debug')
  })

  it('LOG_LEVEL 为空字符串时回退到 info', () => {
    const cfg = loadConfig({ LOG_LEVEL: '' })
    expect(cfg.LOG_LEVEL).toBe('info')
  })
})

describe('T957 config.loadConfig — 空参 / 超长输入 / env 隔离', () => {
  it('不传参数时读取 process.env 而不抛错', () => {
    const original = process.env.PORT
    process.env.PORT = '4321'
    try {
      expect(loadConfig().PORT).toBe(4321)
    } finally {
      if (original === undefined) delete process.env.PORT
      else process.env.PORT = original
    }
  })

  it('传入空 env 对象时全部走默认值', () => {
    const cfg = loadConfig({})
    expect(cfg).toEqual({
      PORT: DEFAULT_PORT,
      ALLOWED_ORIGIN: DEFAULT_ALLOWED_ORIGIN,
      LOG_LEVEL: DEFAULT_LOG_LEVEL,
    })
  })

  it('超长 PORT 字符串溢出为 Infinity → 回退到 DEFAULT_PORT（怪癖锁定）', () => {
    const cfg = loadConfig({ PORT: '9'.repeat(4096) })
    expect(cfg.PORT).toBe(DEFAULT_PORT)
  })

  it('超长但仍在安全整数范围内的 PORT 字符串取前导数字', () => {
    const cfg = loadConfig({ PORT: '9'.repeat(15) })
    expect(cfg.PORT).toBe(999999999999999)
  })

  it('超长 origin 字符串原样返回（不做截断）', () => {
    const long = 'https://example.com/' + 'a'.repeat(5000)
    const cfg = loadConfig({ ALLOWED_ORIGIN: long })
    expect(cfg.ALLOWED_ORIGIN).toBe(long)
    expect(cfg.ALLOWED_ORIGIN.length).toBe(long.length)
  })

  it('env 对象完全隔离于 process.env（不改全局）', () => {
    const before = process.env.PORT
    loadConfig({ PORT: '9999' })
    expect(process.env.PORT).toBe(before)
  })

  it('loadConfig 每次调用都返回新的对象（不共享引用）', () => {
    const a = loadConfig({ PORT: '1' })
    const b = loadConfig({ PORT: '1' })
    expect(a).not.toBe(b)
    expect(a).toEqual(b)
  })
})

describe('T957 config — DEFAULT_ALLOWED_ORIGIN 的模块加载期语义（怪癖锁定）', () => {
  const originalAllowed = process.env.ALLOWED_ORIGIN
  const originalSite = process.env.NEXT_PUBLIC_SITE_URL

  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    if (originalAllowed === undefined) delete process.env.ALLOWED_ORIGIN
    else process.env.ALLOWED_ORIGIN = originalAllowed
    if (originalSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = originalSite
    vi.resetModules()
  })

  it('模块加载时若 process.env.ALLOWED_ORIGIN 存在则捕获它', async () => {
    process.env.ALLOWED_ORIGIN = 'https://captured.example'
    delete process.env.NEXT_PUBLIC_SITE_URL
    const mod = (await import('../../server/lib/config.js')).default
    expect(mod.DEFAULT_ALLOWED_ORIGIN).toBe('https://captured.example')
  })

  it('模块加载后修改 process.env.ALLOWED_ORIGIN 不影响 DEFAULT_ALLOWED_ORIGIN', async () => {
    delete process.env.ALLOWED_ORIGIN
    delete process.env.NEXT_PUBLIC_SITE_URL
    const mod = (await import('../../server/lib/config.js')).default
    const captured = mod.DEFAULT_ALLOWED_ORIGIN
    process.env.ALLOWED_ORIGIN = 'https://later.example'
    expect(mod.DEFAULT_ALLOWED_ORIGIN).toBe(captured)
  })
})
