/**
 * T948 — ioredis dynamic-import shape regression (type-hole fix).
 *
 * Background (T948 audit): `RedisClusterClient.loadIORedis()` was typed
 * `Promise<any>` with an eslint-disable. The fix narrows it to an
 * `IORedisModule` shape (`default` / `Redis` / `Cluster` constructors)
 * and resolves the constructor with `??` in that order — the previous
 * `Redis.default || Redis` form crashed when the loaded module had no
 * usable constructor (e.g. only a named shape), instead of falling
 * back cleanly.
 *
 * Locked in here:
 *   1. `default`-export shape         → connect() true, client usable.
 *   2. named-`Redis` shape (no default) → connect() true, client usable.
 *   3. shape with NO usable constructor → connect() false (not a crash,
 *      not a half-connected client).
 *   4. `Cluster` named export          → cluster branch still taken.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => {
  const state = {
    /** module shape to return from the fake ioredis import */
    shape: 'default' as 'default' | 'redis-named' | 'no-ctor' | 'cluster',
    /** constructors invoked, in order */
    constructed: [] as string[],
    pingThrows: false,
  }
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn() }
  return { state, logger }
})

type Handler = (...args: unknown[]) => unknown

function fakeClient(name: string) {
  const store = new Map<string, string>()
  const handlers: Record<string, Handler> = {}
  const client = {
    on: (ev: string, cb: Handler) => { handlers[ev] = cb; return client },
    handlers,
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => { store.set(k, v); return 'OK' }),
    del: vi.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    exists: vi.fn(async (k: string) => (store.has(k) ? 1 : 0)),
    expire: vi.fn(async () => 1),
    ttl: vi.fn(async () => -1),
    keys: vi.fn(async () => [...store.keys()]),
    mget: vi.fn(async (ks: string[]) => ks.map((k) => store.get(k) ?? null)),
    mset: vi.fn(async (vs: Record<string, string>) => { Object.assign(Object.fromEntries(store), vs); return 'OK' }),
    incr: vi.fn(async () => 1),
    decr: vi.fn(async () => 0),
    ping: vi.fn(async () => { if (h.state.pingThrows) throw new Error('ping-fail'); return 'PONG' }),
    quit: vi.fn(async () => 'OK'),
    disconnect: vi.fn(() => store.clear()),
    _name: name,
  }
  return client
}

function construct(name: string) {
  return vi.fn(function FakeCtor(..._args: unknown[]) {
    h.state.constructed.push(name)
    return fakeClient(name)
  })
}

vi.mock('ioredis', () => {
  const RedisDefault = construct('default-ctor')
  const RedisNamed = construct('redis-named-ctor')
  const ClusterFake = construct('cluster-ctor')
  // The factory runs once at import time, so expose the shape through
  // getters that re-read h.state.shape on every access (same trick as T878).
  const mod: Record<string, unknown> = { somethingElse: 42 }
  const expose = (key: string, value: unknown, when: string[]) => {
    Object.defineProperty(mod, key, {
      enumerable: true,
      configurable: true,
      get() {
        return when.includes(h.state.shape) ? value : undefined
      },
    })
  }
  expose('default', RedisDefault, ['default', 'cluster'])
  expose('Redis', RedisNamed, ['redis-named'])
  expose('Cluster', ClusterFake, ['cluster'])
  return mod
})

vi.mock('../../logger', () => ({ logger: h.logger, default: h.logger }))
vi.mock('@/lib/logger', () => ({ logger: h.logger, default: h.logger }))

import { RedisClusterClient } from '../RedisClusterClient'
import type { L3Config } from '../../types'

function makeConfig(overrides: Partial<L3Config> = {}): L3Config {
  return { enabled: true, keyPrefix: 't948:', defaultTTL: 60_000, connectionTimeout: 5000, ...overrides }
}

describe('T948 ioredis load shapes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.state.constructed.length = 0
    h.state.shape = 'default'
    h.state.pingThrows = false
  })

  afterEach(() => { vi.restoreAllMocks() })

  it('default-export shape: connect true and client usable', async () => {
    h.state.shape = 'default'
    const c = new RedisClusterClient(makeConfig())
    await expect(c.connect()).resolves.toBe(true)
    expect(h.state.constructed).toContain('default-ctor')
    await expect(c.set('k', { v: 1 })).resolves.toBe(true)
    await expect(c.get('k')).resolves.toEqual({ v: 1 })
    await c.disconnect()
  })

  it('named Redis export (no default): connect true and client usable', async () => {
    h.state.shape = 'redis-named'
    const c = new RedisClusterClient(makeConfig())
    await expect(c.connect()).resolves.toBe(true)
    expect(h.state.constructed).toContain('redis-named-ctor')
    await expect(c.set('k2', 'v2')).resolves.toBe(true)
    await expect(c.get('k2')).resolves.toBe('v2')
    await c.disconnect()
  })

  it('no usable constructor: connect false, no client, not connected', async () => {
    h.state.shape = 'no-ctor'
    const c = new RedisClusterClient(makeConfig())
    await expect(c.connect()).resolves.toBe(false)
    expect(c.isConnected()).toBe(false)
    expect(c.getClient()).toBeNull()
    expect(h.state.constructed).toEqual([])
  })

  it('Cluster named export: cluster constructor used when nodes configured', async () => {
    h.state.shape = 'cluster'
    const c = new RedisClusterClient(makeConfig({ nodes: [{ host: '127.0.0.1', port: 7000 }] }))
    await expect(c.connect()).resolves.toBe(true)
    expect(h.state.constructed).toContain('cluster-ctor')
    await c.disconnect()
  })
})
