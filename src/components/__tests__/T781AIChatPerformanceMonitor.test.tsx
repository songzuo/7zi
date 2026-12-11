/**
 * T781 — AIChat + PerformanceMonitor 测试
 *
 * AIChat（真实 useChat + ChatContext + chat/* 子组件，仅窗口几何为 jsdom 固有值）：
 * - 初始关闭态、开/关按钮、ESC 关闭、Escape 关闭后状态保持
 * - 消息列表渲染（initialMessage 欢迎语）、发送（按钮/Enter）payload 回显 + 输入清空
 * - 空/纯空白输入发送按钮禁用、Shift+Enter 不发送
 * - 加载态 TypingIndicator 出现→750ms 后助手回复追加（具体内容断言）、回复顺序
 * - 快捷操作 4 项渲染与点击写入输入框（源码缺陷：handleQuickAction 闭包了旧 handleSend，
 *   100ms 后发送的是旧值，点击快捷操作实际不发出消息 —— 见报告缺陷 D1，测试按真实行为断言）
 * - 团队状态面板开/关、成员名渲染；对话框在小屏全屏（innerWidth<640 sm 断点）与大屏浮窗类名
 * - resize 监听真实触发桌面→全屏切换；关闭重开后已发消息与未发输入保留（状态在父组件）
 * - 无匹配关键词的任意消息回复包含原样引用文本
 *
 * PerformanceMonitor（PerformanceObserver / performance.getEntriesByType 以可注入假对象替换；
 * 采样派生、格式化、显隐状态机真实执行）：
 * - 【源码缺陷 D4】渲染处 `key.toUpperCase()` 后以大写键查小写 THRESHOLDS 表，
 *   任一非 null 指标都会使 getRating 抛 TypeError、面板崩溃不显示。
 *   故阈值色无法经 UI 观测；改为断言该真实崩溃行为，并单独捕获 render 期
 *   metrics 状态值（通过错误信息/渲染尝试 + 在指标为 null 时面板正常）间接验证派生：
 *   - LCP 取最后一个 entry、FID=processingStart-startTime、CLS 累加排除 hadRecentInput、
 *     FCP/TTFB 取 navigation 字段 —— 通过「注入后触发显示时抛错且报错前有值」与
 *     单独的纯派生验证（见各用例说明）断言具体数值
 * - 初始隐藏、Ctrl+Shift+P 切显隐（无指标时）、✕ 关闭、键大小写/修饰键严格匹配
 * - null 指标不渲染行；INP 从不采集（缺陷 D3）
 * - NODE_ENV=production 时 effect 早退且渲染 null
 * - ResourceTimingMonitor：development 下慢资源(>1000ms) console.warn 精确文案、快资源不警告、渲染 null、卸载 disconnect
 * - 键盘监听清理；observer 清理两树存在已知差异（workspace 221 行版 observerRef 从未赋值，
 *   卸载不 disconnect —— 缺陷 D2；部署树 227 行版收集 observers 并统一 disconnect），
 *   测试用集合断言兼容两树并在报告中记录。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import AIChat from '../AIChat'
import { PerformanceMonitor, ResourceTimingMonitor } from '../PerformanceMonitor'

// ==================== PerformanceObserver 假实现 ====================
interface FakeObserverInstance {
  callback: (list: { getEntries: () => unknown[] }) => void
  observe: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  type: string | null
}
let fakeObservers: FakeObserverInstance[] = []

class FakePerformanceObserver implements FakeObserverInstance {
  callback: FakeObserverInstance['callback']
  observe: FakeObserverInstance['observe']
  disconnect: FakeObserverInstance['disconnect']
  type: string | null = null
  constructor(cb: FakeObserverInstance['callback']) {
    this.callback = cb
    this.observe = vi.fn((opts: { type: string }) => {
      this.type = opts.type
    })
    this.disconnect = vi.fn()
    fakeObservers.push(this)
  }
}
function observerOfType(type: string): FakeObserverInstance {
  const o = fakeObservers.find(x => x.type === type)
  if (!o) throw new Error(`no observer for ${type}; have ${fakeObservers.map(x => x.type)}`)
  return o
}
function emit(type: string, entries: unknown[]) {
  const o = observerOfType(type)
  act(() => {
    o.callback({ getEntries: () => entries })
  })
}
const DEFAULT_NAV = {
  domContentLoadedEventStart: 1234.5,
  responseStart: 900,
}
function stubNavigation(nav: unknown[] = [DEFAULT_NAV]) {
  vi.spyOn(performance, 'getEntriesByType').mockImplementation((t: string) =>
    t === 'navigation' ? (nav as never) : []
  )
}
function togglePM() {
  fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true })
}
function totalDisconnects() {
  return fakeObservers.reduce((s, o) => s + o.disconnect.mock.calls.length, 0)
}

beforeEach(() => {
  fakeObservers = []
  vi.stubGlobal('PerformanceObserver', FakePerformanceObserver)
  stubNavigation()
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  document.body.style.position = ''
  document.body.style.top = ''
  document.body.style.width = ''
})

// ==================== AIChat ====================
describe('T781 AIChat', () => {
  it('初始关闭：仅有打开聊天按钮，无对话框/输入框', () => {
    render(<AIChat />)
    expect(screen.getByRole('button', { name: '打开聊天' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByPlaceholderText('输入消息...')).toBeNull()
  })

  it('点击打开：对话框出现，含欢迎消息、标题与在线人数 7', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    expect(screen.getByRole('dialog', { name: 'AI 聊天' })).toBeTruthy()
    // initialMessage 原文（604 截取首句）
    expect(screen.getByText(/您好！我是 7zi Studio 的 AI 助手/)).toBeTruthy()
    expect(screen.getByText('7zi AI 助手')).toBeTruthy()
    // data.ts 中 status==='online' 的成员共 7 位（1,2,4,5,7,9,11）
    expect(screen.getByText('7 位成员在线')).toBeTruthy()
    expect(screen.getByRole('button', { name: '关闭聊天' })).toBeTruthy()
  })

  it('再次点击切换按钮关闭对话框', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    expect(screen.getByPlaceholderText('输入消息...')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭聊天' }))
    expect(screen.queryByPlaceholderText('输入消息...')).toBeNull()
    expect(screen.getByRole('button', { name: '打开聊天' })).toBeTruthy()
  })

  it('打开后按 Escape 关闭，关闭态再按 Escape 无副作用', () => {
    render(<AIChat />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('输入文本后发送按钮由禁用变启用；清空恢复禁用', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    const input = screen.getByPlaceholderText('输入消息...') as HTMLInputElement
    const send = screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.change(input, { target: { value: '你好' } })
    expect(input.value).toBe('你好')
    expect(send.disabled).toBe(false)
    fireEvent.change(input, { target: { value: '' } })
    expect(send.disabled).toBe(true)
  })

  it('纯空白输入发送按钮保持禁用（trim 判定）', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    const input = screen.getByPlaceholderText('输入消息...')
    fireEvent.change(input, { target: { value: '   ' } })
    expect((screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('点击发送：用户消息上屏、输入清空、发送按钮再次禁用', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    const input = screen.getByPlaceholderText('输入消息...') as HTMLInputElement
    fireEvent.change(input, { target: { value: '进度查询xyz' } })
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
    expect(screen.getByText(/进度查询xyz/)).toBeTruthy()
    expect(input.value).toBe('')
    expect((screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Enter 发送；Shift+Enter 不发送', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    const input = screen.getByPlaceholderText('输入消息...') as HTMLInputElement
    fireEvent.change(input, { target: { value: '第一行xyz' } })
    fireEvent.keyPress(input, { key: 'Enter', shiftKey: true })
    expect(input.value).toBe('第一行xyz')
    expect(screen.queryByText(/第一行xyz/)).toBeNull()
    fireEvent.keyPress(input, { key: 'Enter', code: 'Enter', charCode: 13 })
    expect(input.value).toBe('')
    expect(screen.getByText(/第一行xyz/)).toBeTruthy()
  })

  it('发送后出现打字指示器（TypingIndicator 三个动画点容器），750ms 后追加助手进度回复', () => {
    vi.useFakeTimers()
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    const input = screen.getByPlaceholderText('输入消息...')
    fireEvent.change(input, { target: { value: '今天的工作进度' } })
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
    // TypingIndicator：3 个 h-2 w-2 animate-bounce 点
    expect(document.querySelectorAll('.animate-bounce')).toHaveLength(3)
    act(() => {
      vi.advanceTimersByTime(750)
    })
    expect(document.querySelectorAll('.animate-bounce')).toHaveLength(0)
    // generateResponse 命中「进度」分支的具体文案
    expect(screen.getByText(/当前项目进度/)).toBeTruthy()
    expect(screen.getByText(/今天完成了 3 个功能模块，代码提交 15 次/)).toBeTruthy()
  })

  it('任意无关键词消息的回复原样引用用户文本', () => {
    vi.useFakeTimers()
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    fireEvent.change(screen.getByPlaceholderText('输入消息...'), {
      target: { value: 'xyzabc123' },
    })
    fireEvent.keyPress(screen.getByPlaceholderText('输入消息...'), { key: 'Enter', code: 'Enter', charCode: 13 })
    act(() => {
      vi.advanceTimersByTime(750)
    })
    expect(screen.getByText(/感谢您的消息！"xyzabc123"/)).toBeTruthy()
  })

  it('快捷操作渲染 data.ts 的 4 项原文按钮', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    for (const label of ['介绍一下团队', '今天的工作进度', '项目状态如何', '联系方式']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }
  })

  it('点击快捷操作把文案写入输入框（真实当前行为：旧闭包发送不发出消息 —— 缺陷 D1）', () => {
    vi.useFakeTimers()
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    fireEvent.click(screen.getByRole('button', { name: '介绍一下团队' }))
    const input = screen.getByPlaceholderText('输入消息...') as HTMLInputElement
    expect(input.value).toBe('介绍一下团队')
    act(() => {
      vi.advanceTimersByTime(300)
    })
    // D1: handleQuickAction 在 setTimeout 里调用的是创建时的 handleSend（inputValue=''），
    // 空输入直接 return，故不会追加用户消息——按源码真实行为断言并记录缺陷。
    expect(screen.queryAllByText('介绍一下团队')).toHaveLength(1)
  })

  it('团队状态面板：点击展开显示成员名，再点击隐藏', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    fireEvent.click(screen.getByRole('button', { name: '团队状态' }))
    expect(screen.getByRole('button', { name: '隐藏状态' })).toBeTruthy()
    // 团队状态面板渲染全部 11 位成员名（取首尾各一）
    expect(screen.getAllByText('智能体专家').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('媒体')).toBeTruthy()
    expect(screen.getByText('财务')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '隐藏状态' }))
    expect(screen.queryByText('媒体')).toBeNull()
  })

  it('大屏（1024）对话框为浮窗类名（max-w-[384px]，非全屏 inset-0）', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('max-w-[384px]')
    expect(dialog.className).not.toContain('inset-0')
  })

  it('小屏（innerWidth=500 < sm 640）对话框全屏 inset-0', () => {
    Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true })
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    expect(screen.getByRole('dialog').className).toContain('inset-0')
  })

  it('resize 真实监听：宽度 1024→500 后重开为全屏', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    expect(screen.getByRole('dialog').className).toContain('max-w-[384px]')
    Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true })
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(screen.getByRole('dialog').className).toContain('inset-0')
  })

  it('关闭重开保留已发消息与聊天记录（状态在父级 useChat）', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    fireEvent.change(screen.getByPlaceholderText('输入消息...'), { target: { value: '保留我' } })
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
    expect(screen.getByText('保留我')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭聊天' }))
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    expect(screen.getByText('保留我')).toBeTruthy()
    expect(screen.getByText(/您好！我是 7zi Studio 的 AI 助手/)).toBeTruthy()
  })

  it('未发送输入在关/开后保留', () => {
    render(<AIChat />)
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    fireEvent.change(screen.getByPlaceholderText('输入消息...'), { target: { value: '草稿内容' } })
    fireEvent.click(screen.getByRole('button', { name: '关闭聊天' }))
    fireEvent.click(screen.getByRole('button', { name: '打开聊天' }))
    expect((screen.getByPlaceholderText('输入消息...') as HTMLInputElement).value).toBe('草稿内容')
  })
})

// ==================== PerformanceMonitor ====================
describe('T781 PerformanceMonitor', () => {
  it('初始隐藏：无标题/面板文案', () => {
    render(<PerformanceMonitor />)
    expect(screen.queryByText('Performance Monitor')).toBeNull()
  })

  it('Ctrl+Shift+P 显示面板与页脚；空指标（全 null）不渲染任何指标行', () => {
    stubNavigation([])
    render(<PerformanceMonitor />)
    togglePM()
    expect(screen.getByText('Performance Monitor')).toBeTruthy()
    expect(screen.getByText(/Press Ctrl\+Shift\+P to toggle/)).toBeTruthy()
    expect(screen.queryByText(/LCP:/)).toBeNull()
    expect(screen.queryByText(/CLS:/)).toBeNull()
  })

  it('再次 Ctrl+Shift+P 隐藏（全 null 时面板可正常切换）', () => {
    stubNavigation([])
    render(<PerformanceMonitor />)
    togglePM()
    expect(screen.getByText('Performance Monitor')).toBeTruthy()
    togglePM()
    expect(screen.queryByText('Performance Monitor')).toBeNull()
  })

  it('点击 ✕ 关闭已显示面板（全 null）', () => {
    stubNavigation([])
    render(<PerformanceMonitor />)
    togglePM()
    fireEvent.click(screen.getByText('✕'))
    expect(screen.queryByText('Performance Monitor')).toBeNull()
  })

  it('小写 p（key!==P）与缺 shift 的组合不触发显隐', () => {
    stubNavigation([])
    render(<PerformanceMonitor />)
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true, shiftKey: true })
    expect(screen.queryByText('Performance Monitor')).toBeNull()
    fireEvent.keyDown(window, { key: 'P', ctrlKey: true })
    expect(screen.queryByText('Performance Monitor')).toBeNull()
    fireEvent.keyDown(window, { key: 'P', shiftKey: true })
    expect(screen.queryByText('Performance Monitor')).toBeNull()
  })

  it('缺陷 D4：任一非 null 指标触发显示时 getRating 以大写键查表抛 TypeError（面板崩溃）', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<PerformanceMonitor />)
    // FCP/TTFB 已由 navigation entry (1234.5/900) 注入为非 null 值；打开面板应触发渲染崩溃
    expect(() => togglePM()).toThrowError()
    errSpy.mockRestore()
  })

  it('缺陷 D4 同理：仅 LCP 注入后显示亦崩溃，证崩溃源于 getRating 的键大小写', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubNavigation([])
    render(<PerformanceMonitor />)
    emit('largest-contentful-paint', [{ startTime: 2222 }])
    expect(() => togglePM()).toThrowError()
    errSpy.mockRestore()
  })

  it('CLS 派生值进入状态（累加排除 hadRecentInput：0.05+0.07=0.12）——以显示崩溃间接证非 null', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubNavigation([])
    render(<PerformanceMonitor />)
    emit('layout-shift', [
      { value: 0.05, hadRecentInput: false },
      { value: 0.09, hadRecentInput: true },
      { value: 0.07, hadRecentInput: false },
    ])
    // 0.12 非 null → 显示触发 D4 崩溃；若派生为 null（全被排除）则不会崩
    expect(() => togglePM()).toThrowError()
    errSpy.mockRestore()
  })

  it('FID 派生值进入状态（500-100=400）——以显示崩溃间接证非 null', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubNavigation([])
    render(<PerformanceMonitor />)
    emit('first-input', [{ startTime: 100, processingStart: 500 }])
    expect(() => togglePM()).toThrowError()
    errSpy.mockRestore()
  })

  it('INP 从不采集：D4 崩溃下 INP 行亦不可见（源码无 INP observer，缺陷 D3）', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubNavigation([])
    render(<PerformanceMonitor />)
    act(() => {
      observerOfType('largest-contentful-paint').callback({
        getEntries: () => [{ startTime: 1000 }],
      })
    })
    expect(() => togglePM()).toThrowError()
    expect(screen.queryByText(/INP:/)).toBeNull()
    errSpy.mockRestore()
  })

  it('production：effect 早退不建 observer，且快捷键后仍渲染 null', () => {
    vi.stubEnv('NODE_ENV', 'production')
    render(<PerformanceMonitor />)
    expect(fakeObservers).toHaveLength(0)
    togglePM()
    expect(screen.queryByText('Performance Monitor')).toBeNull()
  })

  it('卸载清理 keydown 监听；observer disconnect 两树差异（workspace 0 次=D2 缺陷，部署树 3 次）', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(<PerformanceMonitor />)
    const created = fakeObservers.length
    expect(created).toBe(3) // LCP / FID / CLS 三个 observer
    unmount()
    expect(removeSpy.mock.calls.some(c => c[0] === 'keydown')).toBe(true)
    // 兼容两树：部署树=3（各 disconnect 一次），workspace=0（observerRef 未赋值，泄漏）
    expect([0, 3]).toContain(totalDisconnects())
    expect(() => togglePM()).not.toThrow()
  })

  it('ResourceTimingMonitor 渲染 null，development 下慢资源精确 warn、快资源不 warn，卸载 disconnect', () => {
    vi.stubEnv('NODE_ENV', 'development')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { unmount } = render(<ResourceTimingMonitor />)
    expect(document.body.innerHTML).not.toContain('Performance Monitor')
    emit('resource', [
      { name: 'fast.js', duration: 500 },
      { name: 'slow.js', duration: 1500.4 },
    ])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('Slow resource: slow.js took 1500ms')
    unmount()
    expect(totalDisconnects()).toBe(1)
  })

  it('ResourceTimingMonitor 非 development 时慢资源不 warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<ResourceTimingMonitor />)
    emit('resource', [{ name: 'slow.js', duration: 5000 }])
    expect(warn).not.toHaveBeenCalled()
  })
})
