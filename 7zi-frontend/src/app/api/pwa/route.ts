/**
 * PWA API Routes
 *
 * API endpoints for PWA functionality
 */

import { NextRequest } from 'next/server'
import webpush from 'web-push'
import { logger } from '@/lib/logger'
import {
  createSuccessResponse,
  createBadRequestError,
  createErrorResponse,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/app/api/_lib/read-json-body'

// VAPID keys (should be in environment variables in production)
const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || ''
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || ''
const VAPID_EMAIL = process.env.VAPID_EMAIL || 'mailto:contact@7zi.com'

// Configure web-push
if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)
}

// In-memory storage for subscriptions (use a database in production)
interface PushSubscriptionData {
  endpoint: string
  keys: { p256dh: string; auth: string }
  createdAt: number
}
const subscriptions = new Map<string, PushSubscriptionData>()

/**
 * GET /api/pwa/vapid-public-key
 * Get VAPID public key for client-side subscription
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const action = searchParams.get('action')

  if (action === 'vapid-public-key') {
    return createSuccessResponse({ publicKey: VAPID_PUBLIC_KEY })
  }

  if (action === 'cache-size') {
    // This would need to be implemented with actual cache inspection
    return createSuccessResponse({ size: 0 })
  }

  return createBadRequestError('Invalid action')
}

/**
 * POST /api/pwa/subscribe
 * Subscribe to push notifications
 */
export async function POST(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const action = searchParams.get('action')

    if (action === 'subscribe') {
      // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
      const parsed = await readJsonBody<{ endpoint?: string } & Record<string, any>>(request)
      if (!parsed.ok) {
        return createBadRequestError(
          parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
        )
      }
      const subscription = parsed.data as any

      if (!subscription || !subscription.endpoint) {
        return createBadRequestError('Invalid subscription')
      }

      // Store subscription
      const subscriptionId = subscription.endpoint
      subscriptions.set(subscriptionId, {
        ...subscription,
        createdAt: Date.now(),
      })

      logger.debug('New subscription:', subscriptionId)

      return createSuccessResponse({ subscriptionId })
    }

    if (action === 'unsubscribe') {
      // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
      const parsed = await readJsonBody<{ endpoint?: string } & Record<string, any>>(request)
      if (!parsed.ok) {
        return createBadRequestError(
          parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
        )
      }
      const subscription = parsed.data as any

      if (!subscription || !subscription.endpoint) {
        return createBadRequestError('Invalid subscription')
      }

      // Remove subscription
      const subscriptionId = subscription.endpoint
      subscriptions.delete(subscriptionId)

      logger.debug('Unsubscribed:', subscriptionId)

      return createSuccessResponse({})
    }

    if (action === 'send-notification') {
      // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
      const parsed = await readJsonBody<{ title?: string; body?: string; data?: any }>(request)
      if (!parsed.ok) {
        return createBadRequestError(
          parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
        )
      }
      const { title, body, data } = parsed.data

      if (!title) {
        return createBadRequestError('Title is required')
      }

      // Send notification to all subscriptions
      const payload = JSON.stringify({
        notification: {
          title,
          body,
          icon: '/icons/icon-192x192.png',
          badge: '/icons/icon-72x72.png',
          data: data || {},
        },
      })

      const results = await Promise.allSettled(
        Array.from(subscriptions.values()).map(subscription =>
          webpush.sendNotification(subscription, payload).catch((error: unknown) => {
            const err = error as { statusCode?: number; endpoint?: string }
            logger.error('Failed to send notification', error instanceof Error ? error : undefined)
            // Remove invalid subscriptions
            if (err.statusCode === 410 && err.endpoint) {
              subscriptions.delete(err.endpoint)
            }
            throw error
          })
        )
      )

      const successful = results.filter(r => r.status === 'fulfilled').length
      const failed = results.filter(r => r.status === 'rejected').length

      return createSuccessResponse({
        sent: successful,
        failed,
        total: subscriptions.size,
      })
    }

    return createBadRequestError('Invalid action')
  } catch (error) {
    logger.error('PWA API error', error instanceof Error ? error : undefined)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
