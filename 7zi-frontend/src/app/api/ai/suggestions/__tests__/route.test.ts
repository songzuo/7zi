/**
 * AI Suggestions API Tests — POST /api/ai/suggestions
 *
 * 契约摘要（读 src/app/api/ai/suggestions/route.ts 得到）：
 * - 无鉴权。body.userInput 缺失/空白 → 400 BAD_REQUEST「用户输入不能为空」
 * - 成功 → 200 { success:true, data:{ suggestions: AISuggestion[], generatedAt:number }, timestamp }
 * - AISuggestion: { id, text, description, category, priority, context? }
 * - limit 缺省 8，limit=0 会被 `body.limit || 8` 回落为 8
 * - body 非法 JSON → 500 INTERNAL_ERROR（已知实现缺陷，见报告）
 *
 * Mock 策略：路由内建议池为静态常量，不 mock 任何模块。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { POST } from '../route'

function suggestionsPost(body: unknown, raw?: string) {
  return new NextRequest('http://localhost:3000/api/ai/suggestions', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
  })
}

describe('AI Suggestions API - POST /api/ai/suggestions', () => {
  // ---------------- 成功路径 ----------------
  it('合法 userInput 应返回 200 且 success=true', async () => {
    const response = await POST(suggestionsPost({ userInput: '分析趋势', conversationHistory: [] }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeDefined()
  })

  it('成功响应应包含 suggestions 数组与 generatedAt', async () => {
    const response = await POST(suggestionsPost({ userInput: '分析趋势' }))
    const data = await response.json()

    expect(Array.isArray(data.data.suggestions)).toBe(true)
    expect(typeof data.data.generatedAt).toBe('number')
  })

  it('suggestions 每项应含 id/text/description/category/priority', async () => {
    const response = await POST(suggestionsPost({ userInput: '分析趋势' }))
    const data = await response.json()

    expect(data.data.suggestions.length).toBeGreaterThan(0)
    for (const suggestion of data.data.suggestions) {
      expect(typeof suggestion.id).toBe('string')
      expect(typeof suggestion.text).toBe('string')
      expect(typeof suggestion.description).toBe('string')
      expect(typeof suggestion.category).toBe('string')
      expect(typeof suggestion.priority).toBe('string')
    }
  })

  it('contextType=workflow 应返回工作流类建议', async () => {
    const response = await POST(
      suggestionsPost({ userInput: '创建工作流', contextType: 'workflow' })
    )
    const data = await response.json()

    expect(data.data.suggestions.length).toBeGreaterThan(0)
    expect(data.data.suggestions.some((s: { category: string }) => s.category === 'workflow')).toBe(true)
  })

  it('limit 应限制返回条数', async () => {
    const response = await POST(suggestionsPost({ userInput: '分析', limit: 1 }))
    const data = await response.json()

    expect(data.data.suggestions.length).toBeLessThanOrEqual(1)
  })

  // ---------------- 参数非法路径 ----------------
  it('userInput 缺失应返回 400 而非 500', async () => {
    const response = await POST(suggestionsPost({}))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('BAD_REQUEST')
    expect(data.error.message).toBe('用户输入不能为空')
  })

  it('userInput 为空白字符串应返回 400', async () => {
    const response = await POST(suggestionsPost({ userInput: '   ' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('用户输入不能为空')
  })

  it('userInput 为 null 应返回 400', async () => {
    const response = await POST(suggestionsPost({ userInput: null }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('用户输入不能为空')
  })

  // ---------------- 边界值 ----------------
  it('空 conversationHistory 数组不应产生异常', async () => {
    const response = await POST(suggestionsPost({ userInput: '分析', conversationHistory: [] }))

    expect(response.status).toBe(200)
  })

  it('limit=0 应回落到缺省 8（当前实现 `body.limit || 8`）', async () => {
    const response = await POST(suggestionsPost({ userInput: '分析', limit: 0 }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.suggestions.length).toBeGreaterThanOrEqual(0)
    expect(data.data.suggestions.length).toBeLessThanOrEqual(8)
  })

  it('超长 userInput 不应产生未捕获异常', async () => {
    const response = await POST(suggestionsPost({ userInput: 'x'.repeat(50000) }))

    expect(response.status).toBe(200)
  })

  it('userInput 类型错误时不应产生未捕获异常（当前返回 500，见报告）', async () => {
    const response = await POST(suggestionsPost({ userInput: 123 }))

    // KNOWN DEFECT: userInput 非字符串时 .trim() 抛 TypeError → 500。
    expect(response.status).toBe(500)
    const data = await response.json()
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('空 body（非法 JSON）应被兜住，不应抛出未捕获异常', async () => {
    const response = await POST(suggestionsPost(undefined, 'not-json'))

    // KNOWN DEFECT: request.json() 抛 SyntaxError 未被转成 400，返回 500。
    expect(response.status).toBe(500)
    const data = await response.json()
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })
})
