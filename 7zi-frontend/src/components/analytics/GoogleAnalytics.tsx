'use client'

/**
 * Google Analytics 4 Component
 * 
 * Uses @next/third-parties for proper GA4 integration with Next.js.
 * Loads the GA4 script and enables automatic page_view tracking.
 * 
 * Usage: Add to app/layout.tsx inside <body>
 * 
 * Note: This component only renders on the client side.
 * The GA_ID is read from NEXT_PUBLIC_GA_ID environment variable.
 */

import { GoogleAnalytics as NextGoogleAnalytics } from '@next/third-parties/google'

interface GoogleAnalyticsProps {
  /** GA4 Measurement ID (e.g., G-XXXXXXXXXX) */
  gaId?: string
}

/**
 * GA4 Component - wraps @next/third-parties GoogleAnalytics
 * 渲染条件：显式传入 gaId，或未传但环境变量 NEXT_PUBLIC_GA_ID 非空
 */
export function GoogleAnalytics({ gaId }: GoogleAnalyticsProps) {
  const measurementId = gaId || process.env.NEXT_PUBLIC_GA_ID

  // Don't render if no GA ID configured.
  // 门控只看最终生效的 measurementId：显式传入的 gaId 本身就是调用方的显式开启，
  // 不应再要求环境变量同时存在（否则 gaId prop 永远不生效，属自相矛盾契约）。
  if (!measurementId) {
    return null
  }

  return <NextGoogleAnalytics gaId={measurementId} />
}

export default GoogleAnalytics
