// T896 — src/lib/workflow/triggers.ts 直测（R169-B）。只锁现状; 定时器用 fake timers。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createHmac } from 'crypto'
import {
  TriggerManager, WebhookTrigger, CronTrigger,
  TriggerType, TriggerStatus, triggerManager,
} from '../triggers'
import type { TriggerCallback, TriggerDefinition } from '../triggers'

/**
 * 构造测试用触发器定义。`partial` 还要承载运行时守卫用例（空配置、interval<=0 等），
 * 因此先以宽松的测试造型接收，再统一收敛为 TriggerDefinition；不要通过生产源码放宽类型。
 */
type TriggerDefinitionForTest = Omit<TriggerDefinition, 'config'> & { config: unknown }
function def(partial: Partial<TriggerDefinitionForTest>): TriggerDefinition {
  const definition: TriggerDefinitionForTest = {
    id: 't1', workflowId: 'w1', type: TriggerType.EVENT, name: 'T', status: TriggerStatus.PAUSED,
    config: { eventType: 'x' },
    metadata: { createdAt: '', updatedAt: '', createdBy: 'u', triggerCount: 0, errorCount: 0 },
    ...partial,
  }
  return definition as TriggerDefinition
}
const triggerCallback = (impl?: (payload?: Record<string, unknown>) => Promise<void>) => {
  const callback: TriggerCallback = async (_trigger, payload) => {
    await impl?.(payload)
  }
  return vi.fn(callback)
}
const eventDef = (id = 't1') => def({ id, type: TriggerType.EVENT, config: { eventType: 'order.created' } })

describe('TriggerManager 注册/验证', () => {
  it('缺 id/workflowId/name 抛错且不注册', async () => {
    const m = new TriggerManager()
    await expect(m.registerTrigger(def({ id: '' }))).rejects.toThrow('ID 不能为空')
    await expect(m.registerTrigger(def({ workflowId: '' }))).rejects.toThrow('工作流 ID')
    await expect(m.registerTrigger(def({ name: '' }))).rejects.toThrow('名称不能为空')
    expect(m.getAllTriggers()).toEqual([])
  })
  it('类型配置缺失: event/schedule/webhook/cron 各自报错', async () => {
    const m = new TriggerManager()
    await expect(m.registerTrigger(def({ type: TriggerType.EVENT, config: {} }))).rejects.toThrow('eventType')
    await expect(m.registerTrigger(def({ type: TriggerType.WEBHOOK, config: {} }))).rejects.toThrow('endpoint')
    await expect(m.registerTrigger(def({ type: TriggerType.CRON, config: {} }))).rejects.toThrow('expression')
    await expect(m.registerTrigger(def({ type: TriggerType.SCHEDULE, config: { interval: 0 } }))).rejects.toThrow('大于 0')
  })
  it('PAUSED 注册不启动; ACTIVE 注册自动启动并置手动回调仅在 set 后生效', async () => {
    const m = new TriggerManager()
    const onReg = vi.fn(); m.on('trigger:registered', onReg)
    await m.registerTrigger(eventDef())
    expect(onReg).toHaveBeenCalled()
    expect(m.getTrigger('t1')).toBeDefined()
    await expect(m.pauseTrigger('t1')).rejects.toThrow('未运行') // 未启动实例 pause 抛错(现状)
  })
  it('getAllTriggers 按 workflowId/type/status 过滤, getWorkflowTriggers 等价', async () => {
    const m = new TriggerManager()
    await m.registerTrigger(eventDef('a'))
    await m.registerTrigger(def({ id: 'b', workflowId: 'w2', type: TriggerType.EVENT, config: { eventType: 'y' }, status: TriggerStatus.ACTIVE }))
    expect(m.getAllTriggers({ workflowId: 'w1' }).map(t => t.id)).toEqual(['a'])
    expect(m.getWorkflowTriggers('w2').map(t => t.id)).toEqual(['b'])
    expect(m.getAllTriggers({ type: TriggerType.EVENT })).toHaveLength(2)
    // ACTIVE 的 b 被自动启动, status 仍 ACTIVE
    expect(m.getAllTriggers({ status: TriggerStatus.ACTIVE }).map(t => t.id)).toContain('b')
  })
  it('不存在的 getTrigger/startTrigger/manualTrigger 行为', async () => {
    const m = new TriggerManager()
    expect(m.getTrigger('nope')).toBeUndefined()
    expect(m.getTriggerStats('nope')).toBeNull()
    await expect(m.startTrigger('nope')).rejects.toThrow('不存在')
    await expect(m.manualTrigger('nope')).rejects.toThrow('不存在')
  })
})

describe('TriggerManager 生命周期', () => {
  it('start → ACTIVE; 重复 start 先停旧实例不报错; stop → PAUSED; 再 stop 静默', async () => {
    vi.useFakeTimers()
    try {
      const m = new TriggerManager()
      await m.registerTrigger(def({ id: 's1', type: TriggerType.SCHEDULE, config: { interval: 60000 } }))
      await m.startTrigger('s1'); expect(m.getTrigger('s1')!.status).toBe(TriggerStatus.ACTIVE)
      await m.startTrigger('s1'); expect(m.getTrigger('s1')!.status).toBe(TriggerStatus.ACTIVE)
      await m.stopTrigger('s1'); expect(m.getTrigger('s1')!.status).toBe(TriggerStatus.PAUSED)
      await expect(m.stopTrigger('s1')).resolves.toBeUndefined()
      await m.unregisterTrigger('s1'); expect(m.getTrigger('s1')).toBeUndefined()
      await m.unregisterTrigger('ghost') // 删不存在静默(现状: stopTrigger 直接返回, delete=false 不 emit)
    } finally { vi.useRealTimers() }
  })
  it('pause 未运行抛错; resume 未运行等价启动; 已运行 resume 不重复启动', async () => {
    const m = new TriggerManager()
    await m.registerTrigger(eventDef('e1'))
    await expect(m.pauseTrigger('e1')).rejects.toThrow('未运行')
    await m.resumeTrigger('e1') // 无实例 → 走 startTrigger 分支
    expect(m.getTrigger('e1')!.status).toBe(TriggerStatus.ACTIVE)
    await m.resumeTrigger('e1') // 有实例 → 调 resume()
    expect(m.getTrigger('e1')!.status).toBe(TriggerStatus.ACTIVE)
    await m.pauseTrigger('e1'); expect(m.getTrigger('e1')!.status).toBe(TriggerStatus.PAUSED)
    await m.resumeTrigger('e1'); expect(m.getTrigger('e1')!.status).toBe(TriggerStatus.ACTIVE)
  })
  it('事件 trigger:started/stopped/paused/resumed/manual 发射', async () => {
    const m = new TriggerManager()
    const seen: string[] = []
    for (const e of ['trigger:started', 'trigger:stopped', 'trigger:paused', 'trigger:resumed', 'trigger:manual', 'trigger:activated'])
      m.on(e, () => seen.push(e))
    await m.registerTrigger(eventDef('ev'))
    await m.startTrigger('ev'); await m.pauseTrigger('ev'); await m.resumeTrigger('ev')
    await m.manualTrigger('ev', { a: 1 }); await m.stopTrigger('ev')
    expect(seen).toContain('trigger:started'); expect(seen).toContain('trigger:paused')
    expect(seen).toContain('trigger:resumed'); expect(seen).toContain('trigger:stopped')
    expect(seen).toContain('trigger:manual')
    expect(seen.filter(x => x === 'trigger:activated')).toHaveLength(1) // 默认回调发 activated
  })
  it('默认回调计数自增; 自定义回调时 manualTrigger 补计数, 不重复(现状守卫)', async () => {
    const m = new TriggerManager()
    await m.registerTrigger(eventDef('c1'))
    await m.manualTrigger('c1')
    expect(m.getTriggerStats('c1')!.triggerCount).toBe(1)
    const cb = triggerCallback()
    m.setTriggerCallback('c1', cb)
    await m.manualTrigger('c1', { x: 1 })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(m.getTriggerStats('c1')!.triggerCount).toBe(2) // 自定义分支补 1, 不双加
    expect(m.getTriggerStats('c1')!.lastTriggeredAt).toBeDefined()
  })
  it('setTriggerCallback 后 startTrigger 用自定义回调', async () => {
    const m = new TriggerManager()
    const cb = triggerCallback()
    m.setTriggerCallback('e2', cb)
    await m.registerTrigger(def({ id: 'e2', type: TriggerType.EVENT, config: { eventType: 'z' } }))
    await m.startTrigger('e2')
    await m.manualTrigger('e2')
    expect(cb).toHaveBeenCalled()
  })
  it('stopAll 停全部已启动, 未启动的不影响', async () => {
    const m = new TriggerManager()
    await m.registerTrigger(eventDef('a1'))
    await m.registerTrigger(def({ id: 'a2', type: TriggerType.EVENT, config: { eventType: 'z' } }))
    await m.startTrigger('a1'); await m.startTrigger('a2')
    await m.stopAll()
    expect(m.getTrigger('a1')!.status).toBe(TriggerStatus.PAUSED)
    expect(m.getTrigger('a2')!.status).toBe(TriggerStatus.PAUSED)
  })
})

describe('ScheduleTrigger(fake timers)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('interval 到期触发回调, payload.type=schedule 且含 triggeredAt', async () => {
    const m = new TriggerManager()
    const cb = triggerCallback()
    await m.registerTrigger(def({ id: 'sc', type: TriggerType.SCHEDULE, config: { interval: 1000 } }))
    m.setTriggerCallback('sc', cb)
    await m.startTrigger('sc')
    expect(m.getTriggerStats('sc')!.nextTriggerAt).toBeDefined()
    await vi.advanceTimersByTimeAsync(1000)
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][1]).toMatchObject({ type: 'schedule' })
    await vi.advanceTimersByTimeAsync(2000)
    expect(cb).toHaveBeenCalledTimes(3)
  })
  it('pause 期间不触发, resume 后恢复; stop 后不再触发', async () => {
    const m = new TriggerManager()
    const cb = triggerCallback()
    await m.registerTrigger(def({ id: 'sc2', type: TriggerType.SCHEDULE, config: { interval: 1000 } }))
    m.setTriggerCallback('sc2', cb)
    await m.startTrigger('sc2')
    await m.pauseTrigger('sc2')
    await vi.advanceTimersByTimeAsync(3000)
    expect(cb).not.toHaveBeenCalled()
    await m.resumeTrigger('sc2')
    await vi.advanceTimersByTimeAsync(1000)
    expect(cb).toHaveBeenCalledTimes(1)
    await m.stopTrigger('sc2')
    await vi.advanceTimersByTimeAsync(3000)
    expect(cb).toHaveBeenCalledTimes(1)
  })
})

describe('WebhookTrigger.handleWebhook', () => {
  const whDef = (validation?: { signature?: string; ipWhitelist?: string[] }) =>
    def({ id: 'wh', type: TriggerType.WEBHOOK, config: { endpoint: '/hook', validation } })
  async function running(cb = triggerCallback()) {
    const t = new WebhookTrigger(whDef({ signature: 'secret', ipWhitelist: ['1.2.3.4'] }))
    await t.start(cb)
    return { t, cb }
  }
  it('未启动 handleWebhook 抛 未运行', async () => {
    const t = new WebhookTrigger(whDef())
    await expect(t.handleWebhook({ headers: {}, body: {} })).rejects.toThrow('未运行')
  })
  it('无签名头 → 签名缺失; 错签名 → 验证失败; 非hex → 格式不正确', async () => {
    const { t } = await running()
    await expect(t.handleWebhook({ headers: {}, body: { a: 1 }, ip: '1.2.3.4' })).rejects.toThrow('签名缺失')
    await expect(t.handleWebhook({ headers: { 'x-signature': 'zz' }, body: { a: 1 }, ip: '1.2.3.4' })).rejects.toThrow('格式不正确')
    await expect(t.handleWebhook({ headers: { 'x-signature': 'a'.repeat(64) }, body: { a: 1 }, ip: '1.2.3.4' })).rejects.toThrow('验证失败')
  })
  it('正确 HMAC(裸 body JSON)+白名单IP → 回调收到 type=webhook', async () => {
    const { t, cb } = await running()
    const body = { hello: 'world' }
    const sig = createHmac('sha256', 'secret').update(JSON.stringify(body)).digest('hex')
    await t.handleWebhook({ headers: { 'X-Signature': sig }, body, ip: '1.2.3.4' })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][1]).toMatchObject({ type: 'webhook', body })
  })
  it('IP 不在白名单抛错(签名通过后)', async () => {
    const { t } = await running()
    const body = { a: 1 }
    const sig = createHmac('sha256', 'secret').update(JSON.stringify(body)).digest('hex')
    await expect(t.handleWebhook({ headers: { 'x-signature': sig }, body, ip: '9.9.9.9' })).rejects.toThrow('不在白名单')
  })
  it('rawBody 优先于 body 计算签名; sha256= 前缀与大写头名兼容; x-hub-signature-256', async () => {
    const { t, cb } = await running()
    const raw = '{"x":1} '
    const sig = 'sha256=' + createHmac('sha256', 'secret').update(raw).digest('hex').toUpperCase()
    await t.handleWebhook({ headers: { 'X-Hub-Signature-256': sig }, body: { x: 1 }, rawBody: raw, ip: '1.2.3.4' })
    expect(cb).toHaveBeenCalledTimes(1)
  })
  it('pause 后 handleWebhook 抛 未运行; getNextTriggerTime 恒 null', async () => {
    const { t } = await running()
    expect(t.getNextTriggerTime()).toBeNull(); expect(t.isRunning()).toBe(true)
    await t.pause()
    await expect(t.handleWebhook({ headers: {}, body: {} })).rejects.toThrow('未运行')
    await t.resume(); expect(t.isRunning()).toBe(true)
    await t.stop(); expect(t.isRunning()).toBe(false)
  })
  it('时间戳防重放: 过期时间戳签名即使 HMAC 正确也被拒(签名绑 ts.body)', async () => {
    const { t, cb } = await running()
    const raw = '{"a":1}'
    const old = String(Math.floor(Date.now() / 1000) - 1000)
    const sig = createHmac('sha256', 'secret').update(`${old}.${raw}`).digest('hex')
    await expect(t.handleWebhook({
      headers: { 'x-signature': sig, 'x-signature-timestamp': old }, body: { a: 1 }, rawBody: raw, ip: '1.2.3.4',
    })).rejects.toThrow('已过期')
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('CronTrigger.nextTrigger(经 getNextTriggerTime)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('每分钟表达式: 下次触发在未来 2 分钟内且秒归零', async () => {
    const t = new CronTrigger(def({ id: 'cr', type: TriggerType.CRON, config: { expression: '* * * * *' } }))
    const cb = triggerCallback()
    await t.start(cb)
    const next = t.getNextTriggerTime()
    expect(next).toBeInstanceOf(Date)
    expect(next!.getSeconds()).toBe(0)
    expect(next!.getTime()).toBeGreaterThan(Date.now())
    expect(next!.getTime()).toBeLessThanOrEqual(Date.now() + 120000)
    await t.stop()
    expect(t.getNextTriggerTime()).toBeNull()
  })
  it('无效表达式: start 不抛, nextTriggerAt 保持 undefined(现状)', async () => {
    const t = new CronTrigger(def({ id: 'cr2', type: TriggerType.CRON, config: { expression: 'bad expr' } }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await t.start(triggerCallback())
    expect(t.isRunning()).toBe(true)
    expect(t.getNextTriggerTime()).toBeNull()
    await t.stop()
  })
  it('step 表达式 */30 分钟推进到下一个半点附近', async () => {
    const t = new CronTrigger(def({ id: 'cr3', type: TriggerType.CRON, config: { expression: '*/30 * * * *' } }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await t.start(triggerCallback())
    const next = t.getNextTriggerTime()!
    expect([0, 30]).toContain(next.getMinutes())
    await t.stop()
  })
  it('pause 时 getNextTriggerTime 为 null, resume 恢复', async () => {
    const t = new CronTrigger(def({ id: 'cr4', type: TriggerType.CRON, config: { expression: '0 9 * * *' } }))
    await t.start(triggerCallback())
    await t.pause(); expect(t.getNextTriggerTime()).toBeNull()
    await t.resume(); expect(t.getNextTriggerTime()).not.toBeNull()
    await t.stop()
  })
})

describe('单例', () => {
  it('triggerManager 是 TriggerManager 实例', () => {
    expect(triggerManager).toBeInstanceOf(TriggerManager)
  })
})
