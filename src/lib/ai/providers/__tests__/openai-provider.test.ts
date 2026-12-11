/**
 * T509 — OpenAIProvider 单元测试
 *
 * 真实引用生产实现 src/lib/ai/providers/OpenAIProvider.ts
 * 仅 mock 全局 fetch（外部边界）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { OpenAIProvider } from '../OpenAIProvider'
import {
  ModelConfig,
  ModelCapability,
  ModelPriority,
  ModelStatus,
  RouteRequest,
  TaskType,
} from '../../routing/types'
import { makeResponse, makeStream } from './helpers'

const modelConfig: ModelConfig = {
  id: 'gpt-4.5',
  name: 'GPT-4.5',
  provider: 'openai',
  model: 'gpt-4.5',
  displayName: 'GPT-4.5',
  capabilities: [ModelCapability.TEXT],
  maxTokens: 128000,
  contextWindow: 200000,
  inputPricePerM: 10,
  outputPricePerM: 30,
  priority: ModelPriority.CRITICAL,
  enabled: true,
  status: ModelStatus.AVAILABLE,
}

function makeProvider(config: Record<string, any> = {}) {
  return new OpenAIProvider(modelConfig, { apiKey: 'test-key', maxRetries: 0, ...config })
}

function okOpenAI(overrides: Record<string, any> = {}) {
  return makeResponse({
    json: {
      id: 'chatcmpl-1',
      object: 'chat.completion',
      created: 1,
      model: 'gpt-4.5',
      choices: [{ index: 0, message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      ...overrides,
    },
  })
}

describe('OpenAIProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('generate 请求构造', () => {
    it('URL 使用默认 baseURL + /chat/completions', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/chat/completions')
    })

    it('自定义 baseURL 生效', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider({ baseURL: 'https://proxy.test/v9' }).generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
      })
      expect(fetchMock.mock.calls[0][0]).toBe('https://proxy.test/v9/chat/completions')
    })

    it('header 含 Content-Type 与 Bearer 授权', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      const [, init] = fetchMock.mock.calls[0]
      expect(init.method).toBe('POST')
      expect(init.headers['Content-Type']).toBe('application/json')
      expect(init.headers.Authorization).toBe('Bearer test-key')
    })

    it('config.headers 合并进 header（可覆盖默认值）', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider({ headers: { 'X-Trace': 'abc' } }).generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
      })
      const [, init] = fetchMock.mock.calls[0]
      expect(init.headers['X-Trace']).toBe('abc')
    })

    it('请求体默认 max_tokens=4096 / temperature=0.7 / stream=false', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.model).toBe('gpt-4.5')
      expect(body.max_tokens).toBe(4096)
      expect(body.temperature).toBe(0.7)
      expect(body.stream).toBe(false)
    })

    it('请求体带 top_p（来自 request.topP）', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi', topP: 0.3 })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).top_p).toBe(0.3)
    })

    it('temperature=0 不被 ?? 兜底（保留 0）', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi', temperature: 0 })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).temperature).toBe(0)
    })

    it('maxTokens 覆盖默认值', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi', maxTokens: 128 })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).max_tokens).toBe(128)
    })

    it('消息顺序：system → history → user', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'question',
        systemPrompt: 'be nice',
        history: [
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: 'hello' },
        ],
      })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.messages).toEqual([
        { role: 'system', content: 'be nice' },
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
        { role: 'user', content: 'question' },
      ])
    })

    it('无 systemPrompt / history 时只有 user 消息', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'only' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.messages).toEqual([{ role: 'user', content: 'only' }])
    })
  })

  describe('generate 响应解析', () => {
    it('解析 content / model / usage / cost', async () => {
      fetchMock.mockResolvedValue(okOpenAI())
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.content).toBe('hello')
      expect(res.model).toBe('gpt-4.5')
      expect(res.finishReason).toBe('stop')
      expect(res.usage).toEqual({ promptTokens: 100, completionTokens: 50, totalTokens: 150 })
      // 100/1M*10 + 50/1M*30 = 0.0025 -> 0 分
      expect(res.cost).toBe(0)
      expect(res.latency).toBeGreaterThanOrEqual(0)
    })

    it('finish_reason=length 映射为 length', async () => {
      fetchMock.mockResolvedValue(
        okOpenAI({ choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'length' }] })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('length')
    })

    it('finish_reason=content_filter 映射为 content_filter', async () => {
      fetchMock.mockResolvedValue(
        okOpenAI({ choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'content_filter' }] })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('content_filter')
    })

    it('未知 finish_reason 兜底为 stop', async () => {
      fetchMock.mockResolvedValue(
        okOpenAI({ choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'weird' }] })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('stop')
    })

    it('choices 为空时 content 为空串（usage 仍取顶层 usage 字段）', async () => {
      fetchMock.mockResolvedValue(okOpenAI({ choices: [] }))
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.content).toBe('')
      expect(res.usage).toEqual({ promptTokens: 100, completionTokens: 50, totalTokens: 150 })
    })

    it('usage 缺失时全部为 0', async () => {
      fetchMock.mockResolvedValue(okOpenAI({ usage: undefined }))
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
      expect(res.cost).toBe(0)
    })

    it('大 token 量成本按分取整', async () => {
      fetchMock.mockResolvedValue(
        okOpenAI({ usage: { prompt_tokens: 1000000, completion_tokens: 1000000, total_tokens: 2000000 } })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.cost).toBe(40)
    })
  })

  describe('错误映射', () => {
    it('HTTP 401 抛出带上游消息的错误', async () => {
      fetchMock.mockResolvedValue(
        makeResponse({ status: 401, json: { error: { message: 'invalid api key', type: 'auth_error' } } })
      )
      await expect(
        makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      ).rejects.toThrow('HTTP 401: invalid api key')
    })
  })

  describe('generateStreamAsync', () => {
    it('解析 SSE data 行并 yield delta', async () => {
      const body = makeStream([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n',
        'data: {"choices":[{"delta":{"content":"lo"}}]}\n',
        'data: [DONE]\n',
      ])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'hi' })) {
        chunks.push(c)
      }
      expect(chunks.map((c) => c.delta)).toEqual(['Hel', 'lo', ''])
      expect(chunks[0].done).toBe(false)
      expect(chunks[2].done).toBe(true)
    })

    it('流式请求体 stream=true', async () => {
      fetchMock.mockResolvedValue(makeResponse({ body: makeStream(['data: [DONE]\n']) }))
      for await (const _ of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'hi' })) {
        // consume
      }
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).stream).toBe(true)
    })

    it('无 response.body 时抛出 Failed to get stream reader', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      const gen = makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      await expect(gen.next()).rejects.toThrow('Failed to get stream reader')
    })

    it('非法 JSON 行被忽略，不中断流', async () => {
      const body = makeStream(['data: not-json\n', 'data: {"choices":[{"delta":{"content":"ok"}}]}\n'])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'hi' })) {
        chunks.push(c)
      }
      expect(chunks).toHaveLength(1)
      expect(chunks[0].delta).toBe('ok')
    })
  })

  describe('generateStream（同步桩）', () => {
    it('抛错提示使用 generateStreamAsync', async () => {
      const gen = makeProvider().generateStream({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      await expect(gen.next()).rejects.toThrow(/generateStreamAsync/)
    })
  })

  describe('healthCheck', () => {
    it('GET /models 返回 ok 时为 true', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      await expect(makeProvider().healthCheck()).resolves.toBe(true)
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/models')
    })

    it('非 ok 时为 false', async () => {
      fetchMock.mockResolvedValue(makeResponse({ status: 500 }))
      await expect(makeProvider().healthCheck()).resolves.toBe(false)
    })

    it('fetch 抛异常时为 false', async () => {
      fetchMock.mockRejectedValue(new Error('network'))
      await expect(makeProvider().healthCheck()).resolves.toBe(false)
    })
  })
})
