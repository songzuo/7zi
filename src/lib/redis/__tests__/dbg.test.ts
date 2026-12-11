import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
const h = vi.hoisted(() => ({ args: [] as unknown[][] }))
vi.mock('ioredis', () => {
  const Redis = vi.fn(function RedisFake(...args: unknown[]) { h.args.push(args); return { on: vi.fn() } })
  return { default: Redis, Redis }
})
describe('dbg', () => {
  afterEach(() => { vi.restoreAllMocks() })
  it('a', async () => {
    process.env.REDIS_URL='redis://x'
    vi.resetModules()
    const m = await import('@/lib/redis/client')
    m.getRedisClient()
    console.log('len1', h.args.length)
  })
  it('b', async () => {
    vi.resetModules()
    const m = await import('@/lib/redis/client')
    m.getRedisClient()
    console.log('len2', h.args.length)
  })
})
