/**
 * Idempotency Key Middleware Tests（R288-B 重写）
 *
 * 覆盖：
 * 1. 无幂等键 / 空串 → 直接透传，不缓存
 * 2. 首次带 key → 执行 handler 并缓存；同 key 二次 → 重放（Idempotent-Replay: true）
 * 3. key 作用域 = 方法 + 路径（同 key 不同方法/路径 → 不同条目）
 * 4. TTL 过期 → 重新执行 handler
 * 5. maxEntries 超限 → LRU 淘汰
 * 6. keyGenerator / headerName / onError / cache 注入
 * 7. handler 抛错 → 不写缓存、错误重抛、onError 被调用
 * 8. 5xx 响应不缓存；4xx（404）保留状态码重放
 * 9. 重放响应体与首次一致（含多字节字符）
 */

import { describe, it, expect, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

import {
  withIdempotencyKey,
  type IdempotencyKeyEntry,
} from '../with-idempotency-key'

// -----------------------------------------------------
// 辅助
// -----------------------------------------------------

function makeReq(
  url = 'http://localhost/api/orders',
  method = 'POST',
  headers: Record<string, string> = {}
): NextRequest {
  return new NextRequest(url, { method, headers: new Headers(headers) })
}

function makeHandler(status = 201, body?: string) {
  const handler = vi.fn(async () => {
    const payload = body ?? `{"attempt":${handler.mock.calls.length + 1}}`
    return new NextResponse(payload, {
      status,
      headers: { 'content-type': 'application/json' },
    })
  })
  return handler
}

/** 每个用例独立的中间件 + 独立缓存 */
function setup(options = {}) {
  const cache = new Map<string, IdempotencyKeyEntry>()
  const factory = withIdempotencyKey({ cache, ...options })
  return { cache, factory }
}

const KEY = { 'Idempotency-Key': 'test-key-1' }

// -----------------------------------------------------

describe('withIdempotencyKey — 无幂等键', () => {
  it('缺失 Idempotency-Key → 透传，不缓存', async () => {
    const { cache, factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    const res = await wrapped(makeReq())

    expect(res.status).toBe(201)
    expect(res.headers.get('Idempotent-Replay')).toBeNull()
    expect(handler).toHaveBeenCalledTimes(1)
    expect(cache.size).toBe(0)
  })

  it('空字符串 key → 视为无 key，透传', async () => {
    const { cache, factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    const res = await wrapped(makeReq(undefined, undefined, { 'Idempotency-Key': '   ' }))

    expect(handler).toHaveBeenCalledTimes(1)
    expect(cache.size).toBe(0)
  })

  it('连续两次无 key 请求 → handler 各执行一次', async () => {
    const { factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq())
    await wrapped(makeReq())

    expect(handler).toHaveBeenCalledTimes(2)
  })
})

describe('withIdempotencyKey — 命中与重放', () => {
  it('同 key 两次请求 → handler 只执行 1 次，第二次重放', async () => {
    const { factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    const res1 = await wrapped(makeReq(undefined, undefined, KEY))
    const res2 = await wrapped(makeReq(undefined, undefined, KEY))

    expect(handler).toHaveBeenCalledTimes(1)
    expect(res1.headers.get('Idempotent-Replay')).toBeNull()
    expect(res2.headers.get('Idempotent-Replay')).toBe('true')
    expect(res2.status).toBe(res1.status)
  })

  it('重放响应体与首次一致（含多字节字符）', async () => {
    const { factory } = setup({ ttlMs: 60_000 })
    const payload = '{"msg":"创建成功 🎉 中文内容"}'
    const handler = makeHandler(201, payload)
    const wrapped = factory(handler)

    const res1 = await wrapped(makeReq(undefined, undefined, KEY))
    const res2 = await wrapped(makeReq(undefined, undefined, KEY))

    expect(await res1.text()).toBe(payload)
    expect(await res2.text()).toBe(payload)
    expect(res2.headers.get('content-type')).toBe('application/json')
  })

  it('同 key 但路径不同 → 不同条目，handler 执行 2 次', async () => {
    const { factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq('http://localhost/api/a', undefined, KEY))
    await wrapped(makeReq('http://localhost/api/b', undefined, KEY))

    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('同 key 但方法不同 → 不同条目', async () => {
    const { factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, 'POST', KEY))
    await wrapped(makeReq(undefined, 'PUT', KEY))

    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('不同 key 不串扰', async () => {
    const { factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, { 'Idempotency-Key': 'k1' }))
    await wrapped(makeReq(undefined, undefined, { 'Idempotency-Key': 'k2' }))

    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('重放保留 404 状态码', async () => {
    const { factory } = setup()
    const handler = makeHandler(404, '{"error":"not found"}')
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, KEY))
    const res2 = await wrapped(makeReq(undefined, undefined, KEY))

    expect(res2.status).toBe(404)
    expect(res2.headers.get('Idempotent-Replay')).toBe('true')
    expect(handler).toHaveBeenCalledTimes(1)
  })
})

describe('withIdempotencyKey — TTL 与 LRU', () => {
  it('TTL 过期后同 key → 重新执行 handler', async () => {
    const { factory } = setup({ ttlMs: 10 })
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, KEY))
    await new Promise(r => setTimeout(r, 30)) // 超过 10ms TTL
    const res2 = await wrapped(makeReq(undefined, undefined, KEY))

    expect(handler).toHaveBeenCalledTimes(2)
    expect(res2.headers.get('Idempotent-Replay')).toBeNull()
  })

  it('maxEntries=1 时 LRU 淘汰最旧条目', async () => {
    const { factory } = setup({ maxEntries: 1 })
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, { 'Idempotency-Key': 'k1' }))
    await wrapped(makeReq(undefined, undefined, { 'Idempotency-Key': 'k2' })) // k1 被淘汰
    const res = await wrapped(makeReq(undefined, undefined, { 'Idempotency-Key': 'k1' }))

    expect(handler).toHaveBeenCalledTimes(3) // k1 重新执行
    expect(res.headers.get('Idempotent-Replay')).toBeNull()
  })
})

describe('withIdempotencyKey — 选项', () => {
  it('自定义 headerName 生效', async () => {
    const { factory } = setup({ headerName: 'X-Request-Token' })
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, { 'X-Request-Token': 'abc' }))
    const res2 = await wrapped(makeReq(undefined, undefined, { 'X-Request-Token': 'abc' }))

    expect(handler).toHaveBeenCalledTimes(1)
    expect(res2.headers.get('Idempotent-Replay')).toBe('true')
  })

  it('请求头大小写不敏感（idempotency-key 小写）', async () => {
    const { factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, { 'idempotency-key': 'lower' }))
    const res2 = await wrapped(makeReq(undefined, undefined, { 'IDEMPOTENCY-KEY': 'lower' }))

    expect(handler).toHaveBeenCalledTimes(1)
    expect(res2.headers.get('Idempotent-Replay')).toBe('true')
  })

  it('keyGenerator 返回 null → 不参与幂等', async () => {
    const { cache, factory } = setup({ keyGenerator: () => null })
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq())
    await wrapped(makeReq())

    expect(handler).toHaveBeenCalledTimes(2)
    expect(cache.size).toBe(0)
  })

  it('keyGenerator 返回自定义 key → 正常幂等', async () => {
    const { factory } = setup({ keyGenerator: () => 'generated-key' })
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq())
    const res2 = await wrapped(makeReq())

    expect(handler).toHaveBeenCalledTimes(1)
    expect(res2.headers.get('Idempotent-Replay')).toBe('true')
  })

  it('注入的外部 cache Map 生效', async () => {
    const { cache, factory } = setup()
    const handler = makeHandler()
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, KEY))

    expect(cache.size).toBe(1)
    const [entry] = cache.values()
    expect(entry.key).toBe('test-key-1')
    expect(entry.method).toBe('POST')
    expect(entry.status).toBe(201)
  })
})

describe('withIdempotencyKey — 错误处理', () => {
  it('handler 抛错 → 错误重抛、onError 被调用、不写缓存', async () => {
    const onError = vi.fn()
    const { cache, factory } = setup({ onError })
    const boom = new Error('boom')
    const handler = vi.fn(async () => {
      throw boom
    })
    const wrapped = factory(handler)

    await expect(wrapped(makeReq(undefined, undefined, KEY))).rejects.toThrow('boom')

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(boom, expect.anything())
    expect(cache.size).toBe(0) // 出错不写缓存
  })

  it('抛错后同 key 请求会重新执行（未被缓存）', async () => {
    const { factory } = setup()
    let calls = 0
    const handler = vi.fn(async () => {
      calls++
      if (calls === 1) throw new Error('first fails')
      return new NextResponse('{"ok":true}', { status: 201 })
    })
    const wrapped = factory(handler)

    await expect(wrapped(makeReq(undefined, undefined, KEY))).rejects.toThrow('first fails')
    const res2 = await wrapped(makeReq(undefined, undefined, KEY))

    expect(handler).toHaveBeenCalledTimes(2)
    expect(res2.headers.get('Idempotent-Replay')).toBeNull()
  })

  it('5xx 响应不缓存', async () => {
    const { cache, factory } = setup()
    const handler = makeHandler(500, '{"error":"server"}')
    const wrapped = factory(handler)

    await wrapped(makeReq(undefined, undefined, KEY))
    await wrapped(makeReq(undefined, undefined, KEY))

    expect(handler).toHaveBeenCalledTimes(2) // 500 未缓存，第二次重新执行
    expect(cache.size).toBe(0)
  })
})
