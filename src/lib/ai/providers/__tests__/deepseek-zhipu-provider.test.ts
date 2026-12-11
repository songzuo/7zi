/**
 * T509 — DeepSeekProvider / ZhipuProvider 单元测试
 *
 * 两者都是 OpenAI 兼容格式，共用同一套断言逻辑，但**分别实例化真实生产类**。
 * 仅 mock 全局 fetch（外部边界）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DeepSeekProvider } from '../DeepSeekProvider'
import { ZhipuProvider } from '../ZhipuProvider'
import {
  ModelConfig,
  ModelCapability,
  ModelPriority,
  ModelStatus,
  TaskType,
} from '../../routing/types'
import { makeResponse } from './helpers'

const deepseekConfig: ModelConfig = {
  id: 'deepseek-chat',
  name: 'DeepSeek Chat',
  provider: 'deepseek',
  model: 'deepseek-chat',
  displayName: 'DeepSeek Chat',
  capabilities: [ModelCapability.TEXT, ModelCapability.CODE],
  maxTokens: 8192,
  contextWindow: 64000,
  inputPricePerM: 0.07,
  outputPricePerM: 0.29,
  priority: ModelPriority.LOW,
  enabled: true,
  status: ModelStatus.AVAILABLE,
}

const zhipuConfig: ModelConfig = {
  id: 'glm-4',
  name: 'GLM-4',
  provider: 'zhipu',
  model: 'glm-4',
  displayName: 'GLM-4',
  capabilities: [ModelCapability.TEXT],
  maxTokens: 8192,
  contextWindow: 128000,
  inputPricePerM: 0.1,
  outputPricePerM: 0.1,
  priority: ModelPriority.LOW,
  enabled: true,
  status: ModelStatus.AVAILABLE,
}

function okBody(model: string, overrides: Record<string, any> = {}) {
  return {
    id: 'chatcmpl-x',
    object: 'chat.completion',
    created: 2,
    model,
    choices: [{ index: 0, message: { role: 'assistant', content: 'hi there' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 },
    ...overrides,
  }
}

describe('DeepSeekProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  const makeProvider = (config: Record<string, any> = {}) =>
    new DeepSeekProvider(deepseekConfig, { apiKey: 'ds-key', maxRetries: 0, ...config })

  it('URL 使用默认 baseURL + /chat/completions', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-chat') }))
    await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.deepseek.com/v1/chat/completions')
  })

  it('自定义 baseURL 生效', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-chat') }))
    await makeProvider({ baseURL: 'https://ds.test/v2' }).generate({
      taskType: TaskType.CONVERSATION,
      prompt: 'hi',
    })
    expect(fetchMock.mock.calls[0][0]).toBe('https://ds.test/v2/chat/completions')
  })

  it('header 含 Bearer 授权', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-chat') }))
    await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers.Authorization).toBe('Bearer ds-key')
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('请求体默认参数正确', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-chat') }))
    await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.model).toBe('deepseek-chat')
    expect(body.max_tokens).toBe(4096)
    expect(body.temperature).toBe(0.7)
    expect(body.stream).toBe(false)
  })

  it('消息顺序 system → history → user', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-chat') }))
    await makeProvider().generate({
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

  it('解析 content / usage / finishReason', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-chat') }))
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.content).toBe('hi there')
    expect(res.model).toBe('deepseek-chat')
    expect(res.finishReason).toBe('stop')
    expect(res.usage).toEqual({ promptTokens: 30, completionTokens: 12, totalTokens: 42 })
  })

  it('finish_reason=length 映射为 length', async () => {
    fetchMock.mockResolvedValue(
      makeResponse({
        json: okBody('deepseek-chat', {
          choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'length' }],
        }),
      })
    )
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.finishReason).toBe('length')
  })

  it('未知 finish_reason 兜底为 stop', async () => {
    fetchMock.mockResolvedValue(
      makeResponse({
        json: okBody('deepseek-chat', {
          choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'zzz' }],
        }),
      })
    )
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.finishReason).toBe('stop')
  })

  it('usage 缺失时为 0', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('deepseek-chat', { usage: undefined }) }))
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
  })

  it('成本按单价计算', async () => {
    fetchMock.mockResolvedValue(
      makeResponse({
        json: okBody('deepseek-chat', {
          usage: { prompt_tokens: 1000000, completion_tokens: 1000000, total_tokens: 2000000 },
        }),
      })
    )
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    // 0.07 + 0.29 = 0.36 -> 0
    expect(res.cost).toBe(0)
  })

  it('HTTP 错误抛出带消息异常', async () => {
    fetchMock.mockResolvedValue(
      makeResponse({ status: 401, json: { error: { message: 'bad key' } } })
    )
    await expect(
      makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    ).rejects.toThrow('HTTP 401: bad key')
  })

  it('generateStream 抛错提示用 generateStreamAsync', async () => {
    const gen = makeProvider().generateStream({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    await expect(gen.next()).rejects.toThrow(/generateStreamAsync/)
  })
})

describe('ZhipuProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  const makeProvider = (config: Record<string, any> = {}) =>
    new ZhipuProvider(zhipuConfig, { apiKey: 'glm-key', maxRetries: 0, ...config })

  it('URL 使用智谱默认 baseURL + /chat/completions', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('glm-4') }))
    await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://open.bigmodel.cn/api/paas/v4/chat/completions')
  })

  it('header 含 Bearer 授权', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('glm-4') }))
    await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer glm-key')
  })

  it('请求体默认参数正确', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('glm-4') }))
    await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.model).toBe('glm-4')
    expect(body.max_tokens).toBe(4096)
    expect(body.temperature).toBe(0.7)
    expect(body.stream).toBe(false)
  })

  it('消息顺序 system → history → user', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('glm-4') }))
    await makeProvider().generate({
      taskType: TaskType.CONVERSATION,
      prompt: 'q',
      systemPrompt: 's',
      history: [{ role: 'user', content: 'prev' }],
    })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages).toEqual([
      { role: 'system', content: 's' },
      { role: 'user', content: 'prev' },
      { role: 'user', content: 'q' },
    ])
  })

  it('解析 content / usage / finishReason', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('glm-4') }))
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.content).toBe('hi there')
    expect(res.model).toBe('glm-4')
    expect(res.finishReason).toBe('stop')
    expect(res.usage).toEqual({ promptTokens: 30, completionTokens: 12, totalTokens: 42 })
  })

  it('finish_reason=length 映射为 length', async () => {
    fetchMock.mockResolvedValue(
      makeResponse({
        json: okBody('glm-4', {
          choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'length' }],
        }),
      })
    )
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.finishReason).toBe('length')
  })

  it('未知 finish_reason 兜底为 stop', async () => {
    fetchMock.mockResolvedValue(
      makeResponse({
        json: okBody('glm-4', {
          choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'other' }],
        }),
      })
    )
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.finishReason).toBe('stop')
  })

  it('usage 缺失时为 0', async () => {
    fetchMock.mockResolvedValue(makeResponse({ json: okBody('glm-4', { usage: undefined }) }))
    const res = await makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(res.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
  })

  it('HTTP 错误抛出带消息异常', async () => {
    fetchMock.mockResolvedValue(makeResponse({ status: 500, json: { message: 'internal' } }))
    await expect(
      makeProvider().generate({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    ).rejects.toThrow('HTTP 500: internal')
  })

  it('generateStream 抛错提示用 generateStreamAsync', async () => {
    const gen = makeProvider().generateStream({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    await expect(gen.next()).rejects.toThrow(/generateStreamAsync/)
  })
})
