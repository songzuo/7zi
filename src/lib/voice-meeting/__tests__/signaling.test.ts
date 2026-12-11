/**
 * T499 — `src/lib/voice-meeting/signaling.ts` 测试
 *
 * 真实引用生产实现（WebRTC 信令处理函数 + 房间管理函数），
 * 只 mock 外部边界：Socket.IO 服务器（信令网络）、日志 sink。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { AuthenticatedSocket } from '@/lib/websocket/types'

// 日志 sink 属于外部边界，mock 掉以避免噪音
vi.mock('@/lib/logger', () => {
  const noop = () => undefined
  return {
    logger: { info: noop, warn: noop, error: noop, debug: noop },
  }
})

import {
  handleJoinRoom,
  handleLeaveRoom,
  handleOffer,
  handleAnswer,
  handleIceCandidate,
  handleMuteStateChanged,
  handleMuteParticipant,
  handleRemoveParticipant,
  handleLockRoom,
  getMeetingRoom,
  getAllMeetingRooms,
  cleanupInactiveRooms,
  setupVoiceMeetingHandlers,
  type JoinRoomPayload,
} from '../signaling'

// ---------------------------------------------------------------------------
// Socket.IO / Socket 测试替身
// ---------------------------------------------------------------------------

interface Emitted {
  roomId: string
  event: string
  data: unknown
}

function makeIo() {
  const rooms = new Map<string, Set<string>>()
  const sockets = new Map<string, MockSocket>()
  const broadcasts: Emitted[] = []

  const io = {
    to(roomId: string) {
      return {
        except(_socketId?: string) {
          return this
        },
        emit(event: string, data: unknown) {
          broadcasts.push({ roomId, event, data })
        },
      }
    },
    sockets: {
      adapter: { rooms },
      sockets,
    },
    on: vi.fn(),
  }
  return { io: io as never, rooms, sockets, broadcasts }
}

type MockSocket = ReturnType<typeof makeSocket>

function makeSocket(id: string, user: { id: string; name: string; email?: string; avatar?: string }) {
  return {
    id,
    data: {
      user,
      lastHeartbeat: 0,
      rooms: new Set<string>(),
    },
    join: vi.fn((room: string) => {
      // noop：房间成员由测试显式登记
      void room
    }),
    leave: vi.fn(),
    emit: vi.fn(),
    on: vi.fn(),
  }
}

function registerSocket(
  sockets: Map<string, MockSocket>,
  rooms: Map<string, Set<string>>,
  socket: MockSocket,
  roomId?: string
) {
  sockets.set(socket.id, socket)
  if (roomId) {
    if (!rooms.has(roomId)) rooms.set(roomId, new Set())
    rooms.get(roomId)!.add(socket.id)
  }
}

function joinPayload(patch: Partial<JoinRoomPayload> = {}): JoinRoomPayload {
  return {
    roomId: 'room-alpha',
    token: 'tok',
    userId: 'user-1',
    userName: 'Alice',
    capabilities: { audio: true, video: true, screenShare: false },
    ...patch,
  }
}

function asSocket(s: MockSocket): AuthenticatedSocket {
  return s as unknown as AuthenticatedSocket
}

let roomCounter = 0
function uniqueRoom(prefix = 'room') {
  roomCounter += 1
  return `${prefix}-${roomCounter}`
}

// ---------------------------------------------------------------------------
// 房间加入 / 离开
// ---------------------------------------------------------------------------

describe('voice-meeting signaling —— 加入 / 离开房间', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('加入房间后创建房间、登记参与者并回 room-joined', () => {
    const { io, rooms, sockets } = makeIo()
    const socket = makeSocket('s1', { id: 'user-1', name: 'Alice', email: 'a@x.com' })

    handleJoinRoom(asSocket(socket), io, joinPayload({ roomId: uniqueRoom() }))
    const roomId = getAllMeetingRooms().find((r) => r.participants.size > 0)!.id

    expect(socket.emit).toHaveBeenCalledWith(
      'room-joined',
      expect.objectContaining({ roomId })
    )
    const room = getMeetingRoom(roomId)!
    expect(room.participants.get('user-1')).toMatchObject({
      id: 'user-1',
      name: 'Alice',
      isHost: true,
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
    })
    void rooms
    void sockets
  })

  it('第二位参与者加入时广播 participant-joined（非主持人）', () => {
    const { io, broadcasts } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })

    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    broadcasts.length = 0
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

    const joined = broadcasts.filter((b) => b.event === 'participant-joined')
    expect(joined).toHaveLength(1)
    expect(joined[0].roomId).toBe(roomId)
    expect(getMeetingRoom(roomId)!.participants.get('user-2')!.isHost).toBe(false)
  })

  it('房间被锁定后非主持人加入返回 room-error', () => {
    const { io } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })

    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    // 主持人锁定房间
    handleLockRoom(asSocket(s1), io, { locked: true })

    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))
    expect(s2.emit).toHaveBeenCalledWith('room-error', { message: 'Room is locked' })
    expect(getMeetingRoom(roomId)!.participants.has('user-2')).toBe(false)
  })

  it('超过 MAX_PARTICIPANTS_PER_ROOM 时返回 room-error: Room is full', () => {
    const prev = process.env.MAX_PARTICIPANTS_PER_ROOM
    process.env.MAX_PARTICIPANTS_PER_ROOM = '1'
    try {
      const { io } = makeIo()
      const roomId = uniqueRoom()
      const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
      const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })

      handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
      handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

      expect(s2.emit).toHaveBeenCalledWith('room-error', { message: 'Room is full' })
      expect(getMeetingRoom(roomId)!.participants.size).toBe(1)
    } finally {
      if (prev === undefined) delete process.env.MAX_PARTICIPANTS_PER_ROOM
      else process.env.MAX_PARTICIPANTS_PER_ROOM = prev
    }
  })

  it('离开房间后移除参与者并广播 participant-left', () => {
    const { io, broadcasts } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })

    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))
    broadcasts.length = 0

    handleLeaveRoom(asSocket(s2), io, { roomId })
    expect(getMeetingRoom(roomId)!.participants.has('user-2')).toBe(false)
    expect(broadcasts.some((b) => b.event === 'participant-left')).toBe(true)
  })

  it('主持人离开且房间仍有人时转移主持人身份并广播 host-changed', () => {
    const { io, broadcasts } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })

    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))
    broadcasts.length = 0

    handleLeaveRoom(asSocket(s1), io, { roomId })
    expect(getMeetingRoom(roomId)!.hostId).toBe('user-2')
    expect(getMeetingRoom(roomId)!.participants.get('user-2')!.isHost).toBe(true)
    expect(broadcasts.some((b) => b.event === 'host-changed')).toBe(true)
  })

  it('最后一人离开后空房间被清理', () => {
    const { io } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })

    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    expect(getMeetingRoom(roomId)).toBeDefined()

    handleLeaveRoom(asSocket(s1), io, { roomId })
    expect(getMeetingRoom(roomId)).toBeUndefined()
  })

  it('对不存在的房间执行 leave 是空操作', () => {
    const { io } = makeIo()
    const socket = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    expect(() => handleLeaveRoom(asSocket(socket), io, { roomId: 'no-such-room' })).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// WebRTC 信令转发
// ---------------------------------------------------------------------------

describe('voice-meeting signaling —— WebRTC 转发', () => {
  it('offer 只转发给目标参与者', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    const s3 = makeSocket('s3', { id: 'user-3', name: 'Carol' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)
    registerSocket(sockets, rooms, s3, roomId)

    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))
    handleJoinRoom(asSocket(s3), io, joinPayload({ roomId, userId: 'user-3', userName: 'Carol' }))
    s1.emit.mockClear()
    s2.emit.mockClear()
    s3.emit.mockClear()

    handleOffer(asSocket(s1), io, {
      sdp: { type: 'offer', sdp: 'v=0' },
      senderId: 'user-1',
      receiverId: 'user-2',
    })

    expect(s2.emit).toHaveBeenCalledWith(
      'offer',
      expect.objectContaining({ senderId: 'user-1' })
    )
    expect(s3.emit).not.toHaveBeenCalled()
  })

  it('answer 与 ice-candidate 同样按 receiverId 定向转发', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)

    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

    handleAnswer(asSocket(s1), io, {
      sdp: { type: 'answer', sdp: 'v=0' },
      senderId: 'user-1',
      receiverId: 'user-2',
    })
    expect(s2.emit).toHaveBeenCalledWith('answer', expect.objectContaining({ senderId: 'user-1' }))

    handleIceCandidate(asSocket(s1), io, {
      candidate: { candidate: 'candidate:1' },
      senderId: 'user-1',
      receiverId: 'user-2',
    })
    expect(s2.emit).toHaveBeenCalledWith(
      'ice-candidate',
      expect.objectContaining({ senderId: 'user-1' })
    )
  })

  it('socket 未加入房间时 offer/answer/ice 全部被忽略', () => {
    const { io } = makeIo()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })

    handleOffer(asSocket(s1), io, {
      sdp: { type: 'offer', sdp: 'v=0' },
      senderId: 'user-1',
      receiverId: 'user-2',
    })
    handleAnswer(asSocket(s1), io, {
      sdp: { type: 'answer', sdp: 'v=0' },
      senderId: 'user-1',
      receiverId: 'user-2',
    })
    handleIceCandidate(asSocket(s1), io, {
      candidate: { candidate: 'c' },
      senderId: 'user-1',
      receiverId: 'user-2',
    })

    expect(s1.emit).not.toHaveBeenCalled()
  })

  it('receiver 不在房间中时不转发', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    registerSocket(sockets, rooms, s1, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    s1.emit.mockClear()

    handleOffer(asSocket(s1), io, {
      sdp: { type: 'offer', sdp: 'v=0' },
      senderId: 'user-1',
      receiverId: 'ghost',
    })
    expect(s1.emit).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// 静音 / 主持人控制
// ---------------------------------------------------------------------------

describe('voice-meeting signaling —— 静音与主持人控制', () => {
  it('自身静音切换会更新 audioEnabled 并广播', () => {
    const { io, sockets, rooms, broadcasts } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))
    broadcasts.length = 0

    handleMuteStateChanged(asSocket(s1), io, { muted: true })
    expect(getMeetingRoom(roomId)!.participants.get('user-1')!.audioEnabled).toBe(false)
    expect(
      broadcasts.some((b) => b.event === 'participant-muted' && (b.data as any).muted === true)
    ).toBe(true)

    handleMuteStateChanged(asSocket(s1), io, { muted: false })
    expect(getMeetingRoom(roomId)!.participants.get('user-1')!.audioEnabled).toBe(true)
  })

  it('未加入房间时静音事件被忽略', () => {
    const { io } = makeIo()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    expect(() => handleMuteStateChanged(asSocket(s1), io, { muted: true })).not.toThrow()
    expect(s1.emit).not.toHaveBeenCalled()
  })

  it('非主持人调用 handleMuteParticipant 返回 error', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

    handleMuteParticipant(asSocket(s2), io, { targetParticipantId: 'user-1', mute: true })
    expect(s2.emit).toHaveBeenCalledWith('error', {
      message: 'Only the host can mute participants',
    })
    expect(getMeetingRoom(roomId)!.participants.get('user-1')!.audioEnabled).toBe(true)
  })

  it('主持人静音目标参与者成功', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

    handleMuteParticipant(asSocket(s1), io, { targetParticipantId: 'user-2', mute: true })
    expect(getMeetingRoom(roomId)!.participants.get('user-2')!.audioEnabled).toBe(false)
  })

  it('主持人静音不存在的参与者返回 Participant not found', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    registerSocket(sockets, rooms, s1, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))

    handleMuteParticipant(asSocket(s1), io, { targetParticipantId: 'ghost', mute: true })
    expect(s1.emit).toHaveBeenCalledWith('error', { message: 'Participant not found' })
  })

  it('非主持人调用 handleRemoveParticipant 返回 error', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

    handleRemoveParticipant(asSocket(s2), io, { targetParticipantId: 'user-1' })
    expect(s2.emit).toHaveBeenCalledWith('error', {
      message: 'Only the host can remove participants',
    })
    expect(getMeetingRoom(roomId)!.participants.has('user-1')).toBe(true)
  })

  it('主持人不能移除自己', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    registerSocket(sockets, rooms, s1, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))

    handleRemoveParticipant(asSocket(s1), io, { targetParticipantId: 'user-1' })
    expect(s1.emit).toHaveBeenCalledWith('error', { message: 'Cannot remove host' })
  })

  it('主持人移除参与者后目标离开房间', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

    handleRemoveParticipant(asSocket(s1), io, { targetParticipantId: 'user-2' })
    expect(getMeetingRoom(roomId)!.participants.has('user-2')).toBe(false)
    expect(s2.emit).toHaveBeenCalledWith('removed-from-room', { reason: 'removed_by_host' })
  })

  it('非主持人调用 handleLockRoom 返回 error', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const s2 = makeSocket('s2', { id: 'user-2', name: 'Bob' })
    registerSocket(sockets, rooms, s1, roomId)
    registerSocket(sockets, rooms, s2, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    handleJoinRoom(asSocket(s2), io, joinPayload({ roomId, userId: 'user-2', userName: 'Bob' }))

    handleLockRoom(asSocket(s2), io, { locked: true })
    expect(s2.emit).toHaveBeenCalledWith('error', { message: 'Only the host can lock the room' })
    expect(getMeetingRoom(roomId)!.locked).toBe(false)
  })

  it('主持人锁房 / 解锁改变房间状态', () => {
    const { io, sockets, rooms } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    registerSocket(sockets, rooms, s1, roomId)
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))

    handleLockRoom(asSocket(s1), io, { locked: true })
    expect(getMeetingRoom(roomId)!.locked).toBe(true)
    handleLockRoom(asSocket(s1), io, { locked: false })
    expect(getMeetingRoom(roomId)!.locked).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 房间管理与 setup
// ---------------------------------------------------------------------------

describe('voice-meeting signaling —— 房间管理与 setup', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('getAllMeetingRooms 返回当前全部房间', () => {
    const { io } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))
    expect(getAllMeetingRooms().some((r) => r.id === roomId)).toBe(true)
  })

  it('cleanupInactiveRooms 清理超时房间并返回清理数量', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const { io } = makeIo()
    const roomId = uniqueRoom()
    const s1 = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    handleJoinRoom(asSocket(s1), io, joinPayload({ roomId }))

    expect(cleanupInactiveRooms(1000)).toBe(0)

    vi.setSystemTime(new Date('2026-01-01T01:00:00.000Z'))
    const cleaned = cleanupInactiveRooms(1000)
    expect(cleaned).toBeGreaterThanOrEqual(1)
    expect(getMeetingRoom(roomId)).toBeUndefined()
  })

  it('setupVoiceMeetingHandlers 注册 connection 处理与各事件监听', () => {
    const { io } = makeIo()
    setupVoiceMeetingHandlers(io as never)
    expect(io.on).toHaveBeenCalledWith('connection', expect.any(Function))

    const socket = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const connectionHandler = io.on.mock.calls.find((c: unknown[]) => c[0] === 'connection')![1] as (
      s: unknown
    ) => void
    connectionHandler(socket)

    const events = socket.on.mock.calls.map((c: unknown[]) => c[0])
    expect(events).toEqual(
      expect.arrayContaining([
        'join-room',
        'leave-room',
        'offer',
        'answer',
        'ice-candidate',
        'mute-state-changed',
        'mute-participant',
        'remove-participant',
        'lock-room',
        'disconnect',
      ])
    )
  })

  it('setupVoiceMeetingHandlers 注册后触发 join-room 事件可正常入会', () => {
    const { io } = makeIo()
    setupVoiceMeetingHandlers(io as never)
    const socket = makeSocket('s1', { id: 'user-1', name: 'Alice' })
    const connectionHandler = io.on.mock.calls.find((c: unknown[]) => c[0] === 'connection')![1] as (
      s: unknown
    ) => void
    connectionHandler(socket)

    const joinHandler = socket.on.mock.calls.find((c: unknown[]) => c[0] === 'join-room')![1] as (
      p: JoinRoomPayload
    ) => void
    const roomId = uniqueRoom()
    joinHandler(joinPayload({ roomId }))

    expect(getMeetingRoom(roomId)!.participants.has('user-1')).toBe(true)
  })
})
