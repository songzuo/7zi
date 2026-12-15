/**
 * String utilities —— 纯字符串处理函数（R279-C 新增）
 *
 * @module lib/utils/string
 *
 * 设计约定：
 * - 全部函数为**纯函数**：不修改入参、不依赖运行环境（无 DOM / Node API）。
 * - 全部接受 `string` 入参；非字符串由调用方保证（TS 编译期约束）。
 * - 边界行为一律「不抛错」，返回确定的降级结果（见各函数 TSDoc）。
 */

// 需要转义的正则元字符集合：.*+?^${}()|[]\ 以及用于分隔符的 /
const REGEXP_SPECIAL_CHARS = /[.*+?^${}()|[\]\\/]/g

/**
 * 转义字符串中的正则元字符，使其可以安全地作为正则的字面量部分使用。
 *
 * 转义的字符集合：`.` `*` `+` `?` `^` `$` `{` `}` `(` `)` `|` `[` `]` `\` `/`
 * （`/` 通常用于 `new RegExp(string)` 与 `String.replace` 的分隔符形式，一并转义更安全。）
 *
 * @param input - 待转义的原始字符串（可以为空串）
 * @returns 转义后的字符串；输入为空串时返回空串
 * @example
 * escapeRegExp('a.b')        // 'a\\.b'
 * escapeRegExp('(x)')        // '\\(x\\)'
 * escapeRegExp('')           // ''
 *
 * @example
 * // 典型用法：把用户输入当作字面量插入正则
 * new RegExp(escapeRegExp('c++')).test('c++') // true
 */
export function escapeRegExp(input: string): string {
  if (!input) return ''
  return input.replace(REGEXP_SPECIAL_CHARS, '\\$&')
}

/**
 * 截断字符串到指定长度。
 *
 * **长度约定（重要）**：返回值总长 **≤ `maxLength`**（含省略号）。
 * 即截断后保留的前缀长度为 `maxLength - ellipsis.length`，省略号本身也计入总长。
 *
 * 边界行为：
 * - `maxLength <= 0` → 返回空串 `''`。
 * - `maxLength` 非有限（`NaN` / `Infinity`）→ `NaN` 视为 0 返回空串；`Infinity` 返回原串。
 * - `input` 长度本就 ≤ `maxLength` → 原样返回（不追加省略号）。
 * - `ellipsis` 长度 ≥ `maxLength` → 只保留省略号的前 `maxLength` 个字符（可能为空串）。
 *
 * @param input - 待截断的原始字符串
 * @param maxLength - 结果允许的最大总长度（含省略号）
 * @param ellipsis - 截断标记，默认 `'…'`
 * @returns 长度 ≤ `maxLength` 的截断结果
 * @example
 * truncate('Hello World', 8)          // 'Hello W…'（总长 8）
 * truncate('Hello', 8)                // 'Hello'（未超长，不加省略号）
 * truncate('Hello', 0)                // ''
 * truncate('Hello World', 8, '...')   // 'Hello...'
 */
export function truncate(input: string, maxLength: number, ellipsis = '…'): string {
  if (typeof maxLength !== 'number' || Number.isNaN(maxLength)) return ''
  if (maxLength <= 0) return ''
  if (!Number.isFinite(maxLength)) return input
  if (input.length <= maxLength) return input

  const marker = ellipsis ?? ''
  const keep = maxLength - marker.length
  if (keep <= 0) return marker.slice(0, maxLength)
  return input.slice(0, keep) + marker
}

/**
 * 生成 URL 友好的 slug（小写、非 ASCII 字母数字一律转连字符、去首尾连字符）。
 *
 * 规则：
 * 1. 统一转小写。
 * 2. 连续的非 `[a-z0-9]` 字符（含空格、标点、**中文等非 ASCII 字符**）折叠为单个 `-`。
 * 3. 去掉首尾的 `-`。
 *
 * 注意：本实现只保留 ASCII 字母与数字，中文等字符会被替换为 `-`（符合常见 slug 规范）。
 *
 * @param input - 原始字符串
 * @returns slug 字符串；无非 ASCII 字母数字时返回空串
 * @example
 * slugify('Hello World!')   // 'hello-world'
 * slugify('  --A B--  ')    // 'a-b'
 * slugify('Café 2024')      // 'caf-2024'
 * slugify('中文标题')        // ''
 */
export function slugify(input: string): string {
  if (!input) return ''
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
}

/**
 * 首字母大写（其余字符**保持原样**，不做全小写化）。
 *
 * 边界行为：
 * - 空串 → 空串。
 * - 首字符不是字母（如数字、符号、中文）→ 保持不变（`toUpperCase` 对其无效果）。
 *
 * @param input - 原始字符串
 * @returns 首字符大写后的字符串
 * @example
 * capitalize('hello')     // 'Hello'
 * capitalize('hello WORLD') // 'Hello WORLD'
 * capitalize('7zi')       // '7zi'
 * capitalize('')          // ''
 */
export function capitalize(input: string): string {
  if (!input) return ''
  return input.charAt(0).toUpperCase() + input.slice(1)
}
