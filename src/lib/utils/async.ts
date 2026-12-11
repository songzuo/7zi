/**
 * Async utilities - debounce, throttle, memoize, sleep, retry
 *
 * @module lib/utils/async
 */

import { LRUCache, createCache } from './cache'
import { retry as retryWithOptions } from './retry'

/**
 * Debounce function with cancel and flush capabilities
 *
 * @template T - Function type
 * @param {T} func - Function to debounce
 * @param {number} wait - Wait time in milliseconds
 * @returns {Object} Debounced function with cancel, flush, and pending methods
 *
 * @example
 * const debouncedFn = debounce(search, 300);
 * debouncedFn('query');
 * debouncedFn.cancel(); // Cancel pending execution
 * debouncedFn.flush(); // Execute immediately
 * debouncedFn.pending(); // Check if execution is pending
 */
export function debounce<T extends (...args: never[]) => void>(
  func: T,
  wait: number
): ((...args: Parameters<T>) => void) & {
  cancel: () => void
  flush: () => void
  pending: () => boolean
} {
  let timeout: NodeJS.Timeout | null = null
  let lastArgs: Parameters<T> | null = null

  const debounced = (...args: Parameters<T>): void => {
    lastArgs = args

    if (timeout) {
      clearTimeout(timeout)
    }

    timeout = setTimeout(() => {
      if (lastArgs) {
        func(...lastArgs)
      }
      timeout = null
      lastArgs = null
    }, wait)
  }

  debounced.cancel = (): void => {
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
    lastArgs = null
  }

  debounced.flush = (): void => {
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
    if (lastArgs) {
      func(...lastArgs)
      lastArgs = null
    }
  }

  debounced.pending = (): boolean => timeout !== null

  return debounced as typeof debounced & ((...args: Parameters<T>) => void)
}

/**
 * Throttle function with cancel capability
 *
 * Behavior:
 * - First call in window executes immediately
 * - Calls during window are buffered
 * - When window ends, execute trailing call immediately if buffered
 * - If new call comes while not in throttle, execute it immediately
 *
 * @template T - Function type
 * @param {T} func - Function to throttle
 * @param {number} limit - Minimum time between executions in milliseconds
 * @returns {Object} Throttled function with cancel and pending methods
 *
 * @example
 * const throttledFn = throttle(scroll, 100);
 * throttledFn('event');
 * throttledFn.cancel(); // Cancel pending execution
 * throttledFn.pending(); // Check if execution is pending
 */
export function throttle<T extends (...args: never[]) => void>(
  func: T,
  limit: number
): ((...args: Parameters<T>) => void) & {
  cancel: () => void
  pending: () => boolean
} {
  let inThrottle: boolean = false
  let timeout: NodeJS.Timeout | null = null
  let lastArgs: Parameters<T> | null = null

  // 窗口结束：若有缓冲参数则尾随执行并开启新窗口（递归处理任意轮次）。
  // 原实现第二轮回调只置 inThrottle=false、不执行缓冲参数，
  // 导致第二窗口内缓冲的调用被静默丢弃（T890 锁定）。
  const onWindowEnd = (): void => {
    inThrottle = false
    timeout = null

    if (lastArgs !== null) {
      const argsToExecute = lastArgs
      lastArgs = null
      func(...argsToExecute)

      // Trailing call starts a new throttle window
      inThrottle = true
      timeout = setTimeout(onWindowEnd, limit)
    }
  }

  const throttled = (...args: Parameters<T>): void => {
    // Handle zero limit case - just call the function
    if (limit <= 0) {
      func(...args)
      return
    }

    if (!inThrottle) {
      // Not in throttle window - execute immediately
      func(...args)
      inThrottle = true
      lastArgs = null

      // Clear any existing timeout and schedule new window end
      if (timeout) {
        clearTimeout(timeout)
      }

      timeout = setTimeout(onWindowEnd, limit)
    } else {
      // Inside throttle window - buffer latest args for trailing
      lastArgs = args
    }
  }

  throttled.cancel = (): void => {
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
    inThrottle = false
    lastArgs = null
  }

  throttled.pending = (): boolean => inThrottle

  return throttled as typeof throttled & ((...args: Parameters<T>) => void)
}

/**
 * Memoize function with cache key generator and size limit - 优化版本
 *
 * 命名边界（R170-A #9）：本 `memoize` 是**通用同步缓存**（接受任意同步函数，options 为
 * key/cache/ttl/maxSize/cacheErrors，返回带 clear/size/has/delete 的函数）。
 * 与 `src/lib/db/cache.ts` 的 `memoize`（仅异步函数、options 为 MemoizationOptions、转发内部
 * MemoizationCache 类）仅 API 外形相似、底层两套实现，**不等价，不可互换**。
 * 本轮只加注释不改名：两处调用面均不小且签名不同，改名需调用点迁移+测试，另行立项。
 *
 * 优化点:
 * 1. 使用 WeakMap 避免内存泄漏（当参数是对象时）
 * 2. 简化 LRU 实现，避免频繁的 index 重建
 * 3. 减少不必要的操作和内存分配
 *
 * @template T - Function type
 * @param {T} func - Function to memoize
 * @param {Object} options - Configuration options
 * @param {Function} options.key - Optional key generator function
 * @param {Map} options.cache - Optional custom cache instance
 * @param {number} options.ttl - Time-to-live in milliseconds
 * @param {number} options.maxSize - Maximum cache size (default: 50)
 * @param {boolean} options.cacheErrors - Whether to cache errors (default: false)
 * @returns {Function} Memoized function with clear(), size, has(), delete() methods
 * @example
 * const expensiveCalc = memoize((n: number) => {
 *   return Array(n).fill(0).reduce((a, b, i) => a + i, 0);
 * }, { maxSize: 100 });
 */
export function memoize<T extends (...args: unknown[]) => unknown>(
  func: T,
  options?: {
    key?: (...args: Parameters<T>) => string
    cache?: Map<string, { value: ReturnType<T>; lastAccess: number; expiresAt?: number }>
    ttl?: number
    maxSize?: number
    cacheErrors?: boolean
  }
): ((...args: Parameters<T>) => ReturnType<T>) & {
  clear: () => void
  size: number
  has: (...args: Parameters<T>) => boolean
  delete: (...args: Parameters<T>) => void
} {
  const { key: keyFn, cache: externalCache, ttl, maxSize = 50, cacheErrors = false } = options || {}

  const cache =
    externalCache ||
    new Map<string, { value: ReturnType<T>; lastAccess: number; expiresAt?: number }>()

  const getCacheKey = (...args: Parameters<T>): string => {
    return keyFn ? keyFn(...args) : JSON.stringify(args)
  }

  const memoized = (...args: Parameters<T>): ReturnType<T> => {
    const cacheKey = getCacheKey(...args)
    const entry = cache.get(cacheKey)

    // Check if entry exists and is valid
    if (entry) {
      // Check TTL expiration
      if (ttl && entry.expiresAt && Date.now() > entry.expiresAt) {
        cache.delete(cacheKey)
      } else {
        // Update last access time
        entry.lastAccess = Date.now()

        // If cached value is an error, throw it
        if (entry.value instanceof Error) {
          throw entry.value
        }
        return entry.value
      }
    }

    const result = func(...args) as ReturnType<T>

    // LRU 淘汰策略
    if (cache.size >= maxSize && !cache.has(cacheKey)) {
      // 找到最老的条目并删除
      let oldestKey: string | null = null
      let oldestTime = Infinity

      for (const [k, v] of cache.entries()) {
        if (v.lastAccess < oldestTime) {
          oldestTime = v.lastAccess
          oldestKey = k
        }
      }

      if (oldestKey) {
        cache.delete(oldestKey)
      }
    }

    cache.set(cacheKey, {
      value: result,
      lastAccess: Date.now(),
      expiresAt: ttl ? Date.now() + ttl : undefined,
    })

    return result
  }

  // Wrap to handle error caching
  const wrapped = (...args: Parameters<T>): ReturnType<T> => {
    try {
      return memoized(...args)
    } catch (error) {
      // If cacheErrors is enabled, cache error
      if (cacheErrors) {
        const cacheKey = getCacheKey(...args)
        const entry = cache.get(cacheKey)

        if (!entry) {
          // Cache error
          cache.set(cacheKey, {
            value: error as ReturnType<T>,
            lastAccess: Date.now(),
            expiresAt: ttl ? Date.now() + ttl : undefined,
          })
        }
      }
      throw error
    }
  }

  // Add helper methods
  wrapped.clear = (): void => {
    cache.clear()
  }

  Object.defineProperty(wrapped, 'size', {
    get: () => cache.size,
    enumerable: true,
    configurable: true,
  })

  wrapped.has = (...args: Parameters<T>): boolean => {
    const cacheKey = getCacheKey(...args)
    const entry = cache.get(cacheKey)

    if (!entry) return false

    // Check TTL expiration
    if (ttl && entry.expiresAt && Date.now() > entry.expiresAt) {
      cache.delete(cacheKey)
      return false
    }

    return true
  }

  wrapped.delete = (...args: Parameters<T>): void => {
    const cacheKey = getCacheKey(...args)
    cache.delete(cacheKey)
  }

  return wrapped as ((...args: Parameters<T>) => ReturnType<T>) & {
    clear: () => void
    size: number
    has: (...args: Parameters<T>) => boolean
    delete: (...args: Parameters<T>) => void
  }
}

/**
 * Sleep for a specified duration
 * @param {number} ms - Duration in milliseconds
 * @returns {Promise<void>} Promise that resolves after duration
 * @example
 * await sleep(1000); // Sleep for 1 second
 */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Retry a function with exponential backoff - 兼容转发层
 *
 * 唯一实现位于 ./retry（对象参数版，支持抖动/条件重试/超时/进度回调）。
 * 本函数保留旧的位置参数签名仅为向后兼容，语义逐项等价于旧内联实现：
 * - `maxRetries` 是总尝试次数（含首次），转 retry.ts 的 maxRetries=总尝试-1
 *   （retry.ts 的 maxRetries 是"首次失败后最多再试次数"）
 * - 旧实现对任何失败都无条件重试（不按错误类型/状态码过滤）
 * - 旧实现延迟为确定性 delay * 2^attempt（无抖动），转发时关闭 jitter
 * - 旧 onRetry 签名为 (error, attempt)，retry.ts 为 (attempt, error, delay)，
 *   这里按旧顺序回调；延迟仅在确实会重试时计算/等待（与旧实现同）
 *
 * @deprecated 请直接使用 @/lib/utils/retry 的对象参数版 retry
 */
export async function retry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  delay: number = 1000,
  maxDelay: number = 30000,
  onRetry?: (error: Error, attempt: number) => void
): Promise<T> {
  const totalAttempts = Math.max(1, Math.floor(maxRetries) || 1)

  return retryWithOptions(fn, {
    // retry.ts: while (attempt <= maxRetries) -> 共 maxRetries+1 次尝试
    maxRetries: totalAttempts - 1,
    initialDelay: delay,
    maxDelay,
    backoffFactor: 2,
    // 旧实现无抖动：确定性延迟 delay * 2^(attempt-1)，与 retry.ts 的
    // initialDelay * backoffFactor^(attempt-1) 在 jitter=false 时一致
    jitter: false,
    shouldRetry: (error, attempt) => {
      // 旧实现无条件重试（attempt 为当前次序，1 起）；上限由 maxRetries 控制，
      // 这里再兜底防止 attempt 超界时继续
      return attempt < totalAttempts
    },
    onRetry: onRetry
      ? (attempt, error) => {
          onRetry(error as Error, attempt)
        }
      : undefined,
  })
}

// Re-export cache utilities for backward compatibility
export { LRUCache, createCache }
