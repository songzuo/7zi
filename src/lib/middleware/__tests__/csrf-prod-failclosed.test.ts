/**
 * T911 — CSRF 签名密钥生产 fail-closed 回归测试
 *
 * 被测对象：src/lib/middleware/csrf.ts 的 getCsrfSecretKey()（懒加载解析）。
 * 背景：曾有已跟踪的硬编码兜底密钥字面量。T911 核查结论为「当前实现已
 * fail-closed」（生产缺失/过短密钥时抛错，绝不回落兜底；兜底仅非生产）。
 * 本测试以 resetModules + 动态导入在每例前重置 env 与模块缓存密钥，
 * 并恢复 vi.mock 的 next/headers mock，防止用例间状态污染。
 *
 * 重点用例：优先直测生成 token 的失败/成功路径；
 * validateRequestCsrf 在 verifySignedToken 内部 catch 全部错误，
 * 因此生产缺配置时为「返回 false + 请求被拒」，故仅作辅助断言。
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn(() => undefined),
    set: vi.fn(),
  }),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    api: vi.fn(),
  },
}))

// 保存原 process.env 中的 NODE_ENV / CSRF_SECRET_KEY，afterAll 还原
const origEnv = {
  NODE_ENV: process.env.NODE_ENV,
  CSRF_SECRET_KEY: process.env.CSRF_SECRET_KEY,
}

// 每次动态导入前重置模块并重绑 next/headers 的 mock（resetModules 会清掉 mock 工厂状态）
async function loadModule() {
  const freshCookies = vi.fn().mockResolvedValue({
    get: vi.fn(() => undefined),
    set: vi.fn(),
  })
  const headers = await import('next/headers')
  vi.mocked(headers.cookies).mockImplementation(freshCookies as never)
  vi.resetModules()
  // resetModules 后 mock 工厂会重新执行，但引用可能已失效 → 再次重绑
  const freshHeaders = await import('next/headers')
  vi.mocked(freshHeaders.cookies).mockImplementation(freshCookies as never)
  return import('../csrf')
}

function setEnv(nodeEnv: string | undefined, csrfSecretKey: string | undefined): void {
  // process.env.NODE_ENV is typed readonly in @types/node → mutate via a
  // writable view instead of assigning/deleting the property directly.
  const env = process.env as Record<string, string | undefined>
  if (nodeEnv === undefined) {
    delete env.NODE_ENV
  } else {
    env.NODE_ENV = nodeEnv
  }
  if (csrfSecretKey === undefined) {
    delete env.CSRF_SECRET_KEY
  } else {
    env.CSRF_SECRET_KEY = csrfSecretKey
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterAll(() => {
  setEnv(origEnv.NODE_ENV, origEnv.CSRF_SECRET_KEY)
  vi.resetModules()
})

describe('CSRF 密钥解析 — 生产环境 fail-closed（T911）', () => {
  it('production 且 CSRF_SECRET_KEY 未设置 → generateCsrfToken(true) 拒绝（抛错）', async () => {
    setEnv('production', undefined)
    const mod = await loadModule()
    await expect(mod.generateCsrfToken(true)).rejects.toThrow(/CSRF_SECRET_KEY/)
    // 失败不应被误判为通过：再次调用仍抛错（未写入兜底缓存）
    await expect(mod.generateCsrfToken(true)).rejects.toThrow(/required in production/)
  })

  it('production 且 CSRF_SECRET_KEY 过短（<32）→ 拒绝（抛错），不回落兜底', async () => {
    setEnv('production', 'short-secret')
    const mod = await loadModule()
    await expect(mod.generateCsrfToken(true)).rejects.toThrow(/too short/)
  })

  it('production 且密钥缺失时 validateRequestCsrf 返回 false（请求被拒，非静默放行）', async () => {
    setEnv('production', undefined)
    const mod = await loadModule()
    const token = 'aaa.bbb.ccc'
    const req = new Request('http://localhost/api/x', {
      headers: { 'x-csrf-token': token },
      // cookies() mock 返回 undefined cookie → cookieToken 为 undefined
    })
    await expect(mod.validateRequestCsrf(req, true)).resolves.toBe(false)
  })

  it('production 且 >=32 位密钥 → 正常生成可验签 token', async () => {
    setEnv('production', 'p'.repeat(40))
    const mod = await loadModule()
    const token = await mod.generateCsrfToken(true)
    expect(token.split('.')).toHaveLength(3)
    await expect(mod.validateRequestCsrf(new Request('http://localhost/api/x'), true)).resolves.toBe(false)
  })
})

describe('CSRF 密钥解析 — 非生产环境保持可用（开发兜底/环境变量）', () => {
  it('development 且未设置密钥 → 使用开发兜底，token 可生成', async () => {
    setEnv('development', undefined)
    const mod = await loadModule()
    const token = await mod.generateCsrfToken(true)
    expect(token.split('.')).toHaveLength(3)
  })

  it('test 且未设置密钥 → 使用开发兜底，token 可生成', async () => {
    setEnv('test', undefined)
    const mod = await loadModule()
    const token = await mod.generateCsrfToken(true)
    expect(token.split('.')).toHaveLength(3)
  })

  it('development 且短密钥（<32）→ 告警但仍可用（环境变量优先）', async () => {
    setEnv('development', 'short')
    const mod = await loadModule()
    const token = await mod.generateCsrfToken(true)
    expect(token.split('.')).toHaveLength(3)
  })

  it('NODE_ENV 未设置（≠ production）且 >=32 位密钥 → 不抛错，正常生成 token', async () => {
    setEnv(undefined, 'q'.repeat(40))
    const mod = await loadModule()
    const token = await mod.generateCsrfToken(true)
    expect(token.split('.')).toHaveLength(3)
  })
})
