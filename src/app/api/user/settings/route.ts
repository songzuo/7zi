/**
 * API Route: User Settings
 * Endpoint: /api/user/settings  (alias: /api/users/settings)
 * Methods: GET, PATCH, PUT
 *
 * Aggregates the authenticated user's profile + preferences into one
 * settings document for the settings UI:
 *   - profile fields (name/nickname, avatar, bio, email) map to the users
 *     row (name/avatar columns; bio kept in users.metadata)
 *   - preference fields (theme, locale/language, timezone, notifications)
 *     delegate to `user_preferences` (same store as /api/user/preferences)
 *   - extended UI fields (date/time format, display & privacy toggles,
 *     two-factor flag) live in users.metadata.settings so no schema change
 *     is needed; they are whitelist-merged, never replacing other metadata.
 *
 * Security (mirrors /api/user/preferences):
 *   - Identity comes only from a verified token (Bearer header, else the
 *     httpOnly `auth_token` cookie). A `user_id` in the request, if present,
 *     must match the token subject, otherwise 403 (IDOR guard).
 *   - Email is immutable here (the settings UI renders it read-only); a
 *     request to change it to a different address is rejected with 400
 *     rather than silently applied.
 *   - Role/status/permissions can never be written through this endpoint.
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  initializeUserPreferencesTable,
  getUserPreferences,
  createUserPreferences,
  updateUserPreferences,
  type UserPreferences,
} from '@/lib/db/user-preferences'
import { getUserById, updateUser } from '@/lib/auth/repository'
import { verify } from '@/lib/auth/jwt'
import { locales } from '@/i18n/config'
import { logger } from '@/lib/logger'

let dbInitialized = false
async function ensureDatabaseInitialized() {
  if (!dbInitialized) {
    await initializeUserPreferencesTable()
    dbInitialized = true
  }
}

async function resolveAuthenticatedUserId(request: NextRequest): Promise<
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string }
> {
  const authHeader = request.headers.get('authorization')
  const token =
    authHeader?.startsWith('Bearer ')
      ? authHeader.substring(7)
      : (request.cookies.get('auth_token')?.value ?? null)
  if (!token) return { ok: false, status: 401, error: 'Authorization required' }
  const result = await verify(token)
  if (!result.valid || !result.payload) return { ok: false, status: 401, error: 'Invalid token' }
  const userId = result.payload.type === 'agent' ? undefined : result.payload.sub
  if (!userId) return { ok: false, status: 403, error: 'Token is not associated with a user' }
  return { ok: true, userId }
}

interface ExtendedSettings {
  dateFormat?: string
  timeFormat?: '12h' | '24h'
  pushNotifications?: boolean
  preferences?: { sidebarCollapsed?: boolean; compactMode?: boolean; highContrast?: boolean }
  privacy?: {
    profileVisibility?: 'public' | 'friends' | 'private'
    showEmail?: boolean
    showActivity?: boolean
    allowMessages?: boolean
    dataCollection?: boolean
  }
  security?: { twoFactorEnabled?: boolean }
}

function readExtended(metadata: Record<string, unknown>): ExtendedSettings {
  const s = metadata?.settings
  return s && typeof s === 'object' ? (s as ExtendedSettings) : {}
}

const DEFAULT_PREFS: Omit<UserPreferences, 'user_id'> = {
  locale: 'zh', theme: 'system', timezone: undefined,
  notifications_enabled: true, email_notifications: true, sound_enabled: true,
  created_at: '', updated_at: '',
}

async function loadSettings(userId: string) {
  const [user, prefs] = await Promise.all([getUserById(userId), getUserPreferences(userId)])
  if (!user || user.status === 'deleted') return null
  const metadata = (user.metadata ?? {}) as Record<string, unknown>
  const ext = readExtended(metadata)
  const p = prefs ?? { ...DEFAULT_PREFS, user_id: userId }
  return {
    profile: {
      id: user.id, username: user.name, name: user.name,
      email: user.email,
      avatar: user.avatar ?? (typeof metadata.avatar === 'string' ? metadata.avatar : null),
      bio: typeof metadata.bio === 'string' ? metadata.bio : '',
    },
    settings: {
      id: user.id,
      username: user.name,
      email: user.email,
      avatar: user.avatar ?? null,
      bio: typeof metadata.bio === 'string' ? metadata.bio : '',
      theme: p.theme,
      language: p.locale,
      locale: p.locale,
      timezone: p.timezone ?? 'Asia/Shanghai',
      dateFormat: ext.dateFormat ?? 'YYYY-MM-DD',
      timeFormat: ext.timeFormat ?? '24h',
      notifications: {
        enabled: p.notifications_enabled,
        sound: p.sound_enabled,
        email: p.email_notifications,
        push: ext.pushNotifications ?? p.notifications_enabled,
      },
      preferences: {
        sidebarCollapsed: false, compactMode: false, highContrast: false,
        ...(ext.preferences ?? {}),
      },
      privacy: {
        profileVisibility: 'public', showEmail: false, showActivity: true,
        allowMessages: true, dataCollection: true, ...(ext.privacy ?? {}),
      },
      security: { twoFactorEnabled: false, ...(ext.security ?? {}) },
      created_at: p.created_at || user.createdAt?.toISOString?.() || null,
      updated_at: p.updated_at || user.updatedAt?.toISOString?.() || null,
    },
  }
}

const THEMES = new Set(['light', 'dark', 'system'])
const DATE_FORMATS = new Set(['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY/MM/DD'])
const VISIBILITY = new Set(['public', 'friends', 'private'])
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type VErr = { field: string; message: string }

function isBool(v: unknown): v is boolean { return typeof v === 'boolean' }
function isValidTimezone(v: string): boolean {
  try { Intl.DateTimeFormat(undefined, { timeZone: v }); return true } catch { return false }
}

/** Validate the whitelist; returns typed updates or a field error. */
function validateSettingsInput(body: Record<string, unknown>) {
  const errors: VErr[] = []
  const prefUpdates: Partial<UserPreferences> = {}
  const ext: ExtendedSettings = {}
  const profileMeta: Record<string, unknown> = {}
  const userUpdates: { name?: string; avatar?: string } = {}
  let requestedEmail: string | undefined

  const language = (body.language ?? body.locale) as unknown
  if (language !== undefined) {
    if (typeof language !== 'string' || !(locales as readonly string[]).includes(language)) {
      errors.push({ field: 'language', message: `Invalid language code. Valid languages: ${locales.join(', ')}` })
    } else prefUpdates.locale = language
  }
  if (body.theme !== undefined) {
    if (typeof body.theme !== 'string' || !THEMES.has(body.theme)) errors.push({ field: 'theme', message: 'Invalid theme value' })
    else prefUpdates.theme = body.theme as UserPreferences['theme']
  }
  if (body.timezone !== undefined) {
    if (typeof body.timezone !== 'string' || !isValidTimezone(body.timezone)) errors.push({ field: 'timezone', message: 'Invalid timezone' })
    else prefUpdates.timezone = body.timezone
  }

  const notifications = body.notifications as Record<string, unknown> | undefined
  if (notifications !== undefined) {
    if (!notifications || typeof notifications !== 'object' || Array.isArray(notifications)) {
      errors.push({ field: 'notifications', message: 'notifications must be an object' })
    } else {
      if (notifications.enabled !== undefined) {
        if (!isBool(notifications.enabled)) errors.push({ field: 'notifications.enabled', message: 'must be a boolean' })
        else prefUpdates.notifications_enabled = notifications.enabled
      }
      if (notifications.sound !== undefined) {
        if (!isBool(notifications.sound)) errors.push({ field: 'notifications.sound', message: 'must be a boolean' })
        else prefUpdates.sound_enabled = notifications.sound
      }
      if (notifications.email !== undefined) {
        if (!isBool(notifications.email)) errors.push({ field: 'notifications.email', message: 'must be a boolean' })
        else prefUpdates.email_notifications = notifications.email
      }
      if (notifications.push !== undefined) {
        if (!isBool(notifications.push)) errors.push({ field: 'notifications.push', message: 'must be a boolean' })
        else ext.pushNotifications = notifications.push
      }
    }
  }

  const prefs = body.preferences as Record<string, unknown> | undefined
  if (prefs !== undefined) {
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) errors.push({ field: 'preferences', message: 'preferences must be an object' })
    else {
      ext.preferences = {}
      for (const k of ['sidebarCollapsed', 'compactMode', 'highContrast'] as const) {
        if (prefs[k] !== undefined) {
          if (!isBool(prefs[k])) errors.push({ field: `preferences.${k}`, message: 'must be a boolean' })
          else ext.preferences[k] = prefs[k] as boolean
        }
      }
    }
  }

  const privacy = body.privacy as Record<string, unknown> | undefined
  if (privacy !== undefined) {
    if (!privacy || typeof privacy !== 'object' || Array.isArray(privacy)) errors.push({ field: 'privacy', message: 'privacy must be an object' })
    else {
      ext.privacy = {}
      if (privacy.profileVisibility !== undefined) {
        if (typeof privacy.profileVisibility !== 'string' || !VISIBILITY.has(privacy.profileVisibility)) errors.push({ field: 'privacy.profileVisibility', message: 'Invalid visibility value' })
        else ext.privacy.profileVisibility = privacy.profileVisibility as NonNullable<ExtendedSettings['privacy']>['profileVisibility']
      }
      for (const k of ['showEmail', 'showActivity', 'allowMessages', 'dataCollection'] as const) {
        if (privacy[k] !== undefined) {
          if (!isBool(privacy[k])) errors.push({ field: `privacy.${k}`, message: 'must be a boolean' })
          else ext.privacy![k] = privacy[k] as boolean
        }
      }
    }
  }

  if (body.dateFormat !== undefined) {
    if (typeof body.dateFormat !== 'string' || !DATE_FORMATS.has(body.dateFormat)) errors.push({ field: 'dateFormat', message: 'Invalid date format' })
    else ext.dateFormat = body.dateFormat
  }
  if (body.timeFormat !== undefined) {
    if (body.timeFormat !== '12h' && body.timeFormat !== '24h') errors.push({ field: 'timeFormat', message: 'Invalid time format' })
    else ext.timeFormat = body.timeFormat
  }
  if (body.bio !== undefined) {
    if (typeof body.bio !== 'string' || body.bio.length > 200) errors.push({ field: 'bio', message: 'Bio must be a string of at most 200 characters' })
    else profileMeta.bio = body.bio
  }
  const nickname = (body.nickname ?? body.username ?? body.name) as unknown
  if (nickname !== undefined) {
    if (typeof nickname !== 'string' || !nickname.trim() || nickname.length < 2 || nickname.length > 20) errors.push({ field: 'nickname', message: 'Nickname must be 2-20 characters' })
    else userUpdates.name = nickname
  }
  if (body.avatar !== undefined) {
    if (body.avatar !== null && typeof body.avatar !== 'string') errors.push({ field: 'avatar', message: 'Avatar must be a string or null' })
    else userUpdates.avatar = body.avatar as string | undefined
  }
  if (body.email !== undefined) {
    if (typeof body.email !== 'string' || !EMAIL_RE.test(body.email)) errors.push({ field: 'email', message: 'Invalid email format' })
    else requestedEmail = body.email
  }
  if (body.twoFactorEnabled !== undefined) {
    if (!isBool(body.twoFactorEnabled)) errors.push({ field: 'twoFactorEnabled', message: 'must be a boolean' })
    else ext.security = { twoFactorEnabled: body.twoFactorEnabled }
  }
  const sec = body.security as Record<string, unknown> | undefined
  if (sec && typeof sec === 'object' && !Array.isArray(sec) && sec.twoFactorEnabled !== undefined) {
    if (!isBool(sec.twoFactorEnabled)) errors.push({ field: 'security.twoFactorEnabled', message: 'must be a boolean' })
    else ext.security = { ...(ext.security ?? {}), twoFactorEnabled: sec.twoFactorEnabled }
  }

  return { errors, prefUpdates, ext, profileMeta, userUpdates, requestedEmail }
}

async function persist(userId: string, v: ReturnType<typeof validateSettingsInput>) {
  const user = await getUserById(userId)
  if (user && (Object.keys(v.userUpdates).length || Object.keys(v.ext).length || Object.keys(v.profileMeta).length)) {
    const prevExt = readExtended((user.metadata ?? {}) as Record<string, unknown>)
    const mergedExt: ExtendedSettings = {
      ...prevExt, ...v.ext,
      preferences: { ...(prevExt.preferences ?? {}), ...(v.ext.preferences ?? {}) },
      privacy: { ...(prevExt.privacy ?? {}), ...(v.ext.privacy ?? {}) },
      security: { ...(prevExt.security ?? {}), ...(v.ext.security ?? {}) },
    }
    await updateUser(userId, {
      ...v.userUpdates,
      metadata: { ...(user.metadata ?? {}), ...v.profileMeta, settings: mergedExt },
    })
  }
  if (Object.keys(v.prefUpdates).length) {
    const existing = await getUserPreferences(userId)
    if (existing) await updateUserPreferences(userId, v.prefUpdates)
    else await createUserPreferences(userId, v.prefUpdates)
  }
}

export async function GET(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    const requested = new URL(request.url).searchParams.get('user_id')
    if (requested && requested !== auth.userId) {
      return NextResponse.json({ success: false, error: "Forbidden: cannot access another user's settings" }, { status: 403 })
    }
    const loaded = await loadSettings(auth.userId)
    if (!loaded) return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    return NextResponse.json({ success: true, settings: loaded.settings, data: loaded.settings })
  } catch (error) {
    logger.error('Failed to get user settings', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}

async function handleUpdate(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })

    let body: Record<string, unknown>
    try { body = await request.json() } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Invalid settings data', details: { body: 'must be an object' } }, { status: 400 })
    }
    if (body.user_id !== undefined && body.user_id !== auth.userId) {
      return NextResponse.json({ success: false, error: "Forbidden: cannot update another user's settings" }, { status: 403 })
    }

    const validated = validateSettingsInput(body)
    if (validated.errors.length) {
      const details: Record<string, string> = {}
      for (const e of validated.errors) details[e.field] = e.message
      const first = validated.errors[0]
      return NextResponse.json(
        { success: false, error: first.field === 'email' ? 'Invalid email format' : first.field === 'language' ? 'Invalid language code' : 'Invalid settings data', details, ...(first.field === 'language' ? { validLanguages: [...locales] } : {}) },
        { status: 400 },
      )
    }

    const user = await getUserById(auth.userId)
    if (!user || user.status === 'deleted') return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    if (validated.requestedEmail !== undefined && validated.requestedEmail !== user.email) {
      return NextResponse.json({ success: false, error: 'Email cannot be changed. Please contact support.', details: { email: 'Email is immutable via settings' } }, { status: 400 })
    }

    await persist(auth.userId, validated)
    const loaded = await loadSettings(auth.userId)
    return NextResponse.json({ success: true, settings: loaded?.settings })
  } catch (error) {
    logger.error('Failed to update user settings', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}

export const PATCH = handleUpdate
export const PUT = handleUpdate

/** POST /api/user/settings — reset to defaults (used by settings UI reset flows) */
export async function POST(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    const user = await getUserById(auth.userId)
    if (!user || user.status === 'deleted') return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    const existing = await getUserPreferences(auth.userId)
    if (existing) await updateUserPreferences(auth.userId, { locale: 'zh', theme: 'system', notifications_enabled: true, email_notifications: true, sound_enabled: true })
    else await createUserPreferences(auth.userId, {})
    const metadata = { ...(user.metadata ?? {}) }
    delete metadata.settings
    metadata.privacy = undefined
    await updateUser(auth.userId, { metadata: metadata as Record<string, unknown> })
    const loaded = await loadSettings(auth.userId)
    return NextResponse.json({ success: true, settings: loaded?.settings })
  } catch (error) {
    logger.error('Failed to reset user settings', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}
