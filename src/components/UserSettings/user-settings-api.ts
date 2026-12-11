/**
 * UserSettings 客户端数据层 — 接 /api/user/settings 与 /api/auth/change-password
 *
 * 策略（与服务端契约对齐，见 src/app/api/user/settings/route.ts）：
 * - 身份只来自 httpOnly `auth_token` cookie（同源 credentials），不带 user_id。
 * - GET/PATCH 成功 -> 用服务端返回的 settings 刷新界面。
 * - 401/404/5xx/网络失败 -> 抛出 SettingsUnavailableError，调用方回落 localStorage
 *   （未登录/后端未接真 auth 时页面仍可用，不阻塞本地设置）。
 * - 400（校验细节）/403 -> 抛出 SettingsApiError（带 details），不回落，调用方提示用户。
 */
'use client'

export interface ServerSettings {
  username?: string
  email?: string
  avatar?: string | null
  bio?: string
  theme?: string
  language?: string
  locale?: string
  timezone?: string
  dateFormat?: string
  timeFormat?: string
  notifications?: {
    enabled?: boolean
    sound?: boolean
    email?: boolean
    push?: boolean
  }
  preferences?: Record<string, unknown>
  privacy?: {
    profileVisibility?: string
    showEmail?: boolean
    showActivity?: boolean
    allowMessages?: boolean
    dataCollection?: boolean
  }
  security?: { twoFactorEnabled?: boolean }
}

export interface SettingsPatch {
  nickname?: string
  bio?: string
  avatar?: string | null
  theme?: string
  privacy?: ServerSettings['privacy']
  security?: { twoFactorEnabled?: boolean }
  notifications?: ServerSettings['notifications']
}

/** 后端不可用（未登录 401 / 不存在 404 / 服务端 5xx / 网络错误）——调用方回落本地。 */
export class SettingsUnavailableError extends Error {
  readonly status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'SettingsUnavailableError'
    this.status = status
  }
}

/** 后端明确拒绝（校验 400 / 越权 403）——带 details，不回落。 */
export class SettingsApiError extends Error {
  readonly status: number
  readonly details?: Record<string, string>
  constructor(message: string, status: number, details?: Record<string, string>) {
    super(message)
    this.name = 'SettingsApiError'
    this.status = status
    this.details = details
  }
}

async function parseBody(res: Response): Promise<{ settings?: ServerSettings; error?: string; details?: Record<string, string> }> {
  try {
    return (await res.json()) as { settings?: ServerSettings; error?: string; details?: Record<string, string> }
  } catch {
    return {}
  }
}

async function requestSettings(method: 'GET' | 'PATCH' | 'POST', body?: SettingsPatch): Promise<ServerSettings> {
  let res: Response
  try {
    res = await fetch('/api/user/settings', {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new SettingsUnavailableError('network unavailable')
  }

  const payload = await parseBody(res)

  if (res.ok) {
    if (!payload.settings) throw new SettingsUnavailableError('empty settings response', res.status)
    return payload.settings
  }
  if (res.status === 400 || res.status === 403) {
    throw new SettingsApiError(payload.error || 'Settings request rejected', res.status, payload.details)
  }
  // 401 未登录 / 404 不存在 / 5xx：回落本地
  throw new SettingsUnavailableError(payload.error || `settings unavailable (${res.status})`, res.status)
}

/** 拉取服务端聚合设置；不可用时抛 SettingsUnavailableError。 */
export function fetchUserSettings(): Promise<ServerSettings> {
  return requestSettings('GET')
}

/** 部分更新；成功返回服务端最新 settings。 */
export function patchUserSettings(patch: SettingsPatch): Promise<ServerSettings> {
  return requestSettings('PATCH', patch)
}

/** 重置为默认（POST /api/user/settings）。 */
export function resetUserSettings(): Promise<ServerSettings> {
  return requestSettings('POST', {})
}

/**
 * 修改密码 — POST /api/auth/change-password
 * 成功后服务端已撤销全部 token（强制重登），调用方不得在本页标记“已保存”后继续会话。
 * 401/404/5xx/网络失败 -> SettingsUnavailableError；400 -> SettingsApiError。
 */
export async function changePassword(input: {
  currentPassword: string
  newPassword: string
}): Promise<void> {
  let res: Response
  try {
    res = await fetch('/api/auth/change-password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  } catch {
    throw new SettingsUnavailableError('network unavailable')
  }

  const payload = await parseBody(res)
  if (res.ok) return
  if (res.status === 400 || res.status === 403) {
    throw new SettingsApiError(payload.error || 'Password change rejected', res.status, payload.details)
  }
  throw new SettingsUnavailableError(payload.error || `password change unavailable (${res.status})`, res.status)
}
