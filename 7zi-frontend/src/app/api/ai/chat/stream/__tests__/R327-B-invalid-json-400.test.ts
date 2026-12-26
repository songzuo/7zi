/**
 * R327-B 契约测试 —— POST /api/ai/chat/stream 的请求体解析守卫
 *
 * 背景：src/app/api/ai/chat/stream/route.ts 原先直接 `await request.json()`，
 * 本轮收敛到公共 helper `readJsonBody`（@/app/api/_lib/read-json-body，只读不改）。
 *
 * 收敛后的对外契约（与改造前逐条一致）：
 * - 非法 JSON（语法错误 / 空 body）→ 400 { error: '请求体格式错误' }（helper reason = invalid-json）
 * - JSON 合法但不是对象（null / 数组 / 标量）→ 400 { error: '请求体格式错误' }（helper reason = invalid-body）
 * - 成功路径：200 + Content-Type: text/event-stream，SSE 分片 / done / [DONE] 语义不变
 * - content 缺失 → 400 { error: '消息内容不能为空' }（不回归）
 *
 * Mock 策略：不 mock 任何模块（响应生成是纯函数），直接用 NextRequest 构造。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { POST } from '../route'

/** 构造原始 body（可传非法 JSON 文本） */
function rawPost(raw: string) {
  return new NextRequest('http://localhost:3000/api/ai/chat/stream', {
    method: 'POST',
    body: raw,
  })
}

/** 构造合法 JSON body */
function jsonPost(body: unknown) {
  return new NextRequest('http://localhost:3000/api/ai/chat/stream', {
    method: 'POST',
    body: JSON.stringify(body),
  })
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

describe('R327-B: POST /api/ai/chat/stream 请求体解析守卫', () => {
  // ---------------- 非法 JSON → 400 ----------------
  it('非法 JSON（语法错误）应返回 400 且文案为「请求体格式错误」', async () => {
    const response = await POST(rawPost('not-json'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('非法 JSON（截断的对象字面量）应返回 400', async () => {
    const response = await POST(rawPost('{"content": "hi"'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('空 body 应返回 400 且文案为「请求体格式错误」', async () => {
    const response = await POST(rawPost(''))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('空白 body（仅换行）应返回 400', async () => {
    const response = await POST(rawPost('   \n  '))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  // ---------------- null / 非对象 → 400 ----------------
  it('JSON null body 应返回 400 且文案为「请求体格式错误」', async () => {
    const response = await POST(rawPost('null'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('JSON 数组 body 应返回 400 且文案为「请求体格式错误」', async () => {
    const response = await POST(rawPost('[1,2,3]'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('JSON 标量 body（字符串）应返回 400 且文案为「请求体格式错误」', async () => {
    const response = await POST(rawPost('"hello"'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  it('JSON 标量 body（数字）应返回 400 且文案为「请求体格式错误」', async () => {
    const response = await POST(rawPost('123'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('请求体格式错误')
  })

  // ---------------- 成功路径不回归 ----------------
  it('合法 body 应返回 200 且 content-type 为 text/event-stream', async () => {
    const response = await POST(jsonPost({ content: '你好' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
  })

  it('成功路径的 SSE headers 不变（no-cache / keep-alive / X-Accel-Buffering）', async () => {
    const response = await POST(jsonPost({ content: '你好' }))

    expect(response.headers.get('cache-control')).toBe('no-cache')
    expect(response.headers.get('connection')).toBe('keep-alive')
    expect(response.headers.get('x-accel-buffering')).toBe('no')
  })

  it('成功路径的 SSE 流语义不变（delta / done:true / [DONE]）', async () => {
    const response = await POST(jsonPost({ content: 'a' }))
    const raw = await readStream(response)

    expect(raw).toContain('"delta"')
    expect(raw).toContain('"done":true')
    expect(raw).toContain('data: [DONE]')
  })

  it('content 缺失仍返回 400「消息内容不能为空」（不回归）', async () => {
    const response = await POST(jsonPost({}))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('消息内容不能为空')
  })
})
