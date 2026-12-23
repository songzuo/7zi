/**
 * Alert Rule by ID API Tests — GET/PUT/DELETE /api/alerts/rules/[id]
 *
 * 契约摘要（读 src/app/api/alerts/rules/[id]/route.ts + src/lib/middleware/csrf.ts 得到）：
 * - GET 无 CSRF 保护、无鉴权。命中规则 → 200 直接返回 AlertRule 对象（裸对象，非 {success,data} 包装）
 * - GET 未命中 → 404 { error: 'Alert rule not found' }
 * - PUT/DELETE 有 CSRF 双提交保护（cookie `csrf_token` + header `X-CSRF-Token`，且 origin/referer 需可信）
 *   - 缺 origin → 403 FORBIDDEN「Invalid origin for CSRF-protected request」
 *   - 缺 cookie → 400「CSRF token cookie missing」
 *   - 缺 header → 400「CSRF token header 'X-CSRF-Token' missing」
 *   - cookie/header token 不一致 → 403「CSRF token mismatch」
 *   - 校验失败（字段非法）→ 400 { error:'Validation failed', details:[...] }
 *   - 未命中规则 → 404
 *   - body 非法 JSON → 500（已知实现缺陷，见报告）
 * - DELETE 成功 → 200 { message:'Alert rule deleted successfully' }
 *
 * Mock 策略：使用真实实现；规则存储在 globalThis.alertRulesStore（路由内建 workaround），
 * 测试自行注入并在 afterEach 恢复。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, PUT, DELETE } from '../route'

const globalStore = globalThis as typeof globalThis & {
  alertRulesStore?: Array<Record<string, unknown>>
}

const BASE_RULE = {
  id: 'rule-1',
  name: 'CPU 高负载',
  description: 'CPU 使用率超过阈值',
  metricType: 'CPU',
  condition: '>',
  threshold: 80,
  duration: 300,
  severity: 'warning',
  channels: ['email'],
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const originalStore = globalStore.alertRulesStore

/** 生成符合 csrf.ts 签名格式的 token（base64(token:timestamp)） */
function makeCSRFToken(): string {
  const token = 'a'.repeat(64)
  const timestamp = Math.floor(Date.now() / 1000)
  return Buffer.from(`${token}:${timestamp}`).toString('base64')
}

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

function getRequest(id: string) {
  return new NextRequest(`http://localhost:3000/api/alerts/rules/${id}`)
}

function writeRequest(
  id: string,
  body: unknown,
  opts: { raw?: string; token?: string; origin?: string; cookie?: string; header?: string } = {}
) {
  const headers: Record<string, string> = {}
  const token = opts.token ?? makeCSRFToken()
  const origin = opts.origin ?? 'http://localhost:3000'
  if (origin !== 'none') headers.origin = origin

  // header 缺省跟随 token；显式传 'none' 表示不带该 header
  const headerValue = opts.header === undefined ? token : opts.header
  if (headerValue !== 'none') headers['X-CSRF-Token'] = headerValue

  // cookie 缺省跟随 token；显式传 'none' 表示不带该 cookie
  const cookieValue = opts.cookie === undefined ? token : opts.cookie
  if (cookieValue !== 'none') headers.cookie = `csrf_token=${cookieValue}`

  return new NextRequest(`http://localhost:3000/api/alerts/rules/${id}`, {
    method: 'PUT',
    body: opts.raw ?? JSON.stringify(body),
    headers,
  })
}

function deleteRequest(id: string, opts: { token?: string; origin?: string } = {}) {
  const headers: Record<string, string> = {}
  const token = opts.token ?? makeCSRFToken()
  const origin = opts.origin ?? 'http://localhost:3000'
  if (origin !== 'none') headers.origin = origin
  if (token !== 'none') headers['X-CSRF-Token'] = token
  headers.cookie = `csrf_token=${token}`

  return new NextRequest(`http://localhost:3000/api/alerts/rules/${id}`, {
    method: 'DELETE',
    headers,
  })
}

beforeEach(() => {
  globalStore.alertRulesStore = [{ ...BASE_RULE }]
})

afterEach(() => {
  globalStore.alertRulesStore = originalStore
})

describe('Alert Rule [id] API - GET /api/alerts/rules/[id]', () => {
  // ---------------- 成功路径 ----------------
  it('命中规则应返回 200 与规则对象', async () => {
    const response = await GET(getRequest('rule-1'), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.id).toBe('rule-1')
    expect(data.name).toBe('CPU 高负载')
  })

  it('返回体应为裸 AlertRule（非 success/data 包装）', async () => {
    const response = await GET(getRequest('rule-1'), params('rule-1'))
    const data = await response.json()

    expect(data.success).toBeUndefined()
    expect(data.data).toBeUndefined()
    expect(data.error).toBeUndefined()
  })

  it('应包含 AlertRule 契约字段', async () => {
    const response = await GET(getRequest('rule-1'), params('rule-1'))
    const data = await response.json()

    expect(typeof data.id).toBe('string')
    expect(typeof data.name).toBe('string')
    expect(data.metricType).toBe('CPU')
    expect(data.condition).toBe('>')
    expect(typeof data.threshold).toBe('number')
    expect(typeof data.duration).toBe('number')
    expect(data.severity).toBe('warning')
    expect(Array.isArray(data.channels)).toBe(true)
    expect(typeof data.enabled).toBe('boolean')
  })

  // ---------------- 参数非法路径 ----------------
  it('不存在的 id 应返回 404 而非 500', async () => {
    const response = await GET(getRequest('missing'), params('missing'))
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Alert rule not found')
  })

  it('空 id 应返回 404 而非 500', async () => {
    const response = await GET(getRequest(''), params(''))
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Alert rule not found')
  })

  // ---------------- 边界值 ----------------
  it('空 store 应返回 404 而非 500', async () => {
    globalStore.alertRulesStore = []

    const response = await GET(getRequest('rule-1'), params('rule-1'))

    expect(response.status).toBe(404)
  })

  it('超长 id 不应产生未捕获异常', async () => {
    const longId = 'x'.repeat(5000)
    const response = await GET(getRequest(longId), params(longId))

    expect(response.status).toBe(404)
  })
})

describe('Alert Rule [id] API - PUT /api/alerts/rules/[id]', () => {
  // ---------------- 成功路径 ----------------
  it('合法更新应返回 200 且更新后的字段', async () => {
    const response = await PUT(writeRequest('rule-1', { threshold: 95 }), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.threshold).toBe(95)
    expect(data.id).toBe('rule-1')
  })

  it('应保留未提交的原有字段', async () => {
    const response = await PUT(writeRequest('rule-1', { threshold: 95 }), params('rule-1'))
    const data = await response.json()

    expect(data.name).toBe('CPU 高负载')
    expect(data.severity).toBe('warning')
  })

  it('name 应被 trim 后保存', async () => {
    const response = await PUT(writeRequest('rule-1', { name: '  新名字  ' }), params('rule-1'))
    const data = await response.json()

    expect(data.name).toBe('新名字')
  })

  it('应刷新 updatedAt', async () => {
    const response = await PUT(writeRequest('rule-1', { threshold: 1 }), params('rule-1'))
    const data = await response.json()

    expect(data.updatedAt).not.toBe(BASE_RULE.updatedAt)
  })

  // ---------------- 鉴权（CSRF）路径 ----------------
  it('缺 origin 应返回 403 而非 500', async () => {
    const response = await PUT(
      writeRequest('rule-1', { threshold: 1 }, { origin: 'none' }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Invalid origin for CSRF-protected request')
  })

  it('不可信 origin 应返回 403', async () => {
    const response = await PUT(
      writeRequest('rule-1', { threshold: 1 }, { origin: 'https://evil.example.com' }),
      params('rule-1')
    )

    expect(response.status).toBe(403)
  })

  it('缺 CSRF cookie 应返回 400', async () => {
    const response = await PUT(
      writeRequest('rule-1', { threshold: 1 }, { cookie: 'none' }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('CSRF token cookie missing')
  })

  it('缺 CSRF header 应返回 400', async () => {
    const response = await PUT(
      writeRequest('rule-1', { threshold: 1 }, { header: 'none' }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toContain('X-CSRF-Token')
  })

  it('cookie 与 header token 不一致应返回 403', async () => {
    const otherToken = Buffer.from(`b${'b'.repeat(63)}:${Math.floor(Date.now() / 1000)}`).toString('base64')
    const response = await PUT(
      writeRequest('rule-1', { threshold: 1 }, { token: makeCSRFToken(), cookie: otherToken }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('CSRF token mismatch')
  })

  it('非法 CSRF token 应返回 400', async () => {
    const response = await PUT(
      writeRequest('rule-1', { threshold: 1 }, { token: 'garbage', cookie: 'garbage' }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toContain('Invalid CSRF token')
  })

  // ---------------- 参数非法路径 ----------------
  it('非法 metricType 应返回 400 且带 details', async () => {
    const response = await PUT(
      writeRequest('rule-1', { metricType: 'DISK' }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('Validation failed')
    expect(data.details[0]).toContain('Invalid metricType')
  })

  it('负数 threshold 应返回 400', async () => {
    const response = await PUT(writeRequest('rule-1', { threshold: -1 }), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.details[0]).toContain('Threshold must be a positive number')
  })

  it('空 channels 数组应返回 400', async () => {
    const response = await PUT(writeRequest('rule-1', { channels: [] }), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.details[0]).toContain('At least one notification channel is required')
  })

  it('不存在的 id 应返回 404', async () => {
    const response = await PUT(writeRequest('missing', { threshold: 1 }), params('missing'))
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Alert rule not found')
  })

  // ---------------- 边界值 ----------------
  it('空 body {} 应视为合法 no-op 更新并返回 200', async () => {
    const response = await PUT(writeRequest('rule-1', {}), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.threshold).toBe(BASE_RULE.threshold)
  })

  it('threshold=0 应被接受（边界值）', async () => {
    const response = await PUT(writeRequest('rule-1', { threshold: 0 }), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.threshold).toBe(0)
  })

  it('duration=0 应被接受（边界值）', async () => {
    const response = await PUT(writeRequest('rule-1', { duration: 0 }), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.duration).toBe(0)
  })

  it('超长 name（>100 字符）应返回 400', async () => {
    const response = await PUT(
      writeRequest('rule-1', { name: 'x'.repeat(101) }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.details[0]).toContain('Name must be less than 100 characters')
  })

  it('body 非法 JSON 应被兜住，不应抛出未捕获异常（当前返回 500，见报告）', async () => {
    const response = await PUT(
      writeRequest('rule-1', undefined, { raw: 'not-json' }),
      params('rule-1')
    )
    const data = await response.json()

    // KNOWN DEFECT: request.json() 抛 SyntaxError 未被转成 400，返回 500。
    expect(response.status).toBe(500)
    expect(data.error).toBe('Failed to update alert rule')
  })
})

describe('Alert Rule [id] API - DELETE /api/alerts/rules/[id]', () => {
  // ---------------- 成功路径 ----------------
  it('删除已有规则应返回 200 与 message', async () => {
    const response = await DELETE(deleteRequest('rule-1'), params('rule-1'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Alert rule deleted successfully')
  })

  it('删除后该规则应从 store 移除', async () => {
    await DELETE(deleteRequest('rule-1'), params('rule-1'))

    expect(globalStore.alertRulesStore).toHaveLength(0)
  })

  // ---------------- 鉴权（CSRF）路径 ----------------
  it('缺 origin 应返回 403 而非 500', async () => {
    const response = await DELETE(
      deleteRequest('rule-1', { origin: 'none' }),
      params('rule-1')
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Invalid origin for CSRF-protected request')
  })

  // ---------------- 参数非法路径 ----------------
  it('删除不存在的 id 应返回 404', async () => {
    const response = await DELETE(deleteRequest('missing'), params('missing'))
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Alert rule not found')
  })

  // ---------------- 边界值 ----------------
  it('空 store 下删除应返回 404 而非 500', async () => {
    globalStore.alertRulesStore = []

    const response = await DELETE(deleteRequest('rule-1'), params('rule-1'))

    expect(response.status).toBe(404)
  })

  it('重复删除同一条规则第二次应返回 404', async () => {
    const first = await DELETE(deleteRequest('rule-1'), params('rule-1'))
    const second = await DELETE(deleteRequest('rule-1'), params('rule-1'))

    expect(first.status).toBe(200)
    expect(second.status).toBe(404)
  })
})
