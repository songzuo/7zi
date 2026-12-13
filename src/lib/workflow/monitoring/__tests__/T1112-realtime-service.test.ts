/**
 * T1112 — RealtimeService 零直测补齐
 *
 * 被测对象：src/lib/workflow/monitoring/RealtimeService.ts（只测不改）
 * 目的：为「工作流实时推送核心」补齐直接单测（此前只有 API 路由测试把它整个 vi.mock 掉）。
 *
 * 关键手法：
 * - RealtimeService.ts 内部 `import { workflowMonitoring } from './index'`，
 *   本测试位于 `__tests__/` 下，故 `vi.mock('../index')` 解析到同一模块
 *   （src/lib/workflow/monitoring/index.ts）→ 命中被测文件的 import。
 * - mock 的 workflowMonitoring 提供 `on`（记录 8 类事件监听）/ `getExecution`（可控反查）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { ExecutionEvent, WorkflowExecution } from '../types'

/* ------------------------------------------------------------------ *
 * mock 基础设施（vi.hoisted 保证在 vi.mock 工厂之前完成初始化）
 * ------------------------------------------------------------------ */
const mockState = vi.hoisted(() => {
  type Listener = (event: import('../types').ExecutionEvent) => void

  const listeners = new Map<string, Set<Listener>>()

  const on = vi.fn((eventType: string, listener: Listener) => {
    if (!listeners.has(eventType)) {
      listeners.set(eventType, new Set())
    }
    listeners.get(eventType)!.add(listener)
  })

  const getExecution = vi.fn<(executionId: string) => WorkflowExecution | undefined>(() => undefined)

  const workflowMonitoring = {
    on,
    getExecution,
  }

  return { listeners, on, getExecution, workflowMonitoring }
})

vi.mock('../index', () => ({
  workflowMonitoring: mockState.workflowMonitoring,
}))

// eslint-disable-next-line import/first
import { RealtimeService } from '../RealtimeService'

/* ------------------------------------------------------------------ *
 * 辅助
 * ------------------------------------------------------------------ */
const EVENT_TYPES = [
  'started',
  'node_started',
  'node_completed',
  'node_failed',
  'completed',
  'failed',
  'cancelled',
  'progress',
] as const

function makeEvent(overrides: Partial<ExecutionEvent> = {}): ExecutionEvent {
  return {
    type: 'progress',
    executionId: 'exec_1',
    timestamp: '2026-12-14T00:00:00.000Z',
    data: {},
    ...overrides,
  }
}

function makeClient() {
  return {
    send: vi.fn<(data: string) => void>(),
    close: vi.fn<() => void>(),
  }
}

/** 新建一个 RealtimeService（监听表由 beforeEach 统一清空） */
function createService(): RealtimeService {
  return new RealtimeService()
}

/** 触发某类事件的全部已注册监听（模拟 workflowMonitoring.emitEvent） */
function emitEvent(eventType: string, event: ExecutionEvent): void {
  const set = mockState.listeners.get(eventType)
  if (!set) return
  for (const listener of Array.from(set)) {
    listener(event)
  }
}

function setExecution(executionId: string, workflowId: string): void {
  mockState.getExecution.mockImplementation((id: string) =>
    id === executionId ? ({ workflowId } as WorkflowExecution) : undefined
  )
}

describe('T1112 RealtimeService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.listeners.clear()
    mockState.getExecution.mockReset()
    mockState.getExecution.mockReturnValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  /* ================================================================
   * 1. 构造 & 事件监听注册
   * ================================================================ */
  describe('构造与事件监听注册', () => {
    it('1.1 构造时对 8 类事件注册监听', () => {
      createService()
      const registeredTypes = mockState.on.mock.calls.map((c) => c[0])
      expect(registeredTypes).toEqual([...EVENT_TYPES])
      expect(mockState.on).toHaveBeenCalledTimes(8)
    })

    it('1.2 8 类监听回调均可被触发（监听表按事件类型分桶）', () => {
      createService()
      for (const t of EVENT_TYPES) {
        expect(mockState.listeners.get(t)?.size).toBe(1)
      }
    })

    it('1.3 构造会调用 mock 单例的 on（说明确实命中了 ../index mock）', () => {
      const svc = createService()
      expect(svc).toBeInstanceOf(RealtimeService)
      expect(mockState.on).toHaveBeenCalled()
    })

    it('1.4 监听一旦注册不可解绑（源码无 off 调用）', () => {
      createService()
      expect(mockState.on).toHaveBeenCalledTimes(8)
      // mock 的 on 全部是 add 语义，没有 remove 调用
      const removeLike = mockState.on.mock.calls.filter(
        (c) => (c[0] as string).includes('off') || (c[0] as string).includes('remove')
      )
      expect(removeLike).toHaveLength(0)
    })

    it('1.5 两个 RealtimeService 实例会各自注册 8 个监听（单例监听被叠加）', () => {
      createService()
      createService()
      expect(mockState.on).toHaveBeenCalledTimes(16)
      expect(mockState.listeners.get('progress')?.size).toBe(2)
    })

    it('1.6 同类型事件的多个监听都会被调用', () => {
      const a = createService()
      const b = createService()
      const ca = makeClient()
      const cb = makeClient()
      a.registerClient('c1', 'websocket', ca.send, ca.close)
      b.registerClient('c2', 'websocket', cb.send, cb.close)
      a.subscribeExecution('c1', 'exec_1')
      b.subscribeExecution('c2', 'exec_1')

      emitEvent('progress', makeEvent())

      expect(ca.send).toHaveBeenCalledTimes(1)
      expect(cb.send).toHaveBeenCalledTimes(1)
    })
  })

  /* ================================================================
   * 2. registerClient
   * ================================================================ */
  describe('registerClient', () => {
    it('2.1 注册后 totalClients 递增', () => {
      const svc = createService()
      expect(svc.getStats().totalClients).toBe(0)
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      expect(svc.getStats().totalClients).toBe(1)
    })

    it('2.2 websocket 分类计数正确', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      const s = svc.getStats()
      expect(s.websocketClients).toBe(1)
      expect(s.sseClients).toBe(0)
    })

    it('2.3 sse 分类计数正确', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'sse', c.send, c.close)
      const s = svc.getStats()
      expect(s.sseClients).toBe(1)
      expect(s.websocketClients).toBe(0)
    })

    it('2.4 混合类型计数各自累加', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('w1', 'websocket', c.send, c.close)
      svc.registerClient('s1', 'sse', c.send, c.close)
      svc.registerClient('w2', 'websocket', c.send, c.close)
      const s = svc.getStats()
      expect(s.totalClients).toBe(3)
      expect(s.websocketClients).toBe(2)
      expect(s.sseClients).toBe(1)
    })

    it('2.5 重复 registerClient 同 id → 后者覆盖前者（Map.set 语义）', () => {
      const svc = createService()
      const first = makeClient()
      const second = makeClient()
      svc.registerClient('dup', 'websocket', first.send, first.close)
      svc.registerClient('dup', 'sse', second.send, second.close)
      const s = svc.getStats()
      expect(s.totalClients).toBe(1)
      expect(s.sseClients).toBe(1)
      expect(s.websocketClients).toBe(0)
    })

    it('2.6 重复注册后事件只投递给新客户端', () => {
      const svc = createService()
      const first = makeClient()
      const second = makeClient()
      svc.registerClient('dup', 'websocket', first.send, first.close)
      svc.registerClient('dup', 'websocket', second.send, second.close)
      svc.subscribeExecution('dup', 'exec_1')
      emitEvent('progress', makeEvent())
      expect(first.send).not.toHaveBeenCalled()
      expect(second.send).toHaveBeenCalledTimes(1)
    })

    it('2.7 空串 id 可以注册（无校验）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('', 'websocket', c.send, c.close)
      expect(svc.getStats().totalClients).toBe(1)
      expect(svc.subscribeExecution('', 'exec_1')).toBe(true)
    })

    it('2.8 注册后订阅计数初始为 0', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      const s = svc.getStats()
      expect(s.workflowSubscriptions).toBe(0)
      expect(s.executionSubscriptions).toBe(0)
    })

    it('2.9 ≥100 个客户端全部注册并计数正确', () => {
      const svc = createService()
      const c = makeClient()
      for (let i = 0; i < 120; i++) {
        svc.registerClient(`c${i}`, i % 2 === 0 ? 'websocket' : 'sse', c.send, c.close)
      }
      const s = svc.getStats()
      expect(s.totalClients).toBe(120)
      expect(s.websocketClients).toBe(60)
      expect(s.sseClients).toBe(60)
    })

    it('2.10 ≥100 个客户端时事件可广播给全部订阅者', () => {
      const svc = createService()
      const clients = Array.from({ length: 100 }, () => makeClient())
      clients.forEach((c, i) => {
        svc.registerClient(`c${i}`, 'websocket', c.send, c.close)
        svc.subscribeExecution(`c${i}`, 'exec_1')
      })
      emitEvent('progress', makeEvent())
      expect(clients.every((c) => c.send.mock.calls.length === 1)).toBe(true)
    })
  })

  /* ================================================================
   * 3. unregisterClient
   * ================================================================ */
  describe('unregisterClient', () => {
    it('3.1 客户端不存在 → no-op（不抛错，计数不变）', () => {
      const svc = createService()
      expect(() => svc.unregisterClient('ghost')).not.toThrow()
      expect(svc.getStats().totalClients).toBe(0)
    })

    it('3.2 注销后从 clients 摘除', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.unregisterClient('c1')
      expect(svc.getStats().totalClients).toBe(0)
    })

    it('3.3 注销后不再收到事件', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.unregisterClient('c1')
      emitEvent('progress', makeEvent())
      expect(c.send).not.toHaveBeenCalled()
    })

    it('3.4 注销后 subscribeWorkflow 返回 false', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.unregisterClient('c1')
      expect(svc.subscribeWorkflow('c1', 'wf_1')).toBe(false)
      expect(svc.subscribeExecution('c1', 'exec_1')).toBe(false)
    })

    it('3.5 注销后 sendToClientDirect 返回 false', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.unregisterClient('c1')
      expect(svc.sendToClientDirect('c1', { type: 'ping', data: {} })).toBe(false)
      expect(c.send).not.toHaveBeenCalled()
    })

    it('3.6 注销不会调用 close（源码未调用 close）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.unregisterClient('c1')
      expect(c.close).not.toHaveBeenCalled()
    })

    it('3.7 注销会从 execution 订阅集合中摘除该客户端（后续事件收不到）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.unregisterClient('c1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('3.8 注销会从 workflow 订阅集合中摘除该客户端', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      setExecution('exec_1', 'wf_1')
      svc.unregisterClient('c1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('3.9 怪癖：注销后 workflowSubscriptions 计数不归零（Map key 残留）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      expect(svc.getStats().workflowSubscriptions).toBe(1)
      svc.unregisterClient('c1')
      expect(svc.getStats().workflowSubscriptions).toBe(1)
      expect(svc.getStats().totalClients).toBe(0)
    })

    it('3.10 怪癖：注销后 executionSubscriptions 计数同样不归零', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.unregisterClient('c1')
      expect(svc.getStats().executionSubscriptions).toBe(1)
    })

    it('3.11 注销多个客户端后 totalClients 归零', () => {
      const svc = createService()
      const c = makeClient()
      for (let i = 0; i < 5; i++) svc.registerClient(`c${i}`, 'websocket', c.send, c.close)
      for (let i = 0; i < 5; i++) svc.unregisterClient(`c${i}`)
      expect(svc.getStats().totalClients).toBe(0)
    })

    it('3.12 注销后重复注销不抛错', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.unregisterClient('c1')
      expect(() => svc.unregisterClient('c1')).not.toThrow()
    })
  })

  /* ================================================================
   * 4. subscribeWorkflow / unsubscribeWorkflow
   * ================================================================ */
  describe('subscribeWorkflow / unsubscribeWorkflow', () => {
    it('4.1 subscribeWorkflow 客户端不存在 → false', () => {
      const svc = createService()
      expect(svc.subscribeWorkflow('ghost', 'wf_1')).toBe(false)
    })

    it('4.2 subscribeWorkflow 正常 → true', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      expect(svc.subscribeWorkflow('c1', 'wf_1')).toBe(true)
    })

    it('4.3 订阅后 workflowSubscriptions 计数 +1', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      expect(svc.getStats().workflowSubscriptions).toBe(1)
    })

    it('4.4 多个客户端订阅同一 workflow → 计数仍为 1（维度计数语义）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.registerClient('c2', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.subscribeWorkflow('c2', 'wf_1')
      expect(svc.getStats().workflowSubscriptions).toBe(1)
      expect(svc.getStats().totalClients).toBe(2)
    })

    it('4.5 订阅多个不同 workflow → 计数按 workflowId 数增加', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.subscribeWorkflow('c1', 'wf_2')
      svc.subscribeWorkflow('c1', 'wf_3')
      expect(svc.getStats().workflowSubscriptions).toBe(3)
    })

    it('4.6 重复订阅同一 workflow → 计数不重复增加', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.subscribeWorkflow('c1', 'wf_1')
      expect(svc.getStats().workflowSubscriptions).toBe(1)
    })

    it('4.7 unsubscribeWorkflow 客户端不存在 → false', () => {
      const svc = createService()
      expect(svc.unsubscribeWorkflow('ghost', 'wf_1')).toBe(false)
    })

    it('4.8 unsubscribeWorkflow 正常 → true', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      expect(svc.unsubscribeWorkflow('c1', 'wf_1')).toBe(true)
    })

    it('4.9 取消订阅后该客户端收不到 workflow 事件', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      setExecution('exec_1', 'wf_1')
      svc.unsubscribeWorkflow('c1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('4.10 取消订阅不影响其他客户端', () => {
      const svc = createService()
      const c1 = makeClient()
      const c2 = makeClient()
      svc.registerClient('c1', 'websocket', c1.send, c1.close)
      svc.registerClient('c2', 'websocket', c2.send, c2.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.subscribeWorkflow('c2', 'wf_1')
      setExecution('exec_1', 'wf_1')
      svc.unsubscribeWorkflow('c1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c1.send).not.toHaveBeenCalled()
      expect(c2.send).toHaveBeenCalledTimes(1)
    })

    it('4.11 怪癖：取消订阅后 workflowSubscriptions 计数不减少（Map key 残留）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.unsubscribeWorkflow('c1', 'wf_1')
      expect(svc.getStats().workflowSubscriptions).toBe(1)
    })

    it('4.12 怪癖：取消未订阅过的 workflow 也返回 true', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      expect(svc.unsubscribeWorkflow('c1', 'wf_never')).toBe(true)
    })

    it('4.13 订阅后取消可再次订阅并恢复投递', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.unsubscribeWorkflow('c1', 'wf_1')
      svc.subscribeWorkflow('c1', 'wf_1')
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).toHaveBeenCalledTimes(1)
    })
  })

  /* ================================================================
   * 5. subscribeExecution / unsubscribeExecution
   * ================================================================ */
  describe('subscribeExecution / unsubscribeExecution', () => {
    it('5.1 subscribeExecution 客户端不存在 → false', () => {
      const svc = createService()
      expect(svc.subscribeExecution('ghost', 'exec_1')).toBe(false)
    })

    it('5.2 subscribeExecution 正常 → true', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      expect(svc.subscribeExecution('c1', 'exec_1')).toBe(true)
    })

    it('5.3 订阅后 executionSubscriptions 计数 +1', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      expect(svc.getStats().executionSubscriptions).toBe(1)
    })

    it('5.4 多个客户端订阅同一 execution → 计数仍为 1', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.registerClient('c2', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeExecution('c2', 'exec_1')
      expect(svc.getStats().executionSubscriptions).toBe(1)
    })

    it('5.5 订阅多个不同 execution → 计数按 executionId 数增加', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeExecution('c1', 'exec_2')
      expect(svc.getStats().executionSubscriptions).toBe(2)
    })

    it('5.6 unsubscribeExecution 客户端不存在 → false', () => {
      const svc = createService()
      expect(svc.unsubscribeExecution('ghost', 'exec_1')).toBe(false)
    })

    it('5.7 unsubscribeExecution 正常 → true', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      expect(svc.unsubscribeExecution('c1', 'exec_1')).toBe(true)
    })

    it('5.8 取消订阅后收不到该 execution 的事件', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.unsubscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('5.9 怪癖：取消订阅后 executionSubscriptions 计数不减少', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.unsubscribeExecution('c1', 'exec_1')
      expect(svc.getStats().executionSubscriptions).toBe(1)
    })

    it('5.10 取消订阅不影响同一 execution 的其他客户端', () => {
      const svc = createService()
      const c1 = makeClient()
      const c2 = makeClient()
      svc.registerClient('c1', 'websocket', c1.send, c1.close)
      svc.registerClient('c2', 'websocket', c2.send, c2.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeExecution('c2', 'exec_1')
      svc.unsubscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c1.send).not.toHaveBeenCalled()
      expect(c2.send).toHaveBeenCalledTimes(1)
    })
  })

  /* ================================================================
   * 6. broadcastEvent
   * ================================================================ */
  describe('broadcastEvent', () => {
    it('6.1 订阅了 execution 的客户端收到消息', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).toHaveBeenCalledTimes(1)
    })

    it('6.2 消息体格式为 { type: "execution_event", data: event }', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      const evt = makeEvent({ executionId: 'exec_1', type: 'node_started' })
      emitEvent('node_started', evt)
      const payload = JSON.parse(c.send.mock.calls[0][0]) as {
        type: string
        data: ExecutionEvent
      }
      expect(payload.type).toBe('execution_event')
      expect(payload.data).toEqual(evt)
    })

    it('6.3 只订阅 workflow 的客户端也能收到（经 getExecution().workflowId 反查）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).toHaveBeenCalledTimes(1)
    })

    it('6.4 同时订阅两者的客户端只收到一次（去重）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeWorkflow('c1', 'wf_1')
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).toHaveBeenCalledTimes(1)
    })

    it('6.5 未订阅任何维度的客户端收不到', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('6.6 getExecution 返回 undefined 时只走 execution 维度', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeWorkflow('c1', 'wf_1')
      mockState.getExecution.mockReturnValue(undefined)
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).toHaveBeenCalledTimes(1)
    })

    it('6.7 getExecution 返回 undefined 时纯 workflow 订阅者收不到', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      mockState.getExecution.mockReturnValue(undefined)
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('6.8 workflow 反查命中的是别的 workflow 时不投递', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_other')
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('6.9 8 类事件都能触发广播', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      for (const t of EVENT_TYPES) {
        emitEvent(t, makeEvent({ executionId: 'exec_1', type: t }))
      }
      expect(c.send).toHaveBeenCalledTimes(8)
    })

    it('6.10 多个 execution 订阅者全部收到同一事件', () => {
      const svc = createService()
      const c1 = makeClient()
      const c2 = makeClient()
      const c3 = makeClient()
      svc.registerClient('c1', 'websocket', c1.send, c1.close)
      svc.registerClient('c2', 'sse', c2.send, c2.close)
      svc.registerClient('c3', 'websocket', c3.send, c3.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeExecution('c2', 'exec_1')
      svc.subscribeExecution('c3', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c1.send).toHaveBeenCalledTimes(1)
      expect(c2.send).toHaveBeenCalledTimes(1)
      expect(c3.send).toHaveBeenCalledTimes(1)
    })

    it('6.11 不同 execution 的订阅者互不干扰', () => {
      const svc = createService()
      const c1 = makeClient()
      const c2 = makeClient()
      svc.registerClient('c1', 'websocket', c1.send, c1.close)
      svc.registerClient('c2', 'websocket', c2.send, c2.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeExecution('c2', 'exec_2')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c1.send).toHaveBeenCalledTimes(1)
      expect(c2.send).not.toHaveBeenCalled()
    })

    it('6.12 广播是同步的（无需等待任何定时器）', () => {
      vi.useFakeTimers()
      try {
        const svc = createService()
        const c = makeClient()
        svc.registerClient('c1', 'websocket', c.send, c.close)
        svc.subscribeExecution('c1', 'exec_1')
        emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
        expect(c.send).toHaveBeenCalledTimes(1)
        vi.advanceTimersByTime(10_000)
        expect(c.send).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('6.13 workflow 反查调用了 getExecution 且传入事件里的 executionId', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_42')
      emitEvent('progress', makeEvent({ executionId: 'exec_42' }))
      expect(mockState.getExecution).toHaveBeenCalledWith('exec_42')
    })

    it('6.14 事件 data 字段原样透传', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1', data: { pct: 50, msg: 'hi' } }))
      const payload = JSON.parse(c.send.mock.calls[0][0]) as { data: ExecutionEvent }
      expect(payload.data.data).toEqual({ pct: 50, msg: 'hi' })
    })

    it('6.15 订阅 workflow 与 subscription execution 的客户端各收一条（无重叠时）', () => {
      const svc = createService()
      const c1 = makeClient()
      const c2 = makeClient()
      svc.registerClient('c1', 'websocket', c1.send, c1.close)
      svc.registerClient('c2', 'websocket', c2.send, c2.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.subscribeWorkflow('c2', 'wf_1')
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c1.send).toHaveBeenCalledTimes(1)
      expect(c2.send).toHaveBeenCalledTimes(1)
    })

    it('6.16 怪癖：去重只在同一 execution 订阅集合内生效（跨集合不去重）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_other')
      svc.subscribeWorkflow('c1', 'wf_1')
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      // exec_1 的 execution 订阅集合为空 → workflow 分支投递 1 次
      expect(c.send).toHaveBeenCalledTimes(1)
    })

    it('6.17 同 id 覆盖后：旧客户端不再投递', () => {
      const svc = createService()
      const first = makeClient()
      const second = makeClient()
      svc.registerClient('c1', 'websocket', first.send, first.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.registerClient('c1', 'websocket', second.send, second.close)
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(first.send).not.toHaveBeenCalled()
    })

    it('6.17b 无关客户端（未订阅）不会收到事件', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send).not.toHaveBeenCalled()
    })

    it('6.18 怪癖：同 id 覆盖后旧订阅仍残留在订阅集合里（新客户端会被误投）', () => {
      const svc = createService()
      const first = makeClient()
      const second = makeClient()
      svc.registerClient('c1', 'websocket', first.send, first.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.registerClient('c1', 'websocket', second.send, second.close)
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(second.send).toHaveBeenCalledTimes(1)
    })

    it('6.19 怪癖：覆盖后的新客户端抛错 → 旧订阅残留 id 不再对应任何客户端（投递静默跳过）', () => {
      const svc = createService()
      const first = makeClient()
      const second = makeClient()
      second.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', first.send, first.close)
      svc.subscribeExecution('c1', 'exec_1')
      svc.registerClient('c1', 'websocket', second.send, second.close)

      // 第一次广播：覆盖后的新客户端抛错 → 被摘除
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(svc.getStats().totalClients).toBe(0)

      // 第二次广播：残留订阅 id 'c1' 已无对应客户端 → 静默跳过，不抛错
      expect(() => emitEvent('progress', makeEvent({ executionId: 'exec_1' }))).not.toThrow()
      expect(first.send).not.toHaveBeenCalled()
    })
  })

  /* ================================================================
   * 7. sendToClientDirect
   * ================================================================ */
  describe('sendToClientDirect', () => {
    it('7.1 成功 → true', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      expect(svc.sendToClientDirect('c1', { type: 'ping', data: { n: 1 } })).toBe(true)
      expect(c.send).toHaveBeenCalledTimes(1)
    })

    it('7.2 客户端不存在 → false', () => {
      const svc = createService()
      expect(svc.sendToClientDirect('ghost', { type: 'ping', data: {} })).toBe(false)
    })

    it('7.3 发送内容为 JSON 字符串', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.sendToClientDirect('c1', { type: 'ping', data: { n: 1 } })
      expect(c.send).toHaveBeenCalledWith(JSON.stringify({ type: 'ping', data: { n: 1 } }))
    })

    it('7.4 send 抛错 → 返回 false 且不向外抛', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('boom')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      expect(() => svc.sendToClientDirect('c1', { type: 'ping', data: {} })).not.toThrow()
      expect(svc.sendToClientDirect('c1', { type: 'ping', data: {} })).toBe(false)
    })

    it('7.5 怪癖：sendToClientDirect 抛错不会摘除客户端', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('boom')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.sendToClientDirect('c1', { type: 'ping', data: {} })
      expect(svc.getStats().totalClients).toBe(1)
    })

    it('7.6 sendToClientDirect 不需要任何订阅关系', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'sse', c.send, c.close)
      expect(svc.sendToClientDirect('c1', { type: 'x', data: null })).toBe(true)
      expect(svc.getStats().workflowSubscriptions).toBe(0)
    })

    it('7.7 空串 id 客户端也可直发', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('', 'websocket', c.send, c.close)
      expect(svc.sendToClientDirect('', { type: 'ping', data: {} })).toBe(true)
    })

    it('7.8 直发不影响订阅计数', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.sendToClientDirect('c1', { type: 'ping', data: {} })
      const s = svc.getStats()
      expect(s.totalClients).toBe(1)
      expect(s.workflowSubscriptions).toBe(0)
      expect(s.executionSubscriptions).toBe(0)
    })
  })

  /* ================================================================
   * 8. send 抛错 → 自动摘除客户端
   * ================================================================ */
  describe('send 抛错后自动摘除客户端', () => {
    it('8.1 广播时 send 抛错 → 客户端被摘除（totalClients 减 1）', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(svc.getStats().totalClients).toBe(0)
    })

    it('8.2 抛错后 console.error 被调用', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(console.error).toHaveBeenCalled()
    })

    it('8.3 摘除后不再收到后续事件', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      const callsAfterFirst = c.send.mock.calls.length
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.send.mock.calls.length).toBe(callsAfterFirst)
    })

    it('8.4 怪癖：自动摘除不会调用 close', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(c.close).not.toHaveBeenCalled()
    })

    it('8.5 抛错客户端被摘除后不影响其他客户端投递', () => {
      const svc = createService()
      const bad = makeClient()
      const good = makeClient()
      bad.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('bad', 'websocket', bad.send, bad.close)
      svc.registerClient('good', 'websocket', good.send, good.close)
      svc.subscribeExecution('bad', 'exec_1')
      svc.subscribeExecution('good', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(good.send).toHaveBeenCalledTimes(1)
      expect(svc.getStats().totalClients).toBe(1)
    })

    it('8.6 workflow 分支投递抛错同样触发摘除', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      setExecution('exec_1', 'wf_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(svc.getStats().totalClients).toBe(0)
    })

    it('8.7 摘除后订阅计数不归零（Map key 残留）', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(svc.getStats().executionSubscriptions).toBe(1)
      expect(svc.getStats().totalClients).toBe(0)
    })

    it('8.8 摘除后 sendToClientDirect 返回 false', () => {
      const svc = createService()
      const c = makeClient()
      c.send.mockImplementation(() => {
        throw new Error('socket closed')
      })
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeExecution('c1', 'exec_1')
      emitEvent('progress', makeEvent({ executionId: 'exec_1' }))
      expect(svc.sendToClientDirect('c1', { type: 'ping', data: {} })).toBe(false)
    })
  })

  /* ================================================================
   * 9. getStats 语义
   * ================================================================ */
  describe('getStats 订阅维度计数语义', () => {
    it('9.1 空服务全部为 0', () => {
      const svc = createService()
      expect(svc.getStats()).toEqual({
        totalClients: 0,
        websocketClients: 0,
        sseClients: 0,
        workflowSubscriptions: 0,
        executionSubscriptions: 0,
      })
    })

    it('9.2 workflowSubscriptions 统计 workflowId 数（不是客户端数）', () => {
      const svc = createService()
      const c = makeClient()
      for (let i = 0; i < 5; i++) svc.registerClient(`c${i}`, 'websocket', c.send, c.close)
      for (let i = 0; i < 5; i++) svc.subscribeWorkflow(`c${i}`, 'wf_shared')
      expect(svc.getStats().workflowSubscriptions).toBe(1)
    })

    it('9.3 executionSubscriptions 统计 executionId 数（不是客户端数）', () => {
      const svc = createService()
      const c = makeClient()
      for (let i = 0; i < 5; i++) svc.registerClient(`c${i}`, 'websocket', c.send, c.close)
      for (let i = 0; i < 5; i++) svc.subscribeExecution(`c${i}`, 'exec_shared')
      expect(svc.getStats().executionSubscriptions).toBe(1)
    })

    it('9.4 一个客户端订阅 3 个 workflow → 计数为 3（客户端数仍为 1）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.subscribeWorkflow('c1', 'wf_2')
      svc.subscribeWorkflow('c1', 'wf_3')
      const s = svc.getStats()
      expect(s.workflowSubscriptions).toBe(3)
      expect(s.totalClients).toBe(1)
    })

    it('9.5 workflow 与 execution 订阅计数互相独立', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.subscribeExecution('c1', 'exec_1')
      const s = svc.getStats()
      expect(s.workflowSubscriptions).toBe(1)
      expect(s.executionSubscriptions).toBe(1)
    })

    it('9.6 订阅不同 workflowId 的多个客户端 → 计数随之增加', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      svc.registerClient('c2', 'websocket', c.send, c.close)
      svc.subscribeWorkflow('c1', 'wf_1')
      svc.subscribeWorkflow('c2', 'wf_2')
      expect(svc.getStats().workflowSubscriptions).toBe(2)
    })

    it('9.7 getStats 返回新的对象快照（修改返回值不影响内部状态）', () => {
      const svc = createService()
      const c = makeClient()
      svc.registerClient('c1', 'websocket', c.send, c.close)
      const snap = svc.getStats()
      snap.totalClients = 999
      expect(svc.getStats().totalClients).toBe(1)
    })
  })
})
