/**
 * error/core/error-factory 测试
 *
 * 覆盖：createAppError 默认状态码、code 规范化、未知错误兜底 500、
 * getErrorCode / getUserFriendlyErrorMessage / formatErrorMessage / isNetworkError。
 */

import { describe, it, expect } from 'vitest'
import ErrorFactory, {
  createAppError,
  formatErrorMessage,
  isNetworkError,
  getErrorCode,
  getUserFriendlyErrorMessage,
} from '../core/error-factory'
import { UnifiedErrorType, ErrorCodes } from '@/lib/errors/unified-types'
import { UnifiedAppError } from '@/lib/errors/unified-error'

describe('createAppError', () => {
  it('不传 code 时默认内部错误 500', () => {
    const err = createAppError('出错了')

    expect(err).toBeInstanceOf(UnifiedAppError)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe('出错了')
    expect(err.type).toBe(UnifiedErrorType.INTERNAL)
    expect(err.statusCode).toBe(500)
    expect(err.code).toBeUndefined()
    expect(err.retryable).toBe(false)
  })

  it('按 code 推导错误类型与状态码', () => {
    expect(createAppError('x', ErrorCodes.NOT_FOUND).statusCode).toBe(404)
    expect(createAppError('x', ErrorCodes.NOT_FOUND).type).toBe(UnifiedErrorType.NOT_FOUND)
    expect(createAppError('x', ErrorCodes.UNAUTHORIZED).statusCode).toBe(401)
    expect(createAppError('x', ErrorCodes.FORBIDDEN).statusCode).toBe(403)
    expect(createAppError('x', ErrorCodes.VALIDATION_ERROR).statusCode).toBe(400)
    expect(createAppError('x', ErrorCodes.VALIDATION_ERROR).type).toBe(
      UnifiedErrorType.VALIDATION
    )
    expect(createAppError('x', ErrorCodes.NETWORK_ERROR).statusCode).toBe(503)
    expect(createAppError('x', ErrorCodes.SERVER_ERROR).statusCode).toBe(500)
  })

  it('显式 statusCode 覆盖 code 推导出的状态码', () => {
    const err = createAppError('x', ErrorCodes.NOT_FOUND, 410)

    expect(err.statusCode).toBe(410)
    expect(err.type).toBe(UnifiedErrorType.NOT_FOUND)
  })

  it('未知 code 保留 code 但类型兜底为内部错误', () => {
    const err = createAppError('x', 'SOMETHING_CUSTOM')

    expect(err.code).toBe('SOMETHING_CUSTOM')
    expect(err.type).toBe(UnifiedErrorType.INTERNAL)
    expect(err.statusCode).toBe(500)
  })

  it('toJSON 输出结构且不含 stack', () => {
    const json = createAppError('x', ErrorCodes.VALIDATION_ERROR).toJSON()

    expect(json.type).toBe(UnifiedErrorType.VALIDATION)
    expect(json.statusCode).toBe(400)
    expect(json.code).toBe(ErrorCodes.VALIDATION_ERROR)
    expect(Object.keys(json)).not.toContain('stack')
  })
})

describe('formatErrorMessage', () => {
  it('Error 返回 message，字符串原样返回', () => {
    expect(formatErrorMessage(new Error('炸了'))).toBe('炸了')
    expect(formatErrorMessage('直接字符串')).toBe('直接字符串')
  })

  it('非 Error 非字符串兜底中文提示', () => {
    expect(formatErrorMessage(42)).toBe('发生未知错误')
    expect(formatErrorMessage(null)).toBe('发生未知错误')
    expect(formatErrorMessage(undefined)).toBe('发生未知错误')
    expect(formatErrorMessage({ a: 1 })).toBe('发生未知错误')
  })
})

describe('isNetworkError', () => {
  it('网络类错误为真，其他为假', () => {
    expect(isNetworkError(new Error('fetch failed'))).toBe(true)
    expect(isNetworkError(UnifiedAppError.network('x'))).toBe(true)
    expect(isNetworkError(new Error('not found'))).toBe(false)
    expect(isNetworkError(new Error('随便什么'))).toBe(false)
  })
})

describe('getErrorCode', () => {
  it('显式 code 优先', () => {
    expect(getErrorCode(UnifiedAppError.validation('x'))).toBe(ErrorCodes.VALIDATION_ERROR)
  })

  it('按类型映射错误码', () => {
    expect(getErrorCode(new Error('network down'))).toBe(ErrorCodes.NETWORK_ERROR)
    expect(getErrorCode(new Error('unauthorized'))).toBe(ErrorCodes.UNAUTHORIZED)
    expect(getErrorCode(new Error('forbidden'))).toBe(ErrorCodes.FORBIDDEN)
    expect(getErrorCode(new Error('not found'))).toBe(ErrorCodes.NOT_FOUND)
    expect(getErrorCode(new Error('timeout'))).toBe(ErrorCodes.TIMEOUT)
    expect(getErrorCode(new Error('rate limit'))).toBe(ErrorCodes.RATE_LIMIT)
  })

  it('普通 Error 的关键词推断只覆盖 network/timeout/not found/401/403/429，其余兜底', () => {
    // toUnifiedError 的关键词表里没有 "validation"，
    // 所以裸 Error('validation failed') 会被归为 INTERNAL → SERVER_ERROR。
    // 这是现状语义（改它会影响所有依赖 toUnifiedError 的域），此处锁定现状。
    expect(getErrorCode(new Error('validation failed'))).toBe(ErrorCodes.SERVER_ERROR)
    expect(getErrorCode(new Error('bad request'))).toBe(ErrorCodes.SERVER_ERROR)
  })

  it('无法归类的错误兜底 SERVER_ERROR', () => {
    expect(getErrorCode(new Error('某种未知情况'))).toBe(ErrorCodes.SERVER_ERROR)
  })
})

describe('getUserFriendlyErrorMessage', () => {
  it('已知 code 返回中文友好提示', () => {
    expect(getUserFriendlyErrorMessage('NOT_FOUND')).toBe('您请求的资源不存在')
    expect(getUserFriendlyErrorMessage('UNAUTHORIZED')).toBe('您需要登录才能访问此资源')
    expect(getUserFriendlyErrorMessage('FORBIDDEN')).toBe('您没有权限访问此资源')
    expect(getUserFriendlyErrorMessage('VALIDATION_ERROR')).toBe('您提交的数据格式不正确')
    expect(getUserFriendlyErrorMessage('TIMEOUT')).toBe('请求超时，请稍后重试')
  })

  it('未知 code 兜底提示', () => {
    expect(getUserFriendlyErrorMessage('WAT')).toBe('发生未知错误，请稍后重试')
    expect(getUserFriendlyErrorMessage('')).toBe('发生未知错误，请稍后重试')
  })
})

describe('ErrorFactory 默认导出', () => {
  it('暴露全部工具函数与错误码常量', () => {
    expect(typeof ErrorFactory.createAppError).toBe('function')
    expect(typeof ErrorFactory.formatErrorMessage).toBe('function')
    expect(typeof ErrorFactory.isNetworkError).toBe('function')
    expect(typeof ErrorFactory.getErrorCode).toBe('function')
    expect(typeof ErrorFactory.getUserFriendlyErrorMessage).toBe('function')
    expect(ErrorFactory.ErrorCodes.NOT_FOUND).toBe('NOT_FOUND')
    expect(ErrorFactory.ErrorCodes.UNKNOWN).toBe('UNKNOWN')
  })
})
