/**
 * Content Security Policy Middleware Wrapper
 *
 * Route-level CSP middleware wrapper for Next.js API routes.
 * Focuses solely on CSP, without forcing HSTS/X-Frame/etc.
 *
 * Reuses buildCSP, getAPIRouteCSP, validateCSPConfig and SecurityHeadersConfig
 * from security-headers.ts.
 *
 * @example
 * ```typescript
 * import { withCSP } from '@/lib/middleware/with-csp';
 *
 * export const GET = withCSP(async (request) => {
 *   return NextResponse.json({ data });
 * }, { preset: 'api', reportOnly: true });
 * ```
 */

import { NextRequest, NextResponse } from 'next/server'
import {
  buildCSP,
  getAPIRouteCSP,
  validateCSPConfig,
  SecurityHeadersConfig,
} from './security-headers'

// 将 kebab-case 解析为 camelCase
function kebabToCamel(s: string): string {
  return s.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())
}

/**
 * 将 getAPIRouteCSP() 的字符串结果解析为 directives 对象
 */
function parseCspStringToDirectives(cspString: string): SecurityHeadersConfig['contentSecurityPolicy'] {
  const directives: Record<string, string[]> = {}
  for (const part of cspString.split(';')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const [name, ...values] = trimmed.split(/\s+/)
    if (name && values.length > 0) {
      directives[kebabToCamel(name)] = values
    }
  }
  return directives as SecurityHeadersConfig['contentSecurityPolicy']
}

export interface CspOptions {
  /** CSP 指令配置；直接传入指令对象（同 SecurityHeadersConfig.contentSecurityPolicy） */
  directives?: SecurityHeadersConfig['contentSecurityPolicy']
  /** 使用预设："api" | "page" | "default"（与 DEFAULT_CONFIG.contentSecurityPolicy 一致） */
  preset?: 'api' | 'page' | 'default'
  /** reportOnly=true → 发送 Content-Security-Policy-Report-Only；默认 false（强制模式） */
  reportOnly?: boolean
  /** 自动注入 nonce 到 response（生成 nonce、加到 script-src/style-src、响应头设置 CSP nonce） */
  nonce?: boolean
  /** 自定义 nonce 值（配合 nonce=true 使用；不传则自动生成） */
  nonceValue?: string
  /** CSP 违规上报端点 */
  reportUri?: string
  /** 违规时的钩子（用于记录/告警） */
  onViolation?: (violation: unknown, req: NextRequest) => void
}

export interface CspMiddlewareResult {
  /** 已注入 nonce 的 script-src/style-src（供前端模板使用） */
  nonce?: string
  /** 实际生效的 CSP 字符串 */
  csp: string
  /** 是否为 reportOnly 模式 */
  reportOnly: boolean
}

/**
 * 预设 CSP 配置
 *
 * 注意：这里显式声明为可变类型（去掉 `as const`），
 * 以匹配 SecurityHeadersConfig['contentSecurityPolicy'] 的类型签名。
 */
export const cspPresets: {
  api: SecurityHeadersConfig['contentSecurityPolicy']
  page: SecurityHeadersConfig['contentSecurityPolicy']
  default: SecurityHeadersConfig['contentSecurityPolicy']
} = {
  /** 严格 API CSP：无脚本、无样式，仅允许 self 连接 */
  api: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'none'"],
    styleSrc: ["'none'"],
    imgSrc: ["'self'", 'data:'],
    fontSrc: ["'none'"],
    connectSrc: ["'self'"],
    mediaSrc: ["'none'"],
    objectSrc: ["'none'"],
    frameSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
  },
  /** 页面 CSP：兼容 Next.js（允许 unsafe-inline script/style、self connect 等） */
  page: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'unsafe-inline'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'https:'],
    fontSrc: ["'self'", 'data:', 'https:'],
    connectSrc: ["'self'"],
    mediaSrc: ["'self'"],
    objectSrc: ["'none'"],
    frameSrc: ["'self'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
  },
  /** 默认 CSP：同 security-headers.DEFAULT_CONFIG.contentSecurityPolicy */
  default: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'https:'],
    fontSrc: ["'self'", 'data:', 'https:'],
    connectSrc: ["'self'"],
    mediaSrc: ["'self'"],
    objectSrc: ["'none'"],
    frameSrc: ["'self'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    upgradeInsecureRequests: true,
  },
}

function generateNonce(length = 16): string {
  return Buffer.from(crypto.randomUUID()).toString('base64').slice(0, length)
}

/**
 * 从 directives 生成 CSP 字符串 + 处理 nonce + reportUri
 * 委托 security-headers.buildCSP 完成拼装，自身只做 nonce/reportUri 注入
 */
function buildCspString(
  directives: NonNullable<CspOptions['directives']>,
  opts: Pick<CspOptions, 'reportOnly' | 'reportUri' | 'nonce' | 'nonceValue'>
): { csp: string; nonce?: string } {
  let nonce: string | undefined

  if (opts.nonce) {
    nonce = opts.nonceValue || generateNonce()
  }

  let working: SecurityHeadersConfig['contentSecurityPolicy'] = { ...directives }

  if (nonce) {
    working = {
      ...working,
      scriptSrc: [...(working.scriptSrc || []), `'nonce-${nonce}'`],
      styleSrc: [...(working.styleSrc || []), `'nonce-${nonce}'`],
    }
  }

  if (opts.reportUri) {
    working = { ...working, reportUri: opts.reportUri }
  }

  const csp = buildCSP(working)
  return { csp, nonce }
}

/**
 * CSP 中间件包装器
 *
 * @param handler - API route handler function
 * @param options - CSP options
 * @returns A wrapped handler function with CSP header applied
 */
export function withCSP(
  handler: (req: NextRequest) => Promise<NextResponse>,
  options?: CspOptions
): (req: NextRequest) => Promise<NextResponse> {
  const opts = options || {}
  const preset = opts.preset || 'default'

  // 解析 directives：优先自定义 directives，其次是 preset，最后回落 default
  let baseDirectives: SecurityHeadersConfig['contentSecurityPolicy'] | undefined

  if (opts.directives) {
    baseDirectives = opts.directives
  } else if (preset === 'api') {
    // 解析 getAPIRouteCSP() 字符串为 directives 对象（复用现有函数）
    baseDirectives = parseCspStringToDirectives(getAPIRouteCSP())
  } else if (preset === 'page') {
    baseDirectives = cspPresets.page
  } else {
    baseDirectives = cspPresets.default
  }

  // 验证 CSP 配置，开发环境警告但不阻断
  const validation = validateCSPConfig(baseDirectives!)
  if (!validation.valid) {
    console.warn('[withCSP] CSP config validation warnings:', validation.errors.join(', '))
  }

  return async (request: NextRequest): Promise<NextResponse> => {
    let response: NextResponse
    let handlerError: unknown

    try {
      response = await handler(request)
    } catch (err) {
      handlerError = err
      response = NextResponse.json(
        {
          success: false,
          error: {
            type: 'INTERNAL_ERROR',
            message: 'Internal server error',
          },
        },
        { status: 500 }
      )
    }

    // 生成 CSP 字符串（包含 nonce 注入，委托 buildCSP 拼装）
    const { csp, nonce } = buildCspString(baseDirectives as NonNullable<CspOptions['directives']>, {
      reportOnly: opts.reportOnly || false,
      reportUri: opts.reportUri,
      nonce: opts.nonce || false,
      nonceValue: opts.nonceValue,
    })

    // 设置 CSP 头（reportOnly 决定头名）
    const headerName = opts.reportOnly
      ? 'Content-Security-Policy-Report-Only'
      : 'Content-Security-Policy'
    response.headers.set(headerName, csp)

    // 将 nonce 信息附加到 response（便于前端模板读取）
    if (nonce) {
      ;(response as unknown as { _cspNonce?: string })._cspNonce = nonce
      response.headers.set('x-csp-nonce', nonce)
    }

    // handler 抛错时调用 onViolation 钩子
    if (handlerError && opts.onViolation) {
      opts.onViolation(handlerError, request)
    }

    return response
  }
}
