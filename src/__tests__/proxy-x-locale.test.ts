/**
 * T641: proxy 注入 x-locale 请求头回归测试。
 *
 * 根 layout 经 next/headers() 读取 x-locale 渲染 <html lang>，
 * 故 proxy 必须用 NextResponse.next({ request: { headers } }) 注入请求头。
 * Next.js 16 的该 API 在中间件响应上生成 x-middleware-request-x-locale
 * 覆盖头（并声明 x-middleware-override-headers），下游 headers() 即可读到。
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'
import { sign } from '@/lib/auth/jwt'

function req(url: string) {
  return new NextRequest(url)
}

function reqWithHeaders(url: string, headers: Record<string, string>) {
  return new NextRequest(url, { headers })
}

describe('proxy x-locale 请求头注入（T641）', () => {
  it('[locale] 页面路径：注入 x-locale 请求头（覆盖头）', async () => {
    const res = await proxy(req('http://localhost:3000/en/about'))
    expect(res.headers.get('x-middleware-request-x-locale')).toBe('en')
    expect(res.headers.get('x-middleware-override-headers')).toContain('x-locale')
  })

  it('[locale] 页面路径：响应头 x-locale 保持不变', async () => {
    const res = await proxy(req('http://localhost:3000/ja/blog'))
    expect(res.headers.get('x-locale')).toBe('ja')
  })

  it('无 locale 路径：仍重定向到默认 locale（行为不变）', async () => {
    const res = await proxy(req('http://localhost:3000/about'))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/zh/about')
  })

  it('API 路径：不注入 x-locale 请求头', async () => {
    const res = await proxy(req('http://localhost:3000/api/health'))
    expect(res.headers.get('x-middleware-request-x-locale')).toBeNull()
  })
})


describe('proxy-auth-fallback（全局兜底鉴权）', () => {
  let goodToken = ''

  beforeAll(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-proxy-auth-fallback'
    goodToken = await sign(
      { sub: 'u-test', email: 'u-test@example.com', role: 'admin', type: 'user' },
      3600
    )
  })

  it('公开白名单：/api/health 无 token 放行（不被兜底拦）', async () => {
    const res = await proxy(req('http://localhost:3000/api/health'))
    expect(res.status).not.toBe(401)
  })

  it('公开白名单：/api/auth/login 无 token 放行到路由（不被兜底拦）', async () => {
    const res = await proxy(req('http://localhost:3000/api/auth/login'))
    expect(res.status).not.toBe(401)
  })

  it('遥测 POST 豁免：/api/performance/metrics POST 无 token 放行', async () => {
    const res = await proxy(new NextRequest('http://localhost:3000/api/performance/metrics', { method: 'POST' }))
    expect(res.status).not.toBe(401)
  })

  it('受保护面：/api/projects 无 token → 401', async () => {
    const res = await proxy(req('http://localhost:3000/api/projects'))
    expect(res.status).toBe(401)
  })

  it('受保护面：/api/projects 无效 Bearer → 401', async () => {
    const res = await proxy(reqWithHeaders('http://localhost:3000/api/projects', { authorization: 'Bearer not-a-valid-token' }))
    expect(res.status).toBe(401)
  })

  it('受保护面：/api/projects 合法 Bearer → 放行（非 401）', async () => {
    const res = await proxy(reqWithHeaders('http://localhost:3000/api/projects', { authorization: `Bearer ${goodToken}` }))
    expect(res.status).not.toBe(401)
  })

  it('受保护面：cookie auth_token 合法 → 放行（非 401）', async () => {
    const res = await proxy(reqWithHeaders('http://localhost:3000/api/projects', { cookie: `auth_token=${goodToken}` }))
    expect(res.status).not.toBe(401)
  })

  it('方法级公开：/api/web-vitals POST 无 token 放行（遥测写面）', async () => {
    const res = await proxy(new NextRequest('http://localhost:3000/api/web-vitals', { method: 'POST' }))
    expect(res.status).not.toBe(401)
  })

  it('方法级公开：/api/web-vitals GET 无 token → 401（统计读面不公开）', async () => {
    const res = await proxy(req('http://localhost:3000/api/web-vitals'))
    expect(res.status).toBe(401)
  })

  it('路由自理前缀：/api/metrics/prometheus 无用户 token 放行到路由（由 METRICS_TOKEN 校验）', async () => {
    const res = await proxy(req('http://localhost:3000/api/metrics/prometheus'))
    expect(res.status).not.toBe(401)
  })
})
