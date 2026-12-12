/**
 * T937：settings/NotificationPreferences.tsx 补测（新增分支）
 * 既有 NotificationPreferences.test.tsx 已 31 例覆盖主路径；本文件只补其
 * 未覆盖：CHANNEL_INFO/EVENT_INFO 的图标精确映射、loading spinner 的
 * 无语义结构、channel/event toggle 卡 button 语义与 ToggleSwitch 位置类
 * （translate-x-6 / translate-x-1）、reset confirm 同意时 DELETE 与
 * 服务端 flat→map 的 sms_enabled 真值路径、无变更时保存按钮 disabled
 * 再 toggle 后启用的精确翻转、onSave 未传时的可选链、自定义 userId
 * 同步到 PUT/DELETE 的 x-user-id header、save 中按钮文案切换为「保存中...」
 * （fetch 未 resolve 时的中间态）、双击 enable-all 后 unsaved 提示恒在。
 * 外部边界：fetch 与 uiStore toast（useToastActions 稳定对象）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import {
  NotificationPreferences,
  CHANNEL_INFO,
  EVENT_INFO,
} from '../NotificationPreferences'

const toastError = vi.fn()
const toastSuccess = vi.fn()
const toastActions = { error: toastError, success: toastSuccess }
vi.mock('@/stores/uiStore', () => ({
  useToastActions: () => toastActions,
}))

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
let fetchMock: FetchMock

function installFetch(overrides: {
  get?: () => Promise<Response>
  put?: () => Promise<Response>
  del?: () => Promise<Response>
} = {}) {
  const impl = async (_url: string, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase()
    if (method === 'PUT') return overrides.put ? overrides.put() : okJson({ success: true, data: LOADED })
    if (method === 'DELETE') {
      return overrides.del
        ? overrides.del()
        : okJson({
            success: true,
            data: {
              email_enabled: false, push_enabled: false,
              in_app_enabled: true, sms_enabled: true,
              agent_events_enabled: true, wallet_events_enabled: false,
              security_alerts_enabled: false, marketing_enabled: true,
            },
          })
    }
    return overrides.get ? overrides.get() : okJson({ success: true, data: LOADED })
  }
  fetchMock = vi.fn(impl)
  vi.stubGlobal('fetch', fetchMock)
}

async function renderLoaded(props: { userId?: string; onSave?: (p: typeof LOADED) => void } = {}) {
  const utils = render(<NotificationPreferences {...props} />)
  await screen.findByText(/通知偏好设置/)
  return utils
}

beforeEach(() => {
  toastError.mockClear()
  toastSuccess.mockClear()
  installFetch()
  vi.stubGlobal('confirm', vi.fn(() => true))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('T937 CHANNEL_INFO / EVENT_INFO 图标精确映射', () => {
  it('四渠道 icon 分别为 📧/📲/🔔/📱', () => {
    expect(CHANNEL_INFO.email.icon).toBe('📧')
    expect(CHANNEL_INFO.push.icon).toBe('📲')
    expect(CHANNEL_INFO.in_app.icon).toBe('🔔')
    expect(CHANNEL_INFO.sms.icon).toBe('📱')
  })

  it('四事件 icon 分别为 🤖/💰/🛡️/📢', () => {
    expect(EVENT_INFO.agent_events.icon).toBe('🤖')
    expect(EVENT_INFO.wallet_events.icon).toBe('💰')
    expect(EVENT_INFO.security_alerts.icon).toBe('🛡️')
    expect(EVENT_INFO.marketing.icon).toBe('📢')
  })

  it('每项 label/description 非空', () => {
    for (const v of [...Object.values(CHANNEL_INFO), ...Object.values(EVENT_INFO)]) {
      expect(v.label.length).toBeGreaterThan(0)
      expect(v.description.length).toBeGreaterThan(0)
    }
  })
})

describe('T937 ToggleSwitch 位置类与卡片语义', () => {
  it('enabled 卡的开关 knob 带 translate-x-6，disabled 卡带 translate-x-1', async () => {
    await renderLoaded()
    const emailCard = screen.getByText('邮件通知').closest('button') as HTMLElement
    expect(emailCard.querySelector('.translate-x-6')).not.toBeNull()
    const pushCard = screen.getByText('推送通知').closest('button') as HTMLElement
    expect(pushCard.querySelector('.translate-x-1')).not.toBeNull()
  })

  it('每张 channel/event 卡均为 <button> 元素（键盘可达）', async () => {
    await renderLoaded()
    const emailCard = screen.getByText('邮件通知').closest('button')
    expect(emailCard).not.toBeNull()
    const agentCard = screen.getByText('智能体事件').closest('button')
    expect(agentCard).not.toBeNull()
  })

  it('loading 态 spinner 容器无任何文本', async () => {
    let resolveGet: ((r: Response) => void) | null = null
    installFetch({
      get: () => new Promise<Response>(res => { resolveGet = res }),
    })
    const { container } = render(<NotificationPreferences />)
    expect(container.textContent?.trim()).toBe('')
    expect(container.querySelector('.animate-spin')).not.toBeNull()
    // 等待 GET 已被发起（resolveGet 赋值后）再 resolve
    await waitFor(() => expect(resolveGet).not.toBeNull())
    resolveGet?.(okJson({ success: true, data: LOADED }))
    await screen.findByText(/通知偏好设置/)
  })
})

describe('T937 保存按钮状态翻转', () => {
  it('初始无变更时保存 disabled；toggle sms 后启用', async () => {
    await renderLoaded()
    const saveBtn = screen.getByText('保存设置')
    expect(saveBtn).toBeDisabled()
    fireEvent.click(screen.getByText('短信通知'))
    expect(saveBtn).not.toBeDisabled()
  })

  it('保存请求未完成时按钮文案为「保存中...」且 disabled', async () => {
    let resolvePut: ((r: Response) => void) | null = null
    installFetch({
      put: () => new Promise<Response>(res => { resolvePut = res }),
    })
    await renderLoaded()
    fireEvent.click(screen.getByText('短信通知'))
    fireEvent.click(screen.getByText('保存设置'))
    await waitFor(() => expect(screen.getByText('保存中...')).toBeInTheDocument())
    expect(screen.getByText('保存中...')).toBeDisabled()
    resolvePut?.(okJson({ success: true, data: LOADED }))
    await waitFor(() => expect(screen.getByText('保存设置')).toBeInTheDocument())
  })

  it('全部启用 channels 后 unsaved 提示出现', async () => {
    await renderLoaded()
    fireEvent.click(screen.getAllByText('全部启用')[0])
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
  })
})

describe('T937 reset 默认值 sms_enabled=true 路径', () => {
  it('DELETE 返回 sms_enabled=true 时 map 中 sms 为 true（与默认 data 转换一致）', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByText('重置为默认'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('已重置为默认设置'))
    const smsCard = screen.getByText('短信通知').closest('button') as HTMLElement
    expect(smsCard.className).toContain('border-blue-500')
  })

  it('reset 时 confirm 文案精确', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByText('重置为默认'))
    expect(window.confirm).toHaveBeenCalledWith('确定要重置为默认设置吗？')
  })
})

describe('T937 自定义 userId 同步到写请求 header', () => {
  it('PUT 与 DELETE 均携带 x-user-id=custom-42', async () => {
    await renderLoaded({ userId: 'custom-42' })
    fireEvent.click(screen.getByText('短信通知'))
    fireEvent.click(screen.getByText('保存设置'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('偏好设置已保存'))
    const putCall = fetchMock.mock.calls.find((c: unknown[]) => {
      const init = c[1] as RequestInit | undefined
      return init?.method === 'PUT'
    }) as [string, RequestInit]
    expect(putCall[0]).toContain('userId=custom-42')
    expect((putCall[1].headers as Record<string, string>)['x-user-id']).toBe('custom-42')

    fireEvent.click(screen.getByText('重置为默认'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('已重置为默认设置'))
    const delCall = fetchMock.mock.calls.find((c: unknown[]) => {
      const init = c[1] as RequestInit | undefined
      return init?.method === 'DELETE'
    }) as [string, RequestInit]
    expect(delCall[0]).toContain('userId=custom-42')
    expect((delCall[1].headers as Record<string, string>)['x-user-id']).toBe('custom-42')
  })

  it('onSave 回调收到服务端返回 data（非本地 preferences 对象）', async () => {
    const serverData = { ...LOADED, channels: { ...LOADED.channels, sms: true } }
    installFetch({ put: () => okJson({ success: true, data: serverData }) })
    const onSave = vi.fn()
    await renderLoaded({ onSave })
    fireEvent.click(screen.getByText('短信通知'))
    fireEvent.click(screen.getByText('保存设置'))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(serverData))
  })
})

describe('T937 双 section 全部启用/禁用互不影响', () => {
  it('channels 全部禁用后 events 卡状态不变', async () => {
    await renderLoaded()
    fireEvent.click(screen.getAllByText('全部禁用')[0])
    const agentCard = screen.getByText('智能体事件').closest('button') as HTMLElement
    // agent_events 原为 true，channels 操作不应改变它
    expect(agentCard.className).toContain('border-blue-500')
    const emailCard = screen.getByText('邮件通知').closest('button') as HTMLElement
    expect(emailCard.className).not.toContain('border-blue-500')
  })

  it('events 全部启用后 channels 卡状态不变', async () => {
    await renderLoaded()
    fireEvent.click(screen.getAllByText('全部启用')[1])
    const pushCard = screen.getByText('推送通知').closest('button') as HTMLElement
    // push 原为 false
    expect(pushCard.className).not.toContain('border-blue-500')
    const marketingCard = screen.getByText('营销信息').closest('button') as HTMLElement
    expect(marketingCard.className).toContain('border-blue-500')
  })
})
