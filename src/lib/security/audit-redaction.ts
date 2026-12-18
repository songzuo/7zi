/**
 * Audit Redaction — 审计日志敏感字段自动脱敏（R285-C）
 *
 * 背景：
 *   `AuditService.log()` 把 `oldValue` / `newValue` / `metadata` 原样
 *   `JSON.stringify` 落库，用户手机号、邮箱、身份证、银行卡会**以明文**
 *   写进审计表。本模块提供「面向落库存储」的**不可逆遮蔽**能力。
 *
 * 设计口径（与 `src/lib/security/masking.ts` 刻意不同）：
 *   - masking.ts：面向**用户展示**的可读脱敏（保留前 3 后 4，便于人工核对）。
 *   - audit-redaction.ts：面向**落库存储**的不可逆遮蔽（保留首字符，其余全部掩码），
 *     因为审计表本身就是长期存储的敏感数据副本，不能依赖「展示时再脱敏」。
 *
 * 核心特性：
 *   - **按 key 语义白名单**脱敏（大小写不敏感 + 子串匹配），不靠正则猜值；
 *   - 非字符串值（number / boolean / null / 对象 / 数组）一律不泄漏原值；
 *   - 递归深度上限（默认 6），超限 → `'[TRUNCATED]'`；
 *   - 循环引用检出（WeakSet）→ `'[CIRCULAR]'`；
 *   - **不修改输入对象**（始终返回新对象）；
 *   - 任何输入都不抛异常。
 *
 * 本模块是纯函数式的，**无副作用、无 I/O、无数据库依赖**，可在任何环境（含
 * 边缘运行时）安全引入。
 */

/**
 * 脱敏结果
 */
export interface RedactionResult {
  /** 脱敏后的值（结构与输入同构，但敏感字段已被遮蔽） */
  value: unknown
  /** 是否发生过任何脱敏 */
  redacted: boolean
  /** 被脱敏的字段路径，如 `'user.phone'`、`'items.0.email'` */
  redactedKeys: string[]
}

/**
 * 敏感字段名白名单（小写形式）。
 *
 * 匹配方式：**子串匹配 + 大小写不敏感**。
 * 即 key `userMobileNumber`、`API_KEY`、`bank_card` 都会命中 `mobile` / `api_key` / `bank_card`。
 */
export const SENSITIVE_FIELD_NAMES: readonly string[] = Object.freeze([
  // 凭证类
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'apikey',
  'api_key',
  'authorization',
  // 联系方式
  'phone',
  'mobile',
  'tel',
  'email',
  // 身份标识
  'idcard',
  'id_card',
  'ssn',
  // 金融
  'bankcard',
  'bank_card',
  'creditcard',
  // 地址
  'address',
])

/** 敏感字段字符串值的脱敏标记 */
export const REDACTED_MARKER = '[REDACTED]'
/** 深度超限标记 */
export const TRUNCATED_MARKER = '[TRUNCATED]'
/** 循环引用标记 */
export const CIRCULAR_MARKER = '[CIRCULAR]'
/** 默认递归深度上限 */
export const DEFAULT_MAX_DEPTH = 6

/**
 * 判定某个 key 是否属于敏感字段。
 *
 * @param key 字段名
 * @returns 命中敏感字段白名单时为 true
 */
export function isSensitiveKey(key: string): boolean {
  if (typeof key !== 'string' || key.length === 0) return false
  const lower = key.toLowerCase()
  return SENSITIVE_FIELD_NAMES.some((name) => lower.includes(name))
}

/**
 * 对单个敏感字段的**字符串值**做遮蔽：保留首 1 字符 + `*`×(len-1)；
 * 长度 ≤ 1 时整体掩码。
 *
 * @param value 待遮蔽的字符串
 * @param maskChar 掩码字符，默认 `'*'`
 */
export function maskSensitiveString(value: string, maskChar = '*'): string {
  const chars = Array.from(value)
  if (chars.length <= 1) {
    return maskChar
  }
  return chars[0] + maskChar.repeat(chars.length - 1)
}

interface RedactContext {
  maxDepth: number
  maskChar: string
  seen: WeakSet<object>
  redactedKeys: string[]
  changed: boolean
}

/**
 * 递归脱敏内部实现。
 *
 * @param value 当前值
 * @param path  当前字段路径（用于 redactedKeys）
 * @param depth 当前深度（顶层为 0）
 */
function redactInternal(
  value: unknown,
  path: string,
  depth: number,
  ctx: RedactContext
): unknown {
  // 深度超限 → 截断
  if (depth > ctx.maxDepth) {
    return TRUNCATED_MARKER
  }

  if (value === null || value === undefined) {
    return value
  }

  if (typeof value === 'string') {
    return value
  }

  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value
  }

  if (typeof value === 'function' || typeof value === 'symbol') {
    return REDACTED_MARKER
  }

  // 到这里只可能是对象 / 数组
  const obj = value as object

  // 循环引用检出（路径作用域：进入时登记，退出时移除）
  if (ctx.seen.has(obj)) {
    return CIRCULAR_MARKER
  }
  ctx.seen.add(obj)
  try {
    if (Array.isArray(obj)) {
      return obj.map((item, index) =>
        redactInternal(item, path ? `${path}.${index}` : String(index), depth + 1, ctx)
      )
    }

    if (obj instanceof Date) {
      return new Date(obj.getTime())
    }

    const out: Record<string, unknown> = {}
    for (const key of Object.keys(obj as Record<string, unknown>)) {
      const childPath = path ? `${path}.${key}` : key
      const childValue = (obj as Record<string, unknown>)[key]

      if (isSensitiveKey(key)) {
        // 敏感字段：无论值是什么类型，都不泄漏原值
        ctx.redactedKeys.push(childPath)
        ctx.changed = true
        out[key] =
          typeof childValue === 'string'
            ? maskSensitiveString(childValue, ctx.maskChar)
            : REDACTED_MARKER
        continue
      }

      out[key] = redactInternal(childValue, childPath, depth + 1, ctx)
    }
    return out
  } finally {
    ctx.seen.delete(obj)
  }
}

/**
 * 对任意值做审计落库前的敏感字段脱敏。
 *
 * 行为：
 *   - 命中敏感字段名（大小写不敏感 + 子串匹配）的字符串值 → 保留首字符 + 掩码；
 *   - 命中敏感字段名的非字符串值（number / boolean / null / 对象 / 数组）→ `'[REDACTED]'`；
 *   - 递归处理嵌套对象与数组，超过 `maxDepth` → `'[TRUNCATED]'`；
 *   - 循环引用 → `'[CIRCULAR]'`；
 *   - **不修改输入**（返回全新对象/数组）；
 *   - 任何异常输入都不抛异常（最坏情况退化为 `'[REDACTED]'`）。
 *
 * @param value 待脱敏的值
 * @param options.maxDepth 递归深度上限，默认 6
 * @param options.maskChar 掩码字符，默认 `'*'`
 */
export function redactAuditValue(
  value: unknown,
  options?: { maxDepth?: number; maskChar?: string }
): RedactionResult {
  const maxDepth =
    typeof options?.maxDepth === 'number' && Number.isFinite(options.maxDepth)
      ? Math.max(0, Math.floor(options.maxDepth))
      : DEFAULT_MAX_DEPTH
  const maskChar =
    typeof options?.maskChar === 'string' && options.maskChar.length > 0
      ? options.maskChar
      : '*'

  const ctx: RedactContext = {
    maxDepth,
    maskChar,
    seen: new WeakSet<object>(),
    redactedKeys: [],
    changed: false,
  }

  try {
    const redactedValue = redactInternal(value, '', 0, ctx)
    return {
      value: redactedValue,
      redacted: ctx.changed,
      redactedKeys: ctx.redactedKeys,
    }
  } catch {
    // 兜底：任何意外异常都不应让审计写入崩掉
    return {
      value: REDACTED_MARKER,
      redacted: true,
      redactedKeys: [],
    }
  }
}
