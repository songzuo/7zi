/**
 * T509 — SiliconFlowProvider 单元测试
 *
 * 真实引用生产实现 src/lib/ai/providers/SiliconFlowProvider.ts
 * 仅 mock 全局 fetch（外部边界）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { SiliconFlowProvider } from '../SiliconFlowProvider'
import {
  ModelConfig,
  ModelCapability,
  ModelPriority,
  ModelStatus,
  TaskType,
} from '../../routing/types'
import { makeResponse, makeStream } from './helpers'

function cfg(model: string, overrides: Partial<ModelConfig> = {}): ModelConfig {
  return {
    id: `sf-${model}`,
    name: model,
    provider: 'siliconflow',
    model,
    displayName: model,
    capabilities: [ModelCapability.TEXT],
    maxTokens: 8192,
    contextWindow: 32768,
    inputPricePerM: 1,
    outputPricePerM: 2,
    priority: ModelPriority.LOW,
    enabled: true,
    status: ModelStatus.AVAILABLE,
    ...overrides,
  }
}

function okBody(model: string, overrides: Record<string, any> = {}) {
  return {
    id: 'sf-1',
    object: 'chat.completion',
    created: 3,
    model,
    choices: [{ index: 0, message: { role: 'assistant', content: 'sf hi' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
    ...overrides,
  }
}

describe('SiliconFlowProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  const makeProvider = (model: ModelConfig, config: Record<string, any> = {}) =>
    new SiliconFlowProvider(model, { apiKey: 'sf-key', maxRetries: 0, ...config })

  describe('MODEL_MAPPING / getModelId', () => {
    it('映射表包含 deepseek-chat', () => {
      expect(SiliconFlowProvider.MODEL_MAPPING['deepseek-chat']).toBe('deepseek-ai/DeepSeek-V2-Chat')
    })

    it('请求体 model 使用映射后的真实模型 ID', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-ai/DeepSeek-V2-Chat') }))
      await makeProvider(cfg('deepseek-chat')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('deepseek-ai/DeepSeek-V2-Chat')
    })

    it('qwen 系列映射正确', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('Qwen/Qwen2-72B-Instruct') }))
      await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('Qwen/Qwen2-72B-Instruct')
    })

    it('glm-4 映射为 THUDM/glm4-9b-chat', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('THUDM/glm4-9b-chat') }))
      await makeProvider(cfg('glm-4')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('THUDM/glm4-9b-chat')
    })

    it('映射表覆盖全部 11 个已知模型', () => {
      expect(Object.keys(SiliconFlowProvider.MODEL_MAPPING)).toHaveLength(11)
      expect(SiliconFlowProvider.MODEL_MAPPING['yi-34b']).toBe('01ai/Yi-34B-Chat')
      expect(SiliconFlowProvider.MODEL_MAPPING['llama-3-70b']).toBe('meta-llama/Meta-Llama-3-70B-Instruct')
    })

    it('未收录的模型原样透传', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('my-custom-model') }))
      await makeProvider(cfg('my-custom-model')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('my-custom-model')
    })
  })

  describe('generate 请求构造', () => {
    it('URL 使用默认 baseURL + /chat/completions', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('x') }))
      await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.siliconflow.cn/v1/chat/completions')
    })

    it('header 含 Bearer 授权', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('x') }))
      await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer sf-key')
    })

    it('消息顺序 system → history → user', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('x') }))
      await makeProvider(cfg('qwen-72b')).generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'q',
        systemPrompt: 's',
        history: [{ role: 'assistant', content: 'prev' }],
      })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages).toEqual([
        { role: 'system', content: 's' },
        { role: 'assistant', content: 'prev' },
        { role: 'user', content: 'q' },
      ])
    })

    it('请求体默认参数正确', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('x') }))
      await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.max_tokens).toBe(4096)
      expect(body.temperature).toBe(0.7)
      expect(body.stream).toBe(false)
    })
  })

  describe('generate 响应解析', () => {
    it('解析 content / usage / finishReason', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('sf-model') }))
      const res = await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.content).toBe('sf hi')
      expect(res.model).toBe('sf-model')
      expect(res.finishReason).toBe('stop')
      expect(res.usage).toEqual({ promptTokens: 11, completionTokens: 7, totalTokens: 18 })
    })

    it('finish_reason=length 映射为 length', async () => {
      fetchMock.mockResolvedValue(
        makeResponse({
          json: okBody('sf-model', {
            choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'length' }],
          }),
        })
      )
      const res = await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('length')
    })

    it('未知 finish_reason 兜底为 stop', async () => {
      fetchMock.mockResolvedValue(
        makeResponse({
          json: okBody('sf-model', {
            choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: '?' }],
          }),
        })
      )
      const res = await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('stop')
    })

    it('usage 缺失时为 0', async () => {
      fetchMock.mockResolvedValue(makeResponse({ json: okBody('sf-model', { usage: undefined }) }))
      const res = await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
    })
  })

  describe('calculateCost 覆盖（SiliconFlow 固定价）', () => {
    it('按 ¥1/¥2 每百万 token 且换算成分', () => {
      const p = makeProvider(cfg('qwen-72b'))
      expect(p.calculateCost(1000000, 1000000)).toBe(300)
    })

    it('零 token 返回 0', () => {
      expect(makeProvider(cfg('qwen-72b')).calculateCost(0, 0)).toBe(0)
    })

    it('小额度四舍五入为 0', () => {
      expect(makeProvider(cfg('qwen-72b')).calculateCost(1000, 1000)).toBe(0)
    })
  })

  describe('generate 使用 SiliconFlow 固定定价', () => {
    it('generate 使用 SiliconFlow 固定定价而非 model 单价', async () => {
      fetchMock.mockResolvedValue(
        makeResponse({
          json: okBody('sf-model', {
            usage: { prompt_tokens: 1000000, completion_tokens: 1000000, total_tokens: 2000000 },
          }),
        })
      )
      const res = await makeProvider(cfg('qwen-72b')).generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      // SiliconFlow 定价 ¥1/¥2 → 300 分；基类 model 单价 1/2 → 3 分
      expect(res.cost).toBe(300)
    })
  })

  describe('generateStream', () => {
    it('解析 SSE data 行 yield delta', async () => {
      const body = makeStream([
        'data: {"choices":[{"index":0,"delta":{"content":"A","role":"assistant"},"finish_reason":null}]}\n',
        'data: {"choices":[{"index":0,"delta":{"content":"B"},"finish_reason":null}]}\n',
      ])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider(cfg('qwen-72b')).generateStream({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
      })) {
        chunks.push(c)
      }
      expect(chunks.map((c) => c.delta)).toEqual(['A', 'B'])
      expect(chunks[0].done).toBe(false)
    })

    it('finish_reason 非 null 时 done=true', async () => {
      const body = makeStream([
        'data: {"choices":[{"index":0,"delta":{"content":"A"},"finish_reason":"stop"}]}\n',
      ])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider(cfg('qwen-72b')).generateStream({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
      })) {
        chunks.push(c)
      }
      expect(chunks[0].done).toBe(true)
    })

    it('遇 [DONE] 结束流', async () => {
      const body = makeStream([
        'data: {"choices":[{"index":0,"delta":{"content":"A"},"finish_reason":null}]}\n',
        'data: [DONE]\n',
        'data: {"choices":[{"index":0,"delta":{"content":"NEVER"},"finish_reason":null}]}\n',
      ])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider(cfg('qwen-72b')).generateStream({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
      })) {
        chunks.push(c)
      }
      expect(chunks).toHaveLength(1)
    })

    it('空 delta.content 不产出 chunk', async () => {
      const body = makeStream([
        'data: {"choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n',
      ])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider(cfg('qwen-72b')).generateStream({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
      })) {
        chunks.push(c)
      }
      expect(chunks).toHaveLength(0)
    })

    it('流式请求体使用映射后模型 ID 且 stream=true', async () => {
      fetchMock.mockResolvedValue(makeResponse({ body: makeStream([]) }))
      for await (const _ of makeProvider(cfg('deepseek-chat')).generateStream({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
      })) {
        // consume
      }
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.model).toBe('deepseek-ai/DeepSeek-V2-Chat')
      expect(body.stream).toBe(true)
    })

    it('无 response.body 时抛出 No response body', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      const gen = makeProvider(cfg('qwen-72b')).generateStream({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      await expect(gen.next()).rejects.toThrow('No response body')
    })
  })

  describe('healthCheck', () => {
    it('GET /models 返回 ok 时为 true', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      await expect(makeProvider(cfg('qwen-72b')).healthCheck()).resolves.toBe(true)
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.siliconflow.cn/v1/models')
    })

    it('fetch 抛异常时为 false', async () => {
      fetchMock.mockRejectedValue(new Error('net'))
      await expect(makeProvider(cfg('qwen-72b')).healthCheck()).resolves.toBe(false)
    })
  })
})
