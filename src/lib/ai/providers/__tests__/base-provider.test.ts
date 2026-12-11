/**
 * T509 — BaseProvider 单元测试
 *
 * 真实引用生产实现 src/lib/ai/providers/BaseProvider.ts
 * 仅 mock 全局 fetch（外部边界）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { BaseProvider, AIResponse, AIChunk, ProviderConfig } from '../BaseProvider'
import { ModelConfig, ModelCapability, ModelPriority, RouteRequest, TaskType, ModelStatus } from '../../routing/types'
import { makeResponse } from './helpers'

class TestProvider extends BaseProvider {
  async generate(_request: RouteRequest): Promise<AIResponse> {
    return {
      content: 'ok',
      model: this.model.model,
      finishReason: 'stop',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      cost: 0,
      latency: 0,
    }
  }

  async *generateStream(_request: RouteRequest): AsyncGenerator<AIChunk> {
    yield { content: '', delta: '', model: this.model.model, done: true }
  }

  // 暴露 protected 成员供测试断言（不改变生产行为）
  public exposeConfig(): ProviderConfig {
    return this.config
  }

  public exposeFetchWithRetry(url: string, options?: RequestInit): Promise<any> {
    return this.fetchWithRetry(url, options)
  }

  public exposeParseErrorResponse(response: any): Promise<{ message: string; type?: string }> {
    return this.parseErrorResponse(response)
  }
}

const modelConfig: ModelConfig = {
  id: 'test-model',
  name: 'Test Model',
  provider: 'openai',
  model: 'test-model-v1',
  displayName: 'Test Model',
  capabilities: [ModelCapability.TEXT, ModelCapability.STREAMING],
  maxTokens: 4096,
  contextWindow: 32000,
  inputPricePerM: 10,
  outputPricePerM: 30,
  priority: ModelPriority.NORMAL,
  enabled: true,
  status: ModelStatus.AVAILABLE,
}

describe('BaseProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  describe('构造与默认值', () => {
    it('默认 timeout=60000 / maxRetries=3', () => {
      const p = new TestProvider(modelConfig)
      expect(p.exposeConfig().timeout).toBe(60000)
      expect(p.exposeConfig().maxRetries).toBe(3)
    })

    it('显式 config 覆盖默认值', () => {
      const p = new TestProvider(modelConfig, { timeout: 1234, maxRetries: 7 })
      expect(p.exposeConfig().timeout).toBe(1234)
      expect(p.exposeConfig().maxRetries).toBe(7)
    })

    it('extra headers 保留在 config 中', () => {
      const p = new TestProvider(modelConfig, { headers: { 'X-Test': '1' } })
      expect(p.exposeConfig().headers).toEqual({ 'X-Test': '1' })
    })
  })

  describe('hasCapability / getModel', () => {
    it('包含的能力返回 true', () => {
      const p = new TestProvider(modelConfig)
      expect(p.hasCapability(ModelCapability.TEXT)).toBe(true)
      expect(p.hasCapability(ModelCapability.STREAMING)).toBe(true)
    })

    it('不包含的能力返回 false', () => {
      const p = new TestProvider(modelConfig)
      expect(p.hasCapability(ModelCapability.AUDIO)).toBe(false)
      expect(p.hasCapability(ModelCapability.IMAGE)).toBe(false)
    })

    it('getModel 返回原始 ModelConfig 引用', () => {
      const p = new TestProvider(modelConfig)
      expect(p.getModel()).toBe(modelConfig)
      expect(p.getModel().model).toBe('test-model-v1')
    })
  })

  describe('estimateTokens', () => {
    it('按 4 字符 1 token 估算并向上取整', () => {
      const p = new TestProvider(modelConfig)
      expect(p.estimateTokens('')).toBe(0)
      expect(p.estimateTokens('a')).toBe(1)
      expect(p.estimateTokens('abcd')).toBe(1)
      expect(p.estimateTokens('abcde')).toBe(2)
      expect(p.estimateTokens('x'.repeat(400))).toBe(100)
    })
  })

  describe('calculateCost', () => {
    it('按输入/输出每百万 token 单价计算并四舍五入', () => {
      const p = new TestProvider(modelConfig)
      // 1M input tokens @10 => 10，1M output @30 => 30
      expect(p.calculateCost(1000000, 1000000)).toBe(40)
    })

    it('零 token 返回 0', () => {
      const p = new TestProvider(modelConfig)
      expect(p.calculateCost(0, 0)).toBe(0)
    })

    it('小额度按分取整', () => {
      const p = new TestProvider(modelConfig)
      // 1000 tokens in (0.01) + 2000 tokens out (0.06) = 0.07 -> 0
      expect(p.calculateCost(1000, 2000)).toBe(0)
    })
  })

  describe('fetchWithRetry', () => {
    it('成功时直接返回 Response，不重试', async () => {
      const p = new TestProvider(modelConfig)
      const resp = makeResponse({ json: { ok: true } })
      fetchMock.mockResolvedValue(resp)
      const out = await p.exposeFetchWithRetry('https://example.test/x')
      expect(out).toBe(resp)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('把 options 透传给 fetch', async () => {
      const p = new TestProvider(modelConfig)
      fetchMock.mockResolvedValue(makeResponse({ json: {} }))
      await p.exposeFetchWithRetry('https://example.test/x', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const [, init] = fetchMock.mock.calls[0]
      expect(init.method).toBe('POST')
      expect(init.headers['Content-Type']).toBe('application/json')
      expect(init.body).toBe('{}')
      expect(init.signal).toBeDefined()
    })

    it('非 2xx 时按错误体消息抛出 HTTP 错误', async () => {
      vi.useFakeTimers()
      const p = new TestProvider(modelConfig, { maxRetries: 0 })
      fetchMock.mockResolvedValue(
        makeResponse({ status: 400, json: { error: { message: 'bad request', type: 'invalid_request_error' } } })
      )
      const promise = p.exposeFetchWithRetry('https://example.test/x')
      const assertion = expect(promise).rejects.toThrow('HTTP 400: bad request')
      await vi.advanceTimersByTimeAsync(10000)
      await assertion
    })

    it('maxRetries=0 被 `|| 3` 兜底成 3 —— 共 4 次 fetch（生产实现既有行为）', async () => {
      vi.useFakeTimers()
      const p = new TestProvider(modelConfig, { maxRetries: 0 })
      fetchMock.mockRejectedValue(new Error('network down'))
      const promise = p.exposeFetchWithRetry('https://example.test/x')
      const assertion = expect(promise).rejects.toThrow('network down')
      await vi.advanceTimersByTimeAsync(20000)
      await assertion
      // 已知缺陷：config.maxRetries=0 因 `this.config.maxRetries || 3` 变成 3
      expect(fetchMock).toHaveBeenCalledTimes(4)
    })

    it('失败后按指数退避重试直至成功', async () => {
      vi.useFakeTimers()
      const p = new TestProvider(modelConfig, { maxRetries: 3 })
      fetchMock
        .mockRejectedValueOnce(new Error('boom 1'))
        .mockRejectedValueOnce(new Error('boom 2'))
        .mockResolvedValue(makeResponse({ json: { ok: true } }))

      const promise = p.exposeFetchWithRetry('https://example.test/x')
      await vi.advanceTimersByTimeAsync(10000)
      const out = await promise
      expect(out).toBeTruthy()
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it('全部重试失败后抛出最后一次错误', async () => {
      vi.useFakeTimers()
      const p = new TestProvider(modelConfig, { maxRetries: 2 })
      fetchMock.mockRejectedValue(new Error('always down'))
      const promise = p.exposeFetchWithRetry('https://example.test/x')
      const assertion = expect(promise).rejects.toThrow('always down')
      await vi.advanceTimersByTimeAsync(10000)
      await assertion
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })
  })

  describe('parseErrorResponse', () => {
    it('优先取 error.message 与 error.type', async () => {
      const p = new TestProvider(modelConfig)
      const out = await p.exposeParseErrorResponse(
        makeResponse({ json: { error: { message: 'quota exceeded', type: 'rate_limit_error' } } })
      )
      expect(out.message).toBe('quota exceeded')
      expect(out.type).toBe('rate_limit_error')
    })

    it('没有 error 字段时回退到顶层 message', async () => {
      const p = new TestProvider(modelConfig)
      const out = await p.exposeParseErrorResponse(makeResponse({ json: { message: 'top level' } }))
      expect(out.message).toBe('top level')
      expect(out.type).toBeUndefined()
    })

    it('非 JSON 响应回退到 statusText', async () => {
      const p = new TestProvider(modelConfig)
      const out = await p.exposeParseErrorResponse(
        makeResponse({ status: 502, statusText: 'Bad Gateway', text: 'oops' })
      )
      expect(out.message).toBe('Bad Gateway')
    })

    it('非 JSON 且无 statusText 时返回 Unknown error', async () => {
      const p = new TestProvider(modelConfig)
      const out = await p.exposeParseErrorResponse(makeResponse({ status: 500, statusText: '', text: 'oops' }))
      expect(out.message).toBe('Unknown error')
    })
  })

  describe('healthCheck', () => {
    it('基类实现恒返回 true', async () => {
      const p = new TestProvider(modelConfig)
      await expect(p.healthCheck()).resolves.toBe(true)
    })
  })

  describe('抽象契约', () => {
    it('子类必须实现 generate / generateStream', async () => {
      const p = new TestProvider(modelConfig)
      const req: RouteRequest = { taskType: TaskType.CONVERSATION, prompt: 'hi' }
      const res = await p.generate(req)
      expect(res.content).toBe('ok')
      const chunks: AIChunk[] = []
      for await (const c of p.generateStream(req)) chunks.push(c)
      expect(chunks).toHaveLength(1)
      expect(chunks[0].done).toBe(true)
    })
  })
})
