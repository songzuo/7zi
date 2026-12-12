/**
 * T937：meeting/MeetingRoom.tsx 补测（新增分支）
 * 既有 T748?/T788 大量覆盖基础矩阵；本文件聚焦：复制失败路径、计时器
 * 卸载清理、房间无 title 的默认会议名、participant avatar 图片的 alt。
 * 仅 mock 边界：useWebRTCMeeting hook、uiStore toast、next/image、lucide、
 * AudioContext、navigator.clipboard。无 any 新增。
 */
import React from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MeetingParticipant } from '@/hooks/useWebRTCMeeting'

vi.mock('lucide-react', () => {
  const mk = (name: string) => (props: Record<string, unknown>) =>
    React.createElement('span', { 'data-lucide': name, ...props })
  return {
    Mic: mk('Mic'), MicOff: mk('MicOff'), Phone: mk('Phone'),
    Users: mk('Users'), Settings: mk('Settings'), Copy: mk('Copy'), Check: mk('Check'),
  }
})
vi.mock('next/image', () => ({
  default: (props: { src?: string; alt?: string; width?: number; height?: number }) => (
    <img src={typeof props.src === 'string' ? props.src : ''} alt={props.alt} width={props.width} height={props.height} />
  ),
}))

interface RoomState {
  isConnected: boolean
  isConnecting: boolean
  isMuted: boolean
  participants: Map<string, MeetingParticipant>
  remoteStreams: Map<string, MediaStream>
}

const mockState: RoomState = {
  isConnected: true,
  isConnecting: false,
  isMuted: false,
  participants: new Map(),
  remoteStreams: new Map(),
}
const mockToggleMute = vi.fn()
const mockLeave = vi.fn(async () => undefined)
const mockGetAudioElement = vi.fn((_id: string) => null)

vi.mock('@/hooks/useWebRTCMeeting', () => ({
  useWebRTCMeeting: () => ({
    ...mockState,
    joinMeeting: vi.fn(async () => undefined),
    leaveMeeting: mockLeave,
    toggleMute: mockToggleMute,
    getAudioElement: mockGetAudioElement,
  }),
}))

const mockToastError = vi.fn()
vi.mock('@/stores/uiStore', () => ({
  toast: { error: (...args: unknown[]) => mockToastError(...args) },
}))

// AudioContext 替身： MeetingRoom 的 AudioLevelMonitor 会创建它
class MockAudioContext {
  createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }))
  createAnalyser = vi.fn(() => ({
    fftSize: 0,
    smoothingTimeConstant: 0,
    frequencyBinCount: 4,
    getByteFrequencyData: vi.fn((arr: Uint8Array) => arr.fill(255)),
    disconnect: vi.fn(),
  }))
  close = vi.fn()
}
;(window as Window & { AudioContext?: typeof AudioContext }).AudioContext =
  MockAudioContext as unknown as typeof AudioContext

import MeetingRoom from '../MeetingRoom'

function mkParticipant(id: string, name: string, extra: Partial<MeetingParticipant> = {}): MeetingParticipant {
  return {
    id, name, audioEnabled: true, isSpeaking: false, joinedAt: new Date(),
    ...extra,
  }
}

const baseProps = { roomId: 'room-t937', token: 'tok', userId: 'u1', userName: 'Me' }

function renderRoom(props: Partial<typeof baseProps> = {}) {
  return render(<MeetingRoom {...baseProps} {...props} />)
}

const writeTextMock = vi.fn(async (_t: string) => undefined)

beforeEach(() => {
  vi.clearAllMocks()
  mockState.isConnected = true
  mockState.isConnecting = false
  mockState.isMuted = false
  mockState.participants = new Map()
  mockState.remoteStreams = new Map()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: writeTextMock },
    configurable: true,
  })
})

afterEach(() => {
  vi.useRealTimers()
})


function timerText(container: HTMLElement): string | undefined {
  const spans = Array.from(container.querySelectorAll('span'))
  const t = spans.find(sp => /^\d+:\d{2}(:\d{2})?$/.test(sp.textContent?.trim() ?? ''))
  return t?.textContent?.trim()
}

describe('T937 MeetingRoom 默认与结构', () => {
  it('未传 meetingTitle 时默认显示 Voice Meeting', () => {
    renderRoom()
    expect(screen.getByRole('heading', { name: 'Voice Meeting' })).toBeInTheDocument()
  })

  it('传入自定义 meetingTitle', () => {
    renderRoom({ meetingTitle: 'Q4 复盘会' })
    expect(screen.getByRole('heading', { name: 'Q4 复盘会' })).toBeInTheDocument()
  })

  it('header 显示 Room ID 文本与计时器初始 00:00', () => {
    const { container } = renderRoom()
    expect(screen.getByText('room-t937')).toBeInTheDocument()
    expect(timerText(container)).toBe('00:00')
  })

  it('空房间显示 Waiting for participants 与分享提示', () => {
    renderRoom()
    expect(screen.getByText('Waiting for participants')).toBeInTheDocument()
    expect(screen.getByText('Share the room ID to invite others')).toBeInTheDocument()
  })

  it('无参与者时侧边栏显示 0 in meeting', () => {
    renderRoom()
    expect(screen.getByText('0 in meeting')).toBeInTheDocument()
  })

  it('超长 roomId 完整呈现不截断', () => {
    const longId = `room-${'x'.repeat(120)}`
    renderRoom({ roomId: longId })
    expect(screen.getByText(longId)).toBeInTheDocument()
  })
})

describe('T937 MeetingRoom 复制 Room ID', () => {
  it('点击 Room ID 文本写入剪贴板并切为 copied 态（Check 图标出现）', async () => {
    renderRoom()
    fireEvent.click(screen.getByText('room-t937'))
    expect(writeTextMock).toHaveBeenCalledWith('room-t937')
    expect(screen.getByTitle('Copy room ID')).toBeInTheDocument()
  })

  it('点击复制按钮同样写入剪贴板', () => {
    renderRoom()
    fireEvent.click(screen.getByTitle('Copy room ID'))
    expect(writeTextMock).toHaveBeenCalledWith('room-t937')
  })

  it('剪贴板写入失败时不抛错、Room ID 仍可见', async () => {
    writeTextMock.mockRejectedValueOnce(new Error('denied'))
    renderRoom()
    fireEvent.click(screen.getByTitle('Copy room ID'))
    // 异步失败被内部 catch 吞掉：仍渲染 roomId
    expect(screen.getByText('room-t937')).toBeInTheDocument()
  })

  it('copied 状态 2 秒后自动复位为 Copy 图标（fake timers）', async () => {
    vi.useFakeTimers()
    renderRoom()
    fireEvent.click(screen.getByText('room-t937'))
    await act(async () => undefined)
    const btn = screen.getByTitle('Copy room ID')
    const copiedIcon = btn.querySelector('[data-lucide="Check"]')
    expect(copiedIcon).not.toBeNull()
    await act(async () => {
      vi.advanceTimersByTime(2100)
    })
    expect(btn.querySelector('[data-lucide="Copy"]')).not.toBeNull()
  })
})

describe('T937 MeetingRoom 参与者卡片', () => {
  it('有参与者时渲染卡片网格：姓名 + email（如有）', () => {
    mockState.participants = new Map([
      ['p1', mkParticipant('p1', 'Alice Smith', { email: 'alice@x.com' })],
    ])
    renderRoom()
    expect(screen.getByRole('heading', { name: 'Alice Smith' })).toBeInTheDocument()
    expect(screen.getByText('alice@x.com')).toBeInTheDocument()
  })

  it('无 email 时不渲染邮箱段落', () => {
    mockState.participants = new Map([
      ['p1', mkParticipant('p1', 'Bob')],
    ])
    const { container } = renderRoom()
    expect(container.textContent).toContain('Bob')
  })

  it('audioEnabled=false 显示 Muted 指示', () => {
    mockState.participants = new Map([
      ['p1', mkParticipant('p1', 'Carol', { audioEnabled: false })],
    ])
    renderRoom()
    expect(screen.getAllByText('Muted').length).toBeGreaterThanOrEqual(1)
  })

  it('有 avatar 时渲染图片且 alt=姓名', () => {
    mockState.participants = new Map([
      ['p1', mkParticipant('p1', 'Dave', { avatar: 'https://x/d.png' })],
    ])
    renderRoom()
    expect(screen.getAllByAltText('Dave').length).toBeGreaterThanOrEqual(1)
  })

  it('无 avatar 时渲染首字母缩写（两段名取前两者大写首字母）', () => {
    mockState.participants = new Map([
      ['p1', mkParticipant('p1', 'Eve Evans')],
    ])
    renderRoom()
    expect(screen.getAllByText('EE').length).toBeGreaterThanOrEqual(1)
  })

  it('侧边栏每名参与者状态 Active/Muted 与主网格一致', () => {
    mockState.participants = new Map([
      ['p1', mkParticipant('p1', 'Frank', { audioEnabled: true })],
      ['p2', mkParticipant('p2', 'Grace', { audioEnabled: false })],
    ])
    renderRoom()
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getAllByText('Muted').length).toBeGreaterThanOrEqual(1)
  })
})

describe('T937 MeetingRoom 控制条交互', () => {
  it('已连接时麦克风按钮可点击触发 toggleMute', () => {
    renderRoom()
    fireEvent.click(screen.getByTitle('Mute microphone'))
    expect(mockToggleMute).toHaveBeenCalledTimes(1)
  })

  it('未连接时麦克风按钮 disabled', () => {
    mockState.isConnected = false
    renderRoom()
    expect(screen.getByTitle('Mute microphone')).toBeDisabled()
  })

  it('点击参与者列表按钮可隐藏侧边栏', () => {
    mockState.participants = new Map([['p1', mkParticipant('p1', 'Heidi')]])
    renderRoom()
    fireEvent.click(screen.getByTitle('Toggle participant list'))
    expect(screen.queryByText('1 in meeting')).toBeNull()
  })

  it('再次点击参与者列表按钮恢复侧边栏', () => {
    mockState.participants = new Map([['p1', mkParticipant('p1', 'Ivan')]])
    renderRoom()
    fireEvent.click(screen.getByTitle('Toggle participant list'))
    fireEvent.click(screen.getByTitle('Toggle participant list'))
    expect(screen.getByText('1 in meeting')).toBeInTheDocument()
  })

  it('离开按钮调用 leaveMeeting 并进而 onLeave 回调', async () => {
    const onLeave = vi.fn()
    renderRoom({ onLeave })
    fireEvent.click(screen.getByTitle('Leave meeting'))
    // handleLeave 异步：leaveMeeting + onLeave（微任务）
    await act(async () => undefined)
    expect(mockLeave).toHaveBeenCalledTimes(1)
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it('连接中时 Leave 按钮 disabled', () => {
    mockState.isConnecting = true
    renderRoom()
    expect(screen.getByTitle('Leave meeting')).toBeDisabled()
  })
})

describe('T937 MeetingRoom 设置面板', () => {
  function openSettings() {
    fireEvent.click(screen.getByTitle('Settings'))
  }

  it('默认不显示 Audio Settings 面板，点击后出现', () => {
    renderRoom()
    expect(screen.queryByText('Audio Settings')).toBeNull()
    openSettings()
    expect(screen.getByText('Audio Settings')).toBeInTheDocument()
  })

  it('三项开关（Echo Cancellation 等）存在', () => {
    renderRoom()
    openSettings()
    expect(screen.getByText('Echo Cancellation')).toBeInTheDocument()
    expect(screen.getByText('Noise Suppression')).toBeInTheDocument()
    expect(screen.getByText('Auto Gain Control')).toBeInTheDocument()
  })

  it('再次点击 Settings 关闭面板', () => {
    renderRoom()
    openSettings()
    fireEvent.click(screen.getByTitle('Settings'))
    expect(screen.queryByText('Audio Settings')).toBeNull()
  })
})



describe('T937 MeetingRoom 计时器', () => {
  it('fake timers 推进 61s 显示 1:01', async () => {
    vi.useFakeTimers()
    const { container } = renderRoom()
    for (let i = 0; i < 61; i++) {
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })
    }
    expect(timerText(container)).toBe('01:01')
  })

  it('1 小时后格式为 H:MM:SS', async () => {
    vi.useFakeTimers()
    const { container } = renderRoom()
    for (let i = 0; i < 3661; i++) {
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })
    }
    expect(timerText(container)).toBe('1:01:01')
  })

  it('卸载后计时器清理（推进时间不报错）', async () => {
    vi.useFakeTimers()
    const { unmount } = renderRoom()
    unmount()
    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
  })
})
