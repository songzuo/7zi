/**
 * T657 新增覆盖：EmailService（真实类）
 * 只 mock 外部边界：global fetch（Resend HTTP）、@/lib/logger sink。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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

const okResponse = (id = 'msg_123') =>
  ({
    ok: true,
    json: vi.fn().mockResolvedValue({ id }),
  }) as unknown as Response

const errResponse = (payload: Record<string, unknown>) =>
  ({
    ok: false,
    json: vi.fn().mockResolvedValue(payload),
  }) as unknown as Response

function enabledService() {
  const svc = new EmailService()
  svc.initialize({ apiKey: 're_test', fromEmail: 'from@7zi.test' })
  return svc
}

describe('T657 EmailService', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse()))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('未 initialize 时 sendEmail 返回未启用错误且不发请求', async () => {
    const svc = new EmailService()
    const res = await svc.sendEmail({
      to: { email: 'a@b.test' },
      subject: 'hi',
      html: '<p>x</p>',
    })
    expect(res.success).toBe(false)
    expect(res.error).toContain('not enabled')
    expect(fetch).not.toHaveBeenCalled()
    expect(svc.isEnabled()).toBe(false)
    expect(svc.getStatus()).toEqual({ enabled: false, configured: false })
  })

  it('initialize 无 apiKey 时保持禁用，getStatus configured=false', () => {
    const svc = new EmailService()
    svc.initialize({ apiKey: '', fromEmail: 'x@y.test' })
    expect(svc.isEnabled()).toBe(false)
    expect(svc.getStatus().configured).toBe(false)
  })

  it('缺收件人 / 空数组收件人 → 校验错误', async () => {
    const svc = enabledService()
    const r1 = await svc.sendEmail({ to: undefined as never, subject: 's', html: 'h' })
    const r2 = await svc.sendEmail({ to: [], subject: 's', html: 'h' })
    expect(r1.error).toContain('Recipient is required')
    expect(r2.error).toContain('Recipient is required')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('缺 subject → 校验错误；缺 html/text → 校验错误', async () => {
    const svc = enabledService()
    const r1 = await svc.sendEmail({ to: { email: 'a@b.test' }, subject: '', html: 'h' })
    const r2 = await svc.sendEmail({ to: { email: 'a@b.test' }, subject: 's' } as never)
    expect(r1.error).toContain('Subject is required')
    expect(r2.error).toContain('HTML or text content is required')
  })

  it('成功发送：请求体包含 from/to（带姓名格式化）/subject/html，返回 messageId', async () => {
    const svc = enabledService()
    const res = await svc.sendEmail({
      to: [
        { email: 'one@x.test', name: 'One' },
        { email: 'two@x.test' },
      ],
      subject: 'Hello',
      html: '<b>hi</b>',
      text: 'hi',
    })
    expect(res).toEqual({ success: true, messageId: 'msg_123' })

    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    const body = JSON.parse(init.body)
    expect(init.method).toBe('POST')
    expect(body.from).toBe('from@7zi.test')
    expect(body.to).toEqual(['One <one@x.test>', 'two@x.test'])
    expect(body.subject).toBe('Hello')
    expect(body.html).toBe('<b>hi</b>')
    expect(body.text).toBe('hi')
  })

  it('cc/bcc/tags 仅在非空时写入请求体', async () => {
    const svc = enabledService()
    await svc.sendEmail({
      to: { email: 'a@b.test' },
      subject: 's',
      html: 'h',
      cc: [{ email: 'cc@x.test', name: 'CC' }],
      bcc: [{ email: 'bcc@x.test' }],
      tags: [{ name: 'k', value: 'v' }],
    })
    const body = JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
    expect(body.cc).toEqual(['CC <cc@x.test>'])
    expect(body.bcc).toEqual(['bcc@x.test'])
    expect(body.tags).toEqual([{ name: 'k', value: 'v' }])
  })

  it('Resend 非 2xx 时透传服务端 message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errResponse({ message: 'quota exceeded' })))
    const svc = enabledService()
    const res = await svc.sendEmail({ to: { email: 'a@b.test' }, subject: 's', html: 'h' })
    expect(res).toEqual({ success: false, error: 'quota exceeded' })
  })

  it('fetch 抛错（网络异常）被捕获为 success=false', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const svc = enabledService()
    const res = await svc.sendEmail({ to: { email: 'a@b.test' }, subject: 's', html: 'h' })
    expect(res.success).toBe(false)
    expect(res.error).toContain('network down')
  })

  it('sendNotificationEmail 生成 [7zi] 标题主题、转义换行并附 actionUrl', async () => {
    const svc = enabledService()
    const res = await svc.sendNotificationEmail({
      to: { email: 'u@x.test' },
      title: 'Deploy done',
      message: 'line1\nline2',
      type: 'success',
      actionUrl: 'https://7zi.test/dash',
    })
    expect(res.success).toBe(true)

    const body = JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
    expect(body.subject).toBe('[7zi] Deploy done')
    expect(body.html).toContain('line1<br>line2')
    expect(body.html).toContain('https://7zi.test/dash')
    expect(body.text).toContain('https://7zi.test/dash')
  })
})
