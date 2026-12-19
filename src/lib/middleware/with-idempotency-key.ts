/**
 * Idempotency Key Middleware
 *
 * Features:
 * - Reads the `Idempotency-Key` request header (case-insensitive)
 * - Replays the first cached response for the same key instead of re-running the handler
 * - Marks replayed responses with the `Idempotent-Replay: true` header
 * - TTL-based expiration (default 24h) and LRU eviction (default 1000 entries)
 * - Key scope includes HTTP method + path, so the same key on a different route is a different entry
 * - Pluggable key extraction (`keyGenerator`), error hook (`onError`) and cache storage (`cache`)
 *
 * This is a Node-side middleware (no `'use client'`), designed to be used as a
 * route handler wrapper, e.g. `export const POST = withIdempotencyKey()(handler)`.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getRequestHeader } from './internal-compat'

/**
 * A single cached idempotency entry.
 *
 * The cached response body is stored as text (already read from a cloned
 * `Response`), together with the original status code and headers so that a
 * replay looks identical to the first response.
 */
export interface IdempotencyKeyEntry {
  /** 原始幂等键（不含方法/路径作用域前缀） */
  key: string
  /** 请求方法（作用域组成部分） */
  method: string
  /** 请求路径（作用域组成部分） */
  path: string
  /** 首次响应的状态码 */
  status: number
  /** 首次响应的响应体（文本） */
  body: string
  /** 首次响应的关键响应头 */
  headers: Record<string, string>
  /** 条目写入时间戳（毫秒） */
  createdAt: number
  /** 条目过期时间戳（毫秒） */
  expiresAt: number
}

/**
 * Options for the idempotency key middleware.
 */
export interface IdempotencyKeyOptions {
  /** 条目存活时长（毫秒）。默认 24 小时。 */
  ttlMs?: number
  /** 缓存条目上限，超出按 LRU（最近最少使用）淘汰。默认 1000。 */
  maxEntries?: number
  /** 幂等键所在请求头名称。默认 `'Idempotency-Key'`（读取时大小写不敏感）。 */
  headerName?: string
  /**
   * 自定义幂等键提取函数。返回 `null` 表示该请求不参与幂等（直接透传）。
   * 默认从 `headerName` 指定的请求头读取。
   */
  keyGenerator?: (req: NextRequest) => string | null
  /**
   * handler 抛错时的钩子。出错时**不会**写入缓存，错误照常向外抛出。
   */
  onError?: (err: unknown, req: NextRequest) => void
  /** 可注入的外部缓存 Map，便于测试隔离；不传则使用模块级共享缓存。 */
  cache?: Map<string, IdempotencyKeyEntry>
}

/** 默认 TTL：24 小时 */
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000
/** 默认缓存条目上限 */
const DEFAULT_MAX_ENTRIES = 1000
/** 默认请求头名称 */
const DEFAULT_HEADER_NAME = 'Idempotency-Key'
/** 重放标记头 */
const REPLAY_HEADER = 'Idempotent-Replay'

/**
 * 不应被缓存复制的响应头（与传输层/编码相关，复制后语义会失真）。
 */
const SKIPPED_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
])

/**
 * 模块级默认缓存（未注入外部 cache 时使用）。
 */
const defaultCache = new Map<string, IdempotencyKeyEntry>()

/**
 * 提取请求路径（不含查询串）。
 */
function extractPath(req: NextRequest): string {
  try {
    return new URL(req.url).pathname
  } catch {
    return req.nextUrl?.pathname ?? ''
  }
}

/**
 * 组合缓存键：**方法 + 路径 + 原始幂等键**。
 *
 * 同 key 但方法/路径不同 → 不同条目。
 */
function buildCacheKey(method: string, path: string, key: string): string {
  return `${method.toUpperCase()} ${path} ${key}`
}

/**
 * 读取并解析出本次请求的幂等键；缺失或空串返回 null。
 */
function resolveKey(req: NextRequest, options: IdempotencyKeyOptions): string | null {
  if (options.keyGenerator) {
    const generated = options.keyGenerator(req)
    if (generated === null || generated === undefined) return null
    const trimmed = String(generated).trim()
    return trimmed.length === 0 ? null : trimmed
  }

  const raw = getRequestHeader(req, options.headerName ?? DEFAULT_HEADER_NAME)
  if (raw === null) return null
  const trimmed = raw.trim()
  return trimmed.length === 0 ? null : trimmed
}

/**
 * 把首次响应复制进缓存条目。
 *
 * 注意：`Response` 的 body 只能读一次 —— 必须先 `clone()` 再读文本，
 * 否则原始响应将无法再被调用方读取。
 */
async function buildEntry(
  key: string,
  method: string,
  path: string,
  response: NextResponse,
  ttlMs: number
): Promise<IdempotencyKeyEntry> {
  const clone = response.clone()
  const body = await clone.text()

  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    if (SKIPPED_RESPONSE_HEADERS.has(name.toLowerCase())) return
    headers[name] = value
  })

  const now = Date.now()

  return {
    key,
    method,
    path,
    status: response.status,
    body,
    headers,
    createdAt: now,
    expiresAt: now + ttlMs,
  }
}

/**
 * 按 LRU 写入缓存，超出 `maxEntries` 时淘汰最久未使用的条目。
 *
 * `Map` 保持插入顺序：命中时重新插入（delete + set）即可把它标记为「最近使用」，
 * 于是最早的插入项就是 LRU 候选。
 */
function setWithEviction(
  cache: Map<string, IdempotencyKeyEntry>,
  cacheKey: string,
  entry: IdempotencyKeyEntry,
  maxEntries: number
): void {
  if (cache.has(cacheKey)) {
    cache.delete(cacheKey)
  } else if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) {
      cache.delete(oldestKey)
    }
  }
  cache.set(cacheKey, entry)
}

/**
 * 根据缓存条目重建一个 `NextResponse`（重放响应）。
 */
function replayResponse(entry: IdempotencyKeyEntry): NextResponse {
  const res = new NextResponse(entry.body, {
    status: entry.status,
    headers: entry.headers,
  })
  res.headers.set(REPLAY_HEADER, 'true')
  return res
}

/**
 * 创建幂等键中间件工厂。
 *
 * @param options 配置项（ttlMs / maxEntries / headerName / keyGenerator / onError / cache）
 * @returns 一个中间件工厂：接收 handler，返回包装后的 handler
 *
 * @example
 * ```typescript
 * import { withIdempotencyKey } from '@/lib/middleware/with-idempotency-key'
 *
 * export const POST = withIdempotencyKey()(async (request) => {
 *   const body = await request.json()
 *   return NextResponse.json({ created: true, body }, { status: 201 })
 * })
 * ```
 */
export function withIdempotencyKey(
  options: IdempotencyKeyOptions = {}
) {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  const cache = options.cache ?? defaultCache

  return function withIdempotencyKeyHandler<T = unknown>(
    handler: (req: NextRequest) => Promise<NextResponse<T>>
  ): (req: NextRequest) => Promise<NextResponse<T>> {
    return async (req: NextRequest): Promise<NextResponse<T>> => {
      const key = resolveKey(req, options)

      // 无幂等键 → 直接透传，不缓存
      if (key === null) {
        return handler(req)
      }

      const method = req.method ?? 'GET'
      const path = extractPath(req)
      const cacheKey = buildCacheKey(method, path, key)

      // 命中缓存（且未过期）→ 直接重放，不执行 handler
      const cached = cache.get(cacheKey)
      if (cached) {
        if (Date.now() < cached.expiresAt) {
          // 标记为最近使用（LRU）
          cache.delete(cacheKey)
          cache.set(cacheKey, cached)
          return replayResponse(cached) as NextResponse<T>
        }
        // 已过期 → 视为未命中，顺手清理
        cache.delete(cacheKey)
      }

      let response: NextResponse<T>
      try {
        response = await handler(req)
      } catch (err) {
        // 出错不写缓存；错误照常抛出
        if (options.onError) {
          options.onError(err, req)
        }
        throw err
      }

      // 仅缓存成功的响应（5xx 视为失败，不缓存）
      if (response.status < 500) {
        const entry = await buildEntry(key, method, path, response as NextResponse, ttlMs)
        setWithEviction(cache, cacheKey, entry, maxEntries)
      }

      return response
    }
  }
}

export default withIdempotencyKey
