/**
 * Text utilities —— 纯文本处理函数（R281-C 新增）
 *
 * @module lib/utils/text
 *
 * 设计约定：
 * - 全部函数为**纯函数**：不修改入参、不依赖运行环境（无 DOM / Node API）。
 * - 全部接受 `string` 入参；非字符串由调用方保证（TS 编译期约束）。
 * - 边界行为一律「不抛错」，返回确定的降级结果（见各函数 TSDoc）。
 * - 涉及 HTML 的函数（`stripHtml` / `highlight`）只做**纯字符串**处理，
 *   不触碰 DOM；`highlight` 输出前必须已转义，避免 XSS。
 */

/** 正则元字符集合：用于把用户输入安全地当作字面量匹配 */
const REGEXP_SPECIAL_CHARS = /[.*+?^${}()|[\]\\/]/g

/** 连续空白（Unicode 空白） */
const WHITESPACE_RUN = /\s+/g

/** HTML 标签（成对标签、注释、自闭合） */
const HTML_TAG = /<!--[\s\S]*?-->|<[^>]*>/g

/** 需要整体移除的脚本/样式块（含内容） */
const HTML_SCRIPT_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi

/** 可解码的常见 HTML 实体（单次解码，不做二次解码） */
const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
}

/** 实体匹配（大小写不敏感的单次替换） */
const HTML_ENTITY_PATTERN = /&(?:amp|lt|gt|quot|#39|nbsp);/gi

/** 单词首字母（含后续字母与组合记号、撇号），Unicode 安全 */
const WORD_PATTERN = /\p{L}[\p{L}\p{M}'’]*/gu

/**
 * 转义字符串中的正则元字符（内部工具，不对外导出）。
 *
 * @param input - 待转义的字符串
 * @returns 可安全用作正则字面量的字符串
 */
function escapeRegExpLiteral(input: string): string {
  if (!input) return ''
  return input.replace(REGEXP_SPECIAL_CHARS, '\\$&')
}

/**
 * 转义 HTML 特殊字符（内部工具，不对外导出）。
 *
 * 转义集合：`&` → `&amp;`、`<` → `&lt;`、`>` → `&gt;`、`"` → `&quot;`、`'` → `&#39;`。
 *
 * @param input - 待转义的原始文本
 * @returns 转义后的安全 HTML 文本
 */
function escapeHtml(input: string): string {
  if (!input) return ''
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 折叠连续空白为单个空格，并去除首尾空白。
 *
 * 空白定义沿用 `\\s`（含空格、制表符、换行、全角空格 `　` 等 Unicode 空白）。
 *
 * 边界行为：
 * - 空串 → 空串。
 * - 纯空白 → 空串。
 *
 * @param input - 原始字符串
 * @returns 空白已折叠并 trim 的字符串
 * @example
 * normalizeWhitespace('  hello   world  ') // 'hello world'
 * normalizeWhitespace('a\n\n\tb')          // 'a b'
 * normalizeWhitespace('   ')               // ''
 */
export function normalizeWhitespace(input: string): string {
  if (!input) return ''
  return input.replace(WHITESPACE_RUN, ' ').trim()
}

/**
 * 按单词首字母大写（其余字母小写）。
 *
 * - 单词以 **Unicode 字母** 为起点（`\p{L}`），兼容重音字母、中文、emoji 前后文本。
 * - 撇号视为单词内部字符（`don't` → `Don't`）。
 * - 非字母字符（数字、符号、emoji）不参与大小写处理，原样保留。
 *
 * 边界行为：
 * - 空串 → 空串。
 * - 无字母的字符串 → 原样返回。
 *
 * @param input - 原始字符串
 * @returns 首字母大写后的字符串
 * @example
 * toTitleCase('hello world')   // 'Hello World'
 * toTitleCase('HELLO WORLD')   // 'Hello World'
 * toTitleCase("don't panic")   // "Don't Panic"
 * toTitleCase('café noir')     // 'Café Noir'
 */
export function toTitleCase(input: string): string {
  if (!input) return ''
  return input.replace(WORD_PATTERN, (word) => {
    // 按码点切分：非 BMP 字母（如 Deseret U+10400）在 UTF-16 中占两个码元，
    // 用 word[0] / word.slice(1) 会截断代理对，导致首字母丢失大小写转换。
    const [first, ...rest] = Array.from(word)
    return first.toUpperCase() + rest.join('').toLowerCase()
  })
}

/**
 * 去除 HTML 标签并解码常见实体。
 *
 * 处理顺序：
 * 1. 整体移除 `<script>` / `<style>` 块（含其内容）。
 * 2. 移除剩余标签与 HTML 注释。
 * 3. **单次**解码常见实体：`&amp;` `&lt;` `&gt;` `&quot;` `&#39;` `&nbsp;`
 *    （`&nbsp;` 解码为普通空格；不做二次解码，`&amp;lt;` → `&lt;`）。
 *
 * 边界行为：
 * - 空串 → 空串。
 * - 无标签无实体 → 原样返回。
 *
 * @param input - 含 HTML 的原始字符串
 * @returns 纯文本结果
 * @example
 * stripHtml('<p>Hello <b>World</b></p>')   // 'Hello World'
 * stripHtml('a &amp; b &lt;c&gt;')        // 'a & b <c>'
 * stripHtml('<script>x()</script>ok')      // 'ok'
 */
export function stripHtml(input: string): string {
  if (!input) return ''
  const withoutBlocks = input.replace(HTML_SCRIPT_STYLE, '')
  const withoutTags = withoutBlocks.replace(HTML_TAG, '')
  return withoutTags.replace(HTML_ENTITY_PATTERN, (entity) => {
    const key = entity.toLowerCase()
    return HTML_ENTITIES[key] ?? entity
  })
}

/**
 * 按**词数**截断字符串。
 *
 * - 以空白分隔的词为单位计数（连续空白视为一个分隔符）。
 * - 词数不超过 `maxWords` 时原样返回（不追加省略号）。
 * - 被截断时在末尾追加 `ellipsis`（默认 `'…'`）。
 *
 * 边界行为：
 * - `maxWords <= 0` 或 `NaN` → 空串。
 * - `maxWords` 为 `Infinity` → 原样返回。
 * - 空串 → 空串。
 *
 * @param input - 原始字符串
 * @param maxWords - 允许保留的最大词数
 * @param ellipsis - 截断标记，默认 `'…'`
 * @returns 截断后的字符串
 * @example
 * truncateWords('the quick brown fox', 3)      // 'the quick brown…'
 * truncateWords('the quick brown fox', 10)     // 'the quick brown fox'
 * truncateWords('one two', 0)                 // ''
 * truncateWords('one two', 1, '...')           // 'one...'
 */
export function truncateWords(input: string, maxWords: number, ellipsis = '…'): string {
  if (!input) return ''
  if (typeof maxWords !== 'number' || Number.isNaN(maxWords)) return ''
  if (maxWords <= 0) return ''
  if (!Number.isFinite(maxWords)) return input

  const words = input.split(/\s+/).filter(Boolean)
  if (words.length <= maxWords) return input
  return words.slice(0, maxWords).join(' ') + (ellipsis ?? '')
}

/**
 * 在文本中把 `keyword` 的匹配片段用 `<mark>` 包裹（高亮）。
 *
 * 安全约定：
 * - **先转义 HTML**（`&` `<` `>` `"` `'`），再包裹 `<mark>`，避免 XSS。
 * - 匹配为**大小写不敏感**的字面量匹配（keyword 中的正则元字符按字面量处理）。
 * - 输出可安全用于 `dangerouslySetInnerHTML`（`<mark>` 是唯一被注入的标签）。
 *
 * 边界行为：
 * - `keyword` 为空串 / 纯空白 → 返回**转义后**的原文（不加 `<mark>`）。
 * - 无匹配 → 返回转义后的原文。
 *
 * @param input - 原始字符串
 * @param keyword - 待高亮的关键词
 * @returns 含 `<mark>` 包裹的高亮 HTML 片段
 * @example
 * highlight('Hello World', 'world')      // 'Hello <mark>World</mark>'
 * highlight('a.b', '.')                  // 'a<mark>.</mark>b'
 * highlight('<b>x</b>', 'x')              // '&lt;b&gt;<mark>x</mark>&lt;/b&gt;'
 */
export function highlight(input: string, keyword: string): string {
  if (!input) return ''
  const needle = keyword.trim()
  if (!needle) return escapeHtml(input)

  const pattern = new RegExp(escapeRegExpLiteral(needle), 'gi')
  let result = ''
  let cursor = 0
  for (const match of input.matchAll(pattern)) {
    const index = match.index ?? 0
    const matched = match[0]
    result += escapeHtml(input.slice(cursor, index))
    result += `<mark>${escapeHtml(matched)}</mark>`
    cursor = index + matched.length
  }
  result += escapeHtml(input.slice(cursor))
  return result
}
