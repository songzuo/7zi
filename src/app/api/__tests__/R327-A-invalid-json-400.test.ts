// @vitest-environment node
/**
 * R327-A 契约测试 —— 后端剩余 4 处裸 JSON 解析收敛到 `readJsonBody`。
 *
 * 覆盖对象：
 *   - src/app/api/contact/route.ts          （原 `.catch(() => null)` 静默吞异常）
 *   - src/app/api/user/settings/route.ts     （原 try/catch → 400）
 *   - src/app/api/projects/rate-limit-example.ts（原 `await req.json()`）
 *   - src/app/api/tasks/rate-limit-example.ts   （原 `await req.json()`）
 *
 * 契约要求：
 *   - 非法 JSON → 400（响应结构与文案与改造前逐条一致）
 *   - null / 数组 / 标量 body → 400
 *   - 成功路径不回归
 *   - 鉴权顺序不变（user/settings：401 先于 body 解析）
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// ---------------- Contact route mocks ----------------
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/services/email', () => ({
  emailService: { initialize: vi.fn(), sendEmail: vi.fn() },
}))

// contact 路由使用 @/lib/middleware/rate-limit（限流包装）→ 直通
vi.mock('@/lib/middleware/rate-limit', () => ({
  withRateLimit: (handler: unknown) => handler,
}))

// ---------------- User settings route mocks ----------------
const mockVerify = vi.fn()
vi.mock('@/lib/auth/jwt', () => ({ verify: (...a: unknown[]) => mockVerify(...a) }))

const mockInit = vi.fn(),
  mockGetPrefs = vi.fn(),
  mockCreatePrefs = vi.fn(),
  mockUpdatePrefs = vi.fn()
vi.mock('@/lib/db/user-preferences', () => ({
  initializeUserPreferencesTable: (...a: unknown[]) => mockInit(...a),
  getUserPreferences: (...a: unknown[]) => mockGetPrefs(...a),
  createUserPreferences: (...a: unknown[]) => mockCreatePrefs(...a),
  updateUserPreferences: (...a: unknown[]) => mockUpdatePrefs(...a),
  deleteUserPreferences: vi.fn(),
}))

const mockGetUser = vi.fn(),
  mockUpdateUser = vi.fn()
vi.mock('@/lib/auth/repository', () => ({
  getUserById: (...a: unknown[]) => mockGetUser(...a),
  updateUser: (...a: unknown[]) => mockUpdateUser(...a),
}))

// ---------------- rate-limit 示例文件 mocks ----------------
// 示例文件使用 @/lib/rate-limit（另一套限流实现）→ 直通，避免测试受 429 影响
vi.mock('@/lib/rate-limit', () => ({
  withRateLimit: (handler: unknown) => handler,
  getRateLimitStatus: vi.fn(async () => ({
    limit: 30,
    remaining: 29,
    resetTime: Date.now() + 60000,
    retryAfter: 0,
    algorithm: 'sliding-window',
  })),
}))

import { POST as contactPOST } from '../contact/route'
import { PATCH as settingsPATCH } from '../user/settings/route'
import { POST as projectsExamplePOST } from '../projects/rate-limit-example'
import { POST as tasksExamplePOST } from '../tasks/rate-limit-example'
import { emailService } from '@/lib/services/email'

const mSend = vi.mocked(emailService.sendEmail)

const ORIGINAL_ENV = { ...process.env }

function contactReq(raw: BodyInit): NextRequest {
  return new NextRequest('http://localhost/api/contact', {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json' },
  })
}

type NextRequestInit = ConstructorParameters<typeof NextRequest>[1]

function settingsReq(method: string, raw: BodyInit | null | undefined, token?: string): NextRequest {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (token) headers.set('authorization', `Bearer ${token}`)
  const init: NextRequestInit = { method, headers }
  if (raw !== undefined && raw !== null) init.body = raw
  return new NextRequest('https://example.test/api/user/settings', init)
}

function exampleReq(url: string, raw: BodyInit): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json' },
  })
}

const validContactBody = {
  name: '张三',
  email: 'zhangsan@example.com',
  message: '这是一条足够长度的联系信息内容，用于通过校验。',
}

const baseUser = {
  id: 'user-1',
  email: 'test@example.com',
  name: 'testuser',
  avatar: undefined,
  status: 'active',
  metadata: {},
  createdAt: new Date('2024-01-01T00:00:00Z'),
  updatedAt: new Date('2024-01-02T00:00:00Z'),
}
const basePrefs = {
  user_id: 'user-1',
  locale: 'zh',
  theme: 'light',
  timezone: 'Europe/Berlin',
  notifications_enabled: true,
  email_notifications: false,
  sound_enabled: true,
  created_at: new Date('2024-01-01T00:00:00Z'),
  updated_at: new Date('2024-01-02T00:00:00Z'),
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

describe('R327-A: 后端非法 JSON → 400 契约', () => {
  describe('POST /api/contact（readJsonBody 收敛）', () => {
    it('非法 JSON → 400 且文案为 Invalid request body', async () => {
      const res = await contactPOST(contactReq('{not-json'))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(body.error).toBe('Invalid request body')
    })

    it('空 body → 400', async () => {
      const res = await contactPOST(contactReq(''))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.error).toBe('Invalid request body')
    })

    it('纯文本 body → 400', async () => {
      const res = await contactPOST(contactReq('this is not json'))
      expect(res.status).toBe(400)
    })

    it('null body → 400', async () => {
      const res = await contactPOST(contactReq('null'))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.error).toBe('Invalid request body')
    })

    it('数组 body → 400', async () => {
      const res = await contactPOST(contactReq('[]'))
      expect(res.status).toBe(400)
    })

    it('字段缺失 → 400（Name, email and message are required）', async () => {
      const res = await contactPOST(contactReq(JSON.stringify({ email: 'a@b.com' })))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.error).toBe('Name, email and message are required')
    })

    it('成功路径不回归：未配置 RESEND_API_KEY → 200 delivered=false', async () => {
      const res = await contactPOST(contactReq(JSON.stringify(validContactBody)))
      const body = await res.json()
      expect(res.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.delivered).toBe(false)
    })

    it('成功路径不回归：已配置 RESEND_API_KEY → 200 发送邮件', async () => {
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

  describe('PATCH /api/user/settings（readJsonBody 收敛，文案逐条对齐）', () => {
    it('鉴权先于 body 解析：无 token + 非法 JSON → 401', async () => {
      const res = await settingsPATCH(settingsReq('PATCH', '{not-json'))
      const body = await res.json()
      expect(res.status).toBe(401)
      expect(body.success).toBe(false)
    })

    it('鉴权失败（无效 token）→ 401（不进入 body 解析）', async () => {
      const res = await settingsPATCH(settingsReq('PATCH', '{not-json', 'bad'))
      expect(res.status).toBe(401)
    })

    describe('已鉴权', () => {
      beforeEach(() => {
        validTokenFor('user-1')
      })

      it('非法 JSON → 400 且文案为 Invalid JSON body', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', '{not-json', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
        expect(body.error).toBe('Invalid JSON body')
      })

      it('空 body → 400 且文案为 Invalid JSON body', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', '', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.error).toBe('Invalid JSON body')
      })

      it('null body → 400 且文案为 Invalid settings data', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', 'null', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.success).toBe(false)
        expect(body.error).toBe('Invalid settings data')
        expect(body.details).toEqual({ body: 'must be an object' })
      })

      it('数组 body → 400 且文案为 Invalid settings data', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', '[1,2]', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.error).toBe('Invalid settings data')
      })

      it('标量 body → 400 且文案为 Invalid settings data', async () => {
        const res = await settingsPATCH(settingsReq('PATCH', '42', 'good'))
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.error).toBe('Invalid settings data')
      })

      it('IDOR：body.user_id 与 token 主体不一致 → 403', async () => {
        const res = await settingsPATCH(
          settingsReq('PATCH', JSON.stringify({ user_id: 'other-user', theme: 'dark' }), 'good')
        )
        const body = await res.json()
        expect(res.status).toBe(403)
        expect(body.error).toBe("Forbidden: cannot update another user's settings")
      })

      it('成功路径不回归：theme=dark → 200', async () => {
        const darkPrefs = { ...basePrefs, theme: 'dark' as const }
        mockUpdatePrefs.mockResolvedValue(darkPrefs)
        mockGetPrefs.mockResolvedValue(darkPrefs)

        const res = await settingsPATCH(
          settingsReq('PATCH', JSON.stringify({ theme: 'dark' }), 'good')
        )
        const body = await res.json()
        expect(res.status).toBe(200)
        expect(body.success).toBe(true)
        expect(body.settings.theme).toBe('dark')
        expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', expect.objectContaining({ theme: 'dark' }))
      })
    })
  })

  describe('POST /api/projects/rate-limit-example（readJsonBody 收敛）', () => {
    it('非法 JSON → 400', async () => {
      const res = await projectsExamplePOST(exampleReq('http://localhost/api/projects', '{not-json'))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(body.error.message).toBe('Invalid request body')
    })

    it('null body → 400', async () => {
      const res = await projectsExamplePOST(exampleReq('http://localhost/api/projects', 'null'))
      expect(res.status).toBe(400)
    })

    it('数组 body → 400', async () => {
      const res = await projectsExamplePOST(exampleReq('http://localhost/api/projects', '[]'))
      expect(res.status).toBe(400)
    })

    it('成功路径不回归：合法 body → 200 且回显 name', async () => {
      const res = await projectsExamplePOST(
        exampleReq('http://localhost/api/projects', JSON.stringify({ name: 'Project X' }))
      )
      const body = await res.json()
      expect(res.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.data.name).toBe('Project X')
    })
  })

  describe('POST /api/tasks/rate-limit-example（readJsonBody 收敛）', () => {
    it('非法 JSON → 400', async () => {
      const res = await tasksExamplePOST(exampleReq('http://localhost/api/tasks', '{not-json'))
      const body = await res.json()
      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(body.error.message).toBe('Invalid request body')
    })

    it('null body → 400', async () => {
      const res = await tasksExamplePOST(exampleReq('http://localhost/api/tasks', 'null'))
      expect(res.status).toBe(400)
    })

    it('数组 body → 400', async () => {
      const res = await tasksExamplePOST(exampleReq('http://localhost/api/tasks', '[]'))
      expect(res.status).toBe(400)
    })

    it('成功路径不回归：合法 body → 200 且回显 title', async () => {
      const res = await tasksExamplePOST(
        exampleReq('http://localhost/api/tasks', JSON.stringify({ title: 'Task Y' }))
      )
      const body = await res.json()
      expect(res.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.data.title).toBe('Task Y')
    })
  })
})
