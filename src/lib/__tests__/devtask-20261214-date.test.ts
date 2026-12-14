import { describe, it, expect } from 'vitest'
import { formatTimeAgo, formatDate, formatDateTime, isToday, isYesterday } from '../date'

const NOW = new Date(2026, 0, 15, 12, 0, 0) // local 2026-01-15 12:00
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('devtask-20261214 date utils', () => {
  it('formatTimeAgo: <1min and future => 刚刚', () => {
    expect(formatTimeAgo(ago(30_000), NOW)).toBe('刚刚')
    expect(formatTimeAgo(ago(-HOUR), NOW)).toBe('刚刚')
    expect(formatTimeAgo(NOW.toISOString(), NOW)).toBe('刚刚')
  })

  it('formatTimeAgo: minutes up to <2h', () => {
    expect(formatTimeAgo(ago(1 * MIN), NOW)).toBe('1分钟前')
    expect(formatTimeAgo(ago(119 * MIN), NOW)).toBe('119分钟前')
  })

  it('formatTimeAgo: exactly 120min switches to hours', () => {
    expect(formatTimeAgo(ago(120 * MIN), NOW)).toBe('2小时前')
    expect(formatTimeAgo(ago(23 * HOUR), NOW)).toBe('23小时前')
  })

  it('formatTimeAgo: 24h inclusive, 25h switches to days', () => {
    expect(formatTimeAgo(ago(24 * HOUR), NOW)).toBe('24小时前')
    expect(formatTimeAgo(ago(25 * HOUR), NOW)).toBe('1天前')
  })

  it('formatTimeAgo: 7 days inclusive, 8 days falls back to locale date', () => {
    expect(formatTimeAgo(ago(7 * DAY), NOW)).toBe('7天前')
    const old = ago(8 * DAY)
    expect(formatTimeAgo(old, NOW)).toBe(old.toLocaleDateString('zh-CN'))
  })

  it('formatTimeAgo: invalid date does not return 刚刚', () => {
    const r = formatTimeAgo('not-a-date', NOW)
    expect(r).not.toBe('刚刚')
    expect(r).toContain('Invalid')
  })

  it('formatDate: default and with options', () => {
    const d = new Date(2026, 0, 5)
    expect(formatDate(d)).toBe(d.toLocaleDateString('zh-CN'))
    expect(formatDate(d, { year: 'numeric', month: '2-digit', day: '2-digit' })).toContain('2026')
    expect(formatDate('2026-01-05T00:00:00')).toContain('2026')
  })

  it('formatDateTime: contains year/month/day/time parts', () => {
    const r = formatDateTime(new Date(2026, 0, 5, 9, 7))
    expect(r).toContain('2026')
    expect(r).toContain('09')
    expect(r).toContain('07')
  })

  it('isToday / isYesterday: today, yesterday, other day', () => {
    const today = new Date()
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
    const twoDaysAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2)
    expect(isToday(today)).toBe(true)
    expect(isToday(today.toISOString())).toBe(true)
    expect(isToday(yesterday)).toBe(false)
    expect(isYesterday(yesterday)).toBe(true)
    expect(isYesterday(today)).toBe(false)
    expect(isYesterday(twoDaysAgo)).toBe(false)
  })

  it('isToday/isYesterday: invalid date is neither', () => {
    expect(isToday('invalid')).toBe(false)
    expect(isYesterday('invalid')).toBe(false)
  })
})
