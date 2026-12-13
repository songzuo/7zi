/**
 * T957 共享测试工具。
 *
 * 背景：`server/lib/*.js` 是 CommonJS，在模块顶层用 `require('jsonwebtoken')` /
 * `require('socket.io')` / `require('crypto')` 拉外部依赖。
 * Vitest 的 `vi.mock()` 只拦截 **Vite 解析后的 ESM import 管线**，
 * 对「CJS 文件内部的原生 require()」完全无效（实测：mock 工厂被调用 0 次，
 * 真实 jsonwebtoken 照样跑）。因此这里改用 Node 的 `Module._load` 钩子，
 * 按模块名精确替换外部世界（jsonwebtoken / socket.io / crypto），
 * 既能拦截 CJS require，又不碰任何真实端口 / 真实网络。
 *
 * 该补丁只在本测试进程（fork）内生效，不影响其它 worker。
 */

import Module from 'node:module'
import { vi } from 'vitest'

// ---------------------------------------------------------------------------
// CJS require() 拦截
// ---------------------------------------------------------------------------

interface LoaderHost {
  _load(request: string, parent: unknown, isMain: boolean): unknown
}

const loaderHost = Module as unknown as LoaderHost
const originalLoad = loaderHost._load
const overrides = new Map<string, unknown>()

loaderHost._load = function patchedLoad(
  this: unknown,
  request: string,
  parent: unknown,
  isMain: boolean
): unknown {
  if (overrides.has(request)) return overrides.get(request)
  return originalLoad.call(loaderHost, request, parent, isMain)
}

/** 用一个假的 exports 替换某个 CJS 依赖（对 `require(name)` 生效）。 */
export function setCjsMock(request: string, exports: unknown): void {
  overrides.set(request, exports)
}

/** 取消某个 CJS 依赖的替换。 */
export function clearCjsMock(request: string): void {
  overrides.delete(request)
}

/** 恢复原生 loader 并清空所有替换。 */
export function restoreCjsLoader(): void {
  overrides.clear()
  loaderHost._load = originalLoad
}

// ---------------------------------------------------------------------------
// Fake Socket.IO socket
// ---------------------------------------------------------------------------

export interface SocketUser {
  id: string
  name: string
  email?: string
  avatar?: string | null
  color?: string
  isTyping?: boolean
  joinedAt?: Date
  lastActivity?: Date
  cursor?: { position: number; selection: unknown }
}

export interface EmittedEvent {
  event: string
  payload: unknown
  room?: string
}

export type SocketHandler = (...args: unknown[]) => void

export class FakeSocket {
  id: string
  data: {
    user?: SocketUser
    rooms: Set<string>
    lastHeartbeat: number
  }
  handshake: { auth: Record<string, unknown> }
  emitted: EmittedEvent[] = []
  toEmitted: EmittedEvent[] = []
  joined: string[] = []
  left: string[] = []
  handlers = new Map<string, SocketHandler>()
  disconnect = vi.fn()

  constructor(id = 'sock-1', auth: Record<string, unknown> = {}) {
    this.id = id
    this.handshake = { auth }
    this.data = { rooms: new Set<string>(), lastHeartbeat: 0 }
  }

  emit(event: string, payload?: unknown): void {
    this.emitted.push({ event, payload })
  }

  join(room: string): void {
    this.joined.push(room)
  }

  leave(room: string): void {
    this.left.push(room)
  }

  on(event: string, handler: SocketHandler): void {
    this.handlers.set(event, handler)
  }

  to(room: string): { emit: (event: string, payload?: unknown) => void } {
    return {
      emit: (event: string, payload?: unknown) => {
        this.toEmitted.push({ event, payload, room })
      },
    }
  }

  /** 触发已注册的事件处理器。 */
  trigger(event: string, ...args: unknown[]): void {
    const handler = this.handlers.get(event)
    if (!handler) throw new Error(`No handler registered for "${event}"`)
    handler(...args)
  }

  /** 取某事件最近一次 emit 的 payload。 */
  lastPayload(event: string): unknown {
    for (let i = this.emitted.length - 1; i >= 0; i--) {
      if (this.emitted[i].event === event) return this.emitted[i].payload
    }
    return undefined
  }

  lastToPayload(event: string): unknown {
    for (let i = this.toEmitted.length - 1; i >= 0; i--) {
      if (this.toEmitted[i].event === event) return this.toEmitted[i].payload
    }
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Fake Socket.IO Server（用于 server/lib/server.js）
// ---------------------------------------------------------------------------

export interface FakeIoSocket {
  id: string
  data: { lastHeartbeat?: number; user?: { id: string } }
  disconnect: (close?: boolean) => void
}

export class FakeSocketIOServer {
  sockets: { sockets: Map<string, FakeIoSocket> }
  middlewares: Array<(socket: unknown, next: (err?: Error) => void) => void> = []
  connectionHandlers: Array<(socket: unknown) => void> = []
  httpServer: unknown
  options: Record<string, unknown>

  constructor(httpServer: unknown, options: Record<string, unknown>) {
    this.httpServer = httpServer
    this.options = options
    this.sockets = { sockets: new Map<string, FakeIoSocket>() }
  }

  use(middleware: (socket: unknown, next: (err?: Error) => void) => void): void {
    this.middlewares.push(middleware)
  }

  on(event: string, handler: (socket: unknown) => void): void {
    if (event === 'connection') this.connectionHandlers.push(handler)
  }

  emit(): void {
    /* no-op */
  }
}

// ---------------------------------------------------------------------------
// Fake HTTP req/res
// ---------------------------------------------------------------------------

export class FakeResponse {
  statusCode = 0
  headers: Record<string, string> = {}
  body = ''

  writeHead(status: number, headers: Record<string, string>): this {
    this.statusCode = status
    this.headers = headers
    return this
  }

  end(chunk?: string): this {
    if (typeof chunk === 'string') this.body += chunk
    return this
  }

  json(): unknown {
    return JSON.parse(this.body)
  }
}

export function fakeRequest(url: string): { url: string; method: string } {
  return { url, method: 'GET' }
}

// ---------------------------------------------------------------------------
// 静默 logger
// ---------------------------------------------------------------------------

export function createSilentLogger(): {
  info: ReturnType<typeof vi.fn>
  debug: ReturnType<typeof vi.fn>
  warn: ReturnType<typeof vi.fn>
  error: ReturnType<typeof vi.fn>
} {
  return {
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }
}
