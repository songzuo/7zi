/**
 * T509 — GeminiProvider 单元测试
 *
 * 真实引用生产实现 src/lib/ai/providers/GeminiProvider.ts
 * 仅 mock 全局 fetch（外部边界）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { GeminiProvider } from '../GeminiProvider'
import {
  ModelConfig,
  ModelCapability,
  ModelPriority,
  ModelStatus,
  TaskType,
} from '../../routing/types'
import { makeResponse, makeStream } from './helpers'

const modelConfig: ModelConfig = {
  id: 'gemini-2-pro',
  name: 'Gemini 2 Pro',
  provider: 'google',
  model: 'gemini-2.0-pro',
  displayName: 'Gemini 2 Pro',
  capabilities: [ModelCapability.TEXT, ModelCapability.MULTIMODAL],
  maxTokens: 8192,
  contextWindow: 1000000,
  inputPricePerM: 1.25,
  outputPricePerM: 5,
  priority: ModelPriority.NORMAL,
  enabled: true,
  status: ModelStatus.AVAILABLE,
}

function makeProvider(config: Record<string, any> = {}) {
  return new GeminiProvider(modelConfig, { apiKey: 'g-key', maxRetries: 0, ...config })
}

function okGemini(overrides: Record<string, any> = {}) {
  return makeResponse({
    json: {
      candidates: [
        {
          content: { parts: [{ text: 'hello' }], role: 'model' },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, totalTokenCount: 30 },
      modelVersion: 'gemini-2.0-pro',
      ...overrides,
    },
  })
}

describe('GeminiProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('generate 请求构造', () => {
    it('URL 形如 /models/{model}:generateContent?key={apiKey}', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-pro:generateContent?key=g-key'
      )
    })

    it('header 只有 Content-Type（无 Authorization）', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      const [, init] = fetchMock.mock.calls[0]
      expect(init.headers['Content-Type']).toBe('application/json')
      expect(init.headers.Authorization).toBeUndefined()
    })

    it('请求体用 contents 数组（不是 messages）', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }])
      expect(body.messages).toBeUndefined()
    })

    it('assistant 历史消息 role 映射为 model', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'q',
        history: [
          { role: 'user', content: 'u1' },
          { role: 'assistant', content: 'a1' },
        ],
      })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.contents[0]).toEqual({ role: 'user', parts: [{ text: 'u1' }] })
      expect(body.contents[1]).toEqual({ role: 'model', parts: [{ text: 'a1' }] })
    })

    it('systemPrompt 转成 systemInstruction.parts', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'q',
        systemPrompt: 'be brief',
      })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.systemInstruction).toEqual({ parts: [{ text: 'be brief' }] })
    })

    it('无 systemPrompt 时 systemInstruction 为 undefined', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.systemInstruction).toBeUndefined()
    })

    it('generationConfig 默认 maxOutputTokens=8192 / temperature=0.7', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.generationConfig.maxOutputTokens).toBe(8192)
      expect(body.generationConfig.temperature).toBe(0.7)
    })

    it('maxTokens 覆盖 maxOutputTokens，topP 透传', async () => {
      fetchMock.mockResolvedValue(okGemini())
      await makeProvider().generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'q',
        maxTokens: 512,
        topP: 0.9,
      })
      const gc = JSON.parse(fetchMock.mock.calls[0][1].body).generationConfig
      expect(gc.maxOutputTokens).toBe(512)
      expect(gc.topP).toBe(0.9)
    })
  })

  describe('generate 响应解析', () => {
    it('拼接 candidates[0].content.parts 的 text', async () => {
      fetchMock.mockResolvedValue(
        okGemini({
          candidates: [
            { content: { parts: [{ text: 'a' }, { text: 'b' }], role: 'model' }, finishReason: 'STOP', index: 0 },
          ],
        })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.content).toBe('ab')
    })

    it('model 取本地 model.model（不是 modelVersion）', async () => {
      fetchMock.mockResolvedValue(okGemini())
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.model).toBe('gemini-2.0-pro')
    })

    it('finishReason=STOP 映射为 stop', async () => {
      fetchMock.mockResolvedValue(okGemini())
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.finishReason).toBe('stop')
    })

    it('finishReason=MAX_TOKENS 映射为 length', async () => {
      fetchMock.mockResolvedValue(
        okGemini({
          candidates: [
            { content: { parts: [{ text: 'x' }], role: 'model' }, finishReason: 'MAX_TOKENS', index: 0 },
          ],
        })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.finishReason).toBe('length')
    })

    it('finishReason=SAFETY 映射为 content_filter', async () => {
      fetchMock.mockResolvedValue(
        okGemini({
          candidates: [
            { content: { parts: [{ text: 'x' }], role: 'model' }, finishReason: 'SAFETY', index: 0 },
          ],
        })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.finishReason).toBe('content_filter')
    })

    it('未知 finishReason 兜底为 stop', async () => {
      fetchMock.mockResolvedValue(
        okGemini({
          candidates: [
            { content: { parts: [{ text: 'x' }], role: 'model' }, finishReason: 'OTHER', index: 0 },
          ],
        })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.finishReason).toBe('stop')
    })

    it('usageMetadata 映射到 usage', async () => {
      fetchMock.mockResolvedValue(okGemini())
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.usage).toEqual({ promptTokens: 10, completionTokens: 20, totalTokens: 30 })
    })

    it('usageMetadata 缺失时为 0', async () => {
      fetchMock.mockResolvedValue(okGemini({ usageMetadata: undefined }))
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
    })

    it('candidates 为空时 content 为空串', async () => {
      fetchMock.mockResolvedValue(okGemini({ candidates: [] }))
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      expect(res.content).toBe('')
    })

    it('成本按输入/输出单价计算', async () => {
      fetchMock.mockResolvedValue(
        okGemini({
          usageMetadata: { promptTokenCount: 1000000, candidatesTokenCount: 1000000, totalTokenCount: 2000000 },
        })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      // 1.25 + 5 = 6.25 -> 6
      expect(res.cost).toBe(6)
    })
  })

  describe('错误映射', () => {
    it('HTTP 404 抛出带上游消息的错误', async () => {
      fetchMock.mockResolvedValue(
        makeResponse({ status: 404, json: { error: { message: 'model not found', type: 'not_found' } } })
      )
      await expect(
        makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      ).rejects.toThrow('HTTP 404: model not found')
    })
  })

  describe('generateStreamAsync', () => {
    it('解析每行 JSON 并 yield parts[0].text', async () => {
      const body = makeStream([
        '{"candidates":[{"content":{"parts":[{"text":"X"}]}}]}\n',
        '{"candidates":[{"content":{"parts":[{"text":"Y"}]}}]}\n',
      ])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'q' })) {
        chunks.push(c)
      }
      expect(chunks.map((c) => c.delta)).toEqual(['X', 'Y'])
    })

    it('流式 URL 使用 streamGenerateContent', async () => {
      fetchMock.mockResolvedValue(makeResponse({ body: makeStream([]) }))
      for await (const _ of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'q' })) {
        // consume
      }
      expect(fetchMock.mock.calls[0][0]).toContain(':streamGenerateContent?key=g-key')
    })

    it('非法 JSON 行被忽略', async () => {
      const body = makeStream(['not-json\n', '{"candidates":[{"content":{"parts":[{"text":"Z"}]}}]}\n'])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'q' })) {
        chunks.push(c)
      }
      expect(chunks).toHaveLength(1)
      expect(chunks[0].delta).toBe('Z')
    })

    it('无 body 时抛错', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      const gen = makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      await expect(gen.next()).rejects.toThrow('Failed to get stream reader')
    })
  })

  describe('generateStream（同步桩）', () => {
    it('抛错提示使用 generateStreamAsync', async () => {
      const gen = makeProvider().generateStream({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      await expect(gen.next()).rejects.toThrow(/generateStreamAsync/)
    })
  })

  describe('healthCheck', () => {
    it('GET /models?key= 返回 ok 时为 true', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      await expect(makeProvider().healthCheck()).resolves.toBe(true)
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models?key=g-key'
      )
    })

    it('fetch 抛异常时为 false', async () => {
      fetchMock.mockRejectedValue(new Error('net'))
      await expect(makeProvider().healthCheck()).resolves.toBe(false)
    })
  })
})
