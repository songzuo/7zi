/**
 * Format utilities - formatFileSize, formatNumber
 *
 * @module lib/utils/format
 */

const FILE_SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const
const LOG2_BYTES_PER_UNIT = 10 // 1024 = 2^10, so unit index = floor(log2(bytes) / 10)

/**
 * 基础实现边界（R170-A #1）：本函数为无 locale 基础版，第二参是 decimals（小数位），自实现 1024 进制、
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
