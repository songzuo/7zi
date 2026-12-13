/**
 * T934 - email.ts 配置解析测试
 *
 * 覆盖：env 缺失边界、SMTP 端口缺省与非法、收件人多值解析、
 * secure 推导、enabled 开关、retry 缺省与自定义、validate 校验全分支
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  parseEmailConfig,
  getDefaultEmailConfig,
  validateEmailConfig,
  type EmailAlertConfig,
} from '../email'

describe('T934 config/email', () => {
  let savedEnv: NodeJS.ProcessEnv

  beforeEach(() => {
    savedEnv = { ...process.env }
    // 隔离 SMTP/EMAIL 相关变量，避免宿主 env 干扰
    for (const k of Object.keys(process.env)) {
      if (
        k.startsWith('SMTP_') ||
        k.startsWith('EMAIL_') ||
        k === 'EMAIL_SENDER_NAME' ||
        k === 'EMAIL_SENDER_EMAIL'
      ) {
        delete process.env[k]
      }
    }
    process.env.SMTP_HOST = 'smtp.7zi.test'
    process.env.SMTP_USER = 'alert-bot'
    process.env.SMTP_PASS = 's3cret-pass'
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    process.env = savedEnv
  })

  // ---------------------------------------------------------------------------
  // parseEmailConfig 必填校验
  // ---------------------------------------------------------------------------

  it('缺 SMTP_HOST 时抛出明确错误', () => {
    delete process.env.SMTP_HOST
    expect(() => parseEmailConfig()).toThrow(/Missing required SMTP configuration/)
    expect(() => parseEmailConfig()).toThrow(/SMTP_HOST, SMTP_USER, and SMTP_PASS/)
  })

  it('缺 SMTP_USER 时抛出错误', () => {
    delete process.env.SMTP_USER
    expect(() => parseEmailConfig()).toThrow(/Missing required SMTP configuration/)
  })

  it('缺 SMTP_PASS 时抛出错误', () => {
    delete process.env.SMTP_PASS
    expect(() => parseEmailConfig()).toThrow(/Missing required SMTP configuration/)
  })

  it('仅设置必填变量即返回完整配置且端口缺省 587', () => {
    const cfg = parseEmailConfig()
    expect(cfg.smtp.host).toBe('smtp.7zi.test')
    expect(cfg.smtp.port).toBe(587)
    expect(cfg.smtp.auth.user).toBe('alert-bot')
    expect(cfg.smtp.auth.pass).toBe('s3cret-pass')
  })

  it('subjectPrefix 缺省为 [7zi Alert]', () => {
    expect(parseEmailConfig().subjectPrefix).toBe('[7zi Alert]')
  })

  it('sender 缺省 name 为 7zi System、email 为 noreply@example.com', () => {
    const cfg = parseEmailConfig()
    expect(cfg.sender.name).toBe('7zi System')
    expect(cfg.sender.email).toBe('noreply@example.com')
  })

  it('sender 从 EMAIL_SENDER_NAME/EMAIL_SENDER_EMAIL 覆盖', () => {
    process.env.EMAIL_SENDER_NAME = '报告机器人'
    process.env.EMAIL_SENDER_EMAIL = 'report@7zi.test'
    const cfg = parseEmailConfig()
    expect(cfg.sender.name).toBe('报告机器人')
    expect(cfg.sender.email).toBe('report@7zi.test')
  })

  // ---------------------------------------------------------------------------
  // 端口与 TLS
  // ---------------------------------------------------------------------------

  it('SMTP_PORT=465 时 tls.secure 为 true', () => {
    process.env.SMTP_PORT = '465'
    const cfg = parseEmailConfig()
    expect(cfg.smtp.port).toBe(465)
    expect(cfg.smtp.tls!.secure).toBe(true)
  })

  it('SMTP_PORT=587 时 tls.secure 为 false（除非 SMTP_SECURE=true）', () => {
    process.env.SMTP_PORT = '587'
    expect(parseEmailConfig().smtp.tls!.secure).toBe(false)
    process.env.SMTP_SECURE = 'true'
    expect(parseEmailConfig().smtp.tls!.secure).toBe(true)
  })

  it('SMTP_PORT 非数字时抛出 Invalid SMTP port', () => {
    process.env.SMTP_PORT = 'notaport'
    expect(() => parseEmailConfig()).toThrow('Invalid SMTP port: notaport')
  })

  it('SMTP_SECURE=yes（非 "true"）不开启 secure（怪癖：严格全等比较）', () => {
    process.env.SMTP_SECURE = 'yes'
    process.env.SMTP_PORT = '25'
    expect(parseEmailConfig().smtp.tls!.secure).toBe(false)
  })

  it('SMTP_REJECT_UNAUTHORIZED=false 时 rejectUnauthorized 为 false', () => {
    process.env.SMTP_REJECT_UNAUTHORIZED = 'false'
    expect(parseEmailConfig().smtp.tls!.rejectUnauthorized).toBe(false)
  })

  it('SMTP_REJECT_UNAUTHORIZED 缺省为 true，任意非 "false" 值亦为 true', () => {
    expect(parseEmailConfig().smtp.tls!.rejectUnauthorized).toBe(true)
    process.env.SMTP_REJECT_UNAUTHORIZED = '0'
    expect(parseEmailConfig().smtp.tls!.rejectUnauthorized).toBe(true)
  })

  // ---------------------------------------------------------------------------
  // 收件人解析
  // ---------------------------------------------------------------------------

  it('EMAIL_RECIPIENTS 多值逗号分隔且 trim', () => {
    process.env.EMAIL_RECIPIENTS = 'a@x.com, b@x.com ,c@x.com'
    const cfg = parseEmailConfig()
    expect(cfg.recipients).toEqual([
      { email: 'a@x.com' },
      { email: 'b@x.com' },
      { email: 'c@x.com' },
    ])
  })

  it('EMAIL_RECIPIENTS 支持 "Name <email>" 格式提取 name', () => {
    process.env.EMAIL_RECIPIENTS = 'Ops Team <ops@x.com>, 张三 <zhang@x.com>'
    const cfg = parseEmailConfig()
    expect(cfg.recipients[0]).toEqual({ name: 'Ops Team', email: 'ops@x.com' })
    expect(cfg.recipients[1]).toEqual({ name: '张三', email: 'zhang@x.com' })
  })

  it('EMAIL_RECIPIENTS 跳过空条目（连续逗号/尾逗号）', () => {
    process.env.EMAIL_RECIPIENTS = 'a@x.com,, ,'
    const cfg = parseEmailConfig()
    expect(cfg.recipients).toEqual([{ email: 'a@x.com' }])
  })

  it('EMAIL_RECIPIENTS 未设置时缺省收件人为 sender', () => {
    delete process.env.EMAIL_RECIPIENTS
    process.env.EMAIL_SENDER_EMAIL = 'fallback@x.com'
    process.env.EMAIL_SENDER_NAME = 'Fallback'
    const cfg = parseEmailConfig()
    expect(cfg.recipients).toEqual([{ email: 'fallback@x.com', name: 'Fallback' }])
  })

  it('EMAIL_RECIPIENTS 仅空白时回退到默认收件人', () => {
    process.env.EMAIL_RECIPIENTS = '   '
    const cfg = parseEmailConfig()
    expect(cfg.recipients).toEqual([
      { email: 'noreply@example.com', name: 'System' },
    ])
  })

  // ---------------------------------------------------------------------------
  // enabled / subjectPrefix / retry
  // ---------------------------------------------------------------------------

  it('EMAIL_ALERTING_ENABLED=false 时 enabled=false，其余值均为 true', () => {
    delete process.env.EMAIL_ALERTING_ENABLED
    expect(parseEmailConfig().enabled).toBe(true)
    process.env.EMAIL_ALERTING_ENABLED = 'false'
    expect(parseEmailConfig().enabled).toBe(false)
    // 怪癖：严格比较 'false'，大写 FALSE 不视为禁用
    process.env.EMAIL_ALERTING_ENABLED = 'FALSE'
    expect(parseEmailConfig().enabled).toBe(true)
  })

  it('EMAIL_SUBJECT_PREFIX 自定义生效', () => {
    process.env.EMAIL_SUBJECT_PREFIX = '[告警]'
    expect(parseEmailConfig().subjectPrefix).toBe('[告警]')
  })

  it('retry 缺省值 maxAttempts=3 delayMs=1000 backoffMultiplier=2', () => {
    const cfg = parseEmailConfig()
    expect(cfg.retry).toEqual({ maxAttempts: 3, delayMs: 1000, backoffMultiplier: 2 })
  })

  it('retry 自定义值解析（含 0 与小数）', () => {
    process.env.EMAIL_RETRY_MAX_ATTEMPTS = '0'
    process.env.EMAIL_RETRY_DELAY_MS = '250'
    process.env.EMAIL_RETRY_BACKOFF_MULTIPLIER = '1.5'
    const cfg = parseEmailConfig()
    expect(cfg.retry).toEqual({ maxAttempts: 0, delayMs: 250, backoffMultiplier: 1.5 })
  })

  it('retry 非数字字符串时 parseInt/parseFloat 得 NaN（怪癖锁定）', () => {
    process.env.EMAIL_RETRY_DELAY_MS = 'abc'
    const cfg = parseEmailConfig()
    expect(Number.isNaN(cfg.retry!.delayMs)).toBe(true)
  })

  // ---------------------------------------------------------------------------
  // getDefaultEmailConfig
  // ---------------------------------------------------------------------------

  it('getDefaultEmailConfig 空 env 时返回 smtp.example.com 与 enabled=false', () => {
    delete process.env.SMTP_HOST
    delete process.env.SMTP_USER
    const cfg = getDefaultEmailConfig()
    expect(cfg.smtp.host).toBe('smtp.example.com')
    expect(cfg.smtp.port).toBe(587)
    expect(cfg.smtp.auth.user).toBe('')
    expect(cfg.enabled).toBe(false)
    expect(cfg.recipients).toEqual([])
    expect(cfg.sender).toEqual({ name: '7zi System', email: 'noreply@example.com' })
    expect(cfg.subjectPrefix).toBe('[7zi Alert]')
  })

  it('getDefaultEmailConfig 从 env 覆盖 host/port/auth 但 enabled 恒 false', () => {
    process.env.SMTP_HOST = 'mail.internal'
    process.env.SMTP_PORT = '2525'
    process.env.SMTP_USER = 'dev'
    process.env.SMTP_PASS = 'pw'
    process.env.EMAIL_ALERTING_ENABLED = 'true'
    const cfg = getDefaultEmailConfig()
    expect(cfg.smtp.host).toBe('mail.internal')
    expect(cfg.smtp.port).toBe(2525)
    expect(cfg.smtp.auth).toEqual({ user: 'dev', pass: 'pw' })
    expect(cfg.enabled).toBe(false)
  })

  // ---------------------------------------------------------------------------
  // validateEmailConfig
  // ---------------------------------------------------------------------------

  function validConfig(): EmailAlertConfig {
    return parseEmailConfig()
  }

  it('validateEmailConfig 合法配置返回空数组', () => {
    process.env.EMAIL_RECIPIENTS = 'ops@x.com'
    expect(validateEmailConfig(validConfig())).toEqual([])
  })

  it('validateEmailConfig 缺 host 报错', () => {
    const cfg = validConfig()
    cfg.smtp.host = ''
    expect(validateEmailConfig(cfg)).toContain('SMTP host is required')
  })

  it('validateEmailConfig 端口 0/65536 均报错，边界 1/65535 通过', () => {
    const cfg = validConfig()
    cfg.smtp.port = 0
    expect(validateEmailConfig(cfg)).toContain('Valid SMTP port (1-65535) is required')
    cfg.smtp.port = 65536
    expect(validateEmailConfig(cfg)).toContain('Valid SMTP port (1-65535) is required')
    cfg.smtp.port = 1
    expect(validateEmailConfig(cfg)).not.toContain('Valid SMTP port (1-65535) is required')
    cfg.smtp.port = 65535
    expect(validateEmailConfig(cfg)).not.toContain('Valid SMTP port (1-65535) is required')
  })

  it('validateEmailConfig 缺 auth user/pass 报错', () => {
    const cfg = validConfig()
    cfg.smtp.auth.user = ''
    expect(validateEmailConfig(cfg)).toContain('SMTP authentication (user and pass) is required')
    cfg.smtp.auth.user = 'u'
    cfg.smtp.auth.pass = ''
    expect(validateEmailConfig(cfg)).toContain('SMTP authentication (user and pass) is required')
  })

  it('validateEmailConfig sender email 缺失与格式非法分别报错', () => {
    const cfg = validConfig()
    cfg.sender.email = ''
    expect(validateEmailConfig(cfg)).toContain('Sender email is required')
    cfg.sender.email = 'not-an-email'
    expect(validateEmailConfig(cfg)).toContain('Invalid sender email format')
  })

  it('validateEmailConfig recipients 为空报错', () => {
    const cfg = validConfig()
    cfg.recipients = []
    expect(validateEmailConfig(cfg)).toContain('At least one recipient is required')
  })

  it('validateEmailConfig 非法收件人逐项报错', () => {
    const cfg = validConfig()
    cfg.recipients = [{ email: 'bad' }, { email: 'ok@x.com' }, { email: 'alsobad@' }]
    const errors = validateEmailConfig(cfg)
    expect(errors).toContain('Invalid recipient email: bad')
    expect(errors).toContain('Invalid recipient email: alsobad@')
    expect(errors).not.toContain('Invalid recipient email: ok@x.com')
  })

  it('validateEmailConfig retry 负值与 backoff<1 报错', () => {
    const cfg = validConfig()
    cfg.retry = { maxAttempts: -1, delayMs: -5, backoffMultiplier: 0.5 }
    const errors = validateEmailConfig(cfg)
    expect(errors).toContain('Retry maxAttempts must be non-negative')
    expect(errors).toContain('Retry delayMs must be non-negative')
    expect(errors).toContain('Retry backoffMultiplier must be >= 1')
  })

  it('validateEmailConfig retry 缺失时跳过 retry 校验（可选字段）', () => {
    const cfg = validConfig()
    cfg.retry = undefined
    const errors = validateEmailConfig(cfg)
    expect(errors.filter((e) => e.startsWith('Retry'))).toEqual([])
  })

  it('validateEmailConfig 多项问题时聚合全部错误', () => {
    const cfg = validConfig()
    cfg.smtp.host = ''
    cfg.smtp.port = 99999
    cfg.sender.email = 'bad'
    const errors = validateEmailConfig(cfg)
    expect(errors.length).toBeGreaterThanOrEqual(3)
    expect(errors).toContain('SMTP host is required')
    expect(errors).toContain('Valid SMTP port (1-65535) is required')
    expect(errors).toContain('Invalid sender email format')
  })

  it('parseEmailConfig 结果经 validateEmailConfig 默认合法（除默认收件人路径）', () => {
    // parseEmailConfig 的默认收件人 email 为 noreply@example.com 通过格式校验
    expect(validateEmailConfig(validConfig())).toEqual([])
  })
})
