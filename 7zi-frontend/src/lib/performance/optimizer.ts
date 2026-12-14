/**
 * Performance Optimizer Service
 * 性能优化服务 - 统一集成代码分割、懒加载、图片优化、缓存策略和 Web Vitals
 *
 * 该服务作为全局入口，确保各种性能优化措施协同工作。
 * 典型用法：
 * ```ts
 * import { getPerformanceOptimizer } from '@/lib/performance'
 *
 * const optimizer = getPerformanceOptimizer()
 * optimizer.init() // 初始化所有优化
 *
 * // 或使用默认实例
 * import { initializePerformance } from '@/lib/performance'
 * initializePerformance()
 * ```
 */

// 资源提示 / 懒加载的真实实现（子项目内模块）。
// 注意：原实现引用的是根仓 `src/lib/performance-optimization.ts`
// （路径 '../../src/lib/performance-optimization' 属于跨仓穿仓错误，
// 子项目内不存在该路径），现改为子项目内等价实现
// `src/lib/performance/resource-hints.ts`。
import {
  initLazyImages,
  preloadCriticalResources,
  preconnectToDomains,
} from './resource-hints'

let initialized = false
let initPromise: Promise<void> | null = null

/**
 * 获取性能优化器单例
 */
export function getPerformanceOptimizer() {
  return {
    init: () => init(),
    isInitialized: () => initialized,
    initLazyImages: () => initLazyImages(),
    preloadCriticalResources: (resources: {
      images?: string[]
      fonts?: string[]
      stylesheets?: string[]
      scripts?: string[]
    }) => {
      preloadCriticalResources(resources)
    },
  }
}

/**
 * 初始化所有性能优化
 *
 * 按以下顺序初始化：
 * 1. Web Vitals 监控 (LCP, CLS, INP, FCP, TTFB)
 * 2. Cache Storage 缓存策略 (PWA)
 * 3. 图片懒加载 (IntersectionObserver)
 * 4. 资源提示预加载 (preconnect, preload)
 */
export async function init() {
  if (initialized) return
  if (!initPromise) {
    initPromise = doInit().then(() => {
      initialized = true
    })
  }
  return initPromise
}

async function doInit() {
  // 1. Web Vitals 监控
  try {
    const { initWebVitalsMonitoring } = await import('./web-vitals')
    initWebVitalsMonitoring({
      enabled: true,
      trackAllMetrics: true,
    })
  } catch (e) {
    // Web Vitals 监控失败不影响其他功能
  }

  // 2. Cache Storage
  try {
    const { CacheStrategyManager } = await import('./cache-strategy')
    const cacheManager = new CacheStrategyManager()
    // 初始化默认缓存配置
  } catch (e) {
    // 缓存策略失败不影响其他功能
  }

  // 3. 懒加载图片
  try {
    initLazyImages()
  } catch (e) {
    // 懒加载图片失败不影响其他功能
  }

  // 4. 资源提示
  try {
    preconnectToDomains([
      'https://fonts.googleapis.com',
      'https://fonts.gstatic.com',
      'https://cdn.jsdelivr.net',
    ])
  } catch (e) {
    // 资源提示失败不影响其他功能
  }
}

// 便捷函数导出
export async function initializePerformance() {
  return init()
}

// 导出单例访问
export const performanceOptimizer = {
  get getPerformanceOptimizer() {
    return getPerformanceOptimizer()
  },
  get init() {
    return init
  },
}
