/**
 * User Timing API Utilities
 * 提供精确的性能标记和测量功能
 * 
 * 功能：
 * - Performance Mark 精确计时
 * - Performance Measure 跨标记测量
 * - 获取 Performance Observer 数据
 * - 自定义时间线记录
 */

import { useEffect, useRef, useCallback } from 'react';

// ============================================
// 类型定义
// ============================================

export interface TimingMark {
  name: string;
  startTime: number;
  duration?: number;
  detail?: Record<string, unknown>;
}

export interface TimingMeasure {
  name: string;
  duration: number;
  startTime: number;
  endTime: number;
  detail?: Record<string, unknown>;
}

export interface TimingEntry {
  entryType: 'mark' | 'measure';
  name: string;
  startTime: number;
  duration?: number;
  detail?: Record<string, unknown>;
}

// ============================================
// 浏览器支持检测（动态检查，用于测试）
// ============================================

function isPerformanceSupported(): boolean {
  return typeof performance !== 'undefined';
}

function isPerformanceObserverSupported(): boolean {
  return typeof PerformanceObserver !== 'undefined';
}

// ============================================
// Performance Mark API
// ============================================

export function performanceMark(
  name: string,
  options?: PerformanceMarkOptions
): PerformanceMark | null {
  if (!isPerformanceSupported()) {
    console.warn('[UserTiming] performance.mark not supported');
    return null;
  }

  try {
    const mark = performance.mark(name, options);
    return mark;
  } catch (error) {
    console.error('[UserTiming] Failed to create mark:', error);
    return null;
  }
}

export function performanceClearMark(name?: string): void {
  if (!isPerformanceSupported()) return;

  try {
    if (name) {
      performance.clearMarks(name);
    } else {
      performance.clearMarks();
    }
  } catch (error) {
    console.error('[UserTiming] Failed to clear mark:', error);
  }
}

// ============================================
// Performance Measure API
// ============================================

export function performanceMeasure(
  name: string,
  startMark: string,
  endMark?: string
): PerformanceMeasure | null {
  if (!isPerformanceSupported()) {
    console.warn('[UserTiming] performance.measure not supported');
    return null;
  }

  try {
    const measure = endMark
      ? performance.measure(name, startMark, endMark)
      : performance.measure(name, startMark);
    return measure;
  } catch (error) {
    console.error('[UserTiming] Failed to create measure:', error);
    return null;
  }
}

export function performanceClearMeasure(name?: string): void {
  if (!isPerformanceSupported()) return;

  try {
    if (name) {
      performance.clearMeasures(name);
    } else {
      performance.clearMeasures();
    }
  } catch (error) {
    console.error('[UserTiming] Failed to clear measure:', error);
  }
}

// ============================================
// 获取 Performance Entries
// ============================================

export function getEntriesByType(type: string): PerformanceEntry[] {
  if (!isPerformanceSupported()) return [];

  try {
    return performance.getEntriesByType(type);
  } catch (error) {
    console.error('[UserTiming] Failed to get entries:', error);
    return [];
  }
}

export function getEntriesByName(name: string, type?: string): PerformanceEntry[] {
  if (!isPerformanceSupported()) return [];

  try {
    if (type) {
      return performance.getEntriesByName(name, type);
    }
    return performance.getEntriesByName(name);
  } catch (error) {
    console.error('[UserTiming] Failed to get entries by name:', error);
    return [];
  }
}

/**
 * 获取 Performance Entries（统一入口）
 * - 传入 type 时按类型获取
 * - 不传 type 时获取全部 entries
 * - 环境不支持时返回 null
 */
export function getPerformanceEntries(type?: string): PerformanceEntry[] | null {
  if (!isPerformanceSupported()) return null;

  try {
    if (type) {
      return performance.getEntriesByType(type);
    }
    return performance.getEntries();
  } catch (error) {
    console.error('[UserTiming] Failed to get entries:', error);
    return null;
  }
}

/**
 * 按名称获取 Performance Entries
 * 环境不支持时返回 null
 */
export function getPerformanceEntriesByName(
  name: string,
  type?: string
): PerformanceEntry[] | null {
  if (!isPerformanceSupported()) return null;

  try {
    if (type) {
      return performance.getEntriesByName(name, type);
    }
    return performance.getEntriesByName(name);
  } catch (error) {
    console.error('[UserTiming] Failed to get entries by name:', error);
    return null;
  }
}

export function getMarks(_name?: string): PerformanceMark[] {
  return getEntriesByType('mark') as PerformanceMark[];
}

export function getMeasures(_name?: string): PerformanceMeasure[] {
  return getEntriesByType('measure') as PerformanceMeasure[];
}

// ============================================
// Performance Observer
// ============================================

type PerformanceObserverCallback = (entries: PerformanceEntry[]) => void;

export function observePerformance(
  entryTypes: string[],
  callback: PerformanceObserverCallback
): PerformanceObserver | null {
  if (!isPerformanceObserverSupported()) {
    console.warn('[UserTiming] PerformanceObserver not supported');
    return null;
  }

  try {
    const observer = new PerformanceObserver((list) => {
      callback(list.getEntries());
    });

    entryTypes.forEach((type) => {
      observer.observe({ type, buffered: true });
    });

    return observer;
  } catch (error) {
    console.error('[UserTiming] Failed to create observer:', error);
    return null;
  }
}

// ============================================
// React Hooks
// ============================================

/**
 * Hook for using Performance Marks
 */
export function usePerformanceMark(name: string, enabled: boolean = true) {
  const startTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled || !isPerformanceSupported()) return;

    startTimeRef.current = performance.now();

    performanceMark(`${name}-start`);

    return () => {
      performanceMark(`${name}-end`);
    };
  }, [name, enabled]);

  const measure = useCallback(() => {
    if (!isPerformanceSupported()) return null;

    return performanceMeasure(
      `${name}-duration`,
      `${name}-start`,
      `${name}-end`
    );
  }, [name]);

  return { measure };
}

/**
 * Hook for measuring component render time
 */
export function useRenderTiming(componentName: string) {
  const markStart = `${componentName}-render-start`;
  const markEnd = `${componentName}-render-end`;

  useEffect(() => {
    if (!isPerformanceSupported()) return;

    performanceMark(markStart);

    return () => {
      performanceMark(markEnd);
    };
  }, [markStart, markEnd]);

  const getRenderDuration = useCallback(() => {
    if (!isPerformanceSupported()) return 0;

    const entries = getEntriesByName(markEnd, 'mark');
    if (entries.length === 0) return 0;

    return entries[entries.length - 1].startTime;
  }, [markEnd]);

  return { getRenderDuration };
}

/**
 * Hook for observing long tasks
 */
export function useLongTaskObserver(callback: (duration: number) => void) {
  useEffect(() => {
    if (!isPerformanceObserverSupported()) return;

    const observer = new PerformanceObserver((list) => {
      list.getEntries().forEach((entry) => {
        if (entry.entryType === 'longtask' && entry.duration > 50) {
          callback(entry.duration);
        }
      });
    });

    observer.observe({ type: 'longtask', buffered: true });

    return () => observer.disconnect();
  }, [callback]);
}

/**
 * Hook for observing layout shifts
 */
export function useLayoutShiftObserver(callback: (value: number) => void) {
  useEffect(() => {
    if (!isPerformanceObserverSupported()) return;

    const observer = new PerformanceObserver((list) => {
      list.getEntries().forEach((entry) => {
        const lsEntry = entry as PerformanceEntry & { value: number; hadRecentInput?: boolean };
        if (!lsEntry.hadRecentInput) {
          callback(lsEntry.value);
        }
      });
    });

    observer.observe({ type: 'layout-shift', buffered: true });

    return () => observer.disconnect();
  }, [callback]);
}

/**
 * Hook for timing async operations
 */
export function useAsyncTiming(operationName: string) {
  const startRef = useRef<number>(0);

  const startTiming = useCallback(() => {
    if (isPerformanceSupported()) {
      startRef.current = performance.now();
      performanceMark(`${operationName}-async-start`);
    }
  }, [operationName]);

  const endTiming = useCallback(() => {
    if (!isPerformanceSupported() || startRef.current === 0) return 0;

    performanceMark(`${operationName}-async-end`);

    const measure = performanceMeasure(
      `${operationName}-async-duration`,
      `${operationName}-async-start`,
      `${operationName}-async-end`
    );

    startRef.current = 0;
    return measure?.duration || 0;
  }, [operationName]);

  return { startTiming, endTiming };
}

// ============================================
// Timing Utilities
// ============================================

/**
 * 高阶函数：自动计时装饰器
 */
export function withTiming<T extends (...args: unknown[]) => unknown>(
  fn: T,
  name: string
): T {
  return ((...args: Parameters<T>) => {
    if (!isPerformanceSupported()) {
      return fn(...args);
    }

    const startMark = `${name}-start`;
    const endMark = `${name}-end`;

    const finish = (): void => {
      performanceMark(endMark);
      performanceMeasure(`${name}-duration`, startMark, endMark);
    };

    performanceMark(startMark);

    try {
      const result = fn(...args);

      // 处理 Promise 返回值
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        return (result as Promise<unknown>).then((value: unknown) => {
          finish();
          return value;
        }).catch((error: unknown) => {
          finish();
          throw error;
        });
      }

      finish();
      return result;
    } catch (error) {
      finish();
      throw error;
    }
  }) as T;
}

/**
 * 创建带计时的 API 请求函数
 */
export function createTimedFetch(name: string) {
  return async function timedFetch(
    input: RequestInfo,
    init?: RequestInit
  ): Promise<Response> {
    if (!isPerformanceSupported()) {
      return fetch(input, init);
    }

    const startMark = `${name}-fetch-start`;
    const endMark = `${name}-fetch-end`;

    performanceMark(startMark);

    try {
      const response = await fetch(input, init);
      performanceMark(endMark);
      performanceMeasure(`${name}-fetch-duration`, startMark, endMark);
      return response;
    } catch (error) {
      performanceMark(endMark);
      performanceMeasure(`${name}-fetch-duration`, startMark, endMark);
      throw error;
    }
  };
}

/**
 * 获取 Navigation Timing 数据
 */
export function getNavigationTiming(): PerformanceNavigationTiming | null {
  if (!isPerformanceSupported()) return null;

  const entries = performance.getEntriesByType('navigation');
  return entries.length > 0 ? entries[0] as PerformanceNavigationTiming : null;
}

/**
 * 获取 Resource Timing 数据
 */
export function getResourceTiming(
  urlPattern?: string | RegExp
): PerformanceResourceTiming[] {
  if (!isPerformanceSupported()) return [];

  let entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];

  if (urlPattern) {
    const regex = urlPattern instanceof RegExp ? urlPattern : new RegExp(urlPattern);
    entries = entries.filter((entry) => regex.test(entry.name));
  }

  return entries;
}

/**
 * 获取全部 Navigation Timing Entries
 * 与 getNavigationTiming()（返回单条）互补；无数据或环境不支持时返回 null
 */
export function getNavigationTimingEntries(): PerformanceNavigationTiming[] | null {
  if (!isPerformanceSupported()) return null;

  try {
    const entries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return entries.length > 0 ? entries : null;
  } catch (error) {
    console.error('[UserTiming] Failed to get navigation timing:', error);
    return null;
  }
}

/**
 * 格式化 Duration
 *
 * R287-A 修复说明：
 * - 原先这里是 `export { formatDuration } from '@/lib/utils/format'`（纯再导出）。
 *   该写法**不在本文件作用域内建立绑定**，导致下方 `timing` 默认导出对象里的
 *   `formatDuration` shorthand 触发 TS18004（No value exists in scope for the
 *   shorthand property 'formatDuration'）。
 * - 恢复 `145530b862^` 的本地实现：既消除 TS18004（shorthash 有了真实绑定），
 *   又保持 `@/lib/timing` 的既有对外行为契约不变
 *   （0ms / <1ms→μs / <1s→ms 固定 1 位 / <60s→s 固定 2 位 / 其余→min 固定 1 位），
 *   `src/lib/timing.test.ts` 与 `src/lib/__tests__/timing.test.ts` 锁定的正是这套输出。
 * - 注：`@/lib/utils/format` 的 compact 风格在 ms<10 用 2 位小数、s≥10 用 1 位小数，
 *   与本模块**不等价**；T894 报告提出的「收敛为单一实现」仍属待办（需先统一锁定测试）。
 */
export function formatDuration(ms: number): string {
  if (ms === 0) {
    return '0ms';
  }
  if (ms < 1) {
    return `${(ms * 1000).toFixed(0)}μs`;
  }
  if (ms < 1000) {
    return `${ms.toFixed(1)}ms`;
  }
  if (ms < 60000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${(ms / 60000).toFixed(1)}min`;
}

/**
 * 格式化时间（输入单位：微秒 μs）
 *
 * - < 1000μs      → `xxxμs`
 * - < 1000000μs   → `x.xxms`
 * - < 60000000μs  → `x.xxs`
 * - 其余          → `x.xxm`
 *
 * 与 formatDuration(ms) 互补：后者以毫秒为输入单位。
 */
export function formatTime(microseconds: number): string {
  if (!Number.isFinite(microseconds)) {
    return '0ms';
  }
  if (microseconds === 0) {
    return '0ms';
  }
  if (microseconds < 1000) {
    return `${microseconds.toFixed(0)}μs`;
  }
  if (microseconds < 1000000) {
    return `${(microseconds / 1000).toFixed(2)}ms`;
  }
  if (microseconds < 60000000) {
    return `${(microseconds / 1000000).toFixed(2)}s`;
  }
  return `${(microseconds / 60000000).toFixed(2)}m`;
}

/**
 * 创建 PerformanceObserver
 * 与 observePerformance() 互补：这里由调用方自行决定 observe 哪些类型。
 *
 * @param callback 收到 entries 列表时的回调
 * @param entryTypes 需要监听(entry types)的类型列表，默认 ['mark', 'measure']
 * @returns PerformanceObserver 实例；环境不支持或创建失败时返回 null
 */
export function createPerformanceObserver(
  callback?: (entries: PerformanceEntry[]) => void,
  entryTypes: string[] = ['mark', 'measure']
): PerformanceObserver | null {
  if (!isPerformanceObserverSupported()) {
    console.warn('[UserTiming] PerformanceObserver not supported');
    return null;
  }

  try {
    const observer = new PerformanceObserver((list) => {
      if (callback) {
        callback(list.getEntries());
      }
    });

    entryTypes.forEach((type) => {
      observer.observe({ type, buffered: true });
    });

    return observer;
  } catch (error) {
    console.error('[UserTiming] Failed to create observer:', error);
    return null;
  }
}

// ============================================
// 导出
// ============================================

const timing = {
  // Mark APIs
  mark: performanceMark,
  clearMark: performanceClearMark,
  
  // Measure APIs
  measure: performanceMeasure,
  clearMeasure: performanceClearMeasure,
  
  // Entries
  getEntriesByType,
  getEntriesByName,
  getMarks,
  getMeasures,
  
  // Observer
  observe: observePerformance,
  
  // Hooks
  usePerformanceMark,
  useRenderTiming,
  useLongTaskObserver,
  useLayoutShiftObserver,
  useAsyncTiming,
  
  // Utilities
  withTiming,
  createTimedFetch,
  getNavigationTiming,
  getResourceTiming,
  formatDuration,
}

export default timing
