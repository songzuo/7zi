/**
 * PWA Settings Component
 *
 * Provides UI for PWA settings and management
 *
 * @version 1.12.0
 */

'use client'

import { useState, useEffect } from 'react'
import { usePWA } from '@/hooks/usePWA'

export function PWASettings() {
  const { state, requestPushPermission, subscribeToPush, unsubscribeFromPush, clearCaches } =
    usePWA()
  const [vapidKey, setVapidKey] = useState('')

  useEffect(() => {
    // Load VAPID key from environment or API
    const loadVapidKey = async () => {
      try {
        const response = await fetch('/api/pwa?action=vapid-public-key')
        const data = await response.json()
        // 服务端是 createSuccessResponse 包装：{ success, data: { publicKey } }
        setVapidKey(data.data?.publicKey ?? data.publicKey ?? '')
      } catch (error) {
        console.error('Failed to load VAPID key:', error)
      }
    }

    loadVapidKey()
  }, [])

  const handleSubscribe = async () => {
    if (!vapidKey) {
      alert('VAPID key not available')
      return
    }

    if (state.pushPermission === 'default') {
      const permission = await requestPushPermission()
      if (permission !== 'granted') {
        alert('Push notification permission denied')
        return
      }
    }

    const success = await subscribeToPush(vapidKey)
    if (success) {
      alert('Successfully subscribed to push notifications')
    } else {
      alert('Failed to subscribe to push notifications')
    }
  }

  const handleUnsubscribe = async () => {
    const success = await unsubscribeFromPush()
    if (success) {
      alert('Successfully unsubscribed from push notifications')
    } else {
      alert('Failed to unsubscribe from push notifications')
    }
  }

  const handleClearCache = async () => {
    if (confirm('Are you sure you want to clear all caches?')) {
      await clearCaches()
      alert('Caches cleared successfully')
    }
  }

  if (!state.isSupported) {
    return (
      <div className="rounded-lg bg-gray-100 p-4">
        <h3 className="mb-2 text-lg font-semibold">PWA Not Supported</h3>
        <p className="text-gray-600">Your browser does not support Progressive Web App features.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* PWA Status */}
      <div className="rounded-lg border bg-white p-4">
        <h3 className="mb-4 text-lg font-semibold">PWA Status</h3>
        <div className="space-y-2">
          <div className="flex justify-between">
            <span className="text-gray-600">PWA Supported:</span>
            <span
              className={`font-medium ${state.isSupported ? 'text-green-600' : 'text-red-600'}`}
            >
              {state.isSupported ? 'Yes' : 'No'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Installed:</span>
            <span
              className={`font-medium ${state.isInstalled ? 'text-green-600' : 'text-gray-600'}`}
            >
              {state.isInstalled ? 'Yes' : 'No'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Service Worker:</span>
            <span
              className={`font-medium ${state.serviceWorkerReady ? 'text-green-600' : 'text-red-600'}`}
            >
              {state.serviceWorkerReady ? 'Ready' : 'Not Ready'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Online:</span>
            <span className={`font-medium ${state.isOnline ? 'text-green-600' : 'text-red-600'}`}>
              {state.isOnline ? 'Yes' : 'No'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Device:</span>
            <span className="font-medium">
              {state.isMobile ? 'Mobile' : 'Desktop'}
              {state.isIOS && ' (iOS)'}
              {state.isAndroid && ' (Android)'}
            </span>
          </div>
        </div>
      </div>

      {/* Push Notifications */}
      <div className="rounded-lg border bg-white p-4">
        <h3 className="mb-4 text-lg font-semibold">Push Notifications</h3>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-gray-600">Permission:</span>
            <span
              className={`rounded-full px-3 py-1 text-sm font-medium ${
                state.pushPermission === 'granted'
                  ? 'bg-green-100 text-green-800'
                  : state.pushPermission === 'denied'
                    ? 'bg-red-100 text-red-800'
                    : 'bg-gray-100 text-gray-800'
              }`}
            >
              {state.pushPermission}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-gray-600">Subscribed:</span>
            <span
              className={`font-medium ${state.isPushSubscribed ? 'text-green-600' : 'text-gray-600'}`}
            >
              {state.isPushSubscribed ? 'Yes' : 'No'}
            </span>
          </div>
          <div className="flex gap-2">
            {!state.isPushSubscribed ? (
              <button
                onClick={handleSubscribe}
                className="rounded bg-blue-600 px-4 py-2 text-white transition hover:bg-blue-700"
              >
                Subscribe
              </button>
            ) : (
              <button
                onClick={handleUnsubscribe}
                className="rounded bg-red-600 px-4 py-2 text-white transition hover:bg-red-700"
              >
                Unsubscribe
              </button>
            )}
            {state.pushPermission === 'default' && (
              <button
                onClick={requestPushPermission}
                className="rounded bg-gray-600 px-4 py-2 text-white transition hover:bg-gray-700"
              >
                Request Permission
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Cache Management */}
      <div className="rounded-lg border bg-white p-4">
        <h3 className="mb-4 text-lg font-semibold">Cache Management</h3>
        <button
          onClick={handleClearCache}
          className="rounded bg-yellow-600 px-4 py-2 text-white transition hover:bg-yellow-700"
        >
          Clear All Caches
        </button>
      </div>

      {/* Install Instructions (for iOS) */}
      {state.isIOS && !state.isInstalled && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
          <h3 className="mb-2 text-lg font-semibold text-blue-800">Install on iOS</h3>
          <ol className="list-inside list-decimal space-y-2 text-blue-900">
            <li>Tap the Share button</li>
            <li>Scroll down and tap "Add to Home Screen"</li>
            <li>Tap "Add" to install the app</li>
          </ol>
        </div>
      )}
    </div>
  )
}
