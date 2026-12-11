/**
 * T749: MeetingRoom.tsx 覆盖测试 (workspace + 7zi-project 双树)
 * 被测签名 (经源码确认): props {roomId, token, userId, userName, meetingTitle?, onLeave?}
 * 依赖边界 mock: '@/hooks/useWebRTCMeeting' (hook 外部层), '@/stores/uiStore' toast, AudioContext (jsdom 无)
 * workspace 用 next/image, 7zi 用 <img> —— 均按可查询 img/alt 断言, 不 mock next/image 渲染逻辑本身外其余派生真跑.
 */
import React from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// lucide 图标为外部边界: 7zi 树 setup 的 lucide mock 导出不全, 本文件显式桩齐 (仅图标渲染, 不影响被测状态机)
vi.mock('lucide-react', () => {
  const mk = (n: string) => (p: any) => React.createElement('span', { 'data-lucide': n, ...p })
  return { Mic: mk('Mic'), MicOff: mk('MicOff'), Phone: mk('Phone'), Users: mk('Users'), Settings: mk('Settings'), Copy: mk('Copy'), Check: mk('Check') }
})
// ---- mock useWebRTCMeeting ----
const mockState = {
  isConnected: true, isConnecting: false, isMuted: false,
  participants: new Map<string, any>(), remoteStreams: new Map<string, any>(),
}
const mockToggleMute = vi.fn(async () => {})
const mockLeave = vi.fn(async () => {})
const mockGetAudioElement = vi.fn(() => null)
let capturedOpts: any = null
vi.mock('@/hooks/useWebRTCMeeting', () => ({
  useWebRTCMeeting: (opts: any) => {
    capturedOpts = opts
    return {
      ...mockState,
      joinMeeting: vi.fn(async () => {}),
      leaveMeeting: mockLeave,
      toggleMute: mockToggleMute,
      getAudioElement: mockGetAudioElement,
    }
  },
}))
const mockToastError = vi.fn()
vi.mock('@/stores/uiStore', () => ({ toast: { error: (...a: any[]) => mockToastError(...a) } }))

const closeFn = vi.fn()
const analyzer = { fftSize: 0, smoothingTimeConstant: 0, frequencyBinCount: 4, getByteFrequencyData: vi.fn((arr: any) => arr.fill(255)), disconnect: vi.fn() }
const source = { connect: vi.fn(), disconnect: vi.fn() }
class MockAudioContext {
  createMediaStreamSource = vi.fn(() => source)
  createAnalyser = vi.fn(() => analyzer)
  close = closeFn
}
;(window as any).AudioContext = MockAudioContext as any

import MeetingRoom from '@/components/meeting/MeetingRoom'

const p = (id: string, name: string, extra: any = {}) => ({
  id, name, audioEnabled: true, isSpeaking: false, joinedAt: new Date(), ...extra,
})
const baseProps = { roomId: 'room-42', token: 'tok', userId: 'u1', userName: 'Me' }
function renderRoom(props: any = {}) {
  return render(<MeetingRoom {...baseProps} {...props} />)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockState.isConnected = true; mockState.isConnecting = false; mockState.isMuted = false
  mockState.participants = new Map(); mockState.remoteStreams = new Map()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
})
afterEach(() => vi.useRealTimers())

describe('渲染与标题', () => {
  it('默认标题 Voice Meeting', () => { renderRoom(); expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Voice Meeting') })
  it('自定义 meetingTitle', () => { renderRoom({ meetingTitle: '周会' }); expect(screen.getByText('周会')).toBeTruthy() })
  it('显示 Room ID 标签与值', () => { renderRoom(); expect(screen.getByText('Room ID:')).toBeTruthy(); expect(screen.getByText('room-42')).toBeTruthy() })
  it('hook 以 props + autoJoin:true + onError 调用', () => {
    renderRoom(); expect(capturedOpts).toMatchObject({ roomId: 'room-42', token: 'tok', userId: 'u1', userName: 'Me', autoJoin: true })
    expect(typeof capturedOpts.onError).toBe('function')
  })
  it('onError 回调触发 toast.error(message, Meeting Error, 5000)', () => {
    renderRoom(); act(() => capturedOpts.onError(new Error('boom')))
    expect(mockToastError).toHaveBeenCalledWith('boom', 'Meeting Error', { duration: 5000 })
  })
  it('onError 空 message 降级文案', () => {
    renderRoom(); act(() => capturedOpts.onError(new Error('')))
    expect(mockToastError).toHaveBeenCalledWith('An error occurred', 'Meeting Error', { duration: 5000 })
  })
})

describe('状态分支', () => {
  it('isConnecting 显示 Connecting to meeting... 且不显示等待态', () => {
    mockState.isConnecting = true; renderRoom()
    expect(screen.getByText('Connecting to meeting...')).toBeTruthy()
    expect(screen.queryByText('Waiting for participants')).toBeNull()
  })
  it('isConnecting 时 Leave 按钮 disabled', () => {
    mockState.isConnecting = true; renderRoom()
    expect(screen.getAllByRole('button', { name: /Leave/ })[0]).toBeDisabled()
  })
  it('空参与人显示 Waiting for participants + 邀请提示', () => {
    renderRoom(); expect(screen.getByText('Waiting for participants')).toBeTruthy()
    expect(screen.getByText('Share the room ID to invite others')).toBeTruthy()
  })
  it('侧边栏空态计数 0 in meeting', () => { renderRoom(); expect(screen.getByText('0 in meeting')).toBeTruthy() })
  it('有参与人时渲染卡片姓名与邮箱', () => {
    mockState.participants = new Map([['a', p('a', 'Alice Smith', { email: 'a@x.com' })]])
    renderRoom(); expect(screen.getAllByText('Alice Smith').length).toBeGreaterThanOrEqual(1); expect(screen.getByText('a@x.com')).toBeTruthy()
  })
  it('无 email 时不渲染邮箱段', () => {
    mockState.participants = new Map([['a', p('a', 'Bob')]])
    renderRoom(); expect(screen.queryByText(/@/)).toBeNull()
  })
  it('头像缩写取名字首字母大写至多2字符 (卡片+侧边栏)', () => {
    mockState.participants = new Map([['a', p('a', 'alice wonder land')]])
    renderRoom(); expect(screen.getAllByText('AW').length).toBe(2)
  })
  it('单名缩写单字母', () => {
    mockState.participants = new Map([['a', p('a', 'Madonna')]])
    renderRoom(); expect(screen.getAllByText('M').length).toBeGreaterThanOrEqual(1)
  })
  it('有 avatar 时渲染 img alt=name', () => {
    mockState.participants = new Map([['a', p('a', 'Carol', { avatar: '/c.png' })]])
    renderRoom(); const imgs = screen.getAllByAltText('Carol'); expect(imgs.length).toBeGreaterThanOrEqual(1)
    expect((imgs[0] as HTMLImageElement).src).toContain('/c.png')
  })
  it('静音参与人: 卡片 Muted + 侧边栏 Muted', () => {
    mockState.participants = new Map([['a', p('a', 'Dan', { audioEnabled: false })]])
    renderRoom(); expect(screen.getAllByText('Muted').length).toBeGreaterThanOrEqual(2)
  })
  it('未静音: 侧边栏 Active', () => {
    mockState.participants = new Map([['a', p('a', 'Eve')]])
    renderRoom(); expect(screen.getAllByText('Active').length).toBeGreaterThanOrEqual(1)
  })
  it('多参与人计数 N in meeting', () => {
    mockState.participants = new Map([['a', p('a', 'A One')], ['b', p('b', 'B Two')]])
    renderRoom(); expect(screen.getByText('2 in meeting')).toBeTruthy()
  })
})

describe('控制栏交互', () => {
  it('未静音时麦克风按钮 title=Mute microphone, 点击调 toggleMute', async () => {
    renderRoom(); const btn = screen.getByTitle('Mute microphone')
    await fireEvent.click(btn); expect(mockToggleMute).toHaveBeenCalledTimes(1)
  })
  it('静音时 title=Unmute microphone', () => {
    mockState.isMuted = true; renderRoom(); expect(screen.getByTitle('Unmute microphone')).toBeTruthy()
  })
  it('未连接时麦克风按钮 disabled', () => {
    mockState.isConnected = false; renderRoom(); expect(screen.getByTitle('Mute microphone')).toBeDisabled()
  })
  it('切换侧边栏: 点击后 Participants 计数消失, 再点恢复', async () => {
    renderRoom(); expect(screen.getByText('0 in meeting')).toBeTruthy()
    await fireEvent.click(screen.getByTitle('Toggle participant list'))
    expect(screen.queryByText('0 in meeting')).toBeNull()
    await fireEvent.click(screen.getByTitle('Toggle participant list'))
    expect(screen.getByText('0 in meeting')).toBeTruthy()
  })
  it('底部 Leave (title=Leave meeting) 调 leaveMeeting 并回调 onLeave', async () => {
    const onLeave = vi.fn(); renderRoom({ onLeave })
    await fireEvent.click(screen.getByTitle('Leave meeting'))
    expect(mockLeave).toHaveBeenCalledTimes(1); expect(onLeave).toHaveBeenCalledTimes(1)
  })
  it('顶部 Leave 文字按钮同样离开', async () => {
    const onLeave = vi.fn(); renderRoom({ onLeave })
    await fireEvent.click(screen.getAllByRole('button', { name: /Leave/ })[0])
    expect(mockLeave).toHaveBeenCalledTimes(1); expect(onLeave).toHaveBeenCalledTimes(1)
  })
  it('无 onLeave 时离开不抛错', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Leave meeting')); expect(mockLeave).toHaveBeenCalled()
  })
  it('isConnecting 时底部 Leave meeting 按钮 disabled 且点击不调 leave', async () => {
    mockState.isConnecting = true; const onLeave = vi.fn(); renderRoom({ onLeave })
    const btn = screen.getByTitle('Leave meeting'); expect(btn).toBeDisabled()
    await fireEvent.click(btn); expect(mockLeave).not.toHaveBeenCalled(); expect(onLeave).not.toHaveBeenCalled()
  })
})

describe('设置面板', () => {
  it('默认不显示 Audio Settings, 点击 Settings 后显示三项', async () => {
    renderRoom(); expect(screen.queryByText('Audio Settings')).toBeNull()
    await fireEvent.click(screen.getByTitle('Settings'))
    for (const l of ['Echo Cancellation', 'Noise Suppression', 'Auto Gain Control']) expect(screen.getByText(l)).toBeTruthy()
  })
  it('再次点击 Settings 关闭面板', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Settings')); await fireEvent.click(screen.getByTitle('Settings'))
    expect(screen.queryByText('Audio Settings')).toBeNull()
  })
  it('切换 Echo Cancellation 开关 (class 含 bg-blue-600 -> 切换后消失)', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Settings'))
    const btn = screen.getByText('Echo Cancellation').closest('div')!.querySelector('button')!
    expect(btn.className).toContain('bg-blue-600')
    await fireEvent.click(btn); expect(btn.className).not.toContain('bg-blue-600')
    await fireEvent.click(btn); expect(btn.className).toContain('bg-blue-600')
  })
  it('三项开关独立切换互不影响', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Settings'))
    const get = (l: string) => screen.getByText(l).closest('div')!.querySelector('button')!
    await fireEvent.click(get('Noise Suppression'))
    expect(get('Noise Suppression').className).not.toContain('bg-blue-600')
    expect(get('Echo Cancellation').className).toContain('bg-blue-600')
    expect(get('Auto Gain Control').className).toContain('bg-blue-600')
  })
})

describe('RoomId 复制', () => {
  it('点击复制按钮写剪贴板 roomId', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Copy room ID'))
    expect((navigator.clipboard.writeText as any)).toHaveBeenCalledWith('room-42')
  })
  it('点击 Room ID 文本同样复制', async () => {
    renderRoom(); await fireEvent.click(screen.getByText('room-42'))
    expect((navigator.clipboard.writeText as any)).toHaveBeenCalledWith('room-42')
  })
})

describe('MeetingTimer (fake timers)', () => {
  it('初始 00:00, 1s 后 00:01, 满分钟 01:00', () => {
    vi.useFakeTimers(); renderRoom()
    expect(screen.getByText('00:00')).toBeTruthy()
    act(() => vi.advanceTimersByTime(1000)); expect(screen.getByText('00:01')).toBeTruthy()
    act(() => vi.advanceTimersByTime(59000)); expect(screen.getByText('01:00')).toBeTruthy()
  })
  it('超过 1 小时格式 H:MM:SS', () => {
    vi.useFakeTimers(); renderRoom()
    act(() => vi.advanceTimersByTime(3661000)); expect(screen.getByText('1:01:01')).toBeTruthy()
  })
})

describe('AudioLevelMonitor 外部边界', () => {
  it('remoteStreams 每流调用 getAudioElement(peerId)', () => {
    mockState.remoteStreams = new Map([['peer1', {} as any]])
    renderRoom(); expect(mockGetAudioElement).toHaveBeenCalledWith('peer1')
  })
  it('有远端流时创建分析器 fftSize=256 并接入', () => {
    const stream = {} as any
    mockState.remoteStreams = new Map([['peer1', stream]])
    const { unmount } = renderRoom()
    expect(analyzer.fftSize).toBe(256); expect(analyzer.smoothingTimeConstant).toBe(0.8)
    unmount(); expect(closeFn).toHaveBeenCalled()
  })
  it('100ms 轮询后 speaking 指示 (>30): 满格数据 255 -> 音量100% 卡片含 speaking 圈', () => {
    vi.useFakeTimers()
    mockState.participants = new Map([['peer1', p('peer1', 'Frank')]])
    mockState.remoteStreams = new Map([['peer1', {} as any]])
    const { container } = renderRoom()
    act(() => vi.advanceTimersByTime(100))
    expect(container.querySelector('.animate-pulse')).toBeTruthy()
    const fill = container.querySelector('[style*="width"]') as HTMLElement
    // audioLevelFill 以 style width 呈现
    expect(container.innerHTML).toContain('width: 100%')
  })
})
