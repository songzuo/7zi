/**
 * 统一的请求体 JSON 读取工具（R324-A）
 *
 * 背景：此前各 API 路由直接 `await request.json()`，客户端发送非法 JSON 时
 * 抛出的 SyntaxError 会冒泡到外层 catch，被兜成 **500（服务端错误）**，
 * 语义不正确 —— 非法 JSON 属于客户端输入错误，应返回 **400**。
 *
 * 本工具把两类问题区分开：
 * - `invalid-json`：请求体不是合法 JSON（空 body / 语法错误）→ 400
 * - `invalid-body`：JSON 合法但不是对象（null / 数组 / 标量）→ 400
 *
 * 正常 body 的语义保持不变（调用方继续使用既有校验与状态码）。
 *
 * 语义与前端版本 `7zi-frontend/src/app/api/_lib/read-json-body.ts` 保持一致。
 */

export type ReadJsonBodyFailureReason = 'invalid-json' | 'invalid-body'

export type ReadJsonBodyResult<T = Record<string, unknown>> =
  | { ok: true; data: T }
  | { ok: false; reason: ReadJsonBodyFailureReason }

export interface ReadJsonBodyOptions {
  /** 允许顶层为数组（例如 MCP JSON-RPC 批量请求）。默认 false。 */
  allowArray?: boolean
  /** 允许空 body（视为 `{}`）。默认 false。 */
  allowEmpty?: boolean
  /** 空 body 时返回的默认值，配合 allowEmpty 使用。 */
  emptyValue?: Record<string, unknown>
}

export const INVALID_JSON_MESSAGE = 'Invalid JSON body'
export const INVALID_BODY_MESSAGE = 'Invalid request body'

/**
 * 安全读取请求体 JSON。
 *
 * - 非法 JSON → `{ ok: false, reason: 'invalid-json' }`
 * - null / 数组 / 标量 → `{ ok: false, reason: 'invalid-body' }`
 * - 正常 body → `{ ok: true, data }`
 */
export async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
  options: ReadJsonBodyOptions = {}
): Promise<ReadJsonBodyResult<T>> {
  let raw: string
  if (typeof request.text === 'function') {
    try {
      raw = await request.text()
    } catch {
      return { ok: false, reason: 'invalid-json' }
    }
  } else {
    // 兼容仅实现 json() 的请求对象（如测试 mock）。
    let parsedDirect: unknown
    try {
      parsedDirect = await (request as unknown as { json(): Promise<unknown> }).json()
    } catch {
      return { ok: false, reason: 'invalid-json' }
    }
    if (parsedDirect === null || typeof parsedDirect !== 'object') {
      return { ok: false, reason: 'invalid-body' }
    }
    if (Array.isArray(parsedDirect) && !options.allowArray) {
      return { ok: false, reason: 'invalid-body' }
    }
    return { ok: true, data: parsedDirect as T }
  }

  if (raw.trim() === '') {
    if (options.allowEmpty) {
      return { ok: true, data: (options.emptyValue ?? {}) as T }
    }
    return { ok: false, reason: 'invalid-json' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'invalid-json' }
  }

  if (parsed === null || typeof parsed !== 'object') {
    return { ok: false, reason: 'invalid-body' }
  }

  if (Array.isArray(parsed) && !options.allowArray) {
    return { ok: false, reason: 'invalid-body' }
  }

  return { ok: true, data: parsed as T }
}
