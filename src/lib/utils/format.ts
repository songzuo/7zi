/**
 * Format utilities - formatFileSize, formatNumber, formatDuration
 *
 * @module lib/utils/format
 */

const FILE_SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const
const LOG2_BYTES_PER_UNIT = 10 // 1024 = 2^10, so unit index = floor(log2(bytes) / 10)

/**
 * 基础实现边界（R170-A #1）：本函数为无 locale 基础版，第二参是 decimals（小数位），自实现 1024 进制 +
 * PB 钳制、负号、NaN/Infinity 处理。与 `@/lib/number-i18n.formatFileSize(bytes, locale)` 同名不同参
 * （走 Intl.NumberFormat + locale），**不等价**（如 de-DE 小数逗号、<1024 时小数舍入、999.999 进位边界），
 * 故不合并、不改名——改名会动大量调用点。number-i18n 版保留为 locale 包装层。
 *
 * Format file size in human-readable format
 * @param {number} bytes - Size in bytes
 * @param {number} decimals - Number of decimal places (default: 1)
 * @returns {string} Formatted file size
 * @example
 * formatFileSize(1024) // "1.0 KB"
 * formatFileSize(1048576) // "1.0 MB"
 */
export function formatFileSize(bytes: number, decimals: number = 1): string {
  if (isNaN(bytes)) return 'NaN B'
  if (!isFinite(bytes)) return 'Infinity B'
  if (bytes === 0) return `${(0).toFixed(decimals)} B`

  // Handle negative values - format the absolute value and prepend minus sign
  const isNegative = bytes < 0
  const absBytes = Math.abs(bytes)

  // Clamp to [0, largest unit]: values beyond PB don't index past the array,
  // and sub-byte values (0 < bytes < 1) don't underflow to unit index -1
  // (previously returned e.g. '512.0 undefined').
  const i = Math.max(
    0,
    Math.min(
      Math.floor(Math.log2(absBytes) / LOG2_BYTES_PER_UNIT),
      FILE_SIZE_UNITS.length - 1
    )
  )

  const value = absBytes / 1024 ** i
  const formattedValue = value.toFixed(decimals)

  return `${isNegative ? '-' : ''}${formattedValue} ${FILE_SIZE_UNITS[i]}`
}

/**
 * Format number with thousands separator
 * @param {number} num - Number to format
 * @param {string} separator - Thousands separator (default: ",")
 * @returns {string} Formatted number
 * @example
 * formatNumber(1000000) // "1,000,000"
 * formatNumber(1000000, ".") // "1.000.000"
 */
export function formatNumber(num: number, separator: string = ','): string {
  const raw = Math.abs(num).toString()
  // Exponential notation (e.g. 1e+21) has no plain integer part to group;
  // return it untouched rather than inserting separators into the exponent.
  if (raw.includes('e')) return num < 0 ? `-${raw}` : raw

  const dotIndex = raw.indexOf('.')
  const integerPart = dotIndex === -1 ? raw : raw.slice(0, dotIndex)
  const decimalPart = dotIndex === -1 ? '' : raw.slice(dotIndex + 1)

  // Function replacer so a separator containing '$' patterns is inserted literally.
  const formattedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, () => separator)

  const result = decimalPart ? `${formattedInteger}.${decimalPart}` : formattedInteger

  return num < 0 ? `-${result}` : result
}

const MS_PER_MINUTE = 60_000
const MS_PER_SECOND = 1_000
const MS_PER_HOUR = 3_600_000

export interface FormatDurationOptions {
  /** Output style: 'compact' (default, common.ts style) | 'verbose' (log-aggregator style: Xm Ys) | 'hms' (audio-utils style: H:MM:SS) | 'withUnit' (monitoring style: 123ms) */
  style?: 'compact' | 'verbose' | 'hms' | 'withUnit'
  /** Input unit if not milliseconds */
  inputUnit?: 'ms' | 's'
  /** For 'withUnit' style: output unit */
  outputUnit?: 'ms' | 's' | 'min' | 'h'
  /** Precision override for compact style (1 for ms/s, 1 for min, 2 for ms < 10) */
  precision?: number
}

/**
 * Unified duration formatting replacing 5 implementations:
 * - src/lib/common.ts (compact, μs/ms/s/min, 2dp for <10ms)
 * - src/lib/timing.ts (compact, different precision)
 * - src/lib/log-aggregator/utils/helpers.ts (verbose: Xm Ys / Xh Ym)
 * - src/lib/monitoring/utils.ts (withUnit: 123ms)
 * - src/lib/multimodal/audio-utils.ts (hms: H:MM:SS, input in seconds)
 *
 * @param ms - Duration in milliseconds (unless inputUnit='s')
 * @param options - Formatting options
 * @returns Formatted duration string
 */
export function formatDuration(ms: number, options: FormatDurationOptions = {}): string {
  const { style = 'compact', inputUnit = 'ms', outputUnit = 'ms', precision } = options

  // Convert to ms if input is in seconds (audio-utils compatibility)
  // 从此往后 durationMs 只被读取，不再重新赋值 —— 用 const 表达这个事实。
  const durationMs = inputUnit === 's' ? ms * 1000 : ms

  if (durationMs <= 0) {
    if (style === 'hms') return '0:00'
    if (style === 'withUnit') return `0${outputUnit}`
    return '0ms'
  }

  const isNegative = durationMs < 0
  const absMs = Math.abs(durationMs)

  const formatWithSign = (str: string) => (isNegative ? `-${str}` : str)

  switch (style) {
    case 'compact': {
      // common.ts / timing.ts style: μs/ms/s/min with smart precision
      if (absMs < 1) {
        const us = absMs * 1000
        return formatWithSign(us < 1 ? '0μs' : `${us.toFixed(0)}μs`)
      }
      if (absMs < MS_PER_SECOND) {
        // 2dp for < 10ms, 1dp for >= 10ms (common.ts behavior)
        const dp = absMs < 10 ? 2 : (precision ?? 1)
        return formatWithSign(`${absMs.toFixed(dp)}ms`)
      }
      if (absMs < MS_PER_MINUTE) {
        const secs = absMs / MS_PER_SECOND
        const dp = secs < 10 ? 2 : (precision ?? 1)
        return formatWithSign(`${secs.toFixed(dp)}s`)
      }
      const mins = absMs / MS_PER_MINUTE
      return formatWithSign(`${mins.toFixed(precision ?? 1)}min`)
    }

    case 'verbose': {
      // log-aggregator style: Xm Ys / Xh Ym
      if (absMs < MS_PER_MINUTE) {
        return formatWithSign(`${Math.round(absMs)}ms`)
      }
      if (absMs < MS_PER_HOUR) {
        const minutes = Math.floor(absMs / MS_PER_MINUTE)
        const seconds = Math.round((absMs % MS_PER_MINUTE) / MS_PER_SECOND)
        return formatWithSign(`${minutes}m ${seconds}s`)
      }
      const hours = Math.floor(absMs / MS_PER_HOUR)
      const minutes = Math.round((absMs % MS_PER_HOUR) / MS_PER_MINUTE)
      return formatWithSign(`${hours}h ${minutes}m`)
    }

    case 'hms': {
      // audio-utils style: H:MM:SS (input in seconds)
      const totalSeconds = Math.round(absMs / 1000)
      const hours = Math.floor(totalSeconds / 3600)
      const minutes = Math.floor((totalSeconds % 3600) / 60)
      const seconds = totalSeconds % 60
      if (hours > 0) {
        return formatWithSign(`${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`)
      }
      return formatWithSign(`${minutes}:${seconds.toString().padStart(2, '0')}`)
    }

    case 'withUnit': {
      // monitoring style: 123ms / 45s / 2min / 1h
      let value: number
      let unit: string
      switch (outputUnit) {
        case 'ms':
          value = absMs
          unit = 'ms'
          break
        case 's':
          value = absMs / MS_PER_SECOND
          unit = 's'
          break
        case 'min':
          value = absMs / MS_PER_MINUTE
          unit = 'min'
          break
        case 'h':
          value = absMs / MS_PER_HOUR
          unit = 'h'
          break
      }
      return formatWithSign(`${value.toFixed(0)}${unit}`)
    }

    default:
      return formatDuration(durationMs, { style: 'compact' })
  }
}

/**
 * Convenience: format duration from seconds with hms style (audio-utils compat)
 * @deprecated Use formatDuration(seconds, { style: 'hms', inputUnit: 's' })
 */
export function formatDurationFromSeconds(seconds: number): string {
  return formatDuration(seconds, { style: 'hms', inputUnit: 's' })
}