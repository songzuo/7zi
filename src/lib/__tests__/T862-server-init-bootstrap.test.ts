/**
 * T862 — src/lib/server-init.ts（副作用模块）+ src/app/bootstrap.ts（引导模块）
 *
 * 覆盖策略：
 * - 只桩外部边界 `@/lib/global-error-handlers` 的 setupGlobalErrorHandlers（记录调用次数）；
 * - server-init 本体真跑：用 vi.resetModules() + 动态 import 控制求值次数与环境；
 * - bootstrap.ts 因其内部动态 import('@/../../sentry.server.config') 在本仓 vitest 别名
 *   （'@' → <repo>/src）下无法解析，导致 vite import-analysis 在**模块求值前**直接抛
 *   "Failed to resolve import"，整个 bootstrap.ts 无法被 import 测试 —— 该缺陷在报告中锁定，
 *   本文件以「源码文本静态断言」方式覆盖 bootstrap 的可见契约（import 面 / DSN 守卫 / 路径形态）。
 * - 不用真实 sleep：异步断言用 vi.waitFor 轮询，不用固定延时。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const mocks = vi.hoisted(() => ({
  setupGlobalErrorHandlers: vi.fn(),
}))

vi.mock('@/lib/global-error-handlers', () => ({
  setupGlobalErrorHandlers: mocks.setupGlobalErrorHandlers,
}))

const SERVER_INIT = '@/lib/server-init'
const REPO_ROOT = path.resolve(__dirname, '../../..')
const BOOTSTRAP_SRC = path.join(REPO_ROOT, 'src/app/bootstrap.ts')

function readBootstrapSource(): string {
  return readFileSync(BOOTSTRAP_SRC, 'utf8')
}

describe('T862 server-init.ts — 副作用模块（真跑）', () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.setupGlobalErrorHandlers.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('node 语义（window 未定义）加载时调用 setupGlobalErrorHandlers 恰一次', async () => {
    vi.stubGlobal('window', undefined)
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(1)
  })

  it('浏览器语义（window 存在，jsdom 默认）加载时不调用 setupGlobalErrorHandlers', async () => {
    expect(typeof window).not.toBe('undefined')
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).not.toHaveBeenCalled()
  })

  it('window 被显式置为 undefined 时同样触发副作用', async () => {
    vi.stubGlobal('window', undefined)
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(1)
  })

  it('从 globalThis 删除 window 后触发副作用（typeof window === "undefined" 判定面）', async () => {
    const savedWindow = globalThis.window
    // @ts-expect-error 测试内刻意删除 window，模拟纯 node 环境
    delete globalThis.window
    try {
      await import(SERVER_INIT)
      expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(1)
    } finally {
      globalThis.window = savedWindow
    }
  })

  it('副作用发生在模块求值期：import 之前调用计数为 0', async () => {
    vi.stubGlobal('window', undefined)
    expect(mocks.setupGlobalErrorHandlers).not.toHaveBeenCalled()
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(1)
  })

  it('同一模块注册表内重复 import 只触发一次副作用', async () => {
    vi.stubGlobal('window', undefined)
    await import(SERVER_INIT)
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(1)
  })

  it('vi.resetModules() 后重新 import 会再次触发副作用', async () => {
    vi.stubGlobal('window', undefined)
    await import(SERVER_INIT)
    vi.resetModules()
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(2)
  })

  it('模块导出为空命名空间（export {} 副作用模块）', async () => {
    vi.stubGlobal('window', undefined)
    const mod = await import(SERVER_INIT)
    expect(Object.keys(mod)).toEqual([])
  })

  it('模块导出不含 setupGlobalErrorHandlers 等可调用成员（不二次泄漏全局错误处理器）', async () => {
    vi.stubGlobal('window', undefined)
    const mod = (await import(SERVER_INIT)) as Record<string, unknown>
    expect(typeof mod.setupGlobalErrorHandlers).toBe('undefined')
  })

  it('浏览器语义下反复 resetModules + import 始终不调用', async () => {
    await import(SERVER_INIT)
    vi.resetModules()
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).not.toHaveBeenCalled()
  })

  it('连续三次 resetModules + import 会累计触发三次副作用', async () => {
    vi.stubGlobal('window', undefined)
    for (let i = 0; i < 3; i++) {
      await import(SERVER_INIT)
      vi.resetModules()
    }
    expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(3)
  })
})

describe('T862 bootstrap.ts — 引导模块（静态源码契约 + 缺陷锁定）', () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.setupGlobalErrorHandlers.mockClear()
    delete process.env.NEXT_PUBLIC_SENTRY_DSN
  })

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN
    vi.resetModules()
  })

  it('bootstrap 顶层静态导入 @/lib/server-init（server-init 副作用由此被拉起）', () => {
    expect(readBootstrapSource()).toMatch(/import\s+'@\/lib\/server-init'/)
  })

  it('bootstrap 以 export {} 形式导出空命名空间（纯副作用模块）', () => {
    expect(readBootstrapSource()).toMatch(/export\s*\{\s*\}/)
  })

  it('bootstrap 用 NEXT_PUBLIC_SENTRY_DSN 作为 sentry 动态导入的唯一守卫', () => {
    const src = readBootstrapSource()
    expect(src).toMatch(/if\s*\(process\.env\.NEXT_PUBLIC_SENTRY_DSN\)/)
    expect(src).toMatch(/import\('@\/..\/..\/sentry\.server\.config'\)/)
  })

  it('缺陷锁定：sentry 动态导入路径 "@/../../sentry.server.config" 在 "@"→<repo>/src 别名下解析到 <repo> 之外的文件', () => {
    // '@' → <repo>/src，则 '@/../../sentry.server.config' → <repo>/../sentry.server.config
    const resolved = path.resolve(REPO_ROOT, 'src/../../sentry.server.config')
    expect(resolved).toBe(path.resolve(path.dirname(REPO_ROOT), 'sentry.server.config'))
    expect(resolved).not.toBe(path.join(REPO_ROOT, 'sentry.server.config'))
  })

  it('缺陷锁定：真实 sentry 配置位于仓库根，而 bootstrap 指向的路径不存在（vitest 下 import 必失败）', () => {
    const exists = (() => {
      try {
        readFileSync(path.join(REPO_ROOT, 'sentry.server.config.ts'))
        return true
      } catch {
        return false
      }
    })()
    expect(exists).toBe(true)
    const target = path.resolve(REPO_ROOT, 'src/../../sentry.server.config')
    expect(() => readFileSync(target)).toThrow()
  })

  it('缺陷锁定：bootstrap 在本仓 vitest 下无法被 import（vite import-analysis 阶段解析失败）', async () => {
    await expect(import('@/app/bootstrap')).rejects.toThrow(/sentry\.server\.config/)
  })

  it('缺陷锁定：未配置 DSN 时 bootstrap 仍会被 vite 静态解析失败拦截（失败与 DSN 无关，属解析期错误）', async () => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN
    await expect(import('@/app/bootstrap')).rejects.toThrow(/Failed to resolve import/)
  })

  it('server-init 本身可正常加载（与 bootstrap 的解析失败无关）', async () => {
    vi.stubGlobal('window', undefined)
    await import(SERVER_INIT)
    expect(mocks.setupGlobalErrorHandlers).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('bootstrap 未配置 DSN 时源码里不包含任何无条件 sentry 副作用（sentry 仅在守卫内动态导入）', () => {
    const src = readBootstrapSource()
    const guardIndex = src.indexOf('if (process.env.NEXT_PUBLIC_SENTRY_DSN)')
    const importIndex = src.indexOf("import('@/../../sentry.server.config')")
    expect(guardIndex).toBeGreaterThan(-1)
    expect(importIndex).toBeGreaterThan(guardIndex)
  })
})
