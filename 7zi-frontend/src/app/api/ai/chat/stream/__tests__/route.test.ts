/**
 * AI Chat Stream API Tests — POST /api/ai/chat/stream
 *
 * 契约摘要（读 src/app/api/ai/chat/stream/route.ts 得到）：
 * - 无鉴权。
 * - body.content 缺失/空白 → 400 { error: '消息内容不能为空' }
 * - 成功 → 200，Content-Type: text/event-stream，
 *   逐字符推送 `data: {"id":"msg_...","delta":"<单字>","done":false}`，
 *   末尾推送 `data: {"done":true,"usage":{promptTokens,completionTokens,totalTokens}}`
 *   与 `data: [DONE]`
 * - body 非法 JSON → 400 { error: '请求体格式错误' }（修复前为 500）
 * - 响应头含 Cache-Control: no-cache / Connection: keep-alive / X-Accel-Buffering: no
 *
 * 注意（实现特性，决定了本文件的断言与读取方式）：
 * 1. 每个 delta 是独立 JSON 字符串（单字），原始 SSE 文本中不存在连续多字子串，
 *    因此统一用 parseDeltas() 把 delta 拼回完整消息再做内容断言。
 * 2. 实现每字符延迟 10~30ms，因此「读到满足条件即停」的增量读取可显著缩短耗时。
 * 3. 主动 reader.cancel() 会让生产端 enqueue 抛 'Controller is already closed'
 *    （未捕获异常噪声），故本文件一律不调用 cancel()，只停止读取。
 *
 * Mock 策略：使用真实实现（响应生成是纯函数），不 mock 任何模块。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { POST } from '../route'

function streamPost(body: unknown, raw?: string) {
  return new NextRequest('http://localhost:3000/api/ai/chat/stream', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
  })
}

/** 解析 SSE 文本中的 data 行，返回拼好的完整消息文本 */
function parseDeltas(raw: string): string {
  let out = ''
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ')) continue
    const payload = line.slice('data: '.length).trim()
    if (payload === '[DONE]') continue
    try {
      const parsed = JSON.parse(payload) as { delta?: string; done?: boolean }
      if (typeof parsed.delta === 'string') out += parsed.delta
    } catch {
      // 非 JSON 的 data 行忽略
    }
  }
  return out
}

/** 读取整个 SSE 流并返回原始文本 */
async function readStream(response: Response): Promise<string> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
  }
  buffer += decoder.decode()
  return buffer
}

/**
 * 增量读取：直到拼出的消息满足 predicate 或达到 maxChunks 上限。
 * 停止读取但不 cancel（见文件头说明 3）。
 */
async function readUntil(
  response: Response,
  predicate: (message: string) => boolean,
  maxChunks = 60
): Promise<{ raw: string; message: string; completed: boolean }> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let raw = ''
  let chunks = 0
  let completed = false

  for (;;) {
    const { value, done } = await reader.read()
    if (done) {
      completed = true
      raw += decoder.decode()
      break
    }
    chunks += 1
    raw += decoder.decode(value, { stream: true })
    if (predicate(parseDeltas(raw))) break
    if (chunks >= maxChunks) break
  }

  return { raw, message: parseDeltas(raw), completed }
}

describe('AI Chat Stream API - POST /api/ai/chat/stream', () => {
  // ---------------- 成功路径 ----------------
  it('合法 content 应返回 200 且 content-type 为 text/event-stream', async () => {
    const response = await POST(streamPost({ content: '你好' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
  })

  it('响应头应带 no-cache / keep-alive / X-Accel-Buffering', async () => {
    const response = await POST(streamPost({ content: '你好' }))

    expect(response.headers.get('cache-control')).toBe('no-cache')
    expect(response.headers.get('connection')).toBe('keep-alive')
    expect(response.headers.get('x-accel-buffering')).toBe('no')
  })

  it('流中应包含 data: 前缀的 delta 分片', async () => {
    const response = await POST(streamPost({ content: '你好' }))
    const { raw } = await readUntil(response, m => m.length > 0)

    expect(raw).toContain('data: {')
    expect(raw).toContain('"delta"')
    expect(raw).toContain('"done":false')
  })

  it('每个 delta 分片的 id 应以 msg_ 开头', async () => {
    const response = await POST(streamPost({ content: '你好' }))
    const { raw } = await readUntil(response, m => m.length > 0)

    expect(raw).toContain('"id":"msg_')
  })

  it('流末尾应包含 done:true 与 usage 三个计数字段', async () => {
    const response = await POST(streamPost({ content: 'a' }))
    const raw = await readStream(response)

    expect(raw).toContain('"done":true')
    expect(raw).toContain('"promptTokens"')
    expect(raw).toContain('"completionTokens"')
    expect(raw).toContain('"totalTokens"')
  })

  it('流末尾应包含 data: [DONE] 结束标记', async () => {
    const response = await POST(streamPost({ content: 'a' }))
    const raw = await readStream(response)

    expect(raw).toContain('data: [DONE]')
  })

  it('命中「工作流」关键词应推送工作流相关内容', async () => {
    const response = await POST(streamPost({ content: '怎么创建工作流' }))
    const { message } = await readUntil(response, m => m.includes('工作流'))

    expect(message).toContain('工作流')
  })

  it('命中「代码」关键词应推送代码相关内容', async () => {
    const response = await POST(streamPost({ content: '帮我看看代码' }))
    const { message } = await readUntil(response, m => m.includes('代码'))

    expect(message).toContain('代码')
  })

  it('命中「帮助」关键词应推送帮助内容', async () => {
    const response = await POST(streamPost({ content: 'help' }))
    const { message } = await readUntil(response, m => m.includes('7zi'))

    expect(message).toContain('7zi')
  })

  it('context.systemPrompt 存在时仍应正常返回流', async () => {
    const response = await POST(
      streamPost({ content: '你好', context: { conversationId: 'c1', systemPrompt: '你是助手' } })
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
  })

  // ---------------- 参数非法路径 ----------------
  it('content 缺失应返回 400 而非 500', async () => {
    const response = await POST(streamPost({}))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('消息内容不能为空')
  })

  it('content 为空白字符串应返回 400', async () => {
    const response = await POST(streamPost({ content: '   ' }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('消息内容不能为空')
  })

  it('content 为 null 应返回 400', async () => {
    const response = await POST(streamPost({ content: null }))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('消息内容不能为空')
  })

  it('【修复后】非法 JSON body 应返回 400 而非 500', async () => {
    const response = await POST(streamPost(undefined, 'not-json'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('【修复后】JSON 合法但不是对象（数组）也应返回 400', async () => {
    const response = await POST(streamPost(undefined, '[1,2,3]'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('【修复后】JSON null body 也应返回 400', async () => {
    const response = await POST(streamPost(undefined, 'null'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  // ---------------- 边界值 ----------------
  it('单字符 content 应返回 200 且推送至少一个 delta 分片', async () => {
    const response = await POST(streamPost({ content: 'a' }))
    const { raw, message } = await readUntil(response, m => m.length > 0)

    expect(response.status).toBe(200)
    expect(raw).toContain('"delta"')
    expect(message.length).toBeGreaterThan(0)
  })

  it('超长 content 不应产生未捕获异常', async () => {
    const response = await POST(streamPost({ content: 'a'.repeat(5000) }))

    expect(response.status).toBe(200)
  })

  it('content 含换行与特殊字符时应仍正常流式返回', async () => {
    const response = await POST(streamPost({ content: '第一行\n第二行\t"引号"' }))
    const { raw, message } = await readUntil(response, m => m.length > 0)

    expect(response.status).toBe(200)
    expect(raw).toContain('data: {')
    expect(message.length).toBeGreaterThan(0)
  })

  it('usage.promptTokens 应按 content 长度估算（Math.ceil(len/4)）', async () => {
    const response = await POST(streamPost({ content: 'abcdefgh' }))
    const raw = await readStream(response)
    const doneLine = raw
      .split('\n')
      .find(line => line.startsWith('data: {') && line.includes('"done":true'))

    expect(doneLine).toBeDefined()
    const parsed = JSON.parse(doneLine!.slice('data: '.length))
    expect(parsed.usage.promptTokens).toBe(Math.ceil(8 / 4))
    expect(parsed.usage.totalTokens).toBe(
      parsed.usage.promptTokens + parsed.usage.completionTokens
    )
  })
})
