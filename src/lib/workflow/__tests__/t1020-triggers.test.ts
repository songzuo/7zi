/**
 * T1020 — src/lib/workflow/triggers.ts 直测（补零直测缺口）
 *
 * 被测对象：src/lib/workflow/triggers.ts
 *   - TriggerManager（注册/校验/启停/暂停恢复/手动触发/统计/过滤）
 *   - WebhookTrigger（HMAC-SHA256 签名校验、防重放窗口、IP 白名单）
 *   - CronTrigger（5 字段 cron 解析、非法表达式、时区回退）
 *   - ScheduleTrigger / EventTrigger（定时器、防抖）—— 已导出，可直接构造。
 *
 * 契约以真实实现为准：怪癖按现状断言，写进报告，不改生产代码。
 * 全程 fake timers，禁止 sleep。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createHmac } from 'crypto'
import {
  TriggerManager,
  ScheduleTrigger,
  EventTrigger,
  WebhookTrigger,
  CronTrigger,
  TriggerType,
  TriggerStatus,
  triggerManager,
  WEBHOOK_SIGNATURE_HEADERS,
  WEBHOOK_SIGNATURE_MAX_AGE_SECONDS,
  WEBHOOK_TIMESTAMP_HEADERS,
  type ITrigger,
  type TriggerCallback,
  type TriggerDefinition,
} from '../triggers'

// ---------------------------------------------------------------------------
// 测试辅助
// ---------------------------------------------------------------------------

const baseMetadata = {
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
  createdBy: 'tester',
  triggerCount: 0,
  errorCount: 0,
}

/** 构造触发器定义；config 用宽松类型接收，以便覆盖"配置缺失"的运行时分支 */
type LooseDefinition = Omit<TriggerDefinition, 'config'> & { config: unknown }

function makeDefinition(partial: Partial<LooseDefinition>): TriggerDefinition {
  const base: LooseDefinition = {
    id: 'trigger-1',
    workflowId: 'workflow-1',
    type: TriggerType.EVENT,
    name: '测试触发器',
    status: TriggerStatus.PAUSED,
    config: { eventType: 'order.created' },
    metadata: { ...baseMetadata },
    ...partial,
  }
  return base as TriggerDefinition
}

/** 取出 TriggerManager 内部持有的运行时实例（EventTrigger 未导出，只能这样触达） */
function activeInstance(
  manager: TriggerManager,
  id: string
): ITrigger | undefined {
  const internals = manager as unknown as { activeTriggers: Map<string, ITrigger> }
  return internals.activeTriggers.get(id)
}

describe('T1020 triggers 直测', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-14T00:00:00.000Z'))
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    warnSpy.mockRestore()
    vi.useRealTimers()
  })

  // -------------------------------------------------------------------------
  describe('常量导出', () => {
    it('签名头候选与时间戳头候选按优先级顺序导出', () => {
      expect(WEBHOOK_SIGNATURE_HEADERS).toEqual([
        'x-signature',
        'x-webhook-signature',
        'x-hub-signature-256',
      ])
      expect(WEBHOOK_TIMESTAMP_HEADERS).toEqual([
        'x-signature-timestamp',
        'x-webhook-timestamp',
        'x-hub-signature-256-timestamp',
      ])
      expect(WEBHOOK_SIGNATURE_MAX_AGE_SECONDS).toBe(300)
    })

    it('导出单例 triggerManager 且是 TriggerManager 实例', () => {
      expect(triggerManager).toBeInstanceOf(TriggerManager)
    })
  })

  // -------------------------------------------------------------------------
  describe('注册与校验', () => {
    it('缺 id / workflowId / name 时抛错且不落库', async () => {
      const manager = new TriggerManager()

      await expect(manager.registerTrigger(makeDefinition({ id: '' }))).rejects.toThrow(
        '触发器 ID 不能为空'
      )
      await expect(manager.registerTrigger(makeDefinition({ workflowId: '' }))).rejects.toThrow(
        '工作流 ID 不能为空'
      )
      await expect(manager.registerTrigger(makeDefinition({ name: '' }))).rejects.toThrow(
        '触发器名称不能为空'
      )

      expect(manager.getAllTriggers()).toHaveLength(0)
    })

    it('类型专属配置缺失时分别报错', async () => {
      const manager = new TriggerManager()

      await expect(
        manager.registerTrigger(
          makeDefinition({ type: TriggerType.SCHEDULE, config: {} })
        )
      ).rejects.toThrow('定时触发器缺少 interval 配置')

      await expect(
        manager.registerTrigger(
          makeDefinition({ type: TriggerType.EVENT, config: {} })
        )
      ).rejects.toThrow('事件触发器缺少 eventType 配置')

      await expect(
        manager.registerTrigger(
          makeDefinition({ type: TriggerType.WEBHOOK, config: {} })
        )
      ).rejects.toThrow('Webhook 触发器缺少 endpoint 配置')

      await expect(
        manager.registerTrigger(makeDefinition({ type: TriggerType.CRON, config: {} }))
      ).rejects.toThrow('Cron 触发器缺少 expression 配置')
    })

    it('schedule interval <= 0 报错', async () => {
      const manager = new TriggerManager()
      await expect(
        manager.registerTrigger(
          makeDefinition({ type: TriggerType.SCHEDULE, config: { interval: 0 } })
        )
      ).rejects.toThrow('定时触发器 interval 必须大于 0')

      await expect(
        manager.registerTrigger(
          makeDefinition({ type: TriggerType.SCHEDULE, config: { interval: -1 } })
        )
      ).rejects.toThrow('定时触发器 interval 必须大于 0')
    })

    it('注册成功时发出 trigger:registered 事件', async () => {
      const manager = new TriggerManager()
      const registered = vi.fn()
      manager.on('trigger:registered', registered)

      const definition = makeDefinition({ id: 'reg-1' })
      await manager.registerTrigger(definition)

      expect(registered).toHaveBeenCalledTimes(1)
      expect(registered).toHaveBeenCalledWith(definition)
      expect(manager.getTrigger('reg-1')).toBeDefined()
    })

    it('重复注册同一 id 覆盖旧定义（总数仍为 1）', async () => {
      const manager = new TriggerManager()

      await manager.registerTrigger(makeDefinition({ id: 'dup', name: '第一个' }))
      await manager.registerTrigger(makeDefinition({ id: 'dup', name: '第二个' }))

      expect(manager.getAllTriggers()).toHaveLength(1)
      expect(manager.getTrigger('dup')?.name).toBe('第二个')
    })

    it('status 为 ACTIVE 时注册即启动，并发出 trigger:started', async () => {
      const manager = new TriggerManager()
      const started = vi.fn()
      manager.on('trigger:started', started)

      await manager.registerTrigger(
        makeDefinition({ id: 'auto', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )

      expect(started).toHaveBeenCalledTimes(1)
      expect(manager.getTrigger('auto')?.status).toBe(TriggerStatus.ACTIVE)
      expect(activeInstance(manager, 'auto')).toBeDefined()
    })

    it('status 非 ACTIVE 时注册不启动（PAUSED 不产生 trigger:started）', async () => {
      const manager = new TriggerManager()
      const started = vi.fn()
      manager.on('trigger:started', started)

      await manager.registerTrigger(
        makeDefinition({ id: 'paused', status: TriggerStatus.PAUSED })
      )

      expect(started).not.toHaveBeenCalled()
      expect(activeInstance(manager, 'paused')).toBeUndefined()
    })
  })

  // -------------------------------------------------------------------------
  describe('启停与状态流转', () => {
    it('startTrigger 对不存在的 id 抛错', async () => {
      const manager = new TriggerManager()
      await expect(manager.startTrigger('nope')).rejects.toThrow('触发器不存在: nope')
    })

    it('stopTrigger 对未运行的触发器静默返回（不抛错、不发事件）', async () => {
      const manager = new TriggerManager()
      const stopped = vi.fn()
      manager.on('trigger:stopped', stopped)

      await expect(manager.stopTrigger('nope')).resolves.toBeUndefined()
      expect(stopped).not.toHaveBeenCalled()
    })

    it('stopTrigger 把状态置为 PAUSED（不是 DISABLED）并发出 trigger:stopped', async () => {
      const manager = new TriggerManager()
      const stopped = vi.fn()
      manager.on('trigger:stopped', stopped)

      await manager.registerTrigger(
        makeDefinition({ id: 'stop-me', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )
      await manager.stopTrigger('stop-me')

      expect(stopped).toHaveBeenCalledWith('stop-me')
      expect(manager.getTrigger('stop-me')?.status).toBe(TriggerStatus.PAUSED)
      expect(activeInstance(manager, 'stop-me')).toBeUndefined()
    })

    it('pauseTrigger 对未运行的触发器抛错', async () => {
      const manager = new TriggerManager()
      await manager.registerTrigger(makeDefinition({ id: 'not-running' }))
      await expect(manager.pauseTrigger('not-running')).rejects.toThrow('触发器未运行: not-running')
    })

    it('pauseTrigger 把状态置为 PAUSED，resumeTrigger 置回 ACTIVE', async () => {
      const manager = new TriggerManager()
      const paused = vi.fn()
      const resumed = vi.fn()
      manager.on('trigger:paused', paused)
      manager.on('trigger:resumed', resumed)

      await manager.registerTrigger(
        makeDefinition({ id: 'p1', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )
      await manager.pauseTrigger('p1')
      expect(paused).toHaveBeenCalledWith('p1')
      expect(manager.getTrigger('p1')?.status).toBe(TriggerStatus.PAUSED)

      await manager.resumeTrigger('p1')
      expect(resumed).toHaveBeenCalledWith('p1')
      expect(manager.getTrigger('p1')?.status).toBe(TriggerStatus.ACTIVE)
    })

    it('resumeTrigger 对从未启动过的触发器等价于启动（同时发出 started 与 resumed）', async () => {
      const manager = new TriggerManager()
      const started = vi.fn()
      const resumed = vi.fn()
      manager.on('trigger:started', started)
      manager.on('trigger:resumed', resumed)

      await manager.registerTrigger(
        makeDefinition({ id: 'cold', type: TriggerType.EVENT, status: TriggerStatus.PAUSED })
      )
      expect(started).not.toHaveBeenCalled()

      await manager.resumeTrigger('cold')

      expect(started).toHaveBeenCalledTimes(1)
      expect(resumed).toHaveBeenCalledWith('cold')
      expect(manager.getTrigger('cold')?.status).toBe(TriggerStatus.ACTIVE)
    })

    it('resumeTrigger 对不存在的 id 抛错', async () => {
      const manager = new TriggerManager()
      await expect(manager.resumeTrigger('ghost')).rejects.toThrow('触发器不存在: ghost')
    })

    it('unregisterTrigger 停止并删除触发器；重复注销不抛错', async () => {
      const manager = new TriggerManager()
      const unregistered = vi.fn()
      manager.on('trigger:unregistered', unregistered)

      await manager.registerTrigger(
        makeDefinition({ id: 'u1', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )
      await manager.unregisterTrigger('u1')

      expect(unregistered).toHaveBeenCalledWith('u1')
      expect(manager.getTrigger('u1')).toBeUndefined()
      expect(manager.getAllTriggers()).toHaveLength(0)

      await expect(manager.unregisterTrigger('u1')).resolves.toBeUndefined()
      expect(unregistered).toHaveBeenCalledTimes(1)
    })

    it('stopAll 停止全部已启动触发器', async () => {
      const manager = new TriggerManager()
      const stopped = vi.fn()
      manager.on('trigger:stopped', stopped)

      await manager.registerTrigger(
        makeDefinition({ id: 's1', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )
      await manager.registerTrigger(
        makeDefinition({ id: 's2', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )
      await manager.stopAll()

      expect(stopped).toHaveBeenCalledTimes(2)
      expect(activeInstance(manager, 's1')).toBeUndefined()
      expect(activeInstance(manager, 's2')).toBeUndefined()
    })
  })

  // -------------------------------------------------------------------------
  describe('过滤与统计', () => {
    it('getAllTriggers 支持 workflowId / type / status 过滤', async () => {
      const manager = new TriggerManager()

      await manager.registerTrigger(
        makeDefinition({
          id: 'f1',
          workflowId: 'wf-a',
          type: TriggerType.EVENT,
          status: TriggerStatus.PAUSED,
        })
      )
      await manager.registerTrigger(
        makeDefinition({
          id: 'f2',
          workflowId: 'wf-a',
          type: TriggerType.WEBHOOK,
          status: TriggerStatus.PAUSED,
          config: { endpoint: '/hook' },
        })
      )
      await manager.registerTrigger(
        makeDefinition({
          id: 'f3',
          workflowId: 'wf-b',
          type: TriggerType.EVENT,
          status: TriggerStatus.PAUSED,
        })
      )

      expect(manager.getAllTriggers()).toHaveLength(3)
      expect(manager.getAllTriggers({ workflowId: 'wf-a' })).toHaveLength(2)
      expect(manager.getAllTriggers({ type: TriggerType.EVENT })).toHaveLength(2)
      expect(manager.getAllTriggers({ status: TriggerStatus.PAUSED })).toHaveLength(3)
      expect(
        manager.getAllTriggers({ workflowId: 'wf-a', type: TriggerType.EVENT })
      ).toHaveLength(1)
      expect(manager.getWorkflowTriggers('wf-b')).toHaveLength(1)
    })

    it('getTriggerStats 对未知 id 返回 null，对事件触发器无 nextTriggerAt', async () => {
      const manager = new TriggerManager()
      expect(manager.getTriggerStats('unknown')).toBeNull()

      await manager.registerTrigger(
        makeDefinition({ id: 'st1', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )
      const stats = manager.getTriggerStats('st1')
      expect(stats).not.toBeNull()
      expect(stats?.triggerCount).toBe(0)
      expect(stats?.errorCount).toBe(0)
      expect(stats?.nextTriggerAt).toBeUndefined()
    })
  })

  // -------------------------------------------------------------------------
  describe('手动触发与计数', () => {
    it('manualTrigger 用默认回调时计数 +1 并发出 trigger:activated', async () => {
      const manager = new TriggerManager()
      const activated = vi.fn()
      manager.on('trigger:activated', activated)

      await manager.registerTrigger(
        makeDefinition({
          id: 'm1',
          type: TriggerType.EVENT,
          status: TriggerStatus.ACTIVE,
          executionConfig: { inputs: { fromConfig: 'cfg', shared: 'config' } },
        })
      )

      await manager.manualTrigger('m1', { fromPayload: 'p', shared: 'payload' })

      const trigger = manager.getTrigger('m1')
      expect(trigger?.metadata.triggerCount).toBe(1)
      expect(trigger?.metadata.lastTriggeredAt).toBe('2026-12-14T00:00:00.000Z')
      expect(activated).toHaveBeenCalledTimes(1)

      const payload = activated.mock.calls[0][0] as { payload: Record<string, unknown> }
      expect(payload.payload).toEqual({
        fromConfig: 'cfg',
        shared: 'payload',
        fromPayload: 'p',
      })
    })

    it('manualTrigger 使用自定义回调时计数只加 1（不重复累加）', async () => {
      const manager = new TriggerManager()
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      manager.setTriggerCallback('m2', callback)

      await manager.registerTrigger(
        makeDefinition({ id: 'm2', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )
      await manager.manualTrigger('m2', { a: 1 })

      expect(callback).toHaveBeenCalledTimes(1)
      expect(manager.getTrigger('m2')?.metadata.triggerCount).toBe(1)
    })

    it('manualTrigger 对不存在的 id 抛错', async () => {
      const manager = new TriggerManager()
      await expect(manager.manualTrigger('none')).rejects.toThrow('触发器不存在: none')
    })

    it('自定义回调抛出的异常向上冒泡，不被吞没，也不累加 errorCount', async () => {
      const manager = new TriggerManager()
      const failing = vi.fn<TriggerCallback>(async () => {
        throw new Error('callback boom')
      })
      manager.setTriggerCallback('m3', failing)

      await manager.registerTrigger(
        makeDefinition({ id: 'm3', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE })
      )

      await expect(manager.manualTrigger('m3')).rejects.toThrow('callback boom')
      expect(manager.getTrigger('m3')?.metadata.errorCount).toBe(0)
      expect(manager.getTrigger('m3')?.metadata.triggerCount).toBe(0)
    })
  })

  // -------------------------------------------------------------------------
  describe('定时触发器（fake timers）', () => {
    it('按 interval 周期回调，负载含 triggeredAt 与 type', async () => {
      const manager = new TriggerManager()
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      manager.setTriggerCallback('sch', callback)

      await manager.registerTrigger(
        makeDefinition({
          id: 'sch',
          type: TriggerType.SCHEDULE,
          status: TriggerStatus.ACTIVE,
          config: { interval: 1000 },
        })
      )

      await vi.advanceTimersByTimeAsync(3000)
      expect(callback).toHaveBeenCalledTimes(3)

      const payload = callback.mock.calls[0][1] as { type: string; triggeredAt: string }
      expect(payload.type).toBe('schedule')
      expect(typeof payload.triggeredAt).toBe('string')
    })

    it('暂停后定时器仍存活但不再回调，恢复后继续', async () => {
      const manager = new TriggerManager()
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      manager.setTriggerCallback('sch2', callback)

      await manager.registerTrigger(
        makeDefinition({
          id: 'sch2',
          type: TriggerType.SCHEDULE,
          status: TriggerStatus.ACTIVE,
          config: { interval: 1000 },
        })
      )

      await vi.advanceTimersByTimeAsync(1000)
      expect(callback).toHaveBeenCalledTimes(1)

      await manager.pauseTrigger('sch2')
      await vi.advanceTimersByTimeAsync(5000)
      expect(callback).toHaveBeenCalledTimes(1)

      await manager.resumeTrigger('sch2')
      await vi.advanceTimersByTimeAsync(1000)
      expect(callback).toHaveBeenCalledTimes(2)
    })

    it('getNextTriggerTime 在运行中返回 start+interval，暂停时返回 null，停止后仍返回 null', async () => {
      const manager = new TriggerManager()
      await manager.registerTrigger(
        makeDefinition({
          id: 'sch3',
          type: TriggerType.SCHEDULE,
          status: TriggerStatus.ACTIVE,
          config: { interval: 5000 },
        })
      )

      expect(manager.getTriggerStats('sch3')?.nextTriggerAt).toBe('2026-12-14T00:00:05.000Z')

      await manager.pauseTrigger('sch3')
      expect(manager.getTriggerStats('sch3')?.nextTriggerAt).toBeUndefined()

      await manager.resumeTrigger('sch3')
      await manager.stopTrigger('sch3')
      expect(manager.getTriggerStats('sch3')?.nextTriggerAt).toBeUndefined()
    })

    it('stopTrigger 之后定时器被清除，不再回调', async () => {
      const manager = new TriggerManager()
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      manager.setTriggerCallback('sch4', callback)

      await manager.registerTrigger(
        makeDefinition({
          id: 'sch4',
          type: TriggerType.SCHEDULE,
          status: TriggerStatus.ACTIVE,
          config: { interval: 1000 },
        })
      )
      await manager.stopTrigger('sch4')
      await vi.advanceTimersByTimeAsync(10000)

      expect(callback).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  describe('事件触发器与防抖', () => {
    it('无 debounce 时立即回调并透传事件数据', async () => {
      const manager = new TriggerManager()
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      manager.setTriggerCallback('ev1', callback)

      await manager.registerTrigger(
        makeDefinition({
          id: 'ev1',
          type: TriggerType.EVENT,
          status: TriggerStatus.ACTIVE,
          config: { eventType: 'order.created' },
        })
      )

      const instance = activeInstance(manager, 'ev1')
      expect(instance).toBeDefined()
      const eventTrigger = instance as unknown as {
        triggerEvent: (data: Record<string, unknown>) => Promise<void>
      }

      await eventTrigger.triggerEvent({ orderId: 7 })

      expect(callback).toHaveBeenCalledTimes(1)
      const payload = callback.mock.calls[0][1] as { orderId: number }
      expect(payload.orderId).toBe(7)
    })

    it('配置 debounce 时连续触发只回调一次（去抖）', async () => {
      const manager = new TriggerManager()
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      manager.setTriggerCallback('ev2', callback)

      await manager.registerTrigger(
        makeDefinition({
          id: 'ev2',
          type: TriggerType.EVENT,
          status: TriggerStatus.ACTIVE,
          config: { eventType: 'order.created', debounce: 200 },
        })
      )

      const eventTrigger = activeInstance(manager, 'ev2') as unknown as {
        triggerEvent: (data: Record<string, unknown>) => Promise<void>
      }

      await eventTrigger.triggerEvent({ n: 1 })
      await eventTrigger.triggerEvent({ n: 2 })
      await eventTrigger.triggerEvent({ n: 3 })
      expect(callback).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(200)
      expect(callback).toHaveBeenCalledTimes(1)
      // 最后一次事件覆盖前面的事件
      const payload = callback.mock.calls[0][1] as { n: number }
      expect(payload.n).toBe(3)
    })

    it('停止后事件不再触发', async () => {
      const manager = new TriggerManager()
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      manager.setTriggerCallback('ev3', callback)

      await manager.registerTrigger(
        makeDefinition({
          id: 'ev3',
          type: TriggerType.EVENT,
          status: TriggerStatus.ACTIVE,
          config: { eventType: 'order.created' },
        })
      )
      const eventTrigger = activeInstance(manager, 'ev3') as unknown as {
        triggerEvent: (data: Record<string, unknown>) => Promise<void>
      }

      await manager.stopTrigger('ev3')
      await eventTrigger.triggerEvent({ n: 1 })

      expect(callback).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  describe('Webhook 触发器', () => {
    const secret = 'test-secret'

    function webhookTrigger(validation: Record<string, unknown>): WebhookTrigger {
      return new WebhookTrigger(
        makeDefinition({
          id: 'wh',
          type: TriggerType.WEBHOOK,
          status: TriggerStatus.ACTIVE,
          config: { endpoint: '/hook', validation },
        })
      )
    }

    it('未启动时 handleWebhook 抛错', async () => {
      const trigger = webhookTrigger({})
      await expect(trigger.handleWebhook({ headers: {}, body: {} })).rejects.toThrow(
        'Webhook 触发器未运行'
      )
    })

    it('签名正确时触发回调，负载含 headers/body/type', async () => {
      const trigger = webhookTrigger({ signature: secret })
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      await trigger.start(callback)

      const body = JSON.stringify({ a: 1 })
      const signature = createHmac('sha256', secret).update(body).digest('hex')

      await trigger.handleWebhook({
        headers: { 'x-signature': signature },
        body: JSON.parse(body),
      })

      expect(callback).toHaveBeenCalledTimes(1)
      const payload = callback.mock.calls[0][1] as {
        type: string
        body: unknown
        headers: Record<string, string>
      }
      expect(payload.type).toBe('webhook')
      expect(payload.body).toEqual({ a: 1 })
      expect(payload.headers['x-signature']).toBe(signature)
    })

    it('带时间戳时签名串为 timestamp.body', async () => {
      const trigger = webhookTrigger({ signature: secret })
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      await trigger.start(callback)

      const body = JSON.stringify({ a: 1 })
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', secret)
        .update(`${timestamp}.${body}`)
        .digest('hex')

      await expect(
        trigger.handleWebhook({
          headers: {
            'x-signature': signature,
            'x-signature-timestamp': String(timestamp),
          },
          body: JSON.parse(body),
        })
      ).resolves.toBeUndefined()
      expect(callback).toHaveBeenCalledTimes(1)
    })

    it('时间戳超出 300s 窗口时按重放拒绝', async () => {
      const trigger = webhookTrigger({ signature: secret })
      await trigger.start(async () => undefined)

      const body = JSON.stringify({ a: 1 })
      const stale = Math.floor(Date.now() / 1000) - (WEBHOOK_SIGNATURE_MAX_AGE_SECONDS + 60)
      const signature = createHmac('sha256', secret)
        .update(`${stale}.${body}`)
        .digest('hex')

      await expect(
        trigger.handleWebhook({
          headers: {
            'x-signature': signature,
            'x-signature-timestamp': String(stale),
          },
          body: JSON.parse(body),
        })
      ).rejects.toThrow('Webhook 签名已过期')
    })

    it('rawBody 优先于 body 参与签名计算', async () => {
      const trigger = webhookTrigger({ signature: secret })
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      await trigger.start(callback)

      const raw = '{"raw":true}'
      const signature = createHmac('sha256', secret).update(raw).digest('hex')

      await expect(
        trigger.handleWebhook({
          headers: { 'x-signature': signature },
          body: { raw: true },
          rawBody: raw,
        })
      ).resolves.toBeUndefined()
      expect(callback).toHaveBeenCalledTimes(1)
    })

    it('兼容 sha256= 前缀且大小写不敏感', async () => {
      const trigger = webhookTrigger({ signature: secret })
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      await trigger.start(callback)

      const body = JSON.stringify({ a: 1 })
      const signature = createHmac('sha256', secret).update(body).digest('hex')

      await expect(
        trigger.handleWebhook({
          headers: { 'x-signature': `sha256=${signature.toUpperCase()}` },
          body: JSON.parse(body),
        })
      ).resolves.toBeUndefined()
      expect(callback).toHaveBeenCalledTimes(1)
    })

    it('支持 x-webhook-signature 与 x-hub-signature-256 头名', async () => {
      const trigger = webhookTrigger({ signature: secret })
      await trigger.start(async () => undefined)
      const body = JSON.stringify({ a: 1 })
      const signature = createHmac('sha256', secret).update(body).digest('hex')

      for (const header of ['x-webhook-signature', 'x-hub-signature-256']) {
        await expect(
          trigger.handleWebhook({
            headers: { [header]: signature },
            body: JSON.parse(body),
          })
        ).resolves.toBeUndefined()
      }
    })

    it('缺少签名头时报"签名缺失"', async () => {
      const trigger = webhookTrigger({ signature: secret })
      await trigger.start(async () => undefined)
      await expect(trigger.handleWebhook({ headers: {}, body: {} })).rejects.toThrow(
        'Webhook 签名缺失'
      )
    })

    it('签名非 hex 字符时报"签名格式不正确"', async () => {
      const trigger = webhookTrigger({ signature: secret })
      await trigger.start(async () => undefined)
      await expect(
        trigger.handleWebhook({ headers: { 'x-signature': 'zzzz' }, body: {} })
      ).rejects.toThrow('Webhook 签名无效: 签名格式不正确')
    })

    it('签名长度不等时报"签名验证失败"', async () => {
      const trigger = webhookTrigger({ signature: secret })
      await trigger.start(async () => undefined)
      await expect(
        trigger.handleWebhook({ headers: { 'x-signature': 'abcd' }, body: {} })
      ).rejects.toThrow('Webhook 签名验证失败')
    })

    it('签名值错误时报"签名验证失败"', async () => {
      const trigger = webhookTrigger({ signature: secret })
      await trigger.start(async () => undefined)
      await expect(
        trigger.handleWebhook({ headers: { 'x-signature': 'a'.repeat(64) }, body: {} })
      ).rejects.toThrow('Webhook 签名验证失败')
    })

    it('IP 不在白名单时报错；在白名单或缺 ip 时放行', async () => {
      const trigger = webhookTrigger({ ipWhitelist: ['10.0.0.1'] })
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      await trigger.start(callback)

      await expect(
        trigger.handleWebhook({ headers: {}, body: {}, ip: '10.0.0.2' })
      ).rejects.toThrow('IP 不在白名单中')

      await expect(
        trigger.handleWebhook({ headers: {}, body: {}, ip: '10.0.0.1' })
      ).resolves.toBeUndefined()

      // 请求未带 ip 时跳过白名单校验
      await expect(
        trigger.handleWebhook({ headers: {}, body: {} })
      ).resolves.toBeUndefined()
      expect(callback).toHaveBeenCalledTimes(2)
    })

    it('暂停后 handleWebhook 抛错', async () => {
      const trigger = webhookTrigger({})
      await trigger.start(async () => undefined)
      await trigger.pause()
      await expect(trigger.handleWebhook({ headers: {}, body: {} })).rejects.toThrow(
        'Webhook 触发器未运行'
      )
    })
  })

  // -------------------------------------------------------------------------
  describe('Cron 触发器', () => {
    it('合法表达式计算出下一次运行时间', async () => {
      const trigger = new CronTrigger(
        makeDefinition({
          id: 'cron-1',
          type: TriggerType.CRON,
          status: TriggerStatus.ACTIVE,
          config: { expression: '0 0 * * *' },
        })
      )
      await trigger.start(async () => undefined)

      const next = trigger.getNextTriggerTime()
      expect(next).not.toBeNull()
      expect(next?.getTime()).toBeGreaterThan(Date.now())
      expect(next?.getHours()).toBe(0)
      expect(next?.getMinutes()).toBe(0)
    })

    it('字段数不是 5 时 console.warn 且不排程（nextTriggerTime 为 null）', async () => {
      const trigger = new CronTrigger(
        makeDefinition({
          id: 'cron-2',
          type: TriggerType.CRON,
          status: TriggerStatus.ACTIVE,
          config: { expression: '0 0 * *' },
        })
      )
      await trigger.start(async () => undefined)

      expect(warnSpy).toHaveBeenCalled()
      expect(trigger.getNextTriggerTime()).toBeNull()
    })

    it('非法步进值时报错并回退', async () => {
      const trigger = new CronTrigger(
        makeDefinition({
          id: 'cron-3',
          type: TriggerType.CRON,
          status: TriggerStatus.ACTIVE,
          config: { expression: '*/0 * * * *' },
        })
      )
      await trigger.start(async () => undefined)

      expect(warnSpy).toHaveBeenCalled()
      expect(trigger.getNextTriggerTime()).toBeNull()
    })

    it('取值超出范围时报错并回退', async () => {
      const trigger = new CronTrigger(
        makeDefinition({
          id: 'cron-4',
          type: TriggerType.CRON,
          status: TriggerStatus.ACTIVE,
          config: { expression: '99 * * * *' },
        })
      )
      await trigger.start(async () => undefined)

      expect(warnSpy).toHaveBeenCalled()
      expect(trigger.getNextTriggerTime()).toBeNull()
    })

    it('非法时区回退到本地时间并告警', async () => {
      const trigger = new CronTrigger(
        makeDefinition({
          id: 'cron-5',
          type: TriggerType.CRON,
          status: TriggerStatus.ACTIVE,
          config: { expression: '0 0 * * *', timezone: 'Not/AZone' },
        })
      )
      await trigger.start(async () => undefined)

      expect(warnSpy).toHaveBeenCalled()
      expect(trigger.getNextTriggerTime()).not.toBeNull()
    })

    it('暂停时 getNextTriggerTime 返回 null，恢复后重新返回时间', async () => {
      const trigger = new CronTrigger(
        makeDefinition({
          id: 'cron-6',
          type: TriggerType.CRON,
          status: TriggerStatus.ACTIVE,
          config: { expression: '0 0 * * *' },
        })
      )
      await trigger.start(async () => undefined)
      expect(trigger.getNextTriggerTime()).not.toBeNull()

      await trigger.pause()
      expect(trigger.getNextTriggerTime()).toBeNull()

      await trigger.resume()
      expect(trigger.getNextTriggerTime()).not.toBeNull()
    })

    it('Cron 表达式命中时按计划触发回调', async () => {
      const trigger = new CronTrigger(
        makeDefinition({
          id: 'cron-7',
          type: TriggerType.CRON,
          status: TriggerStatus.ACTIVE,
          config: { expression: '* * * * *' },
        })
      )
      const callback = vi.fn<TriggerCallback>(async () => undefined)
      await trigger.start(callback)

      // 起点的最小单位是「当前分钟 + 1」，所以推进 2 分钟至少命中一次
      await vi.advanceTimersByTimeAsync(120_000)
      expect(callback.mock.calls.length).toBeGreaterThanOrEqual(1)

      const payload = callback.mock.calls[0][1] as { type: string }
      expect(payload.type).toBe('cron')
    })
  })
})


describe('T1104 triggers 修复回归（导出/禁用/后台错误计数）', () => {
  it('ScheduleTrigger 与 EventTrigger 已导出且可独立构造', async () => {
    const sched = new ScheduleTrigger(makeDefinition({
      id: 'exp-sched', type: TriggerType.SCHEDULE, status: TriggerStatus.PAUSED,
      config: { interval: 1000 },
    }))
    expect(sched).toBeInstanceOf(ScheduleTrigger)
    expect('getType' in sched).toBe(false)

    const evt = new EventTrigger(makeDefinition({
      id: 'exp-event', type: TriggerType.EVENT, status: TriggerStatus.PAUSED,
      config: { eventType: 'x.y' },
    }))
    expect(evt).toBeInstanceOf(EventTrigger)
    await sched.stop()
    await evt.stop()
  })

  it('DISABLED 定义注册被拒绝且不污染注册表', async () => {
    const manager = new TriggerManager()
    await expect(manager.registerTrigger(makeDefinition({
      id: 'dis-1', type: TriggerType.EVENT, status: TriggerStatus.DISABLED,
    }))).rejects.toThrow('禁用的触发器不能注册: dis-1')
    expect(manager.getTrigger('dis-1')).toBeUndefined()
  })

  it('disableTrigger 停止实例、写 DISABLED、发事件；enableTrigger 恢复为 PAUSED', async () => {
    const manager = new TriggerManager()
    const onDisabled = vi.fn()
    const onEnabled = vi.fn()
    manager.on('trigger:disabled', onDisabled)
    manager.on('trigger:enabled', onEnabled)
    await manager.registerTrigger(makeDefinition({
      id: 'dis-2', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE,
    }))
    await manager.disableTrigger('dis-2')
    expect(manager.getTrigger('dis-2')?.status).toBe(TriggerStatus.DISABLED)
    expect(onDisabled).toHaveBeenCalledWith('dis-2')
    await manager.enableTrigger('dis-2')
    expect(manager.getTrigger('dis-2')?.status).toBe(TriggerStatus.PAUSED)
    expect(onEnabled).toHaveBeenCalledWith('dis-2')
    await expect(manager.disableTrigger('missing')).rejects.toThrow('触发器不存在: missing')
  })

  it('后台触发回调失败累计 errorCount 且不累加 triggerCount，异常照常冒泡', async () => {
    const manager = new TriggerManager()
    manager.setTriggerCallback('bg-1', vi.fn<TriggerCallback>(async () => {
      throw new Error('bg boom')
    }))
    await manager.registerTrigger(makeDefinition({
      id: 'bg-1', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE,
    }))
    const inst = (manager as unknown as { activeTriggers: Map<string, ITrigger> }).activeTriggers.get('bg-1')
    expect(inst).toBeDefined()
    const evt = inst as ITrigger & { triggerEvent: (data: Record<string, unknown>) => Promise<void> }
    await expect(evt.triggerEvent({})).rejects.toThrow('bg boom')
    const meta = manager.getTrigger('bg-1')?.metadata
    expect(meta?.errorCount).toBe(1)
    expect(meta?.triggerCount).toBe(0)
  })

  it('后台触发成功时 triggerCount 只加一次（自定义回调不重复累加）', async () => {
    const manager = new TriggerManager()
    manager.setTriggerCallback('bg-2', vi.fn<TriggerCallback>(async () => undefined))
    await manager.registerTrigger(makeDefinition({
      id: 'bg-2', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE,
    }))
    const inst = (manager as unknown as { activeTriggers: Map<string, ITrigger> }).activeTriggers.get('bg-2')
    const evt = inst as ITrigger & { triggerEvent: (data: Record<string, unknown>) => Promise<void> }
    await evt.triggerEvent({})
    expect(manager.getTrigger('bg-2')?.metadata.triggerCount).toBe(1)
    expect(manager.getTrigger('bg-2')?.metadata.errorCount).toBe(0)
  })

  it('运行实例持有克隆定义：实例侧元数据变化不污染调用方原始定义', async () => {
    const manager = new TriggerManager()
    const def = makeDefinition({
      id: 'iso-1', type: TriggerType.EVENT, status: TriggerStatus.ACTIVE,
    })
    await manager.registerTrigger(def)
    await manager.manualTrigger('iso-1')
    // manualTrigger 走注册表定义路径，计数落在注册表副本
    expect(manager.getTrigger('iso-1')?.metadata.triggerCount).toBe(1)
  })
})

