/**
 * T773 — PWAInstallPrompt 测试
 *
 * 覆盖（显示条件 + dismiss 持久化 + 安装分支）：
 * - 未安装且未触发 beforeinstallprompt → 不渲染任何提示
 * - 触发 beforeinstallprompt → 渲染安装横幅
 * - 点击关闭按钮 → 横幅消失且 localStorage 写入 dismiss 标记 + 时间戳
 * - 7 天内 dismiss 过 → 再次挂载不再显示提示
 * - 超过 7 天的 dismiss 记录 → 允许重新显示
 * - iOS 设备：page-views 累计到阈值后显示提示（iOS 文案分支）
 * - iOS 且无 deferredPrompt 时点击「立即安装」→ 打开 iOS 引导浮层
 * - iOS 引导可关闭
 * - appinstalled 事件 → 组件整体不再渲染
 * - standalone 模式（navigator.standalone / display-mode: standalone）→ 视为已安装
 * - 安装被接受 → localStorage 写 pwa-installed；被拒绝 → 写 dismiss 标记
 * - prompt() 抛错 → 静默处理，横幅仍关闭
 * - 「稍后再说」→ 关闭横幅但不写 dismiss 标记
 *
 * 外部边界（matchMedia、localStorage、navigator）可桩；组件派生逻辑真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { PWAInstallPrompt } from '@/components/PWAInstallPrompt'

// ---------------------------------------------------------------------------
// 环境控制
// ---------------------------------------------------------------------------
const env = vi.hoisted(() => ({
  matchMediaMatches: false,
  userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile',
  standalone: undefined as boolean | undefined,
}))

const originalUA = navigator.userAgent
const originalStandalone = (navigator as unknown as { standalone?: boolean }).standalone

function setUserAgent(ua: string) {
  env.userAgent = ua
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
}

function setStandalone(value: boolean | undefined) {
  env.standalone = value
  if (value === undefined) {
    delete (navigator as unknown as { standalone?: boolean }).standalone
  } else {
    Object.defineProperty(navigator, 'standalone', { value, configurable: true })
  }
}

const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
const closeButton = () => {
  const btns = Array.from(document.querySelectorAll('button'))
  const b = btns.find(x => x.textContent?.trim() === '')
  if (!b) throw new Error('close button not found')
  return b as HTMLElement
}

const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15'

function getCloseButton(): HTMLElement {
  // 双树差异：workspace 树关闭按钮带 aria-label="关闭 / Close"，7zi-project 树无该属性，
  // 两树共同特征是「无文本、仅图标」的按钮，故按此选取。
  const btn = screen.getAllByRole('button').find(b => !b.textContent.trim() && b.querySelector('svg'))
  if (!btn) throw new Error('未找到关闭按钮')
  return btn as HTMLElement
}

describe('T773 PWAInstallPrompt', () => {
  beforeEach(() => {
    localStorage.clear()
    env.matchMediaMatches = false
    setUserAgent(env.userAgent)
    setStandalone(undefined)
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: env.matchMediaMatches,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', { value: originalUA, configurable: true })
    setStandalone(originalStandalone)
  })

  // -------------------------------------------------------------------------
  // 1) 默认不显示
  // -------------------------------------------------------------------------
  it('未触发 beforeinstallprompt 时不渲染任何提示', () => {
    const { container } = render(<PWAInstallPrompt />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 2) beforeinstallprompt → 显示横幅
  // -------------------------------------------------------------------------
  it('触发 beforeinstallprompt 后渲染安装横幅', () => {
    render(<PWAInstallPrompt />)
    act(() => {
      const evt = new Event('beforeinstallprompt') as Event & {
        prompt: () => Promise<void>
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
      }
      evt.prompt = vi.fn().mockResolvedValue(undefined)
      evt.userChoice = Promise.resolve({ outcome: 'accepted' })
      window.dispatchEvent(evt)
    })
    expect(screen.getByText('安装 7zi Studio 应用')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '立即安装' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '稍后再说' })).toBeInTheDocument()
  })

  it('Android 文案分支：显示离线访问等特性条目', () => {
    render(<PWAInstallPrompt />)
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    expect(screen.getByText('离线访问')).toBeInTheDocument()
    expect(screen.getByText('更快的启动')).toBeInTheDocument()
    expect(screen.getByText('原生体验')).toBeInTheDocument()
    expect(screen.getByText(/将我们的应用安装到您的设备上/)).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // 3) dismiss 持久化
  // -------------------------------------------------------------------------
  it('点击关闭按钮后横幅消失并写入 dismiss 标记与时间戳', () => {
    render(<PWAInstallPrompt />)
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    expect(screen.getByText('安装 7zi Studio 应用')).toBeInTheDocument()

    fireEvent.click(getCloseButton())

    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
    expect(localStorage.getItem('pwa-install-dismissed')).toBe('true')
    const time = localStorage.getItem('pwa-install-dismissed-time')
    expect(time).toBeTruthy()
    expect(Number(time)).toBeGreaterThan(0)
  })

  it('7 天内 dismiss 过则再次挂载不显示提示', () => {
    localStorage.setItem('pwa-install-dismissed', 'true')
    localStorage.setItem('pwa-install-dismissed-time', String(Date.now() - 60 * 1000))
    render(<PWAInstallPrompt />)
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
  })

  it('超过 7 天的 dismiss 记录允许重新显示提示', () => {
    localStorage.setItem('pwa-install-dismissed', 'true')
    localStorage.setItem(
      'pwa-install-dismissed-time',
      String(Date.now() - 8 * 24 * 60 * 60 * 1000)
    )
    render(<PWAInstallPrompt />)
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    expect(screen.getByText('安装 7zi Studio 应用')).toBeInTheDocument()
  })

  it('只有 dismiss 标记没有时间戳时不阻断提示', () => {
    localStorage.setItem('pwa-install-dismissed', 'true')
    render(<PWAInstallPrompt />)
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    expect(screen.getByText('安装 7zi Studio 应用')).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // 4) 「稍后再说」
  // -------------------------------------------------------------------------
  it('「稍后再说」关闭横幅但不写 dismiss 标记', () => {
    render(<PWAInstallPrompt />)
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    fireEvent.click(screen.getByRole('button', { name: '稍后再说' }))
    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
    expect(localStorage.getItem('pwa-install-dismissed')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 5) iOS 分支
  // -------------------------------------------------------------------------
  it('iOS 设备累计 page-views 达阈值后显示提示', async () => {
    setUserAgent(IOS_UA)
    localStorage.setItem('pwa-page-views', '2')
    render(<PWAInstallPrompt />)
    // iOS 判定与显示均通过 queueMicrotask 异步更新状态
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('安装 7zi Studio 应用')).toBeInTheDocument()
    expect(screen.getByText(/在 iOS 设备上，通过 Safari 的分享菜单添加到主屏幕/)).toBeInTheDocument()
  })

  it('iOS 设备首次访问时累计 page-views 但不显示提示', () => {
    setUserAgent(IOS_UA)
    render(<PWAInstallPrompt />)
    expect(localStorage.getItem('pwa-page-views')).toBe('1')
    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
  })

  it('iPad UA 同样被识别为 iOS', () => {
    setUserAgent(IPAD_UA)
    render(<PWAInstallPrompt />)
    expect(localStorage.getItem('pwa-page-views')).toBe('1')
  })

  it('iOS 且无 deferredPrompt 时点击「立即安装」打开 iOS 引导浮层', async () => {
    setUserAgent(IOS_UA)
    localStorage.setItem('pwa-page-views', '2')
    render(<PWAInstallPrompt />)
    await act(async () => {
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole('button', { name: '立即安装' }))
    expect(screen.getByText('在 iOS 上安装')).toBeInTheDocument()
    expect(screen.getByText('点击底部的分享按钮')).toBeInTheDocument()
  })

  it('iOS 引导可用「知道了」关闭', async () => {
    setUserAgent(IOS_UA)
    localStorage.setItem('pwa-page-views', '2')
    render(<PWAInstallPrompt />)
    await act(async () => {
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole('button', { name: '立即安装' }))
    expect(screen.getByText('在 iOS 上安装')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '知道了' }))
    expect(screen.queryByText('在 iOS 上安装')).toBeNull()
  })

  it('iOS 引导可用关闭按钮关闭', async () => {
    setUserAgent(IOS_UA)
    localStorage.setItem('pwa-page-views', '2')
    render(<PWAInstallPrompt />)
    await act(async () => {
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole('button', { name: '立即安装' }))
    fireEvent.click(getCloseButton())
    expect(screen.queryByText('在 iOS 上安装')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 6) appinstalled
  // -------------------------------------------------------------------------
  it('appinstalled 事件触发后组件整体不再渲染', async () => {
    const { container } = render(<PWAInstallPrompt />)
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    expect(screen.getByText('安装 7zi Studio 应用')).toBeInTheDocument()
    act(() => {
      window.dispatchEvent(new Event('appinstalled'))
    })
    await waitFor(() => {
      expect(container).toBeEmptyDOMElement()
    })
    expect(localStorage.getItem('pwa-installed')).toBe('true')
  })

  // -------------------------------------------------------------------------
  // 7) 已安装模式
  // -------------------------------------------------------------------------
  it('navigator.standalone 为 true 时视为已安装，不渲染提示', async () => {
    setStandalone(true)
    const { container } = render(<PWAInstallPrompt />)
    await waitFor(() => {
      expect(container).toBeEmptyDOMElement()
    })
  })

  it('display-mode: standalone 匹配时视为已安装，不渲染提示', async () => {
    env.matchMediaMatches = true
    const { container } = render(<PWAInstallPrompt />)
    await waitFor(() => {
      expect(container).toBeEmptyDOMElement()
    })
  })

  it('已安装时 beforeinstallprompt 不再显示横幅', async () => {
    env.matchMediaMatches = true
    render(<PWAInstallPrompt />)
    await waitFor(() => {
      expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
    })
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'))
    })
    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 8) 安装被接受 / 被拒绝 / prompt 抛错
  // -------------------------------------------------------------------------
  it('用户接受安装时写入 pwa-installed 标记', async () => {
    const prompt = vi.fn().mockResolvedValue(undefined)
    const userChoice = Promise.resolve({ outcome: 'accepted' as const })
    render(<PWAInstallPrompt />)
    act(() => {
      const evt = new Event('beforeinstallprompt') as Event & {
        prompt: () => Promise<void>
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
      }
      evt.prompt = prompt
      evt.userChoice = userChoice
      window.dispatchEvent(evt)
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即安装' }))
    })
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('pwa-installed')).toBe('true')
    expect(localStorage.getItem('pwa-install-dismissed')).toBeNull()
    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
  })

  it('用户拒绝安装时写入 dismiss 标记与时间戳', async () => {
    const prompt = vi.fn().mockResolvedValue(undefined)
    const userChoice = Promise.resolve({ outcome: 'dismissed' as const })
    render(<PWAInstallPrompt />)
    act(() => {
      const evt = new Event('beforeinstallprompt') as Event & {
        prompt: () => Promise<void>
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
      }
      evt.prompt = prompt
      evt.userChoice = userChoice
      window.dispatchEvent(evt)
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即安装' }))
    })
    expect(localStorage.getItem('pwa-install-dismissed')).toBe('true')
    expect(localStorage.getItem('pwa-install-dismissed-time')).toBeTruthy()
    expect(localStorage.getItem('pwa-installed')).toBeNull()
  })

  it('prompt() 抛错时静默处理，横幅仍然关闭', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const prompt = vi.fn().mockRejectedValue(new Error('prompt 失败'))
    render(<PWAInstallPrompt />)
    act(() => {
      const evt = new Event('beforeinstallprompt') as Event & {
        prompt: () => Promise<void>
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
      }
      evt.prompt = prompt
      evt.userChoice = Promise.resolve({ outcome: 'accepted' })
      window.dispatchEvent(evt)
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即安装' }))
    })
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('安装 7zi Studio 应用')).toBeNull()
    consoleError.mockRestore()
  })

  // -------------------------------------------------------------------------
  // 9) 卸载时移除监听
  // -------------------------------------------------------------------------
  it('卸载组件后不再响应 beforeinstallprompt', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(<PWAInstallPrompt />)
    unmount()
    expect(removeSpy).toHaveBeenCalledWith('beforeinstallprompt', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('appinstalled', expect.any(Function))
    removeSpy.mockRestore()
  })
})
