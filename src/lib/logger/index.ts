/**
 * 统一日志系统
 * Unified Logging System
 *
 * 提供统一的日志接口，支持多输出目标：
 * - Console (开发环境)
 * - Sentry (错误追踪)
 * - 自定义输出 (可扩展)
 */

import * as Sentry from '@sentry/nextjs'

// ============================================
// 类型定义
// ============================================

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal'

export type LogCategory =
  | 'app' // 应用日志
  | 'api' // API 请求
  | 'auth' // 认证相关
  | 'db' // 数据库操作
  | 'cache' // 缓存操作
  | 'perf' // 性能指标
  | 'user' // 用户行为
  | 'system' // 系统事件
  | 'security' // 安全事件
  | 'business' // 业务逻辑

export interface LogEntry {
  level: LogLevel
  category: LogCategory
  message: string
  timestamp: string
  data?: Record<string, unknown>
  error?: Error
  context?: {
    userId?: string
    sessionId?: string
    requestId?: string
    route?: string
    component?: string
  }
}

export interface LoggerConfig {
  minLevel: LogLevel
  enableConsole: boolean
  enableSentry: boolean
  enableRemote: boolean
  remoteEndpoint?: string
  includeContext: boolean
  sanitizeFields: string[]
}

// ============================================
// 日志级别优先级
// ============================================

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4,
}

// ============================================
// 缓存的样式前缀（避免重复创建）
// ============================================

const STYLE_PREFIXES: Record<LogLevel, string> = {
  debug: '\x1b[36m[DEBUG]\x1b[0m', // Cyan
  info: '\x1b[32m[INFO]\x1b[0m', // Green
  warn: '\x1b[33m[WARN]\x1b[0m', // Yellow
  error: '\x1b[31m[ERROR]\x1b[0m', // Red
  fatal: '\x1b[35m[FATAL]\x1b[0m', // Magenta
}

// ============================================
// 默认配置
// ============================================

/**
 * 解析 LOG_LEVEL 环境变量。
 *
 * 此前根仓 logger 只按 NODE_ENV 定级（production=info / 其它=debug），
 * 运维无法在不重新构建镜像的前提下调整日志级别——这是 E3 可观测性
 * 审计记录的高危缺口。此处支持 debug/info/warn/error/fatal 五个级别，
 * 非法值静默回退到按 NODE_ENV 推导的默认值（不抛错，避免启动期崩溃）。
 */
function resolveLogLevel(): LogLevel {
  const raw = process.env.LOG_LEVEL?.trim().toLowerCase()
  if (raw && Object.prototype.hasOwnProperty.call(LOG_LEVEL_PRIORITY, raw)) {
    return raw as LogLevel
  }
  return process.env.NODE_ENV === 'production' ? 'info' : 'debug'
}

const DEFAULT_CONFIG: LoggerConfig = {
  minLevel: resolveLogLevel(),
  enableConsole: process.env.NODE_ENV !== 'test',
  enableSentry: true,
  enableRemote: false,
  includeContext: true,
  sanitizeFields: [
    'password',
    'token',
    'secret',
    'apiKey',
    'api_key',
    'apikey',
    'authorization',
    'cookie',
    'creditCard',
    'ssn',
    'accessToken',
    'refreshToken',
    'refresh_token',
    'privateKey',
    'private_key',
    'clientSecret',
    'client_secret',
    'oauthToken',
    'oauth_token',
    'sessionToken',
    'session_token',
    'jwt',
    'bearer',
    'csrfToken',
    'csrf_token',
    'otp',
    'oneTimePassword',
    'pin',
    'cvc',
    'cvv',
    'cardNumber',
    'card_number',
  ],
}

// ============================================
// Logger 类
// ============================================

class Logger {
  private config: LoggerConfig
  private context: LogEntry['context'] = {}

  constructor(config: Partial<LoggerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config }
  }

  /**
   * 更新配置
   */
  updateConfig(config: Partial<LoggerConfig>): void {
    this.config = { ...this.config, ...config }
  }

  /**
   * 设置全局上下文
   */
  setContext(context: Partial<NonNullable<LogEntry['context']>>): void {
    this.context = { ...this.context, ...context }
  }

  /**
   * 清除上下文
   */
  clearContext(): void {
    this.context = {}
  }

  /**
   * 创建子 Logger（带预设上下文）
   */
  child(context: Partial<NonNullable<LogEntry['context']>>): Logger {
    const childLogger = new Logger(this.config)
    childLogger.setContext({ ...this.context, ...context })
    return childLogger
  }

  // ============================================
  // 日志方法
  // ============================================

  debug(message: string, data?: Record<string, unknown>): void {
    this.log('debug', 'app', message, data)
  }

  info(message: string, data?: Record<string, unknown>): void {
    this.log('info', 'app', message, data)
  }

  warn(message: string, data?: Record<string, unknown>): void {
    this.log('warn', 'app', message, data)
  }

  error(message: string, error?: Error | unknown, data?: Record<string, unknown>): void {
    const { err, mergedData } = this.splitErrorAndData(error, data)
    this.log('error', 'app', message, mergedData, err)
  }

  fatal(message: string, error?: Error | unknown, data?: Record<string, unknown>): void {
    const { err, mergedData } = this.splitErrorAndData(error, data)
    this.log('fatal', 'app', message, mergedData, err)
  }

  /**
   * 兼容历史上 `logger.error(msg, { error, ... })` 的调用形态：
   * 第二参若是普通对象且第三参为空，把对象当作 data 合并（经 sanitize 脱敏），
   * 并剥离其中的 error 字段转为真正的 error，避免数据被静默丢弃。
   */
  private splitErrorAndData(
    error?: Error | unknown,
    data?: Record<string, unknown>
  ): { err?: Error; mergedData?: Record<string, unknown> } {
    if (error instanceof Error) {
      return { err: error, mergedData: data }
    }
    if (error && typeof error === 'object' && !Array.isArray(error)) {
      const { error: nestedError, ...rest } = error as Record<string, unknown>
      const merged: Record<string, unknown> = {
        ...rest,
        ...(data ?? {}),
      }
      return {
        err: nestedError instanceof Error ? nestedError : undefined,
        mergedData: Object.keys(merged).length > 0 ? merged : data,
      }
    }
    if (typeof error === 'string' && error) {
      return {
        err: new Error(error),
        mergedData: data,
      }
    }
    return { mergedData: data }
  }

  // ============================================
  // 分类日志方法
  // ============================================

  api(message: string, data?: Record<string, unknown>, level: LogLevel = 'info'): void {
    this.log(level, 'api', message, data)
  }

  auth(message: string, data?: Record<string, unknown>, level: LogLevel = 'info'): void {
    this.log(level, 'auth', message, data)
  }

  perf(message: string, data?: Record<string, unknown>): void {
    this.log('info', 'perf', message, data)
  }

  user(message: string, data?: Record<string, unknown>): void {
    this.log('info', 'user', message, data)
  }

  security(message: string, data?: Record<string, unknown>, level: LogLevel = 'warn'): void {
    this.log(level, 'security', message, data)
  }

  business(message: string, data?: Record<string, unknown>): void {
    this.log('info', 'business', message, data)
  }

  // ============================================
  // 核心日志方法
  // ============================================

  private log(
    level: LogLevel,
    category: LogCategory,
    message: string,
    data?: Record<string, unknown>,
    error?: Error
  ): void {
    // 检查日志级别
    if (LOG_LEVEL_PRIORITY[level] < LOG_LEVEL_PRIORITY[this.config.minLevel]) {
      return
    }

    const entry: LogEntry = {
      level,
      category,
      message,
      timestamp: new Date().toISOString(),
      data: data ? this.sanitize(data) : undefined,
      error,
      context: this.config.includeContext ? this.context : undefined,
    }

    // 输出到控制台
    if (this.config.enableConsole) {
      this.logToConsole(entry)
    }

    // 发送到 Sentry
    if (this.config.enableSentry && (level === 'error' || level === 'fatal')) {
      this.logToSentry(entry)
    }

    // 发送到远程服务
    if (this.config.enableRemote && this.config.remoteEndpoint) {
      this.logToRemote(entry)
    }
  }

  // ============================================
  // 输出目标
  // ============================================

  private logToConsole(entry: LogEntry): void {
    const styledPrefix = STYLE_PREFIXES[entry.level]

    const logData = entry.data ? { ...entry.data } : {}
    if (entry.context) {
      logData._context = entry.context
    }

    // In production, limit error details for security
    const isProduction = process.env.NODE_ENV === 'production'
    const errorDetails = entry.error ? this.formatErrorForLogging(entry.error, isProduction) : ''

    switch (entry.level) {
      case 'warn':
        console.warn(styledPrefix, entry.message, logData)
        break
      case 'error':
      case 'fatal':
        console.error(styledPrefix, entry.message, errorDetails, logData)
        break
      // debug 和 info 级别的日志只在开发环境输出
      case 'debug':
      case 'info':
        if (!isProduction) {
          const consoleMethod = entry.level === 'debug' ? console.debug : console.info
          consoleMethod(styledPrefix, entry.message, logData)
        }
        break
    }
  }

  /**
   * Format error for logging based on environment
   */
  private formatErrorForLogging(error: Error, isProduction: boolean): string {
    if (isProduction) {
      // In production, only log error message without stack trace
      return `[${error.name}] ${error.message}`
    } else {
      // In development, log full error with stack trace
      return `${error.name}: ${error.message}\n${error.stack || ''}`
    }
  }

  private logToSentry(entry: LogEntry): void {
    Sentry.withScope(scope => {
      // 设置标签
      scope.setTag('category', entry.category)
      scope.setTag('level', entry.level)
      scope.setLevel(entry.level === 'fatal' ? 'fatal' : 'error')

      // 设置上下文
      if (entry.context) {
        if (entry.context.userId) {
          scope.setUser({ id: entry.context.userId })
        }
        if (entry.context.requestId) {
          scope.setTag('request_id', entry.context.requestId)
        }
        if (entry.context.route) {
          scope.setTag('route', entry.context.route)
        }
      }

      // 设置额外数据
      if (entry.data) {
        scope.setContext('log_data', entry.data)
      }

      // 添加面包屑
      Sentry.addBreadcrumb({
        message: entry.message,
        category: entry.category,
        level: (entry.level === 'fatal' ? 'error' : entry.level) as Sentry.SeverityLevel,
        data: entry.data,
      })

      // 发送错误
      if (entry.error) {
        Sentry.captureException(entry.error)
      } else {
        Sentry.captureMessage(entry.message, entry.level === 'fatal' ? 'fatal' : 'error')
      }
    })
  }

  private async logToRemote(entry: LogEntry): Promise<void> {
    if (!this.config.remoteEndpoint) return

    try {
      // 使用 sendBeacon 或 fetch
      const payload = JSON.stringify(entry)

      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        navigator.sendBeacon(this.config.remoteEndpoint, payload)
      } else {
        await fetch(this.config.remoteEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        })
      }
    } catch (_error) {
      // 静默失败，避免日志系统本身导致问题
    }
  }

  // ============================================
  // 数据脱敏
  // ============================================

  private sanitize(
    data: Record<string, unknown>,
    seen: WeakSet<object> = new WeakSet()
  ): Record<string, unknown> {
    // R190-D: 循环引用会让递归无限下钻直至 RangeError——日志系统本身
    // 不应成为崩溃源；命中已访问祖先引用时以占位符替代。
    if (seen.has(data)) {
      return { _circular: '[Circular]' }
    }
    seen.add(data)
    const sanitized: Record<string, unknown> = {}

    for (const [key, value] of Object.entries(data)) {
      const lowerKey = key.toLowerCase()

      // 检查是否需要脱敏
      const shouldSanitize = this.config.sanitizeFields.some(field =>
        lowerKey.includes(field.toLowerCase())
      )

      if (shouldSanitize) {
        sanitized[key] = '[REDACTED]'
      } else if (value instanceof Date) {
        sanitized[key] = value
      } else if (Array.isArray(value)) {
        // R190-D: 数组此前被 Object.entries 压成 {0:..,1:..} 对象，键序/类型失真；
        // 且数组内敏感字段对象正靠偶然递归才被脱敏。现在显式逐元素脱敏并保持数组形态。
        sanitized[key] = this.sanitizeArray(value, seen)
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = this.sanitize(value as Record<string, unknown>, seen)
      } else if (typeof value === 'string') {
        // Check if the string value looks like a sensitive token/password
        sanitized[key] = this.sanitizeStringValue(key, value)
      } else {
        sanitized[key] = value
      }
    }

    seen.delete(data)
    return sanitized
  }

  /** R190-D: 数组逐元素脱敏（字符串走 token 模式、对象/嵌套数组递归、其余原样）。 */
  private sanitizeArray(values: unknown[], seen: WeakSet<object>): unknown[] {
    if (seen.has(values)) {
      return ['[Circular]']
    }
    seen.add(values)
    const result = values.map(value => {
      if (typeof value === 'string') {
        return this.sanitizeStringValue('', value)
      }
      if (value instanceof Date) {
        return value
      }
      if (Array.isArray(value)) {
        return this.sanitizeArray(value, seen)
      }
      if (typeof value === 'object' && value !== null) {
        return this.sanitize(value as Record<string, unknown>, seen)
      }
      return value
    })
    seen.delete(values)
    return result
  }

  /**
   * Sanitize string values that might contain sensitive data
   */
  private sanitizeStringValue(key: string, value: string): string | unknown {
    const lowerKey = key.toLowerCase()

    // Check for common token patterns
    const tokenPatterns = [
      /^[A-Za-z0-9_-]{20,}$/, // Long alphanumeric strings (likely tokens)
      /^[A-Za-z0-9_-]{40}$/, // SHA-1 hashes
      /^[A-Za-z0-9_-]{64}$/, // SHA-256 hashes
      /^Bearer\s+[A-Za-z0-9_-]+$/i, // Bearer tokens
      /^Basic\s+[A-Za-z0-9+/=]+$/i, // Basic auth
    ]

    // Check if the field name suggests it might contain sensitive data
    if (this.config.sanitizeFields.some(field => lowerKey.includes(field.toLowerCase()))) {
      return '[REDACTED]'
    }

    // Check if the value matches token patterns
    for (const pattern of tokenPatterns) {
      if (pattern.test(value) && value.length > 30) {
        return '[REDACTED]'
      }
    }

    return value
  }
}

// ============================================
// 导出单例
// ============================================

export const logger = new Logger()

// ============================================
// 便捷函数
// ============================================

export const log = {
  debug: (message: string, data?: Record<string, unknown>) => logger.debug(message, data),
  info: (message: string, data?: Record<string, unknown>) => logger.info(message, data),
  warn: (message: string, data?: Record<string, unknown>) => logger.warn(message, data),
  error: (message: string, error?: Error | unknown, data?: Record<string, unknown>) =>
    logger.error(message, error, data),
  fatal: (message: string, error?: Error | unknown, data?: Record<string, unknown>) =>
    logger.fatal(message, error, data),
  api: (message: string, data?: Record<string, unknown>, level?: LogLevel) =>
    logger.api(message, data, level),
  auth: (message: string, data?: Record<string, unknown>, level?: LogLevel) =>
    logger.auth(message, data, level),
  perf: (message: string, data?: Record<string, unknown>) => logger.perf(message, data),
  user: (message: string, data?: Record<string, unknown>) => logger.user(message, data),
  security: (message: string, data?: Record<string, unknown>, level?: LogLevel) =>
    logger.security(message, data, level),
  business: (message: string, data?: Record<string, unknown>) => logger.business(message, data),
}

export default logger
