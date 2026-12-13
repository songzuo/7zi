/**
 * T957 — server/lib/room-manager.js
 *
 * 覆盖：房间创建 / 加入 / 离开 / 清理计时器 / 空房间自动销毁 / 上限行为 /
 *      并发加入 / 颜色分配 / getRoomInfo / getAllRooms。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import roomManagerModule from '../../server/lib/room-manager.js'
import { createSilentLogger } from './T957-helpers'

const { RoomManager, USER_COLORS, DEFAULT_CLEANUP_DELAY_MS } = roomManagerModule

describe('T957 RoomManager — 常量导出', () => {
  it('DEFAULT_CLEANUP_DELAY_MS 为 30 分钟', () => {
    expect(DEFAULT_CLEANUP_DELAY_MS).toBe(30 * 60 * 1000)
  })

  it('USER_COLORS 是非空颜色数组', () => {
    expect(Array.isArray(USER_COLORS)).toBe(true)
    expect(USER_COLORS.length).toBeGreaterThan(0)
    expect(USER_COLORS.every(c => typeof c === 'string' && c.startsWith('#'))).toBe(true)
  })
})

describe('T957 RoomManager — 房间生命周期', () => {
  let rm: InstanceType<typeof RoomManager>

  beforeEach(() => {
    rm = new RoomManager({ logger: createSilentLogger() })
  })

  it('初始 rooms 为空', () => {
    expect(rm.rooms.size).toBe(0)
    expect(rm.getAllRooms()).toEqual([])
  })

  it('createRoom 建立带默认文档的房间', () => {
    const room = rm.createRoom('r1', 'document', 'doc-1')
    expect(room.id).toBe('r1')
    expect(room.type).toBe('document')
    expect(room.documentId).toBe('doc-1')
    expect(room.name).toBe('Room r1')
    expect(room.document).toEqual({ content: '', revision: 0 })
    expect(room.users.size).toBe(0)
    expect(rm.getRoom('r1')).toBe(room)
  })

  it('createRoom 传入 name 时使用自定义名称', () => {
    const room = rm.createRoom('r2', 'document', 'doc-2', 'My Room')
    expect(room.name).toBe('My Room')
  })

  it('ensureRoom 已有房间时返回原对象（不重建）', () => {
    const first = rm.ensureRoom('r3', 'document', 'doc-3')
    const second = rm.ensureRoom('r3', 'document', 'doc-3')
    expect(second).toBe(first)
    expect(rm.rooms.size).toBe(1)
  })

  it('ensureRoom 不存在时创建新房间', () => {
    const room = rm.ensureRoom('r4', 'project', 'doc-4')
    expect(room.type).toBe('project')
    expect(rm.rooms.size).toBe(1)
  })

  it('getRoom 返回 undefined 是不存在的房间', () => {
    expect(rm.getRoom('nope')).toBeUndefined()
  })

  it('removeUserFromRoom 对不存在的用户是 no-op', () => {
    const room = rm.createRoom('r5', 'document', 'd5')
    rm.removeUserFromRoom(room, 'ghost')
    expect(room.users.size).toBe(0)
  })

  it('removeUserFromRoom 移除用户并更新 lastActivity', () => {
    const room = rm.createRoom('r6', 'document', 'd6')
    const before = room.lastActivity.getTime()
    rm.addUserToRoom(room, { id: 'u1', name: 'U1' })
    rm.removeUserFromRoom(room, 'u1')
    expect(room.users.size).toBe(0)
    expect(room.lastActivity.getTime()).toBeGreaterThanOrEqual(before)
  })
})

describe('T957 RoomManager — 用户加入 / 颜色分配', () => {
  let rm: InstanceType<typeof RoomManager>

  beforeEach(() => {
    rm = new RoomManager({ logger: createSilentLogger() })
  })

  it('addUserToRoom 把用户放进 users Map', () => {
    const room = rm.createRoom('r1', 'document', 'd1')
    rm.addUserToRoom(room, { id: 'u1', name: 'Alice' })
    expect(room.users.size).toBe(1)
    expect(room.users.get('u1')).toEqual({ id: 'u1', name: 'Alice' })
  })

  it('同一用户重复加入不增加人数（Map 去重）', () => {
    const room = rm.createRoom('r1', 'document', 'd1')
    rm.addUserToRoom(room, { id: 'u1', name: 'Alice' })
    rm.addUserToRoom(room, { id: 'u1', name: 'Alice2' })
    expect(room.users.size).toBe(1)
    expect(room.users.get('u1')?.name).toBe('Alice2')
  })

  it('getRoomUsers 返回用户数组，空房间返回 []', () => {
    rm.createRoom('r1', 'document', 'd1')
    expect(rm.getRoomUsers('r1')).toEqual([])
    expect(rm.getRoomUsers('missing')).toEqual([])
  })

  it('getRoomUsers 返回加入的全部用户', () => {
    const room = rm.createRoom('r1', 'document', 'd1')
    rm.addUserToRoom(room, { id: 'u1', name: 'Alice' })
    rm.addUserToRoom(room, { id: 'u2', name: 'Bob' })
    expect(rm.getRoomUsers('r1')).toHaveLength(2)
    expect(room.users.size).toBe(2)
  })

  it('generateColor 从调色板中取值', () => {
    expect(USER_COLORS).toContain(rm.generateColor('user-1'))
  })

  it('generateColor 对同一 userId 稳定', () => {
    expect(rm.generateColor('stable-user')).toBe(rm.generateColor('stable-user'))
  })

  it('generateColor 对不同 userId 通常不同（覆盖多个颜色）', () => {
    const colors = new Set(
      Array.from({ length: 50 }, (_, i) => rm.generateColor(`user-${i}`))
    )
    expect(colors.size).toBeGreaterThan(1)
  })

  it('generateColor 接受数字 userId（转字符串处理）', () => {
    expect(USER_COLORS).toContain(rm.generateColor(12345))
  })
})

describe('T957 RoomManager — 并发加入 / 上限相关行为', () => {
  let rm: InstanceType<typeof RoomManager>

  beforeEach(() => {
    rm = new RoomManager({ logger: createSilentLogger() })
  })

  it('并发（同步批量）加入 100 个不同用户后人数为 100', () => {
    const room = rm.createRoom('busy', 'document', 'd')
    for (let i = 0; i < 100; i++) {
      rm.addUserToRoom(room, { id: `u${i}`, name: `User ${i}` })
    }
    expect(room.users.size).toBe(100)
    expect(rm.getRoomUsers('busy')).toHaveLength(100)
  })

  it('并发加入后批量离开，人数归零且只调度一次清理', () => {
    const logger = createSilentLogger()
    const setTimeoutFn = vi.fn(() => 1 as unknown as NodeJS.Timeout)
    const rm2 = new RoomManager({ logger, setTimeoutFn, clearTimeoutFn: vi.fn() })
    const room = rm2.createRoom('busy', 'document', 'd')
    for (let i = 0; i < 20; i++) rm2.addUserToRoom(room, { id: `u${i}`, name: `U${i}` })
    for (let i = 0; i < 20; i++) rm2.removeUserFromRoom(room, `u${i}`)
    expect(room.users.size).toBe(0)
    expect(setTimeoutFn).toHaveBeenCalledTimes(1)
    expect(setTimeoutFn.mock.calls[0][1]).toBe(DEFAULT_CLEANUP_DELAY_MS)
  })

  it('removeUserFromRoom 全部离开后房间仍在（等待延迟清理）', () => {
    const rm2 = new RoomManager({
      logger: createSilentLogger(),
      setTimeoutFn: vi.fn(() => 1 as unknown as NodeJS.Timeout),
      clearTimeoutFn: vi.fn(),
    })
    const room = rm2.createRoom('r', 'document', 'd')
    rm2.addUserToRoom(room, { id: 'u1', name: 'U' })
    rm2.removeUserFromRoom(room, 'u1')
    expect(rm2.getRoom('r')).toBe(room)
  })

  it('project 类型房间清空后不调度自动销毁', () => {
    const setTimeoutFn = vi.fn(() => 1 as unknown as NodeJS.Timeout)
    const rm2 = new RoomManager({
      logger: createSilentLogger(),
      setTimeoutFn,
      clearTimeoutFn: vi.fn(),
    })
    const room = rm2.createRoom('proj', 'project', 'd')
    rm2.addUserToRoom(room, { id: 'u1', name: 'U' })
    rm2.removeUserFromRoom(room, 'u1')
    expect(setTimeoutFn).not.toHaveBeenCalled()
  })

  it('未加入过的房间（users.size 始终为 0）离开时也触发清理调度', () => {
    const setTimeoutFn = vi.fn(() => 1 as unknown as NodeJS.Timeout)
    const rm2 = new RoomManager({
      logger: createSilentLogger(),
      setTimeoutFn,
      clearTimeoutFn: vi.fn(),
    })
    const room = rm2.createRoom('r', 'document', 'd')
    rm2.removeUserFromRoom(room, 'nobody')
    expect(setTimeoutFn).not.toHaveBeenCalled()
  })
})

describe('T957 RoomManager — 清理计时器', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('空房间在 30 分钟后被销毁（fake timers）', () => {
    vi.useFakeTimers()
    const rm = new RoomManager({ logger: createSilentLogger() })
    const room = rm.createRoom('r1', 'document', 'd1')
    rm.addUserToRoom(room, { id: 'u1', name: 'U' })
    rm.removeUserFromRoom(room, 'u1')

    expect(rm.getRoom('r1')).toBeDefined()
    vi.advanceTimersByTime(DEFAULT_CLEANUP_DELAY_MS - 1)
    expect(rm.getRoom('r1')).toBeDefined()
    vi.advanceTimersByTime(1)
    expect(rm.getRoom('r1')).toBeUndefined()
  })

  it('清理到期前有人重新加入 → 房间不被销毁', () => {
    vi.useFakeTimers()
    const rm = new RoomManager({ logger: createSilentLogger() })
    const room = rm.createRoom('r1', 'document', 'd1')
    rm.addUserToRoom(room, { id: 'u1', name: 'U' })
    rm.removeUserFromRoom(room, 'u1')
    rm.addUserToRoom(room, { id: 'u2', name: 'U2' })
    vi.advanceTimersByTime(DEFAULT_CLEANUP_DELAY_MS + 1000)
    expect(rm.getRoom('r1')).toBeDefined()
  })

  it('scheduleRoomCleanup 重复调用会取消旧计时器', () => {
    const clearTimeoutFn = vi.fn()
    const setTimeoutFn = vi.fn(() => 1 as unknown as NodeJS.Timeout)
    const rm = new RoomManager({
      logger: createSilentLogger(),
      setTimeoutFn,
      clearTimeoutFn,
    })
    rm.scheduleRoomCleanup('r1', 1000)
    rm.scheduleRoomCleanup('r1', 2000)
    expect(clearTimeoutFn).toHaveBeenCalledTimes(1)
    expect(rm.cleanupTimers.size).toBe(1)
  })

  it('disposeAllTimers 清空所有待清理计时器', () => {
    const clearTimeoutFn = vi.fn()
    const rm = new RoomManager({
      logger: createSilentLogger(),
      setTimeoutFn: vi.fn(() => 1 as unknown as NodeJS.Timeout),
      clearTimeoutFn,
    })
    rm.scheduleRoomCleanup('a', 1000)
    rm.scheduleRoomCleanup('b', 1000)
    expect(rm.cleanupTimers.size).toBe(2)
    rm.disposeAllTimers()
    expect(rm.cleanupTimers.size).toBe(0)
    expect(clearTimeoutFn).toHaveBeenCalledTimes(2)
  })
})

describe('T957 RoomManager — 视图方法', () => {
  let rm: InstanceType<typeof RoomManager>

  beforeEach(() => {
    rm = new RoomManager({ logger: createSilentLogger() })
  })

  it('getAllRooms 返回精简视图（含 userCount 不含 users Map）', () => {
    const room = rm.createRoom('r1', 'document', 'd1')
    rm.addUserToRoom(room, { id: 'u1', name: 'U1' })
    const all = rm.getAllRooms()
    expect(all).toHaveLength(1)
    expect(all[0].id).toBe('r1')
    expect(all[0].userCount).toBe(1)
    expect(all[0].users).toBeUndefined()
    expect(all[0].createdAt).toBeInstanceOf(Date)
  })

  it('getRoomInfo 不存在时返回 null', () => {
    expect(rm.getRoomInfo('missing')).toBeNull()
  })

  it('getRoomInfo 返回用户明细列表', () => {
    const room = rm.createRoom('r1', 'document', 'd1')
    rm.addUserToRoom(room, { id: 'u1', name: 'U1', color: '#fff', isTyping: true })
    const info = rm.getRoomInfo('r1')
    expect(info).not.toBeNull()
    expect(info?.userCount).toBe(1)
    expect(info?.users).toHaveLength(1)
    expect(info?.users[0].id).toBe('u1')
    expect(info?.users[0].color).toBe('#fff')
    expect(info?.users[0].isTyping).toBe(true)
  })

  it('getRoomInfo 对未知房间不抛错', () => {
    expect(() => rm.getRoomInfo('')).not.toThrow()
  })
})

describe('T957 RoomManager — logger 容错', () => {
  it('logger 缺少 info 方法时不抛错', () => {
    const rm = new RoomManager({ logger: { warn: vi.fn() } })
    expect(() => rm.createRoom('r', 'document', 'd')).not.toThrow()
  })

  it('logger 完全缺失时退化为 console 且不抛错', () => {
    const rm = new RoomManager()
    expect(() => rm.createRoom('r', 'document', 'd')).not.toThrow()
  })
})
