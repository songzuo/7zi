/**
 * ID generation utilities - generateId, generateUUID
 *
 * @module lib/utils/id
 */

/**
 * Helper function to format raw bytes as UUID v4 string
 * @param {Uint8Array | Buffer} bytes - 16 bytes of random data
 * @returns {string} UUID v4 formatted string
 * @private
 */
function formatUUIDv4(bytes: Uint8Array | Buffer): string {
  // Uint8Array.prototype.toString ignores the encoding arg (yields comma-joined
  // decimals); only Buffer honours 'hex'. Convert explicitly so both work.
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  const variant = parseInt(hex[16], 16)
  const variantChar = ((variant & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variantChar}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Generate a unique ID (UUID v4)
 *
 * 优化点:
 * 1. 优先使用 crypto.randomUUID（浏览器和现代 Node.js）
 * 2. 使用 crypto.getRandomValues 替代 Math.random（更安全）
 * 3. 提取 formatUUIDv4 公共函数，避免重复代码
 * 4. 减少不必要的字符串拼接和条件判断
 *
 * @param {string} prefix - Optional prefix
 * @returns {string} Unique ID
 * @example
 * generateId() // "550e8400-e29b-41d4-a716-446655440000"
 * generateId('user') // "user-550e8400-e29b-41d4-a716-446655440000"
 */
export function generateId(prefix: string = ''): string {
  // Use crypto.randomUUID if available (modern browsers/Node.js 15+)
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    const uuid = crypto.randomUUID()
    return prefix ? `${prefix}-${uuid}` : uuid
  }

  // Use crypto.getRandomValues (browser) or crypto.randomBytes (Node.js)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    const uuid = formatUUIDv4(bytes)
    return prefix ? `${prefix}-${uuid}` : uuid
  }

  // For Node.js, we rely on the global crypto object which is available in modern Node.js
  // No need for require() as it's lint-forbidden

  // Final fallback: Math.random (should rarely reach here)
  const hex = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
  return prefix ? `${prefix}-${hex}` : hex
}

/**
 * Alias for generateId() - for consistency with crypto module
 * @returns {string} UUID v4 string
 */
export function generateUUID(): string {
  return generateId()
}

/**
 * Generate a cryptographically secure random ID (short form).
 *
 * 后移植自 7zi-frontend 子应用 `src/lib/utils.ts` 的同名实现，
 * 供根 `src/lib/automation/automation-engine.ts` 及未来根代码使用，
 * 避免根代码再反向相对导入子应用（构建镜像须排除 5.4G 子应用）。
 * 格式与子应用一致：可选前缀 `prefix_` + base36 随机串（默认长 9）。
 *
 * @param {string} prefix - Optional prefix
 * @param {number} length - Length of random part (default 9)
 * @returns {string} Secure random ID string
 * @example
 * generateSecureId('user') // "user_a1b2c3d4e"
 */
export function generateSecureId(prefix?: string, length = 9): string {
  let randomPart: string
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const array = new Uint8Array(length)
    crypto.getRandomValues(array)
    randomPart = Array.from(array, byte => byte.toString(36).padStart(2, '0'))
      .join('')
      .slice(0, length)
  } else {
    // Fallback for older environments
    randomPart = Math.random().toString(36).substring(2, 2 + length)
  }
  return prefix ? `${prefix}_${randomPart}` : randomPart
}
