/**
 * error/client/error-handler 测试
 *
 * 覆盖：错误分类、严重级别、用户友好文案、标题、
 * handleError 的 toast 行为、withErrorHandling 的兜底、
 * 以及"客户端脱敏"：普通 Error 的堆栈不得出现在用户可见文案里。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const toastMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
}))

vi.mock('@/stores/uiStore', () => ({
  toast: toastMock,
}))

import ErrorHandler, {
  classifyError,
  getErrorSeverity,
  getUserFriendlyMessage,
  getErrorTitle,
  handleError,
  withErrorHandling,
} from '../error-handler'
import { UnifiedAppError } from '@/lib/errors/unified-error'
import { UnifiedErrorType } from '@/lib/errors/unified-types'

describe('classifyError', () => {
  it('统一错误按类型映射分类', () => {
    expect(classifyError(UnifiedAppError.network('x'))).toBe('network')
    expect(classifyError(UnifiedAppError.timeout('x'))).toBe('network')
    expect(classifyError(UnifiedAppError.unauthorized())).toBe('auth')
    expect(classifyError(UnifiedAppError.forbidden())).toBe('auth')
    expect(classifyError(UnifiedAppError.missingToken())).toBe('auth')
    expect(classifyError(UnifiedAppError.validation('x'))).toBe('validation')
    expect(classifyError(UnifiedAppError.weakPassword('x'))).toBe('validation')
    expect(classifyError(UnifiedAppError.registrationFailed('x'))).toBe('validation')
    expect(classifyError(UnifiedAppError.internal('x'))).toBe('server')
    expect(classifyError(UnifiedAppError.serviceUnavailable('x'))).toBe('server')
    expect(classifyError(UnifiedAppError.rateLimit('x'))).toBe('server')
    expect(classifyError(UnifiedAppError.notFound('x'))).toBe('client')
    expect(classifyError(UnifiedAppError.conflict('x'))).toBe('client')
  })

  it('普通 Error 按消息关键词兜底分类', () => {
    expect(classifyError(new Error('fetch failed'))).toBe('network')
    expect(classifyError(new Error('timeout happened'))).toBe('network')
    expect(classifyError(new Error('unauthorized access'))).toBe('auth')
    expect(classifyError(new Error('invalid input'))).toBe('validation')
    expect(classifyError(new Error('field is required'))).toBe('validation')
    expect(classifyError(new Error('internal server error'))).toBe('server')
    expect(classifyError(new Error('500 boom'))).toBe('server')
    expect(classifyError(new Error('随便什么'))).toBe('client')
  })
})

describe('getErrorSeverity', () => {
  it('统一错误按类型判定严重级别', () => {
    expect(getErrorSeverity(UnifiedAppError.unauthorized())).toBe('critical')
    expect(getErrorSeverity(UnifiedAppError.forbidden())).toBe('critical')
    expect(getErrorSeverity(UnifiedAppError.network('x'))).toBe('high')
    expect(getErrorSeverity(UnifiedAppError.serviceUnavailable('x'))).toBe('high')
    expect(getErrorSeverity(UnifiedAppError.validation('x'))).toBe('low')
    expect(getErrorSeverity(UnifiedAppError.notFound('x'))).toBe('medium')
    expect(getErrorSeverity(UnifiedAppError.internal('x'))).toBe('medium')
  })

  it('普通 Error 按分类判定严重级别', () => {
    expect(getErrorSeverity(new Error('fetch failed'))).toBe('high')
    expect(getErrorSeverity(new Error('unauthorized'))).toBe('critical')
    expect(getErrorSeverity(new Error('invalid input'))).toBe('low')
    expect(getErrorSeverity(new Error('随便'))).toBe('medium')
  })
})

describe('getUserFriendlyMessage / getErrorTitle', () => {
  it('统一错误直接使用其 message', () => {
    expect(getUserFriendlyMessage(UnifiedAppError.validation('字段不合法'))).toBe('字段不合法')
  })

  it('普通 Error 返回分类化中文文案，不泄漏原始堆栈', () => {
    const err = new Error('something odd happened')
    err.stack = 'Error: something odd happened\n    at /app/internal/secret.ts:42:7'

    const msg = getUserFriendlyMessage(err)

    expect(msg).toBe('发生意外错误，请刷新页面')
    expect(msg).not.toContain('secret')
    expect(msg).not.toContain('at /app')
  })

  it('网络类普通 Error 也走脱敏文案', () => {
    const err = new Error('fetch failed at http://internal-svc/x')
    expect(getUserFriendlyMessage(err)).toBe('网络连接失败，请检查您的网络连接')
    expect(getUserFriendlyMessage(err)).not.toContain('internal-svc')
  })

  it('标题按分类返回', () => {
    expect(getErrorTitle(new Error('fetch failed'))).toBe('网络错误')
    expect(getErrorTitle(new Error('unauthorized'))).toBe('认证错误')
    expect(getErrorTitle(new Error('invalid input'))).toBe('验证失败')
    expect(getErrorTitle(new Error('internal server error'))).toBe('服务器错误')
    expect(getErrorTitle(new Error('随便'))).toBe('客户端错误')
  })
})

describe('handleError', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'group').mockImplementation(() => undefined)
    vi.spyOn(console, 'groupEnd').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('默认弹 toast，标题与优先级随严重级别变化', () => {
    handleError(UnifiedAppError.unauthorized())

    expect(toastMock.error).toHaveBeenCalledTimes(1)
    const [message, title, options] = toastMock.error.mock.calls[0]
    expect(title).toBe('认证错误')
    expect(options.priority).toBe('high')
    expect(options.duration).toBe(0)
  })

  it('自定义文案覆盖默认 message', () => {
    handleError(UnifiedAppError.validation('原始'), {}, '友好的提示')

    expect(toastMock.error.mock.calls[0][0]).toBe('友好的提示')
  })

  it('关闭通知后不再弹 toast', () => {
    handleError(new Error('x'), { showNotification: false })

    expect(toastMock.error).not.toHaveBeenCalled()
  })

  it('showToast=false 时即使 showNotification=true 也不弹', () => {
    handleError(new Error('x'), { showToast: false })

    expect(toastMock.error).not.toHaveBeenCalled()
  })

  it('可重试错误带"重试"动作，校验错误不带', () => {
    handleError(UnifiedAppError.network('x'))
    expect(toastMock.error.mock.calls[0][2].action).toBeDefined()
    expect(toastMock.error.mock.calls[0][2].action.label).toBe('重试')

    toastMock.error.mockClear()
    handleError(UnifiedAppError.validation('x'))
    expect(toastMock.error.mock.calls[0][2].action).toBeUndefined()
  })

  it('logToConsole=false 时不写控制台', () => {
    handleError(new Error('x'), { logToConsole: false, logToServer: false })

    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('withErrorHandling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'group').mockImplementation(() => undefined)
    vi.spyOn(console, 'groupEnd').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('正常返回原始结果', async () => {
    const result = await withErrorHandling(async () => 42)

    expect(result).toBe(42)
    expect(toastMock.error).not.toHaveBeenCalled()
  })

  it('抛错时返回 null 并弹 toast', async () => {
    const result = await withErrorHandling(async () => {
      throw new Error('boom')
    })

    expect(result).toBeNull()
    expect(toastMock.error).toHaveBeenCalledTimes(1)
  })
})

describe('ErrorHandler 默认导出', () => {
  it('暴露全部工具函数', () => {
    expect(typeof ErrorHandler.handleError).toBe('function')
    expect(typeof ErrorHandler.withErrorHandling).toBe('function')
    expect(typeof ErrorHandler.withErrorBoundary).toBe('function')
    expect(typeof ErrorHandler.classifyError).toBe('function')
    expect(typeof ErrorHandler.getErrorSeverity).toBe('function')
    expect(typeof ErrorHandler.getUserFriendlyMessage).toBe('function')
    expect(typeof ErrorHandler.getErrorTitle).toBe('function')
  })
})

describe('UnifiedErrorType 与客户端分类一致性', () => {
  it('NETWORK_ERROR 与 TIMEOUT 同属 network 分类', () => {
    expect(classifyError(new UnifiedAppError(UnifiedErrorType.NETWORK_ERROR, 'x'))).toBe('network')
    expect(classifyError(new UnifiedAppError(UnifiedErrorType.TIMEOUT, 'x'))).toBe('network')
  })
})
