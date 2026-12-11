/**
 * Input Validation Module (production)
 *
 * 通用输入校验原语：邮箱、密码、姓名、URL、电话、消息、数值、日期、文件。
 *
 * 这些能力此前只以内联副本的形式存在于 `src/test/security/input-validation.test.ts`
 * —— 断言的对象是测试文件自己定义的函数，生产代码从未调用过它们。
 * 本模块把校验规则提升为生产实现，供 API 路由 / 表单 / Server Action 复用，
 * 测试则改为真正引用它。
 *
 * 约定：所有校验函数返回 `{ valid, error? }`（复合规则返回 `{ valid, errors[] }`），
 * 不抛异常，便于在 Zod / 手写校验混用的仓库里安全复用。
 */

/** 单字段校验结果 */
export interface ValidationOutcome {
  valid: boolean
  error?: string
}

/** 多规则校验结果 */
export interface ValidationOutcomeList {
  valid: boolean
  errors: string[]
}

/** 数值校验选项 */
export interface NumberValidationOptions {
  min?: number
  max?: number
  integer?: boolean
  required?: boolean
}

/** 数值校验结果 */
export interface NumberValidationResult {
  valid: boolean
  error?: string
  value?: number
}

/** 日期校验选项 */
export interface DateValidationOptions {
  minDate?: Date
  maxDate?: Date
  format?: string
}

/** 日期校验结果 */
export interface DateValidationResult {
  valid: boolean
  error?: string
  value?: Date
}

/** 消息校验选项 */
export interface MessageValidationOptions {
  minLength?: number
  maxLength?: number
}

/** 文件校验选项 */
export interface FileValidationOptions {
  maxSizeBytes?: number
  allowedTypes?: string[]
  allowedExtensions?: string[]
}

/** 待校验文件描述 */
export interface FileDescriptor {
  name: string
  size: number
  type: string
}

/** 危险 URL 协议 */
const DANGEROUS_URL_PROTOCOLS = ['javascript:', 'data:', 'vbscript:', 'file:']

// ============================================================================
// Email
// ============================================================================

/**
 * 校验邮箱地址
 *
 * @param email - 邮箱地址
 * @returns 校验结果
 */
export function validateEmail(email: string): ValidationOutcome {
  if (!email || typeof email !== 'string') {
    return { valid: false, error: 'Email is required' }
  }

  const trimmed = email.trim()

  if (trimmed.length === 0) {
    return { valid: false, error: 'Email is required' }
  }

  // Reject null bytes and other control characters (can be used to truncate
  // values in downstream C-based parsers / logs / headers)
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, error: 'Invalid characters in email' }
  }

  if (trimmed.length > 254) {
    return { valid: false, error: 'Email is too long' }
  }

  // RFC 5322 simplified email regex
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

  if (!emailRegex.test(trimmed)) {
    return { valid: false, error: 'Invalid email format' }
  }

  // Check for dangerous patterns
  const dangerousPatterns = [/<script/i, /javascript:/i, /on\w+=/i]

  for (const pattern of dangerousPatterns) {
    if (pattern.test(trimmed)) {
      return { valid: false, error: 'Invalid characters in email' }
    }
  }

  return { valid: true }
}

// ============================================================================
// Password
// ============================================================================

/** 弱密码精确匹配列表 */
const WEAK_PASSWORDS = ['password', 'Password1!', '12345678', 'qwerty123']

/** 弱密码词根列表 */
const WEAK_PASSWORD_BASES = [
  'password',
  'passwd',
  '12345678',
  '123456789',
  'qwerty',
  'letmein',
  'welcome',
]

/**
 * 校验密码强度
 *
 * @param password - 明文密码
 * @returns 校验结果（列出全部违规项）
 */
export function validatePassword(password: string): ValidationOutcomeList {
  const errors: string[] = []

  if (!password || typeof password !== 'string') {
    return { valid: false, errors: ['Password is required'] }
  }

  if (password.length < 8) {
    errors.push('Password must be at least 8 characters')
  }

  if (password.length > 128) {
    errors.push('Password must be less than 128 characters')
  }

  if (!/[a-z]/.test(password)) {
    errors.push('Password must contain at least one lowercase letter')
  }

  if (!/[A-Z]/.test(password)) {
    errors.push('Password must contain at least one uppercase letter')
  }

  if (!/[0-9]/.test(password)) {
    errors.push('Password must contain at least one number')
  }

  if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
    errors.push('Password must contain at least one special character')
  }

  // Check for common weak passwords.
  // NOTE: a naive `includes()` check produces false positives on legitimately
  // strong passwords that merely contain the word (e.g. "S3cur3#Password").
  // We compare the normalized form against known-weak bases instead.
  const normalized = password.toLowerCase().replace(/[^a-z0-9]/g, '')
  const deLeeted = normalized
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/8/g, 'b')

  const isWeak =
    WEAK_PASSWORDS.some(weak => password.toLowerCase() === weak.toLowerCase()) ||
    WEAK_PASSWORD_BASES.some(base => {
      // exact match, or weak base followed only by digits ("password1", "qwerty123")
      if (normalized === base || deLeeted === base) return true
      if (normalized.startsWith(base) && /^\d+$/.test(normalized.slice(base.length))) return true
      return false
    })

  if (isWeak) {
    errors.push('Password is too common')
  }

  return { valid: errors.length === 0, errors }
}

// ============================================================================
// Name
// ============================================================================

/**
 * 校验人名
 *
 * @param name - 姓名
 * @returns 校验结果
 */
export function validateName(name: string): ValidationOutcome {
  if (!name || typeof name !== 'string') {
    return { valid: false, error: 'Name is required' }
  }

  const trimmed = name.trim()

  if (trimmed.length === 0) {
    return { valid: false, error: 'Name is required' }
  }

  if (trimmed.length > 100) {
    return { valid: false, error: 'Name is too long' }
  }

  if (trimmed.length < 2) {
    return { valid: false, error: 'Name is too short' }
  }

  // Allow letters, spaces, hyphens, apostrophes, and common international characters
  const validNameRegex = /^[\p{L}\s\-']+$/u

  if (!validNameRegex.test(trimmed)) {
    return { valid: false, error: 'Name contains invalid characters' }
  }

  return { valid: true }
}

// ============================================================================
// URL
// ============================================================================

/**
 * 校验 URL（仅允许 http / https）
 *
 * @param url - URL 字符串
 * @returns 校验结果
 */
export function validateUrl(url: string): ValidationOutcome {
  if (!url || typeof url !== 'string') {
    return { valid: false, error: 'URL is required' }
  }

  const trimmed = url.trim()

  if (trimmed.length === 0) {
    return { valid: false, error: 'URL is required' }
  }

  if (trimmed.length > 2048) {
    return { valid: false, error: 'URL is too long' }
  }

  // Check for dangerous protocols
  const lowerUrl = trimmed.toLowerCase()

  for (const protocol of DANGEROUS_URL_PROTOCOLS) {
    if (lowerUrl.startsWith(protocol)) {
      return { valid: false, error: 'Invalid URL protocol' }
    }
  }

  try {
    const parsed = new URL(trimmed)

    // Only allow http and https
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { valid: false, error: 'Only HTTP and HTTPS URLs are allowed' }
    }

    return { valid: true }
  } catch {
    return { valid: false, error: 'Invalid URL format' }
  }
}

// ============================================================================
// Phone
// ============================================================================

/**
 * 校验电话号码（国际或本地格式）
 *
 * @param phone - 电话号码
 * @returns 校验结果
 */
export function validatePhone(phone: string): ValidationOutcome {
  if (!phone || typeof phone !== 'string') {
    return { valid: false, error: 'Phone number is required' }
  }

  // Remove common formatting characters
  const cleaned = phone.replace(/[\s\-().]/g, '')

  if (cleaned.length === 0) {
    return { valid: false, error: 'Phone number is required' }
  }

  // Check for valid phone format (international or local)
  const phoneRegex = /^\+?[0-9]{7,15}$/

  if (!phoneRegex.test(cleaned)) {
    return { valid: false, error: 'Invalid phone number format' }
  }

  return { valid: true }
}

// ============================================================================
// Message
// ============================================================================

/**
 * 校验用户消息（长度、大写比例、链接数量）
 *
 * @param message - 消息内容
 * @param options - 校验选项
 * @returns 校验结果
 */
export function validateMessage(
  message: string,
  options: MessageValidationOptions = {}
): ValidationOutcome {
  const { minLength = 10, maxLength = 10000 } = options

  if (!message || typeof message !== 'string') {
    return { valid: false, error: 'Message is required' }
  }

  const trimmed = message.trim()

  if (trimmed.length === 0) {
    return { valid: false, error: 'Message is required' }
  }

  if (trimmed.length < minLength) {
    return { valid: false, error: `Message must be at least ${minLength} characters` }
  }

  if (trimmed.length > maxLength) {
    return { valid: false, error: `Message must be less than ${maxLength} characters` }
  }

  // Check for excessive caps (potential spam)
  const capsRatio = (trimmed.match(/[A-Z]/g) || []).length / trimmed.length
  if (capsRatio > 0.7 && trimmed.length > 20) {
    return { valid: false, error: 'Message contains too many capital letters' }
  }

  // Check for excessive links
  const linkCount = (trimmed.match(/https?:\/\//g) || []).length
  if (linkCount > 3) {
    return { valid: false, error: 'Message contains too many links' }
  }

  return { valid: true }
}

// ============================================================================
// Number
// ============================================================================

/**
 * 校验数值
 *
 * @param value - 待校验值
 * @param options - 校验选项
 * @returns 校验结果（含归一化后的数值）
 */
export function validateNumber(
  value: unknown,
  options: NumberValidationOptions = {}
): NumberValidationResult {
  const { min, max, integer = false, required = true } = options

  if (value === null || value === undefined || value === '') {
    if (required) {
      return { valid: false, error: 'Value is required' }
    }
    return { valid: true, value: undefined }
  }

  const num = Number(value)

  if (isNaN(num)) {
    return { valid: false, error: 'Invalid number' }
  }

  if (integer && !Number.isInteger(num)) {
    return { valid: false, error: 'Value must be an integer' }
  }

  if (min !== undefined && num < min) {
    return { valid: false, error: `Value must be at least ${min}` }
  }

  if (max !== undefined && num > max) {
    return { valid: false, error: `Value must be at most ${max}` }
  }

  return { valid: true, value: num }
}

// ============================================================================
// Date
// ============================================================================

/**
 * 校验日期字符串
 *
 * @param value - 日期字符串
 * @param options - 校验选项
 * @returns 校验结果（含解析后的 Date）
 */
export function validateDate(
  value: string,
  options: DateValidationOptions = {}
): DateValidationResult {
  const { minDate, maxDate } = options

  if (!value || typeof value !== 'string') {
    return { valid: false, error: 'Date is required' }
  }

  const date = new Date(value)

  if (isNaN(date.getTime())) {
    return { valid: false, error: 'Invalid date format' }
  }

  // Strict calendar validation: `new Date('2026-02-30')` silently rolls over to
  // March 2nd, which lets invalid dates through. Verify the parsed components
  // match the ones that were supplied.
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]|$)/.exec(value)
  if (isoDateMatch) {
    const [, year, month, day] = isoDateMatch
    const parsedYear = date.getUTCFullYear()
    const parsedMonth = date.getUTCMonth() + 1
    const parsedDay = date.getUTCDate()

    // Only compare calendar days when the value carries no explicit timezone
    const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value)
    const timePart = value.slice(isoDateMatch[0].length)

    if (!hasTimezone && timePart.trim() === '') {
      if (
        parsedYear !== Number(year) ||
        parsedMonth !== Number(month) ||
        parsedDay !== Number(day)
      ) {
        return { valid: false, error: 'Invalid date format' }
      }
    }
  }

  // Reject values containing null bytes / control characters
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F]/.test(value)) {
    return { valid: false, error: 'Invalid date format' }
  }

  if (minDate && date < minDate) {
    return { valid: false, error: `Date must be after ${minDate.toDateString()}` }
  }

  if (maxDate && date > maxDate) {
    return { valid: false, error: `Date must be before ${maxDate.toDateString()}` }
  }

  return { valid: true, value: date }
}

// ============================================================================
// File
// ============================================================================

/**
 * 校验上传文件
 *
 * @param file - 文件描述
 * @param options - 校验选项
 * @returns 校验结果（列出全部违规项）
 */
export function validateFile(
  file: FileDescriptor,
  options: FileValidationOptions = {}
): ValidationOutcomeList {
  const errors: string[] = []
  const { maxSizeBytes = 10 * 1024 * 1024, allowedTypes, allowedExtensions } = options

  if (!file) {
    return { valid: false, errors: ['File is required'] }
  }

  if (file.size > maxSizeBytes) {
    errors.push(`File size must be less than ${Math.round(maxSizeBytes / 1024 / 1024)}MB`)
  }

  if (allowedTypes && !allowedTypes.includes(file.type)) {
    errors.push(`File type ${file.type} is not allowed`)
  }

  if (allowedExtensions) {
    const ext = file.name.split('.').pop()?.toLowerCase()
    if (!ext || !allowedExtensions.includes(ext)) {
      errors.push(`File extension .${ext} is not allowed`)
    }
  }

  // Check for suspicious file names
  const suspiciousPatterns = [/\.\./, /\//, /\\/, /<|>|\||:|\*|\?/]
  for (const pattern of suspiciousPatterns) {
    if (pattern.test(file.name)) {
      errors.push('File name contains invalid characters')
      break
    }
  }

  return { valid: errors.length === 0, errors }
}
