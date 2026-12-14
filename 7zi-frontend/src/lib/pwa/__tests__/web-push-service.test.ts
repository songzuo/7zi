/**
 * Web Push Service Tests
 *
 * @version 1.12.0
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { WebPushService, webPushService } from '../web-push-service'
import type { PushSubscription, PushNotificationPayload } from '../web-push-service'

// Mock Service Worker API
const mockRegistration = {
  pushManager: {
    getSubscription: vi.fn(),
    subscribe: vi.fn(),
  },
  showNotification: vi.fn(),
}

const mockSubscription = {
  endpoint: 'https://example.com/push/subscription',
  keys: {
    p256dh: 'test-p256dh-key',
    auth: 'test-auth-key',
  },
  toJSON: vi.fn(),
  unsubscribe: vi.fn(),
}

// 合法的 base64 编码 VAPID 公钥（可被 atob 正常解码）。
// 原测试使用的 'test-vapid-key' 含非法 base64 字符且长度不是 4 的倍数，
// window.atob 会抛 InvalidCharacterError，导致 subscribe 走 catch 分支返回 null。
const VALID_VAPID_KEY = 'dGVzdC12YXBpZC1rZXk='

// jsdom 不实现 Service Worker / Push / Notification 相关 API，
// 需要在测试文件内自行打桩（不污染 src/test/setup.ts 全局 setup）。
// 注意：WebPushService 是单例，service.subscription / swRegistration 会跨用例残留，
// 因此每个用例都必须重置 mock 的实现（mockReset），否则前一个用例的
// mockResolvedValue 会泄漏到下一个用例（表现为 "Already subscribed" 分支被误命中）。
function resetMocks() {
  vi.clearAllMocks()

  mockRegistration.pushManager.getSubscription.mockReset().mockResolvedValue(null)
  mockRegistration.pushManager.subscribe.mockReset().mockResolvedValue(mockSubscription)
  mockRegistration.showNotification.mockReset().mockResolvedValue(undefined)

  mockSubscription.toJSON.mockReset().mockReturnValue(mockSubscription)
  mockSubscription.unsubscribe.mockReset().mockResolvedValue(true)
}

/**
 * WebPushService 是单例，内部状态（swRegistration / subscription）会跨用例残留，
 * 导致后一个用例走「Already subscribed」等分支而误判。这里显式重置内部状态，
 * 保证每个用例从干净状态开始（不改生产代码的语义）。
 */
function resetServiceState(instance: WebPushService) {
  const internals = instance as unknown as {
    swRegistration: unknown
    subscription: unknown
  }
  internals.swRegistration = null
  internals.subscription = null
}

describe('WebPushService', () => {
  let service: WebPushService

  beforeEach(() => {
    service = WebPushService.getInstance()
    resetMocks()
    resetServiceState(service)

    // Mock navigator.serviceWorker
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        ready: Promise.resolve(mockRegistration as any),
      },
      configurable: true,
    })

    // Mock window.PushManager —— jsdom 不实现 Push API，
    // 若不打桩，initialize() 会走「Push API not supported」分支导致用例失败。
    Object.defineProperty(window, 'PushManager', {
      value: class PushManager {},
      configurable: true,
      writable: true,
    })

    // Mock Notification
    Object.defineProperty(window, 'Notification', {
      value: {
        permission: 'default',
        requestPermission: vi.fn(),
      },
      configurable: true,
      writable: true,
    })

    // Mock fetch —— 必须返回可用的 Response 对象，
    // 否则实现里 `response.ok` 会因 undefined 抛 TypeError。
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('initialize', () => {
    it('should initialize successfully when Service Worker is supported', async () => {
      const result = await service.initialize()
      expect(result).toBe(true)
    })

    it('should return false when Service Worker is not supported', async () => {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: undefined,
        configurable: true,
      })

      const result = await service.initialize()
      expect(result).toBe(false)
    })

    it('should return false when Push API is not supported', async () => {
      Object.defineProperty(window, 'PushManager', {
        value: undefined,
        configurable: true,
      })

      const result = await service.initialize()
      expect(result).toBe(false)
    })

    it('should load existing subscription', async () => {
      mockRegistration.pushManager.getSubscription.mockResolvedValue(mockSubscription)
      mockSubscription.toJSON.mockReturnValue(mockSubscription)

      await service.initialize()

      expect(service.getSubscription()).toEqual(mockSubscription)
    })
  })

  describe('isSupported', () => {
    it('should return true when Service Worker and Push API are supported', () => {
      expect(service.isSupported()).toBe(true)
    })

    it('should return false when Service Worker is not supported', () => {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: undefined,
        configurable: true,
      })

      expect(service.isSupported()).toBe(false)
    })
  })

  describe('getPermissionState', () => {
    it('should return current permission state', async () => {
      Object.defineProperty(window, 'Notification', {
        value: {
          permission: 'granted',
        },
        configurable: true,
      })

      const permission = await service.getPermissionState()
      expect(permission).toBe('granted')
    })

    it('should return denied when not supported', async () => {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: undefined,
        configurable: true,
      })

      const permission = await service.getPermissionState()
      expect(permission).toBe('denied')
    })
  })

  describe('requestPermission', () => {
    it('should request notification permission', async () => {
      const mockRequestPermission = vi.fn().mockResolvedValue('granted')
      Object.defineProperty(window, 'Notification', {
        value: {
          permission: 'default',
          requestPermission: mockRequestPermission,
        },
        configurable: true,
      })

      const permission = await service.requestPermission()
      expect(permission).toBe('granted')
      expect(mockRequestPermission).toHaveBeenCalled()
    })

    it('should return denied on error', async () => {
      const mockRequestPermission = vi.fn().mockRejectedValue(new Error('Permission denied'))
      Object.defineProperty(window, 'Notification', {
        value: {
          permission: 'default',
          requestPermission: mockRequestPermission,
        },
        configurable: true,
      })

      const permission = await service.requestPermission()
      expect(permission).toBe('denied')
    })
  })

  describe('subscribe', () => {
    beforeEach(async () => {
      // getSubscription 默认返回 null（见 resetMocks），此时尚无订阅
      await service.initialize()
    })

    it('should subscribe to push notifications', async () => {
      mockRegistration.pushManager.subscribe.mockResolvedValue(mockSubscription)
      mockSubscription.toJSON.mockReturnValue(mockSubscription)

      const vapidKey = VALID_VAPID_KEY
      const subscription = await service.subscribe(vapidKey)

      expect(subscription).toEqual(mockSubscription)
      expect(mockRegistration.pushManager.subscribe).toHaveBeenCalledWith({
        userVisibleOnly: true,
        applicationServerKey: expect.any(Uint8Array),
      })
    })

    it('should return existing subscription if already subscribed', async () => {
      mockRegistration.pushManager.getSubscription.mockResolvedValue(mockSubscription)
      mockSubscription.toJSON.mockReturnValue(mockSubscription)

      await service.initialize()

      const vapidKey = VALID_VAPID_KEY
      const subscription = await service.subscribe(vapidKey)

      expect(subscription).toEqual(mockSubscription)
      expect(mockRegistration.pushManager.subscribe).not.toHaveBeenCalled()
    })

    it('should return null on error', async () => {
      mockRegistration.pushManager.subscribe.mockRejectedValue(new Error('Subscribe failed'))

      const vapidKey = VALID_VAPID_KEY
      const subscription = await service.subscribe(vapidKey)

      expect(subscription).toBe(null)
    })
  })

  describe('unsubscribe', () => {
    beforeEach(async () => {
      // 先布置 mock，再初始化，确保 service 内部确实持有 subscription
      mockRegistration.pushManager.getSubscription.mockResolvedValue(mockSubscription)
      mockSubscription.toJSON.mockReturnValue(mockSubscription)
      mockSubscription.unsubscribe.mockResolvedValue(true)
      await service.initialize()
    })

    it('should unsubscribe from push notifications', async () => {
      const success = await service.unsubscribe()

      expect(success).toBe(true)
      expect(mockSubscription.unsubscribe).toHaveBeenCalled()
      expect(service.getSubscription()).toBe(null)
    })

    it('should return true when no subscription exists', async () => {
      mockRegistration.pushManager.getSubscription.mockResolvedValue(null)

      const success = await service.unsubscribe()

      expect(success).toBe(true)
    })

    it('should return false on error', async () => {
      mockSubscription.unsubscribe.mockRejectedValue(new Error('Unsubscribe failed'))

      const success = await service.unsubscribe()

      expect(success).toBe(false)
    })
  })

  describe('showLocalNotification', () => {
    beforeEach(async () => {
      await service.initialize()
    })

    it('should show local notification', async () => {
      const payload: PushNotificationPayload = {
        title: 'Test Notification',
        body: 'Test body',
      }

      await service.showLocalNotification(payload)

      expect(mockRegistration.showNotification).toHaveBeenCalledWith('Test Notification', {
        body: 'Test body',
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-72x72.png',
        image: undefined,
        data: undefined,
        actions: undefined,
        vibrate: [200, 100, 200],
        tag: 'default',
        requireInteraction: false,
        silent: false,
        timestamp: expect.any(Number),
      })
    })

    it('should use custom icon and badge', async () => {
      const payload: PushNotificationPayload = {
        title: 'Test',
        body: 'Body',
        icon: '/custom-icon.png',
        badge: '/custom-badge.png',
      }

      await service.showLocalNotification(payload)

      expect(mockRegistration.showNotification).toHaveBeenCalledWith('Test', {
        body: 'Body',
        icon: '/custom-icon.png',
        badge: '/custom-badge.png',
        image: undefined,
        data: undefined,
        actions: undefined,
        vibrate: [200, 100, 200],
        tag: 'default',
        requireInteraction: false,
        silent: false,
        timestamp: expect.any(Number),
      })
    })
  })

  describe('sendSubscriptionToServer', () => {
    it('should send subscription to server', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: true })
      global.fetch = mockFetch

      const subscription: PushSubscription = {
        endpoint: 'https://example.com/push/subscription',
        keys: {
          p256dh: 'test-key',
          auth: 'test-auth',
        },
      }

      const result = await service.sendSubscriptionToServer(subscription)

      expect(result).toBe(true)
      expect(mockFetch).toHaveBeenCalledWith('/api/pwa?action=subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(subscription),
      })
    })

    it('should return false on error', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))
      global.fetch = mockFetch

      const subscription: PushSubscription = {
        endpoint: 'https://example.com/push/subscription',
        keys: {
          p256dh: 'test-key',
          auth: 'test-auth',
        },
      }

      const result = await service.sendSubscriptionToServer(subscription)

      expect(result).toBe(false)
    })
  })

  describe('removeSubscriptionFromServer', () => {
    it('should remove subscription from server', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: true })
      global.fetch = mockFetch

      const subscription: PushSubscription = {
        endpoint: 'https://example.com/push/subscription',
        keys: {
          p256dh: 'test-key',
          auth: 'test-auth',
        },
      }

      const result = await service.removeSubscriptionFromServer(subscription)

      expect(result).toBe(true)
      expect(mockFetch).toHaveBeenCalledWith('/api/pwa?action=unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(subscription),
      })
    })
  })

  describe('Singleton Pattern', () => {
    it('should return the same instance', () => {
      const instance1 = WebPushService.getInstance()
      const instance2 = WebPushService.getInstance()

      expect(instance1).toBe(instance2)
    })

    it('should export singleton instance', () => {
      expect(webPushService).toBeInstanceOf(WebPushService)
    })
  })
})
