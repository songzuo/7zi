/**
 * T509 — src/lib/ai/fallback.ts 单元测试
 *
 * 真实引用生产实现 src/lib/ai/fallback.ts
 * （依赖的 ./models、./rate-limiter 也是真实实现，未 mock）
 * 时间相关一律用 vitest fake timers。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  FallbackManager,
  fallbackManager,
  getFallbackChain,
  selectFallback,
} from '../../fallback'
import { globalRateLimiter } from '../../rate-limiter'
import { getEnabledModels, getModelById } from '../../models'
import { TaskType } from '../../types'
import type { AIModel } from '../../types'

function req(overrides: Record<string, any> = {}) {
  return { taskType: TaskType.CONVERSATION, prompt: 'hi', ...overrides }
}

describe('FallbackManager', () => {
  let fm: FallbackManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    fm = new FallbackManager()
    globalRateLimiter.reset()
  })

  afterEach(() => {
    vi.useRealTimers()
    globalRateLimiter.reset()
  })

  describe('getFallbackChain', () => {
    it('已知主模型排在链首', () => {
      const chain = fm.getFallbackChain('gpt-4.5')
      expect(chain[0].id).toBe('gpt-4.5')
    })

    it('未知主模型返回全部启用模型（按优先级排序）', () => {
      const chain = fm.getFallbackChain('does-not-exist')
      const enabled = getEnabledModels()
      expect(chain.length).toBe(enabled.length)
      expect(chain[0].id).toBe(enabled[0].id)
    })

    it('备用模型（isFallback）排在非备用模型之后', () => {
      const chain = fm.getFallbackChain('gpt-4.5')
      const firstFallbackIdx = chain.findIndex((m) => m.isFallback)
      const lastNormalIdx = chain.map((m) => m.isFallback).lastIndexOf(false)
      expect(firstFallbackIdx).toBeGreaterThan(lastNormalIdx)
    })

    it('主模型不重复出现', () => {
      const chain = fm.getFallbackChain('gpt-4.5')
      expect(chain.filter((m) => m.id === 'gpt-4.5')).toHaveLength(1)
    })

    it('链中不含未启用的模型', () => {
      const chain = fm.getFallbackChain('gpt-4.5')
      const enabledIds = new Set(getEnabledModels().map((m) => m.id))
      chain.forEach((m) => expect(enabledIds.has(m.id)).toBe(true))
    })
  })

  describe('selectFallback', () => {
    it('无 preferredProvider 时返回链首可用模型', () => {
      const m = fm.selectFallback(req(), new Set())
      expect(m).not.toBeNull()
      expect(m!.id).toBe('gpt-4.5')
    })

    it('跳过已尝试过的模型', () => {
      const m = fm.selectFallback(req({ preferredProvider: 'gpt-4.5' }), new Set(['gpt-4.5']))
      expect(m!.id).not.toBe('gpt-4.5')
    })

    it('已尝试集合覆盖全部模型时返回 null', () => {
      const all = new Set(getEnabledModels().map((m) => m.id))
      expect(fm.selectFallback(req(), all)).toBeNull()
    })

    it('预算过低时跳过昂贵模型（估算成本 = inputPricePerM * 10）', () => {
      // gpt-4.5 inputPricePerM=10 → 估算成本 100 > 预算 1 → 跳过
      const m = fm.selectFallback(req({ budget: 1 }), new Set())
      expect(m).not.toBeNull()
      expect(m!.id).not.toBe('gpt-4.5')
      expect(m!.id).not.toBe('claude-4-opus')
    })

    it('预算为 0 时仍可选择零单价模型', () => {
      // gemini-2-flash / glm-4-flash 的 inputPricePerM=0 → 估算成本 0 <= 0
      const m = fm.selectFallback(req({ budget: 0 }), new Set())
      expect(m).not.toBeNull()
      expect(m!.inputPricePerM).toBe(0)
    })

    it('预算充足时可选择模型', () => {
      const m = fm.selectFallback(req({ budget: 1000 }), new Set())
      expect(m).not.toBeNull()
    })

    it('被限流的模型被跳过', () => {
      const limiter = globalRateLimiter
      // 把第一个模型打到 RPM 上限
      const target = getModelById('gpt-4.5')!
      for (let i = 0; i < 60; i++) limiter.check(target.id, 1)
      const m = fm.selectFallback(req(), new Set())
      expect(m).not.toBeNull()
      expect(m!.id).not.toBe('gpt-4.5')
    })
  })

  describe('recordSuccess / recordFailure 与状态', () => {
    it('recordSuccess 后状态可用且 errorCount=0', () => {
      fm.recordFailure('gpt-4.5', new Error('x'))
      fm.recordSuccess('gpt-4.5')
      const s = fm.getModelStatus('gpt-4.5')!
      expect(s.isAvailable).toBe(true)
      expect(s.errorCount).toBe(0)
    })

    it('recordFailure 累加 errorCount', () => {
      fm.recordFailure('gpt-4.5', new Error('x'))
      fm.recordFailure('gpt-4.5', new Error('x'))
      expect(fm.getModelStatus('gpt-4.5')!.errorCount).toBe(2)
    })

    it('达到 errorThreshold 后 isAvailable=false', () => {
      const small = new FallbackManager({ errorThreshold: 2 })
      small.recordFailure('gpt-4.5', new Error('x'))
      small.recordFailure('gpt-4.5', new Error('x'))
      expect(small.getModelStatus('gpt-4.5')!.isAvailable).toBe(false)
    })

    it('getAllModelStatuses 返回全部记录', () => {
      fm.recordFailure('a', new Error('x'))
      fm.recordFailure('b', new Error('x'))
      expect(fm.getAllModelStatuses().length).toBe(2)
    })

    it('未记录过的模型 getModelStatus 返回 undefined', () => {
      expect(fm.getModelStatus('never-seen')).toBeUndefined()
    })
  })

  describe('熔断器', () => {
    it('连续失败达到阈值后模型被熔断跳过', () => {
      const breaker = new FallbackManager({ errorThreshold: 2, recoveryTimeMs: 60000 })
      breaker.recordFailure('gpt-4.5', new Error('x'))
      breaker.recordFailure('gpt-4.5', new Error('x'))
      const m = breaker.selectFallback(req(), new Set())
      expect(m).not.toBeNull()
      expect(m!.id).not.toBe('gpt-4.5')
    })

    it('熔断后经过 recoveryTimeMs 恢复可选', () => {
      const breaker = new FallbackManager({ errorThreshold: 1, recoveryTimeMs: 1000 })
      breaker.recordFailure('gpt-4.5', new Error('x'))
      expect(breaker.selectFallback(req(), new Set())!.id).not.toBe('gpt-4.5')
      vi.advanceTimersByTime(1500)
      expect(breaker.selectFallback(req(), new Set())!.id).toBe('gpt-4.5')
    })

    it('resetModel 清除熔断与错误计数', () => {
      const breaker = new FallbackManager({ errorThreshold: 1 })
      breaker.recordFailure('gpt-4.5', new Error('x'))
      breaker.resetModel('gpt-4.5')
      expect(breaker.getModelStatus('gpt-4.5')!.isAvailable).toBe(true)
      expect(breaker.getModelStatus('gpt-4.5')!.errorCount).toBe(0)
    })

    it('resetModel 对未知模型不报错', () => {
      expect(() => fm.resetModel('never-seen')).not.toThrow()
    })

    it('模型注册表包含预期 provider（sanity）', () => {
      expect(getModelById('gpt-4.5')!.provider).toBe('openai')
    })

    it('reset 清除全部模型状态', () => {
      fm.recordFailure('gpt-4.5', new Error('x'))
      fm.reset()
      expect(fm.getAllModelStatuses()).toHaveLength(0)
    })
  })

  describe('executeWithFallback', () => {
    it('首次成功即返回，retries=0', async () => {
      const exec = vi.fn().mockResolvedValue('ok')
      const out = await fm.executeWithFallback(req(), exec, 'gpt-4.5')
      expect(out.result).toBe('ok')
      expect(out.retries).toBe(0)
      expect(out.model.id).toBe('gpt-4.5')
      expect(exec).toHaveBeenCalledTimes(1)
    })

    it('失败后切换到下一个模型成功，retries=1', async () => {
      const exec = vi
        .fn()
        .mockRejectedValueOnce(new Error('primary down'))
        .mockResolvedValueOnce('recovered')
      const promise = fm.executeWithFallback(req(), exec, 'gpt-4.5')
      await vi.advanceTimersByTimeAsync(5000)
      const out = await promise
      expect(out.result).toBe('recovered')
      expect(out.retries).toBe(1)
      expect(out.model.id).not.toBe('gpt-4.5')
    })

    it('超过 maxRetries 后抛出原始错误', async () => {
      const manager = new FallbackManager({ maxRetries: 2 })
      const exec = vi.fn().mockRejectedValue(new Error('all down'))
      const promise = manager.executeWithFallback(req(), exec, 'gpt-4.5')
      const assertion = expect(promise).rejects.toThrow('all down')
      await vi.advanceTimersByTimeAsync(10000)
      await assertion
      expect(exec.mock.calls.length).toBe(2)
    })

    it('成功时记录模型成功状态', async () => {
      const exec = vi.fn().mockResolvedValue('ok')
      await fm.executeWithFallback(req(), exec, 'gpt-4.5')
      expect(fm.getModelStatus('gpt-4.5')!.isAvailable).toBe(true)
    })

    it('失败时记录模型失败状态', async () => {
      const manager = new FallbackManager({ maxRetries: 1 })
      const exec = vi.fn().mockRejectedValue(new Error('down'))
      const promise = manager.executeWithFallback(req(), exec, 'gpt-4.5')
      const assertion = expect(promise).rejects.toThrow('down')
      await vi.advanceTimersByTimeAsync(5000)
      await assertion
      expect(manager.getModelStatus('gpt-4.5')!.errorCount).toBeGreaterThan(0)
    })

    it('无可用模型时抛 No available model in fallback chain', async () => {
      const manager = new FallbackManager({ errorThreshold: 1 })
      const all = getEnabledModels()
      all.forEach((m) => manager.recordFailure(m.id, new Error('x')))
      const exec = vi.fn()
      const promise = manager.executeWithFallback(req(), exec, 'gpt-4.5')
      const assertion = expect(promise).rejects.toThrow('No available model in fallback chain')
      await vi.advanceTimersByTimeAsync(5000)
      await assertion
      expect(exec).not.toHaveBeenCalled()
    })
  })

  describe('模块级便捷函数', () => {
    it('fallbackManager 是 FallbackManager 实例', () => {
      expect(fallbackManager).toBeInstanceOf(FallbackManager)
    })

    it('getFallbackChain 走默认单例', () => {
      const chain = getFallbackChain('gpt-4.5')
      expect(chain[0].id).toBe('gpt-4.5')
    })

    it('selectFallback 走默认单例', () => {
      const m = selectFallback(req(), new Set())
      expect(m).not.toBeNull()
    })

    it('selectFallback 返回类型为 AIModel | null', () => {
      const m: AIModel | null = selectFallback(req(), new Set())
      expect(m === null || typeof m.id === 'string').toBe(true)
    })
  })
})
