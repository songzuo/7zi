/**
 * CSP 违规报告 API 端点
 * 收集并记录 CSP 违规事件
 * POST /api/csp-violation - 接收 CSP 违规报告
 * GET  /api/csp-violation - 获取端点状态
 */

import { NextRequest } from 'next/server'
import {
  createSuccessResponse,
  createBadRequestError,
} from '@/lib/api/error-handler'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'

/**
 * R329-B: POST /api/csp-violation 的 body 形状（Content-Security-Policy-Report-Only）。
 */
interface CspViolationPostBody {
  'csp-report'?: {
    blockedURI?: string
    violatedDirective?: string
    originalPolicy?: string
    [key: string]: unknown
  }
}

export async function POST(request: NextRequest) {
  try {
    // 该端点是 CSP 违规「上报」接收器，不做 body 形状校验（历史行为：任意合法 JSON
    // 均接收并落日志），因此按 Appendix B.3 显式声明 allowArray，
    // 避免默认策略把顶层数组当成 invalid-body 拒掉。
    const parsed = await readJsonBody<CspViolationPostBody>(request, { allowArray: true })
    if (!parsed.ok) {
      return createBadRequestError('Invalid CSP report format')
    }
    const report = parsed.data

    // 记录 CSP 违规（生产环境应发送到日志服务或 Sentry）
    // Use logger instead of console.error for production
    logger.warn('[CSP Violation]', { report })

    // 如果配置了 Sentry，可以发送错误报告
    if (process.env.SENTRY_DSN) {
      try {
        const Sentry = (await import('@sentry/nextjs')).default
        Sentry.withScope(scope => {
          scope.setTag('csp-violation', true)
          scope.setLevel('warning')

          const { blockedURI, violatedDirective, originalPolicy } = report['csp-report'] || {}

          Sentry.captureMessage(`CSP Violation: ${violatedDirective} - ${blockedURI}`, {
            level: 'warning',
            extra: {
              blockedURI,
              violatedDirective,
              originalPolicy,
              fullReport: report,
            },
          })
        })
      } catch (sentryError) {
        console.error('[CSP] Failed to send to Sentry:', sentryError)
      }
    }

    // 返回成功响应
    return createSuccessResponse({ received: true })
  } catch (_error) {
    return createBadRequestError('Invalid CSP report format')
  }
}

// 支持 GET 请求（用于测试）
export async function GET() {
  return createSuccessResponse({
    message: 'CSP Violation Reporting Endpoint',
    status: 'active',
    documentation: '/docs/CSP_CONFIGURATION_GUIDE.md',
  })
}
