/**
 * Code Splitting Module
 * 代码分割模块
 *
 * 提供动态导入、组件懒加载、预取等代码分割能力。
 * 基于 Next.js dynamic() 和 React.lazy 实现。
 */

import dynamic from 'next/dynamic'
import { lazy, Suspense, useCallback, useEffect, useState, ComponentType, ReactNode } from 'react'

// ============================================
// 类型定义
// ============================================

export interface LazyComponentOptions {
  /** 加载时的降级组件 */
  fallback?: ReactNode
  /** 是否开启 SSR */
  ssr?: boolean
  /** Webpack chunk 命名 */
  chunkName?: string
  /** 加载超时时间 (ms) */
  loadingTimeout?: number
}

export interface DynamicImportConfig {
  /** 导入函数 */
  importer: () => Promise<{ default: ComponentType<unknown> }>
  /** 加载选项 */
  options?: LazyComponentOptions
}

// ============================================
// 动态导入缓存
// ============================================

const loadedChunks = new Map<string, Promise<unknown>>()
const preloadedModules = new Set<string>()

/**
 * 缓存动态导入结果，避免重复加载
 */
export function cachedDynamicImport<T>(chunkId: string, importer: () => Promise<T>): Promise<T> {
  if (!loadedChunks.has(chunkId)) {
    loadedChunks.set(chunkId, importer())
  }
  return loadedChunks.get(chunkId) as Promise<T>
}

/**
 * 清除缓存的动态导入
 */
export function clearDynamicImportCache(chunkId?: string) {
  if (chunkId) {
    loadedChunks.delete(chunkId)
  } else {
    loadedChunks.clear()
  }
}

// ============================================
// 懒加载组件包装器 (React.lazy + Suspense)
// ============================================

/**
 * 使用 React.lazy 创建懒加载组件
 * 自动包含加载状态和错误处理
 */
export function createLazyComponent<P extends object>(
  dynamicImport: () => Promise<{ default: ComponentType<P> }>,
  options: LazyComponentOptions = {}
) {
  const { fallback, ssr = false } = options

  const LazyComponent = lazy(dynamicImport)

  const WrappedComponent = (props: P & { children?: ReactNode }) => {
    return (
      <Suspense
        fallback={
          fallback ||
          <div className="h-32 animate-pulse rounded bg-gray-200 dark:bg-gray-700 flex items-center justify-center">
            <span className="text-gray-500">Loading...</span>
          </div>
        }
      >
        <LazyComponent {...(props as P)} />
      </Suspense>
    )
  }

  WrappedComponent.displayName = `LazyComponent(${options.chunkName || 'Unknown'})`

  return WrappedComponent
}

// ============================================
// Next.js Dynamic Import 封装
// ============================================

/**
 * 使用 Next.js dynamic() 创建懒加载组件
 * 支持 SSR 控制和自定义 loading 组件
 */
export function createNextLazyComponent<P extends object>(
  importFn: () => Promise<{ default: ComponentType<P> }>,
  options: LazyComponentOptions = {}
) {
  const { fallback, ssr = false, chunkName } = options

  const DynamicComponent = dynamic(importFn, {
    loading: () => (
      <div className="h-32 animate-pulse rounded bg-gray-200 dark:bg-gray-700 flex items-center justify-center">
        <span className="text-gray-500">{chunkName || 'Loading...'}</span>
      </div>
    ),
    ssr,
  })

  const WrappedComponent = (props: P) => {
    if (fallback) {
      return (
        <Suspense fallback={fallback}>
          <DynamicComponent {...props} />
        </Suspense>
      )
    }
    return <DynamicComponent {...props} />
  }

  WrappedComponent.displayName = `NextLazyComponent(${chunkName || 'Unknown'})`

  return WrappedComponent
}

// ============================================
// 预加载管理器
// ============================================

export interface PreloadConfig {
  /** 优先级 */
  priority: 'high' | 'low' | 'auto'
  /** 超时时间 (ms) */
  timeout?: number
}

/**
 * 预加载单个模块
 */
export function preloadModule(
  chunkId: string,
  importer: () => Promise<unknown>,
  config: PreloadConfig = { priority: 'auto' }
): void {
  // 避免重复预加载
  if (preloadedModules.has(chunkId)) {
    return
  }

  const doPreload = () => {
    preloadedModules.add(chunkId)
    cachedDynamicImport(chunkId, importer)
  }

  if (config.priority === 'high') {
    // 高优先级立即加载
    doPreload()
  } else if (config.priority === 'low') {
    // 低优先级等待空闲时加载
    if (typeof requestIdleCallback !== 'undefined') {
      requestIdleCallback(() => doPreload(), { timeout: config.timeout || 2000 })
    } else {
      setTimeout(doPreload, 100)
    }
  } else {
    // 自动优先级：根据网络状况决定
    const connection = (navigator as Navigator & { connection?: { effectiveType?: string } })
      .connection
    if (connection?.effectiveType === '4g' || connection?.effectiveType === '5g') {
      doPreload()
    } else {
      // 网络较慢时延迟预加载
      setTimeout(doPreload, 500)
    }
  }
}

/**
 * 批量预加载模块
 */
export function preloadModules(
  modules: Array<{ chunkId: string; importer: () => Promise<unknown> }>,
  config: PreloadConfig = { priority: 'low' }
): void {
  modules.forEach(({ chunkId, importer }) => {
    preloadModule(chunkId, importer, config)
  })
}

// ============================================
// 页面级懒加载 Hook
// ============================================

export interface UseAsyncImportResult<T> {
  component: ComponentType<T> | null
  loading: boolean
  error: Error | null
  retry: () => void
}

/**
 * 异步导入 Hook，用于在客户端动态加载组件
 */
export function useAsyncImport<T>(
  importFn: () => Promise<{ default: ComponentType<T> }>,
  options: { preload?: boolean } = {}
): UseAsyncImportResult<T> {
  const [state, setState] = useState<UseAsyncImportResult<T>>({
    component: null,
    loading: true,
    error: null,
    retry: () => {},
  })

  const load = useCallback(async () => {
    setState(prev => ({ ...prev, loading: true, error: null }))
    try {
      const module = await importFn()
      setState({
        component: module.default,
        loading: false,
        error: null,
        retry: load,
      })
    } catch (error) {
      setState(prev => ({
        ...prev,
        loading: false,
        error: error instanceof Error ? error : new Error(String(error)),
        retry: load,
      }))
    }
  }, [importFn])

  useEffect(() => {
    load()
    if (options.preload) {
      preloadModule('useAsyncImport-' + importFn.toString(), importFn, {
        priority: 'high',
      })
    }
  }, [load, options.preload])

  return state
}

// ============================================
// 默认导出
// ============================================

export const codeSplitter = {
  createLazyComponent,
  createNextLazyComponent,
  preloadModule,
  preloadModules,
  cachedDynamicImport,
  clearDynamicImportCache,
  useAsyncImport,
}

export default codeSplitter
