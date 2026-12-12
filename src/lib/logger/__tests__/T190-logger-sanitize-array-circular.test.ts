/**
 * @fileoverview R190-D logger sanitize 回归直测
 * - 数组字段必须保持数组形态（此前被压成 {0:..,1:..} 对象），且数组内
 *   敏感字段对象仍被脱敏；
 * - 循环引用不再 RangeError 崩溃日志系统，命中处以 [Circular] 占位。
 * 写法与既有 logger-coverage-t709 一致：importActual 拿新单例 + updateConfig
 * 开 enableConsole + 桩 console.info（info 级别参数为 (prefix, message, data)）。
 */
import { writableEnv } from '@/lib/testing/env'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// process.env.NODE_ENV is declared readonly by next-env.d.ts; the test needs to
// flip it between cases, so go through a writable view of process.env.
const env = writableEnv()

type Actual = typeof import('../index')

let actual: Actual
let origEnv: string | undefined

function captureInfo(run: () => void): Record<string, unknown> {
  const spy = actual.logger && vi.spyOn(console, 'info').mockImplementation(() => {})
  try {
    run()
  } finally {
    const data = ((spy.mock.calls[0]?.[2] ?? {}) as Record<string, unknown>) ?? {}
    spy.mockRestore()
    return data
  }
}

describe('R190-D logger sanitize: arrays & circular refs', () => {
  beforeEach(async () => {
    origEnv = process.env.NODE_ENV
    env.NODE_ENV = 'development'
    actual = await vi.importActual<Actual>('../index')
    actual.logger.clearContext()
    actual.logger.updateConfig({
      minLevel: 'debug',
      enableConsole: true,
      enableSentry: false,
      enableRemote: false,
    })
  })

  afterEach(() => {
    env.NODE_ENV = origEnv
    actual.logger.updateConfig({ enableConsole: false })
    vi.restoreAllMocks()
  })

  it('keeps array fields as arrays and redacts sensitive keys inside', () => {
    const data = captureInfo(() =>
      actual.logger.info('x', {
        items: [{ password: 'pwned', id: 1 }],
        tags: ['a', 'b'],
      } as unknown as Record<string, unknown>)
    )
    expect(Array.isArray(data.items)).toBe(true)
    expect(data.items).toEqual([{ password: '[REDACTED]', id: 1 }])
    expect(Array.isArray(data.tags)).toBe(true)
    expect(data.tags).toEqual(['a', 'b'])
  })

  it('does not crash on circular references', () => {
    const circular: Record<string, unknown> = { a: 1 }
    circular.self = circular
    circular.list = [circular]
    let data: Record<string, unknown> = {}
    expect(() => {
      data = captureInfo(() => actual.logger.info('circ', circular))
    }).not.toThrow()
    expect(data.a).toBe(1)
    expect(data.self).toEqual({ _circular: '[Circular]' })
    expect(data.list).toEqual([{ _circular: '[Circular]' }])
  })

  it('preserves Date values untouched', () => {
    const d = new Date('2026-12-12T00:00:00.000Z')
    const data = captureInfo(() =>
      actual.logger.info('d', { at: d } as unknown as Record<string, unknown>)
    )
    expect(data.at).toBe(d)
  })
})
