/**
 * T773 — ServiceWorkerRegistration 测试
 *
 * 覆盖（注册成功 / 失败 / 更新 / 注销 / 缓存清理 分支）：
 * - 浏览器支持 serviceWorker 时注册 /sw.js（scope '/'）
 * - 清理旧 SW：active.scriptURL 不以 /sw.js 结尾的注册被 unregister
 * - 通过 MessageChannel 握手取回 SW 版本（GET_VERSION → VERSION）
 * - 注册失败 → console.error('[SW] Service Worker registration failed:') + sw-error 事件
 * - updatefound → 新 SW installed 且存在 controller → 顶部「新版本可用」横幅 + sw-updated 事件
 * - 没有 controller 时不显示横幅
 * - 横幅「刷新」按钮 → 向 waiting worker 发送 SKIP_WAITING
 * - 没有 waiting worker 时刷新 → window.location.reload()
 * - waiting worker 的 controllerchange → 触发 reload
 * - 横幅关闭按钮 → 隐藏横幅
 * - 离线指示器：navigator.onLine=false 时显示，online/offline 事件更新
 * - window.__SW_CONTROL 暴露 update/clearCache/getVersion/isOnline/hasUpdate
 * - getServiceWorkerRegistration 返回控制句柄 / 不支持时返回 null
 * - registerServiceWorker 不抛错
 * - 卸载时移除 online/offline 监听
 *
 * 外部边界（navigator.serviceWorker、caches、window.location、console）可桩；
 * 组件内部派生逻辑（版本握手、状态机、事件派发）真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react'
import {
  ServiceWorkerRegistration,
  registerServiceWorker,
  getServiceWorkerRegistration,
} from '@/components/ServiceWorkerRegistration'

// ---------------------------------------------------------------------------
// SW 桩
// ---------------------------------------------------------------------------
const sw = vi.hoisted(() => ({
  register: vi.fn(),
  getRegistrations: vi.fn(),
  controller: null as unknown,
}))

interface FakeWorker {
  state: string
  postMessage: ReturnType<typeof vi.fn>
  addEventListener: ReturnType<typeof vi.fn>
  _fire: (type: string) => void
}

function makeWorker(state: string, version = '1.0.0'): FakeWorker {
  const listeners: Record<string, Array<() => void>> = {}
  const postMessage = vi.fn((msg: unknown, transfer?: unknown[]) => {
    // 模拟 SW 对 GET_VERSION 的应答：把 VERSION 消息回传给 MessageChannel
    const port = (transfer && transfer[0]) as { postMessage: (m: unknown) => void } | undefined
    if (msg && (msg as { type?: string }).type === 'GET_VERSION' && port) {
      port.postMessage({ type: 'VERSION', version })
    }
  })
  const addEventListener = vi.fn((type: string, cb: () => void) => {
    ;(listeners[type] ||= []).push(cb)
  })
  return {
    state,
    postMessage,
    addEventListener,
    _fire: (type: string) => {
      ;(listeners[type] || []).forEach(cb => cb())
    },
  }
}

function makeRegistration(options: { scriptURL?: string; waiting?: boolean } = {}) {
  const active = makeWorker('activated')
  const installing = makeWorker('installing')
  const waiting = options.waiting ? makeWorker('installed') : null
  const listeners: Record<string, Array<() => void>> = {}
  return {
    active: { ...active, scriptURL: options.scriptURL ?? 'http://localhost/sw.js' } as ReturnType<typeof makeWorker> & { scriptURL: string },
    installing: installing as unknown,
    waiting: waiting as unknown,
    unregister: vi.fn().mockResolvedValue(true),
    update: vi.fn().mockResolvedValue(undefined),
    addEventListener: vi.fn((type: string, cb: () => void) => {
      ;(listeners[type] ||= []).push(cb)
    }),
    removeEventListener: vi.fn(),
    _fire: (type: string) => {
      ;(listeners[type] || []).forEach(cb => cb())
    },
    _installing: installing,
    _waiting: waiting,
  }
}

function installServiceWorker(overrides: Record<string, unknown> = {}) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    writable: true,
    value: {
      register: sw.register,
      getRegistrations: sw.getRegistrations,
      controller: sw.controller,
      ready: Promise.resolve(undefined),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      message: vi.fn(),
      ...overrides,
    },
  })
}

function removeServiceWorker() {
  delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker
}

describe('T773 ServiceWorkerRegistration', () => {
  let logSpy: ReturnType<typeof vi.spyOn>
  let errorSpy: ReturnType<typeof vi.spyOn>
  let reloadMock: ReturnType<typeof vi.fn>
  let originalLocation: Location
  let onlineValue: boolean

  beforeEach(() => {
    sw.register.mockReset()
    sw.getRegistrations.mockReset()
    sw.getRegistrations.mockResolvedValue([])
    sw.controller = null

    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    originalLocation = window.location
    reloadMock = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: {
        ...originalLocation,
        href: 'http://localhost:3000/',
        pathname: '/',
        reload: reloadMock,
      },
    })

    // caches 在 jsdom 中不存在，需提供最小实现
    ;(globalThis as unknown as { caches: unknown }).caches = {
      keys: vi.fn().mockResolvedValue(['v1', 'v2']),
      delete: vi.fn().mockResolvedValue(true),
    }

    onlineValue = true
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => onlineValue,
    })
  })

  afterEach(() => {
    logSpy.mockRestore()
    errorSpy.mockRestore()
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: originalLocation,
    })
    removeServiceWorker()
  })

  // -------------------------------------------------------------------------
  // 1) 注册成功
  // -------------------------------------------------------------------------
  it('支持 serviceWorker 时注册 /sw.js 且 scope 为 /', async () => {
    const reg = makeRegistration()
    sw.register.mockResolvedValue(reg)
    installServiceWorker()

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalledTimes(1)
    })
    expect(sw.register.mock.calls[0][0]).toBe('/sw.js')
    expect(sw.register.mock.calls[0][1]).toEqual({ scope: '/' })
  })

  it('不支持 serviceWorker 时不注册且不报错', async () => {
    removeServiceWorker()
    render(<ServiceWorkerRegistration />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(sw.register).not.toHaveBeenCalled()
  })

  it('注册前先清理 scriptURL 不是 /sw.js 的旧注册', async () => {
    const legacy = makeRegistration({ scriptURL: 'http://localhost/old-worker.js' })
    const current = makeRegistration({ scriptURL: 'http://localhost/sw.js' })
    sw.getRegistrations.mockResolvedValue([legacy, current])
    sw.register.mockResolvedValue(makeRegistration())
    installServiceWorker()

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    expect(legacy.unregister).toHaveBeenCalledTimes(1)
    expect(current.unregister).not.toHaveBeenCalled()
  })

  it('通过 MessageChannel 握手取回 SW 版本并暴露给 __SW_CONTROL', async () => {
    const reg = makeRegistration()
    sw.register.mockResolvedValue(reg)
    installServiceWorker()

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(
        (window as unknown as { __SW_CONTROL?: { getVersion: () => string | null } }).__SW_CONTROL
          ?.getVersion()
      ).toBe('1.0.0')
    })
    expect(reg.active.postMessage).toHaveBeenCalledWith(
      { type: 'GET_VERSION' },
      expect.any(Array)
    )
  })

  // -------------------------------------------------------------------------
  // 2) 注册失败
  // -------------------------------------------------------------------------
  it('注册失败时输出错误日志并派发 sw-error 事件', async () => {
    sw.register.mockRejectedValue(new Error('注册炸了'))
    installServiceWorker()
    const onError = vi.fn()
    window.addEventListener('sw-error', onError)

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalled()
    })
    expect(
      errorSpy.mock.calls.some((c: unknown[]) => String(c[0]).includes('Service Worker registration failed'))
    ).toBe(true)
    expect(errorSpy.mock.calls.some((c: unknown[]) => String(c[1]).includes('注册炸了'))).toBe(true)
    await waitFor(() => {
      expect(onError).toHaveBeenCalled()
    })
    expect((onError.mock.calls[0][0] as CustomEvent).detail).toEqual({ error: '注册炸了' })
    window.removeEventListener('sw-error', onError)
  })

  // -------------------------------------------------------------------------
  // 3) updatefound → 更新横幅
  // -------------------------------------------------------------------------
  it('新 SW installed 且存在 controller 时显示「新版本可用」横幅并派发 sw-updated', async () => {
    const reg = makeRegistration()
    sw.register.mockResolvedValue(reg)
    sw.controller = { scriptURL: 'http://localhost/sw.js' }
    installServiceWorker({ controller: sw.controller })
    const onUpdated = vi.fn()
    window.addEventListener('sw-updated', onUpdated)

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    // 触发 updatefound → installing worker 的 statechange
    act(() => {
      reg._fire('updatefound')
    })
    act(() => {
      reg._installing.state='installed'; reg._installing._fire('statechange')
    })

    await waitFor(() => {
      expect(screen.getByText('新版本可用！刷新页面获取最新功能。')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(onUpdated).toHaveBeenCalled()
    })
    expect((onUpdated.mock.calls[0][0] as CustomEvent).detail).toEqual({ version: '1.0.0' })
    window.removeEventListener('sw-updated', onUpdated)
  })

  it('没有 controller 时不显示更新横幅', async () => {
    const reg = makeRegistration()
    sw.register.mockResolvedValue(reg)
    sw.controller = null
    installServiceWorker({ controller: null })

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    act(() => {
      reg._fire('updatefound')
    })
    act(() => {
      reg._installing.state='installed'; reg._installing._fire('statechange')
    })
    expect(screen.queryByText('新版本可用！刷新页面获取最新功能。')).toBeNull()
  })

  it('updatefound 时没有 installing worker 则直接返回，不渲染横幅', async () => {
    const reg = makeRegistration()
    reg.installing = null as unknown
    sw.register.mockResolvedValue(reg)
    installServiceWorker()

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    act(() => {
      reg._fire('updatefound')
    })
    expect(screen.queryByText('新版本可用！刷新页面获取最新功能。')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 4) 更新动作
  // -------------------------------------------------------------------------
  it('点击「刷新」向 waiting worker 发送 SKIP_WAITING', async () => {
    const reg = makeRegistration({ waiting: true })
    sw.register.mockResolvedValue(reg)
    sw.controller = { scriptURL: 'http://localhost/sw.js' }
    installServiceWorker({ controller: sw.controller })

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    act(() => {
      reg._fire('updatefound')
    })
    act(() => {
      reg._installing.state='installed'; reg._installing._fire('statechange')
    })
    await waitFor(() => {
      expect(screen.getByText('新版本可用！刷新页面获取最新功能。')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(reg._waiting?.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    expect(reloadMock).not.toHaveBeenCalled()
  })

  it('没有 waiting worker 时执行刷新 → 调用 location.reload', async () => {
    const reg = makeRegistration({ waiting: false })
    sw.register.mockResolvedValue(reg)
    installServiceWorker()

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    const control = (window as unknown as {
      __SW_CONTROL?: { update: () => void }
    }).__SW_CONTROL
    act(() => {
      control?.update()
    })
    expect(reloadMock).toHaveBeenCalledTimes(1)
  })

  it('waiting worker 触发 controllerchange 后刷新页面', async () => {
    const reg = makeRegistration({ waiting: true })
    sw.register.mockResolvedValue(reg)
    sw.controller = { scriptURL: 'http://localhost/sw.js' }
    installServiceWorker({ controller: sw.controller })

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    act(() => {
      reg._fire('updatefound')
    })
    act(() => {
      reg._installing.state='installed'; reg._installing._fire('statechange')
    })
    await waitFor(() => {
      expect(screen.getByText('新版本可用！刷新页面获取最新功能。')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(reloadMock).not.toHaveBeenCalled()

    // 触发 controllerchange
    const waitingListeners = (
      reg._waiting as unknown as { addEventListener: ReturnType<typeof vi.fn> }
    ).addEventListener.mock.calls
    const controllerchange = waitingListeners.find(c => c[0] === 'controllerchange')?.[1] as
      | (() => void)
      | undefined
    act(() => {
      controllerchange?.()
    })
    expect(reloadMock).toHaveBeenCalledTimes(1)
  })

  it('关闭按钮隐藏更新横幅', async () => {
    const reg = makeRegistration()
    sw.register.mockResolvedValue(reg)
    sw.controller = { scriptURL: 'http://localhost/sw.js' }
    installServiceWorker({ controller: sw.controller })

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    act(() => {
      reg._fire('updatefound')
    })
    act(() => {
      reg._installing.state='installed'; reg._installing._fire('statechange')
    })
    await waitFor(() => {
      expect(screen.getByText('新版本可用！刷新页面获取最新功能。')).toBeInTheDocument()
    })
    const closeBtn = screen
      .getAllByRole('button')
      .find(b => b.querySelector('svg') && !b.textContent?.trim()) as HTMLElement
    fireEvent.click(closeBtn)
    expect(screen.queryByText('新版本可用！刷新页面获取最新功能。')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 5) 离线指示器
  // -------------------------------------------------------------------------
  it('离线时显示离线提示，在线事件后隐藏', async () => {
    onlineValue = false
    installServiceWorker()
    sw.register.mockResolvedValue(makeRegistration())

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(
        screen.getByText('您目前处于离线状态。部分功能可能不可用。')
      ).toBeInTheDocument()
    })

    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => {
      expect(
        screen.queryByText('您目前处于离线状态。部分功能可能不可用。')
      ).toBeNull()
    })
  })

  it('offline 事件后显示离线提示', async () => {
    onlineValue = true
    installServiceWorker()
    sw.register.mockResolvedValue(makeRegistration())

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })
    await waitFor(() => {
      expect(
        screen.getByText('您目前处于离线状态。部分功能可能不可用。')
      ).toBeInTheDocument()
    })
  })

  // -------------------------------------------------------------------------
  // 6) 缓存清理
  // -------------------------------------------------------------------------
  it('clearCache 向 active worker 发 CLEAR_CACHE 并删除所有缓存后刷新', async () => {
    const reg = makeRegistration()
    sw.register.mockResolvedValue(reg)
    installServiceWorker()

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    const cachesMock = (globalThis as unknown as {
      caches: { keys: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }
    }).caches

    await act(async () => {
      await (window as unknown as { __SW_CONTROL?: { clearCache: () => Promise<void> } })
        .__SW_CONTROL?.clearCache()
    })

    expect(reg.active.postMessage).toHaveBeenCalledWith({ type: 'CLEAR_CACHE' })
    expect(cachesMock.delete).toHaveBeenCalledWith('v1')
    expect(cachesMock.delete).toHaveBeenCalledWith('v2')
    expect(reloadMock).toHaveBeenCalledTimes(1)
  })

  // -------------------------------------------------------------------------
  // 7) 暴露的控制句柄与静态工具
  // -------------------------------------------------------------------------
  it('__SW_CONTROL 暴露 isOnline / hasUpdate 状态', async () => {
    onlineValue = false
    sw.register.mockResolvedValue(makeRegistration())
    installServiceWorker()

    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      const control = (window as unknown as {
        __SW_CONTROL?: { isOnline: boolean; hasUpdate: boolean }
      }).__SW_CONTROL
      expect(control?.isOnline).toBe(false)
      expect(control?.hasUpdate).toBe(false)
    })
  })

  it('getServiceWorkerRegistration 返回 window.__SW_CONTROL', async () => {
    sw.register.mockResolvedValue(makeRegistration())
    installServiceWorker()
    render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(getServiceWorkerRegistration()).not.toBeNull()
    })
    const control = getServiceWorkerRegistration()!
    expect(typeof control.update).toBe('function')
    expect(typeof control.clearCache).toBe('function')
    expect(typeof control.getVersion).toBe('function')
  })

  it('不支持 serviceWorker 时 getServiceWorkerRegistration 返回 null', () => {
    removeServiceWorker()
    expect(getServiceWorkerRegistration()).toBeNull()
  })

  it('registerServiceWorker 在支持时不抛错（注册由组件负责）', () => {
    installServiceWorker()
    expect(() => registerServiceWorker()).not.toThrow()
    expect(sw.register).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // 8) 清理
  // -------------------------------------------------------------------------
  it('卸载时移除 online/offline 监听', async () => {
    sw.register.mockResolvedValue(makeRegistration())
    installServiceWorker()
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(<ServiceWorkerRegistration />)
    await waitFor(() => {
      expect(sw.register).toHaveBeenCalled()
    })
    unmount()
    expect(removeSpy).toHaveBeenCalledWith('online', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('offline', expect.any(Function))
    removeSpy.mockRestore()
  })
})
