/**
 * SSE Hooks
 * React hooks for Server-Sent Events
 */

'use client'

import { useEffect, useState, useCallback, useRef } from 'react'

import { parseSSEMessage, type SSEMessage } from '@/lib/sse/utils'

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
 * Metadata of a received SSE event.
 *
 * `event` is the SSE `event:` field (undefined for the default `message` type),
 * `id` is the SSE `id:` field (falls back to the native `lastEventId`).
 */
export interface SSEEventMeta {
  event?: string
  id?: string
  data: unknown
}

/**
 * SSE hook options
 */
export interface SSEOptions<T> {
  enabled?: boolean
  onMessage?: (data: T) => void
  onOpen?: () => void
  onError?: (error: Error) => void
  /**
   * Optional list of named event types (`event: xxx`) to subscribe to.
   * Named events are not delivered to `onmessage` by the browser, so they have
   * to be registered explicitly. Unknown/unsupported EventSource
   * implementations are silently ignored (feature detection).
   */
  eventTypes?: string[]
  /**
   * Optional callback receiving the full event metadata (type / id / payload).
   * Used when the parsed `event:` / `id:` fields must be observed without
   * changing the shape of the returned state object.
   */
  onEvent?: (meta: SSEEventMeta) => void
}

/**
 * Split a payload into its SSE data lines.
 *
 * Comment lines (leading `:`) are used by servers as keep-alives and carry no
 * payload — they are dropped here so a keep-alive frame never turns into a
 * bogus message.
 */
function splitPayloadLines(payload: string): string[] {
  return payload
    .split(/\r\n|\n|\r/)
    .filter(line => !line.startsWith(':'))
}

/**
 * Rebuild a standard SSE frame out of the raw payload the browser already
 * un-framed for us.
 *
 * The browser joins multiple `data:` fields of one frame with `\n` and strips
 * the trailing newline, so `event.data` is the *payload text* of the frame,
 * not a frame. Feeding it back through {@link parseSSEMessage} therefore
 * requires re-adding the `data:` field prefix to every line — which is exactly
 * what the wire format looked like before the browser processed it.
 */
function toSSEFrame(dataLines: string[]): string {
  return dataLines.map(line => `data: ${line}`).join('\n')
}

/**
 * Parse an SSE payload with the shared parsing layer
 * ({@link parseSSEMessage}) so that hook-side semantics (multi-line data,
 * `event:` / `id:` fields, comment lines) match the rest of the SSE stack.
 *
 * Returns `null` when the payload carries no data at all (pure keep-alive).
 */
function parseSSEEvent(payload: string): { message: SSEMessage; text: string } | null {
  const dataLines = splitPayloadLines(payload)
  if (dataLines.length === 0) return null

  const text = dataLines.join('\n')
  const message = parseSSEMessage(toSSEFrame(dataLines))
  if (!message) return null

  return { message, text }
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

  // Keep the optional, non-connection-affecting options in a ref so that
  // changing them never tears down an established connection (the effect
  // dependencies stay exactly as before — backwards compatible).
  const optionsRef = useRef<{ eventTypes?: string[]; onEvent?: (meta: SSEEventMeta) => void }>({
    eventTypes: options.eventTypes,
    onEvent: options.onEvent,
  })

  useEffect(() => {
    optionsRef.current = {
      eventTypes: options.eventTypes,
      onEvent: options.onEvent,
    }
  }, [options.eventTypes, options.onEvent])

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

    /**
     * Handle one incoming SSE event.
     *
     * The payload is parsed through the shared {@link parseSSEMessage} layer so
     * multi-line `data:` payloads, `event:` / `id:` fields and comment
     * (keep-alive) lines are interpreted exactly like on the server side.
     */
    const handleEvent = (
      rawData: string,
      eventType?: string,
      lastEventId?: string
    ): void => {
      const parsed = parseSSEEvent(rawData)

      // A pure keep-alive / comment frame carries no data → nothing to deliver.
      if (!parsed) return

      const { message, text } = parsed

      // Distinguish "was valid JSON" from "fell back to the raw text":
      // parseSSEMessage falls back to the raw payload text when JSON.parse
      // throws, and a JSON *string* payload never equals its own raw text.
      const payload = message.data
      const isJson = typeof payload !== 'string' || payload !== text

      setSSEState(prev => ({
        ...prev,
        data: isJson ? JSON.stringify(payload, null, 2) : text,
      }))

      onMessage?.((isJson ? payload : text) as T)

      optionsRef.current.onEvent?.({
        event: eventType ?? message.event,
        id: message.id ?? lastEventId,
        data: isJson ? payload : text,
      })
    }

    const toRawData = (event: { data?: unknown; lastEventId?: string }): string => {
      const data = event?.data
      return typeof data === 'string' ? data : String(data ?? '')
    }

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
      handleEvent(toRawData(event), undefined, event?.lastEventId)
    }

    // Named events (`event: xxx`) are not routed to `onmessage` by the
    // browser — subscribe to them explicitly when the caller asked for it.
    const eventTypes = optionsRef.current.eventTypes
    if (eventTypes && eventTypes.length > 0 && typeof eventSource.addEventListener === 'function') {
      for (const type of eventTypes) {
        eventSource.addEventListener(type, event => {
          handleEvent(toRawData(event as { data?: unknown; lastEventId?: string }), type, event?.lastEventId)
        })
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
