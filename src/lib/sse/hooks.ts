/**
 * SSE Hooks
 * React hooks for Server-Sent Events
 */

'use client'

import { useEffect, useState, useCallback, useRef } from 'react'

/**
 * SSE connection state
 */
export type SSEConnectionState = 'connecting' | 'connected' | 'disconnected' | 'error'

/**
 * SSE connection state
 */
export interface SSEState<_T = unknown> {
  state: SSEConnectionState
  isConnected: boolean
  isLoading: boolean
  error: Error | null
  data: string | null
  disconnect: () => void
  reconnect: () => void
}

/**
 * SSE hook options
 */
export interface SSEOptions<T> {
  enabled?: boolean
  onMessage?: (data: T) => void
  onOpen?: () => void
  onError?: (error: Error) => void
}

/**
 * Generic SSE hook for custom endpoints
 */
export function useSSE<T = unknown>(url: string, options: SSEOptions<T> = {}): SSEState<T> {
  const { enabled = true, onMessage, onOpen, onError } = options
  const [sseState, setSSEState] = useState<SSEState<T>>(() => ({
    state: 'disconnected',
    isConnected: false,
    isLoading: false,
    error: null,
    data: null,
    disconnect: () => {},
    reconnect: () => {},
  }))
  const eventSourceRef = useRef<EventSource | null>(null)

  const disconnect = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close()
      eventSourceRef.current = null
      setSSEState(prev => ({ ...prev, state: 'disconnected', isConnected: false }))
    }
  }, [])

  const reconnect = useCallback(() => {
    disconnect()
    setSSEState(prev => ({ ...prev, state: 'connecting', isLoading: true, error: null }))
  }, [disconnect])

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return

    // 将 'connecting' 状态更新推迟到微任务中执行：
    // EventSource 的 open/message/error 回调本身也是异步派发的，
    // 因此状态机的可观察顺序不变，但避免了 effect 体内的同步 setState
    // （react-hooks/set-state-in-effect 规则告警的级联渲染）。
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      // 若同步触发的 onopen/onerror 已把状态推进到终态，微任务不得回刷为 connecting，
      // 否则短连接/立即错误场景下会把 error 覆盖成 connecting（es.onerror 先于微任务执行）。
      setSSEState(prev =>
        prev.state === 'disconnected' || prev.state === 'connecting'
          ? { ...prev, state: 'connecting', isLoading: true }
          : prev
      )
    })

    const eventSource = new EventSource(url)
    eventSourceRef.current = eventSource

    eventSource.onopen = () => {
      setSSEState(prev => ({
        ...prev,
        state: 'connected',
        isConnected: true,
        isLoading: false,
        error: null,
      }))
      onOpen?.()
    }

    eventSource.onmessage = event => {
      try {
        const parsed = JSON.parse(event.data) as T
        setSSEState(prev => ({ ...prev, data: JSON.stringify(parsed, null, 2) }))
        onMessage?.(parsed)
      } catch {
        // If not JSON, pass the raw data as string
        setSSEState(prev => ({ ...prev, data: event.data }))
        onMessage?.(event.data as unknown as T)
      }
    }

    eventSource.onerror = () => {
      const error = new Error('SSE connection error')
      setSSEState(prev => ({
        ...prev,
        state: 'error',
        isConnected: false,
        isLoading: false,
        error,
      }))
      onError?.(error)
    }

    return () => {
      cancelled = true
      eventSource.close()
      eventSourceRef.current = null
    }
  }, [url, enabled, onMessage, onOpen, onError])

  return {
    ...sseState,
    disconnect,
    reconnect,
  }
}

/**
 * Health SSE hook
 * Monitors application health via SSE
 */
export function useHealthSSE(
  enabled: boolean = true
): SSEState & { health: Record<string, unknown> | null } {
  const [health, setHealth] = useState<Record<string, unknown> | null>(null)

  const handleMessage = useCallback((data: Record<string, unknown>) => {
    setHealth(data)
  }, [])

  const state = useSSE<Record<string, unknown>>('/api/health/stream', {
    enabled,
    onMessage: handleMessage,
  })

  return {
    ...state,
    health,
  }
}
