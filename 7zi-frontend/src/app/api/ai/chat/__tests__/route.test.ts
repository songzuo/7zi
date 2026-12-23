/**
 * AI Chat API Tests — POST /api/ai/chat + GET /api/ai/chat (SSE)
 *
 * 契约摘要（读 src/app/api/ai/chat/route.ts 得到）：
 * - POST：无鉴权。body.content 缺失/空白 → 400 BAD_REQUEST「消息内容不能为空」
 * - POST 成功 → 200 { success:true, data:{ message:{id,role,content,timestamp}, conversationId, usage:{promptTokens,completionTokens,totalTokens} }, timestamp }
 * - POST body 非法 JSON → 500 INTERNAL_ERROR（已知实现缺陷，见报告）
 * - GET：query.message（可选），返回 text/event-stream，先发 `event: start`，再逐字符 `data: {...}`，末尾 `data: {"done":true}` + `data: [DONE]`
 *
 * Mock 策略：本路由无外部依赖（响应生成是纯函数），不 mock 任何模块。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { POST, GET } from '../route'

function chatPost(body: unknown, raw?: string) {
  return new NextRequest('http://localhost:3000/api/ai/chat', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
  })
}

describe('AI Chat API - POST /api/ai/chat', () => {
  // ---------------- 成功路径 ----------------
  it('合法 content 应返回 200 且 success=true', async () => {
    const response = await POST(chatPost({ content: '你好' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeDefined()
  })

  it('成功响应应包含 message{id,role,content,timestamp}', async () => {
    const response = await POST(chatPost({ content: '你好' }))
    const data = await response.json()
    const message = data.data.message

    expect(message.id).toMatch(/^msg_\d+$/)
    expect(message.role).toBe('assistant')
    expect(typeof message.content).toBe('string')
    expect(message.content.length).toBeGreaterThan(0)
    expect(typeof message.timestamp).toBe('number')
  })

  it('成功响应应包含 conversationId 与 usage 三个计数字段', async () => {
    const response = await POST(chatPost({ content: '分析数据趋势' }))
    const data = await response.json()

    expect(data.data.conversationId).toMatch(/^conv_\d+$/)
    expect(typeof data.data.usage.promptTokens).toBe('number')
    expect(typeof data.data.usage.completionTokens).toBe('number')
    expect(typeof data.data.usage.totalTokens).toBe('number')
  })

  it('显式传入 conversationId 应被透传', async () => {
    const response = await POST(chatPost({ content: 'hi', conversationId: 'conv_custom_1' }))
    const data = await response.json()

    expect(data.data.conversationId).toBe('conv_custom_1')
  })

  it('命中「工作流」关键词应返回工作流说明', async () => {
    const response = await POST(chatPost({ content: '怎么创建工作流' }))
    const data = await response.json()

    expect(data.data.message.content).toContain('工作流')
  })

  // ---------------- 参数非法路径 ----------------
  it('content 缺失应返回 400 而非 500', async () => {
    const response = await POST(chatPost({}))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('BAD_REQUEST')
    expect(data.error.message).toBe('消息内容不能为空')
  })

  it('content 为空白字符串应返回 400', async () => {
    const response = await POST(chatPost({ content: '   ' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('消息内容不能为空')
  })

  it('content 为 null 应返回 400', async () => {
    const response = await POST(chatPost({ content: null }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('消息内容不能为空')
  })

  // ---------------- 边界值 ----------------
  it('超长 content 不应抛出未捕获异常', async () => {
    const response = await POST(chatPost({ content: 'a'.repeat(100000) }))

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.success).toBe(true)
  })

  it('content 为非字符串类型时不应产生未捕获异常（当前返回 500，见报告）', async () => {
    const response = await POST(chatPost({ content: 123 }))

    // KNOWN DEFECT: content 类型错误时，body.content?.trim() 抛 TypeError，
    // 被 catch 兜成 500 INTERNAL_ERROR，而不是 400 参数错误。
    expect(response.status).toBe(500)
    const data = await response.json()
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('空 body（非法 JSON）应被兜住，不应抛出未捕获异常', async () => {
    const response = await POST(chatPost(undefined, 'not-json'))

    // KNOWN DEFECT: request.json() 抛 SyntaxError 未被转成 400，返回 500。
    expect(response.status).toBe(500)
    const data = await response.json()
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })
})

describe('AI Chat API - GET /api/ai/chat (SSE 流式)', () => {
  it('应返回 text/event-stream', async () => {
    const response = await GET(
      new NextRequest('http://localhost:3000/api/ai/chat?message=hi')
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
  })

  it('流首应包含 event: start 标记', async () => {
    const response = await GET(
      new NextRequest('http://localhost:3000/api/ai/chat?message=hi')
    )
    const reader = response.body!.getReader()
    const first = await reader.read()
    const text = new TextDecoder().decode(first.value)

    expect(text).toContain('event: start')
    await reader.cancel()
  })

  it('流末尾应包含 data: [DONE] 结束标记', async () => {
    const response = await GET(
      new NextRequest('http://localhost:3000/api/ai/chat?message=hi')
    )
    const reader = response.body!.getReader()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += new TextDecoder().decode(value)
      if (buffer.includes('data: [DONE]')) break
      if (buffer.includes('"done":true')) {
        // done 标记与 [DONE] 通常同批到达，再读一次确认结束标记
        const next = await reader.read()
        if (next.value) buffer += new TextDecoder().decode(next.value)
        break
      }
    }
    await reader.cancel()

    expect(buffer).toContain('data: [DONE]')
    expect(buffer).toContain('"done":true')
  })

  it('缺少 message 参数应仍返回 200 流（不 500）', async () => {
    const response = await GET(new NextRequest('http://localhost:3000/api/ai/chat'))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    await response.body!.cancel()
  })
})
