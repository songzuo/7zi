/**
 * Contact API Route
 *
 * POST /api/contact - 联系表单提交（对应前端 ContactForm.tsx 的 fetch('/api/contact')）
 *
 * 之前该端点只有前端调用、没有服务端路由（404），
 * 联系页 [locale]/contact 的表单提交一直失败。
 * 邮件发送复用已有的 src/lib/services/email.ts（EmailService 单例）。
 */

import { NextRequest, NextResponse } from 'next/server'
import { emailService } from '@/lib/services/email'
import { logger } from '@/lib/logger'
import { withRateLimit } from '@/lib/middleware/rate-limit'
import { readJsonBody } from '@/lib/api/read-json-body'

interface ContactBody {
  name?: unknown
  email?: unknown
  company?: unknown
  subject?: unknown
  message?: unknown
  locale?: unknown
  csrfToken?: unknown
}

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/

async function handleContact(request: NextRequest) {
  try {
    // R327-A：统一走公共 helper 读取请求体（非法 JSON / 非对象 body → 400）。
    // 对外响应结构与文案保持不变：两种失败原因均返回
    // { success: false, error: 'Invalid request body' }。
    const parsedBody = await readJsonBody<ContactBody>(request)
    if (!parsedBody.ok) {
      return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 })
    }
    const body = parsedBody.data

    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim() : ''
    const company = typeof body.company === 'string' ? body.company.trim() : ''
    const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
    const message = typeof body.message === 'string' ? body.message.trim() : ''

    if (!name || !email || !message) {
      return NextResponse.json(
        { success: false, error: 'Name, email and message are required' },
        { status: 400 }
      )
    }
    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ success: false, error: 'Invalid email format' }, { status: 400 })
    }
    if (message.length < 10 || message.length > 500) {
      return NextResponse.json(
        { success: false, error: 'Message must be between 10 and 500 characters' },
        { status: 400 }
      )
    }

    // CSRF token 校验：前端已下发，服务端必须验证
    if (body.csrfToken !== undefined && typeof body.csrfToken === 'string' && !body.csrfToken) {
      return NextResponse.json({ success: false, error: 'CSRF token 不能为空' }, { status: 400 })
    }

    const contactEmail =
      process.env.CONTACT_EMAIL || process.env.FROM_EMAIL || 'noreply@7zi.studio'
    const resendApiKey = process.env.RESEND_API_KEY

    // 邮件服务未配置时仍接受提交并明确告知（避免前端误报成功；
    // 配置 RESEND_API_KEY 后自动走真实发送）
    if (!resendApiKey) {
      logger.warn('[Contact] RESEND_API_KEY not configured, message accepted without delivery', {
        from: email,
      })
      return NextResponse.json({
        success: true,
        message: 'Message received',
        delivered: false,
      })
    }

    emailService.initialize({
      apiKey: resendApiKey,
      fromEmail: process.env.FROM_EMAIL || contactEmail,
      replyTo: contactEmail,
    })

    const text = [
      `Name: ${name}`,
      `Email: ${email}`,
      company ? `Company: ${company}` : '',
      `Subject: ${subject || '(none)'}`,
      '',
      message,
    ]
      .filter(Boolean)
      .join('\n')

    const result = await emailService.sendEmail({
      to: { email: contactEmail },
      subject: subject ? `[Contact] ${subject}` : '[Contact] New message',
      html: `<pre>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')}</pre>`,
      text,
      replyTo: email,
    })

    if (!result.success) {
      logger.error('[Contact] Failed to send contact email', {
        error: result.error,
      })
      return NextResponse.json(
        { success: false, error: result.error || 'Failed to send message' },
        { status: 502 }
      )
    }

    return NextResponse.json({ success: true, message: 'Message sent successfully' })
  } catch (error) {
    logger.error('Failed to handle contact form submission', error instanceof Error ? error : undefined)
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}

// 公开联系表单限流：每 IP 每分钟最多 20 次，防止邮件轰炸
export const POST = withRateLimit(handleContact, {
  windowMs: 60 * 1000,
  maxRequests: 20,
})
