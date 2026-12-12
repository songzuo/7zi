/**
 * React Compiler Configuration — 补充覆盖（config/compiler.config.ts）
 *
 * 重点：默认值、用户覆盖合并、非法配置回退与校验、Next.js 配置导出。
 * 既有 compiler.test.ts 只读禁改，本文件为新增补充。
 */

import { writableEnv } from '@/lib/testing/env'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  getReactCompilerConfig,
  shouldCompile,
  getNextReactCompilerConfig,
  DEFAULT_REACT_COMPILER_CONFIG,
  ReactCompilerConfig,
} from '../config/compiler.config'

// process.env.NODE_ENV is declared readonly by next-env.d.ts; the test needs to
// flip it between cases, so go through a writable view of process.env.
const env = writableEnv()

describe('compiler.config — 默认值与用户覆盖合并', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  describe('默认值', () => {
    it('未设置任何环境变量时 enabled 为 false', () => {
      delete process.env.ENABLE_REACT_COMPILER
      expect(getReactCompilerConfig().enabled).toBe(false)
    })

    it('未设置 ENABLE_REACT_COMPILER 时非 "true" 字符串均视为关闭', () => {
      process.env.ENABLE_REACT_COMPILER = 'TRUE'
      expect(getReactCompilerConfig().enabled).toBe(false)
      process.env.ENABLE_REACT_COMPILER = '1'
      expect(getReactCompilerConfig().enabled).toBe(false)
      process.env.ENABLE_REACT_COMPILER = ''
      expect(getReactCompilerConfig().enabled).toBe(false)
    })

    it('默认 mode 为 opt-out，且 include 未被填充', () => {
      delete process.env.REACT_COMPILER_MODE
      const config = getReactCompilerConfig()
      expect(config.mode).toBe('opt-out')
      expect(config.include).toBeUndefined()
    })

    it('默认 exclude 覆盖 node_modules / third-party / legacy', () => {
      delete process.env.ENABLE_REACT_COMPILER
      const config = getReactCompilerConfig()
      expect(config.exclude).toEqual([
        'node_modules',
        'src/components/third-party',
        'src/lib/legacy',
      ])
    })

    it('默认 options 为 strictMode=true / target=es2020', () => {
      const config = getReactCompilerConfig()
      expect(config.options?.strictMode).toBe(true)
      expect(config.options?.target).toBe('es2020')
    })

    it('sourceMaps 仅在 NODE_ENV=development 时开启', () => {
      env.NODE_ENV = 'development'
      expect(getReactCompilerConfig().options?.sourceMaps).toBe(true)
      env.NODE_ENV = 'production'
      expect(getReactCompilerConfig().options?.sourceMaps).toBe(false)
    })
  })

  describe('用户覆盖合并', () => {
    it('ENABLE_REACT_COMPILER=true 时启用编译器', () => {
      process.env.ENABLE_REACT_COMPILER = 'true'
      expect(getReactCompilerConfig().enabled).toBe(true)
    })

    it('mode=opt-in 时自动补齐 include 白名单', () => {
      process.env.REACT_COMPILER_MODE = 'opt-in'
      const config = getReactCompilerConfig()
      expect(config.mode).toBe('opt-in')
      expect(config.include).toEqual([
        'src/components/features',
        'src/components/dashboard',
        'src/components/tasks',
      ])
    })

    it('mode=all 时不生成 include 白名单', () => {
      process.env.REACT_COMPILER_MODE = 'all'
      const config = getReactCompilerConfig()
      expect(config.mode).toBe('all')
      expect(config.include).toBeUndefined()
    })

    it('环境变量覆盖不影响 exclude 与 options 默认值', () => {
      process.env.ENABLE_REACT_COMPILER = 'true'
      process.env.REACT_COMPILER_MODE = 'opt-in'
      const config = getReactCompilerConfig()
      expect(config.exclude).toContain('src/lib/legacy')
      expect(config.options?.strictMode).toBe(true)
    })
  })

  describe('非法配置回退与校验', () => {
    it('非法 mode 回退为 opt-out', () => {
      process.env.REACT_COMPILER_MODE = 'bogus-mode'
      const config = getReactCompilerConfig()
      expect(config.mode).toBe('opt-out')
      expect(config.include).toBeUndefined()
    })

    it('空字符串 mode 回退为 opt-out', () => {
      process.env.REACT_COMPILER_MODE = ''
      expect(getReactCompilerConfig().mode).toBe('opt-out')
    })

    it('非法 mode 回退后仍按 opt-out 语义判定编译', () => {
      process.env.REACT_COMPILER_MODE = 'nonsense'
      const config = getReactCompilerConfig()
      config.enabled = true
      expect(shouldCompile('src/components/Anything.tsx', config)).toBe(true)
      expect(shouldCompile('node_modules/pkg/index.tsx', config)).toBe(false)
    })
  })
})

describe('compiler.config — shouldCompile 边界', () => {
  const base: ReactCompilerConfig = { enabled: true, mode: 'opt-out', exclude: [] }

  it('enabled=false 时任何路径都不编译', () => {
    expect(shouldCompile('src/a.tsx', { ...base, enabled: false })).toBe(false)
  })

  it('exclude 为 undefined 时不因黑名单报错', () => {
    expect(shouldCompile('src/a.tsx', { enabled: true, mode: 'opt-out' })).toBe(true)
  })

  it('mode=all 时编译任意非黑名单路径', () => {
    const config: ReactCompilerConfig = { enabled: true, mode: 'all', exclude: ['node_modules'] }
    expect(shouldCompile('src/anything/x.tsx', config)).toBe(true)
    expect(shouldCompile('node_modules/x.tsx', config)).toBe(false)
  })

  it('mode=opt-in 且未提供 include 时一律不编译', () => {
    const config: ReactCompilerConfig = { enabled: true, mode: 'opt-in' }
    expect(shouldCompile('src/components/features/A.tsx', config)).toBe(false)
  })

  it('mode=opt-in 且 include 为空数组时一律不编译', () => {
    const config: ReactCompilerConfig = { enabled: true, mode: 'opt-in', include: [] }
    expect(shouldCompile('src/components/features/A.tsx', config)).toBe(false)
  })

  it('Windows 路径归一化后仍命中黑名单', () => {
    const config: ReactCompilerConfig = {
      enabled: true,
      mode: 'opt-out',
      exclude: ['src/components/third-party'],
    }
    expect(shouldCompile('src\\components\\third-party\\W.tsx', config)).toBe(false)
  })

  it('opt-in 模式下 include 与 exclude 同时命中时以 exclude 优先', () => {
    const config: ReactCompilerConfig = {
      enabled: true,
      mode: 'opt-in',
      include: ['src/components/features'],
      exclude: ['src/components/features/legacy'],
    }
    expect(shouldCompile('src/components/features/New.tsx', config)).toBe(true)
    expect(shouldCompile('src/components/features/legacy/Old.tsx', config)).toBe(false)
  })
})

describe('compiler.config — getNextReactCompilerConfig', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('编译器关闭时返回空对象', () => {
    delete process.env.ENABLE_REACT_COMPILER
    expect(getNextReactCompilerConfig()).toEqual({})
  })

  it('编译器开启时返回 experimental.reactCompiler=true', () => {
    process.env.ENABLE_REACT_COMPILER = 'true'
    const nextConfig = getNextReactCompilerConfig() as any
    expect(nextConfig.experimental.reactCompiler).toBe(true)
    expect(typeof nextConfig.experimental.reactCompilerConfig.sources).toBe('function')
  })

  it('sources 回调复用 shouldCompile 语义', () => {
    process.env.ENABLE_REACT_COMPILER = 'true'
    process.env.REACT_COMPILER_MODE = 'opt-in'
    const sources = (getNextReactCompilerConfig() as any).experimental.reactCompilerConfig.sources
    expect(sources('src/components/features/A.tsx')).toBe(true)
    expect(sources('src/components/other/A.tsx')).toBe(false)
  })

  it('target 缺省时回落为 es2020', () => {
    process.env.ENABLE_REACT_COMPILER = 'true'
    const target = (getNextReactCompilerConfig() as any).experimental.reactCompilerConfig.target
    expect(target).toBe('es2020')
  })
})

describe('compiler.config — DEFAULT_REACT_COMPILER_CONFIG 常量', () => {
  it('默认关闭编译且为 opt-out', () => {
    expect(DEFAULT_REACT_COMPILER_CONFIG.enabled).toBe(false)
    expect(DEFAULT_REACT_COMPILER_CONFIG.mode).toBe('opt-out')
  })

  it('默认 exclude 与运行时配置不同（常量不含 legacy）', () => {
    expect(DEFAULT_REACT_COMPILER_CONFIG.exclude).toContain('node_modules')
    expect(DEFAULT_REACT_COMPILER_CONFIG.exclude).not.toContain('src/lib/legacy')
  })

  it('默认 options 开启 strictMode 与 sourceMaps，target 为 es2020', () => {
    expect(DEFAULT_REACT_COMPILER_CONFIG.options?.strictMode).toBe(true)
    expect(DEFAULT_REACT_COMPILER_CONFIG.options?.sourceMaps).toBe(true)
    expect(DEFAULT_REACT_COMPILER_CONFIG.options?.target).toBe('es2020')
  })
})
