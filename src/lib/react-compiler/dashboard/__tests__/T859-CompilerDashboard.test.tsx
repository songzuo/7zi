/**
 * T859 — src/lib/react-compiler/dashboard/CompilerDashboard.tsx
 * 导出: ReactCompilerToggle, ComponentScannerDashboard
 *
 * 只桩外部边界:
 *  - ../config/compiler.config 的 getReactCompilerConfig → vi.fn 可编程返回
 *    (仅桩该函数,类型从真实模块 import type 不影响运行时; resolveCompilerMode 等其余导出
 *     在桩模块中以最小实现占位,被测组件只用 getReactCompilerConfig,故无影响)
 *  - window.alert → spy 记录文案
 *  - ComponentScannerDashboard.runScan 内部 setTimeout(2000) 为源码硬编码模拟延迟:
 *    用 vi.useFakeTimers() 推进虚拟时钟,不真实 sleep;timers 在 afterEach 还原。
 * 组件逻辑(state 流转/分支/回调)全部真跑。事件用 fireEvent(user-event 在 fake timers 下需额外配置,仓库惯例两者皆有,此处 fireEvent 为主)。
 * 兼容性: 部署树旧版 Toggle 用 useEffect 加载配置 + loading 占位,工作树新版用 useState 初始化器同步派生。
 * 本测试只断言最终渲染态,不锁定首帧/调用次数差异,故两树同测通过(差异见报告)。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import type { ReactCompilerConfig } from '../../config/compiler.config'

const h = vi.hoisted(() => ({
  getConfig: vi.fn(),
}))

vi.mock('../../config/compiler.config', () => ({
  getReactCompilerConfig: h.getConfig,
}))

// 在 mock 后再 import 被测组件
import { ReactCompilerToggle, ComponentScannerDashboard } from '../CompilerDashboard'

const cfg = (p: Partial<ReactCompilerConfig> = {}): ReactCompilerConfig => ({
  enabled: false,
  mode: 'opt-out',
  exclude: ['node_modules'],
  options: { strictMode: true, sourceMaps: false, target: 'es2020' },
  ...p,
})

const alertSpy = () => window.alert as unknown as ReturnType<typeof vi.fn>

function toggleBtn(container: HTMLElement): HTMLButtonElement {
  // 开关按钮是 Toggle 内唯一的 button
  const b = container.querySelector('button')
  if (!b) throw new Error('toggle button not found')
  return b as HTMLButtonElement
}

beforeEach(() => {
  h.getConfig.mockReset()
  vi.spyOn(window, 'alert').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// --------------------------------------------------------------- Toggle 渲染
describe('ReactCompilerToggle rendering', () => {
  it('disabled: shows Disabled text, gray track, knob translate-x-1', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: false }))
    const { container } = render(<ReactCompilerToggle />)
    expect(screen.getByText('React Compiler')).toBeInTheDocument()
    expect(screen.getByText('Disabled - Using standard React compilation')).toBeInTheDocument()
    expect(toggleBtn(container).className).toContain('bg-gray-300')
    expect(container.querySelector('span')!.className).toContain('translate-x-1')
    expect(container.querySelector('span')!.className).not.toContain('translate-x-6')
  })

  it('disabled: no mode select, no active banner', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: false }))
    render(<ReactCompilerToggle />)
    expect(screen.queryByLabelText(/Compilation Mode/)).toBeNull()
    expect(screen.queryByText(/React Compiler is active/)).toBeNull()
    expect(document.querySelector('select')).toBeNull()
  })

  it('enabled: shows Enabled text, green track, knob translate-x-6', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true }))
    const { container } = render(<ReactCompilerToggle />)
    expect(screen.getByText('Enabled - Reduces unnecessary re-renders by 20-40%')).toBeInTheDocument()
    expect(toggleBtn(container).className).toContain('bg-green-500')
    expect(container.querySelector('span')!.className).toContain('translate-x-6')
  })

  it('enabled: shows Compilation Mode select + active banner', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode: 'opt-out' }))
    const { container } = render(<ReactCompilerToggle />)
    expect(screen.getByText('Compilation Mode')).toBeInTheDocument()
    expect(screen.getByText('✓ React Compiler is active and optimizing your components.')).toBeInTheDocument()
    expect(container.querySelector('select')).not.toBeNull()
  })

  it.each([
    ['opt-out', 'Opt-out (compile all except excluded)'],
    ['opt-in', 'Opt-in (only compile included)'],
  ] as const)('enabled mode=%s: select value & options rendered', (mode, _label) => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode }))
    const { container } = render(<ReactCompilerToggle />)
    const sel = container.querySelector('select') as HTMLSelectElement
    expect(sel.value).toBe(mode)
    const opts = Array.from(sel.querySelectorAll('option')).map(o => (o as HTMLOptionElement).value)
    expect(opts).toEqual(['opt-out', 'opt-in'])
    expect(sel.querySelector('option[value="opt-out"]')!.textContent).toBe('Opt-out (compile all except excluded)')
    expect(sel.querySelector('option[value="opt-in"]')!.textContent).toBe('Opt-in (only compile included)')
  })

  it('enabled mode=all (config union member): select has no matching option → value falls back (browser picks first), banner still shown — locked quirk', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode: 'all' }))
    const { container } = render(<ReactCompilerToggle />)
    const sel = container.querySelector('select') as HTMLSelectElement
    // React 受控 select value='all' 无对应 option 时 DOM 值为空字符串/首项,仅锁定存活+无选项
    expect(sel.querySelectorAll('option')).toHaveLength(2)
    expect(Array.from(sel.querySelectorAll('option')).map(o => (o as HTMLOptionElement).value)).not.toContain('all')
    expect(screen.getByText(/is active/)).toBeInTheDocument()
  })

  it('container/shell classes: card wrapper w/ rounded-lg bg-white p-6 shadow-md', () => {
    h.getConfig.mockReturnValue(cfg())
    const { container } = render(<ReactCompilerToggle />)
    expect(container.firstElementChild!.className).toContain('rounded-lg')
    expect(container.firstElementChild!.className).toContain('bg-white')
    expect(container.firstElementChild!.className).toContain('p-6')
    expect(container.firstElementChild!.className).toContain('shadow-md')
  })

  it('config extra fields (include/exclude/options) do not leak into UI text', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, include: ['src/x'], exclude: ['secret-path'], options: { strictMode: false, target: 'es2015' } }))
    const { container } = render(<ReactCompilerToggle />)
    expect(container.textContent).not.toContain('src/x')
    expect(container.textContent).not.toContain('secret-path')
    expect(container.textContent).not.toContain('es2015')
  })

  it('calls getReactCompilerConfig on mount (at least once)', () => {
    h.getConfig.mockReturnValue(cfg())
    render(<ReactCompilerToggle />)
    expect(h.getConfig).toHaveBeenCalled()
  })

  it('re-render with same mocked config is stable (no flip without click)', async () => {
    h.getConfig.mockReturnValue(cfg({ enabled: false }))
    const { rerender, container } = render(<ReactCompilerToggle />)
    rerender(<ReactCompilerToggle />)
    await waitFor(() => expect(screen.getByText(/Disabled/)).toBeInTheDocument())
    expect(toggleBtn(container).className).toContain('bg-gray-300')
  })
})

// --------------------------------------------------------------- Toggle 交互
describe('ReactCompilerToggle interaction', () => {
  it('click while disabled → enables: text/track/knob flip + banner+select appear', async () => {
    h.getConfig.mockReturnValue(cfg({ enabled: false, mode: 'opt-out' }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.click(toggleBtn(container))
    expect(screen.getByText('Enabled - Reduces unnecessary re-renders by 20-40%')).toBeInTheDocument()
    expect(toggleBtn(container).className).toContain('bg-green-500')
    expect(screen.getByText(/is active/)).toBeInTheDocument()
    expect(container.querySelector('select')).not.toBeNull()
  })

  it('click while disabled → alert enabled message (exact)', async () => {
    h.getConfig.mockReturnValue(cfg({ enabled: false }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.click(toggleBtn(container))
    expect(alertSpy()).toHaveBeenCalledTimes(1)
    expect(alertSpy()).toHaveBeenCalledWith('React Compiler enabled. Please rebuild the application.')
  })

  it('click while enabled → disables: text/track flip + banner/select removed', async () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.click(toggleBtn(container))
    expect(screen.getByText('Disabled - Using standard React compilation')).toBeInTheDocument()
    expect(toggleBtn(container).className).toContain('bg-gray-300')
    expect(container.querySelector('select')).toBeNull()
    expect(screen.queryByText(/is active/)).toBeNull()
  })

  it('click while enabled → alert disabled message (exact)', async () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.click(toggleBtn(container))
    expect(alertSpy()).toHaveBeenCalledWith('React Compiler disabled. Please rebuild the application.')
  })

  it('double click from disabled → back to disabled, two alerts in order', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: false }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.click(toggleBtn(container))
    fireEvent.click(toggleBtn(container))
    expect(screen.getByText(/Disabled - Using/)).toBeInTheDocument()
    expect(alertSpy().mock.calls.map((c: any[]) => c[0])).toEqual([
      'React Compiler enabled. Please rebuild the application.',
      'React Compiler disabled. Please rebuild the application.',
    ])
  })

  it('triple click from enabled → disabled (odd flips)', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.click(toggleBtn(container))
    fireEvent.click(toggleBtn(container))
    fireEvent.click(toggleBtn(container))
    expect(screen.getByText(/Disabled - Using/)).toBeInTheDocument()
    expect(alertSpy()).toHaveBeenCalledTimes(3)
  })

  it.each([false, true])('toggle parity: %s click(s) from %s-config end state', (startEnabled) => {
    // 参数化:两次点击后回到初始启用态(true→true, false→false 均为偶数次翻转)
    h.getConfig.mockReturnValue(cfg({ enabled: startEnabled }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.click(toggleBtn(container))
    fireEvent.click(toggleBtn(container))
    expect(screen.getByText(startEnabled ? /Enabled - Reduces/ : /Disabled - Using/)).toBeInTheDocument()
  })

  it('mode change opt-out → opt-in updates select value, does not alert, stays enabled', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode: 'opt-out' }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.change(container.querySelector('select')!, { target: { value: 'opt-in' } })
    expect((container.querySelector('select') as HTMLSelectElement).value).toBe('opt-in')
    expect(alertSpy()).not.toHaveBeenCalled()
    expect(screen.getByText(/Enabled - Reduces/)).toBeInTheDocument()
  })

  it('mode change opt-in → opt-out updates select value', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode: 'opt-in' }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.change(container.querySelector('select')!, { target: { value: 'opt-out' } })
    expect((container.querySelector('select') as HTMLSelectElement).value).toBe('opt-out')
  })

  it('mode changed then toggle off/on: mode retained in state (spread preserves mode)', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode: 'opt-out' }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.change(container.querySelector('select')!, { target: { value: 'opt-in' } })
    fireEvent.click(toggleBtn(container)) // off
    fireEvent.click(toggleBtn(container)) // on
    expect((container.querySelector('select') as HTMLSelectElement).value).toBe('opt-in')
  })

  it('mode change while enabled does not change enabled/track/banner', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode: 'opt-out' }))
    const { container } = render(<ReactCompilerToggle />)
    fireEvent.change(container.querySelector('select')!, { target: { value: 'opt-in' } })
    expect(toggleBtn(container).className).toContain('bg-green-500')
    expect(screen.getByText(/is active/)).toBeInTheDocument()
  })

  it('toggle click does not re-call getReactCompilerConfig (state-only flip)', () => {
    h.getConfig.mockReturnValue(cfg({ enabled: false }))
    const { container } = render(<ReactCompilerToggle />)
    const before = h.getConfig.mock.calls.length
    fireEvent.click(toggleBtn(container))
    // 新版: 初始化器只在挂载调用;旧版: effect 只挂载调用。点击不应新增调用
    expect(h.getConfig.mock.calls.length).toBe(before)
  })
})

// --------------------------------------------------------------- ScannerDashboard
describe('ComponentScannerDashboard', () => {
  it('initial render: title + Run Scan button enabled, no results grid', () => {
    render(<ComponentScannerDashboard />)
    expect(screen.getByText('Component Compatibility')).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: 'Run Scan' }) as HTMLButtonElement
    expect(btn.disabled).toBe(false)
    expect(screen.queryByText('Total Components')).toBeNull()
    expect(screen.queryByText('Compatible')).toBeNull()
    expect(screen.queryByText('Needs Updates')).toBeNull()
  })

  it('shell classes on card + button', () => {
    const { container } = render(<ComponentScannerDashboard />)
    expect(container.firstElementChild!.className).toContain('shadow-md')
    expect(screen.getByRole('button').className).toContain('bg-blue-500')
    expect(screen.getByRole('button').className).toContain('disabled:opacity-50')
  })

  it('click → Scanning... + disabled immediately (fake timers)', async () => {
    vi.useFakeTimers()
    render(<ComponentScannerDashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    const btn = screen.getByRole('button') as HTMLButtonElement
    expect(btn.textContent).toBe('Scanning...')
    expect(btn.disabled).toBe(true)
    expect(btn.className).toContain('disabled:opacity-50')
  })

  it('click → after 2000ms virtual: hardcoded results 150/135/15 + button restored', async () => {
    vi.useFakeTimers()
    render(<ComponentScannerDashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(screen.getByText('150')).toBeInTheDocument()
    expect(screen.getByText('135')).toBeInTheDocument()
    expect(screen.getByText('15')).toBeInTheDocument()
    expect(screen.getByText('Total Components')).toBeInTheDocument()
    expect(screen.getByText('Compatible')).toBeInTheDocument()
    expect(screen.getByText('Needs Updates')).toBeInTheDocument()
    const btn = screen.getByRole('button') as HTMLButtonElement
    expect(btn.textContent).toBe('Run Scan')
    expect(btn.disabled).toBe(false)
  })

  it('before timer fires results absent (1999ms boundary)', async () => {
    vi.useFakeTimers()
    render(<ComponentScannerDashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(1999) })
    expect(screen.queryByText('150')).toBeNull()
    expect(screen.getByRole('button').textContent).toBe('Scanning...')
  })

  it('result tiles styling buckets: total=gray, compatible=green text, incompatible=red', async () => {
    vi.useFakeTimers()
    const { container } = render(<ComponentScannerDashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    const getTile = (n: string) => screen.getByText(n).closest('div')!.parentElement!
    expect(container.querySelector('.bg-gray-50')).not.toBeNull()
    expect(container.querySelector('.bg-green-50')).not.toBeNull()
    expect(container.querySelector('.bg-red-50')).not.toBeNull()
    expect(screen.getByText('135').className).toContain('text-green-600')
    void getTile
  })

  it('second scan re-runs: scanning again then same hardcoded results (idempotent)', async () => {
    vi.useFakeTimers()
    render(<ComponentScannerDashboard />)
    const btn = () => screen.getByRole('button') as HTMLButtonElement
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(screen.getByText('150')).toBeInTheDocument()
    fireEvent.click(btn())
    expect(btn().textContent).toBe('Scanning...')
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(screen.getByText('150')).toBeInTheDocument()
    expect(screen.getByText('135')).toBeInTheDocument()
    expect(btn().disabled).toBe(false)
  })

  it('clicking disabled button during scan does not schedule duplicate result update (results unchanged)', async () => {
    vi.useFakeTimers()
    render(<ComponentScannerDashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    // disabled 按钮 fireEvent.click 在 jsdom 仍可能触发 handler(runScan 无 disabled 守卫,仅靠 disabled 属性);
    // 源码无额外守卫 —— 锁定: 再次点击仅重置 scanning=true,结果由同一 2000ms 路径给出,不崩溃
    fireEvent.click(screen.getByRole('button') as HTMLButtonElement)
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(screen.getByText('150')).toBeInTheDocument()
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false)
  })

  it('does not call getReactCompilerConfig (independent component)', () => {
    h.getConfig.mockReturnValue(cfg())
    render(<ComponentScannerDashboard />)
    expect(h.getConfig).not.toHaveBeenCalled()
  })

  it('both components co-render without interference', async () => {
    vi.useFakeTimers()
    h.getConfig.mockReturnValue(cfg({ enabled: true, mode: 'opt-in' }))
    render(<><ReactCompilerToggle /><ComponentScannerDashboard /></>)
    expect(screen.getByText('Enabled - Reduces unnecessary re-renders by 20-40%')).toBeInTheDocument()
    expect(screen.getByText('Component Compatibility')).toBeInTheDocument()
    // 扫描不影响开关态
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(screen.getByText('150')).toBeInTheDocument()
    expect(screen.getByText(/Enabled - Reduces/)).toBeInTheDocument()
  })

  it.each([150, 135, 15])('hardcoded result value %s present after scan', async (n) => {
    vi.useFakeTimers()
    render(<ComponentScannerDashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(screen.getByText(String(n))).toBeInTheDocument()
  })
})
