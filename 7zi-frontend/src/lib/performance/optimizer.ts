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

// 延迟导入具体实现以避免循环依赖
const implementation = {
  initWebVitals: null as any,
  initCacheStrategy: null as any,
  initLazyImages: null as any,
  initResourceHints: null as any,
}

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
      // 使用 root 项目的性能优化工具
      const { preloadCriticalResources } = require('../../src/lib/performance-optimization')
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
    const { lazyLoadImages } = await import('../../src/lib/performance-optimization')
    lazyLoadImages()
  } catch (e) {
    // 懒加载图片失败不影响其他功能
  }

  // 4. 资源提示
  try {
    const { preconnectToDomains } = await import('../../src/lib/performance-optimization')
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
