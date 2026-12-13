/**
 * MemoryAdapter 深层行为测试
 *
 * 覆盖 src/lib/rate-limiting-gateway/storage/memory-adapter.ts：
 * - 基础 KV / TTL / 过期清理
 * - 有序集合（ZADD / ZCARD / ZRANGE / ZREMRANGEBYSCORE）
 * - 哈希（HSET / HGET）与 pipeline 大小写命令
 * - eval() 内置 Lua 脚本的 JS 等价实现（token-bucket:* / sliding-window:*）
 * - getStats / clear / destroy / getMemoryAdapter 单例
 *
 * 时间相关一律用 vitest fake timers，不做真实 sleep。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MemoryAdapter, getMemoryAdapter } from '../storage/memory-adapter'

const TOKEN_BUCKET_CHECK = `
-- @script token-bucket:check
return 1
`

const TOKEN_BUCKET_CONSUME = `
-- @script token-bucket:consume
return 1
`

const TOKEN_BUCKET_ADD = `
      -- @script token-bucket:add-tokens
return 1
`

const SLIDING_WINDOW_CHECK = `
-- @script sliding-window:check
return 1
`

const SLIDING_WINDOW_STATUS = `
-- @script sliding-window:status
return 1
`

describe('MemoryAdapter - 基础操作', () => {
  let storage: MemoryAdapter

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    storage = new MemoryAdapter(0) // 关闭后台清理定时器，避免 fake timer 干扰
  })

  afterEach(() => {
    storage.destroy()
    vi.useRealTimers()
  })

  it('set/get 往返，缺失键返回 null', async () => {
    await storage.set('k', 'v')
    expect(await storage.get('k')).toBe('v')
    expect(await storage.get('missing')).toBeNull()
  })

  it('delete 返回是否曾存在，并清除值与过期信息', async () => {
    await storage.set('k', 'v', 10)
    expect(await storage.delete('k')).toBe(true)
    expect(await storage.get('k')).toBeNull()
    expect(await storage.delete('k')).toBe(false)
  })

  it('increment 从 0 起累加', async () => {
    expect(await storage.increment('c')).toBe(1)
    expect(await storage.increment('c')).toBe(2)
  })

  it('increment 遇到非数字旧值会产生 NaN（已知实现缺陷，见报告遗留项）', async () => {
    await storage.set('bad', 'not-a-number')
    expect(Number.isNaN(await storage.increment('bad'))).toBe(true)
  })

  it('TTL 到期后 get 返回 null（过期即删除）', async () => {
    await storage.set('t', 'v', 10) // 10 秒
    expect(await storage.get('t')).toBe('v')
    vi.advanceTimersByTime(9000)
    expect(await storage.get('t')).toBe('v')
    vi.advanceTimersByTime(2000)
    expect(await storage.get('t')).toBeNull()
  })

  it('set 不带 ttl 会覆盖掉原先的过期时间', async () => {
    await storage.set('t', 'v', 10)
    await storage.set('t', 'v2')
    vi.advanceTimersByTime(20000)
    expect(await storage.get('t')).toBe('v2')
  })

  it('getType 恒为 memory，isConnected 恒为 true', async () => {
    expect(storage.getType()).toBe('memory')
    expect(await storage.isConnected()).toBe(true)
  })
})

describe('MemoryAdapter - 有序集合', () => {
  let storage: MemoryAdapter

  beforeEach(() => {
    storage = new MemoryAdapter(0)
  })

  afterEach(() => {
    storage.destroy()
  })

  it('zadd 新增返回 1，同 member 更新分数返回 0', async () => {
    expect(await storage.zadd('z', 1, 'a')).toBe(1)
    expect(await storage.zadd('z', 5, 'a')).toBe(0)
    expect(await storage.zcard('z')).toBe(1)
  })

  it('zcard 对不存在的键返回 0', async () => {
    expect(await storage.zcard('nope')).toBe(0)
  })

  it('zrange 按分数升序返回 member', async () => {
    await storage.zadd('z', 30, 'c')
    await storage.zadd('z', 10, 'a')
    await storage.zadd('z', 20, 'b')
    expect(await storage.zrange('z', 0, -1)).toEqual(['a', 'b', 'c'])
  })

  it('zrange withScores 返回 member/score 交替数组', async () => {
    await storage.zadd('z', 10, 'a')
    await storage.zadd('z', 20, 'b')
    expect(await storage.zrange('z', 0, -1, true)).toEqual(['a', '10', 'b', '20'])
  })

  it('zrange 支持负数索引并对越界做钳制', async () => {
    await storage.zadd('z', 10, 'a')
    await storage.zadd('z', 20, 'b')
    await storage.zadd('z', 30, 'c')
    expect(await storage.zrange('z', -2, -1)).toEqual(['b', 'c'])
    expect(await storage.zrange('z', 0, 99)).toEqual(['a', 'b', 'c'])
    expect(await storage.zrange('z', 5, 9)).toEqual([])
  })

  it('zremrangebyscore 删除区间内元素并返回删除数', async () => {
    await storage.zadd('z', 10, 'a')
    await storage.zadd('z', 20, 'b')
    await storage.zadd('z', 30, 'c')
    expect(await storage.zremrangebyscore('z', 15, 25)).toBe(1)
    expect(await storage.zcard('z')).toBe(2)
  })

  it('zremrangebyscore 对不存在的键返回 0', async () => {
    expect(await storage.zremrangebyscore('nope', 0, 10)).toBe(0)
  })
})

describe('MemoryAdapter - 哈希与 pipeline', () => {
  let storage: MemoryAdapter

  beforeEach(() => {
    storage = new MemoryAdapter(0)
  })

  afterEach(() => {
    storage.destroy()
  })

  it('hset/hget 往返，hset 覆盖已有字段返回 0', async () => {
    expect(await storage.hset('h', 'tokens', 5)).toBe(1)
    expect(await storage.hget('h', 'tokens')).toBe('5')
    expect(await storage.hset('h', 'tokens', 7)).toBe(0)
    expect(await storage.hget('h', 'tokens')).toBe('7')
  })

  it('hget 对缺失键/缺失字段返回 null', async () => {
    expect(await storage.hget('nope', 'tokens')).toBeNull()
    await storage.hset('h', 'tokens', 1)
    expect(await storage.hget('h', 'missing')).toBeNull()
  })

  it('hset 遇到非 JSON 的旧值会重置为干净对象', async () => {
    await storage.set('h', 'not-json')
    expect(await storage.hget('h', 'tokens')).toBeNull()
    await storage.hset('h', 'tokens', 3)
    expect(await storage.hget('h', 'tokens')).toBe('3')
  })

  it('pipeline 支持大写命令名（Redis 风格 HGET/HSET）', async () => {
    const results = await storage.pipeline([
      { command: 'HSET', args: ['h', 'tokens', 42] },
      { command: 'HGET', args: ['h', 'tokens'] }
    ])
    expect(results[0]).toBe(1)
    expect(results[1]).toBe('42')
  })

  it('pipeline 忽略不存在的命令，其余命令照常执行', async () => {
    const results = await storage.pipeline([
      { command: 'NOSUCHCOMMAND', args: ['x'] },
      { command: 'INCREMENT', args: ['n'] }
    ])
    // 未知命令不产生结果项（实现直接跳过）
    expect(results).toHaveLength(1)
    expect(results[0]).toBe(1)
  })

  it('pipeline 中 GET/DELETE 等基础命令可用', async () => {
    await storage.set('p', 'v')
    const results = await storage.pipeline([
      { command: 'GET', args: ['p'] },
      { command: 'DELETE', args: ['p'] }
    ])
    expect(results[0]).toBe('v')
    expect(results[1]).toBe(true)
  })
})

describe('MemoryAdapter - eval 内置脚本等价实现', () => {
  let storage: MemoryAdapter
  const now = 1_700_000_000_000

  // storage.eval 的契约返回 Promise<unknown>（Lua 脚本返回形态随脚本而异），
  // 但 MemoryAdapter 的内置脚本一律返回数字数组，这里窄化后再断言下标。
  async function evalNums(
    script: string,
    keys: string[],
    args: (string | number)[]
  ): Promise<number[]> {
    return (await storage.eval(script, keys, args)) as number[]
  }

  beforeEach(() => {
    storage = new MemoryAdapter(0)
  })

  afterEach(() => {
    storage.destroy()
  })

  it('未知脚本（含无标识脚本）必须抛错，不能猜语义', async () => {
    await expect(storage.eval('return 1', [], [])).rejects.toThrow(/unknown or unsupported/i)
    await expect(storage.eval('-- @script mystery:thing\nreturn 1', [], [])).rejects.toThrow(
      /mystery:thing/
    )
  })

  it('token-bucket:check 消耗令牌直到桶空，并给出 resetTime', async () => {
    const args = [now, 2, 1, 60] // capacity=2, refillRate=1/s

    const first = await evalNums(TOKEN_BUCKET_CHECK, ['tb'], args)
    expect(first).toEqual([1, 1, now])

    const second = await evalNums(TOKEN_BUCKET_CHECK, ['tb'], args)
    expect(second[0]).toBe(1)
    expect(second[1]).toBe(0) // 令牌耗尽
    expect(second[2]).toBe(now + 1000) // 1 秒后补 1 个令牌

    const third = await evalNums(TOKEN_BUCKET_CHECK, ['tb'], args)
    expect(third[0]).toBe(0) // 桶已空，拒绝
    expect(third[2]).toBe(now + 1000) // 1 秒后补 1 个令牌
  })

  it('token-bucket:check 会按经过时间补充令牌', async () => {
    const args = [now, 2, 1, 60]
    await evalNums(TOKEN_BUCKET_CHECK, ['tb2'], args)
    await evalNums(TOKEN_BUCKET_CHECK, ['tb2'], args) // 桶空

    const later = await evalNums(TOKEN_BUCKET_CHECK, ['tb2'], [now + 1000, 2, 1, 60])
    expect(later[0]).toBe(1) // 1 秒后恢复 1 个令牌
  })

  it('token-bucket:consume 批量消耗，数量不足时拒绝', async () => {
    const args = [3, now, 5, 1, 60] // 需要 3 个，容量 5
    const ok = await evalNums(TOKEN_BUCKET_CONSUME, ['tb3'], args)
    expect(ok[0]).toBe(1)

    const tooMany = await evalNums(TOKEN_BUCKET_CONSUME, ['tb3'], [10, now, 5, 1, 60])
    expect(tooMany[0]).toBe(0)
  })

  it('token-bucket:add-tokens 增加令牌且不超过上限', async () => {
    // 容量 5 的桶首次 check 后剩 4 个令牌
    await evalNums(TOKEN_BUCKET_CHECK, ['tb4'], [now, 5, 1, 60])
    const added = await evalNums(TOKEN_BUCKET_ADD, ['tb4'], [3, 5])
    expect(added).toBe(5) // 4 + 3 → 但受上限 5 约束

    const capped = await evalNums(TOKEN_BUCKET_ADD, ['tb4'], [100, 5])
    expect(capped).toBe(5)
  })

  it('sliding-window:check 在窗口内计数并超过 limit 后拒绝', async () => {
    const args = [now, 60000, 2, 60] // window=60s, limit=2

    const first = await evalNums(SLIDING_WINDOW_CHECK, ['sw'], args)
    expect(first[0]).toBe(1)
    expect(first[1]).toBe(0)

    const second = await evalNums(SLIDING_WINDOW_CHECK, ['sw'], args)
    expect(second[0]).toBe(1)
    expect(second[1]).toBe(1)

    const third = await evalNums(SLIDING_WINDOW_CHECK, ['sw'], args)
    expect(third[0]).toBe(0)
    expect(third[1]).toBe(2)
  })

  it('sliding-window:check 会剔除窗口外的旧记录', async () => {
    const args = [now, 60000, 2, 60]
    await evalNums(SLIDING_WINDOW_CHECK, ['sw2'], args)
    await evalNums(SLIDING_WINDOW_CHECK, ['sw2'], args)

    // 61 秒后，旧记录已滑出窗口
    const later = await evalNums(SLIDING_WINDOW_CHECK, ['sw2'], [now + 61000, 60000, 2, 60])
    expect(later[0]).toBe(1)
    expect(later[1]).toBe(0)
  })

  it('sliding-window:status 返回窗口内计数与 resetTime', async () => {
    await evalNums(SLIDING_WINDOW_CHECK, ['sw3'], [now, 60000, 5, 60])
    const status = await evalNums(SLIDING_WINDOW_STATUS, ['sw3'], [now, 60000])
    expect(status[0]).toBe(1)
    expect(status[1]).toBe(now + 60000)
  })

  it('sliding-window:status 对空窗口返回 0 计数', async () => {
    const status = await evalNums(SLIDING_WINDOW_STATUS, ['empty'], [now, 60000])
    expect(status[0]).toBe(0)
  })
})

describe('MemoryAdapter - 生命周期与统计', () => {
  it('getStats 汇报键数、有序集合数与内存估算', async () => {
    const storage = new MemoryAdapter(0)
    await storage.set('a', '12345')
    await storage.zadd('z', 1, 'm')

    const stats = storage.getStats()
    expect(stats.keys).toBe(1)
    expect(stats.sortedSets).toBe(1)
    expect(stats.memoryUsage).toBeGreaterThan(0)
    storage.destroy()
  })

  it('clear 清空所有数据', async () => {
    const storage = new MemoryAdapter(0)
    await storage.set('a', '1')
    await storage.zadd('z', 1, 'm')
    storage.clear()

    expect(storage.getStats().keys).toBe(0)
    expect(storage.getStats().sortedSets).toBe(0)
    expect(await storage.get('a')).toBeNull()
    storage.destroy()
  })

  it('destroy 停止清理定时器并清空数据', async () => {
    const storage = new MemoryAdapter(50)
    await storage.set('a', '1')
    storage.destroy()
    expect(storage.getStats().keys).toBe(0)
  })

  it('带间隔构造时后台定时器会清理过期键', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const storage = new MemoryAdapter(1000)
    await storage.set('expiring', 'v', 1)
    vi.advanceTimersByTime(3000)
    expect(storage.getStats().keys).toBe(0)
    storage.destroy()
    vi.useRealTimers()
  })

  it('getMemoryAdapter 返回单例（复用同一实例）', () => {
    const a = getMemoryAdapter(0)
    const b = getMemoryAdapter(0)
    expect(a).toBe(b)
    a.destroy()
  })
})
