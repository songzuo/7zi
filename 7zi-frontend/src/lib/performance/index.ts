/**
 * Frontend Performance Module
 * 前端性能优化总入口
 *
 * 聚合所有性能优化能力：
 * - Web Vitals 监控 (LCP, CLS, INP, FCP, TTFB)
 * - 代码分割与懒加载
 * - 图片优化
 * - 缓存策略
 * - 智能预取
 * - 性能预算
 * - 批量请求优化
 * - 自定义指标收集
 *
 * 使用方式：
 * ```ts
 * import { initPerformance, createLazyComponent, preloadModule } from '@/lib/performance'
 * ```
 */

// ============================================
// Web Vitals Monitoring
// ============================================
export {
  WebVitalsMonitor,
  webVitalsMonitor,
  initWebVitalsMonitoring,
  calculateWebVitalsScore,
  type WebVitalsMetrics,
  type WebVitalsConfig,
} from './web-vitals'

// ============================================
// Cache Strategy
// ============================================
export {
  CacheStrategyManager,
  getCacheManager,
  type CacheStrategy,
  type CacheConfig,
} from './cache-strategy'

// ============================================
// Performance Hooks
// ============================================
export * from './performance-hooks'

// ============================================
// Metrics
// ============================================
export * from './metrics-types'
export * from './metrics-collector'
export * from './metrics-aggregator'
export * from './custom-metrics'

// ============================================
// Budget Control
// ============================================
export * from './budget-manager'

// ============================================
// Optimization Utils
// ============================================
export * from './optimization-utils'

// ============================================
// Batch Requests
// ============================================
export * from './batch-request'

// ============================================
// Offline Storage
// ============================================
export * from './offline-storage'

// ============================================
// Alerting
// ============================================
export * from './alerting'

// ============================================
// Anomaly Detection
// ============================================
export * from './anomaly-detection'

// ============================================
// Root Cause Analysis
// ============================================
export * from './root-cause-analysis'

// ============================================
// Metrics Report
// ============================================
export * from './metrics-report'
