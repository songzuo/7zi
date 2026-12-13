/**
 * Vitest 测试设置文件
 *
 * 🚀 优化版本：减少重复初始化，提升测试性能
 */

import { expect, vi } from 'vitest'
import * as matchers from '@testing-library/jest-dom/matchers'

// 在本子应用实际使用的 vitest 实例上注册 jest-dom matcher。
// 注意不能用 `import '@testing-library/jest-dom/vitest'`：该入口位于 pnpm store 内，
// 其内部 require('vitest') 会解析到根仓的 vitest（版本与本子应用不一致），
// matcher 注册到错误的 expect 上 → 全部 DOM matcher 断言在运行时失效
// （类型侧同理，见 src/vitest.d.ts 的本地增强说明）。
expect.extend(matchers)
import 'fake-indexeddb/auto' // 🚀 添加 IndexedDB mock

// 🚀 全局缓存标志，避免重复初始化
let localStorageInitialized = false
let matchMediaInitialized = false
let fetchInitialized = false
let cryptoInitialized = false

// 真实 localStorage (用于 Zustand persist 测试) - 只初始化一次
if (!localStorageInitialized) {
  const localStorageImpl = {
    store: new Map<string, string>(),

    getItem(key: string): string | null {
      return this.store.get(key) || null
    },

    setItem(key: string, value: string): void {
      this.store.set(key, value)
    },

    removeItem(key: string): void {
      this.store.delete(key)
    },

    clear(): void {
      this.store.clear()
    },
  }

  Object.defineProperty(window, 'localStorage', {
    value: localStorageImpl,
    configurable: true, // 🚀 允许重新配置
  })
  localStorageInitialized = true
}

// Mock matchMedia - 只初始化一次
if (!matchMediaInitialized) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true, // 🚀 允许重新配置
    value: vi.fn().mockImplementation(query => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(), // Deprecated
      removeListener: vi.fn(), // Deprecated
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
  matchMediaInitialized = true
}

// Mock fetch - 只初始化一次
if (!fetchInitialized) {
  global.fetch = vi.fn()
  fetchInitialized = true
}

// Mock crypto.randomUUID and getRandomValues - 只初始化一次
if (!cryptoInitialized) {
  Object.defineProperty(global, 'crypto', {
    value: {
      randomUUID: vi.fn(() => 'mock-uuid-' + Math.random().toString(36).substring(2, 11)),
      getRandomValues: (array: Uint8Array): Uint8Array => {
        for (let i = 0; i < array.length; i++) {
          array[i] = Math.floor(Math.random() * 256);
        }
        return array;
      },
    },
    configurable: true, // 🚀 允许重新配置
  })
  cryptoInitialized = true
}

// 🚀 Mock HTMLMediaElement (Audio/Video) - jsdom 24.x 未实现 play() 方法
if (typeof HTMLMediaElement !== 'undefined') {
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
  HTMLMediaElement.prototype.pause = vi.fn()
  Object.defineProperty(HTMLMediaElement.prototype, 'src', {
    set: vi.fn(),
    get: vi.fn(() => ''),
  })
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    set: vi.fn(),
    get: vi.fn(() => 0),
  })
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
    get: vi.fn(() => 0),
  })
  Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
    get: vi.fn(() => true),
  })
  Object.defineProperty(HTMLMediaElement.prototype, 'volume', {
    set: vi.fn(),
    get: vi.fn(() => 1),
  })
}

// Mock socket.io-client - 支持 named export 'io'

const createMockSocket = (): Record<string, any> => {
  const callbacks: Record<string, any> = {}
  const socket: Record<string, any> = {
    connected: false,
    on: vi.fn((event: string, callback: any) => {
      callbacks[event] = callback
      return socket
    }),
    off: vi.fn((event: string) => {
      delete callbacks[event]
    }),
    emit: vi.fn(),
    disconnect: vi.fn(() => {
      socket.connected = false
    }),
    connect: vi.fn(() => {
      socket.connected = true
      if (callbacks.connect) callbacks.connect()
    }),
    callbacks,
  }
  return socket
}

const _mockSocket = createMockSocket()

vi.mock('socket.io-client', () => {
  const callbacks: Record<string, any> = {}
  const socketInstance: Record<string, any> = {
    connected: false,
    on: vi.fn((event: string, callback: any) => {
      callbacks[event] = callback
      return socketInstance
    }),
    off: vi.fn((event: string) => {
      delete callbacks[event]
    }),
    emit: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(() => {
      socketInstance.connected = true
      if (callbacks.connect) callbacks.connect()
    }),
    callbacks,
  }

  return {
    io: vi.fn(() => socketInstance),
    default: vi.fn(() => socketInstance),
  }
})
