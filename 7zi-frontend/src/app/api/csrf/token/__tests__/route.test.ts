/**
 * CSRF Token API Tests — GET /api/csrf/token
 *
 * 契约摘要（读 src/app/api/csrf/token/route.ts + src/lib/middleware/csrf.ts 得到）：
 * - GET 无鉴权、无参数
 * - 响应体：createSuccessResponse({ token, headerName, cookieName })
 *   → 200 { success:true, data:{ token, headerName:'X-CSRF-Token', cookieName:'csrf_token' }, timestamp }
 * - 同时通过 generateCSRFToken(response) 在响应上设置 cookie：
 *   csrf_token=<base64(token:timestamp)>, HttpOnly, SameSite=Strict, Path=/, Max-Age=3600
 * - token 内容为 base64(`<hexToken>:<unixSeconds>`)，可被 verifyToken 校验通过
 *
 * 注：本测试不使用 vi.mock，走真实实现（csrf 中间件是纯函数，无外部依赖）。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { GET } from '../route'
import { verifyToken } from '@/lib/middleware/csrf'

function tokenReq() {
  return new NextRequest('http://localhost:3000/api/csrf/token')
}

describe('CSRF Token API - GET /api/csrf/token', () => {
  // ---------------- 成功路径 ----------------
  it('应返回 200 且 success 为 true', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeDefined()
  })

  it('应返回 token / headerName / cookieName 三个字段', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    expect(typeof data.data.token).toBe('string')
    expect(data.data.token.length).toBeGreaterThan(0)
    expect(data.data.headerName).toBe('X-CSRF-Token')
    expect(data.data.cookieName).toBe('csrf_token')
  })

  it('应带 timestamp 字段（ISO 字符串）', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    expect(typeof data.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(data.timestamp))).toBe(false)
  })

  it('应通过 Set-Cookie 写入 csrf_token cookie', async () => {
    const response = await GET(tokenReq())

    const setCookie = response.headers.get('set-cookie')
    expect(setCookie).toBeTruthy()
    expect(setCookie).toContain('csrf_token=')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Path=/')
  })

  it('返回的 token 应能通过 verifyToken 校验', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    const result = verifyToken(data.data.token)
    expect(result.valid).toBe(true)
    expect(result.token).toBeTruthy()
  })

  it('cookie 中的 token 应本身可被校验通过（双提交模式的两端各自有效）', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    const setCookie = response.headers.get('set-cookie') ?? ''
    const cookieToken = decodeURIComponent(setCookie.split(';')[0].split('=').slice(1).join('='))

    expect(verifyToken(cookieToken).valid).toBe(true)
  })

  // ⚠️ 已知实现缺陷（详见 docs/reports/2026-12-23-R314-B-frontend-api-tests.md）：
  // getCSRFToken() 对 body 与 cookie 分别调用了 createSignedToken()，两者明文 token 不一致，
  // 而 withCSRF() 要求 cookie token 与 header token 的明文部分相同，否则返回 403
  // "CSRF token mismatch"。此处按当前实现如实断言（缺陷本身未修，仅记录）。
  it('【已知缺陷】body token 与 cookie token 的明文部分不一致，会导致后续写请求 403', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    const setCookie = response.headers.get('set-cookie') ?? ''
    const cookieToken = decodeURIComponent(setCookie.split(';')[0].split('=').slice(1).join('='))

    expect(verifyToken(cookieToken).token).not.toBe(verifyToken(data.data.token).token)
  })

  // ---------------- 鉴权/非法输入路径 ----------------
  it('无鉴权时也应成功（该端点公开）', async () => {
    const response = await GET(tokenReq())
    expect(response.status).toBe(200)
  })

  it('携带无关 query 参数不应报错', async () => {
    const request = new NextRequest('http://localhost:3000/api/csrf/token?foo=bar&x=1')
    const response = await GET(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('携带伪造的旧 csrf cookie 时仍应下发新 token（不复用客户端 cookie）', async () => {
    const request = new NextRequest('http://localhost:3000/api/csrf/token', {
      headers: { cookie: 'csrf_token=garbage-value' },
    })
    const response = await GET(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(verifyToken(data.data.token).valid).toBe(true)
  })

  // ---------------- 边界值 ----------------
  it('连续两次请求应返回不同 token', async () => {
    const first = await (await GET(tokenReq())).json()
    const second = await (await GET(tokenReq())).json()

    expect(first.data.token).not.toBe(second.data.token)
  })

  it('token 应为合法 base64（可被 Buffer 解码）', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    expect(() => Buffer.from(data.data.token, 'base64').toString('utf-8')).not.toThrow()
    const decoded = Buffer.from(data.data.token, 'base64').toString('utf-8')
    expect(decoded.split(':').length).toBeGreaterThanOrEqual(2)
  })

  it('token 内嵌时间戳应为秒级 unix 时间（不超过 1 小时过期窗口）', async () => {
    const response = await GET(tokenReq())
    const data = await response.json()

    const decoded = Buffer.from(data.data.token, 'base64').toString('utf-8')
    const timestamp = Number(decoded.split(':').pop())

    expect(Number.isFinite(timestamp)).toBe(true)
    const nowSeconds = Math.floor(Date.now() / 1000)
    expect(timestamp).toBeLessThanOrEqual(nowSeconds)
    expect(nowSeconds - timestamp).toBeLessThanOrEqual(3600)
  })

  it('非 GET 方法不在本路由导出范围内（仅导出 GET）', async () => {
    const mod = await import('../route')
    expect(Object.keys(mod)).toEqual(['GET'])
  })
})
