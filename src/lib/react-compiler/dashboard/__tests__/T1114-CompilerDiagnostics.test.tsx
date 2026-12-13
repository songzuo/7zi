/**
 * T1114 — src/lib/react-compiler/dashboard/CompilerDiagnostics.tsx（718 行）
 *
 * 只桩真正的外部边界（两个 import）：
 *   - ../../config/compiler.config 的 getReactCompilerConfig → 可编程返回
 *   - ../../diagnostics/reporter 的 generateCompatibilityReport → 可编程返回
 * 被测组件内部的 state 流转 / 分支 / 事件回调全部真跑（jsdom + @testing-library/react）。
 *
 * 重要背景（决定了本文件大量断言的形状）：
 *   组件里的 components / performanceMetrics / scanTime 全是**硬编码 mock**，
 *   并不来自 config 或 reporter —— 换句话说「扫描」是假的。所以：
 *   - 组件总数恒为 3（UserProfile / Dashboard / TaskList）；
 *   - scanTime 恒为 150ms；
 *   - performanceMetrics 恒为那组写死数字；
 *   - reporter 只在点「Export Report」时被调用一次。
 *   这些都是**当前真实行为（含怪癖）**，本文件按现状锁定，不是断言理想行为。
 *
 * 无 any / @ts-ignore / @ts-expect-error。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import type { ReactCompilerConfig } from '../../config/compiler.config'

const h = vi.hoisted(() => ({
  getConfig: vi.fn(),
  genReport: vi.fn(),
}))

vi.mock('../../config/compiler.config', () => ({
  getReactCompilerConfig: h.getConfig,
}))

vi.mock('../../diagnostics/reporter', () => ({
  generateCompatibilityReport: h.genReport,
}))

// mock 之后再 import 被测组件
import { CompilerDiagnostics } from '../CompilerDiagnostics'

// --------------------------------------------------------------- 工具函数

function makeConfig(overrides: Partial<ReactCompilerConfig> = {}): ReactCompilerConfig {
  return {
    enabled: false,
    mode: 'opt-out',
    exclude: ['node_modules'],
    options: { strictMode: true, sourceMaps: false, target: 'es2020' },
    ...overrides,
  }
}

/** 默认每次调用都返回一份全新的配置对象（避免同一引用导致 setState 短路） */
function useFreshConfig(base: ReactCompilerConfig = makeConfig()): ReactCompilerConfig {
  h.getConfig.mockImplementation(() => ({ ...base }))
  return base
}

/** 把 loadData 里的 await Promise.resolve() 之后的多次 setState 刷完 */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

/** 渲染并等待加载完成（头部标题出现即代表 isLoading=false） */
async function renderLoaded(): Promise<ReturnType<typeof render>> {
  const utils = render(<CompilerDiagnostics />)
  await screen.findByText('React Compiler Diagnostics')
  return utils
}

/** 取某张统计卡的根节点（div.rounded-lg.border） */
function statCard(title: string): HTMLElement {
  const label = screen.getByText(title)
  const card = label.closest('div.rounded-lg')
  if (!card) throw new Error(`stat card not found: ${title}`)
  return card as HTMLElement
}

/** 取统计卡的主数值 */
function statValue(title: string): string {
  const v = statCard(title).querySelector('.text-2xl')
  if (!v) throw new Error(`stat value not found: ${title}`)
  return (v.textContent ?? '').trim()
}

/** 取统计卡的副标题（紧跟主数值之后的 span） */
function statSubtitle(title: string): string | null {
  const v = statCard(title).querySelector('.text-2xl')
  const sib = v?.nextElementSibling
  return sib ? (sib.textContent ?? '').trim() : null
}

/** 取组件列表里某个名字对应的可点击卡片根节点 */
function cardOf(name: string): HTMLElement {
  // 选中某组件后，它的名称还会出现在详情区标题（h3）里，因此列表项用 font-medium 的 span 锁定
  const matches = screen.getAllByText(name)
  const el = matches.find(m => m.tagName === 'SPAN' && m.className === 'font-medium') ?? matches[0]
  const card = el.closest('div.cursor-pointer')
  if (!card) throw new Error(`component card not found: ${name}`)
  return card as HTMLElement
}

/** 取进度条填充条（用 class 定位而非 style 属性：NaN% 时浏览器会丢弃无效 width，元素上根本没有 style） */
function progressBarEl(container: HTMLElement): HTMLElement {
  const bars = Array.from(container.querySelectorAll('div')).filter(
    d => d.className.includes('transition-all') && d.className.includes('duration-300')
  )
  const bar = bars[0]
  if (!bar) throw new Error('progress bar not found')
  return bar as HTMLElement
}

/** 取进度条填充条的 inline style width */
function progressWidth(container: HTMLElement): string {
  return progressBarEl(container).style.width
}

/** 取进度条填充条的 class */
function progressClass(container: HTMLElement): string {
  return progressBarEl(container).className
}

/** 主开关按钮（ToggleSwitch 内部唯一的 button 位于 header 区，取第一个） */
function toggleButton(container: HTMLElement): HTMLButtonElement {
  const b = container.querySelector('button')
  if (!b) throw new Error('toggle button not found')
  return b as HTMLButtonElement
}

let logSpy: ReturnType<typeof vi.spyOn>
let errorSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  h.getConfig.mockReset()
  h.genReport.mockReset()
  h.genReport.mockReturnValue({
    format: 'json',
    generatedAt: '2026-12-14T00:00:00.000Z',
    summary: { totalFiles: 3, compatibleFiles: 2, incompatibleFiles: 1, compatibilityRate: 66.6 },
    recommendations: [],
  })
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ===============================================================
// 一、初始加载态
// ===============================================================

describe('CompilerDiagnostics 初始加载态', () => {
  it('首帧（微任务未结算前）显示 Scanning components... 文案', () => {
    // 怪癖锁定：loadData 首行是 await Promise.resolve()，首帧必然是 loading 态
    useFreshConfig()
    render(<CompilerDiagnostics />)
    expect(screen.getByText('Scanning components...')).toBeInTheDocument()
  })

  it('加载态下有一个 animate-spin 的圆形 spinner', () => {
    useFreshConfig()
    const { container } = render(<CompilerDiagnostics />)
    const spinner = container.querySelector('.animate-spin')
    expect(spinner).not.toBeNull()
    expect(spinner?.className).toContain('rounded-full')
  })

  it('加载态下不渲染主标题（isLoading 早返回）', () => {
    useFreshConfig()
    render(<CompilerDiagnostics />)
    expect(screen.queryByText('React Compiler Diagnostics')).not.toBeInTheDocument()
  })

  it('加载态下不渲染任何组件卡片', () => {
    useFreshConfig()
    render(<CompilerDiagnostics />)
    expect(screen.queryByText('UserProfile')).not.toBeInTheDocument()
  })

  it('加载态下 getReactCompilerConfig 尚未被调用（调用发生在 await 之后）', () => {
    // 怪癖锁定：配置读取被推到微任务之后，同步阶段不会调用
    useFreshConfig()
    render(<CompilerDiagnostics />)
    expect(h.getConfig).not.toHaveBeenCalled()
  })

  it('加载完成后 getReactCompilerConfig 被调用 1 次', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(h.getConfig).toHaveBeenCalledTimes(1)
  })
})

// ===============================================================
// 二、加载完成后的报告渲染
// ===============================================================

describe('CompilerDiagnostics 报告渲染', () => {
  it('渲染主标题 React Compiler Diagnostics', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByText('React Compiler Diagnostics')).toBeInTheDocument()
  })

  it('渲染副标题 Monitor compatibility, performance, and optimization opportunities', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(
      screen.getByText('Monitor compatibility, performance, and optimization opportunities')
    ).toBeInTheDocument()
  })

  it('渲染开关标签 React Compiler', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByText('React Compiler')).toBeInTheDocument()
  })

  it('Total Components 卡片数值为 3（组件列表是硬编码 mock）', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(statValue('Total Components')).toBe('3')
  })

  it('Compatible 卡片数值为 2，副标题为 of 3', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(statValue('Compatible')).toBe('2')
    expect(statSubtitle('Compatible')).toBe('of 3')
  })

  it('Incompatible 卡片数值为 1，副标题为 of 3', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(statValue('Incompatible')).toBe('1')
    expect(statSubtitle('Incompatible')).toBe('of 3')
  })

  it('Issues 卡片数值为 2，副标题按 🔴🟡🔵 拆分三种 severity 计数', async () => {
    // 怪癖锁定：mock 数据里 0 error / 1 warning / 1 info
    useFreshConfig()
    await renderLoaded()
    expect(statValue('Issues')).toBe('2')
    expect(statSubtitle('Issues')).toBe('🔴 0 🟡 1 🔵 1')
  })

  it('Compatibility Rate 文本为 66.7%（2/3，出现在两个位置）', async () => {
    useFreshConfig()
    await renderLoaded()
    const matches = screen.getAllByText('66.7%')
    expect(matches.length).toBe(2)
    // 其中一个是 Compatibility Rate 头部的 span
    expect(matches.some(m => m.className === 'text-sm text-gray-500')).toBe(true)
  })

  it('进度条填充宽度为 66.66666666666666%（(2/3)*100 原始浮点，未做四舍五入）', async () => {
    // 怪癖锁定：宽度用未取整的原始百分比，文本标签才 toFixed(1)
    useFreshConfig()
    const { container } = await renderLoaded()
    expect(progressWidth(container)).toBe('66.66666666666666%')
  })

  it('进度条标签也是 66.7%，与头部 Compatibility Rate 文案重复出现两次', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getAllByText('66.7%')).toHaveLength(2)
  })

  it('进度条颜色为 yellow（2/3=0.67，>0.5 但 <=0.8）', async () => {
    useFreshConfig()
    const { container } = await renderLoaded()
    expect(progressClass(container)).toContain('bg-yellow-500')
  })

  it('显示 Scan time: 150ms（硬编码扫描耗时）', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByText('Scan time: 150ms')).toBeInTheDocument()
  })

  it('组件列表渲染出 3 张卡片：UserProfile / Dashboard / TaskList', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByText('UserProfile')).toBeInTheDocument()
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
    expect(screen.getByText('TaskList')).toBeInTheDocument()
  })

  it('组件卡片显示各自的源文件路径', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByText('src/components/UserProfile.tsx')).toBeInTheDocument()
    expect(screen.getByText('src/components/Dashboard.tsx')).toBeInTheDocument()
    expect(screen.getByText('src/components/TaskList.tsx')).toBeInTheDocument()
  })

  it('未选中任何组件时详情区标题为 Select a component', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByText('Select a component')).toBeInTheDocument()
  })

  it('未选中任何组件时详情区显示占位提示文案', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(
      screen.getByText('Select a component from the list to view details')
    ).toBeInTheDocument()
  })

  it('存在 Re-scan Components 按钮', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByRole('button', { name: 'Re-scan Components' })).toBeInTheDocument()
  })

  it('存在 Export Report 按钮', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(screen.getByRole('button', { name: 'Export Report' })).toBeInTheDocument()
  })

  it('Performance Comparison 卡片在未选中组件时**不**渲染', async () => {
    // 怪癖锁定：performanceMetrics 被包在 selectedComponent 分支内部，未选中时整块不出现
    useFreshConfig()
    await renderLoaded()
    expect(screen.queryByText('Performance Comparison')).not.toBeInTheDocument()
  })

  it('选中组件后 Performance Comparison 卡片出现', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    expect(screen.getByText('Performance Comparison')).toBeInTheDocument()
  })
})

// ===============================================================
// 三、组件选择与详情
// ===============================================================

describe('CompilerDiagnostics 组件选择与详情', () => {
  it('点击 UserProfile 后详情标题变为 UserProfile（列表 span + 详情 h3 同名两处）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(cardOf('UserProfile'))
    // 组件名现在同时出现在左侧列表和右侧详情标题，getByText 会命中两个
    expect(screen.getAllByText('UserProfile').length).toBe(2)
    expect(screen.getByText('UserProfile', { selector: 'h3' })).toBeInTheDocument()
    expect(screen.queryByText('Select a component')).not.toBeInTheDocument()
  })

  it('点击 UserProfile（无 issue）显示绿色 No issues found! 区块', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    expect(screen.getByText('No issues found!')).toBeInTheDocument()
  })

  it('选中卡片带 ring-2 ring-blue-500 高亮类', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(cardOf('UserProfile'))
    expect(cardOf('UserProfile').className).toContain('ring-2 ring-blue-500')
  })

  it('未选中的卡片不带 ring-2 高亮', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(cardOf('Dashboard').className).not.toContain('ring-2')
  })

  it('切换选择时高亮跟着移动，旧卡片取消高亮', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(cardOf('UserProfile'))
    fireEvent.click(cardOf('TaskList'))
    expect(cardOf('UserProfile').className).not.toContain('ring-2')
    expect(cardOf('TaskList').className).toContain('ring-2')
  })

  it('详情区显示选中组件的 Path（code 元素里，列表卡片里是普通 div）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('TaskList'))
    // 路径在列表和详情各出现一次；详情那份是 <code>
    const code = screen.getByText('src/components/TaskList.tsx', { selector: 'code' })
    expect(code).toBeInTheDocument()
  })

  it('兼容组件的 Status 显示 Compatible（绿色 class）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    const ok = screen.getAllByText('Compatible').find(el =>
      el.className.includes('text-green-600')
    )
    expect(ok).toBeTruthy()
  })

  it('不兼容组件的 Status 显示 Incompatible（红色 class）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('Dashboard'))
    const bad = screen.getAllByText('Incompatible').find(el => el.className.includes('text-red-600'))
    expect(bad).toBeTruthy()
  })

  it('不兼容卡片本身用红底样式（border-red-300 bg-red-50）', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(cardOf('Dashboard').className).toContain('border-red-300')
    expect(cardOf('Dashboard').className).toContain('bg-red-50')
  })

  it('兼容但有 issue 的卡片用黄底样式（border-yellow-300 bg-yellow-50）', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(cardOf('TaskList').className).toContain('border-yellow-300')
    expect(cardOf('TaskList').className).toContain('bg-yellow-50')
  })

  it('完全兼容无 issue 的卡片用绿底样式（border-green-300 bg-green-50）', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(cardOf('UserProfile').className).toContain('border-green-300')
    expect(cardOf('UserProfile').className).toContain('bg-green-50')
  })

  it('详情区显示 Issues (1) 计数标题', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('Dashboard'))
    expect(screen.getByText('Issues (1)')).toBeInTheDocument()
  })

  it('Issue 详情显示行号 Line 42', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('Dashboard'))
    expect(screen.getByText('Line 42')).toBeInTheDocument()
  })

  it('Issue 详情显示大写 severity 标签 WARNING', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('Dashboard'))
    expect(screen.getByText('WARNING')).toBeInTheDocument()
  })

  it('Issue 详情显示 INFO 标签（TaskList 的 info issue）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('TaskList'))
    expect(screen.getByText('INFO')).toBeInTheDocument()
  })

  it('Issue 详情显示 issue message 原文', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('Dashboard'))
    expect(
      screen.getByText('Using ref.current is not supported by React Compiler')
    ).toBeInTheDocument()
  })

  it('Issue 详情显示 💡 Suggestion: 前缀的建议文本', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('Dashboard'))
    expect(
      screen.getByText(
        '💡 Suggestion: Use useState instead of ref for values that should trigger re-renders'
      )
    ).toBeInTheDocument()
  })

  it('issue 区域左边框颜色随 severity 变化（warning 为 border-l-yellow-500）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('Dashboard'))
    const detail = screen.getByText('Line 42').closest('div.rounded')
    expect(detail?.className).toContain('border-l-yellow-500')
  })

  it('info 级 issue 左边框为 border-l-blue-500', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('TaskList'))
    const detail = screen.getByText('Line 15').closest('div.rounded')
    expect(detail?.className).toContain('border-l-blue-500')
  })

  it('组件卡片上按 severity 显示 badge 数量（warning 显示 ⚠️ 1）', async () => {
    // 怪癖锁定：mock 数据里没有任何 error 级 issue，所以永远不会出现红色 error badge（bg-red-100）；卡片开头的 ❌ 是「不兼容」状态 emoji，与 badge 无关
    useFreshConfig()
    await renderLoaded()
    const dashboardCard = cardOf('Dashboard')
    expect(dashboardCard.textContent).toContain('⚠️')
    expect(dashboardCard.textContent).toContain('1')
    expect(dashboardCard.querySelector('.bg-red-100')).toBeNull()
  })

  it('TaskList 卡片显示 ℹ️ info badge', async () => {
    useFreshConfig()
    await renderLoaded()
    expect(cardOf('TaskList').textContent).toContain('ℹ️')
  })
})

// ===============================================================
// 四、性能对比卡片
// ===============================================================

describe('CompilerDiagnostics 性能对比卡片', () => {
  it('Render Count 改善值显示带正号的 +36.7%', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    expect(screen.getByText('+36.7%')).toBeInTheDocument()
  })

  it('Render Count 显示 Before: 150 / After: 95', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    // 三个性能指标（Render Count / Avg Render Time / Memory Usage）各有一对 Before:/After: 标签
    const befores = screen.getAllByText('Before:')
    const afters = screen.getAllByText('After:')
    expect(befores.length).toBe(3)
    expect(afters.length).toBe(3)
    // 第一对是 Render Count：150 / 95
    expect(befores[0].parentElement?.textContent).toContain('150')
    expect(afters[0].parentElement?.textContent).toContain('95')
  })

  it('Avg Render Time 改善值显示 +34.4%', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    expect(screen.getByText('+34.4%')).toBeInTheDocument()
  })

  it('Avg Render Time 保留两位小数 12.50ms / 8.20ms', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    expect(screen.getByText(/12\.50ms/)).toBeInTheDocument()
    expect(screen.getByText(/8\.20ms/)).toBeInTheDocument()
  })

  it('Memory Usage 改善值显示 +15.0%（保留一位小数）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    expect(screen.getByText('+15.0%')).toBeInTheDocument()
  })

  it('Memory Usage 按 KB 换算显示 2.00KB / 1.70KB', async () => {
    // 怪癖锁定：字节除以 1024 却标成 KB（实际是 MiB），单位标签写死
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    expect(screen.getByText(/2\.00KB/)).toBeInTheDocument()
    expect(screen.getByText(/1\.70KB/)).toBeInTheDocument()
  })

  it('三项改善值都用绿色 text-green-600（improvement > 0）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    const el = screen.getByText('+36.7%')
    expect(el.className).toContain('text-green-600')
  })
})

// ===============================================================
// 五、开关交互
// ===============================================================

describe('CompilerDiagnostics 开关交互', () => {
  it('config.enabled=false 时描述为 React Compiler is disabled', async () => {
    useFreshConfig(makeConfig({ enabled: false }))
    await renderLoaded()
    expect(screen.getByText('React Compiler is disabled')).toBeInTheDocument()
  })

  it('config.enabled=true 时描述为 React Compiler is enabled (20-40% less re-renders)', async () => {
    useFreshConfig(makeConfig({ enabled: true }))
    await renderLoaded()
    expect(
      screen.getByText('React Compiler is enabled (20-40% less re-renders)')
    ).toBeInTheDocument()
  })

  it('关闭态开关轨道为灰色 bg-gray-200，滑块 translate-x-1', async () => {
    useFreshConfig(makeConfig({ enabled: false }))
    const { container } = await renderLoaded()
    const btn = toggleButton(container)
    expect(btn.className).toContain('bg-gray-200')
    expect(btn.querySelector('span')?.className).toContain('translate-x-1')
  })

  it('开启态开关轨道为蓝色 bg-blue-600，滑块 translate-x-6', async () => {
    useFreshConfig(makeConfig({ enabled: true }))
    const { container } = await renderLoaded()
    const btn = toggleButton(container)
    expect(btn.className).toContain('bg-blue-600')
    expect(btn.querySelector('span')?.className).toContain('translate-x-6')
  })

  it('点击开关会再次调用 getReactCompilerConfig（重新读配置而非用本地 state）', async () => {
    useFreshConfig(makeConfig({ enabled: false }))
    const { container } = await renderLoaded()
    fireEvent.click(toggleButton(container))
    expect(h.getConfig).toHaveBeenCalledTimes(2)
  })

  it('点击开关打印 console.log "React Compiler enabled"', async () => {
    useFreshConfig(makeConfig({ enabled: false }))
    const { container } = await renderLoaded()
    fireEvent.click(toggleButton(container))
    expect(logSpy).toHaveBeenCalledWith('React Compiler enabled')
  })

  it('再次点击开关打印 console.log "React Compiler disabled"', async () => {
    useFreshConfig(makeConfig({ enabled: true }))
    const { container } = await renderLoaded()
    fireEvent.click(toggleButton(container))
    expect(logSpy).toHaveBeenCalledWith('React Compiler disabled')
  })

  it('点击开关后描述文案随之更新为 enabled', async () => {
    useFreshConfig(makeConfig({ enabled: false }))
    const { container } = await renderLoaded()
    fireEvent.click(toggleButton(container))
    expect(
      screen.getByText('React Compiler is enabled (20-40% less re-renders)')
    ).toBeInTheDocument()
  })

  it('点击开关会就地修改 getReactCompilerConfig 返回对象的 enabled 字段', async () => {
    // 怪癖锁定：handleToggleCompiler 直接 newConfig.enabled = enabled，污染了外部返回对象
    const shared = makeConfig({ enabled: false })
    h.getConfig.mockImplementation(() => shared)
    const { container } = await renderLoaded()
    fireEvent.click(toggleButton(container))
    expect(shared.enabled).toBe(true)
  })

  it('开关切换不触发任何报告/扫描（只改 config）', async () => {
    useFreshConfig(makeConfig({ enabled: false }))
    const { container } = await renderLoaded()
    fireEvent.click(toggleButton(container))
    expect(h.genReport).not.toHaveBeenCalled()
  })
})

// ===============================================================
// 六、重新扫描
// ===============================================================

describe('CompilerDiagnostics 重新扫描', () => {
  it('点击 Re-scan Components 后不会出现可见的 loading 闪烁（setIsLoading 在 await 之后，批处理后一闪而过）', async () => {
    // 怪癖锁定：loadData 先 await Promise.resolve() 再 setIsLoading(true)，
    // React 自动批处理下 fireEvent 同步返回时 DOM 仍是旧界面，微任务结算前
    // getReactCompilerConfig 不会被第 2 次调用；结算后直接回到完整界面，
    // 'Scanning components...' 在可观测时点内从不出现（真实用户也只能看到闪烁）。
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Re-scan Components' }))
    expect(h.getConfig).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Scanning components...')).not.toBeInTheDocument()
    await flush()
    expect(h.getConfig).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Scanning components...')).not.toBeInTheDocument()
  })

  it('重新扫描会再次调用 getReactCompilerConfig', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Re-scan Components' }))
    await flush()
    expect(h.getConfig).toHaveBeenCalledTimes(2)
  })

  it('重新扫描后 scanTime 仍是硬编码的 150ms', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Re-scan Components' }))
    await flush()
    expect(screen.getByText('Scan time: 150ms')).toBeInTheDocument()
  })

  it('重新扫描不会清空已选中的组件（selectedComponent 不被重置）', async () => {
    // 怪癖锁定：loadData 只重置 components/metrics，不碰 selectedComponent
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByText('UserProfile'))
    fireEvent.click(screen.getByRole('button', { name: 'Re-scan Components' }))
    await flush()
    expect(screen.getByText('No issues found!')).toBeInTheDocument()
    expect(screen.queryByText('Select a component')).not.toBeInTheDocument()
  })

  it('重新扫描后统计数字保持不变（数据来自硬编码 mock）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Re-scan Components' }))
    await flush()
    expect(statValue('Total Components')).toBe('3')
    expect(statValue('Issues')).toBe('2')
  })
})

// ===============================================================
// 七、导出报告
// ===============================================================

describe('CompilerDiagnostics 导出报告', () => {
  it('点击 Export Report 调用 generateCompatibilityReport 一次', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(h.genReport).toHaveBeenCalledTimes(1)
  })

  it('传给 generateCompatibilityReport 的扫描结果含 totalFiles/compatibleFiles/incompatibleFiles', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(h.genReport).toHaveBeenCalledWith(
      expect.objectContaining({ totalFiles: 3, compatibleFiles: 2, incompatibleFiles: 1 })
    )
  })

  it('传给 generateCompatibilityReport 的 reports 恒为空数组（不传真实 issue）', async () => {
    // 怪癖锁定：导出的报告丢失了所有 issue 明细
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(h.genReport).toHaveBeenCalledWith(expect.objectContaining({ reports: [] }))
  })

  it('传给 generateCompatibilityReport 的 summary.bySeverity 键为 low/medium/high（与组件内的 error/warning/info 命名不一致）', async () => {
    // 怪癖锁定：组件用 error/warning/info 统计，但导出用的 summary 键却是 low/medium/high
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(h.genReport).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: { byType: {}, bySeverity: { low: 0, medium: 0, high: 0 } },
      })
    )
  })

  it('点击 Export Report 打印 console.log "Exporting report..."', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(logSpy).toHaveBeenCalledWith('Exporting report...', expect.anything())
  })

  it('未选中组件时也能导出（用的是 state 里的 components 列表）', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(h.genReport).toHaveBeenCalledWith(expect.objectContaining({ totalFiles: 3 }))
  })

  it('导出不会改变界面渲染内容', async () => {
    useFreshConfig()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(screen.getByText('Select a component')).toBeInTheDocument()
  })
})

// ===============================================================
// 八、错误态
// ===============================================================

describe('CompilerDiagnostics 错误态', () => {
  it('getReactCompilerConfig 抛错时 console.error 打印 "Failed to load data:"', async () => {
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    render(<CompilerDiagnostics />)
    await flush()
    expect(errorSpy).toHaveBeenCalledWith('Failed to load data:', expect.any(Error))
  })

  it('getReactCompilerConfig 抛错后仍结束 loading 态，渲染出主标题', async () => {
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    render(<CompilerDiagnostics />)
    await flush()
    expect(screen.getByText('React Compiler Diagnostics')).toBeInTheDocument()
  })

  it('错误态下组件列表为空，Total Components 为 0', async () => {
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    await renderLoaded()
    expect(statValue('Total Components')).toBe('0')
    expect(screen.queryByText('UserProfile')).not.toBeInTheDocument()
  })

  it('错误态下 Compatibility Rate 显示 NaN%（0/0 产生 NaN，未做除零保护，共出现 2 处）', async () => {
    // 怪癖锁定：stats.total=0 时 (compatible/total)*100 = NaN，直接渲染成 "NaN%"（头部 + 进度条标签各一份）
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    await renderLoaded()
    const nanLabels = screen.getAllByText('NaN%')
    expect(nanLabels.length).toBe(2)
    expect(nanLabels.every(m => m.textContent === 'NaN%')).toBe(true)
  })

  it('错误态下进度条填充条没有 style 属性（NaN% 是无效 CSS 值，被浏览器丢弃）', async () => {
    // 怪癖锁定：width: NaN% 不是合法 CSS，jsdom/React 渲染后元素拿不到该属性，style.width 为空
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    const { container } = await renderLoaded()
    const bar = progressBarEl(container)
    expect(bar.getAttribute('style')).toBeNull()
    expect(bar.style.width).toBe('')
  })

  it('错误态下开关回落到未启用（config 为 null → enabled=false）', async () => {
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    const { container } = await renderLoaded()
    expect(screen.getByText('React Compiler is disabled')).toBeInTheDocument()
    expect(toggleButton(container).className).toContain('bg-gray-200')
  })

  it('错误态下 Issues 计数为 0，副标题全为 0', async () => {
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    await renderLoaded()
    expect(statValue('Issues')).toBe('0')
    expect(statSubtitle('Issues')).toBe('🔴 0 🟡 0 🔵 0')
  })

  it('错误态下仍可点击 Export Report（导出拿到的是空列表）', async () => {
    h.getConfig.mockImplementation(() => {
      throw new Error('boom')
    })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Export Report' }))
    expect(h.genReport).toHaveBeenCalledWith(expect.objectContaining({ totalFiles: 0 }))
  })
})
