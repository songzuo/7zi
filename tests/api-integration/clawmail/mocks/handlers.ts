/**
 * MSW handlers for ClawMail API integration tests
 * Mocks the clawmail service API endpoints
 */

import { http, HttpResponse } from 'msw'
import type { Request } from 'msw'
import {
  mockEmails,
  mockSendResponse,
  mockSendErrorResponse,
  SendEmailResponse,
  Email,
} from './data'

/**
 * Validation helpers
 */

const isValidEmail = (email: string): boolean => {
  if (!email || typeof email !== 'string') return false
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  return emailRegex.test(email)
}

const isPhoneNumber = (value: string): boolean => {
  // Simple phone number detection: contains only digits, spaces, dashes, plus
  const phoneRegex = /^[+]?[\d\s-]+$/
  return phoneRegex.test(value) && value.length >= 10
}

/**
 * POST /api/send - Send email handler
 */
export const sendEmailHandler = http.post(
  '*/api/send',
  async ({ request }: { request: Request }) => {
    const body = (await request.json()) as {
      to?: string
      subject?: string
      body?: string
    }

    // Check for missing required fields
    if (!body.to) {
      return HttpResponse.json(
        {
          success: false,
          error: {
            type: 'VALIDATION_ERROR',
            message: 'Recipient (to) is required',
          },
        },
        { status: 400 }
      )
    }

    if (!body.subject) {
      return HttpResponse.json(
        {
          success: false,
          error: {
            type: 'VALIDATION_ERROR',
            message: 'Subject is required',
          },
        },
        { status: 400 }
      )
    }

    if (!body.body) {
      return HttpResponse.json(
        {
          success: false,
          error: {
            type: 'VALIDATION_ERROR',
            message: 'Body is required',
          },
        },
        { status: 400 }
      )
    }

    // Check for invalid recipient format (phone number instead of email)
    if (isPhoneNumber(body.to)) {
      return HttpResponse.json(
        {
          success: false,
          error: {
            type: 'VALIDATION_ERROR',
            message: 'Invalid recipient format: expected email address, got phone number',
          },
        },
        { status: 400 }
      )
    }

    // Check for invalid email format
    if (!isValidEmail(body.to)) {
      return HttpResponse.json(
        {
          success: false,
          error: {
            type: 'VALIDATION_ERROR',
            message: 'Invalid email format for recipient',
          },
        },
        { status: 400 }
      )
    }

    // Success - simulate sending email
    return HttpResponse.json<
      SendEmailResponse
    >({
      success: true,
      message: 'Email sent successfully',
      data: {
        id: Math.random().toString(36).substring(2, 15),
        threadId: `thread-${Math.random().toString(36).substring(2, 9)}`,
        replyTo: `reply-${Math.random().toString(36).substring(2, 10)}@example.com`,
      },
    })
  }
)

/**
 * GET /api/emails - Get emails list handler
 */
export const getEmailsHandler = http.get(
  '*/api/emails',
  async (): Promise<HttpResponse> => {
    return HttpResponse.json({
      success: true,
      count: mockEmails.length,
      emails: mockEmails,
    })
  }
)

/**
 * GET /health - Health check handler
 */
export const healthHandler = http.get(
  '*/health',
  async (): Promise<HttpResponse> => {
    return HttpResponse.json({
      success: true,
      status: 'ok',
      service: 'clawmail',
    })
  }
)