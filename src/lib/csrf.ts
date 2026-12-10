/**
 * CSRF 保护工具
 *
 * 用于表单提交时的 CSRF 验证
 */

import { createHash, timingSafeEqual } from 'node:crypto'
import { logger } from './logger'

let cachedCsrfToken: string | null = null

/**
 * 获取 CSRF Token
 * 优先使用缓存，如果没有则从服务器获取
 */
export async function getCsrfToken(): Promise<string | null> {
  // 如果已有缓存，直接返回
  if (cachedCsrfToken) {
    return cachedCsrfToken
  }

  try {
    const response = await fetch('/api/csrf-token')
    if (!response.ok) {
      logger.error('Failed to fetch CSRF token')
      return null
    }

    const data = await response.json()
    cachedCsrfToken = data.csrfToken
    return cachedCsrfToken
  } catch (error) {
    logger.error('Error fetching CSRF token:', error)
    return null
  }
}

/**
 * 清除缓存的 CSRF Token
 * 在提交失败或 token 过期时调用
 */
export function clearCsrfToken(): void {
  cachedCsrfToken = null
}

/**
 * 创建带 CSRF Token 的请求头
 */
export async function createCsrfHeaders(): Promise<Record<string, string>> {
  const token = await getCsrfToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }

  if (token) {
    headers['X-CSRF-Token'] = token
  }

  return headers
}

/**
 * 验证 CSRF Token（服务端使用）
 * 比较请求头中的 token 和 cookie 中的 token
 *
 * ⚠️ 不要按 hex 解码后比较：Buffer.from(str, 'hex') 对非 hex 字符会
 * 在首个非法字符处截断（如 'zzz' / 'yyy' 都解成空 buffer），导致任意
 * 两个不同 token 被判「相等」。这里直接对哈希后的字节做恒定时间比较，
 * 不依赖 token 是否为合法 hex。
 */
export function validateCsrfToken(headerToken: string | null, cookieToken: string | null): boolean {
  if (!headerToken || !cookieToken) {
    return false
  }

  try {
    // 先哈希到等长（32 字节），再恒定时间比较 —— 原始字符串不等长也能比，
    // 且不泄露长度信息
    const headerBuf = createHash('sha256').update(headerToken, 'utf8').digest()
    const cookieBuf = createHash('sha256').update(cookieToken, 'utf8').digest()

    return timingSafeEqual(headerBuf, cookieBuf)
  } catch (_error) {
    return false
  }
}
