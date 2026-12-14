/**
 * Alerting Module Barrel
 * 告警模块统一导出入口
 *
 * 对应目录：src/lib/performance/alerting/
 * - types.ts    告警类型定义与配置
 * - channels.ts 告警渠道实现（邮件 / Slack / Dashboard / Webhook / Telegram）
 * - alerter.ts  告警器主实现与单例
 */

export * from './types'
export * from './channels'
export * from './alerter'
