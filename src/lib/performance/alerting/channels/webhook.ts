/**
 * Webhook Alert Channel
 * Sends performance alerts to a generic HTTP webhook endpoint
 */

import type { PerformanceAlert } from '../alerter'

// ========================================
// Types
// ========================================

export interface WebhookConfig {
  /** Webhook URL */
  url: string
  /** HTTP method */
  method?: 'POST' | 'PUT' | 'PATCH'
  /** Custom headers */
  headers?: Record<string, string>
  /** Custom payload template */
  template?: (alert: PerformanceAlert) => Record<string, unknown>
  /** Timeout in milliseconds */
  timeoutMs?: number
}

export interface WebhookAlertOptions {
  /** Override URL for this alert */
  url?: string
  /** Custom headers */
  headers?: Record<string, string>
}

// ========================================
// WebhookChannel Class
// ========================================

export class WebhookChannel {
  name = 'webhook'
  private url: string
  private method: 'POST' | 'PUT' | 'PATCH'
  private defaultHeaders: Record<string, string>
  private defaultTemplate?: WebhookConfig['template']
  private defaultTimeoutMs: number

  // `options` is retained for constructor-signature compatibility; per-alert
  // overrides are applied later via updateOptions().
  constructor(config: WebhookConfig, _options?: WebhookAlertOptions) {
    this.url = config.url
    this.method = config.method || 'POST'
    this.defaultHeaders = {
      'Content-Type': 'application/json',
      ...config.headers,
    }
    this.defaultTemplate = config.template
    this.defaultTimeoutMs = config.timeoutMs || 10000
  }

  /**
   * Send alert to webhook
   */
  async send(alert: PerformanceAlert): Promise<void> {
    const payload = this.buildPayload(alert)

    try {
      const response = await fetch(this.url, {
        method: this.method,
        headers: this.defaultHeaders,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.defaultTimeoutMs),
      })

      if (!response.ok) {
        const errorText = await response.text().catch(() => '')
        throw new Error(`Webhook failed: ${response.status} ${errorText}`)
      }

      console.log(`[WebhookChannel] Alert sent: ${alert.id}`)
    } catch (error) {
      console.error('[WebhookChannel] Failed to send alert:', error)
      throw error
    }
  }

  /**
   * Test webhook connectivity
   */
  async test(): Promise<boolean> {
    try {
      const testPayload = {
        event: 'webhook.test',
        message: 'Webhook channel test successful',
        timestamp: Date.now(),
      }

      const response = await fetch(this.url, {
        method: this.method,
        headers: this.defaultHeaders,
        body: JSON.stringify(testPayload),
        signal: AbortSignal.timeout(this.defaultTimeoutMs),
      })

      return response.ok
    } catch (error) {
      console.error('[WebhookChannel] Test failed:', error)
      return false
    }
  }

  /**
   * Build payload from alert
   */
  private buildPayload(alert: PerformanceAlert): Record<string, unknown> {
    if (this.defaultTemplate) {
      return this.defaultTemplate(alert)
    }

    return {
      event: 'performance.alert',
      alert: {
        id: alert.id,
        title: alert.title,
        message: alert.message,
        level: alert.level,
        category: alert.category,
        status: alert.status,
        source: alert.source,
        metric: alert.metric,
        currentValue: alert.currentValue,
        threshold: alert.threshold,
        metadata: alert.metadata,
        context: alert.context,
        tags: alert.tags,
        createdAt: alert.createdAt,
        updatedAt: alert.updatedAt,
        occurrenceCount: alert.occurrenceCount,
      },
      timestamp: Date.now(),
    }
  }

  /**
   * Update channel options
   */
  updateOptions(options: Partial<WebhookAlertOptions>): void {
    if (options.url) {
      this.url = options.url
    }
    if (options.headers) {
      this.defaultHeaders = { ...this.defaultHeaders, ...options.headers }
    }
  }

  /**
   * Get current options
   */
  getOptions(): WebhookAlertOptions {
    return {
      url: this.url,
      headers: { ...this.defaultHeaders },
    }
  }
}
