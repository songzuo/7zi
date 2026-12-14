/**
 * 原型污染防护
 *
 * 防止 JavaScript 原型污染攻击
 */

import { logger } from '@/lib/logger'

/**
 * 冻结 Object.prototype
 */
export function protectPrototype() {
  if (typeof Object.freeze === 'function') {
    try {
      Object.freeze(Object.prototype)
      logger.debug('[Security] Object.prototype has been frozen')
    } catch (error) {
      logger.warn('[Security] Failed to freeze Object.prototype:', error)
    }
  }
}

/**
 * 检测和清理原型污染
 */
export function sanitizeObjectFromPrototypePollution<T extends Record<string, unknown>>(obj: T): T {
  if (!obj || typeof obj !== 'object') {
    return obj
  }

  // 数组须逐元素清理并保留数组语义：直接 {...arr} 展开会把数组变成普通对象，
  // Array.isArray 丢失，调用方（如 safeParseJSON 的顶层数组）被误伤。
  if (Array.isArray(obj)) {
    return obj.map((item) =>
      item && typeof item === 'object'
        ? sanitizeObjectFromPrototypePollution(item as Record<string, unknown>)
        : item
    ) as unknown as T
  }

  const result = { ...obj }

  // 移除已知的污染键
  const maliciousKeys = [
    '__proto__',
    'constructor',
    'prototype',
    '__defineGetter__',
    '__defineSetter__',
    '__lookupGetter__',
    '__lookupSetter__',
  ]

  for (const key of maliciousKeys) {
    // 只检查自有属性：`in` 会命中原型链（如 'constructor' in {} 恒为 true），
    // 对干净对象误告警；删除非自有键也无意义。
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      logger.warn(`[Security] Removed malicious key: ${key}`)
      delete result[key]
    }
  }

  // 递归清理嵌套对象（数组逐元素清理，保留数组语义）
  for (const key in result) {
    const value = result[key]
    if (value && typeof value === 'object') {
      ;(result as Record<string, unknown>)[key] = sanitizeObjectFromPrototypePollution(
        value as Record<string, unknown>
      )
    }
  }

  return result
}

/**
 * 安全的 Object.assign 替代品
 */
export function safeAssign<T extends object>(target: T, ...sources: Partial<T>[]): T {
  const result = { ...target }

  for (const source of sources) {
    if (!source || typeof source !== 'object') {
      continue
    }

    for (const key in source) {
      // 跳过原型链属性和危险键
      if (
        Object.prototype.hasOwnProperty.call(source, key) &&
        !['__proto__', 'constructor', 'prototype'].includes(key)
      ) {
        ;(result as T)[key] = source[key] as T[Extract<keyof T, string>]
      }
    }
  }

  return result
}

/**
 * 安全的 JSON 解析
 */
export function safeParseJSON<T>(json: string): T | null {
  try {
    const parsed = JSON.parse(json)

    // 检查原型污染
    if (parsed && typeof parsed === 'object') {
      return sanitizeObjectFromPrototypePollution(parsed) as T
    }

    return parsed as T
  } catch (error) {
    logger.error('[Security] JSON parse error:', error)
    return null
  }
}

/**
 * 检测对象是否被污染
 */
export function isPolluted(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object') {
    return false
  }

  const maliciousKeys = ['__proto__', 'constructor', 'prototype']

  for (const key of maliciousKeys) {
    // 只检查自有属性：普通对象继承 Object.prototype.constructor，
    // 用 `in` 会使 isPolluted({}) 恒为 true（与 safeAssign/safeMerge 的自有属性检查一致）。
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      return true
    }
  }

  return false
}

/**
 * 合并对象时保护原型
 */
export function safeMerge<T extends object>(target: T, source: Partial<T>): T {
  const result = { ...target }

  if (!source || typeof source !== 'object') {
    return result
  }

  for (const key in source) {
    // 只复制自有属性
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      // 跳过危险键
      if (['__proto__', 'constructor', 'prototype'].includes(key)) {
        logger.warn(`[Security] Skipped malicious key during merge: ${key}`)
        continue
      }

      const sourceValue = source[key]
      const targetValue = result[key]

      // 深度合并嵌套对象
      if (
        sourceValue &&
        typeof sourceValue === 'object' &&
        !Array.isArray(sourceValue) &&
        targetValue &&
        typeof targetValue === 'object' &&
        !Array.isArray(targetValue)
      ) {
        ;(result as T)[key] = safeMerge(
          targetValue as T[Extract<keyof T, string>] & object,
          sourceValue as Partial<T[Extract<keyof T, string>] & object>
        ) as T[Extract<keyof T, string>]
      } else {
        ;(result as T)[key] = sourceValue as T[Extract<keyof T, string>]
      }
    }
  }

  return result
}

// 自动启用原型保护
if (typeof window !== 'undefined') {
  protectPrototype()
}
