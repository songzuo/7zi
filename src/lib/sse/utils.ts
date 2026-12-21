/**
 * SSE Utility Functions
 * Helper functions for Server-Sent Events
 */

/**
 * Create SSE headers
 */
export function getSSEHeaders() {
  return {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // Disable Nginx buffering
  }
}

/**
 * SSE message shape produced by {@link parseSSEMessage}.
 * `data` is `null` only when no `data` field was present in the payload.
 */
export interface SSEMessage {
  event?: string
  id?: string
  data: unknown
}

/**
 * Format SSE event
 *
 * Per the SSE spec a `data` payload may span multiple lines; every line of the
 * payload has to be emitted as its own `data:` field. Objects/arrays/numbers go
 * through `JSON.stringify` (single line, newline-safe). A bare string that
 * contains real newline characters is emitted line by line so the frame
 * structure is never broken by an embedded newline.
 */
export function formatSSEEvent(data: unknown, eventType?: string, eventId?: string): string {
  let event = ''

  if (eventId) {
    event += `id: ${eventId}\n`
  }

  if (eventType) {
    event += `event: ${eventType}\n`
  }

  if (typeof data === 'string' && /[\r\n]/.test(data)) {
    const lines = data.split(/\r\n|\n|\r/)
    event += lines.map(line => `data: ${line}`).join('\n')
    event += '\n\n'
  } else {
    event += `data: ${JSON.stringify(data)}\n\n`
  }

  return event
}

/**
 * Parse SSE message
 *
 * Follows the WHATWG SSE parsing rules:
 * - the field name is everything before the **first** colon;
 * - the field value is everything after that colon with **exactly one** leading
 *   space removed (so JSON payloads containing `": "` are not truncated);
 * - lines starting with `:` are comments and are skipped;
 * - multiple `data` fields are concatenated with `\n`;
 * - "no data" is decided by the *presence* of a `data` field, not by the
 *   truthiness of its value (so `data: 0` / `data: false` are real messages).
 */
export function parseSSEMessage(message: string): SSEMessage | null {
  const result: SSEMessage = { data: null }
  const dataLines: string[] = []
  let hasData = false

  // SSE allows LF, CRLF and CR as line terminators.
  const lines = message.split(/\r\n|\n|\r/)

  for (const line of lines) {
    if (line.trim() === '') {
      continue
    }

    // Comment line (also used as keep-alive by the server).
    if (line.startsWith(':')) {
      continue
    }

    const colonIndex = line.indexOf(':')
    let field: string
    let value: string

    if (colonIndex === -1) {
      // A line without a colon is a field name with an empty value.
      field = line
      value = ''
    } else {
      field = line.slice(0, colonIndex)
      value = line.slice(colonIndex + 1)
      // Remove exactly one leading space (not all of them).
      if (value.startsWith(' ')) {
        value = value.slice(1)
      }
    }

    switch (field) {
      case 'event':
        result.event = value
        break
      case 'id':
        result.id = value
        break
      case 'data':
        hasData = true
        dataLines.push(value)
        break
      default:
        // Unknown fields are ignored by the spec.
        break
    }
  }

  if (!hasData) {
    return null
  }

  const payload = dataLines.join('\n')

  try {
    result.data = JSON.parse(payload)
  } catch {
    result.data = payload
  }

  return result
}

/**
 * Validate SSE connection
 */
export function isValidSSEConnection(request: Request): boolean {
  const accept = request.headers.get('accept')
  return accept?.toLowerCase().includes('text/event-stream') ?? false
}

/**
 * Get client IP from request
 */
export function getClientIP(request: Request): string | null {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    request.headers.get('x-real-ip') ||
    null
  )
}
