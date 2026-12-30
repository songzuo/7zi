/**
 * Email API Client 单元测试 (R353-A)
 *
 * 覆盖：
 * - callEmailApi: 正常 200 / response.ok=false / payload.success=false /
 *   fetch 抛异常 / response.json() 抛异常
 * - sendEmailViaApi / testSmtpViaApi 的 body 组装
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  callEmailApi,
  sendEmailViaApi,
  testSmtpViaApi,
  EMAIL_API_ENDPOINT,
  type EmailApiResult,
} from '@/lib/email/api-client'

type FetchMock = ReturnType<typeof vi.fn>

function jsonResponse(payload: unknown, init?: { ok?: boolean; status?: number }) {
  return {
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => payload,
  }
}

function parseBody(fetchMock: FetchMock): Record<string, unknown> {
  const init = fetchMock.mock.calls[0][1] as RequestInit
  return JSON.parse(String(init.body)) as Record<string, unknown>
}

let fetchMock: FetchMock

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('callEmailApi', () => {
  it('200 + JSON payload 解析成功', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        success: true,
        data: { messageId: 'm-1', accepted: ['a@b.com'], verified: true },
      })
    )

    const result: EmailApiResult = await callEmailApi({ action: 'send', to: 'a@b.com' })

    expect(result.success).toBe(true)
    expect(result.status).toBe(200)
    expect(result.error).toBeUndefined()
    expect(result.data?.messageId).toBe('m-1')
    expect(result.data?.accepted).toEqual(['a@b.com'])
    expect(result.data?.verified).toBe(true)
  })

  it('使用正确的 endpoint、方法与请求头', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }))

    await callEmailApi({ action: 'test' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(EMAIL_API_ENDPOINT)
    expect((init as RequestInit).method).toBe('POST')
    expect((init as RequestInit).headers).toMatchObject({ 'Content-Type': 'application/json' })
  })

  it('response.ok === false 时返回 success:false 并带 error', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: false, error: 'boom' }, { ok: false, status: 500 }))

    const result = await callEmailApi({ action: 'send' })

    expect(result.success).toBe(false)
    expect(result.status).toBe(500)
    expect(result.error).toBe('boom')
  })

  it('response.ok === false 且无 payload.error 时给出兜底错误信息', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, { ok: false, status: 404 }))

    const result = await callEmailApi({ action: 'send' })

    expect(result.success).toBe(false)
    expect(result.status).toBe(404)
    expect(result.error).toContain('404')
  })

  it('payload.success === false 时 success:false', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: false, error: 'invalid payload' }))

    const result = await callEmailApi({ action: 'send' })

    expect(result.success).toBe(false)
    expect(result.status).toBe(200)
    expect(result.error).toBe('invalid payload')
  })

  it('fetch 抛异常时 status === 0 且 error 含 "unreachable"', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))

    const result = await callEmailApi({ action: 'send' })

    expect(result.success).toBe(false)
    expect(result.status).toBe(0)
    expect(result.error).toContain('unreachable')
    expect(result.error).toContain('network down')
  })

  it('fetch 抛出非 Error 值时也不崩', async () => {
    fetchMock.mockRejectedValue('string failure')

    const result = await callEmailApi({ action: 'send' })

    expect(result.success).toBe(false)
    expect(result.status).toBe(0)
    expect(result.error).toContain('unreachable')
  })

  it('response.json() 抛异常时不崩（payload 降级为 {}）', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('invalid json')
      },
    })

    const result = await callEmailApi({ action: 'send' })

    expect(result.success).toBe(true)
    expect(result.status).toBe(200)
    expect(result.data).toBeUndefined()
  })

  it('response.json() 抛异常且 response.ok=false 时返回失败而非抛错', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('invalid json')
      },
    })

    const result = await callEmailApi({ action: 'send' })

    expect(result.success).toBe(false)
    expect(result.status).toBe(502)
    expect(result.error).toContain('502')
  })
})

describe('sendEmailViaApi', () => {
  it('组装 action=send 且带上完整字段', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }))

    await sendEmailViaApi({
      to: ['a@b.com', 'c@d.com'],
      subject: '标题',
      text: '纯文本',
      html: '<p>HTML</p>',
      from: 'from@7zi.com',
      timeout: 8000,
      verify: true,
    })

    const body = parseBody(fetchMock)
    expect(body.action).toBe('send')
    expect(body.to).toEqual(['a@b.com', 'c@d.com'])
    expect(body.subject).toBe('标题')
    expect(body.text).toBe('纯文本')
    expect(body.html).toBe('<p>HTML</p>')
    expect(body.from).toBe('from@7zi.com')
    expect(body.timeout).toBe(8000)
    expect(body.verify).toBe(true)
  })

  it('只传必填项时可选字段不出现在 body 中', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }))

    await sendEmailViaApi({ to: 'only@7zi.com' })

    const body = parseBody(fetchMock)
    expect(body.action).toBe('send')
    expect(body.to).toBe('only@7zi.com')
    expect('subject' in body).toBe(false)
    expect('text' in body).toBe(false)
    expect('html' in body).toBe(false)
    expect('from' in body).toBe(false)
    expect('timeout' in body).toBe(false)
    expect('verify' in body).toBe(false)
  })

  it('透传 callEmailApi 的结果', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true, data: { messageId: 'm-9' } }))

    const result = await sendEmailViaApi({ to: 'x@y.com' })

    expect(result.success).toBe(true)
    expect(result.data?.messageId).toBe('m-9')
  })
})

describe('testSmtpViaApi', () => {
  it('组装 action=test 且不带 timeout（未提供时）', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }))

    await testSmtpViaApi()

    const body = parseBody(fetchMock)
    expect(body.action).toBe('test')
    expect('timeout' in body).toBe(false)
  })

  it('提供 timeout 时写入 body', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }))

    await testSmtpViaApi(5000)

    const body = parseBody(fetchMock)
    expect(body.action).toBe('test')
    expect(body.timeout).toBe(5000)
  })
})
