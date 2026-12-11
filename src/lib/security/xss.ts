/**
 * XSS Protection Module
 *
 * 生产级 XSS 防御原语：HTML 实体转义、危险标签剥离、危险属性剥离、
 * 危险协议 URL 拦截，以及一条可直接用于 `innerHTML` 的安全清洗流水线。
 *
 * 设计要点：
 * 1. **实体转义不足以保护 innerHTML** —— 转义 `<` 能阻止标签生成，但
 *    `<img src=x onerror=alert(1)>` 这类属性型载荷仍会泄漏原始事件名，
 *    在任何会二次解码实体的上下文里都不安全。因此安全流水线是：
 *    剥离危险标签 -> 剥离危险属性 -> 转义剩余实体。
 * 2. **协议判断必须先归一化** —— 浏览器会忽略 URL scheme 中的空白与
 *    控制字符，`java\tscript:` / `java script:` / `java\u0000script:` 均可执行。
 * 3. **模板注入单独处理** —— `${}` / `{{}}` 在服务端模板引擎里会触发求值，
 *    需要在转义阶段一并中和。
 *
 * 这些能力此前只以内联副本的形式存在于 `src/test/security/xss-protection.test.ts`，
 * 生产代码从未使用 —— 本模块是该能力的唯一真实实现。
 */

/** HTML 实体转义映射表 */
const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '/': '&#x2F;',
  '`': '&#x60;',
  '=': '&#x3D;',
}

/** 禁止在 href/src 等属性中出现的协议 */
const DANGEROUS_PROTOCOLS = ['javascript:', 'data:', 'vbscript:', 'file:'] as const

/** 需要整体移除的危险标签 */
const DANGEROUS_TAG_PATTERNS: RegExp[] = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
  /<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi,
  /<embed\b[^>]*>/gi,
  /<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi,
  /<script[^>]*>/gi,
  /<\/script>/gi,
]

/**
 * 转义 HTML 特殊字符（& < > " ' / ` =）
 *
 * @param input - 原始输入
 * @returns 转义后的安全字符串
 */
export function escapeHtml(input: string): string {
  return String(input).replace(/[&<>"'`=/]/g, char => HTML_ENTITIES[char] || char)
}

/**
 * 转义输入并中和模板注入语法（`${}` / `{{}}`）
 *
 * @param input - 原始输入
 * @returns 转义后的安全字符串；空输入返回空串
 */
export function sanitizeInput(input: string): string {
  if (!input) return ''

  return (
    escapeHtml(input)
      // Prevent template injection patterns
      .replace(/\$\{/g, '&#x24;&#x7B;')
      .replace(/\{\{/g, '&#x7B;&#x7B;')
  )
}

/**
 * 移除危险 HTML 标签（script / iframe / object / embed / form）
 *
 * 使用多趟替换以处理嵌套标签。
 *
 * @param input - 原始输入
 * @returns 不含危险标签的字符串
 */
export function stripDangerousTags(input: string): string {
  let result = input

  // Multiple passes to handle nested tags
  for (let i = 0; i < 3; i++) {
    for (const pattern of DANGEROUS_TAG_PATTERNS) {
      result = result.replace(pattern, '')
    }
  }

  return result
}

/**
 * 移除危险属性（事件处理器 on* 与脚本协议 javascript:/data:/vbscript:）
 *
 * @param input - 原始输入
 * @returns 不含危险属性的字符串
 */
export function stripDangerousAttributes(input: string): string {
  return input
    .replace(/\s*on\w+\s*=\s*["'][^"']*["']/gi, '')
    .replace(/\s*on\w+\s*=\s*[^\s>]*/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/data:/gi, '')
    .replace(/vbscript:/gi, '')
}

/**
 * 校验 URL 是否可安全用于 href/src 等属性
 *
 * @param url - 待校验 URL
 * @returns 安全返回 true
 */
export function isSafeUrl(url: string): boolean {
  if (!url) return false

  // Normalize aggressively before checking the protocol:
  // browsers ignore whitespace and control characters inside a URL scheme,
  // so "java\tscript:" / "java script:" / "java\u0000script:" are all executable.
  const normalizedUrl = url
    .toLowerCase()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0020\u007F]/g, '')
    .trim()

  return !DANGEROUS_PROTOCOLS.some(protocol => normalizedUrl.startsWith(protocol))
}

/**
 * 为 `innerHTML` 插入准备用户输入
 *
 * 流水线：剥离危险标签 -> 剥离危险属性 -> 转义实体。
 *
 * @param input - 用户输入
 * @returns 可安全插入 innerHTML 的字符串
 */
export function sanitizeForInnerHTML(input: string): string {
  if (!input) return ''
  return escapeHtml(stripDangerousAttributes(stripDangerousTags(String(input))))
}
