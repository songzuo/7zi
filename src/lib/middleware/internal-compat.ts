/**
 * Internal compatibility helpers for middleware.
 *
 * 中间件经常被测试或业务代码用"伪响应"/"伪请求"调用：
 * - 伪请求的 headers 可能是 Map（只有 get/set），也可能是标准 Headers
 * - 伪响应的 headers 可能是普通对象（只有 set），甚至完全没有 headers
 *
 * 直接调用 response.headers.set() 会在这些场景抛 TypeError，
 * 上层 withSecurity 会把异常统一吞成 500，排查成本极高。
 * 这里统一做"能力探测 + 安全降级"，让中间件对残缺对象也能正常工作。
 */

/**
 * 读取请求头（兼容 Headers / Map / 普通对象）
 */
export function getRequestHeader(request: unknown, name: string): string | null {
  const headers = (request as { headers?: unknown } | undefined)?.headers as
    | { get?: (k: string) => string | null; [k: string]: unknown }
    | undefined

  if (!headers) return null

  // Map 形态必须先判：Map 也有 .get，但大小写不敏感匹配需要遍历条目，
  // 若先走下方 headers.get 分支，'x-upper' 查 Map('X-Upper') 会取不到而误判缺失。
  if (headers instanceof Map) {
    const map = headers as unknown as Map<string, string>
    const direct = map.get(name)
    if (direct !== undefined) return direct
    const lower = name.toLowerCase()
    for (const [key, value] of map.entries()) {
      if (key.toLowerCase() === lower) return value
    }
    return null
  }

  if (typeof headers.get === 'function') {
    const value = headers.get(name)
    return value === undefined ? null : value
  }

  // 普通对象形态
  const obj = headers as Record<string, unknown>
  if (name in obj) {
    const value = obj[name]
    return typeof value === 'string' ? value : null
  }
  const lower = name.toLowerCase()
  for (const key of Object.keys(obj)) {
    if (key.toLowerCase() === lower) {
      const value = obj[key]
      return typeof value === 'string' ? value : null
    }
  }

  return null
}

/**
 * 确保响应上的 headers 容器至少具备 set/get/has 能力。
 * 返回可用的 headers 对象（不存在时返回 null）。
 */
export function ensureResponseHeaders(response: unknown): {
  set: (key: string, value: string) => void
  get: (key: string) => string | null
  has: (key: string) => boolean
} | null {
  const target = response as { headers?: unknown } | undefined
  if (!target) return null

  let headers = target.headers as
    | {
        set?: (k: string, v: string) => void
        get?: (k: string) => string | null
        has?: (k: string) => boolean
      }
    | undefined

  if (!headers) {
    headers = {} as unknown as typeof headers
    target.headers = headers
  }

  const container = headers as {
    set?: (k: string, v: string) => void
    get?: (k: string) => string | null
    has?: (k: string) => boolean
  }

  const store = new Map<string, string>()
  const originalSet = typeof container.set === 'function' ? container.set.bind(container) : null

  container.set = (key: string, value: string) => {
    store.set(key, value)
    if (originalSet) {
      try {
        originalSet(key, value)
      } catch {
        // 原始实现不支持时忽略
      }
    }
  }

  if (typeof container.get !== 'function') {
    container.get = (key: string) => store.get(key) ?? null
  }

  if (typeof container.has !== 'function') {
    container.has = (key: string) => store.has(key)
  }

  return container as {
    set: (key: string, value: string) => void
    get: (key: string) => string | null
    has: (key: string) => boolean
  }
}

/**
 * 安全地写响应头（无 headers 容器时静默跳过）
 */
export function safeSetHeader(response: unknown, key: string, value: string): void {
  const headers = ensureResponseHeaders(response)
  if (!headers) return
  headers.set(key, value)
}
