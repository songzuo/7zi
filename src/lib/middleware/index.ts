/**
 * Middleware Module
 * 中间件模块 - 统一导出
 *
 * 包含：
 * - API 性能追踪
 * - 监控包装器
 * - 速率限制
 * - CSRF 保护
 * - CORS 配置
 * - 数据库性能
 */

// ============================================
// API Performance Monitoring
// ============================================
export {
  ApiPerformanceCollector,
  apiPerformanceCollector,
  withApiPerformanceTracking,
  getApiPerformanceReport,
  clearApiPerformanceData,
  type ApiPerformanceData,
  type ApiPerformanceMetrics,
} from './api-performance'

// ============================================
// Monitoring Wrapper
// ============================================
export {
  withMonitoring,
  withGETMonitoring,
  withPOSTMonitoring,
  withPUTMonitoring,
  withDELETEMonitoring,
  getMonitoringStats,
  resetMonitoringStats,
  type MonitoringOptions,
  type MonitoringStats,
} from './monitoring-wrapper'

// ============================================
// Rate Limiting
// ============================================
export {
  withRateLimit,
  getRateLimitStats,
  performPeriodicCleanup,
  startPeriodicCleanup,
  stopPeriodicCleanup,
} from './rate-limit'
export type { RateLimitEntry, RateLimitConfig } from './rate-limit'

// ============================================
// Anti-Crawler Detection
// ============================================
export {
  withCrawlerDetection,
  getFrequencyStats,
  getCrawlerDetectionStats,
  blacklistIP,
  whitelistIP,
} from './crawler-detection'
export type { CrawlerDetectionConfig, CrawlerDetectionResult } from './crawler-detection'

// ============================================
// User-Based Rate Limiting
// ============================================
export {
  getUserIdentifier,
  getUserRateLimitConfig,
  checkUserRateLimit,
  getUserRateLimitStatus,
  clearUserRateLimit,
  clearAllUserRateLimits,
  getUserRateLimitStats,
} from './user-rate-limit'
export type { UserRateLimitConfig, UserRateLimitEntry } from './user-rate-limit'

// ============================================
// CSRF Protection
// ============================================
export {
  withCsrfProtection,
  createCsrfMiddleware,
  createCsrfErrorResponse,
  validateRequestCsrf,
  generateCsrfToken,
  type CsrfProtectionConfig,
} from './csrf'

// ============================================
// CORS Configuration
// ============================================
export {
  withCors,
  createCorsMiddleware,
  corsPolicies,
  createCorsErrorResponse,
  getEnvironmentOrigins,
  type CorsConfig,
} from '@/middleware/cors'

// ============================================
// Database Performance
// ============================================
export { getQueryMetrics, getQueryMetricsSummary, type QueryMetrics } from './db-performance'

// ============================================
// Idempotency Key
// ============================================
export { withIdempotencyKey, type IdempotencyKeyOptions } from './with-idempotency-key'

// ============================================
// Request Timeout
// ============================================
export {
  withTimeout,
  resolveTimeoutMs,
  RequestTimeoutError,
  DEFAULT_TIMEOUT_MS,
  TIMEOUT_HEADER,
  type TimeoutOptions,
} from './with-timeout'

// ============================================
// Request Size Limit
// ============================================
export { withRequestSizeLimit } from './with-request-size-limit'
export type { RequestSizeLimitOptions } from './with-request-size-limit'

// ============================================
// Request ID
// ============================================
export { withRequestId, generateRequestId, getRequestId, createRequestLoggerForHandler } from './with-request-id'
export type { RequestContext } from './with-request-id'

// ============================================
// Content Security Policy
// ============================================
export {
  withCSP,
  cspPresets,
} from './with-csp'
export type { CspOptions, CspMiddlewareResult } from './with-csp'
