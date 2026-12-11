// @vitest-environment node
/**
 * T920 — Contact API 路由测试 (POST /api/contact)
 *
 * 覆盖：成功路径（已配置 RESEND_API_KEY / 未配置降级）、入参校验
 * （缺字段、非法邮箱、消息长度越界、非 JSON body）、邮件发送失败、
 * 未捕获异常 500。
 *
 * 说明：contact 路由没有鉴权（公开表单），因此不覆盖鉴权分支。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/services/email', () => ({
  emailService: {
    initialize: vi.fn(),
    sendEmail: vi.fn(),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { POST } from '../route'
import { emailService } from '@/lib/services/email'

const mSend = vi.mocked(emailService.sendEmail)
const mInit = vi.mocked(emailService.initialize)

const ORIGINAL_ENV = { ...process.env }

function jsonReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/contact', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

const validBody = {
  name: '张三',
  email: 'zhangsan@example.com',
  message: '这是一条足够长度的联系信息内容，用于通过校验。',
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env = { ...ORIGINAL_ENV }
  delete process.env.RESEND_API_KEY
  delete process.env.CONTACT_EMAIL
  delete process.env.FROM_EMAIL
})

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('POST /api/contact', () => {
  describe('成功路径', () => {
    it('配置了 RESEND_API_KEY 时应发送邮件并返回 success', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      process.env.CONTACT_EMAIL = 'contact@7zi.studio'
      mSend.mockResolvedValue({ success: true, messageId: 'msg-1' })

      const res = await POST(jsonReq(validBody))
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.message).toBe('Message sent successfully')
      expect(mInit).toHaveBeenCalledTimes(1)
      expect(mInit.mock.calls[0][0].apiKey).toBe('re_test_key')
      expect(mSend).toHaveBeenCalledTimes(1)
    })

    it('未配置 RESEND_API_KEY 时应接受提交并标记 delivered=false', async () => {
      const res = await POST(jsonReq(validBody))
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.delivered).toBe(false)
      expect(mSend).not.toHaveBeenCalled()
    })

    it('邮件正文应转义 HTML 尖括号（防注入）', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      mSend.mockResolvedValue({ success: true })

      await POST(jsonReq({ ...validBody, message: '<script>alert(1)</script> 恶意内容测试' }))

      const payload = mSend.mock.calls[0][0]
      // 生产代码只把 '<' 转义为 '&lt;'（不转义 '>'），仍可阻止标签生成
      expect(payload.html).not.toContain('<script>')
      expect(payload.html).toContain('&lt;script')
      expect(payload.html.startsWith('<pre>')).toBe(true)
    })

    it('未提供 company 时正文不应包含 Company 行', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      mSend.mockResolvedValue({ success: true })

      await POST(jsonReq(validBody))

      const payload = mSend.mock.calls[0][0]
      expect(payload.text).not.toContain('Company:')
      expect(payload.text).toContain('Subject: (none)')
    })

    it('提供了 company 与 subject 时正文应包含相应行', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      mSend.mockResolvedValue({ success: true })

      await POST(jsonReq({ ...validBody, company: '某公司', subject: '合作咨询' }))

      const payload = mSend.mock.calls[0][0]
      expect(payload.text).toContain('Company: 某公司')
      expect(payload.subject).toBe('[Contact] 合作咨询')
    })
  })

  describe('输入校验', () => {
    it('body 不是合法 JSON 时返回 400', async () => {
      const req = new NextRequest('http://localhost/api/contact', {
        method: 'POST',
        body: '{not-json',
        headers: { 'content-type': 'application/json' },
      })

      const res = await POST(req)
      const body = await res.json()

      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(body.error).toBe('Invalid request body')
    })

    it('body 为 null 时返回 400', async () => {
      const res = await POST(jsonReq(null))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Invalid request body')
    })

    it('缺少 name 时返回 400', async () => {
      const res = await POST(jsonReq({ email: 'a@b.com', message: validBody.message }))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.error).toBe('Name, email and message are required')
    })

    it('缺少 email 时返回 400', async () => {
      const res = await POST(jsonReq({ name: 'A', message: validBody.message }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Name, email and message are required')
    })

    it('缺少 message 时返回 400', async () => {
      const res = await POST(jsonReq({ name: 'A', email: 'a@b.com' }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Name, email and message are required')
    })

    it('字段为空白字符串时视为缺失', async () => {
      const res = await POST(jsonReq({ ...validBody, name: '   ' }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Name, email and message are required')
    })

    it('字段类型非字符串时视为缺失', async () => {
      const res = await POST(jsonReq({ ...validBody, name: 123 }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Name, email and message are required')
    })

    it('邮箱格式非法时返回 400', async () => {
      const res = await POST(jsonReq({ ...validBody, email: 'not-an-email' }))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.error).toBe('Invalid email format')
    })

    it('消息短于 10 个字符时返回 400', async () => {
      const res = await POST(jsonReq({ ...validBody, message: '太短了' }))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.error).toBe('Message must be between 10 and 500 characters')
    })

    it('消息长于 500 个字符时返回 400', async () => {
      const res = await POST(jsonReq({ ...validBody, message: 'x'.repeat(501) }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Message must be between 10 and 500 characters')
    })

    it('校验失败时不应调用邮件服务', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      await POST(jsonReq({ ...validBody, email: 'bad' }))
      expect(mSend).not.toHaveBeenCalled()
    })
  })

  describe('下游依赖失败', () => {
    it('邮件服务返回失败时返回 502 并透传错误信息', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      mSend.mockResolvedValue({ success: false, error: 'SMTP down' })

      const res = await POST(jsonReq(validBody))
      const body = await res.json()

      expect(res.status).toBe(502)
      expect(body.success).toBe(false)
      expect(body.error).toBe('SMTP down')
    })

    it('邮件服务返回失败但无 error 字段时使用默认文案', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      mSend.mockResolvedValue({ success: false })

      const res = await POST(jsonReq(validBody))
      const body = await res.json()

      expect(res.status).toBe(502)
      expect(body.error).toBe('Failed to send message')
    })

    it('邮件服务抛异常时返回 500 Internal server error', async () => {
      process.env.RESEND_API_KEY = 're_test_key'
      mSend.mockRejectedValue(new Error('network down'))

      const res = await POST(jsonReq(validBody))
      const body = await res.json()

      expect(res.status).toBe(500)
      expect(body.success).toBe(false)
      expect(body.error).toBe('Internal server error')
    })
  })
})
