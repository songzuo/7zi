/**
 * 工作流表达式的受限求值器。
 *
 * 历史实现把 `conditionConfig.expression` 拼进 `new Function` 并以 `with(context)`
 * 执行。工作流定义可由已登录用户通过 API 提交，因此表达式必须按不可信输入处理：
 * 本模块只解析白名单语法（字面量、变量/成员读取、比较、逻辑、算术、三元、
 * 数组/对象字面量，以及明确列出的纯工具函数），不执行任意代码、不访问原型链、
 * 不支持赋值/自增/删除/`new`/模板字符串插值。
 */

const MAX_EXPRESSION_LENGTH = 4000
const MAX_PARSE_NODES = 512
const MAX_STRING_LENGTH = 10000
const MAX_COLLECTION_SIZE = 1000

const BLOCKED_PROPERTIES = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
])

type TokenType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'null'
  | 'undefined'
  | 'identifier'
  | 'template'
  | 'operator'
  | 'punctuation'
  | 'eof'

interface Token {
  type: TokenType
  value: string
  raw: string
  position: number
}

export type SafeExpressionValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | SafeExpressionValue[]
  | { [key: string]: SafeExpressionValue }

export type SafeExpressionContext = Record<string, unknown>

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

function isIdentifierStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) > 127
}

function isIdentifierPart(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) > 127
}

const OPERATORS = [
  '===',
  '!==',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '**',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '%',
  '!',
  '?',
] as const

function tokenize(source: string): Token[] {
  if (source.length > MAX_EXPRESSION_LENGTH) {
    throw new Error('Expression is too long')
  }

  const tokens: Token[] = []
  let i = 0

  while (i < source.length) {
    const ch = source[i]!
    if (/\s/.test(ch)) {
      i++
      continue
    }

    if (ch === '{' && source[i + 1] === '{') {
      const start = i
      const end = source.indexOf('}}', i + 2)
      if (end === -1) throw new Error(`Unterminated template placeholder at ${start}`)
      const path = source.slice(i + 2, end).trim()
      if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*|\.\d+|\[\d+\])*$/.test(path)) {
        throw new Error(`Invalid template placeholder at ${start}`)
      }
      const firstSegment = path.split('.')[0]!.split('[')[0]!
      if (BLOCKED_IDENTIFIERS.has(firstSegment)) {
        throw new Error(`Forbidden template identifier: ${firstSegment}`)
      }
      tokens.push({ type: 'template', value: path, raw: source.slice(start, end + 2), position: start })
      i = end + 2
      continue
    }

    if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1] ?? ''))) {
      const start = i
      let sawDot = false
      let sawExponent = false
      while (i < source.length) {
        const c = source[i]!
        if (isDigit(c)) {
          i++
          continue
        }
        if (c === '.' && !sawDot && !sawExponent && isDigit(source[i + 1] ?? '')) {
          sawDot = true
          i++
          continue
        }
        if ((c === 'e' || c === 'E') && !sawExponent) {
          sawExponent = true
          i++
          if (source[i] === '+' || source[i] === '-') i++
          continue
        }
        break
      }
      const raw = source.slice(start, i)
      const value = Number(raw)
      if (!Number.isFinite(value)) throw new Error(`Invalid number at ${start}`)
      tokens.push({ type: 'number', value: raw, raw, position: start })
      continue
    }

    if (ch === '"' || ch === "'") {
      const quote = ch
      const start = i
      i++
      let value = ''
      let closed = false
      while (i < source.length) {
        const c = source[i]!
        if (c === quote) {
          closed = true
          i++
          break
        }
        if (c === '\n' || c === '\r') break
        if (c === '\\') {
          const escaped = source[i + 1]
          if (escaped === undefined) break
          const escapes: Record<string, string> = {
            n: '\n',
            r: '\r',
            t: '\t',
            b: '\b',
            f: '\f',
            v: '\v',
            '0': '\0',
            '\\': '\\',
            "'": "'",
            '"': '"',
            '/': '/',
          }
          if (escaped === 'u') {
            const hex = source.slice(i + 2, i + 6)
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error(`Invalid unicode escape at ${i}`)
            value += String.fromCharCode(Number.parseInt(hex, 16))
            i += 6
          } else if (escaped in escapes) {
            value += escapes[escaped]
            i += 2
          } else {
            value += escaped
            i += 2
          }
          if (value.length > MAX_STRING_LENGTH) throw new Error('String literal is too long')
          continue
        }
        value += c
        i++
        if (value.length > MAX_STRING_LENGTH) throw new Error('String literal is too long')
      }
      if (!closed) throw new Error(`Unterminated string at ${start}`)
      tokens.push({ type: 'string', value, raw: source.slice(start, i), position: start })
      continue
    }

    if (isIdentifierStart(ch)) {
      const start = i
      i++
      while (i < source.length && isIdentifierPart(source[i]!)) i++
      const raw = source.slice(start, i)
      if (raw === 'true' || raw === 'false') tokens.push({ type: 'boolean', value: raw, raw, position: start })
      else if (raw === 'null') tokens.push({ type: 'null', value: raw, raw, position: start })
      else if (raw === 'undefined') tokens.push({ type: 'undefined', value: raw, raw, position: start })
      else tokens.push({ type: 'identifier', value: raw, raw, position: start })
      continue
    }

    const operator = OPERATORS.find(op => source.startsWith(op, i))
    if (operator) {
      tokens.push({ type: 'operator', value: operator, raw: operator, position: i })
      i += operator.length
      continue
    }

    if ('()[]{},.:'.includes(ch)) {
      tokens.push({ type: 'punctuation', value: ch, raw: ch, position: i })
      i++
      continue
    }

    throw new Error(`Unsupported character '${ch}' at ${i}`)
  }

  tokens.push({ type: 'eof', value: '', raw: '', position: source.length })
  return tokens
}

function assertSafeProperty(property: unknown): asserts property is string {
  if (typeof property !== 'string' || BLOCKED_PROPERTIES.has(property)) {
    throw new Error(`Forbidden property access: ${String(property)}`)
  }
}

const BLOCKED_IDENTIFIERS = new Set([
  'globalThis',
  'global',
  'window',
  'self',
  'process',
  'require',
  'module',
  'exports',
  'constructor',
  'Function',
  'eval',
  'import',
  'delete',
  'new',
])

function readProperty(target: unknown, property: unknown): unknown {
  if (typeof property === 'number') {
    if (!Number.isInteger(property) || property < 0) {
      throw new Error(`Forbidden property access: ${String(property)}`)
    }
  } else {
    assertSafeProperty(property)
  }
  if (target === null || target === undefined) return undefined
  if (Array.isArray(target)) {
    if (property === 'length') return target.length
    const index = typeof property === 'number' ? property : /^\d+$/.test(property) ? Number(property) : NaN
    if (Number.isInteger(index) && index >= 0 && index < target.length) return target[index]
    return undefined
  }
  if (typeof target === 'string') {
    if (property === 'length') return target.length
    const index = typeof property === 'number' ? property : /^\d+$/.test(property) ? Number(property) : NaN
    if (Number.isInteger(index) && index >= 0 && index < target.length) return target[index]
    return undefined
  }
  if (typeof target === 'object') {
    // 只读取自有可枚举数据属性；不触发 getter，也不沿原型链查找。
    const descriptor = Object.getOwnPropertyDescriptor(target, property)
    if (!descriptor || !('value' in descriptor)) return undefined
    return descriptor.value
  }
  return undefined
}

const HELPERS = {
  eq: (a: unknown, b: unknown) => a === b,
  ne: (a: unknown, b: unknown) => a !== b,
  gt: (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' && a > b,
  gte: (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' && a >= b,
  lt: (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' && a < b,
  lte: (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' && a <= b,
  contains: (arr: unknown, item: unknown) => Array.isArray(arr) && arr.includes(item),
  isEmpty: (val: unknown) =>
    val === null || val === undefined || val === '' || (Array.isArray(val) && val.length === 0),
  isNotEmpty: (val: unknown) =>
    val !== null && val !== undefined && val !== '' && !(Array.isArray(val) && val.length === 0),
  matches: (str: unknown, pattern: unknown) => {
    if (typeof str !== 'string' || typeof pattern !== 'string' || pattern.length > 500) return false
    try {
      return new RegExp(pattern).test(str)
    } catch {
      return false
    }
  },
  in: (val: unknown, arr: unknown) => Array.isArray(arr) && arr.includes(val),
  notIn: (val: unknown, arr: unknown) => Array.isArray(arr) && !arr.includes(val),
  length: (val: unknown) => {
    if (Array.isArray(val) || typeof val === 'string') return val.length
    return 0
  },
  now: () => new Date().toISOString(),
  parseInt: (val: unknown) => Number.parseInt(String(val), 10),
  parseFloat: (val: unknown) => Number.parseFloat(String(val)),
  toString: (val: unknown) =>
    val === null || val === undefined ? String(val) : typeof val === 'object' ? '[object Object]' : String(val),
  toNumber: (val: unknown) => Number(val),
  toBoolean: (val: unknown) => Boolean(val),
} as const

type HelperName = keyof typeof HELPERS

class Parser {
  private index = 0
  private nodes = 0

  constructor(
    private readonly tokens: Token[],
    private readonly context: SafeExpressionContext
  ) {}

  parse(): unknown {
    const value = this.parseConditional()
    if (this.peek().type !== 'eof') {
      throw new Error(`Unexpected token '${this.peek().raw}' at ${this.peek().position}`)
    }
    return value
  }

  private countNode(): void {
    this.nodes++
    if (this.nodes > MAX_PARSE_NODES) throw new Error('Expression is too complex')
  }

  private peek(): Token {
    return this.tokens[this.index]!
  }

  private next(): Token {
    return this.tokens[this.index++]!
  }

  private matchOperator(...operators: string[]): string | null {
    const token = this.peek()
    if ((token.type === 'operator' || token.type === 'punctuation') && operators.includes(token.value)) {
      this.index++
      return token.value
    }
    return null
  }

  private expectPunctuation(value: string): void {
    const token = this.next()
    if (token.value !== value) throw new Error(`Expected '${value}' at ${token.position}`)
  }

  private parseConditional(): unknown {
    this.countNode()
    const condition = this.parseOr()
    if (!this.matchOperator('?')) return condition
    const whenTrue = this.parseConditional()
    this.expectPunctuation(':')
    const whenFalse = this.parseConditional()
    return condition ? whenTrue : whenFalse
  }

  private parseOr(): unknown {
    let left = this.parseAnd()
    while (this.matchOperator('||')) {
      const right = this.parseAnd()
      left = left || right
    }
    return left
  }

  private parseAnd(): unknown {
    let left = this.parseEquality()
    while (this.matchOperator('&&')) {
      const right = this.parseEquality()
      left = left && right
    }
    return left
  }

  private parseEquality(): unknown {
    let left = this.parseRelational()
    for (;;) {
      const op = this.matchOperator('===', '!==', '==', '!=')
      if (!op) return left
      const right = this.parseRelational()
      if (op === '===') left = left === right
      else if (op === '!==') left = left !== right
      else if (op === '==') left = left == right // eslint-disable-line eqeqeq -- 保持历史表达式语义
      else left = left != right // eslint-disable-line eqeqeq -- 保持历史表达式语义
    }
  }

  private parseRelational(): unknown {
    let left = this.parseAdditive()
    for (;;) {
      const op = this.matchOperator('<=', '>=', '<', '>')
      if (!op) return left
      const right = this.parseAdditive()
      if (op === '<=') left = (left as never) <= (right as never)
      else if (op === '>=') left = (left as never) >= (right as never)
      else if (op === '<') left = (left as never) < (right as never)
      else left = (left as never) > (right as never)
    }
  }

  private parseAdditive(): unknown {
    let left = this.parseMultiplicative()
    for (;;) {
      const op = this.matchOperator('+', '-')
      if (!op) return left
      const right = this.parseMultiplicative()
      left = op === '+' ? (left as never) + (right as never) : (left as never) - (right as never)
      if (typeof left === 'string' && left.length > MAX_STRING_LENGTH) {
        throw new Error('String result is too long')
      }
    }
  }

  private parseMultiplicative(): unknown {
    let left = this.parsePower()
    for (;;) {
      const op = this.matchOperator('*', '/', '%')
      if (!op) return left
      const right = this.parsePower()
      if (op === '*') left = (left as never) * (right as never)
      else if (op === '/') left = (left as never) / (right as never)
      else left = (left as never) % (right as never)
    }
  }

  private parsePower(): unknown {
    const left = this.parseUnary()
    if (this.matchOperator('**')) {
      const right = this.parsePower()
      return (left as never) ** (right as never)
    }
    return left
  }

  private parseUnary(): unknown {
    this.countNode()
    const op = this.matchOperator('!', '-', '+')
    if (!op) return this.parsePostfixPrimary()
    const value = this.parseUnary()
    if (op === '!') return !value
    if (op === '-') return -(value as never)
    return +(value as never)
  }

  private parsePostfixPrimary(): unknown {
    let value = this.parsePrimary()
    for (;;) {
      if (this.matchOperator('.')) {
        const token = this.next()
        if (token.type !== 'identifier') throw new Error(`Expected property name at ${token.position}`)
        value = readProperty(value, token.value)
        continue
      }
      if (this.matchOperator('[')) {
        const property = this.parseConditional()
        this.expectPunctuation(']')
        value = readProperty(value, property)
        continue
      }
      // 函数调用只在 parsePrimary 识别白名单 helper 时处理；成员调用一律拒绝，
      // 由循环结束后的 EOF/运算符检查报错，避免 data.x.constructor() 等绕过。
      return value
    }
  }

  private parsePrimary(): unknown {
    this.countNode()
    const token = this.next()

    if (token.type === 'template') {
      let value: unknown = this.context
      for (const part of token.value.replace(/\[(\d+)\]/g, '.$1').split('.')) {
        value = readProperty(value, /^\d+$/.test(part) ? Number(part) : part)
        if (value === undefined) break
      }
      return value
    }

    if (token.type === 'number') return Number(token.raw)
    if (token.type === 'string') return token.value
    if (token.type === 'boolean') return token.value === 'true'
    if (token.type === 'null') return null
    if (token.type === 'undefined') return undefined

    if (token.type === 'punctuation' && token.value === '(') {
      const value = this.parseConditional()
      this.expectPunctuation(')')
      return value
    }

    if (token.type === 'punctuation' && token.value === '[') {
      const values: unknown[] = []
      if (this.peek().value === ']') {
        this.next()
        return values
      }
      for (;;) {
        values.push(this.parseConditional())
        if (values.length > MAX_COLLECTION_SIZE) throw new Error('Array literal is too large')
        if (this.matchOperator(',')) continue
        this.expectPunctuation(']')
        return values
      }
    }

    if (token.type === 'punctuation' && token.value === '{') {
      const value: Record<string, unknown> = {}
      if (this.peek().value === '}') {
        this.next()
        return value
      }
      for (;;) {
        const keyToken = this.next()
        if (keyToken.type !== 'identifier' && keyToken.type !== 'string' && keyToken.type !== 'number') {
          throw new Error(`Invalid object key at ${keyToken.position}`)
        }
        assertSafeProperty(keyToken.value)
        this.expectPunctuation(':')
        value[keyToken.value] = this.parseConditional()
        if (Object.keys(value).length > MAX_COLLECTION_SIZE) throw new Error('Object literal is too large')
        if (this.matchOperator(',')) continue
        this.expectPunctuation('}')
        return value
      }
    }

    if (token.type === 'identifier') {
      const name = token.value
      if (BLOCKED_IDENTIFIERS.has(name)) {
        throw new Error(`Forbidden identifier: ${name}`)
      }
      assertSafeProperty(name)
      if (this.peek().value === '(') {
        if (!Object.prototype.hasOwnProperty.call(HELPERS, name)) {
          throw new Error(`Function call is not allowed: ${name}`)
        }
        this.next() // consume (
        const args: unknown[] = []
        if (this.peek().value !== ')') {
          for (;;) {
            args.push(this.parseConditional())
            if (args.length > 16) throw new Error('Too many function arguments')
            if (this.matchOperator(',')) continue
            break
          }
        }
        this.expectPunctuation(')')
        const helper = HELPERS[name as HelperName] as (...helperArgs: unknown[]) => unknown
        return helper(...args)
      }
      const descriptor = Object.getOwnPropertyDescriptor(this.context, name)
      if (!descriptor || !('value' in descriptor)) return undefined
      return descriptor.value
    }

    throw new Error(`Unexpected token '${token.raw}' at ${token.position}`)
  }
}

/**
 * 在 context 中求值表达式。context 只按自有数据属性读取；
 * 未知标识符返回 undefined（与历史 `with(context)` 对缺失变量较宽松的行为接近），
 * 但语法错误或白名单外结构会抛出 Error，由调用方决定失败/回退语义。
 */
export function evaluateSafeExpression(expression: string, context: SafeExpressionContext): unknown {
  return new Parser(tokenize(expression), context ?? {}).parse()
}

/** 表达式是否能被受限求值器解析（不执行循环/节点逻辑）。 */
export function isSafeExpression(expression: string): boolean {
  if (!expression || expression.length > MAX_EXPRESSION_LENGTH) return false
  try {
    // 用空上下文只做语法/白名单验证；helper 调用在解析期已限制为白名单。
    evaluateSafeExpression(expression, {})
    return true
  } catch {
    return false
  }
}

/** 条件类调用方：求值失败按既有语义回退 false。 */
export function evaluateSafeBooleanExpression(
  expression: string,
  context: SafeExpressionContext
): boolean {
  try {
    return Boolean(evaluateSafeExpression(expression, context))
  } catch {
    return false
  }
}
