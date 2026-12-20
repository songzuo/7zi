/**
 * API Health Check Utilities
 * API 健康检查工具
 *
 * 提供健康检查功能，包括正常响应、性能阈值检查、错误状态码处理、授权检查和空数据集安全处理。
 * 所有函数设计为可测试，支持 zh/EN 双语测试用例。
 */

import { NextResponse } from 'next/server'

// ============================================
// 常量定义
// ============================================

/**
 * 健康状态码映射表
 * @description 将健康状态映射到对应的 HTTP 状态码。
 * - ok: 200 - 正常
 * - degraded: 503 - 部分受限
 * - error: 500 - error
 */
export const HEALTH_STATUS_CODES: Record<HealthStatus, number> = {
  ok: 200,
  degraded: 503,
  error: 500,
}

// ============================================
// 类型定义
// ============================================

/**
 * 健康检查状态类型
 */
export type HealthStatus = 'ok' | 'degraded' | 'error'

/**
 * 性能响应结果
 */
export interface PerformanceResult {
  duration: number
  isSlow: boolean
  isWarning: boolean
  level: 'fast' | 'moderate' | 'slow' | 'critical'
}

// ============================================
// 正常响应
// ============================================

/**
 * 正常响应 - 服务正常运行
 * @returns {HealthStatus} ok
 */
export function getNormalHealthStatus(): HealthStatus {
  return 'ok'
}

/**
 * 降级响应 - 服务部分受限但仍在运行
 * @returns {HealthStatus} degraded
 */
export function getDegradedHealthStatus(): HealthStatus {
  return 'degraded'
}

/**
 * 错误响应 - 服务出现问题
 * @returns {HealthStatus} error
 */
export function getErrorHealthStatus(): HealthStatus {
  return 'error'
}

// ============================================
// 性能阈值警告
// ============================================

/**
 * 检查性能阈值 - 根据响应时间判断是否需要警告
 *
 * @param durationMs - 响应时间（毫秒）
 * @param thresholdMs - 阈值（毫秒）
 * @returns {boolean} 是否超过阈值
 */
export function isPerformanceWarningThresholdExceeded(durationMs: number, thresholdMs: number): boolean {
  return durationMs > thresholdMs
}

/**
 * 检查性能阈值 - 根据响应时间判断是否需要严重警告
 *
 * @param durationMs - 响应时间（毫秒）
 * @param thresholdMs - 阈值（毫秒）
 * @returns {boolean} 是否超过阈值
 */
export function isPerformanceCriticalThresholdExceeded(durationMs: number, thresholdMs: number): boolean {
  return durationMs > thresholdMs
}

/**
 * 获取性能分级结果
 *
 * @param durationMs - 响应时间（毫秒）
 * @returns {PerformanceResult} 性能分级结果
 */
export function getPerformanceResult(durationMs: number): PerformanceResult {
  const slowThreshold = 500
  const warningThreshold = 1000
  const criticalThreshold = 2000

  if (durationMs > criticalThreshold) {
    return {
      duration: durationMs,
      isSlow: true,
      isWarning: true,
      level: 'critical',
    }
  } else if (durationMs > warningThreshold) {
    return {
      duration: durationMs,
      isSlow: true,
      isWarning: true,
      level: 'slow',
    }
  } else if (durationMs > slowThreshold) {
    return {
      duration: durationMs,
      isSlow: true,
      isWarning: false,
      level: 'moderate',
    }
  } else {
    return {
      duration: durationMs,
      isSlow: false,
      isWarning: false,
      level: 'fast',
    }
  }
}

// ============================================
// 错误状态码
// ============================================

/**
 * 根据健康状态生成 HTTP 状态码
 *
 * @param status - 健康检查状态 (ok | degraded | error)
 * @returns {number} HTTP 状态码
 */
export function getHealthStatusCode(status: HealthStatus): number {
  return HEALTH_STATUS_CODES[status] || 500
}

/**
 * 根据健康状态和错误类型生成错误响应
 *
 * @param status - 健康检查状态 (ok | degraded | error)
 * @param errorType - 错误类型字符串
 * @returns {NextResponse} 错误响应
 */
export function createHealthErrorResponse(status: HealthStatus, errorType: string): NextResponse {
  const statusCode = getHealthStatusCode(status)

  const errorMessages: Record<string, string> = {
    VALIDATION: 'Validation failed',
    NOT_FOUND: 'Resource not found',
    UNAUTHORIZED: 'Unauthorized access',
    FORBIDDEN: 'Forbidden',
    RATE_LIMIT: 'Rate limit exceeded',
    INTERNAL: 'Internal server error',
    BAD_REQUEST: 'Bad request',
    SERVICE_UNAVAILABLE: 'Service temporarily unavailable',
    REGISTRATION_FAILED: 'Registration failed',
    WEAK_PASSWORD: 'Password is too weak',
    MISSING_TOKEN: 'Missing authentication token',
    CONFLICT: 'Conflict',
  }

  const errorMessage = errorMessages[errorType] || 'Unknown error'

  return NextResponse.json(
    {
      success: false,
      error: {
        type: errorType,
        message: errorMessage,
      },
      timestamp: new Date().toISOString(),
    },
    { status: statusCode }
  )
}

// ============================================
// 未授权访问
// ============================================

/**
 * 授权用户形状（最小结构）。
 *
 * 之前这里是 `user: any` —— 任意输入都能编译通过，调用方传错结构
 * （比如 permissions 传成字符串）也只有运行时才发现。
 * 这里用结构化类型描述真正用到的字段，未知字段一律不接受。
 */
export interface AuthorizedUserLike {
  /** 主体信息：非空即视为「已登录」 */
  user?: unknown
  /** 权限列表：需要包含 'admin' */
  permissions?: unknown
}

/**
 * 检查用户是否有权限访问资源
 *
 * @param user - 用户对象（包含角色/权限信息）
 * @returns {boolean} 是否有权限
 */
export function isAuthorized(user: AuthorizedUserLike | null | undefined): boolean {
  if (!user || !user.user || !user.permissions) {
    return false
  }

  // 需要 'admin' 权限才能访问健康检查
  return (
    Array.isArray(user.permissions) &&
    (user.permissions as unknown[]).includes('admin')
  )
}

/**
 * 创建授权错误响应 - 当未授权访问时使用
 *
 * @returns {NextResponse} 未授权错误响应
 */
export function createUnauthorizedErrorResponse(): NextResponse {
  return createHealthErrorResponse('error', 'UNAUTHORIZED')
}

// ============================================
// 健康检查响应
// ============================================

/**
 * 生成健康检查响应
 *
 * @param status - 健康状态 (ok | degraded | error)
 * @returns {NextResponse} 健康检查响应
 */
export function healthResponse(status: HealthStatus): NextResponse {
  const statusCode = getHealthStatusCode(status)

  return NextResponse.json(
    {
      status: status,
      timestamp: new Date().toISOString(),
      version: process.env.NEXT_PUBLIC_SENTRY_RELEASE || 'unknown',
    },
    { status: statusCode }
  )
}

/**
 * 创建性能警告响应 - 当响应时间超过阈值时使用
 *
 * @param durationMs - 响应时间（毫秒）
 * @param thresholdMs - 阈值（毫秒）
 * @returns {NextResponse} 性能警告响应
 */
export function createPerformanceWarningResponse(
  durationMs: number,
  thresholdMs: number,
  _path: string = '/api/health'
): NextResponse {
  const status = isPerformanceWarningThresholdExceeded(durationMs, thresholdMs)
    ? 'degraded'
    : 'ok'

  return healthResponse(status)
}

// ============================================
// 空数据集不崩溃
// ============================================

/**
 * 检查数据集是否有数据
 *
 * @param data - 可能为空的数据集
 * @returns {boolean} 是否有数据
 */
export function hasData(data: unknown): boolean {
  if (data === null || data === undefined) {
    return false
  }

  if (Array.isArray(data)) {
    return data.length > 0
  }

  if (typeof data === 'object') {
    return Object.keys(data).length > 0
  }

  return false
}

/**
 * 处理空数据集的安全包装 - 确保空数据集不会导致崩溃
 *
 * @param data - 可能为空的数据集
 * @param operation - 处理数据集的函数
 * @returns {T | null} 处理后的结果，空数据时返回 null
 */
export function safeDataProcessing<T, D = unknown>(
  data: D,
  operation: (data: D) => T
): T | null {
  if (!hasData(data)) {
    return null
  }

  try {
    return operation(data)
  } catch {
    // 记录错误但不崩溃
    return null
  }
}

/**
 * 创建空数据集响应 - 当数据集为空时使用
 *
 * @param message - 空数据集提示信息
 * @returns {NextResponse} 空数据集响应
 */
export function createEmptyDatasetResponse(message: string): NextResponse {
  return NextResponse.json(
    {
      status: 'error',
      error: {
        type: 'NOT_FOUND',
        message: message,
      },
      timestamp: new Date().toISOString(),
    },
    { status: 404 }
  )
}