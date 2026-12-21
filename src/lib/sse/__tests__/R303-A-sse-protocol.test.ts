/**
 * R303-A：SSE 协议解析正确性（WHATWG SSE 规范对齐）
 *
 * 覆盖 5 个真实缺陷：
 * 1. `parseSSEMessage` 用 `split(': ', 2)` 导致含 `": "` 的 JSON 被截断；
 * 2. 多行 `data:` 被「后行覆盖先行」，规范要求用 `\n` 拼接；
 * 3. 注释行（以 `:` 开头）未显式跳过；
 * 4. 「无 data」判定用值的真值，`data: 0` / `data: false` 被误判为 null；
 * 5. `formatSSEEvent` 对含真换行的裸字符串会破坏帧结构。
 *
 * 外加回归：`getSSEHeaders` / `isValidSSEConnection` / `getClientIP` 行为不受影响。
 */
import { describe, it, expect } from 'vitest'
import {
  formatSSEEvent,
  parseSSEMessage,
  getSSEHeaders,
  isValidSSEConnection,
  getClientIP,
} from '@/lib/sse/utils'

function reqWith(headers: Record<string, string>): Request {
  return new Request('http://localhost/api/stream', { headers })
}

describe('R303-A 缺陷 1：字段切分按第一个冒号 + 恰好一个前导空格', () => {
  it('JSON 中含 ": " 的 data 不再被截断', () => {
    const parsed = parseSSEMessage('data: {"a": 1, "b": 2}\n\n')
    expect(parsed?.data).toEqual({ a: 1, b: 2 })
  })

  it('data 中含多个 ": " 仍完整保留', () => {
    const parsed = parseSSEMessage('data: {"msg": "a: b: c"}\n\n')
    expect(parsed?.data).toEqual({ msg: 'a: b: c' })
  })

  it('值侧只去掉恰好一个前导空格（双空格保留一个）', () => {
    const parsed = parseSSEMessage('data:  padded\n\n')
    expect(parsed?.data).toBe(' padded')
  })

  it('值侧无前导空格时原样保留', () => {
    const parsed = parseSSEMessage('data:tight\n\n')
    expect(parsed?.data).toBe('tight')
  })

  it('event/id 字段同样按第一个冒号切分（值内含冒号不丢）', () => {
    const parsed = parseSSEMessage('event: ns:update\nid: a:b\ndata: 1\n\n')
    expect(parsed?.event).toBe('ns:update')
    expect(parsed?.id).toBe('a:b')
    expect(parsed?.data).toBe(1)
  })
})

describe('R303-A 缺陷 2：多行 data 按规范用 \\n 拼接', () => {
  it('多行 data 拼接为一行文本（不再后行覆盖先行）', () => {
    const parsed = parseSSEMessage('data: {"a":1}\ndata: {"b":2}\n\n')
    expect(parsed?.data).toBe('{"a":1}\n{"b":2}')
  })

  it('多行纯文本 data 以 \\n 拼接', () => {
    const parsed = parseSSEMessage('data: line1\ndata: line2\ndata: line3\n\n')
    expect(parsed?.data).toBe('line1\nline2\nline3')
  })

  it('多行拼接后整体是合法 JSON 时按 JSON 解析', () => {
    const parsed = parseSSEMessage('data: {"a":\ndata: 1}\n\n')
    expect(parsed?.data).toEqual({ a: 1 })
  })
})

describe('R303-A 缺陷 3：显式跳过注释行', () => {
  it('以冒号开头的注释行被跳过，不产生字段', () => {
    const parsed = parseSSEMessage(': keep-alive\ndata: {"ok":true}\n\n')
    expect(parsed).toEqual({ data: { ok: true } })
  })

  it('注释行后跟双空格 / 无空格形态同样被跳过', () => {
    expect(parseSSEMessage(':  keep-alive\ndata: 1\n\n')?.data).toBe(1)
    expect(parseSSEMessage(':x\ndata: 1\n\n')?.data).toBe(1)
  })

  it('只有注释行没有 data 时返回 null', () => {
    expect(parseSSEMessage(': keep-alive\n\n')).toBeNull()
  })
})

describe('R303-A 缺陷 4：「无 data」按字段存在性判定而非值的真值', () => {
  it('data: 0 被识别为消息而不是 null', () => {
    const parsed = parseSSEMessage('data: 0\n\n')
    expect(parsed).not.toBeNull()
    expect(parsed?.data).toBe(0)
  })

  it('data: false 被识别为消息而不是 null', () => {
    const parsed = parseSSEMessage('data: false\n\n')
    expect(parsed).not.toBeNull()
    expect(parsed?.data).toBe(false)
  })

  it('data: "" （空字符串）被识别为消息而不是 null', () => {
    const parsed = parseSSEMessage('data: \n\n')
    expect(parsed).not.toBeNull()
    expect(parsed?.data).toBe('')
  })

  it('data: null 仍是消息（data 字段存在）', () => {
    const parsed = parseSSEMessage('data: null\n\n')
    expect(parsed).not.toBeNull()
    expect(parsed?.data).toBeNull()
  })

  it('完全没有 data 字段时返回 null', () => {
    expect(parseSSEMessage('event: ping\nid: 7\n\n')).toBeNull()
    expect(parseSSEMessage('')).toBeNull()
  })
})

describe('R303-A 缺陷 5：formatSSEEvent 多行裸字符串逐行加 data 前缀', () => {
  it('含真换行的裸字符串被拆成多行 data 字段', () => {
    expect(formatSSEEvent('a\nb')).toBe('data: a\ndata: b\n\n')
  })

  it('多行裸字符串可被 parseSSEMessage 还原为原始多行文本', () => {
    const parsed = parseSSEMessage(formatSSEEvent('a\nb'))
    expect(parsed?.data).toBe('a\nb')
  })

  it('对象（含换行的字符串字段）走 JSON.stringify 仍是单行，行为不变', () => {
    expect(formatSSEEvent({ t: 'a\nb' })).toBe('data: {"t":"a\\nb"}\n\n')
  })

  it('单行字符串仍走 JSON.stringify（引号包裹），行为不变', () => {
    expect(formatSSEEvent('hi')).toBe('data: "hi"\n\n')
  })

  it('多行字符串 + event + id 时字段顺序仍是 id / event / data', () => {
    const ev = formatSSEEvent('a\nb', 'upd', '7')
    expect(ev).toBe('id: 7\nevent: upd\ndata: a\ndata: b\n\n')
  })
})

describe('R303-A 回归：其它 utils 行为不受影响', () => {
  it('getSSEHeaders 仍为四键且含 no-cache 与禁缓冲', () => {
    const h = getSSEHeaders()
    expect(Object.keys(h)).toHaveLength(4)
    expect(h['Cache-Control']).toContain('no-cache')
    expect(h['X-Accel-Buffering']).toBe('no')
  })

  it('isValidSSEConnection 大小写不敏感命中 text/event-stream', () => {
    expect(isValidSSEConnection(reqWith({ Accept: 'TEXT/EVENT-STREAM' }))).toBe(true)
    expect(isValidSSEConnection(reqWith({ Accept: 'application/json' }))).toBe(false)
    expect(isValidSSEConnection(reqWith({}))).toBe(false)
  })

  it('getClientIP 取 x-forwarded-for 首个 IP，回落 x-real-ip，皆无为 null', () => {
    expect(getClientIP(reqWith({ 'X-Forwarded-For': '203.0.113.5, 10.0.0.1' }))).toBe('203.0.113.5')
    expect(getClientIP(reqWith({ 'X-Real-IP': '198.51.100.7' }))).toBe('198.51.100.7')
    expect(getClientIP(reqWith({}))).toBeNull()
  })

  it('round-trip：format -> parse 还原 event/id/嵌套 data', () => {
    const parsed = parseSSEMessage(formatSSEEvent({ deep: { n: [1, 2] } }, 'evt', '99'))
    expect(parsed).toEqual({ event: 'evt', id: '99', data: { deep: { n: [1, 2] } } })
  })
})
