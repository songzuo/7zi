/**
 * Alert Channels Implementation
 * 告警渠道实现
 *
 * R197-E: 接通真实发送点（此前均为只打日志的 TODO）。
 * - Email: 走服务端 API `sendEmailViaApi`（@/lib/email/api-client），
 *   本模块不 import nodemailer、不接触 SMTP 凭据。
 * - Slack / Webhook / Telegram: 真实 fetch；敏感配置（webhook URL、
 *   headers、botToken）绝不写入日志、绝不出现在错误信息中。
 * - Dashboard: 服务端/模块作用域运行，禁止 React hooks；支持注入
 *   onNotify 回调，否则在浏览器环境派发 CustomEvent('performance-alert')。
 * - 所有进入 HTML 上下文的字段（邮件 html、Telegram parse_mode=HTML）
 *   在插值前必须 escapeHtml。
 */

import { PerformanceAlert, AlertChannel, AlertChannelConfig, AlertSeverity } from './types'
import { logger } from '@/lib/logger'
import { sendEmailViaApi } from '@/lib/email/api-client'

/** HTML 转义：防止 alert 外部字段（message/metric/context 等）注入 */
function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Webhook fetch 超时（ms） */
const FETCH_TIMEOUT_MS = 10_000

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  )
}

/**
 * Email Channel - Email notifications
 */
export class EmailChannel implements AlertChannel {
  private config: Required<Pick<AlertChannelConfig['config'], 'recipients' | 'subject'>>

  constructor(config: { recipients: string[]; subject?: string }) {
    this.config = {
      recipients: config.recipients,
      subject: config.subject || 'Performance Alert',
    }
  }

  async send(alert: PerformanceAlert): Promise<void> {
    logger.debug(`[EMAIL] To: ${this.config.recipients.join(', ')}`)
    logger.debug(
      `[EMAIL] Subject: [${alert.severity.toUpperCase()}] ${this.config.subject} - ${alert.metric}`
    )
    logger.debug(`[EMAIL] Message: ${alert.message}`)
    logger.debug(`[EMAIL] Value: ${alert.value}, Threshold: ${alert.threshold}`)
    logger.debug(`[EMAIL] Timestamp: ${new Date(alert.timestamp).toISOString()}`)

    if (alert.context) {
      logger.debug(`[EMAIL] Context:`, JSON.stringify(alert.context, null, 2))
    }

    const subject = `[${alert.severity.toUpperCase()}] ${this.config.subject} - ${alert.metric}`
    const result = await sendEmailViaApi({
      to: this.config.recipients,
      subject,
      text: alert.message,
      html: this.generateEmailHtml(alert),
    })

    if (result.success) {
      logger.debug(`[EMAIL] Sent: ${subject}`)
      return
    }

    // SMTP 未配置（503）或 API 不可达（0）-> 降级 warn，不视为发送失败
    // （与 src/lib/monitoring/channels/email-alert.ts 既有口径一致）
    if (result.status === 503 || result.status === 0) {
      logger.warn(
        `[EMAIL] Email API unavailable (${result.status || 'network'}): ${result.error ?? 'unknown error'}. ` +
          'Falling back to log only.'
      )
      return
    }

    throw new Error(`EmailChannel: failed to send alert email (status ${result.status})`)
  }

  private generateEmailHtml(alert: PerformanceAlert): string {
    return `
      <h2>Performance Alert: ${escapeHtml(alert.metric)}</h2>
      <p><strong>Severity:</strong> ${escapeHtml(alert.severity)}</p>
      <p><strong>Message:</strong> ${escapeHtml(alert.message)}</p>
      <p><strong>Value:</strong> ${escapeHtml(alert.value)}</p>
      <p><strong>Threshold:</strong> ${escapeHtml(alert.threshold)}</p>
      <p><strong>Timestamp:</strong> ${escapeHtml(new Date(alert.timestamp).toISOString())}</p>
      ${alert.context ? `<p><strong>Context:</strong> <pre>${escapeHtml(JSON.stringify(alert.context, null, 2))}</pre></p>` : ''}
    `
  }
}

/**
 * Slack Channel - Slack webhook notifications
 */
export class SlackChannel implements AlertChannel {
  private config: Required<Pick<AlertChannelConfig['config'], 'webhookUrl' | 'channel'>>

  constructor(config: { webhookUrl: string; channel?: string }) {
    this.config = {
      webhookUrl: config.webhookUrl,
      channel: config.channel || '#alerts',
    }
  }

  async send(alert: PerformanceAlert): Promise<void> {
    const color = this.getColorForSeverity(alert.severity)
    const payload = {
      channel: this.config.channel,
      attachments: [
        {
          color,
          title: `[${alert.severity.toUpperCase()}] Performance Alert`,
          fields: [
            {
              title: 'Metric',
              value: alert.metric,
              short: true,
            },
            {
              title: 'Severity',
              value: alert.severity,
              short: true,
            },
            {
              title: 'Value',
              value: alert.value.toString(),
              short: true,
            },
            {
              title: 'Threshold',
              value: alert.threshold.toString(),
              short: true,
            },
          ],
          text: alert.message,
          ts: Math.floor(alert.timestamp / 1000),
          footer: alert.context ? JSON.stringify(alert.context) : undefined,
        },
      ],
    }

    // 安全：webhookUrl 本身是凭据，禁止写入日志（旧实现曾打印完整 URL）
    logger.debug(`[SLACK] Channel: ${this.config.channel}`)
    logger.debug(`[SLACK] Payload:`, JSON.stringify(payload, null, 2))

    const response = await fetchWithTimeout(this.config.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      throw new Error(`SlackChannel: webhook request failed (status ${response.status})`)
    }
  }

  private getColorForSeverity(severity: AlertSeverity): string {
    switch (severity) {
      case 'info':
        return '#36a64f' // green
      case 'warning':
        return '#ff9800' // orange
      case 'error':
        return '#f44336' // red
      case 'critical':
        return '#9c27b0' // purple
      default:
        return '#2196f3' // blue
    }
  }
}

/**
 * Dashboard Channel - In-app notifications
 *
 * 该通道在服务端/模块作用域运行，不能使用 React hooks。
 * 通知出口（按优先级）：
 * 1. 构造时注入的 onNotify 回调（由 UI 层注册 toast 等渲染）；
 * 2. 浏览器环境下派发 window CustomEvent('performance-alert', { detail: alert })；
 * 3. 都不适用时仅 debug 日志（存在但无监听者，行为与旧实现一致）。
 */
export interface DashboardChannelConfig {
  showToast?: boolean
  playSound?: boolean
  onNotify?: (
    alert: PerformanceAlert,
    toastType: 'success' | 'info' | 'warning' | 'error' | 'default'
  ) => void
}

export class DashboardChannel implements AlertChannel {
  private config: Required<Pick<AlertChannelConfig['config'], 'showToast' | 'playSound'>>
  private onNotify?: DashboardChannelConfig['onNotify']

  constructor(config: DashboardChannelConfig = {}) {
    this.config = {
      showToast: config.showToast ?? true,
      playSound: config.playSound ?? false,
    }
    this.onNotify = config.onNotify
  }

  async send(alert: PerformanceAlert): Promise<void> {
    logger.debug(`[DASHBOARD] Severity: ${alert.severity.toUpperCase()}`)
    logger.debug(`[DASHBOARD] Metric: ${alert.metric}`)
    logger.debug(`[DASHBOARD] Message: ${alert.message}`)
    logger.debug(`[DASHBOARD] Value: ${alert.value}, Threshold: ${alert.threshold}`)
    logger.debug(`[DASHBOARD] Show Toast: ${this.config.showToast}`)
    logger.debug(`[DASHBOARD] Play Sound: ${this.config.playSound}`)

    if (this.config.showToast) {
      if (this.onNotify) {
        this.onNotify(alert, this.getToastType(alert.severity))
      } else if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('performance-alert', { detail: alert }))
      }
      // 两者都不适用时仅保留上方 debug 日志
    }

    if (this.config.playSound && (alert.severity === 'error' || alert.severity === 'critical')) {
      this.playAlertSound()
    }
  }

  private playAlertSound(): void {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      return
    }
    try {
      // 自动播放策略拒绝/资源缺失不应让告警失败：吞掉 rejection
      void new Audio('/sounds/alert.mp3').play()?.catch(() => {})
    } catch {
      // 构造 Audio 本身失败（如非浏览器环境）同样静默
    }
  }

  private getToastType(
    severity: AlertSeverity
  ): 'success' | 'info' | 'warning' | 'error' | 'default' {
    switch (severity) {
      case 'info':
        return 'info'
      case 'warning':
        return 'warning'
      case 'error':
      case 'critical':
        return 'error'
      default:
        return 'default'
    }
  }
}

/**
 * Webhook Channel - Generic webhook notifications
 */
export class WebhookChannel implements AlertChannel {
  private config: Required<Pick<AlertChannelConfig['config'], 'url' | 'method' | 'headers'>>

  constructor(config: { url: string; method?: 'GET' | 'POST'; headers?: Record<string, string> }) {
    this.config = {
      url: config.url,
      method: config.method ?? 'POST',
      headers: config.headers ?? { 'Content-Type': 'application/json' },
    }
  }

  async send(alert: PerformanceAlert): Promise<void> {
    const payload = {
      id: alert.id,
      severity: alert.severity,
      metric: alert.metric,
      message: alert.message,
      value: alert.value,
      threshold: alert.threshold,
      timestamp: alert.timestamp,
      context: alert.context,
    }

    // 安全：url / headers 可能含鉴权信息，禁止写入日志（旧实现曾打印 headers）
    logger.debug(`[WEBHOOK] Method: ${this.config.method}`)
    logger.debug(`[WEBHOOK] Payload:`, JSON.stringify(payload, null, 2))

    const init: RequestInit = {
      method: this.config.method,
      headers: this.config.headers,
    }
    // GET 不带 body；POST 带 JSON payload
    if (this.config.method !== 'GET') {
      init.body = JSON.stringify(payload)
    }

    const response = await fetchWithTimeout(this.config.url, init)

    if (!response.ok) {
      throw new Error(`WebhookChannel: request failed (status ${response.status})`)
    }
  }
}

/**
 * Telegram Channel - Telegram bot notifications
 */
export class TelegramChannel implements AlertChannel {
  private config: Required<Pick<AlertChannelConfig['config'], 'botToken' | 'chatId'>>

  constructor(config: { botToken: string; chatId: string }) {
    this.config = {
      botToken: config.botToken,
      chatId: config.chatId,
    }
  }

  async send(alert: PerformanceAlert): Promise<void> {
    const emoji = this.getEmojiForSeverity(alert.severity)
    // parse_mode=HTML：所有插值字段必须转义，防注入破坏标记或伪造内容
    const message = `
${emoji} <b>Performance Alert</b>

<b>Metric:</b> ${escapeHtml(alert.metric)}
<b>Severity:</b> ${escapeHtml(alert.severity)}
<b>Value:</b> ${escapeHtml(alert.value)}
<b>Threshold:</b> ${escapeHtml(alert.threshold)}

${escapeHtml(alert.message)}

<i>${escapeHtml(new Date(alert.timestamp).toISOString())}</i>
    `.trim()

    // 安全：botToken 是凭据，禁止写入日志（旧实现曾打印 token）
    logger.debug(`[TELEGRAM] Chat ID: ${this.config.chatId}`)
    logger.debug(`[TELEGRAM] Message:`, message)

    const response = await fetchWithTimeout(
      `https://api.telegram.org/bot${this.config.botToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.config.chatId,
          text: message,
          parse_mode: 'HTML',
        }),
      }
    )

    if (!response.ok) {
      // 错误信息只含状态码，不得包含 botToken（URL 中嵌入了 token）
      throw new Error(`TelegramChannel: sendMessage request failed (status ${response.status})`)
    }
  }

  private getEmojiForSeverity(severity: AlertSeverity): string {
    switch (severity) {
      case 'info':
        return 'ℹ️'
      case 'warning':
        return '⚠️'
      case 'error':
        return '❌'
      case 'critical':
        return '🚨'
      default:
        return '🔔'
    }
  }
}
