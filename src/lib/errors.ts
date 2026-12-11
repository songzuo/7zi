/**
 * 统一错误处理系统
 * Unified Error Handling System
 *
 * 这是项目的统一错误处理入口。
 * 所有模块都应该使用这里的类型、类和函数来处理错误。
 *
 * 使用方式:
 * ```typescript
 * import {
 *   UnifiedAppError,
 *   UnifiedErrorType,
 *   createUnifiedErrorResponse,
 *   createUnifiedSuccessResponse,
 *   withUnifiedErrorHandling,
 * } from '@/lib/errors';
 * ```
 *
 * 向后兼容性:
 * 此模块保留对旧错误处理系统的兼容导出。
 */

// ============================================================
// 统一接口导出 (来自子模块)
// ============================================================

export type { UnifiedErrorInfo } from './errors/unified-types'
export {
  UnifiedErrorType,
  ErrorCodes,
  STATUS_CODE_TO_ERROR_TYPE,
  isRetryableErrorType,
  getDefaultStatusCode,
} from './errors/unified-types'

export {
  UnifiedAppError,
  toUnifiedError,
  isUnifiedError,
  extractErrorInfo,
} from './errors/unified-error'

export type { UnifiedErrorResponse, UnifiedSuccessResponse } from './errors/unified-response'
export {
  createUnifiedErrorResponse,
  createUnifiedSuccessResponse,
  createValidationErrorResponse,
  createNotFoundErrorResponse,
  createUnauthorizedErrorResponse,
  createForbiddenErrorResponse,
  createRateLimitErrorResponse,
  createInternalErrorResponse,
  createServiceUnavailableErrorResponse,
  createNetworkErrorResponse,
  createTimeoutErrorResponse,
  createRegistrationFailedErrorResponse,
  createWeakPasswordErrorResponse,
  createMissingTokenErrorResponse,
  createConflictErrorResponse,
  withUnifiedErrorHandling,
  parseUnifiedResponse,
} from './errors/unified-response'

// ============================================================
// 向后兼容类型别名
// ============================================================

export { UnifiedAppError as AppError } from './errors/unified-error'
export { ErrorCodes as legacyErrorCodes } from './errors/unified-types'
export { UnifiedErrorType as ErrorType } from './errors/unified-types'

// ApiError 类型别名
import type { UnifiedAppError } from './errors/unified-error'
export type ApiError = UnifiedAppError

// ============================================================
// 向后兼容函数 (Legacy Functions)
// ============================================================

import { UnifiedErrorType as UET, ErrorCodes as EC } from './errors/unified-types'
import { UnifiedAppError as UAppError, toUnifiedError as tUnifiedError } from './errors/unified-error'
import {
  createAppError as createAppErrorCore,
  getUserFriendlyErrorMessage,
} from './error/core/error-factory'

const UnifiedErrorType = UET
const ErrorCodes = EC

/**
 * @deprecated Use UnifiedAppError.validation() instead
 *
 * R171-A 收敛：本实现与 `@/lib/error/core/error-factory` 的 `createAppError` 逐字等价
 * （同一 code→type 映射表 + 同一 `new UnifiedAppError(...)` 构造），
 * 现直接转发到核心实现，避免重复实现漂移。对外签名与行为不变。
 */
export function createAppError(message: string, code?: string, statusCode?: number): UAppError {
  return createAppErrorCore(message, code, statusCode)
}

/**
 * 读取旧版错误对象上可选的 code 字段
 * Read the optional legacy `code` field from an error object
 */
function getLegacyErrorCode(error: Error): string | undefined {
  if (error instanceof UAppError) {
    return error.code
  }
  if ('code' in error && typeof error.code === 'string') {
    return error.code
  }
  return undefined
}

/**
 * 读取旧版错误对象上可选的 statusCode 字段
 * Read the optional legacy `statusCode` field from an error object
 */
function getLegacyErrorStatusCode(error: Error): number | undefined {
  if (error instanceof UAppError) {
    return error.statusCode
  }
  if ('statusCode' in error && typeof error.statusCode === 'number') {
    return error.statusCode
  }
  return undefined
}

/**
 * @deprecated Use toUnifiedError().message or toUnifiedError().toJSON() instead
 *
 * 兼容语义: Error 实例返回原始 message, 字符串原样返回, 其余类型返回中文兜底文案。
 */
export function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  if (typeof error === 'string') {
    return error
  }
  return '发生未知错误'
}

/**
 * @deprecated Use toUnifiedError().type === UnifiedErrorType.NETWORK_ERROR instead
 *
 * 兼容语义: 仅对 Error 实例判定, 依据 message 中的 network / fetch / timeout / abort 关键字,
 * 同时兼容统一错误体系中的 NETWORK_ERROR 类型。
 */
export function isNetworkError(error: unknown): boolean {
  // R171-A 说明：本函数语义 = 「message 关键字（network/fetch/timeout/abort）判定，
  // 且仅对 Error 实例生效」，并额外兼容统一体系的 NETWORK_ERROR 类型。
  // 另一处 `@/lib/error/core/error-factory` 的 `isNetworkError` 语义不同
  // （只看 toUnifiedError() 推导出的 unified type，且对非 Error 值也做判定）。
  // 两者语义不一致，**禁止合并 / 互相替换**，勿混用。
  if (!(error instanceof Error)) {
    return false
  }

  const message = error.message.toLowerCase()
  if (
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('timeout') ||
    message.includes('abort')
  ) {
    return true
  }

  return tUnifiedError(error).type === UnifiedErrorType.NETWORK_ERROR
}

/**
 * @deprecated Use toUnifiedError().code instead
 *
 * 兼容语义: 显式 code > 网络错误判定 > HTTP 状态码映射 > UNKNOWN。
 */
export function getErrorCode(error: unknown): string {
  // R171-A 说明：本函数语义 = 「显式 code > 网络错误判定 > legacy HTTP 状态码映射 > UNKNOWN」，
  // 且只对 Error 实例判定。
  // 另一处 `@/lib/error/core/error-factory` 的 `getErrorCode` 语义不同
  // （基于 toUnifiedError() 的 unified type→code 映射，未知类型兜底 SERVER_ERROR 而非 UNKNOWN）。
  // 两者语义不一致，**禁止合并 / 互相替换**，勿混用。
  if (!(error instanceof Error)) {
    return ErrorCodes.UNKNOWN
  }

  const code = getLegacyErrorCode(error)
  if (code) {
    return code
  }

  if (isNetworkError(error)) {
    return ErrorCodes.NETWORK_ERROR
  }

  switch (getLegacyErrorStatusCode(error)) {
    case 401:
      return ErrorCodes.UNAUTHORIZED
    case 403:
      return ErrorCodes.FORBIDDEN
    case 404:
      return ErrorCodes.NOT_FOUND
    case 500:
    case 502:
    case 503:
    case 504:
      return ErrorCodes.SERVER_ERROR
    default:
      return ErrorCodes.UNKNOWN
  }
}

/**
 * @deprecated Use custom error messages or i18n system instead
 */
export function getUserFriendlyMessage(code: string): string {
  // R171-A 收敛：本函数直接转发到 `@/lib/error/core/error-factory` 的
  // `getUserFriendlyErrorMessage`（唯一文案事实源）。
  // - 公共 6 条（NOT_FOUND / UNAUTHORIZED / FORBIDDEN / VALIDATION_ERROR /
  //   NETWORK_ERROR / SERVER_ERROR）文案逐字不变。
  // - 新增 factory 独有的 6 条（RATE_LIMIT / TIMEOUT / REGISTRATION_FAILED /
  //   WEAK_PASSWORD / MISSING_TOKEN / CONFLICT），属行为增强。
  // - 未知 code 兜底文案 '发生未知错误，请稍后重试' 不变。
  return getUserFriendlyErrorMessage(code)
}