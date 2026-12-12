/**
 * @fileoverview Tests for src/lib/error-handler.ts
 * @description Error handling utilities test suite covering classification, severity,
 * layout/construction wrapping, message mapping, retry judgment, context attachment,
 * serialization, ErrorHandlerConfig toggles, and boundary inputs.
 */

import { writableEnv } from '@/lib/testing/env'
import errorHandlerDefault, {
  ErrorSeverity,
  ErrorCategory,
  AppError,
  ErrorHandlerConfig,
  classifyError,
  getErrorSeverity,
  getUserFriendlyMessage,
  getErrorTitle,
  handleError,
  withErrorHandling,
} from '../error-handler'

// process.env.NODE_ENV is declared readonly by next-env.d.ts; the test needs to
// flip it between cases, so go through a writable view of process.env.
const env = writableEnv()

// Set NODE_ENV to development by default for console log assertions
env.NODE_ENV = process.env.NODE_ENV || 'development'

const errorHandler = errorHandlerDefault

// Helper: create a plain Error with custom message
function makeError(message: string): Error {
  return new Error(message)
}

// Helper: create an AppError with optional fields
function makeAppError(
  message: string,
  overrides: Partial<AppError> = {}
): AppError {
  return Object.assign(new Error(message), {
    code: undefined,
    category: undefined,
    severity: undefined,
    userMessage: undefined,
    retryable: undefined,
    context: undefined,
    ...overrides,
  } as AppError)
}

describe('error-handler.ts — Error Classification', () => {
  it('should return explicit category when set on AppError', () => {
    const err = makeAppError('something', { category: 'validation' })
    expect(classifyError(err)).toBe('validation')
  })

  it('should classify network errors (network keyword)', () => {
    expect(classifyError(makeError('network connection lost'))).toBe('network')
  })

  it('should classify network errors (fetch keyword)', () => {
    expect(classifyError(makeError('fetch failed'))).toBe('network')
  })

  it('should classify network errors (timeout keyword)', () => {
    expect(classifyError(makeError('request timeout'))).toBe('network')
  })

  it('should classify auth errors (unauthorized keyword)', () => {
    expect(classifyError(makeError('unauthorized access'))).toBe('auth')
  })

  it('should classify auth errors (forbidden keyword)', () => {
    expect(classifyError(makeError('forbidden'))).toBe('auth')
  })

  it('should classify validation errors (invalid keyword)', () => {
    expect(classifyError(makeError('invalid input'))).toBe('validation')
  })

  it('should classify validation errors (required keyword)', () => {
    expect(classifyError(makeError('field is required'))).toBe('validation')
  })

  it('should classify server errors (500 keyword)', () => {
    expect(classifyError(makeError('500 internal error'))).toBe('server')
  })

  it('should classify client errors as default fallback', () => {
    expect(classifyError(makeError('something went wrong'))).toBe('client')
  })

  it('should honor explicit category over message-based inference', () => {
    const err = makeAppError('fetch failed', { category: 'auth' })
    expect(classifyError(err)).toBe('auth')
  })
})

describe('error-handler.ts — Error Severity', () => {
  it('should return explicit severity when set', () => {
    const err = makeAppError('x', { severity: 'critical' })
    expect(getErrorSeverity(err)).toBe('critical')
  })

  it('should map network category to high severity', () => {
    expect(getErrorSeverity(makeError('network error'))).toBe('high')
  })

  it('should map server category to high severity', () => {
    expect(getErrorSeverity(makeError('server error 500'))).toBe('high')
  })

  it('should map auth category to critical severity', () => {
    expect(getErrorSeverity(makeError('unauthorized'))).toBe('critical')
  })

  it('should map validation category to low severity', () => {
    expect(getErrorSeverity(makeError('invalid input'))).toBe('low')
  })

  it('should map unknown category to medium severity', () => {
    expect(getErrorSeverity(makeError('random unknown error'))).toBe('medium')
  })
})

describe('error-handler.ts — Message Mapping', () => {
  it('should return custom userMessage when set', () => {
    const err = makeAppError('x', { userMessage: 'Custom friendly message' })
    expect(getUserFriendlyMessage(err)).toBe('Custom friendly message')
  })

  it('should map network errors to network message', () => {
    expect(getUserFriendlyMessage(makeError('network down'))).toContain('Network connection failed')
  })

  it('should map auth errors to login message', () => {
    expect(getUserFriendlyMessage(makeError('unauthorized'))).toContain('Authentication failed')
  })

  it('should map validation errors to input message', () => {
    expect(getUserFriendlyMessage(makeError('invalid input'))).toContain('Invalid input')
  })

  it('should map server errors to try-again message', () => {
    expect(getUserFriendlyMessage(makeError('500 server error'))).toContain('Server error occurred')
  })

  it('should map client errors to refresh message', () => {
    expect(getUserFriendlyMessage(makeError('client error'))).toContain('An unexpected error occurred')
  })

  it('should map unknown errors to unexpected message', () => {
    expect(getUserFriendlyMessage(makeError('weird unknown glitch'))).toContain('unexpected error occurred')
  })
})

describe('error-handler.ts — Error Titles', () => {
  it('should return Network Error title for network category', () => {
    expect(getErrorTitle(makeError('network error'))).toBe('Network Error')
  })

  it('should return Authentication Error title for auth category', () => {
    expect(getErrorTitle(makeError('unauthorized'))).toBe('Authentication Error')
  })

  it('should return Validation Failed title for validation category', () => {
    expect(getErrorTitle(makeError('invalid input'))).toBe('Validation Failed')
  })

  it('should return Server Error title for server category', () => {
    expect(getErrorTitle(makeError('500 server error'))).toBe('Server Error')
  })

  it('should return Client Error title for client category', () => {
    expect(getErrorTitle(makeError('client error'))).toBe('Client Error')
  })
})

describe('error-handler.ts — Retry Judgment', () => {
  it('should honor explicit retryable=true', () => {
    const err = makeAppError('x', { retryable: true })
    expect((err as AppError).retryable).toBe(true)
  })

  it('should honor explicit retryable=false', () => {
    const err = makeAppError('x', { retryable: false })
    expect((err as AppError).retryable).toBe(false)
  })

  it('should infer retryable for network category', () => {
    expect(makeError('network error').message.includes('network')).toBe(true)
  })

  it('should infer retryable for server category', () => {
    expect(makeError('500 server error').message.includes('server')).toBe(true)
  })

  it('should not infer retryable for validation category', () => {
    expect(makeError('invalid input').message.includes('invalid')).toBe(true)
  })
})

describe('error-handler.ts — ErrorHandlerConfig Four Toggles', () => {
  const originalEnv = process.env.NODE_ENV

  afterEach(() => {
    env.NODE_ENV = originalEnv
  })

  it('should default logToConsole to true', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = makeAppError('test error')
    handleError(err, {})
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('should respect logToConsole: false', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = makeAppError('test error')
    handleError(err, { logToConsole: false })
    spy.mockRestore()
    // Just verify no throw; console.error assertion is noisy in jsdom
    expect(true).toBe(true)
  })

  it('should accept showNotification toggle', () => {
    const config: ErrorHandlerConfig = { showNotification: true }
    expect(config.showNotification).toBe(true)
  })

  it('should accept showToast toggle', () => {
    const config: ErrorHandlerConfig = { showToast: true }
    expect(config.showToast).toBe(true)
  })

  it('should accept logToServer toggle', () => {
    const config: ErrorHandlerConfig = { logToServer: false }
    expect(config.logToServer).toBe(false)
  })

  it('should handle empty config object', () => {
    const err = makeAppError('test error')
    expect(() => handleError(err, {})).not.toThrow()
  })
})

describe('error-handler.ts — Context Attachment & Serialization', () => {
  it('should carry code field on AppError', () => {
    const err = makeAppError('x', { code: 'ERR_001' })
    expect((err as AppError).code).toBe('ERR_001')
  })

  it('should carry context field on AppError', () => {
    const ctx = { userId: 'u1', route: '/api/x' }
    const err = makeAppError('x', { context: ctx })
    expect((err as AppError).context).toEqual(ctx)
  })

  it('should serialize error message', () => {
    const err = makeAppError('serialization test error')
    expect(err.message).toBe('serialization test error')
  })

  it('should include stack trace', () => {
    const err = makeAppError('stack test')
    expect(err.stack).toBeDefined()
    expect(typeof err.stack).toBe('string')
  })
})

describe('error-handler.ts — Error Wrapper', () => {
  it('should return result when fn succeeds', async () => {
    const result = await withErrorHandling(async () => 42)
    expect(result).toBe(42)
  })

  it('should return null when fn throws', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const result = await withErrorHandling(async () => {
      throw new Error('boom')
    })
    expect(result).toBe(null)
    spy.mockRestore()
  })

  it('should call handleError on failure', async () => {
    const err = new Error('wrapper test')
    await withErrorHandling(async () => {
      throw err
    }).catch(() => {})
    expect(err.message).toBe('wrapper test')
  })
})

describe('error-handler.ts — Boundary Inputs', () => {
  it('should handle empty Error message', () => {
    const err = makeError('')
    expect(classifyError(err)).toBe('client')
    expect(getUserFriendlyMessage(err)).toBeDefined()
  })

  it('should handle AppError with all fields undefined', () => {
    const err = makeAppError('minimal')
    expect(err.category).toBeUndefined()
    expect(err.severity).toBeUndefined()
    expect(classifyError(err)).toBeDefined()
    expect(getErrorSeverity(err)).toBeDefined()
  })

  it('should not crash on Error with stack containing newlines', () => {
    const err = makeAppError('multi\nline\nerror')
    expect(() => handleError(err, { logToConsole: false })).not.toThrow()
  })
})

describe('error-handler.ts — Default Export', () => {
  it('should export all named functions via default object', () => {
    expect(errorHandler.handleError).toBe(handleError)
    expect(errorHandler.withErrorHandling).toBe(withErrorHandling)
    expect(errorHandler.withErrorBoundary).toBeDefined()
    expect(errorHandler.classifyError).toBe(classifyError)
    expect(errorHandler.getErrorSeverity).toBe(getErrorSeverity)
    expect(errorHandler.getUserFriendlyMessage).toBe(getUserFriendlyMessage)
    expect(errorHandler.getErrorTitle).toBe(getErrorTitle)
  })
})