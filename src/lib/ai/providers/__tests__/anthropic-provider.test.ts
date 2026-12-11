/**
 * T509 — AnthropicProvider 单元测试
 *
 * 真实引用生产实现 src/lib/ai/providers/AnthropicProvider.ts
 * 仅 mock 全局 fetch（外部边界）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AnthropicProvider } from '../AnthropicProvider'
import {
  ModelConfig,
  ModelCapability,
  ModelPriority,
  ModelStatus,
  TaskType,
} from '../../routing/types'
import { makeResponse, makeStream } from './helpers'

const modelConfig: ModelConfig = {
  id: 'claude-4-opus',
  name: 'Claude 4 Opus',
  provider: 'anthropic',
  model: 'claude-opus-4',
  displayName: 'Claude 4 Opus',
  capabilities: [ModelCapability.TEXT],
  maxTokens: 64000,
  contextWindow: 200000,
  inputPricePerM: 15,
  outputPricePerM: 75,
  priority: ModelPriority.HIGH,
  enabled: true,
  status: ModelStatus.AVAILABLE,
}

function makeProvider(config: Record<string, any> = {}) {
  return new AnthropicProvider(modelConfig, { apiKey: 'sk-ant-test', maxRetries: 0, ...config })
}

function okAnthropic(overrides: Record<string, any> = {}) {
  return makeResponse({
    json: {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'hello' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 200, output_tokens: 80 },
      model: 'claude-opus-4',
      ...overrides,
    },
  })
}

describe('AnthropicProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('generate 请求构造', () => {
    it('URL 为 baseURL + /v1/messages', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/messages')
    })

    it('header 含 x-api-key 与 anthropic-version', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      const [, init] = fetchMock.mock.calls[0]
      expect(init.headers['x-api-key']).toBe('sk-ant-test')
      expect(init.headers['anthropic-version']).toBe('2023-06-01')
      expect(init.headers['Content-Type']).toBe('application/json')
    })

    it('不发送 Authorization header（Anthropic 用 x-api-key）', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined()
    })

    it('请求体 system 字段独立于 messages', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'q',
        systemPrompt: 'sys',
      })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.system).toBe('sys')
      expect(body.messages).toEqual([{ role: 'user', content: 'q' }])
    })

    it('systemPrompt 缺省时 body.system 为 undefined', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'q' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.system).toBeUndefined()
    })

    it('messages 不含 system 角色（与 OpenAI provider 的差异）', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({
        taskType: TaskType.CONVERSATION,
        prompt: 'q',
        systemPrompt: 'sys',
        history: [{ role: 'user', content: 'prev' }],
      })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.messages).toEqual([
        { role: 'user', content: 'prev' },
        { role: 'user', content: 'q' },
      ])
      expect(body.messages.some((m: any) => m.role === 'system')).toBe(false)
    })

    it('请求体默认 max_tokens=4096 / temperature=0.7', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.max_tokens).toBe(4096)
      expect(body.temperature).toBe(0.7)
      expect(body.stream).toBe(false)
    })

    it('body.model 使用 API 模型名', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('claude-opus-4')
    })
  })

  describe('generate 响应解析', () => {
    it('拼接所有 text 类型 content block', async () => {
      fetchMock.mockResolvedValue(
        okAnthropic({
          content: [
            { type: 'text', text: 'part1 ' },
            { type: 'tool_use', text: 'ignored' },
            { type: 'text', text: 'part2' },
          ],
        })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.content).toBe('part1 part2')
    })

    it('stop_reason=end_turn 映射为 stop', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('stop')
    })

    it('stop_reason=max_tokens 映射为 length', async () => {
      fetchMock.mockResolvedValue(okAnthropic({ stop_reason: 'max_tokens' }))
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('length')
    })

    it('stop_reason=stop_sequence 映射为 stop', async () => {
      fetchMock.mockResolvedValue(okAnthropic({ stop_reason: 'stop_sequence' }))
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.finishReason).toBe('stop')
    })

    it('totalTokens 为 input+output 之和', async () => {
      fetchMock.mockResolvedValue(okAnthropic())
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.usage.promptTokens).toBe(200)
      expect(res.usage.completionTokens).toBe(80)
      expect(res.usage.totalTokens).toBe(280)
    })

    it('usage 缺失时为 0', async () => {
      fetchMock.mockResolvedValue(okAnthropic({ usage: undefined }))
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      expect(res.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
    })

    it('成本按输入/输出单价计算', async () => {
      fetchMock.mockResolvedValue(
        okAnthropic({ usage: { input_tokens: 1000000, output_tokens: 1000000 } })
      )
      const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      // 15 + 75 = 90 分
      expect(res.cost).toBe(90)
    })
  })

  describe('错误映射', () => {
    it('HTTP 429 抛出带上游消息的错误', async () => {
      fetchMock.mockResolvedValue(
        makeResponse({ status: 429, json: { error: { message: 'rate limit exceeded', type: 'rate_limit_error' } } })
      )
      await expect(
        makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      ).rejects.toThrow('HTTP 429: rate limit exceeded')
    })
  })

  describe('generateStreamAsync', () => {
    it('只解析 content_block_delta 事件', async () => {
      const body = makeStream([
        'data: {"type":"content_block_delta","delta":{"text":"A"}}\n',
        'data: {"type":"message_start","message":{}}\n',
        'data: {"type":"content_block_delta","delta":{"text":"B"}}\n',
      ])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'hi' })) {
        chunks.push(c)
      }
      expect(chunks.map((c) => c.delta)).toEqual(['A', 'B'])
    })

    it('遇 [DONE] 结束流', async () => {
      const body = makeStream(['data: {"type":"content_block_delta","delta":{"text":"A"}}\n', 'data: [DONE]\n'])
      fetchMock.mockResolvedValue(makeResponse({ body }))
      const chunks: any[] = []
      for await (const c of makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'hi' })) {
        chunks.push(c)
      }
      expect(chunks).toHaveLength(2)
      expect(chunks[1].done).toBe(true)
    })

    it('流式请求体带 stream=true 与 system', async () => {
      fetchMock.mockResolvedValue(makeResponse({ body: makeStream(['data: [DONE]\n']) }))
      for await (const _ of makeProvider().generateStreamAsync({
        taskType: TaskType.CONVERSATION,
        prompt: 'hi',
        systemPrompt: 's',
      })) {
        // consume
      }
      const body = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(body.stream).toBe(true)
      expect(body.system).toBe('s')
    })

    it('无 body 时抛错', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      const gen = makeProvider().generateStreamAsync({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      await expect(gen.next()).rejects.toThrow('Failed to get stream reader')
    })
  })

  describe('generateStream（同步桩）', () => {
    it('抛错提示使用 generateStreamAsync', async () => {
      const gen = makeProvider().generateStream({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
      await expect(gen.next()).rejects.toThrow(/generateStreamAsync/)
    })
  })

  describe('healthCheck', () => {
    it('POST /v1/messages 返回 ok 时为 true', async () => {
      fetchMock.mockResolvedValue(makeResponse({}))
      await expect(makeProvider().healthCheck()).resolves.toBe(true)
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('https://api.anthropic.com/v1/messages')
      expect(init.method).toBe('POST')
      expect(init.headers['x-api-key']).toBe('sk-ant-test')
    })

    it('fetch 抛异常时为 false', async () => {
      fetchMock.mockRejectedValue(new Error('net'))
      await expect(makeProvider().healthCheck()).resolves.toBe(false)
    })
  })
})
