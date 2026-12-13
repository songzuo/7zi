'use strict'

const { test, describe } = require('node:test')
const assert = require('node:assert/strict')

// 两个服务各有一份 logger 副本且须行为一致；此处以 websocket-service 为准
// 加载，workflow-service 副本由同一生成说明维护（见巡检报告）。
const { createLogger, formatData } = require('../src/lib/logger')

function capture(fn) {
  const calls = { log: [], warn: [], error: [] }
  const orig = { log: console.log, warn: console.warn, error: console.error }
  console.log = (...a) => calls.log.push(a.join(' '))
  console.warn = (...a) => calls.warn.push(a.join(' '))
  console.error = (...a) => calls.error.push(a.join(' '))
  try { fn() } finally {
    console.log = orig.log; console.warn = orig.warn; console.error = orig.error
  }
  return calls
}

describe('logger (shared)', () => {
  test('info 输出带级别与 ISO 时间戳前缀', () => {
    const c = capture(() => createLogger('info').info('hello'))
    assert.equal(c.log.length, 1)
    assert.match(c.log[0], /^\[INFO\] \d{4}-\d{2}-\d{2}T.* hello$/)
  })

  test('debug 仅在 LOG_LEVEL=debug 时输出', () => {
    assert.equal(capture(() => createLogger('info').debug('x')).log.length, 0)
    assert.equal(capture(() => createLogger('debug').debug('x')).log.length, 1)
  })

  test('warn/error 不受级别门控', () => {
    const c = capture(() => { const l = createLogger('warn'); l.info('x'); l.warn('y'); l.error('z') })
    assert.equal(c.log.length, 0)
    assert.equal(c.warn.length, 1)
    assert.equal(c.error.length, 1)
  })

  test('data 为 null/undefined 不抛错（修复 Object.keys(null) 崩溃）', () => {
    const c = capture(() => {
      const l = createLogger('info')
      l.info('a', null); l.info('b', undefined); l.error('c', null)
    })
    assert.equal(c.log.length, 2)
    assert.equal(c.error.length, 1)
  })

  test('循环引用 data 降级输出标记而非抛错', () => {
    const circ = {}; circ.self = circ
    const c = capture(() => createLogger('info').info('circ', circ))
    assert.equal(c.log.length, 1)
    assert.match(c.log[0], /\[unserializable payload\]/)
  })

  test('formatData: 空对象/空数组为空串，非空走 JSON，字符串原样', () => {
    assert.equal(formatData({}), '')
    assert.equal(formatData([]), '')
    assert.equal(formatData('plain'), 'plain')
    assert.match(formatData({ a: 1 }), /"a": 1/)
  })
})
