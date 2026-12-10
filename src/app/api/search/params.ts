/**
 * Search endpoint pagination parameter guards.
 *
 * Pure helpers only — no auth / audit coupling.
 *
 * Rules (T647b):
 * - missing / empty-string / whitespace-only / non-numeric / non-finite
 *   (NaN, ±Infinity) -> defaultValue
 * - finite numbers -> clamped to [min, max]; decimals truncated toward zero
 * - numeric strings with trailing junk (e.g. "10abc") are treated as
 *   non-numeric -> defaultValue (Number() semantics, not parseInt())
 */
export function parseBoundedIntParam(
  raw: string | number | null | undefined,
  opts: { defaultValue: number; min: number; max: number }
): number {
  let num: number
  if (raw === null || raw === undefined) {
    return opts.defaultValue
  }
  if (typeof raw === 'string') {
    if (raw.trim() === '') return opts.defaultValue
    num = Number(raw)
  } else {
    num = raw
  }
  if (!Number.isFinite(num)) {
    return opts.defaultValue
  }
  return Math.min(opts.max, Math.max(opts.min, Math.trunc(num)))
}

/**
 * Bounded float param (e.g. fuzzyThreshold):
 * - missing / empty / non-numeric / non-finite -> defaultValue
 * - otherwise clamped to [min, max] (no truncation)
 */
export function parseBoundedFloatParam(
  raw: string | number | null | undefined,
  opts: { defaultValue: number; min: number; max: number }
): number {
  let num: number
  if (raw === null || raw === undefined) {
    return opts.defaultValue
  }
  if (typeof raw === 'string') {
    if (raw.trim() === '') return opts.defaultValue
    num = Number(raw)
  } else {
    num = raw
  }
  if (!Number.isFinite(num)) {
    return opts.defaultValue
  }
  return Math.min(opts.max, Math.max(opts.min, num))
}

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
