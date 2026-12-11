import { vi } from 'vitest'

/**
 * Fake authenticated socket capturing registered handlers and emissions.
 * Only the socket.io boundary is faked; handler logic under test is real.
 */
export function createFakeSocket(
  user: Record<string, unknown> = { id: 'u1', name: 'Alice', email: 'alice@example.com', avatar: '' }
) {
  const handlers = new Map<string, (payload: any) => void>()
  const socket: any = {
    id: 'sock-1',
    data: { user, rooms: new Set<string>(), lastHeartbeat: 0 },
    emitted: [] as Array<{ event: string; data: any }>,
    toEmitted: [] as Array<{ room: string; event: string; data: any }>,
    on: vi.fn((event: string, cb: (payload: any) => void) => {
      handlers.set(event, cb)
      return socket
    }),
    emit: vi.fn((event: string, data: any) => {
      socket.emitted.push({ event, data })
    }),
    join: vi.fn(),
    leave: vi.fn(),
    to: vi.fn((room: string) => ({
      emit: (event: string, data: any) => {
        socket.toEmitted.push({ room, event, data })
      },
    })),
    trigger: (event: string, payload: any) => {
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
  const broadcasts: Array<{ target: string; event: string; data: any }> = []
  const io: any = {
    broadcasts,
    to: vi.fn((target: string) => ({
      emit: (event: string, data: any) => {
        broadcasts.push({ target, event, data })
      },
    })),
    emit: vi.fn((event: string, data: any) => {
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
