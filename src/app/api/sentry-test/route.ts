// ============================================
// Sentry Test API Endpoint
// ============================================
// This endpoint is used to test Sentry integration in production.
// Access: GET /api/sentry-test?type=error|message

import { NextRequest } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { createSuccessResponse, createErrorResponse, createServiceUnavailableError, createNotFoundError, createValidationError } from '@/lib/api/error-handler'

export async function GET(request: NextRequest) {
  // 测试端点默认关闭：生产未显式开启时按不存在处理，避免被反复刷 Sentry 事件/配额。
  if (process.env.ENABLE_SENTRY_TEST !== 'true') {
    return createNotFoundError('Not Found')
  }

  const { searchParams } = new URL(request.url)
  const type = searchParams.get('type') || 'message'

  // T1004：非白名单 type 不再静默落 message 分支（测试信号失真收口）
  if (type !== 'error' && type !== 'message') {
    return createValidationError("Invalid 'type' parameter: expected 'error' or 'message'")
  }

  // Check if Sentry is configured
  const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN

  if (!sentryDsn) {
    return createServiceUnavailableError('Sentry DSN not configured')
  }

  try {
    if (type === 'error') {
      // Throw a test error
      const testError = new Error('[Sentry Test] API Error Test')
      testError.name = 'SentryTestError'

      Sentry.captureException(testError, {
        tags: {
          test: 'true',
          source: 'api',
        },
        extra: {
          timestamp: new Date().toISOString(),
          endpoint: '/api/sentry-test',
          method: 'GET',
        },
      })

      return createSuccessResponse({
        message: 'Test error sent to Sentry',
        details: {
          type: 'error',
          name: testError.name,
          message: testError.message,
        },
      })
    } else {
      // Send a test message
      Sentry.captureMessage('[Sentry Test] API Message Test', {
        level: 'info',
        tags: {
          test: 'true',
          source: 'api',
        },
        extra: {
          timestamp: new Date().toISOString(),
          endpoint: '/api/sentry-test',
          method: 'GET',
        },
      })

      return createSuccessResponse({
        message: 'Test message sent to Sentry',
        details: {
          type: 'message',
          level: 'info',
        },
      })
    }
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error('Failed to send test to Sentry'))
  }
}
