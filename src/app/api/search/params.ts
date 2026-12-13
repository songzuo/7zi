/**
 * Search endpoint pagination parameter guards.
 *
 * T986：实现已迁移到统一模块 @/lib/api/pagination，本文件仅保留 re-export，
 * 以维持既有导出名 / 行为不变（search/v2、search/history、search/autocomplete 继续可用）。
 *
 * Pure helpers only — no auth / audit coupling.
 *
 * Rules (T647b, 语义基准，T986 保持不变):
 * - missing / empty-string / whitespace-only / non-numeric / non-finite
 *   (NaN, ±Infinity) -> defaultValue
 * - finite numbers -> clamped to [min, max]; decimals truncated toward zero
 * - numeric strings with trailing junk (e.g. "10abc") are treated as
 *   non-numeric -> defaultValue (Number() semantics, not parseInt())
 */
export {
  parseBoundedIntParam,
  parseBoundedFloatParam,
  SEARCH_LIST_MAX_LIMIT,
  SEARCH_LIST_MAX_OFFSET,
  AUTOCOMPLETE_MAX_LIMIT,
} from '@/lib/api/pagination'
