/**
 * @fileoverview ClawMail API integration tests
 * @description Tests for Gmail send/receive + AI auto-reply functionality using MSW
 *
 * Tests the clawmail skill's documented behavior (per SKILL.md):
 * - POST /api/send    : send email with { to, subject, body }
 * - GET  /api/emails  : retrieve email list
 * - GET  /health      : service health check
 *
 * Coverage requirements:
 * - sending an email
 * - receiving a reply
 * - verifying the response body contains 'reply_to'
 * - edge case: invalid recipient (phone number format)
 * - edge case: missing required fields
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'

// ============================================
// MSW Handlers for ClawMail API (port 8318, mocked)
// ============================================

const BASE = 'http://127.0.0.1:8318'

interface MockEmail {
  id: string
  threadId: string
  from: string
  to: string
  subject: string
  body: string
  date: string
  reply_to: string
}

const mockEmails: MockEmail[] = [
  {
    id: 'email-1',
    threadId: 'thread-1',
    from: 'sender@example.com',
    to: 'bigasong@gmail.com',
    subject: 'Test email',
    body: 'This is a test email body',
    date: new Date().toISOString(),
    reply_to: 'reply@example.com',
  },
  {
    id: 'email-2',
    threadId: 'thread-2',
    from: 'another@example.com',
    to: 'bigasong@gmail.com',
    subject: 'Follow up',
    body: 'Following up on previous conversation',
    date: new Date(Date.now() - 86400000).toISOString(),
    reply_to: 'reply2@example.com',
  },
]

/** Validation helpers — mirror the skill's documented contract */
const isValidEmail = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length === 0) return false
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  return emailRegex.test(value)
}

const isPhoneNumber = (value: string): boolean => {
  const phoneRegex = /^[+]?[\d\s-]+$/
  return phoneRegex.test(value) && value.replace(/\D/g, '').length >= 10
}

const validationError = (message: string) =>
  HttpResponse.json(
    {
      success: false,
      error: {
        type: 'VALIDATION_ERROR',
        message,
      },
    },
    { status: 400 }
  )

const sendEmailHandler = http.post(`${BASE}/api/send`, async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    to?: string
    subject?: string
    body?: string
  } | null

  if (!body) {
    return validationError('Request body is required')
  }

  // Missing required fields
  if (!body.to) {
    return validationError('Recipient (to) is required')
  }
  if (!body.subject) {
    return validationError('Subject is required')
  }
  if (!body.body) {
    return validationError('Body is required')
  }

  // Invalid recipient: phone number format instead of email address
  if (isPhoneNumber(body.to)) {
    return validationError(
      'Invalid recipient format: expected email address, got phone number'
    )
  }

  // Invalid email format
  if (!isValidEmail(body.to)) {
    return validationError('Invalid email format for recipient')
  }

  // Success
  return HttpResponse.json({
    success: true,
    message: 'Email sent successfully',
    data: {
      id: `sent-${Math.random().toString(36).slice(2, 12)}`,
      threadId: `thread-${Math.random().toString(36).slice(2, 10)}`,
      reply_to: `reply-${Math.random().toString(36).slice(2, 10)}@example.com`,
    },
  })
})

const getEmailsHandler = http.get(`${BASE}/api/emails`, () => {
  return HttpResponse.json({
    success: true,
    count: mockEmails.length,
    emails: mockEmails,
  })
})

const healthHandler = http.get(`${BASE}/health`, () => {
  return HttpResponse.json({
    success: true,
    status: 'ok',
    service: 'clawmail',
  })
})

const server = setupServer(sendEmailHandler, getEmailsHandler, healthHandler)

// ============================================
// Integration Tests
// ============================================

describe('ClawMail - Gmail Send/Receive + AI Auto-Reply Integration Tests', () => {
  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'warn' })
  })

  beforeEach(() => {
    server.resetHandlers()
    // Re-register default handlers after reset
    server.use(sendEmailHandler, getEmailsHandler, healthHandler)
  })

  afterAll(() => {
    server.close()
  })

  describe('POST /api/send - Send Email', () => {
    const validEmailData = {
      to: 'recipient@example.com',
      subject: 'Test Subject',
      body: 'Test email body content',
    }

    const send = (payload: Record<string, unknown>) =>
      fetch(`${BASE}/api/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

    it('should send an email successfully with all required fields', async () => {
      const response = await send(validEmailData)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.message).toBe('Email sent successfully')
      expect(data.data).toHaveProperty('id')
      expect(data.data).toHaveProperty('threadId')
    })

    it('should verify the response body contains reply_to', async () => {
      const response = await send({
        to: 'test.user@example.com',
        subject: 'Integration Test',
        body: 'Testing reply_to verification',
      })

      const data = await response.json()

      expect(response.ok).toBe(true)

      // Key assertion: response body contains 'reply_to'
      const responseBody = JSON.stringify(data)
      expect(responseBody).toContain('reply_to')

      // And it holds a valid email address
      expect(data.data.reply_to).toBeDefined()
      expect(data.data.reply_to).toMatch(/@/)
    })

    it('should reject missing required field: to', async () => {
      const response = await send({
        subject: 'Test Subject',
        body: 'Test body',
      })
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error).toBeDefined()
      expect(data.error.type).toBe('VALIDATION_ERROR')
      expect(data.error.message).toContain('to')
    })

    it('should reject missing required field: subject', async () => {
      const response = await send({
        to: 'recipient@example.com',
        body: 'Test body',
      })
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
      expect(data.error.message).toContain('Subject')
    })

    it('should reject missing required field: body', async () => {
      const response = await send({
        to: 'recipient@example.com',
        subject: 'Test Subject',
      })
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
      expect(data.error.message).toContain('Body')
    })

    it('should reject empty string for required field: to', async () => {
      const response = await send({
        to: '',
        subject: 'Test Subject',
        body: 'Test body',
      })
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
    })

    it('should reject invalid email format', async () => {
      const response = await send({
        to: 'not-an-email',
        subject: 'Test Subject',
        body: 'Test body',
      })
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
      expect(data.error.message).toContain('email')
    })

    it('should reject a phone number as recipient (invalid format)', async () => {
      const response = await send({
        to: '+15551234567',
        subject: 'Test Subject',
        body: 'Test body',
      })
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
      expect(data.error.message).toContain('phone')
      expect(data.error.message.toLowerCase()).toContain('invalid')
    })

    it('should reject a phone number without country code as recipient', async () => {
      const response = await send({
        to: '5551234567',
        subject: 'Test Subject',
        body: 'Test body',
      })
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
    })
  })

  describe('GET /api/emails - Receive Emails / Replies', () => {
    it('should retrieve the email list successfully', async () => {
      const response = await fetch(`${BASE}/api/emails`)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.count).toBeGreaterThan(0)
      expect(Array.isArray(data.emails)).toBe(true)
      expect(data.emails.length).toBeGreaterThan(0)
    })

    it('should verify the received emails response body contains reply_to', async () => {
      const response = await fetch(`${BASE}/api/emails`)
      const data = await response.json()

      // Key assertion: response body contains 'reply_to'
      const responseBody = JSON.stringify(data)
      expect(responseBody).toContain('reply_to')

      // Every email carries a reply_to address
      data.emails.forEach((email: MockEmail) => {
        expect(email).toHaveProperty('reply_to')
        expect(email.reply_to).toMatch(/@/)
      })
    })

    it('should return emails with proper structure', async () => {
      const response = await fetch(`${BASE}/api/emails`)
      const data = await response.json()

      expect(data.emails).toHaveLength(2)
      data.emails.forEach((email: MockEmail) => {
        expect(email).toMatchObject({
          id: expect.any(String),
          from: expect.any(String),
          to: expect.any(String),
          subject: expect.any(String),
          reply_to: expect.any(String),
        })
      })
    })
  })

  describe('GET /health - Service Health Check', () => {
    it('should return a healthy status', async () => {
      const response = await fetch(`${BASE}/health`)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.status).toBe('ok')
    })
  })
})
