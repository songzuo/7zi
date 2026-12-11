/**
 * CSRF Cookie & Origin Helpers (production)
 *
 * 双提交 Cookie（Double Submit Cookie）与 Origin/Referer 校验所需的
 * 原语：安全 Cookie 序列化、Cookie 解析、常量时间比较、Origin/Referer 白名单。
 *
 * 这些能力此前只以内联副本的形式存在于 `src/test/security/csrf-protection.test.ts`
 * —— 断言的是测试文件自己定义的函数，生产代码从未调用。本模块提升为生产实现。
 */

/** Cookie 属性 */
export interface SecureCookieOptions {
  httpOnly?: boolean
  secure?: boolean
  sameSite?: 'Strict' | 'Lax' | 'None'
  maxAge?: number
  path?: string
  domain?: string
}

/**
 * 序列化为 Set-Cookie 字符串
 *
 * @param name - Cookie 名
 * @param value - Cookie 值
 * @param options - Cookie 属性
 * @returns Set-Cookie 字符串
 */
export function createSecureCookie(
  name: string,
  value: string,
  options: SecureCookieOptions = {}
): string {
  const {
    httpOnly = true,
    secure = true,
    sameSite = 'Strict',
    maxAge = 3600,
    path = '/',
    domain,
  } = options

  const parts = [`${name}=${value}`]

  if (httpOnly) parts.push('HttpOnly')
  if (secure) parts.push('Secure')
  parts.push(`SameSite=${sameSite}`)
  parts.push(`Max-Age=${maxAge}`)
  parts.push(`Path=${path}`)
  if (domain) parts.push(`Domain=${domain}`)

  return parts.join('; ')
}

/**
 * 解析 Cookie 请求头
 *
 * @param cookieHeader - Cookie 头字符串
 * @returns 键值对映射；畸形片段被忽略
 */
export function parseCookies(cookieHeader: string): Record<string, string> {
  const cookies: Record<string, string> = {}

  if (!cookieHeader) return cookies

  cookieHeader.split(';').forEach(cookie => {
    const [name, ...valueParts] = cookie.trim().split('=')
    if (name && valueParts.length > 0) {
      cookies[name.trim()] = valueParts.join('=').trim()
    }
  })

  return cookies
}

/**
 * 常量时间字符串比较，防止时序攻击
 *
 * @param a - 字符串 A
 * @param b - 字符串 B
 * @returns 相同返回 true
 */
export function timingSafeCompare(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  if (typeof a !== 'string' || typeof b !== 'string') return false

  // Constant-time comparison to prevent timing attacks
  if (a.length !== b.length) return false

  let result = 0
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return result === 0
}

/**
 * 校验 Origin 是否在白名单内
 *
 * @param origin - 请求 Origin 头
 * @param allowedOrigins - 允许的 origin 列表
 * @returns 合法返回 true
 */
export function isValidOrigin(origin: string | null, allowedOrigins: string[]): boolean {
  if (!origin) return false
  return allowedOrigins.includes(origin)
}

/**
 * 校验 Referer 是否属于白名单 origin
 *
 * @param referer - 请求 Referer 头
 * @param allowedOrigins - 允许的 origin 列表
 * @returns 合法返回 true
 */
export function isValidReferer(referer: string | null, allowedOrigins: string[]): boolean {
  if (!referer) return false

  try {
    const refererUrl = new URL(referer)
    const refererOrigin = refererUrl.origin
    return allowedOrigins.includes(refererOrigin)
  } catch {
    return false
  }
}
