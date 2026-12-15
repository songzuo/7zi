/**
 * 统一分页 / 范围参数解析（T986）。
 *
 * Pure helpers only — no auth / audit coupling.
 *
 * 语义基准：src/app/api/search/params.ts（T647b）。两者行为必须完全一致：
 * - 缺失 / 空串 / 纯空白 / 非数字 / 非有限值（NaN, ±Infinity）-> defaultValue
 * - 有限数值 -> 钳制到 [min, max]；int 向零截断（Math.trunc）
 * - 带尾随垃圾的数字串（如 "10abc"）视为非数字 -> defaultValue
 *   （Number() 语义，而非 parseInt() 的前缀语义）
 *
 * 与 search/params.ts 的区别：本模块额外导出
 * - parseIntParamStrict()：不钳制、非法值返回 NaN，
 *   供「非法分页必须返回 400」的端点使用（保持原有错误码）。
 * - 一组常用上限常量，避免各端点各自硬编码魔法数。
 */

/** 列表类端点 limit 上限（与 search 列表端点同量级）。 */
export const API_MAX_LIMIT = 1000

/** 列表类端点 offset 上限（宽松，避免深分页把内存打爆）。 */
export const API_MAX_OFFSET = 100_000

/** 列表类端点 limit 下限（0 保留 slice 语义：limit=0 -> 空列表）。 */
export const API_MIN_LIMIT = 0

/** 列表类端点 offset 下限。 */
export const API_MIN_OFFSET = 0

/** 时间戳上限：JS Date 可表示的最大毫秒数（+275760-09-13）。 */
export const API_MAX_TIMESTAMP = 8_640_000_000_000_000

/** 时间戳下限（0 = 1970-01-01）。 */
export const API_MIN_TIMESTAMP = 0

/** 趋势窗口天数上限。 */
export const API_MAX_TREND_DAYS = 365

/** 趋势窗口天数下限。 */
export const API_MIN_TREND_DAYS = 1

/** 瓶颈节点返回条数上限。 */
export const API_MAX_BOTTLENECK_LIMIT = 100

/** List-endpoint caps shared by v2 / history (T633/T640 family). */
export const SEARCH_LIST_MAX_LIMIT = 1000
export const SEARCH_LIST_MAX_OFFSET = 1000

/**
 * Autocomplete has its own smaller ceiling.
 * Evidence: AdvancedSearchManager caps suggestions at
 * AUTOCOMPOTE_MAX_SUGGESTIONS = 10 (src/lib/search/advanced-search.ts:57,335)
 * and the only in-repo caller sends limit=8 (GlobalSearch.tsx).
 * 100 keeps the endpoint usable if the engine cap is raised later,
 * without exposing list-class 1000-wide responses for a typeahead.
 */
export const AUTOCOMPLETE_MAX_LIMIT = 100

export interface BoundedParamOptions {
  /** 非法 / 缺失时返回的默认值。 */
  defaultValue: number
  /** 钳制下界。 */
  min: number
  /** 钳制上界。 */
  max: number
}

/**
 * 四个公开解析器的共享前置步骤：把 raw 归一化为有限数值。
 *
 * - null / undefined / 空串 / 纯空白 -> { kind: 'missing' }（由调用方回退默认值）
 * - 非数字 / 非有限值（含 "10abc" 这类尾随垃圾，Number() 全串语义）-> { kind: 'invalid' }
 * - 其余 -> { kind: 'value', value }（尚未截断/钳制）
 *
 * 此前每个解析器各抄一遍这段逻辑，改为单点实现以保证四者口径永远一致；
 * 对外行为（回退值、NaN、截断、钳制）与拆分前逐项等价，
 * 由 pagination.test.ts / pagination-contract.test.ts 覆盖回归。
 */
function normalizeNumericParam(
  raw: string | number | null | undefined
): { kind: 'missing' } | { kind: 'invalid' } | { kind: 'value'; value: number } {
  if (raw === null || raw === undefined) return { kind: 'missing' }
  let num: number
  if (typeof raw === 'string') {
    if (raw.trim() === '') return { kind: 'missing' }
    num = Number(raw)
  } else {
    num = raw
  }
  if (!Number.isFinite(num)) return { kind: 'invalid' }
  return { kind: 'value', value: num }
}

/**
 * 解析带上下界的整数参数。
 *
 * - 缺失 / 空串 / 纯空白 / 非数字 / 非有限值 -> defaultValue
 * - 有限数值 -> 钳制到 [min, max]，小数向零截断
 * - "10abc" 视为非数字 -> defaultValue
 */
export function parseBoundedIntParam(
  raw: string | number | null | undefined,
  opts: BoundedParamOptions
): number {
  const r = normalizeNumericParam(raw)
  if (r.kind !== 'value') return opts.defaultValue
  return Math.min(opts.max, Math.max(opts.min, Math.trunc(r.value)))
}

/**
 * 解析带上下界的浮点参数（例如 fuzzyThreshold）：
 * - 缺失 / 空串 / 非数字 / 非有限值 -> defaultValue
 * - 否则钳制到 [min, max]（不截断）
 */
export function parseBoundedFloatParam(
  raw: string | number | null | undefined,
  opts: BoundedParamOptions
): number {
  const r = normalizeNumericParam(raw)
  if (r.kind !== 'value') return opts.defaultValue
  return Math.min(opts.max, Math.max(opts.min, r.value))
}

/**
 * 严格整数解析（不钳制）。
 *
 * 用于「非法分页参数必须报错（400）」的端点：
 * - 缺失 / 空串 / 纯空白 -> defaultValue
 * - 非数字 / 非有限值（含 "10abc" 这类尾随垃圾）-> NaN（由调用方判定并返回 400）
 * - 其余 -> 向零截断的整数（越界与否由调用方自行判断）
 */
export function parseIntParamStrict(
  raw: string | number | null | undefined,
  opts: { defaultValue: number }
): number {
  const r = normalizeNumericParam(raw)
  if (r.kind === 'missing') return opts.defaultValue
  if (r.kind === 'invalid') return Number.NaN
  return Math.trunc(r.value)
}

/**
 * 严格浮点解析（不钳制、不截断；T993 新增，向后兼容追加）。
 *
 * 与 parseIntParamStrict 的浮点对应物，供「非法值必须报错（400）」且参数本身是
 * 小数的端点使用（如 multimodal/image 的 quality）：
 * - 缺失 / 空串 / 纯空白 -> defaultValue
 * - 非数字 / 非有限值（含 "0.5abc" 这类尾随垃圾）-> NaN（由调用方判定并返回 400）
 * - 其余 -> 原值（越界与否由调用方自行判断）
 */
export function parseFloatParamStrict(
  raw: string | number | null | undefined,
  opts: { defaultValue: number }
): number {
  const r = normalizeNumericParam(raw)
  if (r.kind === 'missing') return opts.defaultValue
  if (r.kind === 'invalid') return Number.NaN
  return r.value
}
