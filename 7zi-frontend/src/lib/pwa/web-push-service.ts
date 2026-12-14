/**
 * Web Push Notification Service
 *
 * Handles Web Push API for push notifications
 *
 * @version 1.12.0
 */

import { logger } from '@/lib/logger'

export interface PushSubscription {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

export interface PushSubscriptionData extends PushSubscription {
  userId?: string
  createdAt: number
  updatedAt: number
}

export interface PushNotificationPayload {
  title: string
  body: string
  icon?: string
  badge?: string
  image?: string
  data?: Record<string, unknown>
  actions?: {
    action: string
    title: string
    icon?: string
  }[]
  vibrate?: number[]
  tag?: string
  requireInteraction?: boolean
  silent?: boolean
  timestamp?: number
}

/**
 * Web Push Service
 */
/**
 * 浏览器原生 PushSubscription（与本文件导出的 JSON 序列化接口区分）
 */
type NativePushSubscription = globalThis.PushSubscription

/**
 * 将原生 PushSubscription 转换为可 JSON 序列化的结构
 */
function toSerializableSubscription(subscription: NativePushSubscription): PushSubscription {
  const raw = typeof subscription.toJSON === 'function' ? subscription.toJSON() : undefined
  if (raw && typeof raw === 'object' && 'endpoint' in (raw as object)) {
    return raw as unknown as PushSubscription
  }
  return subscription as unknown as PushSubscription
}

export class WebPushService {
  private static instance: WebPushService
  private swRegistration: ServiceWorkerRegistration | null = null
  private subscription: NativePushSubscription | null = null

  private constructor() {}

  /**
   * Get singleton instance
   */
  static getInstance(): WebPushService {
    if (!WebPushService.instance) {
      WebPushService.instance = new WebPushService()
    }
    return WebPushService.instance
  }

  /**
   * Initialize Web Push service
   */
  async initialize(): Promise<boolean> {
    try {
      // Check if service worker is supported.
      // 注意：不能用 `'serviceWorker' in navigator` 判定 —— 在非安全上下文（如 Firefox http 环境）
      // 属性存在但值为 undefined，`in` 判定会误判为“支持”，随后访问 .ready 直接抛 TypeError。
      if (typeof navigator === 'undefined' || !navigator.serviceWorker) {
        console.warn('Service Worker not supported')
        return false
      }

      // Check if push manager is supported（同理：值必须真实可用，而非仅仅属性存在）
      if (typeof window === 'undefined' || !window.PushManager) {
        console.warn('Push API not supported')
        return false
      }

      // Wait for service worker to be ready
      this.swRegistration = await navigator.serviceWorker.ready

      // Check for existing subscription
      this.subscription = await this.swRegistration.pushManager.getSubscription()

      if (this.subscription) {
        logger.debug('Found existing push subscription')
      }

      return true
    } catch (error) {
      logger.error('Failed to initialize Web Push service:', error)
      return false
    }
  }

  /**
   * Check if push notifications are supported
   */
  isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      typeof window !== 'undefined' &&
      Boolean(navigator.serviceWorker) &&
      Boolean(window.PushManager)
    )
  }

  /**
   * Check if user has granted permission
   */
  async getPermissionState(): Promise<NotificationPermission> {
    // typeof guard: Notification is undefined during SSR / in insecure contexts
    if (!this.isSupported() || typeof Notification === 'undefined') {
      return 'denied'
    }

    return Notification.permission
  }

  /**
   * Request notification permission
   */
  async requestPermission(): Promise<NotificationPermission> {
    if (typeof Notification === 'undefined') return 'denied'
    try {
      const permission = await Notification.requestPermission()
      logger.debug('Notification permission:', permission)
      return permission
    } catch (error) {
      logger.error('Failed to request notification permission:', error)
      return 'denied'
    }
  }

  /**
   * Subscribe to push notifications
   */
  async subscribe(applicationServerKey: string): Promise<PushSubscription | null> {
    try {
      if (!this.swRegistration) {
        throw new Error('Service Worker not initialized')
      }

      // Check if already subscribed
      if (this.subscription) {
        logger.debug('Already subscribed to push notifications')
        return toSerializableSubscription(this.subscription)
      }

      // Convert VAPID key to Uint8Array
      const convertedVapidKey = this.urlBase64ToUint8Array(applicationServerKey)

      // Subscribe
      const nativeSubscription = await this.swRegistration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedVapidKey as BufferSource,
      })
      this.subscription = nativeSubscription

      logger.debug('Successfully subscribed to push notifications')
      return toSerializableSubscription(nativeSubscription)
    } catch (error) {
      logger.error('Failed to subscribe to push notifications:', error)
      return null
    }
  }

  /**
   * Unsubscribe from push notifications
   */
  async unsubscribe(): Promise<boolean> {
    try {
      if (!this.subscription) {
        logger.debug('No active subscription to unsubscribe')
        return true
      }

      const success = await this.subscription.unsubscribe()

      if (success) {
        logger.debug('Successfully unsubscribed from push notifications')
        this.subscription = null
      }

      return success
    } catch (error) {
      logger.error('Failed to unsubscribe from push notifications:', error)
      return false
    }
  }

  /**
   * Get current subscription (serializable JSON 形式)
   */
  getSubscription(): PushSubscription | null {
    return this.subscription ? toSerializableSubscription(this.subscription) : null
  }

  /**
   * Check if subscribed
   */
  isSubscribed(): boolean {
    return this.subscription !== null
  }

  /**
   * Send test notification (local only)
   */
  async showLocalNotification(payload: PushNotificationPayload): Promise<void> {
    try {
      if (!this.swRegistration) {
        throw new Error('Service Worker not initialized')
      }

      await this.swRegistration.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon || '/icons/icon-192x192.png',
        badge: payload.badge || '/icons/icon-72x72.png',
        data: payload.data,
        actions: payload.actions,
        vibrate: payload.vibrate || [200, 100, 200],
        tag: payload.tag || 'default',
        requireInteraction: payload.requireInteraction || false,
        silent: payload.silent || false,
        timestamp: payload.timestamp || Date.now(),
        // 'image' 并非所有浏览器的 NotificationOptions 标准字段，单独透传
        ...(payload.image ? { image: payload.image } : {}),
      } as NotificationOptions & { image?: string })
    } catch (error) {
      logger.error('Failed to show local notification:', error)
    }
  }

  /**
   * Convert URL base64 to Uint8Array
   * Required for Web Push API
   */
  private urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')

    const rawData = window.atob(base64)
    const outputArray = new Uint8Array(rawData.length)

    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i)
    }

    return outputArray
  }

  /**
   * Send subscription to server
   */
  async sendSubscriptionToServer(subscription: PushSubscription): Promise<boolean> {
    try {
      const response = await fetch('/api/pwa?action=subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(subscription),
      })

      return response.ok
    } catch (error) {
      logger.error('Failed to send subscription to server:', error)
      return false
    }
  }

  /**
   * Remove subscription from server
   */
  async removeSubscriptionFromServer(subscription: PushSubscription): Promise<boolean> {
    try {
      const response = await fetch('/api/pwa?action=unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(subscription),
      })

      return response.ok
    } catch (error) {
      logger.error('Failed to remove subscription from server:', error)
      return false
    }
  }
}

// Export singleton
export const webPushService = WebPushService.getInstance()
