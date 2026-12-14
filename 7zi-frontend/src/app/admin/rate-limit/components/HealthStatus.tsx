/**
 * Health Status Component
 *
 * Displays the health status of the rate limiting service
 *
 * @version 1.12.0
 */

import { CheckCircle, XCircle, AlertCircle } from 'lucide-react'
import type { RateLimitHealth } from '../hooks/useRateLimitApi'

interface HealthStatusProps {
  health?: RateLimitHealth
  loading?: boolean
}

export function HealthStatus({ health, loading = false }: HealthStatusProps) {
  if (loading) {
    return (
      <div className="flex items-center space-x-2 rounded-full bg-gray-100 px-3 py-1.5 dark:bg-gray-700">
        <div className="h-2 w-2 animate-pulse rounded-full bg-gray-400" />
        <span className="text-sm text-gray-600 dark:text-gray-300">Checking...</span>
      </div>
    )
  }

  if (!health) {
    return null
  }

  const isHealthy = health.status === 'healthy'
  const storageConnected = health.storage.connected

  return (
    <div className="flex items-center space-x-2">
      {/* Overall Status */}
      <div
        className={`inline-flex items-center rounded-full px-3 py-1.5 text-sm font-medium ${
          isHealthy
            ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
            : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
        } `}
      >
        {isHealthy ? (
          <CheckCircle className="mr-1.5 h-4 w-4" />
        ) : (
          <XCircle className="mr-1.5 h-4 w-4" />
        )}
        {isHealthy ? 'Healthy' : 'Unhealthy'}
      </div>

      {/* Storage Status */}
      <div
        className={`inline-flex items-center rounded-full px-3 py-1.5 text-sm font-medium ${
          storageConnected
            ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
            : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200'
        } `}
      >
        {storageConnected ? (
          <CheckCircle className="mr-1.5 h-4 w-4" />
        ) : (
          <AlertCircle className="mr-1.5 h-4 w-4" />
        )}
        <span className="capitalize">{health.storage.type}</span>
      </div>
    </div>
  )
}
