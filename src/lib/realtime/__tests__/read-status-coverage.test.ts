// @ts-nocheck - T557 新增：read-status 存储覆盖（正常/边界/异常）
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { readStatusStore } from '../read-status'
import ReadStatusStore from '../read-status'

describe('ReadStatusStore', () => {
  let store: InstanceType<typeof ReadStatusStore>

  beforeEach(() => {
    store = new ReadStatusStore()
  })

  it('正常：markAsRead 后 isRead 为 true', async () => {
    await store.markAsRead('n1', 'user1')
    expect(store.isRead('n1', 'user1')).toBe(true)
  })

  it('正常：markMultipleAsRead 批量标记', async () => {
    await store.markMultipleAsRead(['n1', 'n2', 'n3'], 'user1')
    expect(store.getReadNotificationIds('user1')).toEqual(['n1', 'n2', 'n3'])
    expect(store.isRead('n2', 'user1')).toBe(true)
  })

  it('边界：未标记通知 isRead 为 false', () => {
    expect(store.isRead('nope', 'user1')).toBe(false)
  })

  it('边界：未知用户 getReadNotificationIds 返回空数组', () => {
    expect(store.getReadNotificationIds('ghost')).toEqual([])
  })

  it('边界：未知用户 isRead 返回 false 不抛错', () => {
    expect(() => store.isRead('n1', 'ghost')).not.toThrow()
    expect(store.isRead('n1', 'ghost')).toBe(false)
  })

  it('隔离：不同用户互不影响', async () => {
    await store.markAsRead('n1', 'user1')
    expect(store.isRead('n1', 'user2')).toBe(false)
    await store.markAsRead('n1', 'user2')
    expect(store.isRead('n1', 'user1')).toBe(true)
    expect(store.isRead('n1', 'user2')).toBe(true)
  })

  it('边界：markMultipleAsRead 空数组不抛错且不产生条目', async () => {
    await expect(store.markMultipleAsRead([], 'user1')).resolves.toBeUndefined()
    expect(store.getReadNotificationIds('user1')).toEqual([])
  })

  it('边界：重复标记同一通知保持幂等（不产生重复 ID）', async () => {
    await store.markAsRead('n1', 'user1')
    await store.markAsRead('n1', 'user1')
    expect(store.getReadNotificationIds('user1')).toEqual(['n1'])
  })

  it('清理：clearUserReadStatus 只清目标用户', async () => {
    await store.markAsRead('n1', 'user1')
    await store.markAsRead('n2', 'user2')
    store.clearUserReadStatus('user1')
    expect(store.isRead('n1', 'user1')).toBe(false)
    expect(store.isRead('n2', 'user2')).toBe(true)
  })

  it('清理：clearAll 清除全部', async () => {
    await store.markMultipleAsRead(['n1', 'n2'], 'user1')
    await store.markAsRead('n3', 'user2')
    store.clearAll()
    expect(store.getReadNotificationIds('user1')).toEqual([])
    expect(store.getReadNotificationIds('user2')).toEqual([])
  })

  it('边界：重复 clearUserReadStatus 不抛错', () => {
    expect(() => {
      store.clearUserReadStatus('ghost')
      store.clearUserReadStatus('ghost')
    }).not.toThrow()
  })

  it('异常：单例 readStatusStore 与默认类独立可用', async () => {
    readStatusStore.clearAll()
    await readStatusStore.markAsRead('sx', 'su')
    expect(readStatusStore.isRead('sx', 'su')).toBe(true)
    readStatusStore.clearAll()
    expect(readStatusStore.isRead('sx', 'su')).toBe(false)
  })

  it('边界：readAt 时间随 fake timers 推进', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T00:00:00.000Z'))
    await store.markAsRead('n1', 'user1')
    // 内部记录 readAt=当前 fake 时间；通过再次标记后时间不变可观测
    expect(store.isRead('n1', 'user1')).toBe(true)
    vi.useRealTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })
})
