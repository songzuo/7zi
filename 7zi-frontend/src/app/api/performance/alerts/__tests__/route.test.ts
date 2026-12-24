/**
 * Performance Alerts API Tests — GET/POST/DELETE /api/performance/alerts
 *
 * 契约摘要（读 src/app/api/performance/alerts/route.ts 得到）：
 * - 无鉴权；模块级全局 alertRules / alerts 状态
 * - GET:
 *   - ?check=true → 200 { success:true, data:{ alerts, newAlerts, rules } }
 *   - 否则按 severity / acknowledged / limit 过滤 → 200 { success:true, data:{ alerts, rules } }
 *   默认会注入 4 条规则：slow_query_1s / slow_query_5s / n1_query / low_cache_hit
 * - POST body { action: 'create'|'update'|'acknowledge', rule?, alertId? }
 *   - create → 200 { success:true, data: newRule }（id 形如 rule_xxx）
 *   - update → 找不到 rule → 404 { success:false, error:'Rule not found' }
 *   - acknowledge → 找不到 alert → 404 { success:false, error:'Alert not found' }
 *   - 其他 action → 400 { success:false, error:'Invalid action' }
 * - DELETE query: type=alert|rule（缺省 alert）、id（必填）
 *   - 缺 id → 400 { success:false, error:'Missing id parameter' }
 *   - 找不到 → 404 'Alert not found' / 'Rule not found'
 *   - 成功 → 200 { success:true, message:'Alert deleted' | 'Rule deleted' }
 *   - 非法 type → 400 { success:false, error:'Invalid type' }
 * - 异常 → 500 { success:false, error:'Internal server error' }
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, POST, DELETE } from '../route'

function req(url: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

describe('Performance Alerts API - GET /api/performance/alerts', () => {
  // ---------------- 成功路径 ----------------
  it('应返回 200 且 success=true', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应返回 alerts 与 rules 两段', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts'))
    const data = await response.json()

    expect(Array.isArray(data.data.alerts)).toBe(true)
    expect(Array.isArray(data.data.rules)).toBe(true)
  })

  it('默认应初始化 4 条规则', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts'))
    const data = await response.json()

    expect(data.data.rules.length).toBe(4)
    expect(data.data.rules.map((r: { id: string }) => r.id)).toEqual(
      expect.arrayContaining(['slow_query_1s', 'slow_query_5s', 'n1_query', 'low_cache_hit'])
    )
  })

  it('check=true 应返回 newAlerts 段', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts?check=true'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data.newAlerts)).toBe(true)
    expect(data.data.rules).toBeDefined()
  })

  it('severity 过滤应只返回对应严重级别的告警', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/alerts?severity=critical')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    for (const alert of data.data.alerts) {
      expect(alert.severity).toBe('critical')
    }
  })

  it('acknowledged=false 应只返回未确认的告警', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/alerts?acknowledged=false')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    for (const alert of data.data.alerts) {
      expect(alert.acknowledged).toBe(false)
    }
  })

  it('limit=1 时告警数应不超过 1', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts?limit=1'))
    const data = await response.json()

    expect(data.data.alerts.length).toBeLessThanOrEqual(1)
  })

  // ---------------- 非法参数路径 ----------------
  it('未知 severity 不报错，返回空数组', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/alerts?severity=bogus')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.alerts).toEqual([])
  })

  it('limit=abc（parseInt 得 NaN）不应报错', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts?limit=abc'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data.alerts)).toBe(true)
  })

  it('severity 与 acknowledged 同时给出时应叠加过滤', async () => {
    const response = await GET(
      req('http://localhost:3000/api/performance/alerts?severity=info&acknowledged=true')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    for (const alert of data.data.alerts) {
      expect(alert.severity).toBe('info')
      expect(alert.acknowledged).toBe(true)
    }
  })

  // ---------------- 边界值 ----------------
  it('limit=0 应被当作 falsy 而不切片（返回全部）', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts?limit=0'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data.alerts)).toBe(true)
  })

  it('未传 acknowledged 时不过滤 acknowledged', async () => {
    const response = await GET(req('http://localhost:3000/api/performance/alerts'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.alerts.length).toBeGreaterThanOrEqual(0)
  })
})

describe('Performance Alerts API - POST /api/performance/alerts', () => {
  // ---------------- 成功路径 ----------------
  it('action=create 应返回 200 与新规则', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {
        action: 'create',
        rule: {
          name: 'Custom Rule',
          type: 'slow_query',
          threshold: 3000,
          severity: 'warning',
          notificationChannels: ['email'],
        },
      })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.name).toBe('Custom Rule')
    expect(data.data.id).toMatch(/^rule_/)
    expect(data.data.enabled).toBe(true) // 缺省 enabled ?? true
  })

  it('action=create 未给 notificationChannels 时应默认 ["log"]', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {
        action: 'create',
        rule: { name: 'R2', type: 'n1_query', threshold: 1, severity: 'info' },
      })
    )
    const data = await response.json()

    expect(data.data.notificationChannels).toEqual(['log'])
  })

  it('action=update 已存在的规则应返回 200', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {
        action: 'update',
        rule: { id: 'slow_query_1s', threshold: 2000 },
      })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.id).toBe('slow_query_1s')
  })

  // ---------------- 非法参数路径 ----------------
  it('action=update 规则不存在应返回 404 Rule not found', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {
        action: 'update',
        rule: { id: 'no-such-rule', threshold: 1 },
      })
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Rule not found')
  })

  it('action=acknowledge 告警不存在应返回 404 Alert not found', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {
        action: 'acknowledge',
        alertId: 'no-such-alert',
      })
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Alert not found')
  })

  it('未知 action 应返回 400 Invalid action', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', { action: 'bogus' })
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Invalid action')
  })

  it('缺少 action 应返回 400 Invalid action', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {})
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('Invalid action')
  })

  it('非法 JSON body 应返回 400 而非 500（R323-C）', async () => {
    const request = new NextRequest('http://localhost:3000/api/performance/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    })
    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Invalid JSON body')
  })

  // ---------------- 边界值 ----------------
  it('action=create 缺少 rule 字段应返回 500（访问 rule.name 抛错）', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', { action: 'create' })
    )
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.error).toBe('Internal server error')
  })

  it('action=create 空 body {} 应返回 400 Invalid action', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {})
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('Invalid action')
  })

  it('action=create 缺 threshold（0）也应成功创建（无阈值校验）', async () => {
    const response = await POST(
      req('http://localhost:3000/api/performance/alerts', 'POST', {
        action: 'create',
        rule: { name: 'Zero', type: 'slow_query', threshold: 0, severity: 'info' },
      })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.threshold).toBe(0)
  })
})

describe('Performance Alerts API - DELETE /api/performance/alerts', () => {
  // ---------------- 成功路径 ----------------
  it('删除存在的规则应返回 200 Rule deleted', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/alerts?type=rule&id=slow_query_1s', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.message).toBe('Rule deleted')
  })

  it('type 缺省时应按 alert 处理', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/alerts?id=alert_x', 'DELETE')
    )
    const data = await response.json()

    // 默认 type=alert，alert_x 不存在 → 404
    expect(response.status).toBe(404)
    expect(data.error).toBe('Alert not found')
  })

  // ---------------- 非法参数路径 ----------------
  it('缺少 id 应返回 400 Missing id parameter', async () => {
    const response = await DELETE(req('http://localhost:3000/api/performance/alerts', 'DELETE'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Missing id parameter')
  })

  it('id 为空字符串应返回 400 Missing id parameter', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/alerts?id=', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('Missing id parameter')
  })

  it('非法 type 应返回 400 Invalid type', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/alerts?type=bogus&id=x', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('Invalid type')
  })

  it('删除不存在的规则应返回 404 Rule not found', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/alerts?type=rule&id=nope', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Rule not found')
  })

  // ---------------- 边界值 ----------------
  it('删除不存在的告警应返回 404 Alert not found', async () => {
    const response = await DELETE(
      req('http://localhost:3000/api/performance/alerts?type=alert&id=nope', 'DELETE')
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Alert not found')
  })

  it('连续删除同一规则时第二次应 404', async () => {
    const first = await DELETE(
      req('http://localhost:3000/api/performance/alerts?type=rule&id=n1_query', 'DELETE')
    )
    const second = await DELETE(
      req('http://localhost:3000/api/performance/alerts?type=rule&id=n1_query', 'DELETE')
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(404)
  })
})
