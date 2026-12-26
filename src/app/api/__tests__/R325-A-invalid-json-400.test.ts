// @vitest-environment node
/**
 * R325-A2 — Invalid JSON → 400 契约测试（残留两个自带容错的端点）。
 *
 * 覆盖对象：本仓 `grep "await request.json()"` 剩余的两处 ——
 * - contact/route.ts：`request.json().catch(() => null)` → `!body` 时 400
 * - user/settings/route.ts：`try { body = await request.json() } catch { 400 }`
 *
 * 语义保持原样（不转 readJsonBody），理由见 docs/reports/2026-12-25-R325-A2。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// ---------- Contact route mocks ----------
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/services/email', () => ({
  emailService: { initialize: vi.fn(), sendEmail: vi.fn() },
}))

// ---------- User settings route mocks (top-level, hoisted) ----------
const mockVerify = vi.fn()
vi.mock('@/lib/auth/jwt', () => ({ verify: (...a: unknown[]) => mockVerify(...a) }))

const mockInit = vi.fn(), mockGetPrefs = vi.fn(), mockCreatePrefs = vi.fn(), mockUpdatePrefs = vi.fn()
vi.mock('@/lib/db/user-preferences', () => ({
  initializeUserPreferencesTable: (...a: unknown[]) => mockInit(...a),
  getUserPreferences: (...a: unknown[]) => mockGetPrefs(...a),
  createUserPreferences: (...a: unknown[]) => mockCreatePrefs(...a),
  updateUserPreferences: (...a: unknown[]) => mockUpdatePrefs(...a),
  deleteUserPreferences: vi.fn(),
}))

const mockGetUser = vi.fn(), mockUpdateUser = vi.fn()
vi.mock('@/lib/auth/repository', () => ({
  getUserById: (...a: unknown[]) => mockGetUser(...a),
  updateUser: (...a: unknown[]) => mockUpdateUser(...a),
}))

// Mock rate-limit middleware used by contact route (pass-through)
vi.mock('@/lib/middleware/rate-limit', () => ({
  withRateLimit: (handler: unknown) => handler,
}))

import { POST as contactPOST } from '../contact/route'
import { PATCH as settingsPATCH } from '../user/settings/route'
import { emailService } from '@/lib/services/email'

const mSend = vi.mocked(emailService.sendEmail)

const ORIGINAL_ENV = { ...process.env }

function contactReq(raw: BodyInit, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/contact', {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function settingsReq(method: string, raw: BodyInit | null | undefined, token?: string) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (token) headers.set('authorization', `Bearer ${token}`)
  const init: RequestInit = { method, headers }
  if (raw !== undefined && raw !== null) init.body = raw
  return new NextRequest('https://example.test/api/user/settings', init)
}

const validContactBody = {
  name: '张三',
  email: 'zhangsan@example.com',
  message: '这是一条足够长度的联系信息内容，用于通过校验。',
}

const baseUser = {
  id: 'user-1', email: 'test@example.com', name: 'testuser', avatar: undefined,
  status: 'active', metadata: {},
  createdAt: new Date('2024-01-01T00:00:00Z'), updatedAt: new Date('2024-01-02T00:00:00Z'),
}
const basePrefs = {
  user_id: 'user-1', locale: 'zh', theme: 'light', timezone: 'Europe/Berlin',
  notifications_enabled: true, email_notifications: false, sound_enabled: true,
  created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-02T00:00:00Z',
}

function validTokenFor(sub: string) {
  mockVerify.mockImplementation(async () => ({ valid: true, payload: { sub, type: 'user', roles: [] } }))
  return 'good'
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env = { ...ORIGINAL_ENV }
  delete process.env.RESEND_API_KEY
  delete process.env.CONTACT_EMAIL
  delete process.env.FROM_EMAIL

  mockVerify.mockResolvedValue({ valid: false, payload: null })
  mockInit.mockResolvedValue(undefined)
  mockGetUser.mockResolvedValue(baseUser)
  mockGetPrefs.mockResolvedValue(basePrefs)
  mockUpdatePrefs.mockResolvedValue(basePrefs)
  mockCreatePrefs.mockResolvedValue(basePrefs)
  mockUpdateUser.mockResolvedValue(baseUser)
})

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('R325-A2: 残留端点 invalid JSON → 400 契约', () => {
  describe('POST /api/contact（自带容错：.catch(() => null)）', () => {
    describe('非法 JSON → 400', () => {
      it('语法错误的 JSON 字符串 → 400', async () => {
        const res = await contactPOST(contactReq('{not-json'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })

      it('空 body → 400', async () => {
        const res = await contactPOST(contactReq(''))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })

      it('纯文本 body → 400', async () => {
        const res = await contactPOST(contactReq('this is not json'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })

      it('非对象（数组）→ 400', async () => {
        const res = await contactPOST(contactReq('[]'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })
    })

    describe('null → 400', () => {
      it('JSON null → 400', async () => {
        const res = await contactPOST(contactReq('null'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })
    })

    describe('成功路径回归', () => {
      it('有效 body（未配置 RESEND_API_KEY）→ 200 delivered=false', async () => {
        const res = await contactPOST(contactReq(JSON.stringify(validContactBody)))
        const body = await res.json()
        expect(res.status).toBe(200)
        expect(body.success).toBe(true)
        expect(body.delivered).toBe(false)
      })

      it('有效 body（已配置 RESEND_API_KEY）→ 200 发送邮件', async () => {
        process.env.RESEND_API_KEY = 're_test_key'
        process.env.CONTACT_EMAIL = 'contact@7zi.studio'
        mSend.mockResolvedValue({ success: true, messageId: 'msg-1' })

        const res = await contactPOST(contactReq(JSON.stringify(validContactBody)))
        const body = await res.json()
        expect(res.status).toBe(200)
        expect(body.success).toBe(true)
        expect(body.message).toBe('Message sent successfully')
        expect(mSend).toHaveBeenCalledTimes(1)
      })
    })
  })

  describe('PATCH /api/user/settings（自带容错：try/catch → 400）', () => {
    it('鉴权在 body 解析之前：无 token → 401（非法 JSON 也不改变）', async () => {
      const res = await settingsPATCH(settingsReq('PATCH', '{not-json'))
      const body = await res.json()
      expect(res.status).toBe(401)
      expect(body.success).toBe(false)
    })

    describe('非法 JSON → 400（已鉴权）', () => {
      beforeEach(() => { validTokenFor('user-1') })

      it('语法错误的 JSON 字符串 → 400', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', '{not-json', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
        expect(body.error).toBe('Invalid JSON body')
      })

      it('空 body → 400', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', '', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })

      it('纯文本 body → 400', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', 'this is not json', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })

      it('JSON null → 400（Invalid settings data）', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', 'null', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
        expect(body.error).toBe('Invalid settings data')
      })

      it('数组 → 400（Invalid settings data）', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', '[1,2]', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
      })
    })

    describe('成功路径回归', () => {
      it('有效 body theme=dark → 200 且偏好层收到更新', async () => {
        validTokenFor('user-1')
        // persist 走 updateUserPreferences；随后 loadSettings 走 getUserPreferences，
        // 两者都要返回更新后的 dark 才能断言响应里的 theme。
        const darkPrefs = { ...basePrefs, theme: 'dark' as const }
        mockUpdatePrefs.mockResolvedValue(darkPrefs)
        mockGetPrefs.mockResolvedValue(darkPrefs)

        const res = await settingsPATCH(
          new NextRequest('https://example.test/api/user/settings', {
            method: 'PATCH',
            headers: {
              'content-type': 'application/json',
              authorization: 'Bearer good',
            },
            body: JSON.stringify({ theme: 'dark' }),
          })
        )
        const body = await res.json()

        expect(res.status).toBe(200)
        expect(body.success).toBe(true)
        expect(body.settings.theme).toBe('dark')
        expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', expect.objectContaining({ theme: 'dark' }))
      })
    })
  })
})
