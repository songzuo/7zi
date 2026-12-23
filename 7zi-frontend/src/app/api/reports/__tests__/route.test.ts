/**
 * Reports API Tests — GET/POST /api/reports
 *
 * 契约摘要（读 src/app/api/reports/route.ts 得到）：
 * - 无鉴权。
 * - GET → 200 { success:true, templates:[{type,variables,description}], metadata:{ total, types } }
 * - GET ?type=summary → 只返回该类型模板；非法 type → 不过滤（返回全部）
 * - POST body { type, timeRange, title?, description?, sources?, options?, nlgOptions? }
 *   - type 不在 ['summary','detailed','trend','comparison','analytics','export'] → 400
 *   - timeRange 不在 ['day','week','month','year','custom'] → 400
 *   - 成功 → 200 { success:true, report:{...}, nlg: string|null }
 *   - body 非法 JSON → 500（已知实现缺陷，见报告）
 *
 * Mock 策略：mock '@/lib/reporting/data-aggregator' 与 '@/lib/reporting/report-generator'
 * （聚合器依赖真实数据源与缓存，mock 后契约更稳定）；NLG 处理器走真实实现。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const aggregateMultiple = vi.fn()
const generate = vi.fn()
const getTemplates = vi.fn()

vi.mock('@/lib/reporting/data-aggregator', () => {
  class UserActivityDataSource {
    readonly name = 'user-activity'
    readonly type = 'user-activity'
    async fetchData() {
      return { activeUsers: 10, totalSessions: 20 }
    }
    supportsType() {
      return true
    }
  }
  class PerformanceDataSource {
    readonly name = 'performance'
    readonly type = 'performance'
    async fetchData() {
      return { avgResponseTime: 120, errorRate: 0.01 }
    }
    supportsType() {
      return true
    }
  }
  return {
    ReportDataAggregator: class {
      getDataSources() {
        return []
      }
      addDataSource() {}
      aggregateMultiple(...args: unknown[]) {
        return aggregateMultiple(...args)
      }
    },
    UserActivityDataSource,
    PerformanceDataSource,
    createTimeRange: (range: string) => ({
      start: new Date('2026-01-01T00:00:00.000Z'),
      end: new Date('2026-01-08T00:00:00.000Z'),
      type: range,
    }),
  }
})

vi.mock('@/lib/reporting/report-generator', () => ({
  ReportGenerator: class {
    generate(...args: unknown[]) {
      return generate(...args)
    }
    getTemplates(...args: unknown[]) {
      return getTemplates(...args)
    }
  },
}))

import { GET, POST } from '../route'

const TEMPLATES = [
  { type: 'summary', variables: ['title', 'period'], description: '汇总报表' },
  { type: 'detailed', variables: ['title', 'metrics'], description: '详细报表' },
]

function reportsGet(query = '') {
  return new NextRequest(`http://localhost:3000/api/reports${query}`)
}

function reportsPost(body: unknown, raw?: string) {
  return new NextRequest('http://localhost:3000/api/reports', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  aggregateMultiple.mockResolvedValue({
    'user-activity': {
      timeRange: { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-08T00:00:00.000Z'), type: 'week' },
      metrics: [
        { name: 'activeUsers', value: 10, trend: 'up' },
        { name: 'totalSessions', value: 20, trend: 'stable' },
      ],
      timestamp: 1700000000000,
    },
  })
  generate.mockReturnValue({
    id: 'report_1',
    type: 'summary',
    title: 'summary Report - week',
    generatedAt: 1700000000000,
    sections: [],
  })
  getTemplates.mockReturnValue(TEMPLATES)
})

describe('Reports API - GET /api/reports', () => {
  // ---------------- 成功路径 ----------------
  it('应返回 200 且 success=true', async () => {
    const response = await GET(reportsGet())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应返回 templates 数组，每项含 type/variables/description', async () => {
    const response = await GET(reportsGet())
    const data = await response.json()

    expect(Array.isArray(data.templates)).toBe(true)
    expect(data.templates[0].type).toBe('summary')
    expect(Array.isArray(data.templates[0].variables)).toBe(true)
    expect(typeof data.templates[0].description).toBe('string')
  })

  it('应返回 metadata.total 与 metadata.types', async () => {
    const response = await GET(reportsGet())
    const data = await response.json()

    expect(data.metadata.total).toBe(TEMPLATES.length)
    expect(Array.isArray(data.metadata.types)).toBe(true)
    expect(data.metadata.types).toContain('summary')
  })

  it('type=summary 应只返回该类型模板', async () => {
    const response = await GET(reportsGet('?type=summary'))
    const data = await response.json()

    expect(data.templates.length).toBe(1)
    expect(data.templates[0].type).toBe('summary')
  })

  // ---------------- 参数非法路径 ----------------
  it('非法 type 应回落为不过滤而非 400', async () => {
    const response = await GET(reportsGet('?type=bogus'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.templates.length).toBe(TEMPLATES.length)
  })

  // ---------------- 边界值 ----------------
  it('空模板列表应返回空数组而非报错', async () => {
    getTemplates.mockReturnValue([])

    const response = await GET(reportsGet())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.templates).toEqual([])
    expect(data.metadata.total).toBe(0)
  })
})

describe('Reports API - POST /api/reports', () => {
  // ---------------- 成功路径 ----------------
  it('合法 type+timeRange 应返回 200 且 success=true', async () => {
    const response = await POST(reportsPost({ type: 'summary', timeRange: 'week' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.report).toBeDefined()
  })

  it('应调用聚合器并透传 sources', async () => {
    await POST(reportsPost({ type: 'summary', timeRange: 'week', sources: ['user-activity'] }))

    expect(aggregateMultiple).toHaveBeenCalledTimes(1)
    expect(aggregateMultiple.mock.calls[0][0]).toEqual(['user-activity'])
  })

  it('缺省 sources 应回落为 user-activity', async () => {
    await POST(reportsPost({ type: 'summary', timeRange: 'week' }))

    expect(aggregateMultiple.mock.calls[0][0]).toEqual(['user-activity'])
  })

  it('应把 title/description 透传给生成器', async () => {
    await POST(
      reportsPost({ type: 'summary', timeRange: 'week', title: '我的报表', description: '描述' })
    )

    const args = generate.mock.calls[0][0] as Record<string, unknown>
    expect(args.title).toBe('我的报表')
    expect(args.description).toBe('描述')
  })

  it('缺 title 时应自动生成默认标题', async () => {
    await POST(reportsPost({ type: 'summary', timeRange: 'week' }))

    const args = generate.mock.calls[0][0] as Record<string, unknown>
    expect(args.title).toBe('summary Report - week')
  })

  it('应返回 nlg 字段（includeNLG 未关闭时为字符串）', async () => {
    const response = await POST(reportsPost({ type: 'summary', timeRange: 'week' }))
    const data = await response.json()

    expect(data.nlg !== undefined).toBe(true)
  })

  it('nlgOptions.includeNLG=false 时 nlg 应为 null', async () => {
    const response = await POST(
      reportsPost({ type: 'summary', timeRange: 'week', nlgOptions: { includeNLG: false } })
    )
    const data = await response.json()

    expect(data.nlg).toBeNull()
  })

  // ---------------- 参数非法路径 ----------------
  it('非法 type 应返回 400 而非 500', async () => {
    const response = await POST(reportsPost({ type: 'bogus', timeRange: 'week' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toContain('Invalid report type')
  })

  it('缺 type 应返回 400', async () => {
    const response = await POST(reportsPost({ timeRange: 'week' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toContain('Invalid report type')
  })

  it('非法 timeRange 应返回 400', async () => {
    const response = await POST(reportsPost({ type: 'summary', timeRange: 'bogus' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toContain('Invalid time range')
  })

  it('缺 timeRange 应返回 400', async () => {
    const response = await POST(reportsPost({ type: 'summary' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toContain('Invalid time range')
  })

  // ---------------- 边界值 ----------------
  it('空 sources 数组不应产生未捕获异常', async () => {
    const response = await POST(
      reportsPost({ type: 'summary', timeRange: 'week', sources: [] })
    )

    expect(response.status).toBe(200)
  })

  it('超长 title 不应产生未捕获异常', async () => {
    const response = await POST(
      reportsPost({ type: 'summary', timeRange: 'week', title: 'x'.repeat(50000) })
    )

    expect(response.status).toBe(200)
  })

  it('空 body（非法 JSON）应被兜住，不应抛出未捕获异常', async () => {
    const response = await POST(reportsPost(undefined, 'not-json'))

    // KNOWN DEFECT: request.json() 抛 SyntaxError 未被转成 400，返回 500。
    expect(response.status).toBe(500)
    const data = await response.json()
    expect(data.error).toBe('Failed to generate report')
  })
})
