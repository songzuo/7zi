/**
 * Re-export shim — canonical implementation lives in `@/lib/utils`
 * (src/lib/utils.ts), which has the wider import surface (58 refs vs 1
 * direct ref + core barrel). Kept so existing imports from
 * `@/core/utils/utils` and `@/core/utils` keep working unchanged.
 * No default export existed in the original file, so none is added.
 */
export * from '../../lib/utils'
