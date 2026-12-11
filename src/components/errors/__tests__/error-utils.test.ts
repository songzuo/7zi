/**
 * T717 — src/components/errors/error-utils.ts
 *
 * 覆盖：
 * - analyzeErrorType 的全部分支（network / not-found / unauthorized / forbidden / server / generic）
 * - getErrorTitle 的文案映射 + 默认回落
 * - getErrorMessage 的文案映射 + 默认回落
 *
 * 外部边界 mock：`@/lib/errors` 的 getErrorCode / isNetworkError（历史兼容层，
 * 两个副本仓语义不同，mock 后可对被测分支做确定性断言）。
 */

import { describe, it, expect, vi } from 'vitest'
import { analyzeErrorType, getErrorTitle, getErrorMessage } from '../error-utils'
import { ErrorCodes, UnifiedErrorType } from '@/lib/errors/unified-types'

vi.mock('@/lib/errors', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/errors')>()
  return {
    ...actual,
    // 用错误对象上的标记位驱动，保证分支可控
    getErrorCode: vi.fn((error: unknown) => {
      const e = error as { __code?: string }
      return e?.__code ?? 'UNKNOWN'
    }),
    isNetworkError: vi.fn((error: unknown) => {
      const e = error as { __network?: boolean }
      return e?.__network === true
    }),
  }
})

/** 构造带受控标记的错误对象 */
function taggedError(tags: { __code?: string; __network?: boolean }): Error {
  return Object.assign(new Error('boom'), tags)
}

describe('error-utils / analyzeErrorType', () => {
  it('网络错误标记优先于任何 code，判定为 network', () => {
    const err = taggedError({ __network: true, __code: ErrorCodes.NOT_FOUND })
    expect(analyzeErrorType(err)).toBe('network')
  })

  it('code 为 NOT_FOUND 时判定为 not-found', () => {
    expect(analyzeErrorType(taggedError({ __code: ErrorCodes.NOT_FOUND }))).toBe('not-found')
  })

  it('code 为 UNAUTHORIZED 时判定为 unauthorized', () => {
    expect(analyzeErrorType(taggedError({ __code: ErrorCodes.UNAUTHORIZED }))).toBe('unauthorized')
  })

  it('code 为 FORBIDDEN 时判定为 forbidden', () => {
    expect(analyzeErrorType(taggedError({ __code: ErrorCodes.FORBIDDEN }))).toBe('forbidden')
  })

  it('code 为 SERVER_ERROR 时判定为 server', () => {
    expect(analyzeErrorType(taggedError({ __code: ErrorCodes.SERVER_ERROR }))).toBe('server')
  })

  it('code 为 NETWORK_ERROR 时判定为 network', () => {
    expect(analyzeErrorType(taggedError({ __code: ErrorCodes.NETWORK_ERROR }))).toBe('network')
  })

  it('未识别的 code 判定为 generic', () => {
    expect(analyzeErrorType(taggedError({ __code: 'SOMETHING_ELSE' }))).toBe('generic')
  })

  it('完全没有 code 的普通错误判定为 generic', () => {
    expect(analyzeErrorType(new Error('plain'))).toBe('generic')
  })

  it('统一类型常量与 ErrorCodes 同值时同样命中对应分支', () => {
    // NOT_FOUND 在 ErrorCodes 与 UnifiedErrorType 中同为 'NOT_FOUND'
    expect(UnifiedErrorType.NOT_FOUND).toBe(ErrorCodes.NOT_FOUND)
    expect(analyzeErrorType(taggedError({ __code: UnifiedErrorType.NOT_FOUND }))).toBe('not-found')
  })
})

describe('error-utils / getErrorTitle', () => {
  it('network 返回网络连接失败', () => {
    expect(getErrorTitle('network', '默认')).toBe('网络连接失败')
  })

  it('not-found 返回页面不存在', () => {
    expect(getErrorTitle('not-found', '默认')).toBe('页面不存在')
  })

  it('unauthorized 返回需要登录', () => {
    expect(getErrorTitle('unauthorized', '默认')).toBe('需要登录')
  })

  it('forbidden 返回没有权限', () => {
    expect(getErrorTitle('forbidden', '默认')).toBe('没有权限')
  })

  it('server 返回服务器错误', () => {
    expect(getErrorTitle('server', '默认')).toBe('服务器错误')
  })

  it('generic 回落到传入的默认标题', () => {
    expect(getErrorTitle('generic', '默认标题')).toBe('默认标题')
  })
})

describe('error-utils / getErrorMessage', () => {
  it('network 返回网络检查提示', () => {
    expect(getErrorMessage('network', '默认')).toBe('请检查您的网络连接，然后重试')
  })

  it('not-found 返回页面不存在提示', () => {
    expect(getErrorMessage('not-found', '默认')).toBe('您访问的页面不存在或已被移除')
  })

  it('unauthorized 返回登录提示', () => {
    expect(getErrorMessage('unauthorized', '默认')).toBe('请登录后继续访问此页面')
  })

  it('forbidden 返回权限提示', () => {
    expect(getErrorMessage('forbidden', '默认')).toBe('您没有权限访问此页面')
  })

  it('server 返回稍后重试提示', () => {
    expect(getErrorMessage('server', '默认')).toBe('服务器暂时无法处理请求，请稍后重试')
  })

  it('generic 回落到传入的默认消息', () => {
    expect(getErrorMessage('generic', '默认消息')).toBe('默认消息')
  })
})
