/**
 * T788: MeetingRoom.tsx 组件直测补齐（≥26 条新增，两树双落）
 * 基线去重：既有 T749 直测在 tests/meeting/MeetingRoom.test.tsx（37 条，标题/hook入参/
 * onError toast/空·连接态/卡片基础渲染/静音标签/挂断/设置基础切换/复制写剪贴板/
 * MeetingTimer 0→1min 与 >1h/单流分析器+满格），本文件只测其未覆盖分支：
 * 连接矩阵组合态、按人独立音量与 >30 阈值边界、isSpeaking 标志被派生音量覆盖、
 * 分析器生命周期(增删/复用/清理)、复制 copied 态生命周期与失败路径、计时器整点格式
 * 与卸载清理、设置开关 knob 派生与重开保持、重渲染参与者变更等。
 * 源码差异（两树如实记录）：workspace 用 next/image（线下 <img> 桩），部署树用原生 <img>；
 * 本文件按 alt/src 可查询断言，不依赖 width/height 属性，两树均可跑。
 * 源码无 host/role 字段（MeetingParticipant 无 isHost），host 标识不测——见报告缺陷说明。
 */
import React from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('lucide-react', () => {
  const mk = (n: string) => (p: any) => React.createElement('span', { 'data-lucide': n, ...p })
  return { Mic: mk('Mic'), MicOff: mk('MicOff'), Phone: mk('Phone'), Users: mk('Users'), Settings: mk('Settings'), Copy: mk('Copy'), Check: mk('Check') }
})
const mockState = {
  isConnected: true, isConnecting: false, isMuted: false,
  participants: new Map<string, any>(), remoteStreams: new Map<string, any>(),
}
const mockToggleMute = vi.fn(async () => {})
const mockLeave = vi.fn(async () => {})
const mockGetAudioElement = vi.fn((_id: string) => null)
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

// --- AudioContext 替身：每 participant 一个独立 analyzer（fill 可控） ---
interface FakeAnalyzer { fftSize: number; smoothingTimeConstant: number; frequencyBinCount: number; fill: number; getByteFrequencyData: any; disconnect: any }
const createdAnalyzers: FakeAnalyzer[] = []
const createdSources: any[] = []
const contexts: any[] = []
class MockAudioContext {
  createMediaStreamSource = vi.fn((stream: any) => { const s = { stream, connect: vi.fn(), disconnect: vi.fn() }; createdSources.push(s); return s })
  createAnalyser = vi.fn(() => {
    const a: FakeAnalyzer = {
      fftSize: 0, smoothingTimeConstant: 0, frequencyBinCount: 4, fill: 255,
      getByteFrequencyData: vi.fn((arr: any) => arr.fill(a.fill)),
      disconnect: vi.fn(),
    }
    createdAnalyzers.push(a); return a
  })
  close = vi.fn()
  constructor() { contexts.push(this) }
}
;(window as any).AudioContext = MockAudioContext as any

import MeetingRoom from '@/components/meeting/MeetingRoom'

const p = (id: string, name: string, extra: any = {}) => ({ id, name, audioEnabled: true, isSpeaking: false, joinedAt: new Date(), ...extra })
const baseProps = { roomId: 'room-788', token: 'tok', userId: 'u1', userName: 'Me' }
function renderRoom(props: any = {}) { return render(<MeetingRoom {...baseProps} {...props} />) }
function rerenderRoom(r: any, props: any = {}) { r.rerender(<MeetingRoom {...baseProps} {...props} />) }
const fills = () => createdAnalyzers.map(a => (a.getByteFrequencyData as any).mock?.calls?.length ?? 0)
const pulseCount = (c: HTMLElement) => c.querySelectorAll('.animate-pulse').length
const fillWidths = (c: HTMLElement) => Array.from(c.querySelectorAll('[style*="width"]')).map(el => (el as HTMLElement).style.width)

beforeEach(() => {
  vi.clearAllMocks()
  createdAnalyzers.length = 0; createdSources.length = 0; contexts.length = 0
  mockState.isConnected = true; mockState.isConnecting = false; mockState.isMuted = false
  mockState.participants = new Map(); mockState.remoteStreams = new Map()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('T788 连接状态矩阵组合', () => {
  it('connecting+未连接: 连接中遮罩 + 麦克风禁用 + 两处离开均禁用 + 无等待态', () => {
    mockState.isConnecting = true; mockState.isConnected = false
    renderRoom()
    expect(screen.getByText('Connecting to meeting...')).toBeTruthy()
    expect(screen.queryByText('Waiting for participants')).toBeNull()
    expect(screen.getByTitle('Mute microphone')).toBeDisabled()
    const leaves = screen.getAllByRole('button', { name: /Leave/ })
    expect(leaves.length).toBeGreaterThanOrEqual(1)
    leaves.forEach(b => expect(b).toBeDisabled())
    expect(screen.getByTitle('Leave meeting')).toBeDisabled()
  })
  it('connecting 时即使有参与人也不渲染卡片网格，但侧边栏仍列参与人', () => {
    mockState.isConnecting = true
    mockState.participants = new Map([['a', p('a', 'Alice Smith')]])
    renderRoom()
    expect(screen.queryByRole('heading', { name: 'Alice Smith' })).toBeNull()
    expect(screen.getByText('1 in meeting')).toBeTruthy()
    expect(screen.getAllByText('Alice Smith').length).toBe(1)
  })
  it('已连接+已静音: 麦克风标题 Unmute 且按钮未被 disabled（仅连接态禁用）', () => {
    mockState.isMuted = true; mockState.isConnected = true
    renderRoom()
    expect(screen.getByTitle('Unmute microphone')).not.toBeDisabled()
  })
})

describe('T788 参与者渲染派生', () => {
  it('N 名参与人渲染 N 个三级标题（卡片），侧边栏另有同名项', () => {
    mockState.participants = new Map([['a', p('a', 'A One')], ['b', p('b', 'B Two')], ['c', p('c', 'C Three')]])
    renderRoom()
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBe(3)
    for (const n of ['A One', 'B Two', 'C Three']) expect(screen.getAllByText(n).length).toBe(2)
    expect(screen.getByText('3 in meeting')).toBeTruthy()
  })
  it('混合静音: Active 仅侧边栏 1 次；静音者 Muted 出现在卡片+侧边栏共 2 次', () => {
    mockState.participants = new Map([['a', p('a', 'Active Ann')], ['b', p('b', 'Muted Max', { audioEnabled: false })]])
    renderRoom()
    expect(screen.getAllByText('Active').length).toBe(1)
    expect(screen.getAllByText('Muted').length).toBe(2)
  })
  it('仅有 email 的参与人邮箱恰出现 1 次（只在卡片，侧边栏不渲染 email）', () => {
    mockState.participants = new Map([['a', p('a', 'With Mail', { email: 'w@x.com' })], ['b', p('b', 'No Mail')]])
    renderRoom()
    expect(screen.getAllByText('w@x.com').length).toBe(1)
  })
  it('连字符名缩写: mary-jane watson → MW（仅空格分词取首字），卡片+侧边栏各 1 次', () => {
    mockState.participants = new Map([['a', p('a', 'mary-jane watson')]])
    renderRoom()
    expect(screen.getAllByText('MW').length).toBe(2)
  })
  it('有 avatar: 卡片与侧边栏各渲染 1 张 img（alt=姓名，共 2 次），src 均指向 avatar', () => {
    mockState.participants = new Map([['a', p('a', 'Carol Danvers', { avatar: '/avatars/carol.png' })]])
    renderRoom()
    const imgs = screen.getAllByAltText('Carol Danvers') as HTMLImageElement[]
    expect(imgs.length).toBe(2)
    imgs.forEach(img => expect(img.src).toContain('/avatars/carol.png'))
  })
  it('无 avatar: 不渲染任何 img（纯缩写回退）', () => {
    mockState.participants = new Map([['a', p('a', 'No Avatar')]])
    renderRoom()
    expect(screen.queryByAltText('No Avatar')).toBeNull()
  })
  it('重渲染参与者变更: Alice 被 Bob 替换后旧名消失、新计数生效', () => {
    mockState.participants = new Map([['a', p('a', 'Alice Old')]])
    const r = renderRoom()
    expect(screen.getAllByText('Alice Old').length).toBe(2)
    mockState.participants = new Map([['b', p('b', 'Bob New')]])
    rerenderRoom(r)
    expect(screen.queryByText('Alice Old')).toBeNull()
    expect(screen.getAllByText('Bob New').length).toBe(2)
  })
  it('重渲染清空参与者: 回到等待态且侧边栏计数归 0', () => {
    mockState.participants = new Map([['a', p('a', 'Temp Person')]])
    const r = renderRoom()
    mockState.participants = new Map()
    rerenderRoom(r)
    expect(screen.getByText('Waiting for participants')).toBeTruthy()
    expect(screen.getByText('0 in meeting')).toBeTruthy()
  })
  it('关闭侧边栏不影响网格卡片（标题仍在）', async () => {
    mockState.participants = new Map([['a', p('a', 'Grid Keeper')]])
    renderRoom()
    await fireEvent.click(screen.getByTitle('Toggle participant list'))
    expect(screen.queryByText('1 in meeting')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Grid Keeper' })).toBeTruthy()
  })
})

describe('T788 音频级别派生与阈值 (isSpeaking = level > 30)', () => {
  it('participant.isSpeaking=true 但无音频流: 不显示 speaking 圈，填充宽度 0%', () => {
    mockState.participants = new Map([['a', p('a', 'Flag Speaker', { isSpeaking: true })]])
    const { container } = renderRoom()
    expect(pulseCount(container)).toBe(0)
    expect(fillWidths(container)).toContain('0%')
  })
  it('临界下侧 fill=76 → level≈29.8% 不触发 speaking 圈', () => {
    vi.useFakeTimers()
    mockState.participants = new Map([['peer1', p('peer1', 'Edge Low')]])
    mockState.remoteStreams = new Map([['peer1', {} as any]])
    const { container } = renderRoom()
    createdAnalyzers.forEach(a => { a.fill = 76 })
    act(() => vi.advanceTimersByTime(100))
    expect(pulseCount(container)).toBe(0)
    const w = parseFloat(fillWidths(container)[0] || '0')
    expect(w).toBeGreaterThan(29); expect(w).toBeLessThan(30)
  })
  it('临界上侧 fill=77 → level≈30.2% 触发 speaking 圈', () => {
    vi.useFakeTimers()
    mockState.participants = new Map([['peer1', p('peer1', 'Edge High')]])
    mockState.remoteStreams = new Map([['peer1', {} as any]])
    const { container } = renderRoom()
    createdAnalyzers.forEach(a => { a.fill = 77 })
    act(() => vi.advanceTimersByTime(100))
    expect(pulseCount(container)).toBe(1)
  })
  it('静音流 fill=0: 轮询后宽度仍 0% 且无 speaking 圈', () => {
    vi.useFakeTimers()
    mockState.participants = new Map([['peer1', p('peer1', 'Silent Sam')]])
    mockState.remoteStreams = new Map([['peer1', {} as any]])
    const { container } = renderRoom()
    createdAnalyzers.forEach(a => { a.fill = 0 })
    act(() => vi.advanceTimersByTime(300))
    expect(pulseCount(container)).toBe(0)
    expect(fillWidths(container)).toContain('0%')
  })
  it('双人独立音量: 仅高音量者有 speaking 圈（analyzer 按流独立派生）', () => {
    vi.useFakeTimers()
    mockState.participants = new Map([['p1', p('p1', 'Loud One')], ['p2', p('p2', 'Quiet Two')]])
    mockState.remoteStreams = new Map([['p1', {} as any], ['p2', {} as any]])
    const { container } = renderRoom()
    expect(createdAnalyzers.length).toBe(2)
    createdAnalyzers[0].fill = 255; createdAnalyzers[1].fill = 0
    act(() => vi.advanceTimersByTime(100))
    expect(pulseCount(container)).toBe(1)
    expect(fillWidths(container)).toContain('100%')
    expect(fillWidths(container)).toContain('0%')
  })
  it('有远端流但无对应参与人: 仍取音频元素、建分析器，但不渲染卡片/不报错', () => {
    mockState.remoteStreams = new Map([['ghost', {} as any]])
    renderRoom()
    expect(mockGetAudioElement).toHaveBeenCalledWith('ghost')
    expect(createdAnalyzers.length).toBe(1)
    expect(screen.getByText('Waiting for participants')).toBeTruthy()
  })
  it('多个远端流: getAudioElement 对每个 peerId 各调用 1 次', () => {
    mockState.remoteStreams = new Map([['x', {} as any], ['y', {} as any], ['z', {} as any]])
    renderRoom()
    for (const id of ['x', 'y', 'z']) expect(mockGetAudioElement).toHaveBeenCalledWith(id)
    expect(mockGetAudioElement.mock.calls.length).toBe(3)
  })
})

describe('T788 AudioLevelMonitor 生命周期', () => {
  it('流移除后对应 analyzer 被 disconnect（清理过期分析器分支）', () => {
    mockState.remoteStreams = new Map([['peer1', {} as any]])
    const r = renderRoom()
    const a = createdAnalyzers[0]
    expect(a).toBeTruthy()
    mockState.remoteStreams = new Map()
    rerenderRoom(r)
    expect(a.disconnect).toHaveBeenCalled()
  })
  it('同 Map 对象重渲染不重复创建分析器（已有 analyzer 跳过分支）', () => {
    const streams = new Map([['peer1', {} as any]])
    mockState.remoteStreams = streams
    const r = renderRoom()
    const n = createdAnalyzers.length
    rerenderRoom(r)
    expect(createdAnalyzers.length).toBe(n)
  })
  it('新增流时为新 peer 建第二分析器并 connect，旧分析器保留', () => {
    mockState.remoteStreams = new Map([['peer1', {} as any]])
    const r = renderRoom()
    expect(createdAnalyzers.length).toBe(1)
    mockState.remoteStreams = new Map([['peer1', {} as any], ['peer2', {} as any]])
    rerenderRoom(r)
    expect(createdAnalyzers.length).toBeGreaterThanOrEqual(2)
    expect(createdSources.length).toBeGreaterThanOrEqual(2)
    expect(createdAnalyzers[0].disconnect).not.toHaveBeenCalled()
  })
  it('卸载时 AudioContext.close 被调用', () => {
    const { unmount } = renderRoom()
    expect(contexts.length).toBeGreaterThanOrEqual(1)
    unmount()
    expect(contexts[0].close).toHaveBeenCalled()
  })
})

describe('T788 控制栏交互派生', () => {
  it('未连接点击已禁用的麦克风按钮不触发 toggleMute', async () => {
    mockState.isConnected = false
    renderRoom()
    await fireEvent.click(screen.getByTitle('Mute microphone'))
    expect(mockToggleMute).not.toHaveBeenCalled()
  })
  it('已连接时连点两次麦克风 → toggleMute 调用 2 次', async () => {
    renderRoom()
    const btn = screen.getByTitle('Mute microphone')
    await fireEvent.click(btn); await fireEvent.click(btn)
    expect(mockToggleMute).toHaveBeenCalledTimes(2)
  })
  it('挂断顺序: leaveMeeting 先于 onLeave 被调用（invocationCallOrder）', async () => {
    const onLeave = vi.fn()
    mockLeave.mockClear()
    renderRoom({ onLeave })
    await fireEvent.click(screen.getByTitle('Leave meeting'))
    expect(mockLeave.mock.invocationCallOrder[0]).toBeLessThan(onLeave.mock.invocationCallOrder[0])
  })
})

describe('T788 设置面板派生', () => {
  it('三开关 knob 初始均带 translate-x-6（开启态派生）', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Settings'))
    for (const l of ['Echo Cancellation', 'Noise Suppression', 'Auto Gain Control']) {
      const knob = screen.getByText(l).closest('div')!.querySelector('button > div')!
      expect(knob.className).toContain('translate-x-6')
    }
  })
  it('关 Echo 后其 knob 不再带 translate-x-6，其余两项仍带', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Settings'))
    const knob = (l: string) => screen.getByText(l).closest('div')!.querySelector('button > div')!
    await fireEvent.click(screen.getByText('Echo Cancellation').closest('div')!.querySelector('button')!)
    expect(knob('Echo Cancellation').className).not.toContain('translate-x-6')
    expect(knob('Noise Suppression').className).toContain('translate-x-6')
    expect(knob('Auto Gain Control').className).toContain('translate-x-6')
  })
  it('开关状态在面板关闭再打开后保持（状态在父组件 audioSettings）', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Settings'))
    await fireEvent.click(screen.getByText('Auto Gain Control').closest('div')!.querySelector('button')!)
    await fireEvent.click(screen.getByTitle('Settings'))
    expect(screen.queryByText('Audio Settings')).toBeNull()
    await fireEvent.click(screen.getByTitle('Settings'))
    const knob = screen.getByText('Auto Gain Control').closest('div')!.querySelector('button > div')!
    expect(knob.className).not.toContain('translate-x-6')
  })
  it('点击 knob 子元素也能切换开关（冒泡到 button onClick）', async () => {
    renderRoom(); await fireEvent.click(screen.getByTitle('Settings'))
    const knob = screen.getByText('Noise Suppression').closest('div')!.querySelector('button > div')!
    await fireEvent.click(knob)
    expect(knob.className).not.toContain('translate-x-6')
  })
})

describe('T788 RoomId 复制生命周期', () => {
  it('复制成功后图标变 Check，2s 后回到 Copy', async () => {
    vi.useFakeTimers()
    const { container } = renderRoom()
    await act(async () => { fireEvent.click(screen.getByTitle('Copy room ID')) })
    expect(container.querySelector('[data-lucide="Check"]')).toBeTruthy()
    act(() => vi.advanceTimersByTime(2000))
    expect(container.querySelector('[data-lucide="Check"]')).toBeNull()
    expect(container.querySelector('[data-lucide="Copy"]')).toBeTruthy()
  })
  it('剪贴板写入拒绝时不切 Check 态、不抛错给用户（catch 分支）', async () => {
    ;(navigator.clipboard.writeText as any).mockRejectedValueOnce(new Error('denied'))
    const { container } = renderRoom()
    await act(async () => { fireEvent.click(screen.getByTitle('Copy room ID')) })
    expect(container.querySelector('[data-lucide="Check"]')).toBeNull()
    expect(container.querySelector('[data-lucide="Copy"]')).toBeTruthy()
  })
  it('Room ID 文本与复制按钮各点击 1 次 → writeText 累计 2 次且参数均为当前 roomId', async () => {
    renderRoom({ roomId: 'xyz-788' })
    await fireEvent.click(screen.getByText('xyz-788'))
    await fireEvent.click(screen.getByTitle('Copy room ID'))
    const calls = (navigator.clipboard.writeText as any).mock.calls
    expect(calls.length).toBe(2)
    expect(calls[0][0]).toBe('xyz-788'); expect(calls[1][0]).toBe('xyz-788')
  })
})

describe('T788 MeetingTimer 派生补充', () => {
  it('恰满 3600s 显示 1:00:00', () => {
    vi.useFakeTimers(); renderRoom()
    act(() => vi.advanceTimersByTime(3600000))
    expect(screen.getByText('1:00:00')).toBeTruthy()
  })
  it('600s 显示 10:00（分钟两位数不补零截断到个位）', () => {
    vi.useFakeTimers(); renderRoom()
    act(() => vi.advanceTimersByTime(600000))
    expect(screen.getByText('10:00')).toBeTruthy()
  })
  it('卸载时清理计时器 interval（clearInterval 被调用且卸载后推进不报错）', () => {
    vi.useFakeTimers()
    const spy = vi.spyOn(window, 'clearInterval')
    const { unmount } = renderRoom()
    unmount()
    expect(spy).toHaveBeenCalled()
    expect(() => act(() => vi.advanceTimersByTime(5000))).not.toThrow()
  })
})

describe('T788 hook 入参补充', () => {
  it('hook 收到自定义 roomId/token/userId/userName 透传（与 T749 默认值用例去重：自定义组合）', () => {
    renderRoom({ roomId: 'r-9', token: 'tok-9', userId: 'u-9', userName: 'Niner' })
    expect(capturedOpts).toMatchObject({ roomId: 'r-9', token: 'tok-9', userId: 'u-9', userName: 'Niner', autoJoin: true })
  })
  it('组件未传 onParticipantJoined 等可选回调（源码只传 onError）', () => {
    renderRoom()
    expect(capturedOpts.onParticipantJoined).toBeUndefined()
    expect(capturedOpts.onParticipantLeft).toBeUndefined()
    expect(capturedOpts.onMuteStateChanged).toBeUndefined()
  })
})
