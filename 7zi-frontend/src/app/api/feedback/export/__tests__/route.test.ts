/**
 * Feedback Export API Tests — GET /api/feedback/export
 *
 * 契约摘要（读 src/app/api/feedback/export/route.ts 得到）：
 * - 鉴权：request header `x-user-role`（缺省 'user'），非 admin → createForbiddenError('需要管理员权限')
 *   → 403 { success:false, error:{ type:'FORBIDDEN', message:'需要管理员权限', timestamp } }
 * - 成功：返回 CSV 文本（非 JSON）
 *   headers: Content-Type: text/csv; charset=utf-8
 *            Content-Disposition: attachment; filename=feedbacks_<YYYY-MM-DD>.csv
 *   首行为固定表头：ID,用户,邮箱,类型,优先级,状态,标题,描述,评分,URL,标签,管理员回复,创建时间,更新时间
 *   引号与换行在 CSV 单元格中被转义（"" 双写、换行替换为空格）
 * - 过滤参数：type / priority / status（存在才进 filter）
 * - 异常 → createErrorResponse → 500
 *
 * Mock 策略：mock '@/lib/db/feedback-storage'
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getFeedbacks = vi.fn()

vi.mock('@/lib/db/feedback-storage', () => {
  const mockStorage = {
    initialize: vi.fn(),
    getFeedbacks: (...args: unknown[]) => getFeedbacks(...args),
  }
  return {
    feedbackStorage: mockStorage,
    FeedbackStorage: vi.fn().mockImplementation(() => mockStorage),
    createIsolatedFeedbackStorage: vi.fn().mockReturnValue(mockStorage),
  }
})

import { GET } from '../route'

function fb(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fb-1',
    userId: 'user-1',
    userName: 'Test User',
    userEmail: 'test@example.com',
    type: 'bug',
    priority: 'high',
    status: 'pending',
    title: 'Test Bug',
    description: 'A description',
    rating: 4,
    url: 'https://example.com/x',
    tags: ['ui', 'bug'],
    adminResponse: undefined,
    adminId: undefined,
    adminName: undefined,
    resolvedAt: undefined,
    closedAt: undefined,
    createdAt: Date.parse('2026-01-01T00:00:00.000Z'),
    updatedAt: Date.parse('2026-01-02T00:00:00.000Z'),
    attachments: [],
    ...overrides,
  }
}

function exportReq(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/feedback/export', { headers })
}

describe('Feedback Export API - GET /api/feedback/export', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getFeedbacks.mockReturnValue({ feedbacks: [fb()], total: 1, page: 1, limit: 10000 })
  })

  // ---------------- 成功路径 ----------------
  it('管理员应返回 200 且 Content-Type 为 text/csv', async () => {
    const response = await GET(exportReq({ 'x-user-role': 'admin' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
  })

  it('应带 attachment 文件名头 feedbacks_<date>.csv', async () => {
    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const disposition = response.headers.get('content-disposition') ?? ''

    expect(disposition).toContain('attachment; filename=feedbacks_')
    expect(disposition).toMatch(/feedbacks_\d{4}-\d{2}-\d{2}\.csv/)
  })

  it('首行应为固定表头', async () => {
    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()
    const header = csv.split('\n')[0]

    expect(header).toBe(
      'ID,用户,邮箱,类型,优先级,状态,标题,描述,评分,URL,标签,管理员回复,创建时间,更新时间'
    )
  })

  it('数据行应包含反馈字段', async () => {
    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()
    const row = csv.split('\n')[1]

    expect(row).toContain('fb-1')
    expect(row).toContain('Test User')
    expect(row).toContain('test@example.com')
    expect(row).toContain('bug')
    expect(row).toContain('"Test Bug"')
    expect(row).toContain('ui; bug')
    expect(row).toContain('2026-01-01T00:00:00.000Z')
  })

  it('应按 type/priority/status 构造 filter 并以 limit=10000 拉取', async () => {
    const request = new NextRequest(
      'http://localhost:3000/api/feedback/export?type=bug&priority=high&status=pending',
      { headers: { 'x-user-role': 'admin' } }
    )
    await GET(request)

    const [filter, sort, page, limit] = getFeedbacks.mock.calls[0]
    expect(filter).toEqual({ type: 'bug', priority: 'high', status: 'pending' })
    expect(sort).toEqual({ field: 'createdAt', order: 'desc' })
    expect(page).toBe(1)
    expect(limit).toBe(10000)
  })

  it('标题中的引号应被双写转义', async () => {
    getFeedbacks.mockReturnValue({
      feedbacks: [fb({ title: 'He said "hi"' })],
      total: 1,
    })

    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()

    expect(csv).toContain('"He said ""hi"""')
  })

  it('描述中的换行应被替换为空格', async () => {
    getFeedbacks.mockReturnValue({
      feedbacks: [fb({ description: 'line1\nline2' })],
      total: 1,
    })

    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()

    expect(csv).toContain('"line1 line2"')
    expect(csv.split('\n').length).toBe(2) // 表头 + 1 行
  })

  // ---------------- 鉴权路径 ----------------
  it('普通用户应返回 403 FORBIDDEN', async () => {
    const response = await GET(exportReq({ 'x-user-role': 'user' }))
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('FORBIDDEN')
    expect(data.error.message).toBe('需要管理员权限')
  })

  it('未带 x-user-role 应返回 403 且不查询存储', async () => {
    const response = await GET(exportReq())

    expect(response.status).toBe(403)
    expect(getFeedbacks).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('空结果集应只返回表头', async () => {
    getFeedbacks.mockReturnValue({ feedbacks: [], total: 0 })

    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()

    expect(csv.trim().split('\n').length).toBe(1)
    expect(csv).toContain('ID,用户,邮箱')
  })

  it('缺省 rating/url 应输出空字符串', async () => {
    getFeedbacks.mockReturnValue({
      feedbacks: [fb({ rating: undefined, url: undefined })],
      total: 1,
    })

    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()
    const row = csv.split('\n')[1]
    const cells = row.split(',')

    // 评分列（索引 8）为空
    expect(cells[8]).toBe('')
  })

  it('adminResponse 含换行时应被压平', async () => {
    getFeedbacks.mockReturnValue({
      feedbacks: [fb({ adminResponse: 'a\nb' })],
      total: 1,
    })

    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()

    expect(csv).toContain('"a b"')
    expect(csv.split('\n').length).toBe(2)
  })

  it('存储层抛错时应返回 500', async () => {
    getFeedbacks.mockImplementation(() => {
      throw new Error('db down')
    })

    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('超长标题应原样输出（无截断）', async () => {
    const longTitle = 'T'.repeat(5000)
    getFeedbacks.mockReturnValue({ feedbacks: [fb({ title: longTitle })], total: 1 })

    const response = await GET(exportReq({ 'x-user-role': 'admin' }))
    const csv = await response.text()

    expect(csv).toContain(longTitle)
  })
})
