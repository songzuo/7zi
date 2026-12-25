/**
 * Mock data generator for ClawMail API integration tests
 */

export interface Email {
  id: string
  threadId: string
  labelIds: string[]
  from: string
  to: string
  subject: string
  body: string
  date: string
  snippet: string
  messageId: string
  replyTo?: string
}

export interface SendEmailResponse {
  success: boolean
  message: string
  data?: {
    id: string
    threadId: string
    replyTo?: string
  }
}

export const mockEmails: Email[] = [
  {
    id: '1',
    threadId: 'thread-1',
    labelIds: ['INBOX'],
    from: 'sender@example.com',
    to: 'bigasong@gmail.com',
    subject: 'Test email',
    body: 'This is a test email body',
    date: new Date().toISOString(),
    snippet: 'This is a test email body',
    messageId: '<1234567890@example.com>',
    replyTo: 'reply@example.com',
  },
  {
    id: '2',
    threadId: 'thread-2',
    labelIds: ['INBOX'],
    from: 'another@example.com',
    to: 'bigasong@gmail.com',
    subject: 'Follow up',
    body: 'Following up on previous conversation',
    date: new Date(Date.now() - 86400000).toISOString(),
    snippet: 'Following up on previous conversation',
    messageId: '<0987654321@example.com>',
    replyTo: 'reply2@example.com',
  },
]

export const mockSendResponse: SendEmailResponse = {
  success: true,
  message: 'Email sent successfully',
  data: {
    id: 'new-thread-1',
    threadId: 'new-thread-1',
    replyTo: 'reply@example.com',
  },
}

export const mockSendErrorResponse = {
  success: false,
  message: 'Failed to send email',
}

/**
 * Generate a random email for testing
 */
export function generateRandomEmail(): Email {
  return {
    id: Math.random().toString(36).substring(2, 15),
    threadId: `thread-${Math.random().toString(36).substring(2, 9)}`,
    labelIds: ['INBOX'],
    from: `sender${Math.random()}@example.com`,
    to: `recipient${Math.random()}@example.com`,
    subject: `Test ${Math.random().toString(36).substring(2, 6)}`,
    body: `Test body ${Math.random().toString(36).substring(2, 10)}`,
    date: new Date().toISOString(),
    snippet: `Test body ${Math.random().toString(36).substring(2, 10)}`,
    messageId: `<${Math.random().toString(36)}@example.com>`,
    replyTo: `reply-${Math.random().toString(36)}@example.com`,
  }
}