/**
 * Common Utility Functions
 *
 * Shared helper functions used across multiple modules to reduce code duplication.
 *
 * @module lib/common
 * @version 1.0.0
 */

/**
 * Calculate a timestamp threshold for "minutes ago" comparisons.
 * Returns Date.now() minus the specified minutes.
 *
 * @param minutes - Number of minutes to look back
 * @returns Timestamp in milliseconds
 *
 * @example
 * const threshold = getTimeThreshold(30) // 30 minutes ago
 * const oldItems = items.filter(item => item.timestamp < threshold)
 */
const MS_PER_MINUTE = 60_000
const MS_PER_SECOND = 1_000

export function getTimeThreshold(minutes: number): number {
  return Date.now() - minutes * MS_PER_MINUTE
}

/**
 * Parse JSON text with error handling.
 * Returns fallback value if parsing fails.
 *
 * @param text - JSON string to parse
 * @param fallback - Default value to return on parse error (default: null)
 * @returns Parsed object or fallback value
 *
 * @example
 * const data = parseJSON(validJsonString, {})
 * const data = parseJSON(invalidJsonString, { default: true })
 */
export function parseJSON<T>(text: string, fallback: T = null as T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

/**
 * Format duration in human-readable format with appropriate units.
 * Handles microseconds, milliseconds, seconds, and minutes.
 *
 * Uses the unified formatDuration from @/lib/utils/format for consistent behavior.
 * See @/lib/utils/format for the complete implementation including options.
 *
 * @param ms - Duration in milliseconds
 * @returns Formatted duration string
 *
 * @example
 * formatDuration(500)      // "500μs"
 * formatDuration(1500)    // "1.50s"
 * formatDuration(90000)    // "1.5min"
 * formatDuration(3600000)  // "60.0min"
 */
export { formatDuration } from '@/lib/utils/format'