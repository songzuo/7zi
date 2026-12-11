// @ts-nocheck - T557 新增：utils 工具函数覆盖（正常/边界/异常）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateMessageId,
  createWebSocketMessage,
  isMessageType,
  isValidWebSocketMessage,
  parseWebSocketMessage,
} from '../utils'

describe('utils.generateMessageId', () => {
  it('正常：返回时间戳-随机串格式', () => {
    const id = generateMessageId()
    expect(id).toMatch(/^\d+-[a-z0-9]+$/)
  })

  it('正常：连续调用产生不同 ID', () => {
    const ids = new Set(Array.from({ length: 20 }, () => generateMessageId()))
    expect(ids.size).toBe(20)
  })

  it('边界：fake timers 下时间戳部分等于当前时间', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T00:00:00.000Z'))
    const id = generateMessageId()
    expect(id.split('-')[0]).toBe(String(new Date('2026-12-09T00:00:00.000Z').getTime()))
    vi.useRealTimers()
  })
})

describe('utils.createWebSocketMessage', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('正常：携带 type/payload 并生成 id 与 ISO timestamp', () => {
    vi.setSystemTime(new Date('2026-12-09T08:00:00.000Z'))
    const msg = createWebSocketMessage<{ x: number }>('task:assigned', { x: 1 })
    expect(msg.type).toBe('task:assigned')
    expect(msg.payload).toEqual({ x: 1 })
    expect(msg.id).toMatch(/^\d+-[a-z0-9]+$/)
    expect(msg.timestamp).toBe('2026-12-09T08:00:00.000Z')
  })

  it('边界：payload 省略时为 undefined', () => {
    const msg = createWebSocketMessage('ping')
    expect(msg.payload).toBeUndefined()
  })

  it('边界：空字符串 type 原样保留', () => {
    expect(createWebSocketMessage('').type).toBe('')
  })

  it('异常：payload 为 null 时不抛错', () => {
    expect(() => createWebSocketMessage('t', null)).not.toThrow()
    expect(createWebSocketMessage('t', null).payload).toBeNull()
  })
})

describe('utils.isMessageType', () => {
  const base = { type: 'a', id: '1', timestamp: '2026-12-09T00:00:00.000Z' }

  it('正常：type 匹配返回 true', () => {
    expect(isMessageType(base, 'a')).toBe(true)
  })

  it('边界：type 不匹配返回 false', () => {
    expect(isMessageType(base, 'b')).toBe(false)
  })

  it('边界：大小写敏感', () => {
    expect(isMessageType(base, 'A')).toBe(false)
  })
})

describe('utils.isValidWebSocketMessage', () => {
  const ok = { type: 'x', id: '1', timestamp: '2026-12-09T00:00:00.000Z' }

  it('正常：三字段均为字符串', () => {
    expect(isValidWebSocketMessage(ok)).toBe(true)
  })

  it('边界：payload 缺失仍合法', () => {
    expect(isValidWebSocketMessage({ ...ok })).toBe(true)
  })

  it.each([null, undefined, 42, 'str', true])('异常：非对象输入 %s 返回 false', v => {
    expect(isValidWebSocketMessage(v)).toBe(false)
  })

  it.each(['type', 'id', 'timestamp'])('异常：缺字段 %s 返回 false', field => {
    const m: Record<string, unknown> = { ...ok }
    delete m[field]
    expect(isValidWebSocketMessage(m)).toBe(false)
  })

  it('异常：字段为非字符串返回 false', () => {
    expect(isValidWebSocketMessage({ ...ok, id: 123 })).toBe(false)
    expect(isValidWebSocketMessage({ ...ok, timestamp: null })).toBe(false)
  })

  it('边界：数组对象（缺三字段）返回 false', () => {
    expect(isValidWebSocketMessage([1, 2, 3])).toBe(false)
  })
})

describe('utils.parseWebSocketMessage', () => {
  it('正常：合法 JSON 解析回消息', () => {
    const json = JSON.stringify({ type: 't', id: '9', timestamp: '2026-12-09T00:00:00.000Z', payload: { a: 1 } })
    const parsed = parseWebSocketMessage(json)
    expect(parsed?.type).toBe('t')
    expect(parsed?.id).toBe('9')
    expect(parsed?.payload).toEqual({ a: 1 })
  })

  it('异常：非法 JSON 返回 null 而非抛错', () => {
    expect(parseWebSocketMessage('{bad json')).toBeNull()
    expect(parseWebSocketMessage('')).toBeNull()
  })

  it('异常：JSON 合法但字段缺失返回 null', () => {
    expect(parseWebSocketMessage(JSON.stringify({ foo: 1 }))).toBeNull()
  })

  it('异常：JSON 为字面量标量返回 null', () => {
    expect(parseWebSocketMessage('42')).toBeNull()
    expect(parseWebSocketMessage('null')).toBeNull()
    expect(parseWebSocketMessage('"str"')).toBeNull()
  })

  it('边界：payload 数组原样保留', () => {
    const json = JSON.stringify({ type: 't', id: '1', timestamp: 'ts', payload: [1, 2] })
    expect(parseWebSocketMessage(json)?.payload).toEqual([1, 2])
  })
})
