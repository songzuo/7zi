import { vi } from 'vitest'

import type { AuthenticatedSocket } from '../../types'

/**
 * Narrow a fake socket to the handler-facing AuthenticatedSocket type.
 * Only the socket.io boundary is faked (see createFakeSocket); handler logic
 * under test is real. The fake provides id/data/on/emit/join/leave/to, which
 * is the subset the handlers actually touch.
 */
export function asSocket(fake: ReturnType<typeof createFakeSocket>): AuthenticatedSocket {
  return fake as unknown as AuthenticatedSocket
}

/**
 * Fake authenticated socket capturing registered handlers and emissions.
 * Only the socket.io boundary is faked; handler logic under test is real.
 */
export function createFakeSocket(
  user: Record<string, unknown> = { id: 'u1', name: 'Alice', email: 'alice@example.com', avatar: '' }
) {
  const handlers = new Map<string, (payload: unknown) => void>()
  const socket: {
    id: string
    data: { user: Record<string, unknown>; rooms: Set<string>; lastHeartbeat: number }
    emitted: Array<{ event: string; data: unknown }>
    toEmitted: Array<{ room: string; event: string; data: unknown }>
    on: (event: string, cb: (payload: unknown) => void) => typeof socket
    emit: (event: string, data: unknown) => void
    join: (...args: unknown[]) => void
    leave: (...args: unknown[]) => void
    to: (room: string) => { emit: (event: string, data: unknown) => void }
    trigger: (event: string, payload: unknown) => unknown
    lastEmit: (event: string) => { event: string; data: unknown } | undefined
    emitsOf: (event: string) => Array<{ event: string; data: unknown }>
  } = {
    id: 'sock-1',
    data: { user, rooms: new Set<string>(), lastHeartbeat: 0 },
    emitted: [] as Array<{ event: string; data: unknown }>,
    toEmitted: [] as Array<{ room: string; event: string; data: unknown }>,
    on: vi.fn((event: string, cb: (payload: unknown) => void) => {
      handlers.set(event, cb)
      return socket
    }),
    emit: vi.fn((event: string, data: unknown) => {
      socket.emitted.push({ event, data })
    }),
    join: vi.fn(),
    leave: vi.fn(),
    to: vi.fn((room: string) => ({
      emit: (event: string, data: unknown) => {
        socket.toEmitted.push({ room, event, data })
      },
    })),
    trigger: (event: string, payload: unknown) => {
      const cb = handlers.get(event)
      if (!cb) throw new Error(`no handler registered for ${event}`)
      return cb(payload)
    },
    lastEmit: (event: string) =>
      [...socket.emitted].reverse().find((e: { event: string }) => e.event === event),
    emitsOf: (event: string) => socket.emitted.filter((e: { event: string }) => e.event === event),
  }
  return socket
}

/** Fake Socket.IO server used only at the io boundary (broadcast module calls io.to().emit). */
export function createFakeIO() {
  const broadcasts: Array<{ target: string; event: string; data: unknown }> = []
  const io: {
    broadcasts: typeof broadcasts
    to: (room: string) => { emit: (event: string, data: unknown) => void }
    emit: (event: string, data: unknown) => void
    sockets: { sockets: Map<string, unknown> }
  } = {
    broadcasts,
    to: vi.fn((target: string) => ({
      emit: (event: string, data: unknown) => {
        broadcasts.push({ target, event, data })
      },
    })),
    emit: vi.fn((event: string, data: unknown) => {
      broadcasts.push({ target: '*', event, data })
    }),
    sockets: { sockets: new Map() },
  }
  return io
}

export const silentLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}

/**
 * Read one field from a captured emit payload without `any`.
 * The fake socket stores payloads as `unknown` (handlers emit heterogeneous
 * shapes); this narrows a single field access to `unknown` for assertions.
 */
export function emitData<T extends Record<string, unknown>>(
  rec: { data: unknown } | undefined,
  key: keyof T
): unknown {
  if (!rec || rec.data === null || typeof rec.data !== 'object') return undefined
  return (rec.data as Record<string, unknown>)[key as string]
}

/** Narrow a broadcast record's payload to a field map for assertions. */
export function broadcastData(
  rec: { data: unknown } | undefined
): Record<string, unknown> {
  if (!rec || rec.data === null || typeof rec.data !== 'object') return {}
  return rec.data as Record<string, unknown>
}
