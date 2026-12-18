/**
 * T543 新增覆盖：NotificationStorage + EmailService（正常 / 边界 / 异常）
 *
 * 只 mock 外部边界：EmailService 的全局 fetch、Resend HTTP 响应；
 * SQLite 使用 :memory: 真实执行存储逻辑，不 mock 被测实现。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NotificationStorage } from '../notification-storage'
import { EmailService } from '../email'

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    log: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}))

function makeNotification(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    type: 'info',
    priority: 'high',
    title: `标题 ${id}`,
    message: '正文',
    userId: 'user-1',
    ...overrides,
  }
}

describe('T543 NotificationStorage 覆盖补齐', () => {
  let storage: NotificationStorage

  beforeEach(() => {
    storage = new NotificationStorage(':memory:')
    storage.initialize()
  })

  afterEach(() => {
    storage.close()
  })

  it('正常：插入后可按 user/type/read 过滤读取', () => {
    storage.insertNotification(makeNotification('n1', { type: 'info' }))
    storage.insertNotification(makeNotification('n2', { type: 'warning', userId: 'user-2' }))
    storage.insertNotification(makeNotification('n3', { type: 'info' }))
    storage.markAsRead('n3')

    expect(storage.getNotifications({ userId: 'user-1' }).map(n => n.id)).toEqual(
      expect.arrayContaining(['n1', 'n3'])
    )
    expect(storage.getNotifications({ userId: 'user-1', type: 'info' })).toHaveLength(2)
    expect(storage.getNotifications({ read: true }).map(n => n.id)).toEqual(['n3'])
    expect(storage.getNotifications({ read: false })).toHaveLength(2)
  })

  it('正常：limit/offset 分页且按创建时间倒序', () => {
    const originalNow = Date.now
    let now = 1000
    vi.spyOn(Date, 'now').mockImplementation(() => now++)
    storage.insertNotification(makeNotification('n1'))
    storage.insertNotification(makeNotification('n2'))
    storage.insertNotification(makeNotification('n3'))
    vi.spyOn(Date, 'now').mockImplementation(originalNow)

    const page = storage.getNotifications({ limit: 2, offset: 1 })

    expect(page.map(n => n.id)).toEqual(['n2', 'n1'])
  })

  it('正常：单条与批量标记已读的返回值和未读计数一致', () => {
    storage.insertNotification(makeNotification('n1'))
    storage.insertNotification(makeNotification('n2'))
    storage.insertNotification(makeNotification('n3', { userId: 'user-2' }))

    expect(storage.markAsRead('n1')).toBe(true)
    expect(storage.markAsRead('missing')).toBe(false)
    expect(storage.getUnreadCount('user-1')).toBe(1)
    expect(storage.markAllAsRead('user-1')).toBe(1)
    expect(storage.getUnreadCount('user-1')).toBe(0)
    expect(storage.getUnreadCount('user-2')).toBe(1)
  })

  it('正常：用户偏好写入后可读，部分更新保留其他字段', () => {
    storage.setUserPreferences('user-1', { quietHoursStart: '22:00', emailEnabled: false })
    const first = storage.getUserPreferences('user-1')

    expect(first).toMatchObject({
      emailEnabled: 0,
      emailThreshold: 'high',
      quietHoursStart: '22:00',
      timezone: 'UTC',
    })

    storage.setUserPreferences('user-1', { emailThreshold: 'urgent' })
    const second = storage.getUserPreferences('user-1')

    expect(second).toMatchObject({
      emailEnabled: 0,
      emailThreshold: 'urgent',
      quietHoursStart: '22:00',
    })
    expect(storage.getUserPreferences('nobody')).toBeNull()
  })

  it('正常：邮件标记与投递日志、统计汇总一致', () => {
    storage.insertNotification(makeNotification('n1'))
    storage.logDelivery({
      notificationId: 'n1',
      channel: 'push',
      recipient: 'user-1',
      status: 'sent',
      sentAt: Date.now(),
    })

    expect(storage.markEmailSent('n1', 'msg-123')).toBe(true)
    expect(storage.markEmailSent('missing')).toBe(false)
    expect(storage.getStats()).toMatchObject({
      totalNotifications: 1,
      unreadNotifications: 1,
      totalUsers: 1,
      totalDeliveries: 2,
    })
  })

  it('边界：只清理已过期通知，未来过期与无过期时间保留', () => {
    const now = Date.now()
    storage.insertNotification(makeNotification('expired', { expiresAt: now - 1000 }))
    storage.insertNotification(makeNotification('future', { expiresAt: now + 100000 }))
    storage.insertNotification(makeNotification('forever'))

    expect(storage.cleanupExpired()).toBe(1)
    expect(storage.getNotifications().map(n => n.id)).toEqual(
      expect.arrayContaining(['future', 'forever'])
    )
    expect(storage.getNotifications({ taskId: 'none' })).toEqual([])
  })

  it('边界：删除已存在通知返回 true，重复删除返回 false', () => {
    storage.insertNotification(makeNotification('n1'))

    expect(storage.deleteNotification('n1')).toBe(true)
    expect(storage.deleteNotification('n1')).toBe(false)
    expect(storage.getNotifications()).toEqual([])
  })

  it('异常：未初始化时所有读写操作都明确抛错', () => {
    const uninitialized = new NotificationStorage(':memory:')

    expect(() => uninitialized.insertNotification(makeNotification('n1'))).toThrow(
      'Database not initialized'
    )
    expect(() => uninitialized.getNotifications()).toThrow('Database not initialized')
    expect(() => uninitialized.getUnreadCount('user-1')).toThrow('Database not initialized')
    expect(() => uninitialized.setUserPreferences('user-1', {})).toThrow(
      'Database not initialized'
    )
  })

  it('异常：重复插入同一主键违反唯一约束并向上抛出', () => {
    storage.insertNotification(makeNotification('dup'))

    expect(() => storage.insertNotification(makeNotification('dup'))).toThrow()
    expect(storage.getNotifications({ userId: 'user-1' })).toHaveLength(1)
  })

  it('异常：关闭后再次读写抛错，重复关闭不抛错', () => {
    storage.close()

    expect(() => storage.getNotifications()).toThrow('Database not initialized')
    expect(() => storage.close()).not.toThrow()
  })
})

describe('T543 EmailService 覆盖补齐', () => {
  let service: EmailService
  const fetchMock = vi.fn()

  beforeEach(() => {
    service = new EmailService()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function okFetch(id = 'email-1') {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ id }),
    })
  }

  it('正常：已配置 apiKey 时向 Resend 发送格式化收件人与标签', async () => {
    okFetch('msg-1')
    service.initialize({ apiKey: 're_test', fromEmail: 'noreply@example.com' })

    const result = await service.sendEmail({
      to: [
        { email: 'a@example.com', name: 'A' },
        { email: 'b@example.com' },
      ],
      subject: 'Subject',
      html: '<p>Hello</p>',
      cc: [{ email: 'cc@example.com' }],
      bcc: [{ email: 'bcc@example.com' }],
      tags: [{ name: 'kind', value: 'test' }],
    })

    expect(result).toEqual({ success: true, messageId: 'msg-1' })
    expect(service.isEnabled()).toBe(true)
    expect(service.getStatus()).toEqual({ enabled: true, configured: true })

    const [url, init] = fetchMock.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.headers.Authorization).toBe('Bearer re_test')
    expect(body.to).toEqual(['A <a@example.com>', 'b@example.com'])
    expect(body.cc).toEqual(['cc@example.com'])
    expect(body.bcc).toEqual(['bcc@example.com'])
    expect(body.tags).toEqual([{ name: 'kind', value: 'test' }])
  })

  it('异常：未配置 apiKey 时不发请求并返回未启用错误', async () => {
    service.initialize({ apiKey: '', fromEmail: 'noreply@example.com' })

    const result = await service.sendEmail({
      to: { email: 'a@example.com' },
      subject: 'Subject',
      html: '<p>Hello</p>',
    })

    expect(result).toEqual({
      success: false,
      error: 'Email service not enabled or not configured',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ enabled: false, configured: false })
  })

  it('异常：缺少收件人、主题或正文时返回校验错误且不发请求', async () => {
    service.initialize({ apiKey: 're_test', fromEmail: 'noreply@example.com' })

    await expect(
      service.sendEmail({ to: [], subject: 'S', html: '<p>x</p>' })
    ).resolves.toMatchObject({ success: false, error: 'Recipient is required' })
    await expect(
      service.sendEmail({ to: { email: 'a@example.com' }, subject: '', html: '<p>x</p>' })
    ).resolves.toMatchObject({ success: false, error: 'Subject is required' })
    await expect(
      service.sendEmail({ to: { email: 'a@example.com' }, subject: 'S', html: '' })
    ).resolves.toMatchObject({ success: false, error: 'HTML or text content is required' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('异常：Resend 返回非 2xx 时透传错误信息', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ message: 'invalid api key' }),
    })
    service.initialize({ apiKey: 'bad', fromEmail: 'noreply@example.com' })

    const result = await service.sendEmail({
      to: { email: 'a@example.com' },
      subject: 'Subject',
      html: '',
      text: 'Hello',
    })

    expect(result).toEqual({ success: false, error: 'invalid api key' })
  })

  it('异常：fetch 本身抛错时捕获并返回错误信息', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))
    service.initialize({ apiKey: 're_test', fromEmail: 'noreply@example.com' })

    const result = await service.sendEmail({
      to: { email: 'a@example.com' },
      subject: 'Subject',
      html: '<p>Hello</p>',
    })

    expect(result).toEqual({ success: false, error: 'network down' })
  })

  it('正常：sendNotificationEmail 生成标题主题并同时发送 HTML/text', async () => {
    okFetch('msg-2')
    service.initialize({ apiKey: 're_test', fromEmail: 'noreply@example.com' })

    const result = await service.sendNotificationEmail({
      to: { email: 'a@example.com', name: 'A' },
      title: '完成',
      message: '第一行\n第二行',
      type: 'success',
      actionUrl: 'https://example.com/open',
      actionText: '打开',
      metadata: { id: 42 },
    })

    expect(result.success).toBe(true)
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.subject).toBe('[7zi] 完成')
    expect(body.html).toContain('第一行<br>第二行')
    expect(body.html).toContain('https://example.com/open')
    expect(body.text).toContain('第一行')
    expect(body.text).toContain('"id": 42')
  })

  it('边界：只有 text 时跳过 html 字段，只有 html 时跳过 text 字段', async () => {
    okFetch()
    service.initialize({ apiKey: 're_test', fromEmail: 'noreply@example.com' })

    await service.sendEmail({
      to: { email: 'a@example.com' },
      subject: 'Text only',
      html: '',
      text: 'hello',
    })
    let body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.text).toBe('hello')
    expect(body).not.toHaveProperty('html')

    await service.sendEmail({
      to: { email: 'a@example.com' },
      subject: 'HTML only',
      html: '<p>hello</p>',
    })
    body = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(body.html).toBe('<p>hello</p>')
    expect(body).not.toHaveProperty('text')
  })

  it('边界：通知级 replyTo 写回请求体 tags/replyTo 相关字段不影响收件人', async () => {
    okFetch('msg-3')
    service.initialize({
      apiKey: 're_test',
      fromEmail: 'noreply@example.com',
      replyTo: 'reply@example.com',
    })

    const result = await service.sendEmail({
      to: { email: 'a@example.com' },
      subject: 'Subject',
      html: '<p>Hello</p>',
      replyTo: 'notice@example.com',
    })

    expect(result.success).toBe(true)
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.to).toEqual(['a@example.com'])
    // 现有实现把第一候选值写入 Resend 的 from 字段（见 README 技术债）。
    expect(body.from).toBe('notice@example.com')
  })
})
