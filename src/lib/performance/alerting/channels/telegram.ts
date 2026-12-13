/**
 * Telegram Alert Channel
 * Sends performance alerts via Telegram Bot API
 */

import type { PerformanceAlert } from '../alerter'

// ========================================
// Types
// ========================================

export interface TelegramConfig {
  /** Bot token */
  botToken: string
  /** Chat ID or channel username */
  chatId: string
  /** Parse mode (MarkdownV2, Markdown, HTML) */
  parseMode?: 'MarkdownV2' | 'Markdown' | 'HTML'
  /** Disable notification */
  disableNotification?: boolean
  /** Periodic retry enabled */
  retry?: boolean
  /** Max retry count */
  maxRetries?: number
  /** Retry delay in milliseconds */
  retryDelayMs?: number
}

// ========================================
// TelegramChannel Class
// ========================================

export class TelegramChannel {
  name = 'telegram'
  private botToken: string
  private chatId: string
  private parseMode: 'MarkdownV2' | 'Markdown' | 'HTML'
  private disableNotification: boolean
  private maxRetries: number
  private retryDelayMs: number

  constructor(config: TelegramConfig) {
    this.botToken = config.botToken
    this.chatId = config.chatId
    this.parseMode = config.parseMode || 'MarkdownV2'
    this.disableNotification = config.disableNotification ?? false
    this.maxRetries = config.maxRetries ?? 3
    this.retryDelayMs = config.retryDelayMs ?? 1000
  }

  /**
   * Send alert to Telegram
   */
  async send(alert: PerformanceAlert): Promise<void> {
    const text = this.buildMessage(alert)

    const payload = {
      chat_id: this.chatId,
      text,
      parse_mode: this.parseMode,
      disable_notification: this.disableNotification,
    }

    let lastError: unknown = null

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await fetch(
          `https://api.telegram.org/bot${this.botToken}/sendMessage`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          }
        )

        if (response.ok) {
          console.log(`[TelegramChannel] Alert sent: ${alert.id}`)
          return
        }

        const errorData = await response.json().catch(() => ({}))
        lastError = new Error(
          `Telegram API error: ${response.status} ${JSON.stringify(errorData)}`
        )
      } catch (error) {
        lastError = error
      }

      // Retry with backoff
      if (attempt < this.maxRetries) {
        await new Promise((resolve) =>
          setTimeout(resolve, this.retryDelayMs * (attempt + 1))
        )
      }
    }

    console.error(
      '[TelegramChannel] Failed to send alert after all retries:',
      lastError
    )
    throw lastError as Error
  }

  /**
   * Build Telegram message from alert
   */
  private buildMessage(alert: PerformanceAlert): string {
    const levelEmoji: Record<string, string> = {
      info: 'ℹ️',
      warning: '⚠️',
      error: '❌',
      critical: '🚨',
    }

    const level = alert.level
    const title = alert.title || 'Performance Alert'
    const message = alert.message || ''

    const text = [
      `*${title}*`,
      '',
      `_Level_: ${levelEmoji[level] || 'ℹ️'} *${level}*`,
      '',
      `_Message_: ${message || 'No message'}`,
      '',
      `_Source_: \`${alert.source || 'system'}\``,
    ]

    if (alert.metric) {
      text.push(`_Metric_: \`${alert.metric}\``)
    }

    if (alert.currentValue !== undefined) {
      text.push(`_Value_: ${alert.currentValue}`)
    }

    if (alert.threshold !== undefined) {
      text.push(`_Threshold_: ${alert.threshold}`)
    }

    text.push(
      '',
      `_Occurrence Count_: ${alert.occurrenceCount}`,
      `_Timestamp_: <tg-spoiler>${new Date(
        alert.createdAt
      ).toISOString()}</tg-spoiler>`
    )

    if (alert.metadata && Object.keys(alert.metadata).length > 0) {
      text.push(
        `_Metadata_: ${JSON.stringify(alert.metadata)}`
      )
    }

    if (alert.tags && alert.tags.length > 0) {
      text.push(`_Tags_: ${alert.tags.join(', ')}`)
    }

    return text.join('\n')
  }

  /**
   * Test Telegram connectivity
   */
  async test(): Promise<boolean> {
    try {
      const testPayload = {
        chat_id: this.chatId,
        text: `✅ *Telegram Channel Test*\n\nWebhook configuration is valid.`,
        parse_mode: this.parseMode,
      }

      const response = await fetch(
        `https://api.telegram.org/bot${this.botToken}/sendMessage`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(testPayload),
        }
      )

      if (response.ok) {
        const data = await response.json()
        return data?.ok ?? false
      }

      return false
    } catch (error) {
      console.error('[TelegramChannel] Test failed:', error)
      return false
    }
  }

  /**
   * Update channel options
   */
  updateOptions(options: Partial<TelegramConfig>): void {
    if (options.botToken) {
      this.botToken = options.botToken
    }
    if (options.chatId) {
      this.chatId = options.chatId
    }
    if (options.parseMode) {
      this.parseMode = options.parseMode
    }
    if (options.disableNotification !== undefined) {
      this.disableNotification = options.disableNotification
    }
    if (options.maxRetries !== undefined) {
      this.maxRetries = options.maxRetries
    }
  }

  /**
   * Get current options
   */
  getOptions(): TelegramConfig {
    return {
      botToken: this.botToken,
      chatId: this.chatId,
      parseMode: this.parseMode,
      disableNotification: this.disableNotification,
      maxRetries: this.maxRetries,
    }
  }
}
