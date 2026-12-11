/**
 * 简洁的 WebSocket Hook
 *
 * 提供简单易用的 WebSocket API，支持自定义事件监听
 * 适用于不需要复杂功能（如自动重连、心跳等）的场景
 */

'use client'

import { useEffect, useRef, useCallback, useState } from 'react'
import { logger } from '@/lib/logger'
import type { WebSocketMessage } from './types'

// ============================================================================
// 类型定义
// ============================================================================

export type WebSocketStatus = 'connecting' | 'open' | 'closing' | 'closed' | 'error'

/** 默认最大重连延迟（毫秒） */
export const MAX_RECONNECT_DELAY = 30000

/**
 * 计算第 attempt 次重连的延迟（毫秒，指数退避）。
 *
 * - factor < 1 时按 1 处理（退化为固定间隔）；非有限值回落为 1；
 * - attempt < 1 时按 1 处理（首次重连即基础间隔）；非有限值回落为 1；
 * - baseInterval 非有限时回落为 0；delay = baseInterval * factor^(attempt-1)；
 * - maxDelay 非有限或 <= 0 时回落为 MAX_RECONNECT_DELAY；
 * - 结果钳制在 [0, maxDelay] 并取整。
 */
export function calculateReconnectDelay(
  attempt: number,
  baseInterval: number,
  factor: number = 1,
  maxDelay: number = MAX_RECONNECT_DELAY
): number {
  const safeAttempt =
    Number.isFinite(attempt) && attempt >= 1 ? Math.floor(attempt) : 1
  const safeBase = Number.isFinite(baseInterval) ? Math.max(0, baseInterval) : 0
  const safeFactor = Number.isFinite(factor) && factor >= 1 ? factor : 1
  const safeMax =
    Number.isFinite(maxDelay) && maxDelay > 0 ? maxDelay : MAX_RECONNECT_DELAY

  const delay = safeBase * Math.pow(safeFactor, safeAttempt - 1)
  return Math.min(Math.max(0, Math.round(delay)), safeMax)
}

export interface SimpleWebSocketConfig {
  url: string
  protocols?: string | string[]
  autoConnect?: boolean
  reconnectOnClose?: boolean
  reconnectInterval?: number
  maxReconnectAttempts?: number
  /** 指数退避系数（>=1），默认 1 = 固定间隔 */
  reconnectBackoffFactor?: number
}

export interface WebSocketOptions {
  onOpen?: (event: Event) => void
  onMessage?: (message: WebSocketMessage) => void
  onError?: (event: Event) => void
  onClose?: (event: CloseEvent) => void
}

export interface UseWebSocketReturn {
  // 连接状态
  status: WebSocketStatus
  isConnected: boolean
  error: Event | null

  // 消息
  lastMessage: WebSocketMessage | null

  // 操作
  connect: () => void
  disconnect: () => void
  send: (data: WebSocketMessage) => void

  // 事件监听
  addListener: (event: string, handler: (data: unknown) => void) => () => void
  removeListener: (event: string, handler: (data: unknown) => void) => void
  on: (event: string, handler: (data: unknown) => void) => () => void
  once: (event: string, handler: (data: unknown) => void) => () => void

  // 工具
  getWebSocket: () => WebSocket | null
}

// ============================================================================
// Hook 实现
// ============================================================================

export function useWebSocket(
  config: SimpleWebSocketConfig,
  options?: WebSocketOptions
): UseWebSocketReturn {
  const {
    url,
    protocols,
    autoConnect = true,
    reconnectOnClose = false,
    reconnectInterval = 3000,
    maxReconnectAttempts = 5,
    reconnectBackoffFactor = 1,
  } = config || {}

  // options 引用稳定性：options?.onX?.() 都是可选链，解构成 ref 安全。
  // 内联 options（如 useWebSocket(cfg, { onOpen })）每次渲染都是新对象，
  // 若把它放进 createConnection 依赖，会导致 effect 无限重连、
  // 并把 error 状态冲回 open（错误事件丢失）。
  const optionsRef = useRef(options)
  useEffect(() => {
    optionsRef.current = options
  }, [options])

  // 状态
  const [status, setStatus] = useState<WebSocketStatus>('closed')
  const [isConnected, setIsConnected] = useState(false)
  const [error, setError] = useState<Event | null>(null)
  const [lastMessage, setLastMessage] = useState<WebSocketMessage | null>(null)

  // Refs
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const reconnectAttemptsRef = useRef(0)
  const eventListenersRef = useRef<Map<string, Set<(data: unknown) => void>>>(new Map())
  const onceListenersRef = useRef<Map<string, Set<(data: unknown) => void>>>(new Map())
  const scheduleReconnectRef = useRef<() => void>(() => {})
  const intentionalCloseRef = useRef(false)

  // 更新连接状态
  const updateStatus = useCallback((newStatus: WebSocketStatus) => {
    setStatus(newStatus)
    setIsConnected(newStatus === 'open')
  }, [])

  // 移除事件监听器 - 定义在 addListener 之前
  const removeListener = useCallback((event: string, handler: (data: unknown) => void) => {
    const listeners = eventListenersRef.current.get(event)
    if (listeners) {
      listeners.delete(handler)
      if (listeners.size === 0) {
        eventListenersRef.current.delete(event)
      }
    }
  }, [])

  // 创建 WebSocket 连接
  const createConnection = useCallback(() => {
    if (wsRef.current) {
      // 旧 socket 被新连接顶替前先摘掉其 handlers，避免旧 socket 的
      // close 事件在已连接新 socket 后把状态冲回 closed/error
      const stale = wsRef.current
      stale.onopen = null
      stale.onmessage = null
      stale.onerror = null
      stale.onclose = null
      stale.removeEventListener?.('open', () => {})
      stale.removeEventListener?.('message', () => {})
      stale.removeEventListener?.('error', () => {})
      stale.removeEventListener?.('close', () => {})
      stale.close()
    }

    intentionalCloseRef.current = false
    updateStatus('connecting')
    setError(null)

    try {
      const ws = new WebSocket(url, protocols)
      wsRef.current = ws

      // 连接打开
      ws.addEventListener('open', event => {
        if (wsRef.current !== ws) return
        updateStatus('open')
        reconnectAttemptsRef.current = 0
        optionsRef.current?.onOpen?.(event)
      })

      // 接收消息
      ws.addEventListener('message', event => {
        if (wsRef.current !== ws) return
        try {
          const data: WebSocketMessage = JSON.parse(event.data)
          setLastMessage(data)
          optionsRef.current?.onMessage?.(data)

          // 触发事件监听器
          const listeners = eventListenersRef.current.get(data.type)
          if (listeners) {
            let errorCount = 0
            listeners.forEach(handler => {
              try {
                handler(data)
              } catch (err) {
                errorCount++
                logger.error(`[useWebSocket] Error in listener for ${data.type}:`, err)
              }
            })
            // Warn if many listeners failed
            if (errorCount > 0 && errorCount === listeners.size) {
              logger.warn(`[useWebSocket] All ${listeners.size} listeners for ${data.type} failed`)
            }
          }

          // 触发通配符监听器
          const wildcardListeners = eventListenersRef.current.get('*')
          if (wildcardListeners) {
            wildcardListeners.forEach(handler => {
              try {
                handler(data)
              } catch (err) {
                logger.error('[useWebSocket] Error in wildcard listener:', err)
              }
            })
          }

          // 触发 once 监听器
          const onceHandlers = onceListenersRef.current.get(data.type)
          if (onceHandlers) {
            onceHandlers.forEach(handler => {
              try {
                handler(data)
              } catch (err) {
                logger.error(`[useWebSocket] Error in once handler for ${data.type}:`, err)
              }
            })
            onceListenersRef.current.delete(data.type)
          }
        } catch (err) {
          logger.error('[useWebSocket] Failed to parse message:', err)
          // 将原始数据作为字符串处理
          optionsRef.current?.onMessage?.({
            type: 'raw',
            id: `raw-${Date.now()}`,
            timestamp: new Date().toISOString(),
            payload: event.data,
          })
        }
      })

      // 错误处理
      ws.addEventListener('error', event => {
        if (wsRef.current !== ws) return
        setError(event)
        updateStatus('error')
        optionsRef.current?.onError?.(event)
      })

      // 连接关闭
      ws.addEventListener('close', event => {
        if (wsRef.current !== ws) return
        updateStatus('closed')
        optionsRef.current?.onClose?.(event)

        // 自动重连：reconnectOnClose 开启且非主动断开时触发。
        // wasClean 不作为门控：干净的 close 同样需要按 reconnectOnClose 语义恢复连接
        // （服务端重启/网络抖动常走干净关闭），主动断开由 intentionalCloseRef 区分。
        if (reconnectOnClose && !intentionalCloseRef.current) {
          scheduleReconnectRef.current()
        }
      })
    } catch (_err) {
      const errorEvent = new Event('error')
      setError(errorEvent)
      updateStatus('error')
      optionsRef.current?.onError?.(errorEvent)
    }
  }, [url, protocols, reconnectOnClose, updateStatus])

  // 计划重连 - 定义在 createConnection 之后
  const scheduleReconnect = useCallback((): void => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current)
    }

    reconnectAttemptsRef.current++

    if (reconnectAttemptsRef.current > maxReconnectAttempts) {
      logger.error('[useWebSocket] Max reconnection attempts reached')
      return
    }

    updateStatus('connecting')

    const delay = calculateReconnectDelay(
      reconnectAttemptsRef.current,
      reconnectInterval,
      reconnectBackoffFactor
    )

    reconnectTimeoutRef.current = setTimeout(() => {
      createConnection()
    }, delay)
  }, [maxReconnectAttempts, reconnectInterval, reconnectBackoffFactor, updateStatus, createConnection])

  // 设置 scheduleReconnect ref
  useEffect(() => {
    scheduleReconnectRef.current = scheduleReconnect
  }, [scheduleReconnect])

  // 断开连接
  const disconnectConnection = useCallback(() => {
    // 标记主动断开：close 事件随后到达也不会触发自动重连
    intentionalCloseRef.current = true

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current)
      reconnectTimeoutRef.current = null
    }

    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }

    updateStatus('closed')
  }, [updateStatus])

  // 发送消息
  const sendMessage = useCallback((data: WebSocketMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify(data))
      } catch (err) {
        logger.error('[useWebSocket] Failed to send message:', err)
      }
    } else {
      logger.warn('[useWebSocket] WebSocket is not connected. Message not sent:', {
        data: String(data),
      })
    }
  }, [])

  // 添加事件监听器
  const addListener = useCallback(
    (event: string, handler: (data: unknown) => void): (() => void) => {
      if (!eventListenersRef.current.has(event)) {
        eventListenersRef.current.set(event, new Set())
      }
      eventListenersRef.current.get(event)!.add(handler)

      return () => removeListener(event, handler)
    },
    [removeListener]
  )

  // 添加一次性事件监听器
  const addOnceListener = useCallback(
    (event: string, handler: (data: unknown) => void): (() => void) => {
      if (!onceListenersRef.current.has(event)) {
        onceListenersRef.current.set(event, new Set())
      }
      onceListenersRef.current.get(event)!.add(handler)

      return () => {
        onceListenersRef.current.get(event)?.delete(handler)
      }
    },
    []
  )

  // 获取 WebSocket 实例
  const getWebSocket = useCallback(() => {
    return wsRef.current
  }, [])

  // 初始化
  useEffect(() => {
    // 使用微任务延迟连接，避免在 effect 中同步调用 setState
    if (autoConnect) {
      Promise.resolve().then(() => createConnection())
    }

    return () => {
      disconnectConnection()
    }
  }, [autoConnect, createConnection, disconnectConnection])

  return {
    status,
    isConnected,
    error,
    lastMessage,
    connect: createConnection,
    disconnect: disconnectConnection,
    send: sendMessage,
    addListener,
    removeListener,
    on: addListener,
    once: addOnceListener,
    getWebSocket,
  }
}

// ============================================================================
// 辅助函数
// ============================================================================

/**
 * 生成唯一的消息 ID
 * 使用时间戳和随机字符串组合，确保唯一性
 */
export function generateMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
}

/**
 * 创建标准 WebSocket 消息
 */
export function createMessage<T = unknown>(type: string, payload?: T): WebSocketMessage {
  return {
    type,
    id: generateMessageId(),
    timestamp: new Date().toISOString(),
    payload,
  }
}

/**
 * 检查消息是否匹配类型
 */
export function isMessageType<T = unknown>(
  message: WebSocketMessage,
  type: string
): message is WebSocketMessage & { payload: T } {
  return message.type === type
}

export default useWebSocket
