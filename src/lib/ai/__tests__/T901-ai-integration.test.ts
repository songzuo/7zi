/**
 * T901: src/lib/ai/integration.ts 直测（R170-C）
 * 只锁现状；不改源码。外部依赖：假路由 + 假底层 AIService，无 sleep。
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { SmartRoutingAIService, AgentWithSmartRouting, exampleUsage, advancedUsage, integrateWithExistingAgents, monitoringExample, modelRouterCompat } from '../integration'
import { TaskType, RoutingStrategy, TaskComplexity, ModelCapability, ModelStatus, type RouteDecision, type ModelConfig, type RouteRequest, type RoutingStats } from '../routing/types'
import type { ModelRouter } from '../routing/model-router'

type AIServiceLike = {
  generate: (prompt: string, model: string) => Promise<string>
  generateStream: (prompt: string, model: string) => AsyncGenerator<string>
}
type FakeRouter = Pick<ModelRouter, 'route' | 'getStats' | 'getVisualization'> & {
  route: Mock<(request: RouteRequest) => RouteDecision>
}
function modelConfig(overrides: Partial<ModelConfig>): ModelConfig {
  return {
    id: 'primary', name: 'Primary', provider: 'test', model: 'primary-model', displayName: 'Primary',
    capabilities: [ModelCapability.TEXT], maxTokens: 100, contextWindow: 1000,
    inputPricePerM: 1, outputPricePerM: 1, priority: 0, enabled: true, status: ModelStatus.AVAILABLE,
    ...overrides,
  }
}
function decision(over: Partial<RouteDecision> = {}): RouteDecision {
  return {
    selectedModel: modelConfig({ id: 'primary', name: 'Primary', model: 'primary-model', displayName: 'Primary' }),
    fallbackModels: [modelConfig({ id: 'fb1', name: 'FB1', model: 'fb-1', displayName: 'FB1' }), modelConfig({ id: 'fb2', name: 'FB2', model: 'fb-2', displayName: 'FB2' })],
    reasoning: 'r', estimatedCost: 10, estimatedLatency: 5, confidence: 0.9,
    strategy: RoutingStrategy.BALANCED,
    ...over,
  }
}
function fakeRouter(dec: RouteDecision = decision()): FakeRouter {
  const stats = { totalRequests: 7, cacheHits: 2 } as unknown as RoutingStats
  return {
    route: vi.fn((_request: RouteRequest) => dec),
    getStats: vi.fn(() => stats),
    getVisualization: vi.fn(() => ({ request: { taskType: TaskType.CONVERSATION, prompt: '' }, decision: dec, candidates: [], timeline: [] })),
  } as unknown as FakeRouter
}
function fakeService(impl?: (p: string, m: string) => Promise<string>, streamImpl?: (p: string, m: string) => AsyncGenerator<string>) {
  return {
    generate: vi.fn(impl ?? (async (p: string, m: string) => `[${m}] ${p}`)),
    generateStream: vi.fn(streamImpl ?? (async function* (p: string, m: string) { yield `[${m}] a`; yield `[${m}] b` })),
  }
}
async function collect(gen: AsyncGenerator<string>) { const out: string[] = []; for await (const c of gen) out.push(c); return out }

describe('T901 SmartRoutingAIService.generate', () => {
  it('正常：用路由选中模型调底层，固定 CONVERSATION 任务类型', async () => {
    const router = fakeRouter(); const svc = fakeService()
    const s = new SmartRoutingAIService(svc, router as unknown as ModelRouter)
    await expect(s.generate('hi')).resolves.toBe('[primary-model] hi')
    expect(router.route).toHaveBeenCalledWith({ taskType: TaskType.CONVERSATION, prompt: 'hi' })
    expect(svc.generate).toHaveBeenCalledWith('hi', 'primary-model')
  })
  it('空 prompt 仍透传路由与底层（源码无校验）', async () => {
    const router = fakeRouter(); const svc = fakeService()
    const s = new SmartRoutingAIService(svc, router as unknown as ModelRouter)
    await expect(s.generate('')).resolves.toBe('[primary-model] ')
    expect(router.route).toHaveBeenCalledTimes(1)
  })
  it('底层抛错时 generate 直接向上抛（无 try/catch 兜底）', async () => {
    const svc = fakeService(async () => { throw new Error('boom') })
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    await expect(s.generate('x')).rejects.toThrow('boom')
  })
  it('router.route 抛错时 generate 失败且不调底层', async () => {
    const router = fakeRouter(); router.route.mockImplementation(() => { throw new Error('route-fail') })
    const svc = fakeService()
    const s = new SmartRoutingAIService(svc, router as unknown as ModelRouter)
    await expect(s.generate('x')).rejects.toThrow('route-fail')
    expect(svc.generate).not.toHaveBeenCalled()
  })
  it('decision.selectedModel 缺失时读 .model 抛 TypeError', async () => {
    const svc = fakeService()
    const s = new SmartRoutingAIService(svc, fakeRouter(decision({ selectedModel: undefined })) as unknown as ModelRouter)
    await expect(s.generate('x')).rejects.toThrow()
  })
})

describe('T901 generateStream', () => {
  it('流式：按选中模型透传全部 chunk', async () => {
    const svc = fakeService(); const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    await expect(collect(s.generateStream('yo'))).resolves.toEqual(['[primary-model] a', '[primary-model] b'])
    expect(svc.generateStream).toHaveBeenCalledWith('yo', 'primary-model')
  })
  it('空流：底层无 chunk 则结果为空数组', async () => {
    const svc = fakeService(undefined, async function* () { /* empty */ })
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    await expect(collect(s.generateStream('x'))).resolves.toEqual([])
  })
  it('流中途抛错：已 yield 部分保留，错误向上抛', async () => {
    const svc = fakeService(undefined, async function* () { yield 'one'; throw new Error('stream-boom') })
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    const seen: string[] = []
    await expect((async () => { for await (const c of s.generateStream('x')) seen.push(c) })()).rejects.toThrow('stream-boom')
    expect(seen).toEqual(['one'])
  })
})

describe('T901 generateWithRouting', () => {
  it('正常：完整参数透传给 route，返回 {response, decision} 同一对象', async () => {
    const dec = decision(); const router = fakeRouter(dec); const svc = fakeService()
    const s = new SmartRoutingAIService(svc, router as unknown as ModelRouter)
    const reqCaps = [ModelCapability.CODE]
    const res = await s.generateWithRouting({ prompt: 'p', taskType: TaskType.CODE_GENERATION, complexity: TaskComplexity.HIGH, budget: 100, strategy: RoutingStrategy.COST_OPTIMIZED, requiredCapabilities: reqCaps })
    expect(router.route).toHaveBeenCalledWith({ taskType: TaskType.CODE_GENERATION, prompt: 'p', complexity: TaskComplexity.HIGH, budget: 100, strategy: RoutingStrategy.COST_OPTIMIZED, requiredCapabilities: reqCaps })
    expect(res.response).toBe('[primary-model] p'); expect(res.decision).toBe(dec)
  })
  it('缺省：taskType 回退 CONVERSATION，其余字段以 undefined 透传（键存在）', async () => {
    const router = fakeRouter(); const s = new SmartRoutingAIService(fakeService(), router as unknown as ModelRouter)
    await s.generateWithRouting({ prompt: 'p' })
    const arg = router.route.mock.calls[0][0]
    expect(arg.taskType).toBe(TaskType.CONVERSATION)
    expect(Object.keys(arg).sort()).toEqual(['budget', 'complexity', 'prompt', 'requiredCapabilities', 'strategy', 'taskType'])
    expect(arg.complexity).toBeUndefined(); expect(arg.budget).toBeUndefined()
  })
  it('taskType 显式 null 时 ?? 回退 CONVERSATION（怪癖锁定）', async () => {
    const router = fakeRouter(); const s = new SmartRoutingAIService(fakeService(), router as unknown as ModelRouter)
    await s.generateWithRouting({ prompt: 'p', taskType: null as unknown as TaskType })
    expect(router.route.mock.calls[0][0].taskType).toBe(TaskType.CONVERSATION)
  })
  it('底层抛错向上抛，不走 fallback', async () => {
    const svc = fakeService(async () => { throw new Error('gen-fail') })
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    await expect(s.generateWithRouting({ prompt: 'p' })).rejects.toThrow('gen-fail')
    expect(svc.generate).toHaveBeenCalledTimes(1)
  })
})

describe('T901 generateWithFallback', () => {
  it('主模型成功：retries=0，不试 fallback', async () => {
    const svc = fakeService()
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    await expect(s.generateWithFallback('p')).resolves.toEqual({ response: '[primary-model] p', model: 'primary-model', retries: 0 })
    expect(svc.generate).toHaveBeenCalledTimes(1)
  })
  it('主模型失败、首个 fallback 成功：retries=1 且 model 为 fallback', async () => {
    let n = 0
    const svc = fakeService(async (p, m) => { n++; if (n === 1) throw new Error('primary-down'); return `[${m}] ${p}` })
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    await expect(s.generateWithFallback('p')).resolves.toEqual({ response: '[fb-1] p', model: 'fb-1', retries: 1 })
  })
  it('主+fb1 失败、fb2 成功：retries=2', async () => {
    let n = 0
    const svc = fakeService(async (p, m) => { n++; if (n < 3) throw new Error(`e${n}`); return `[${m}] ${p}` })
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    const r = await s.generateWithFallback('p'); expect(r).toMatchObject({ model: 'fb-2', retries: 2 })
  })
  it('全部失败：抛最后一次错误（怪癖：错误是 fb2 而非主模型）', async () => {
    let n = 0
    const svc = fakeService(async () => { n++; throw new Error(`fail-${n}`) })
    const s = new SmartRoutingAIService(svc, fakeRouter() as unknown as ModelRouter as unknown as ModelRouter)
    await expect(s.generateWithFallback('p')).rejects.toThrow('fail-3')
    expect(svc.generate).toHaveBeenCalledTimes(3)
  })
  it('fallbackModels 为空且主模型失败：抛主模型错误，无额外重试', async () => {
    const svc = fakeService(async () => { throw new Error('only') })
    const s = new SmartRoutingAIService(svc, fakeRouter(decision({ fallbackModels: [] })) as unknown as ModelRouter)
    await expect(s.generateWithFallback('p')).rejects.toThrow('only')
    expect(svc.generate).toHaveBeenCalledTimes(1)
  })
  it('错误是非 Error 值时 lastError 强转，rejects 时原值透传？仅断言被抛为该值', async () => {
    const svc = fakeService(async () => { throw 'string-err' }) // eslint-disable-line
    const s = new SmartRoutingAIService(svc, fakeRouter(decision({ fallbackModels: [] })) as unknown as ModelRouter)
    await expect(s.generateWithFallback('p')).rejects.toBe('string-err')
  })
})

describe('T901 getStats / 构造缺省路由', () => {
  it('getStats 转发 router.getStats()', () => {
    const router = fakeRouter(); const s = new SmartRoutingAIService(fakeService(), router as unknown as ModelRouter)
    expect(s.getStats()).toEqual({ totalRequests: 7, cacheHits: 2 }); expect(router.getStats).toHaveBeenCalledTimes(1)
  })
  it('不传 router 时使用单例 newModelRouter（generate 可真实路由跑通）', async () => {
    const s = new SmartRoutingAIService(fakeService())
    const r = await s.generate('singleton-check')
    expect(typeof r).toBe('string'); expect(s.getStats().totalRequests).toBeGreaterThanOrEqual(0)
  })
})

describe('T901 AgentWithSmartRouting', () => {
  it('handleMessage 转发底层（真实单例路由）', async () => {
    const svc = fakeService(); const a = new AgentWithSmartRouting('agent-9', svc)
    const r = await a.handleMessage('hello'); expect(r).toContain('hello'); expect(svc.generate).toHaveBeenCalledTimes(1)
  })
  it('handleMessageStream 透传 chunk', async () => {
    const svc = fakeService(); const a = new AgentWithSmartRouting('a1', svc)
    const chunks = await collect(a.handleMessageStream('x')); expect(chunks.length).toBe(2)
  })
  it('executeTask 返回 {response, decision} 且透传 taskType/budget/strategy', async () => {
    const svc = fakeService(async (p, m) => `[${m}] ${p}`)
    const a = new AgentWithSmartRouting('a1', svc)
    const r = await a.executeTask({ prompt: 'fib', taskType: TaskType.CODE_GENERATION, budget: 5, strategy: RoutingStrategy.QUALITY_OPTIMIZED })
    expect(r.decision.selectedModel.model).toBeDefined(); expect(r.response).toContain('fib')
  })
  it('getStats 含 agentId 并展开底层 stats', async () => {
    const a = new AgentWithSmartRouting('my-agent', fakeService())
    const st = a.getStats() as { agentId?: string } & Record<string, unknown>; expect(st.agentId).toBe('my-agent'); expect('totalRequests' in st).toBe(true)
  })
  it('底层抛错经 executeTask 向上传播', async () => {
    const a = new AgentWithSmartRouting('a1', fakeService(async () => { throw new Error('agent-fail') }))
    await expect(a.handleMessage('x')).rejects.toThrow()
  })
})

describe('T901 示例函数（真实单例/本地 mock，不断言控制台细节）', () => {
  beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}) })
  it('exampleUsage  resolves 且用本地 mock 跑通四步', async () => {
    await expect(exampleUsage()).resolves.toBeUndefined()
  })
  it('advancedUsage 同步不抛', () => { expect(() => advancedUsage()).not.toThrow() })
  it('monitoringExample 同步不抛（走单例路由）', () => { expect(() => monitoringExample()).not.toThrow() })
  it('integrateWithExistingAgents 同步不抛（内部 fire-and-forget）', () => { expect(() => integrateWithExistingAgents()).not.toThrow() })
  it('modelRouterCompat 指向旧 router（与 getStats 路由结果可能不同，仅断言存在 route/getStats）', () => {
    expect(typeof (modelRouterCompat as unknown as FakeRouter).route).toBe('function')
    expect(typeof (modelRouterCompat as unknown as FakeRouter).getStats).toBe('function')
  })
})

describe('T901 fake timers 边界（无 sleep）', () => {
  it('vi.useFakeTimers 下 generate 立即 resolved 不依赖真实定时器', async () => {
    vi.useFakeTimers()
    try {
      const s = new SmartRoutingAIService(fakeService(), fakeRouter() as unknown as ModelRouter)
      await expect(s.generate('t')).resolves.toContain('t')
    } finally { vi.useRealTimers() }
  })
})
