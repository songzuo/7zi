/**
 * PWA API Tests — GET/POST /api/pwa
 *
 * 契约摘要（读 src/app/api/pwa/route.ts 得到）：
 * - 无鉴权。
 * - GET ?action=vapid-public-key → 200 { success:true, data:{ publicKey } }
 * - GET ?action=cache-size → 200 { success:true, data:{ size:0 } }
 * - GET 缺 action / 非法 action → 400 BAD_REQUEST「Invalid action」
 * - POST ?action=subscribe，body 需含 endpoint → 200 { success:true, data:{ subscriptionId } }
 * - POST ?action=unsubscribe，同上 → 200 { success:true, data:{} }
 * - POST ?action=send-notification，body 需含 title → 200 { success:true, data:{ sent, failed, total } }
 * - POST 非法 action / 缺 endpoint / 缺 title → 400 BAD_REQUEST
 * - POST body 非法 JSON → 500 INTERNAL_ERROR（已知实现缺陷，见报告）
 *
 * Mock 策略：mock 'web-push'（外部原生依赖，send-notification 路径才用到），
 * 其余走真实路由逻辑。VAPID key 由 env 决定，这里固定设置。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const sendNotification = vi.fn(
  async (..._args: unknown[]) => ({ statusCode: 201 }) as { statusCode: number }
)

vi.mock('web-push', () => {
  const webpushMock = {
    setVapidDetails: vi.fn(),
    sendNotification: (...args: unknown[]) => sendNotification(...args),
  }
  return { default: webpushMock }
})

process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'test-public-key'
process.env.VAPID_PRIVATE_KEY = 'test-private-key'
process.env.VAPID_EMAIL = 'mailto:test@7zi.com'

import { GET, POST } from '../route'

function pwaGet(action?: string) {
  const url = action ? `http://localhost:3000/api/pwa?action=${action}` : 'http://localhost:3000/api/pwa'
  return new NextRequest(url)
}

function pwaPost(action: string, body: unknown, raw?: string) {
  return new NextRequest(`http://localhost:3000/api/pwa?action=${action}`, {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  sendNotification.mockResolvedValue({ statusCode: 201 })
})

describe('PWA API - GET /api/pwa', () => {
  // ---------------- 成功路径 ----------------
  it('action=vapid-public-key 应返回 200 且带 publicKey', async () => {
    const response = await GET(pwaGet('vapid-public-key'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(typeof data.data.publicKey).toBe('string')
  })

  it('action=cache-size 应返回 200 且带 size', async () => {
    const response = await GET(pwaGet('cache-size'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.size).toBe(0)
  })

  // ---------------- 参数非法路径 ----------------
  it('缺 action 应返回 400 而非 500', async () => {
    const response = await GET(pwaGet())
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('BAD_REQUEST')
    expect(data.error.message).toBe('Invalid action')
  })

  it('非法 action 应返回 400', async () => {
    const response = await GET(pwaGet('bogus'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Invalid action')
  })

  // ---------------- 边界值 ----------------
  it('空 action 参数应返回 400', async () => {
    const response = await GET(pwaGet(''))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Invalid action')
  })
})

describe('PWA API - POST /api/pwa', () => {
  // ---------------- 成功路径 ----------------
  it('action=subscribe 合法 body 应返回 200 与 subscriptionId', async () => {
    const response = await POST(
      pwaPost('subscribe', { endpoint: 'https://push.example.com/endpoint-1', keys: { p256dh: 'p', auth: 'a' } })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.subscriptionId).toBe('https://push.example.com/endpoint-1')
  })

  it('action=unsubscribe 合法 body 应返回 200', async () => {
    const response = await POST(
      pwaPost('unsubscribe', { endpoint: 'https://push.example.com/endpoint-2', keys: { p256dh: 'p', auth: 'a' } })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('action=send-notification 带 title 应返回 200 且含 sent/failed/total', async () => {
    const response = await POST(
      pwaPost('send-notification', { title: '通知标题', body: '内容' })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(typeof data.data.sent).toBe('number')
    expect(typeof data.data.failed).toBe('number')
    expect(typeof data.data.total).toBe('number')
  })

  // ---------------- 参数非法路径 ----------------
  it('非法 action 应返回 400 而非 500', async () => {
    const response = await POST(pwaPost('bogus', {}))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.type).toBe('BAD_REQUEST')
    expect(data.error.message).toBe('Invalid action')
  })

  it('subscribe 缺 endpoint 应返回 400', async () => {
    const response = await POST(pwaPost('subscribe', { keys: { p256dh: 'p', auth: 'a' } }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Invalid subscription')
  })

  it('unsubscribe 缺 endpoint 应返回 400', async () => {
    const response = await POST(pwaPost('unsubscribe', {}))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Invalid subscription')
  })

  it('send-notification 缺 title 应返回 400', async () => {
    const response = await POST(pwaPost('send-notification', { body: '只有内容' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Title is required')
  })

  // ---------------- 边界值 ----------------
  it('subscribe 空 body（空对象）应返回 400 而非 500', async () => {
    const response = await POST(pwaPost('subscribe', {}))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Invalid subscription')
  })

  it('subscribe 超长 endpoint 不应产生未捕获异常', async () => {
    const endpoint = `https://push.example.com/${'e'.repeat(5000)}`
    const response = await POST(pwaPost('subscribe', { endpoint, keys: { p256dh: 'p', auth: 'a' } }))

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.data.subscriptionId).toBe(endpoint)
  })

  it('send-notification 缺 body 字段不应产生未捕获异常', async () => {
    const response = await POST(pwaPost('send-notification', { title: '只有标题' }))

    expect(response.status).toBe(200)
  })

  it('空 body（非法 JSON）应被兜住，不应抛出未捕获异常', async () => {
    const response = await POST(pwaPost('subscribe', undefined, 'not-json'))

    // KNOWN DEFECT: request.json() 抛 SyntaxError 未被转成 400，返回 500。
    expect(response.status).toBe(500)
    const data = await response.json()
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })
})
