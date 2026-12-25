/**
 * @fileoverview ClawMail API integration tests
 * @description Tests for Gmail send/receive + AI auto-reply functionality
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { server } from './mocks/handlers'
import { mockData } from './mocks/data'

describe('ClawMail - Gmail Send/Receive + AI Auto-Reply Integration Tests', () => {

  beforeEach(() => {
    server.resetHandlers()
    // Setup default handlers for each test
    server.use(
      ...(server.handlers as any[])
    )
  })

  afterEach(() => {
    server.resetHandlers()
  })

  describe('POST /api/send - Send Email', () => {

    it('should send an email successfully with all required fields', async () => {
      const validEmailData = {
        to: 'recipient@example.com',
        subject: 'Test Subject',
        body: 'Test email body content'
      }

      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(validEmailData),
      })

      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.message).toBe('Email sent successfully')
      // Verify response body contains 'reply_to'
      expect(data.data).toHaveProperty('replyTo')
      expect(typeof data.data.replyTo).toBe('string')
      expect(data.data.replyTo).toContain('@')
    })

    it('should reject missing required field: to', async () => {
      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          subject: 'Test Subject',
          body: 'Test body'
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error).toBeDefined()
      expect(data.error.type).toBe('VALIDATION_ERROR')
    })

    it('should reject missing required field: subject', async () => {
      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: 'recipient@example.com',
          body: 'Test body'
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
    })

    it('should reject missing required field: body', async () => {
      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: 'recipient@example.com',
          subject: 'Test Subject'
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
    })

    it('should reject invalid recipient format: phone number instead of email', async () => {
      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: '+15551234567',
          subject: 'Test Subject',
          body: 'Test body'
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
      // Verify error message mentions phone number / invalid format
      expect(data.error.message).toContain('phone')
      expect(data.error.message).toContain('invalid')
    })

    it('should reject invalid email format', async () => {
      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: 'not-an-email',
          subject: 'Test Subject',
          body: 'Test body'
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error.type).toBe('VALIDATION_ERROR')
      expect(data.error.message).toContain('email')
    })

    it('should send email and verify response contains reply_to in body', async () => {
      const emailData = {
        to: 'test.user@example.com',
        subject: 'Integration Test',
        body: 'Testing reply_to verification'
      }

      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(emailData),
      })

      const data = await response.json()

      expect(response.ok).toBe(true)
      // The key assertion: response body contains 'reply_to'
      const responseBody = JSON.stringify(data)
      expect(responseBody).toContain('reply_to')
      expect(data.data).toHaveProperty('replyTo')
      expect(data.data.replyTo).toBeDefined()
    })

    it('should handle empty string values for required fields', async () => {
      const response = await fetch('http://localhost:3000/api/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: '',
          subject: 'Test Subject',
          body: 'Test body'
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
    })
  })

  describe('GET /api/emails - Receive Emails', () => {

    it('should retrieve list of emails successfully', async () => {
      const response = await fetch('http://localhost:3000/api/emails', {
        method: 'GET',
      })

      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.count).toBeGreaterThan(0)
      expect(data.emails).toBeInstance(Array)
      expect(data.emails.length).toBeGreaterThan(0)

      // Verify first email has reply_to property
      const firstEmail = data.emails[0]
      expect(firstEmail).toHaveProperty('replyTo')
      expect(typeof firstEmail.replyTo).toBe('string')
    })

    it('should verify emails contain reply_to in response body', async () => {
      const response = await fetch('http://localhost:3000/api/emails', {
        method: 'GET',
      })

      const data = await response.json()

      const responseBody = JSON.stringify(data)
      // The key assertion: response body contains 'reply_to'
      expect(responseBody).toContain('reply_to')

      // Each email should have reply_to
      data.emails.forEach((email: any) => {
        expect(email).toHaveProperty('replyTo')
      })
    })

    it('should return emails with proper structure including reply_to', async () => {
      const response = await fetch('http://localhost:3000/api/emails', {
        method: 'GET',
      })

      const data = await response.json()

      expect(data.emails).toHaveLength(2)
      data.emails.forEach((email: Email) => {
        expect(email).toMatchObject({
          id: expect.any(String),
          from: expect.any(String),
          to: expect.any(String),
          subject: expect.any(String),
          replyTo: expect.any(String),
        })
      })
    })
  })

  describe('Health Check', () => {

    it('should return health status', async () => {
      const response = await fetch('http://localhost:3000/health', {
        method: 'GET',
      })

      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.status).toBe('ok')
    })
  })
})