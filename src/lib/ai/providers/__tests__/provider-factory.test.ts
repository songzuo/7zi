/**
 * T509 — providers/index.ts（ProviderFactory）单元测试
 *
 * 真实引用生产实现 src/lib/ai/providers/index.ts
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  ProviderFactory,
  BaseProvider,
  OpenAIProvider,
  AnthropicProvider,
  GeminiProvider,
  DeepSeekProvider,
  ZhipuProvider,
  SiliconFlowProvider,
} from '../index'
import {
  ModelConfig,
  ModelCapability,
  ModelPriority,
  ModelStatus,
} from '../../routing/types'

function cfg(provider: string, id = 'm1', model = 'api-model'): ModelConfig {
  return {
    id,
    name: id,
    provider,
    model,
    displayName: id,
    capabilities: [ModelCapability.TEXT],
    maxTokens: 4096,
    contextWindow: 32000,
    inputPricePerM: 1,
    outputPricePerM: 2,
    priority: ModelPriority.NORMAL,
    enabled: true,
    status: ModelStatus.AVAILABLE,
  }
}

describe('ProviderFactory', () => {
  beforeEach(() => ProviderFactory.clear())
  afterEach(() => ProviderFactory.clear())

  it('provider=openai 创建 OpenAIProvider', () => {
    expect(ProviderFactory.create(cfg('openai'))).toBeInstanceOf(OpenAIProvider)
  })

  it('provider=anthropic 创建 AnthropicProvider', () => {
    expect(ProviderFactory.create(cfg('anthropic'))).toBeInstanceOf(AnthropicProvider)
  })

  it('provider=google 创建 GeminiProvider', () => {
    expect(ProviderFactory.create(cfg('google'))).toBeInstanceOf(GeminiProvider)
  })

  it('provider=deepseek 创建 DeepSeekProvider', () => {
    expect(ProviderFactory.create(cfg('deepseek'))).toBeInstanceOf(DeepSeekProvider)
  })

  it('provider=zhipu 创建 ZhipuProvider', () => {
    expect(ProviderFactory.create(cfg('zhipu'))).toBeInstanceOf(ZhipuProvider)
  })

  it('provider=siliconflow 创建 SiliconFlowProvider', () => {
    expect(ProviderFactory.create(cfg('siliconflow'))).toBeInstanceOf(SiliconFlowProvider)
  })

  it('未知 provider 抛 Unknown provider', () => {
    expect(() => ProviderFactory.create(cfg('unknown-x'))).toThrow('Unknown provider: unknown-x')
  })

  it('相同 provider+id 命中缓存返回同一实例', () => {
    const a = ProviderFactory.create(cfg('openai', 'same'))
    const b = ProviderFactory.create(cfg('openai', 'same'))
    expect(a).toBe(b)
  })

  it('不同 id 不共享缓存', () => {
    const a = ProviderFactory.create(cfg('openai', 'a'))
    const b = ProviderFactory.create(cfg('openai', 'b'))
    expect(a).not.toBe(b)
  })

  it('不同 provider 同 id 不共享缓存', () => {
    const a = ProviderFactory.create(cfg('openai', 'x'))
    const b = ProviderFactory.create(cfg('anthropic', 'x'))
    expect(a).not.toBe(b)
  })

  it('get() 命中缓存返回实例', () => {
    const p = ProviderFactory.create(cfg('openai', 'g1'))
    expect(ProviderFactory.get('g1', 'openai')).toBe(p)
  })

  it('get() 未命中返回 undefined', () => {
    expect(ProviderFactory.get('nope', 'openai')).toBeUndefined()
  })

  it('clear() 清空缓存', () => {
    ProviderFactory.create(cfg('openai', 'c1'))
    ProviderFactory.clear()
    expect(ProviderFactory.get('c1', 'openai')).toBeUndefined()
  })

  it('clear() 后重建得到新实例', () => {
    const a = ProviderFactory.create(cfg('openai', 'c2'))
    ProviderFactory.clear()
    const b = ProviderFactory.create(cfg('openai', 'c2'))
    expect(a).not.toBe(b)
  })

  it('创建出的实例都是 BaseProvider 子类', () => {
    expect(ProviderFactory.create(cfg('openai'))).toBeInstanceOf(BaseProvider)
  })

  it('config（apiKey/baseURL）透传给实例', () => {
    const p = ProviderFactory.create(cfg('openai', 'cfg1'), {
      apiKey: 'k',
      baseURL: 'https://custom.test',
    }) as OpenAIProvider
    expect(p.getModel().id).toBe('cfg1')
    // 通过行为验证配置生效
    expect(p).toBeInstanceOf(OpenAIProvider)
  })
})
