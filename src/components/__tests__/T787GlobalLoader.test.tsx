/**
 * T787 — GlobalLoader 深化测试（补既有 GlobalLoader.test.tsx 8 条未覆盖分支）
 * 既有 8 条：不加载不渲染 / overlay 加载渲染 / 显示消息 / role / aria-label 带消息 / aria-busy / MinimalLoader 带消息 / MinimalLoader 不加载不渲染。
 * 本文件只补缺口：真实 uiStore 状态源触发-关闭、文案派生（空消息回退）、三 variant 结构、
 * showProgress 开关与 50% 硬编码宽度、backdrop/zIndex/className/spinnerVariant/spinnerColor props 透传、
 * minDisplayTime 状态机、重复触发（真值再赋值）、卸载清理、MinimalLoader 无消息 sr-only、default 导出。
 * 注：GlobalLoader 无路由耦合、无计数器，相应分支记为不可达（见 T787_报告.md）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, act, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom'
import { GlobalLoader, MinimalLoader } from '../GlobalLoader'
import GlobalLoaderDefault from '../GlobalLoader'
import { useUIStore } from '@/stores/uiStore'

function setLoading(loading: boolean, message?: string) {
  act(() => {
    useUIStore.getState().setGlobalLoading(loading, message)
  })
}

async function statusEl() {
  // LoadingSpinner 内部亦带 role=status（aria-label=Loading...），外层 GlobalLoader 为第一个
  await vi.waitFor(() => { if (screen.getAllByRole('status').length===0) throw new Error('no status') })
  return screen.getAllByRole('status')[0]
}
function statusElSync() { return screen.getAllByRole('status')[0] }
function queryStatus() { const a=screen.queryAllByRole('status'); return a.length?a[0]:null }

beforeEach(() => {
  act(() => useUIStore.setState({ globalLoading: false, loadingMessage: undefined }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('T787 状态源：真实 uiStore 触发/关闭', () => {
  it('setGlobalLoading(true) 后 overlay 出现（触发状态源）', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    expect(queryStatus()).not.toBeInTheDocument()
    setLoading(true, '加载中')
    expect(await statusEl()).toBeInTheDocument()
    expect(screen.getByText('加载中')).toBeInTheDocument()
  })

  it('setGlobalLoading(false) 后关闭（关闭状态源）', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, '加载中')
    await statusEl()
    setLoading(false)
    expect(queryStatus()).not.toBeInTheDocument()
  })

  it('仅消息变更（仍 true）文案随之更新', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, '第一条')
    await screen.findByText('第一条')
    setLoading(true, '第二条')
    expect(await screen.findByText('第二条')).toBeInTheDocument()
    expect(screen.queryByText('第一条')).not.toBeInTheDocument()
  })

  it('重复触发 true→true 不消失且保持可见（无计数器，幂等真值）', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'A')
    await statusEl()
    setLoading(true, 'A')
    setLoading(true, 'A')
    expect(statusElSync()).toBeInTheDocument()
  })

  it('开关循环 开→关→开 可再次出现', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'x')
    await statusEl()
    setLoading(false)
    expect(queryStatus()).not.toBeInTheDocument()
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    setLoading(true, 'y')
    expect(await screen.findByText('y')).toBeInTheDocument()
  })

  it('setGlobalLoading(true) 不传 message 时 loadingMessage 为 undefined', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true)
    const el = await statusEl()
    expect(useUIStore.getState().loadingMessage).toBeUndefined()
    expect(el).toHaveAttribute('aria-label', 'Loading...')
  })

  it('关闭时 message 被 setGlobalLoading(false) 清为 undefined（store 派生）', async () => {
    setLoading(true, 'm')
    expect(useUIStore.getState().loadingMessage).toBe('m')
    setLoading(false)
    expect(useUIStore.getState().globalLoading).toBe(false)
    expect(useUIStore.getState().loadingMessage).toBeUndefined()
  })
})

describe('T787 文案/aria 派生（空消息回退）', () => {
  it('overlay 空消息：aria-label 回退 Loading... 且不渲染消息段落', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, undefined)
    const el = await statusEl()
    expect(el).toHaveAttribute('aria-label', 'Loading...')
    expect(el.querySelector('p')).toBeNull()
  })

  it('overlay 空字符串消息：aria-label 回退且不渲染段落', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, '')
    const el = await statusEl()
    expect(el).toHaveAttribute('aria-label', 'Loading...')
    expect(el.querySelector('p')).toBeNull()
  })

  it('inline 空消息：正文回退 Loading... 且段落存在', async () => {
    render(<GlobalLoader variant="inline" minDisplayTime={0} />)
    setLoading(true, undefined)
    const el = await statusEl()
    expect(el).toHaveAttribute('aria-label', 'Loading...')
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(el.querySelector('p')).not.toBeNull()
  })

  it('minimal 空消息：不渲染消息段落，aria-label 回退', async () => {
    render(<GlobalLoader variant="minimal" minDisplayTime={0} />)
    setLoading(true, undefined)
    const el = await statusEl()
    expect(el).toHaveAttribute('aria-label', 'Loading...')
    expect(el.querySelector('p')).toBeNull()
  })

  it('特殊字符消息原样显示（中文/空格）', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, '正在加载数据，请稍候…')
    expect(await screen.findByText('正在加载数据，请稍候…')).toBeInTheDocument()
    expect(statusElSync()).toHaveAttribute('aria-label', '正在加载数据，请稍候…')
  })
})

describe('T787 variant 结构差异', () => {
  it('inline variant 容器含内嵌样式类（p-4/rounded-lg 区域）', async () => {
    render(<GlobalLoader variant="inline" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.className).toMatch(/rounded-lg/)
    expect(el.className).not.toMatch(/fixed/)
  })

  it('minimal variant 非 fixed 且无 backdrop 模糊层类', async () => {
    render(<GlobalLoader variant="minimal" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.className).not.toMatch(/fixed/)
    expect(el.className).not.toMatch(/backdrop-blur/)
  })

  it('overlay variant 为 fixed 全屏 + backdrop-blur-sm', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.className).toMatch(/fixed/)
    expect(el.className).toMatch(/inset-0/)
    expect(el.className).toMatch(/backdrop-blur-sm/)
  })

  it('未知/默认回退之外的 minimal 是第三分支（显式 minimal 不落 overlay/inline 类）', async () => {
    render(<GlobalLoader variant="minimal" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.className).toMatch(/flex-col/)
    expect(el.className).not.toMatch(/border/)
  })

  it('三 variant 均有 role=status 与 aria-busy=true', async () => {
    for (const variant of ['overlay', 'inline', 'minimal'] as const) {
      const { unmount } = render(<GlobalLoader variant={variant} minDisplayTime={0} />)
      setLoading(true, 'm')
      const el = await statusEl()
      expect(el).toHaveAttribute('aria-busy', 'true')
      expect(el).toHaveAttribute('aria-label', 'm')
      unmount()
      setLoading(false)
    }
  })
})

describe('T787 showProgress 进度派生（硬编码 50%）', () => {
  it('overlay showProgress=true 渲染进度条且宽度 50%', async () => {
    render(<GlobalLoader showProgress minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    const bar = el.querySelector('[style*="width"]') as HTMLElement
    expect(bar).not.toBeNull()
    expect(bar.style.width).toBe('50%')
  })

  it('overlay showProgress 默认 false 不渲染进度条', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('[style*="width"]')).toBeNull()
  })

  it('inline showProgress=true 渲染进度条且宽度 50%', async () => {
    render(<GlobalLoader variant="inline" showProgress minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    const bar = el.querySelector('[style*="width"]') as HTMLElement
    expect(bar.style.width).toBe('50%')
  })

  it('inline showProgress=false 不渲染进度条', async () => {
    render(<GlobalLoader variant="inline" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('[style*="width"]')).toBeNull()
  })

  it('minimal variant 即使 showProgress=true 也不渲染进度条（源码无此分支）', async () => {
    render(<GlobalLoader variant="minimal" showProgress minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('[style*="width"]')).toBeNull()
  })

  it('进度条宽度不随消息/时间派生：两次渲染均 50%（静态硬编码锁定）', async () => {
    render(<GlobalLoader showProgress minDisplayTime={0} />)
    setLoading(true, '第一')
    await statusEl()
    const w1 = (statusElSync().querySelector('[style*="width"]') as HTMLElement).style.width
    setLoading(true, '第二')
    await screen.findByText('第二')
    const w2 = (statusElSync().querySelector('[style*="width"]') as HTMLElement).style.width
    expect(w1).toBe('50%')
    expect(w2).toBe('50%')
  })
})

describe('T787 props 透传：backdrop/zIndex/className/spinner', () => {
  it('自定义 backdrop 类覆盖默认', async () => {
    render(<GlobalLoader backdrop="bg-white/80" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.className).toMatch(/bg-white\/80/)
  })

  it('默认 backdrop 为 bg-black/50', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.className).toMatch(/bg-black\/50/)
  })

  it('自定义 zIndex 类透传，默认 z-50', async () => {
    const { unmount } = render(<GlobalLoader zIndex="z-[999]" minDisplayTime={0} />)
    setLoading(true, 'm')
    expect((await statusEl()).className).toMatch(/z-\[999\]/)
    unmount()
    setLoading(false)
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    expect((await statusEl()).className).toMatch(/z-50/)
  })

  it('自定义 className 追加到 overlay 容器', async () => {
    render(<GlobalLoader className="my-loader" minDisplayTime={0} />)
    setLoading(true, 'm')
    expect((await statusEl()).className).toMatch(/my-loader/)
  })

  it('自定义 className 追加到 inline 容器', async () => {
    render(<GlobalLoader variant="inline" className="inline-x" minDisplayTime={0} />)
    setLoading(true, 'm')
    expect((await statusEl()).className).toMatch(/inline-x/)
  })

  it('自定义 className 追加到 minimal 容器', async () => {
    render(<GlobalLoader variant="minimal" className="min-x" minDisplayTime={0} />)
    setLoading(true, 'm')
    expect((await statusEl()).className).toMatch(/min-x/)
  })

  it('spinnerVariant=spin 默认渲染 animate-spin 元素', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('.animate-spin')).not.toBeNull()
  })

  it('spinnerVariant=pulse 渲染 animate-ping 元素（透传 LoadingSpinner）', async () => {
    render(<GlobalLoader spinnerVariant="pulse" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('.animate-ping')).not.toBeNull()
    expect(el.querySelector('.animate-spin')).toBeNull()
  })

  it('spinnerVariant=dots 渲染 3 个 animate-pulse 点', async () => {
    render(<GlobalLoader spinnerVariant="dots" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelectorAll('.animate-pulse').length).toBeGreaterThanOrEqual(3)
  })

  it('spinnerColor=error 透传为 text-red-600', async () => {
    render(<GlobalLoader spinnerColor="error" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('.text-red-600')).not.toBeNull()
  })

  it('spinnerColor=success 透传为 text-green-600', async () => {
    render(<GlobalLoader spinnerColor="success" minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('.text-green-600')).not.toBeNull()
  })

  it('spinnerColor 默认 primary 为 text-blue-600', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    const el = await statusEl()
    expect(el.querySelector('.text-blue-600')).not.toBeNull()
  })
})

describe('T787 minDisplayTime 状态机与卸载清理', () => {
  it('minDisplayTime=0：true→false 立即（下一帧）消失', async () => {
    render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    await statusEl()
    setLoading(false)
    expect(queryStatus()).not.toBeInTheDocument()
  })

  it('默认 minDisplayTime=300：关闭后因 !globalLoading 守卫立即消失（记录缺陷：最小显示时间未生效）', async () => {
    render(<GlobalLoader />)
    setLoading(true, 'm')
    await statusEl()
    setLoading(false)
    // 源码 if(!visible||!globalLoading) return null 使 setTimeout 隐藏分支不可达
    expect(queryStatus()).not.toBeInTheDocument()
  })

  it('大 minDisplayTime 在加载期间也不提前消失', async () => {
    render(<GlobalLoader minDisplayTime={60000} />)
    setLoading(true, 'm')
    await statusEl()
    expect(statusElSync()).toBeInTheDocument()
  })

  it('卸载后 setGlobalLoading 不报错且无更新警告残留节点', async () => {
    const { unmount } = render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    await statusEl()
    unmount()
    expect(() => setLoading(false)).not.toThrow()
    expect(queryStatus()).not.toBeInTheDocument()
  })

  it('卸载时 pending 的 rAF 回调被 isMountedRef 守卫（卸载后触发不抛错）', async () => {
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame')
    const { unmount } = render(<GlobalLoader minDisplayTime={0} />)
    setLoading(true, 'm')
    unmount()
    // 已调度的 rAF 在卸载后执行应被守卫吞掉
    expect(rafSpy).toHaveBeenCalled()
    expect(() => setLoading(false)).not.toThrow()
  })

  it('快速开关 true→false→true 恢复显示（定时器清理不误杀新周期）', async () => {
    render(<GlobalLoader minDisplayTime={5000} />)
    setLoading(true, 'm1')
    await screen.findByText('m1')
    setLoading(false)
    setLoading(true, 'm2')
    expect(await screen.findByText('m2')).toBeInTheDocument()
  })
})

describe('T787 MinimalLoader 与 default 导出、组合渲染', () => {
  it('MinimalLoader 无 message 时容器带 sr-only', async () => {
    render(<MinimalLoader />)
    setLoading(true, 'storeMsg')
    const el = await statusEl()
    expect(el.className).toMatch(/sr-only/)
  })

  it('MinimalLoader 有 message 时容器不带 sr-only', async () => {
    render(<MinimalLoader message="x" />)
    setLoading(true, 'storeMsg')
    const el = await statusEl()
    expect(el.className).not.toMatch(/sr-only/)
  })

  it('MinimalLoader message prop 不直接显示（显示的是 store 的 loadingMessage）', async () => {
    render(<MinimalLoader message="prop文案不应出现" />)
    setLoading(true, 'store文案')
    expect(await screen.findByText('store文案')).toBeInTheDocument()
    expect(screen.queryByText('prop文案不应出现')).not.toBeInTheDocument()
  })

  it('MinimalLoader 随 store 关闭而消失', async () => {
    render(<MinimalLoader message="x" />)
    setLoading(true, 'm')
    await statusEl()
    setLoading(false)
    expect(queryStatus()).not.toBeInTheDocument()
  })

  it('default 导出与具名导出为同一组件（渲染行为一致）', async () => {
    expect(GlobalLoaderDefault).toBe(GlobalLoader)
    render(<GlobalLoaderDefault minDisplayTime={0} />)
    setLoading(true, 'm')
    expect(await statusEl()).toBeInTheDocument()
  })

  it('同页双实例（overlay+minimal）同时响应同一 store', async () => {
    render(
      <>
        <GlobalLoader minDisplayTime={0} />
        <MinimalLoader message="x" />
      </>
    )
    setLoading(true, 'both')
    await vi.waitFor(() => { expect(screen.getAllByRole('status').length).toBeGreaterThanOrEqual(2) })
    const all = screen.getAllByRole('status')
    expect(all.length).toBeGreaterThanOrEqual(2) // 每实例外层+LoadingSpinner 内层各 1 个 status
    setLoading(false)
    expect(screen.queryAllByRole('status').length).toBe(0)
  })

  it('未加载时双实例均不渲染', () => {
    render(
      <>
        <GlobalLoader minDisplayTime={0} />
        <MinimalLoader message="x" />
      </>
    )
    expect(screen.queryAllByRole('status').length).toBe(0)
  })
})
