// T896 — src/lib/monitoring/alert-manager.ts 直测（R169-B）。只锁现状。
// AlertSystem 用假对象(sendAlert vi.fn); 升级检查 interval 用 fake timers。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  AlertManager, ALERT_LEVELS, DEFAULT_ALERT_RULES,
  createSilenceRule, formatAlertForDisplay, formatAlertStatsForDisplay,
  createAlertManager, getAlertManager,
} from '../alert-manager'
import type { AlertRule, AlertRecord } from '../alert-manager'
import type { AlertSystem } from '../alerts'

type SendResults = Record<'slack' | 'email' | 'webhook' | 'discord' | 'telegram', boolean>
const ALL_TRUE: SendResults = { slack: true, email: true, webhook: true, discord: true, telegram: true }
const ALL_FALSE: SendResults = { slack: false, email: false, webhook: false, discord: false, telegram: false }

function fakeSystem(result: SendResults = ALL_TRUE) {
  return { sendAlert: vi.fn(async () => result) } as unknown as AlertSystem & { sendAlert: ReturnType<typeof vi.fn> }
}
function rule(partial: Partial<AlertRule> = {}): AlertRule {
  return {
    id: 'r1', name: 'CPU 高', description: 'cpu>90', level: 'p1', channels: ['email'], enabled: true,
    condition: m => (m['cpu'] as number) > 90, ...partial,
  }
}
let mgr: AlertManager; let sys: ReturnType<typeof fakeSystem>
afterEach(() => { mgr?.destroy(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('构造与规则管理', () => {
  beforeEach(() => { sys = fakeSystem(); mgr = new AlertManager(sys) })
  it('构造装入 DEFAULT_ALERT_RULES 全部', () => {
    expect(mgr.getAllRules()).toHaveLength(DEFAULT_ALERT_RULES.length)
    expect(mgr.getRule(DEFAULT_ALERT_RULES[0].id)).toBeDefined()
  })
  it('addRule 同 id 覆盖; removeRule 返回布尔; 不存在的返回 false', () => {
    mgr.addRule(rule({ id: 'x', name: 'X1' }))
    mgr.addRule(rule({ id: 'x', name: 'X2' }))
    expect(mgr.getRule('x')!.name).toBe('X2')
    expect(mgr.getAllRules().filter(r => r.id === 'x')).toHaveLength(1)
    expect(mgr.removeRule('x')).toBe(true); expect(mgr.removeRule('x')).toBe(false)
    expect(mgr.getRule('x')).toBeUndefined()
  })
  it('addRule 存副本: 改原对象不影响内部(防共享引用回归)', () => {
    const r = rule({ id: 'cp' }); mgr.addRule(r)
    r.enabled = false
    expect(mgr.getRule('cp')!.enabled).toBe(true)
  })
  it('两实例 DEFAULT 规则互不影响(复制语义锁定)', () => {
    const a = new AlertManager(fakeSystem()); const b = new AlertManager(fakeSystem())
    a.setRuleEnabled(DEFAULT_ALERT_RULES[0].id, false)
    expect(b.getRule(DEFAULT_ALERT_RULES[0].id)!.enabled).toBe(true)
    a.destroy(); b.destroy()
  })
  it('setRuleEnabled 不存在 false, 存在 true; 禁用后 evaluate 不触发', async () => {
    mgr.addRule(rule())
    expect(mgr.setRuleEnabled('nope', false)).toBe(false)
    expect(mgr.setRuleEnabled('r1', false)).toBe(true)
    expect(mgr.evaluate({ cpu: 99 })).toEqual([])
    mgr.setRuleEnabled('r1', true)
    expect(mgr.evaluate({ cpu: 99 })).toHaveLength(1)
  })
  it('ALERT_LEVELS 四级 priority/emoji 与自动升级时间(p0=0,p3=undefined)', () => {
    expect(ALERT_LEVELS.p0.autoEscalateAfter).toBe(0)
    expect(ALERT_LEVELS.p1.autoEscalateAfter).toBe(300000)
    expect(ALERT_LEVELS.p3.autoEscalateAfter).toBeUndefined()
    expect(['p0','p1','p2','p3'].map(k => ALERT_LEVELS[k as 'p0'].emoji)).toHaveLength(4)
  })
})

describe('evaluate 触发与去重计数', () => {
  beforeEach(() => { sys = fakeSystem(); mgr = new AlertManager(sys) })
  it('条件不命中返回空', () => {
    mgr.addRule(rule())
    expect(mgr.evaluate({ cpu: 10 })).toEqual([])
    expect(mgr.evaluate({})).toEqual([]) // 默认规则也需要数值字段
  })
  it('命中产生告警: level/message(count=1), 异步发送回填 sendResults', async () => {
    mgr.addRule(rule())
    const [a] = mgr.evaluate({ cpu: 95 })
    expect(a.level).toBe('p1'); expect(a.count).toBe(1)
    expect(a.message).toContain('CPU 高')
    await vi.waitFor(() => expect(a.sendResults).toEqual(ALL_TRUE))
    expect(sys.sendAlert).toHaveBeenCalledTimes(1)
  })
  it('重复 evaluate 同规则: count 递增, activeAlerts 仍 1 条同 id 规则', () => {
    mgr.addRule(rule())
    mgr.evaluate({ cpu: 95 }); mgr.evaluate({ cpu: 96 }); mgr.evaluate({ cpu: 97 })
    const act = mgr.getActiveAlerts().filter(x => x.ruleId === 'r1')
    expect(act).toHaveLength(1); expect(act[0].count).toBe(3)
    expect(mgr.getAlertHistory(10)).toHaveLength(3) // 历史保留每条
  })
  it('默认规则 LCP: 5000→p0, 3000→p2, 2000→不触发; 自我节流怪癖首发即被压制', async () => {
    const [c] = mgr.evaluate({ LCP: 5000 })
    expect(c.ruleId).toBe('lcp-critical'); expect(c.level).toBe('p0')
    const [w] = mgr.evaluate({ LCP: 3000 })
    expect(w.ruleId).toBe('lcp-warning')
    expect(mgr.evaluate({ LCP: 2000 }).map(a => a.ruleId)).not.toContain('lcp-warning')
    expect(mgr.evaluate({ FID: 400 }).map(a => a.ruleId)).toContain('fid-critical')
    expect(mgr.evaluate({ CLS: 0.3 }).map(a => a.ruleId)).toContain('cls-critical')
    await vi.waitFor(() => expect(c.suppressed).toBe(true))
    expect(c.sendResults).toEqual(ALL_FALSE)
    expect(sys.sendAlert).not.toHaveBeenCalled()
  })
  it('sendAlert 抛错不使 evaluate 抛错(console.error 被吞)', async () => {
    mgr.addRule(rule())
    sys.sendAlert.mockRejectedValue(new Error('smtp down'))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => mgr.evaluate({ cpu: 99 })).not.toThrow()
    await vi.waitFor(() => expect(errSpy).toHaveBeenCalled())
  })
  it('throttle 自我匹配怪癖: 带 throttleMs 的规则永不发送(slice(-1) 恒为自己)', async () => {
    mgr.addRule(rule({ throttleMs: 60000 }))
    const [a1] = mgr.evaluate({ cpu: 99 })
    await vi.waitFor(() => expect(a1.suppressed).toBe(true))
    expect(sys.sendAlert).not.toHaveBeenCalled()
    const [a2] = mgr.evaluate({ cpu: 99 })
    await vi.waitFor(() => expect(a2.suppressed).toBe(true))
    expect(sys.sendAlert).not.toHaveBeenCalled()
    // 对照: 无 throttleMs 的规则正常发送
    mgr.addRule(rule({ id: 'r2', condition: m => (m['mem'] as number) > 90 }))
    mgr.evaluate({ mem: 99 })
    await vi.waitFor(() => expect(sys.sendAlert).toHaveBeenCalledTimes(1))
  })


})

describe('acknowledge/resolve/stats', () => {
  beforeEach(() => { sys = fakeSystem(); mgr = new AlertManager(sys); mgr.addRule(rule()) })
  it('未知 id ack/resolve 均 false', () => {
    expect(mgr.acknowledgeAlert('nope', 'bob')).toBe(false)
    expect(mgr.resolveAlert('nope')).toBe(false)
  })
  it('ack 记 acknowledgedBy/At; resolve 后 active 移除, stats.resolvedAlerts 计入', async () => {
    const [a] = mgr.evaluate({ cpu: 99 })
    expect(mgr.acknowledgeAlert(a.id, 'alice')).toBe(true)
    expect(a.acknowledgedBy).toBe('alice'); expect(a.acknowledgedAt).toBeInstanceOf(Date)
    expect(mgr.getStats().activeAlerts).toBe(1)
    expect(mgr.resolveAlert(a.id)).toBe(true)
    expect(mgr.getActiveAlerts()).toEqual([])
    await vi.waitFor(() => expect(mgr.getStats().resolvedAlerts).toBe(1))
    expect(mgr.getStats().avgResponseTime).toBeGreaterThanOrEqual(0)
  })
  it('resolve 后再次 evaluate 同规则 count 从 1 重置(active 已删)', () => {
    const [a] = mgr.evaluate({ cpu: 99 }); mgr.resolveAlert(a.id)
    const [b] = mgr.evaluate({ cpu: 99 })
    expect(b.count).toBe(1)
  })
  it('getStats byLevel/byChannel/topAlerts 聚合', async () => {
    mgr.evaluate({ LCP: 5000 }); mgr.evaluate({ cpu: 99 })
    await vi.waitFor(() => expect(sys.sendAlert).toHaveBeenCalledTimes(1))
    const s = mgr.getStats()
    expect(s.totalAlerts).toBe(2); expect(s.byLevel.p0).toBe(1); expect(s.byLevel.p1).toBe(1)
    expect(s.byChannel.email).toBe(1) // LCP 被自我节流, 仅 cpu 规则实际发送
    expect(s.topAlerts.map(t => t.count)).toEqual([1, 1])
  })
  it('空状态 stats 全零 byLevel/byChannel 五键齐全 avgResponseTime=0', () => {
    const s = mgr.getStats()
    expect(s.totalAlerts).toBe(0); expect(s.avgResponseTime).toBe(0)
    expect(Object.keys(s.byChannel)).toEqual(['slack', 'email', 'webhook', 'discord', 'telegram'])
    expect(s.topAlerts).toEqual([])
  })
  it('getAlertHistory(limit) 回最后 limit 条', () => {
    mgr.evaluate({ cpu: 99 }); mgr.evaluate({ cpu: 99 }); mgr.evaluate({ cpu: 99 })
    expect(mgr.getAlertHistory(2)).toHaveLength(2)
    expect(mgr.getAlertHistory()).toHaveLength(3)
  })
})

describe('静默规则与抑制', () => {
  beforeEach(() => { sys = fakeSystem(); mgr = new AlertManager(sys); mgr.addRule(rule({ tags: ['hot'] })) })
  it('按 ruleId 静默命中跳过 evaluate', () => {
    mgr.addSilenceRule(createSilenceRule('s1', 'quiet', { ruleId: ['r1'] }, 60000))
    expect(mgr.evaluate({ cpu: 99 })).toEqual([])
    expect(mgr.getSilenceRules()).toHaveLength(1)
    expect(mgr.removeSilenceRule('s1')).toBe(true); expect(mgr.removeSilenceRule('s1')).toBe(false)
    expect(mgr.evaluate({ cpu: 99 })).toHaveLength(1)
  })
  it('按 level 静默不匹配时不跳过; tags 需全部命中', () => {
    mgr.addSilenceRule(createSilenceRule('s2', 'q', { level: ['p0'] }, 60000))
    expect(mgr.evaluate({ cpu: 99 })).toHaveLength(1)
    expect(mgr.removeSilenceRule('s2')).toBe(true)
    mgr.addSilenceRule(createSilenceRule('s3', 'q', { tags: ['hot', 'missing'] }, 60000))
    expect(mgr.evaluate({ cpu: 99 })).toHaveLength(1) // 缺 missing 标签不静默
  })
  it('message 子串匹配 rule.description', () => {
    mgr.addSilenceRule(createSilenceRule('s4', 'q', { message: 'cpu>90' }, 60000))
    expect(mgr.evaluate({ cpu: 99 })).toEqual([])
  })
  it('过期静默规则: createdAt+duration 已过 → getSilenceRules 过滤掉, evaluate 不再跳过', () => {
    vi.useFakeTimers()
    const r = createSilenceRule('s5', 'q', { ruleId: ['r1'] }, 1000)
    mgr.addSilenceRule(r)
    vi.setSystemTime(Date.now() + 2000)
    expect(mgr.getSilenceRules()).toEqual([])
    expect(mgr.evaluate({ cpu: 99 })).toHaveLength(1)
  })
  it('createSilenceRule 字段: description 拼 duration, createdAt 为 Date', () => {
    const r = createSilenceRule('id9', 'n', { level: ['p2'] }, 5000, '维护中')
    expect(r.description).toContain('5000ms'); expect(r.reason).toBe('维护中')
    expect(r.createdAt).toBeInstanceOf(Date); expect(r.match.level).toEqual(['p2'])
  })
  it('suppressRule: 窗口内跳过, 窗口后恢复; 不存在规则 false', () => {
    expect(mgr.suppressRule('nope', 1000)).toBe(false)
    vi.useFakeTimers()
    expect(mgr.suppressRule('r1', 5000)).toBe(true)
    expect(mgr.evaluate({ cpu: 99 })).toEqual([])
    vi.setSystemTime(Date.now() + 6000)
    expect(mgr.evaluate({ cpu: 99 })).toHaveLength(1)
  })
})

describe('升级(fake timers)与格式化', () => {
  it('p2 超 10min 未确认 → “升级”实为降级到 p3(getNextLevel 取反怪癖) 且双发', async () => {
    vi.useFakeTimers()
    sys = fakeSystem(); mgr = new AlertManager(sys)
    mgr.addRule(rule({ level: 'p2' }))
    const [a] = mgr.evaluate({ cpu: 99 })
    await vi.advanceTimersByTimeAsync(0)
    const before = sys.sendAlert.mock.calls.length
    await vi.advanceTimersByTimeAsync(60000) // 未达 600000ms 阈值
    expect(a.level).toBe('p2')
    vi.setSystemTime(Date.now() + 610000)
    await vi.advanceTimersByTimeAsync(60000)
    // 怪癖锁定: levels=['p3','p2','p1','p0'], getNextLevel 返回 index-1 → p2→p3(降级)
    expect(a.level).toBe('p3')
    expect(sys.sendAlert.mock.calls.length).toBeGreaterThan(before + 1) // escalateAlert 内调两次 sendAlert
    mgr.destroy()
  })
  it('p0 不自动升级(autoEscalateAfter=0 被 falsy 跳过 — 锁定怪癖)', async () => {
    vi.useFakeTimers()
    sys = fakeSystem(); mgr = new AlertManager(sys)
    mgr.addRule(rule({ level: 'p0' }))
    const [a] = mgr.evaluate({ cpu: 99 })
    vi.setSystemTime(Date.now() + 3600000)
    await vi.advanceTimersByTimeAsync(120000)
    expect(a.level).toBe('p0')
    mgr.destroy()
  })
  it('已 ack 的告警不升级', async () => {
    vi.useFakeTimers()
    sys = fakeSystem(); mgr = new AlertManager(sys)
    mgr.addRule(rule({ level: 'p2' }))
    const [a] = mgr.evaluate({ cpu: 99 })
    mgr.acknowledgeAlert(a.id, 'bob')
    vi.setSystemTime(Date.now() + 610000)
    await vi.advanceTimersByTimeAsync(60000)
    expect(a.level).toBe('p2')
    mgr.destroy()
  })
  it('formatAlertForDisplay: p0 ariaLive=assertive, p2=polite; ack/resolved 反映', () => {
    const base: AlertRecord = {
      id: 'x-1', ruleId: 'r', level: 'p0', message: 'm', details: {}, timestamp: new Date(0),
      count: 2, suppressed: false, channels: ['email'], sendResults: { ...ALL_FALSE },
    }
    const d = formatAlertForDisplay(base)
    expect(d.ariaLive).toBe('assertive'); expect(d.acknowledged).toBe(false); expect(d.resolved).toBe(false)
    expect(d.ariaLabel).toContain('Critical alert')
    const d2 = formatAlertForDisplay({ ...base, level: 'p2', acknowledgedAt: new Date(), acknowledgedBy: 'a', resolvedAt: new Date() } as AlertRecord)
    expect(d2.ariaLive).toBe('polite'); expect(d2.acknowledged).toBe(true); expect(d2.resolved).toBe(true)
  })
  it('formatAlertStatsForDisplay: 空 stats passRate=100 avg=N/A; 有告警计算', () => {
    sys = fakeSystem(); mgr = new AlertManager(sys)
    const empty = formatAlertStatsForDisplay(mgr.getStats())
    expect(empty.passRate).toBe(100); expect(empty.avgResolutionTime).toBe('N/A')
    expect(empty.byLevel).toHaveLength(4)
    mgr.addRule(rule()); mgr.evaluate({ cpu: 99 })
    const f = formatAlertStatsForDisplay(mgr.getStats())
    expect(f.passRate).toBe(0); expect(f.topAlerts).toHaveLength(1)
  })
  it('escalationPolicies 存取', () => {
    sys = fakeSystem(); mgr = new AlertManager(sys)
    mgr.addEscalationPolicy({ id: 'ep', name: 'E', levels: [{ level: 'p1', delayMs: 1000, channels: ['email'] }] })
    expect(mgr.getEscalationPolicy('ep')!.name).toBe('E')
    expect(mgr.getEscalationPolicy('nope')).toBeUndefined()
  })
  it('getAlertManager 首次无参抛错, createAlertManager 后 get 复用单例', () => {
    expect(() => getAlertManager()).toThrow('AlertSystem is required')
    const inst = createAlertManager(fakeSystem())
    try { expect(getAlertManager()).toBe(inst) } finally { inst.destroy() }
  })
})
