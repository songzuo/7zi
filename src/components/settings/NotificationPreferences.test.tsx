/**
 * NotificationPreferences Component Tests (T745)
 *
 * Covers: loading spinner, initial render from API map (channels/events
 * labels+descriptions, on/off visual state), load failure (HTTP error +
 * fetch reject -> error banner + toast), default fallback state when API
 * returns success:false, single channel/event toggles + unsaved indicator,
 * enable-all/disable-all for channels & events, save success (toast +
 * onSave callback with server data + indicator cleared + PUT payload),
 * save HTTP failure / logical failure / reject, reset (confirm accepted ->
 * DELETE + map conversion + toast; confirm declined -> no request; reset
 * failure -> error), exported CHANNEL_INFO/EVENT_INFO metadata, custom
 * className, default export identity, custom userId propagation.
 *
 * Only fetch and the toast store (`@/stores/uiStore` useToastActions) —
 * external boundaries — are mocked. Component state logic runs for real.
 * NOTE: 两树差异——workspace 版 `const toast = useToastActions()`（对象），
 * 7zi-project 版解构 `{error: toastError, success: toastSuccess}`。mock
 * 返回同时含 error/success 函数的对象，两树共用本文件逐字一致。
 * `confirm` 是浏览器全局设施，按外部边界 stub。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import {
  NotificationPreferences,
  CHANNEL_INFO,
  EVENT_INFO,
} from './NotificationPreferences'
import DefaultExport from './NotificationPreferences'

// ---------------------------------------------------------------------------
// Toast mock (external boundary: uiStore)
// ---------------------------------------------------------------------------

const toastError = vi.fn()
const toastSuccess = vi.fn()

// NOTE: mock 必须返回**稳定引用**的对象：组件把 toast 对象放进 loadPreferences
// 的 useCallback 依赖；若每次渲染返回新对象，effect 会反复重拉 GET 并覆盖
// 保存/重置失败的状态（workspace 版真实行为，7zi 版已解构为稳定函数）。
const toastActions = { error: toastError, success: toastSuccess }
vi.mock('@/stores/uiStore', () => ({
  useToastActions: () => toastActions,
}))

// ---------------------------------------------------------------------------
// fetch mock helpers
// ---------------------------------------------------------------------------

const LOADED = {
  channels: { email: true, push: false, in_app: true, sms: false },
  events: {
    agent_events: true,
    wallet_events: false,
    security_alerts: true,
    marketing: false,
  },
}

function okJson(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

type FetchMock = ReturnType<typeof vi.fn>

function installFetch(overrides: {
  get?: () => Promise<Response>
  put?: () => Promise<Response>
  del?: () => Promise<Response>
} = {}): FetchMock {
  const impl = async (_url: string, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase()
    if (method === 'PUT') {
      return overrides.put
        ? overrides.put()
        : okJson({ success: true, data: LOADED })
    }
    if (method === 'DELETE') {
      return overrides.del
        ? overrides.del()
        : okJson({
            success: true,
            data: {
              email_enabled: true,
              push_enabled: true,
              in_app_enabled: false,
              sms_enabled: false,
              agent_events_enabled: false,
              wallet_events_enabled: true,
              security_alerts_enabled: true,
              marketing_enabled: true,
            },
          })
    }
    return overrides.get ? overrides.get() : okJson({ success: true, data: LOADED })
  }
  const mock = vi.fn(impl)
  vi.stubGlobal('fetch', mock)
  return mock
}

const RESET_EXPECTED = {
  channels: { email: true, push: true, in_app: false, sms: false },
  events: {
    agent_events: false,
    wallet_events: true,
    security_alerts: true,
    marketing: true,
  },
}

async function renderLoaded(props: Parameters<typeof NotificationPreferences>[0] = {}) {
  const utils = render(<NotificationPreferences {...props} />)
  await screen.findByText('🔔 通知偏好设置')
  return utils
}

/** Toggle card = button containing the label text. */
function cardButton(label: string): HTMLButtonElement {
  const el = screen.getByText(label).closest('button')
  if (!el) throw new Error(`toggle card for ${label} not found`)
  return el as HTMLButtonElement
}

beforeEach(() => {
  toastError.mockClear()
  toastSuccess.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ===========================================================================
// Exported metadata
// ===========================================================================

describe('NotificationPreferences metadata exports', () => {
  it('CHANNEL_INFO covers all four channels with label/icon/description', () => {
    expect(Object.keys(CHANNEL_INFO).sort()).toEqual([
      'email',
      'in_app',
      'push',
      'sms',
    ])
    for (const info of Object.values(CHANNEL_INFO)) {
      expect(info.label.length).toBeGreaterThan(0)
      expect(info.icon.length).toBeGreaterThan(0)
      expect(info.description.length).toBeGreaterThan(0)
    }
    expect(CHANNEL_INFO.email.label).toBe('邮件通知')
    expect(CHANNEL_INFO.sms.label).toBe('短信通知')
  })

  it('EVENT_INFO covers all four event types', () => {
    expect(Object.keys(EVENT_INFO).sort()).toEqual([
      'agent_events',
      'marketing',
      'security_alerts',
      'wallet_events',
    ])
    expect(EVENT_INFO.security_alerts.label).toBe('安全警报')
    expect(EVENT_INFO.agent_events.description).toContain('智能体')
  })

  it('default export is the same component as named export', () => {
    expect(DefaultExport).toBe(NotificationPreferences)
  })
})

// ===========================================================================
// Loading & initial load
// ===========================================================================

describe('NotificationPreferences loading & initial render', () => {
  it('shows spinner while preferences are loading', () => {
    installFetch({ get: () => new Promise<Response>(() => {}) })
    const { container } = render(<NotificationPreferences />)
    expect(screen.queryByText('🔔 通知偏好设置')).toBeNull()
    expect(container.querySelector('.animate-spin')).not.toBeNull()
  })

  it('loads preferences from API with userId query + x-user-id header', async () => {
    const fetchMock = installFetch()
    await renderLoaded({ userId: 'user-77' })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/user/preferences?format=map&userId=user-77')
    expect(init.headers).toMatchObject({ 'x-user-id': 'user-77' })
  })

  it('uses demo-user as default userId', async () => {
    const fetchMock = installFetch()
    await renderLoaded()
    expect(fetchMock.mock.calls[0][0]).toContain('userId=demo-user')
  })

  it('renders header, both sections and all channel/event labels + descriptions', async () => {
    installFetch()
    await renderLoaded()
    expect(screen.getByText('自定义您希望接收的通知类型和方式')).toBeInTheDocument()
    expect(screen.getByText(/通知渠道/)).toBeInTheDocument()
    expect(screen.getByText(/事件类型/)).toBeInTheDocument()
    for (const ch of Object.keys(CHANNEL_INFO) as (keyof typeof CHANNEL_INFO)[]) {
      expect(screen.getByText(CHANNEL_INFO[ch].label)).toBeInTheDocument()
      expect(screen.getByText(CHANNEL_INFO[ch].description)).toBeInTheDocument()
    }
    for (const ev of Object.keys(EVENT_INFO) as (keyof typeof EVENT_INFO)[]) {
      expect(screen.getByText(EVENT_INFO[ev].label)).toBeInTheDocument()
      expect(screen.getByText(EVENT_INFO[ev].description)).toBeInTheDocument()
    }
  })

  it('applies custom className to the root container', async () => {
    installFetch()
    const { container } = await renderLoaded({ className: 'my-prefs' })
    expect(container.firstElementChild?.className).toContain('my-prefs')
  })

  it('reflects loaded on/off state via blue border classes on cards', async () => {
    installFetch()
    await renderLoaded()
    // email loaded true -> blue border; push loaded false -> zinc border
    expect(cardButton('邮件通知').className).toContain('border-blue-500')
    expect(cardButton('推送通知').className).toContain('border-zinc-200')
    expect(cardButton('智能体事件').className).toContain('border-blue-500')
    expect(cardButton('钱包事件').className).toContain('border-zinc-200')
  })

  it('save button starts disabled (no unsaved changes)', async () => {
    installFetch()
    await renderLoaded()
    const save = screen.getByRole('button', { name: '保存设置' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    expect(screen.queryByText('有未保存的更改')).toBeNull()
  })

  it('keeps built-in defaults when API returns success:false (no error shown)', async () => {
    installFetch({
      get: async () => okJson({ success: false, error: 'no prefs yet' }),
    })
    await renderLoaded()
    // defaults: sms=false, email=true, marketing=false
    expect(cardButton('邮件通知').className).toContain('border-blue-500')
    expect(cardButton('短信通知').className).toContain('border-zinc-200')
    expect(cardButton('营销信息').className).toContain('border-zinc-200')
    expect(screen.queryByText('加载偏好设置失败')).toBeNull()
  })
})

describe('NotificationPreferences load failures', () => {
  it('shows error banner + toast.error when load HTTP fails', async () => {
    installFetch({ get: async () => okJson({}, 500) })
    render(<NotificationPreferences />)
    expect(await screen.findByText('加载偏好设置失败')).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('加载偏好设置失败')
  })

  it('shows error banner + toast.error when load fetch rejects', async () => {
    installFetch({
      get: async () => {
        throw new Error('offline')
      },
    })
    render(<NotificationPreferences />)
    expect(await screen.findByText('加载偏好设置失败')).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('加载偏好设置失败')
  })
})

// ===========================================================================
// Toggles & unsaved indicator
// ===========================================================================

describe('NotificationPreferences toggles', () => {
  it('toggling a channel off updates its card state, shows unsaved hint, enables save', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(cardButton('邮件通知')) // true -> false
    expect(cardButton('邮件通知').className).toContain('border-zinc-200')
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: '保存设置' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
  })

  it('toggling a channel on flips it to enabled style', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(cardButton('短信通知')) // false -> true
    expect(cardButton('短信通知').className).toContain('border-blue-500')
  })

  it('toggling an event updates only that event card', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(cardButton('营销信息')) // false -> true
    expect(cardButton('营销信息').className).toContain('border-blue-500')
    // other events untouched
    expect(cardButton('钱包事件').className).toContain('border-zinc-200')
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
  })

  it('double toggle returns card to original state but unsaved hint remains', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(cardButton('邮件通知'))
    fireEvent.click(cardButton('邮件通知'))
    expect(cardButton('邮件通知').className).toContain('border-blue-500')
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
  })

  it('"全部启用" (channels) turns every channel on', async () => {
    installFetch()
    await renderLoaded()
    const btns = screen.getAllByRole('button', { name: '全部启用' })
    fireEvent.click(btns[0]) // first section = channels
    for (const label of ['邮件通知', '推送通知', '应用内通知', '短信通知']) {
      expect(cardButton(label).className).toContain('border-blue-500')
    }
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
  })

  it('"全部禁用" (channels) turns every channel off', async () => {
    installFetch()
    await renderLoaded()
    const btns = screen.getAllByRole('button', { name: '全部禁用' })
    fireEvent.click(btns[0])
    for (const label of ['邮件通知', '推送通知', '应用内通知', '短信通知']) {
      expect(cardButton(label).className).toContain('border-zinc-200')
    }
  })

  it('"全部启用" (events) turns every event on', async () => {
    installFetch()
    await renderLoaded()
    const btns = screen.getAllByRole('button', { name: '全部启用' })
    fireEvent.click(btns[1]) // second section = events
    for (const label of ['智能体事件', '钱包事件', '安全警报', '营销信息']) {
      expect(cardButton(label).className).toContain('border-blue-500')
    }
  })

  it('"全部禁用" (events) turns every event off', async () => {
    installFetch()
    await renderLoaded()
    const btns = screen.getAllByRole('button', { name: '全部禁用' })
    fireEvent.click(btns[1])
    for (const label of ['智能体事件', '钱包事件', '安全警报', '营销信息']) {
      expect(cardButton(label).className).toContain('border-zinc-200')
    }
  })

  it('channel enable-all does not affect event cards', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(screen.getAllByRole('button', { name: '全部禁用' })[0])
    // wallet event was loaded false, agent true — both unchanged by channel op
    expect(cardButton('智能体事件').className).toContain('border-blue-500')
    expect(cardButton('钱包事件').className).toContain('border-zinc-200')
  })
})

// ===========================================================================
// Save
// ===========================================================================

describe('NotificationPreferences save', () => {
  it('PUTs current preferences, clears unsaved hint, toasts success, calls onSave with server data', async () => {
    const serverData = {
      channels: { email: false, push: false, in_app: true, sms: false },
      events: LOADED.events,
    }
    const fetchMock = installFetch({
      put: async () => okJson({ success: true, data: serverData }),
    })
    const onSave = vi.fn()
    await renderLoaded({ onSave })
    fireEvent.click(cardButton('邮件通知')) // email true->false
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('偏好设置已保存'))
    expect(onSave).toHaveBeenCalledWith(serverData)
    await waitFor(() =>
      expect(screen.queryByText('有未保存的更改')).toBeNull(),
    )
    const putCall = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PUT',
    )
    expect(putCall?.[0]).toContain('/api/user/preferences?userId=demo-user')
    expect(JSON.parse((putCall?.[1] as RequestInit).body as string)).toEqual({
      channels: { email: false, push: false, in_app: true, sms: false },
      events: LOADED.events,
    })
  })

  it('shows error banner + toast.error and keeps unsaved hint when save HTTP fails', async () => {
    installFetch({ put: async () => okJson({}, 500) })
    await renderLoaded()
    fireEvent.click(cardButton('邮件通知'))
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    expect(await screen.findByText('保存偏好设置失败')).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('保存偏好设置失败')
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
  })

  it('shows error when save returns success:false (logical failure)', async () => {
    installFetch({
      put: async () => okJson({ success: false, error: 'quota exceeded' }),
    })
    await renderLoaded()
    fireEvent.click(cardButton('邮件通知'))
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    expect(await screen.findByText('保存偏好设置失败')).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('保存偏好设置失败')
  })

  it('shows error when save fetch rejects', async () => {
    installFetch({
      put: async () => {
        throw new Error('offline')
      },
    })
    await renderLoaded()
    fireEvent.click(cardButton('邮件通知'))
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    expect(await screen.findByText('保存偏好设置失败')).toBeInTheDocument()
  })

  it('save works without onSave prop (optional callback)', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(cardButton('邮件通知'))
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('偏好设置已保存'))
  })
})

// ===========================================================================
// Reset
// ===========================================================================

describe('NotificationPreferences reset', () => {
  it('does nothing (no DELETE) when confirm is declined', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false))
    const fetchMock = installFetch()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: '重置为默认' }))
    expect(globalThis.confirm).toHaveBeenCalledWith('确定要重置为默认设置吗？')
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'DELETE',
      ),
    ).toBe(false)
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('resets to server defaults via DELETE, converts flat fields to map, toasts success, clears unsaved hint', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    const fetchMock = installFetch()
    await renderLoaded()
    fireEvent.click(cardButton('邮件通知')) // unsaved change first
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重置为默认' }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('已重置为默认设置'))
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'DELETE',
      ),
    ).toBe(true)
    await waitFor(() => expect(screen.queryByText('有未保存的更改')).toBeNull())
    // converted map applied to cards: push now on, in_app now off,
    // agent_events now off, marketing now on
    expect(cardButton('推送通知').className).toContain('border-blue-500')
    expect(cardButton('应用内通知').className).toContain('border-zinc-200')
    expect(cardButton('智能体事件').className).toContain('border-zinc-200')
    expect(cardButton('营销信息').className).toContain('border-blue-500')
    expect(RESET_EXPECTED.channels.push).toBe(true)
  })

  it('shows error banner + toast.error when reset HTTP fails', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    installFetch({ del: async () => okJson({}, 500) })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: '重置为默认' }))
    expect(await screen.findByText('重置失败')).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('重置失败')
  })

  it('shows error when reset fetch rejects', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    installFetch({
      del: async () => {
        throw new Error('offline')
      },
    })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: '重置为默认' }))
    expect(await screen.findByText('重置失败')).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('重置失败')
  })
})
