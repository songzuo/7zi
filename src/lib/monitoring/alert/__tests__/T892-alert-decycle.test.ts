/**
 * @fileoverview T892 · monitoring/alert barrel 解环回归测试
 * @description 锁定 R168-A 把 deduplication.ts / rules.ts 的类型导入从
 *              './index' barrel 改为直引真实定义源（'../alerts'、'./channels/channels'）后的现状：
 *              - 类型形态完全不变（AlertSeverity / AlertChannelType 与定义源恒等）；
 *              - 运行时 barrel 仍可正常加载并导出这些模块的实现；
 *              - 源码形态护栏：两个模块不得再从 './index' barrel 导入类型。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { AlertSeverity } from '../../alerts'
import type { AlertChannelType } from '../channels/channels'
// deduplication / rules 不重导出这两个类型（只 import type 使用），
// 因此通过其公开接口的字段类型来间接断言等价性。
import type { AlertContext } from '../deduplication'
import type { AlertRuleBase, ThresholdRule } from '../rules'

type Equals<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false

const SRC_ROOT = resolve(__dirname, '../../../../..')
const read = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), 'utf8')

describe('T892 · monitoring/alert 类型来源等价性', () => {
  it('deduplication 的 AlertContext.severity 与 monitoring/alerts 定义恒等', () => {
    const same: Equals<AlertSeverity, AlertContext['severity']> = true
    expect(same).toBe(true)
  })

  it('rules 的 AlertRuleBase.severity / channels 与定义源恒等', () => {
    const sev: Equals<AlertSeverity, AlertRuleBase['severity']> = true
    const chan: Equals<AlertChannelType, AlertRuleBase['channels'][number]> = true
    expect(sev).toBe(true)
    expect(chan).toBe(true)
  })

  it('ThresholdRule 继承的 severity/channels 仍与定义源恒等', () => {
    const sev: Equals<AlertSeverity, ThresholdRule['severity']> = true
    const chan: Equals<AlertChannelType, ThresholdRule['channels'][number]> = true
    expect(sev).toBe(true)
    expect(chan).toBe(true)
  })

  it('AlertSeverity 字面量集合未变（p0-p3）', () => {
    const severities: AlertSeverity[] = ['p0', 'p1', 'p2', 'p3']
    expect(severities).toHaveLength(4)
    const dedup: AlertContext['severity'] = 'p1'
    expect(dedup).toBe('p1')
  })

  it('AlertChannelType 仍包含 webhook/slack/email 等通道', () => {
    const chans: AlertChannelType[] = ['webhook', 'slack', 'email']
    expect(chans).toHaveLength(3)
    const fromRules: AlertRuleBase['channels'][number] = 'webhook'
    expect(fromRules).toBe('webhook')
  })
})

describe('T892 · monitoring/alert barrel 运行时仍可用', () => {
  it('barrel 导出规则引擎与去重器实现', async () => {
    const mod = await import('../index')
    expect(typeof mod.AlertRuleEngine).toBe('function')
    expect(typeof mod.AlertDeduplicator).toBe('function')
    expect(typeof mod.AlertAggregator).toBe('function')
  })

  it('直接引入的 rules / deduplication 与 barrel 指向同一实现', async () => {
    const [barrel, rules, dedup] = await Promise.all([
      import('../index'),
      import('../rules'),
      import('../deduplication'),
    ])
    expect(barrel.AlertRuleEngine).toBe(rules.AlertRuleEngine)
    expect(barrel.AlertDeduplicator).toBe(dedup.AlertDeduplicator)
  })

  it('规则引擎在直引类型来源下行为不变（默认阈值规则可注册）', async () => {
    const { AlertRuleEngine, DEFAULT_THRESHOLD_RULES } = await import('../rules')
    const engine = new AlertRuleEngine()
    engine.registerRules(DEFAULT_THRESHOLD_RULES)
    expect(engine.getAllRules().length).toBe(DEFAULT_THRESHOLD_RULES.length)
  })
})

describe('T892 · monitoring/alert 源码形态护栏', () => {
  it('deduplication 不再从 ./index barrel 导入类型', () => {
    const src = read('src/lib/monitoring/alert/deduplication.ts')
    const imports = src
      .split('\n')
      .filter(line => /^\s*import\b/.test(line))
      .join('\n')
    expect(imports).not.toMatch(/from\s+'\.\/index'/)
    expect(imports).toMatch(/import type \{ AlertSeverity \} from '\.\.\/alerts'/)
  })

  it('rules 不再从 ./index barrel 导入类型', () => {
    const src = read('src/lib/monitoring/alert/rules.ts')
    const imports = src
      .split('\n')
      .filter(line => /^\s*import\b/.test(line))
      .join('\n')
    expect(imports).not.toMatch(/from\s+'\.\/index'/)
    expect(imports).toMatch(/import type \{ AlertSeverity \} from '\.\.\/alerts'/)
    expect(imports).toMatch(
      /import type \{ AlertChannelType \} from '\.\/channels\/channels'/
    )
  })
})
