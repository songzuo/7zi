'use strict'

/**
 * 共享日志器（由 websocket-service 与 workflow-service 共用同一实现，
 * 两处各放一份副本以保持各服务独立部署/Docker 构建边界不变）。
 *
 * 行为与此前两处内联 logger 保持一致，并修复其健壮性缺口：
 * - info/debug 受 LOG_LEVEL 门控，warn/error 始终输出；
 * - 每行带 `[LEVEL] <ISO 时间> message` 前缀；
 * - data 为 null/undefined/空对象/空数组时只输出消息本身
 *   （此前 `Object.keys(data)` 对 null/undefined 会抛 TypeError）；
 * - data 含循环引用等不可序列化内容时降级输出标记，不抛错，不中断业务；
 * - 字符串 data 原样输出，其余（数字/布尔等）走 JSON。
 */

function safeStringify(data) {
  try {
    return JSON.stringify(data, null, 2)
  } catch {
    return '[unserializable payload]'
  }
}

function formatData(data) {
  if (data == null) return ''
  if (typeof data === 'string') return data
  if (Array.isArray(data)) return data.length ? safeStringify(data) : ''
  if (typeof data === 'object') return Object.keys(data).length ? safeStringify(data) : ''
  return safeStringify(data)
}

function createLogger(level) {
  const logLevel = level || 'info'
  const emit = (sink, tag, message, data) => {
    const payload = formatData(data)
    if (payload) sink(`[${tag}] ${new Date().toISOString()} ${message}`, payload)
    else sink(`[${tag}] ${new Date().toISOString()} ${message}`)
  }
  return {
    info: (message, data = {}) => {
      if (['info', 'debug'].includes(logLevel)) emit(console.log, 'INFO', message, data)
    },
    debug: (message, data = {}) => {
      if (logLevel === 'debug') emit(console.log, 'DEBUG', message, data)
    },
    warn: (message, data = {}) => emit(console.warn, 'WARN', message, data),
    error: (message, data = {}) => emit(console.error, 'ERROR', message, data),
  }
}

module.exports = { createLogger, formatData }
