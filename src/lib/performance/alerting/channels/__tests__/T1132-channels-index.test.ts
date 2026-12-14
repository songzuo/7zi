/**
 * T1132 — 告警通道工厂 createChannel / createChannels 直测
 *
 * 被测：src/lib/performance/alerting/channels/index.ts
 * 外部边界：同目录的 ./email / ./slack / ./pagerduty / ./slack-enhanced
 *   —— 桩成带 send 方法的假类，记录构造入参，用于断言「type → 类」路由与
 *      config / options 的透传是否正确。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createChannel, createChannels } from '../index'
import type { ChannelConfig } from '../index'

// ========================================
// 桩：四个通道模块的假类（记录构造入参）
// ========================================

interface CtorCall {
  /** 假类对应的通道标签 */
  channel: string
  /** 构造第一参（config） */
  config: unknown
  /** 构造第二参（options） */
  options: unknown
}

const h = vi.hoisted(() => {
  const calls: CtorCall[] = []

  /** 生成一个带 send 方法的假通道类 */
  const make = (channel: string) => {
    class FakeChannel {
      /** 通道名（与真实实现的 name 字段语义一致） */
      readonly name = channel
      constructor(config: unknown, options?: unknown) {
        calls.push({ channel, config, options })
      }
      /** 桩发送：不产生任何真实网络行为 */
      async send(): Promise<void> {
        /* 桩：不做任何事 */
      }
    }
    return FakeChannel
  }

  return {
    calls,
    EmailChannel: make('email'),
    SlackChannel: make('slack'),
    PagerDutyChannel: make('pagerduty'),
    EnhancedSlackChannel: make('slack-enhanced'),
  }
})

vi.mock('../email', () => ({
  EmailChannel: h.EmailChannel,
}))

vi.mock('../slack', () => ({
  SlackChannel: h.SlackChannel,
}))

vi.mock('../pagerduty', () => ({
  PagerDutyChannel: h.PagerDutyChannel,
}))

vi.mock('../slack-enhanced', () => ({
  EnhancedSlackChannel: h.EnhancedSlackChannel,
  // 工厂文件还 re-export 了 LevelRouter / Throttler / Retryer，
  // 桩模块必须提供同名导出，否则模块命名空间不完整。
  LevelRouter: class {},
  Throttler: class {},
  Retryer: class {},
}))

// ========================================
// 测试夹具
// ========================================

const emailConfig = {
  host: 'smtp.example.com',
  port: 587,
  user: 'user@example.com',
  password: 'secret',
  from: 'alerter@example.com',
}

const slackConfig = {
  webhookUrl: 'https://hooks.slack.com/services/T/T/T',
  channel: '#alerts',
}

const pagerdutyConfig = {
  integrationKey: 'pd-integration-key',
}

const enhancedSlackConfig = {
  webhookUrl: 'https://hooks.slack.com/services/E/E/E',
  defaultChannel: '#enhanced',
}

/** 构造一个合法的 ChannelConfig（type + config） */
const makeConfig = (type: string, config: unknown): ChannelConfig =>
  ({ type, config } as unknown as ChannelConfig)

describe('T1132 createChannel — type → 类 路由', () => {
  beforeEach(() => {
    h.calls.length = 0
  })

  it('type=email 返回 EmailChannel 实例', () => {
    // 断言：email 路由命中 ./email 模块导出的类
    const channel = createChannel(makeConfig('email', emailConfig))
    expect(channel).toBeInstanceOf(h.EmailChannel)
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].channel).toBe('email')
  })

  it('type=slack 返回 SlackChannel 实例', () => {
    // 断言：slack 路由命中 ./slack 模块导出的类
    const channel = createChannel(makeConfig('slack', slackConfig))
    expect(channel).toBeInstanceOf(h.SlackChannel)
    expect(h.calls[0].channel).toBe('slack')
  })

  it('type=pagerduty 返回 PagerDutyChannel 实例', () => {
    // 断言：pagerduty 路由命中 ./pagerduty 模块导出的类
    const channel = createChannel(makeConfig('pagerduty', pagerdutyConfig))
    expect(channel).toBeInstanceOf(h.PagerDutyChannel)
    expect(h.calls[0].channel).toBe('pagerduty')
  })

  it('type=slack-enhanced 返回 EnhancedSlackChannel 实例', () => {
    // 断言：slack-enhanced 路由命中 ./slack-enhanced 模块导出的类
    const channel = createChannel(makeConfig('slack-enhanced', enhancedSlackConfig))
    expect(channel).toBeInstanceOf(h.EnhancedSlackChannel)
    expect(h.calls[0].channel).toBe('slack-enhanced')
  })

  it('返回对象具备 AlertChannel 接口形态（name + send）', () => {
    // 断言：工厂产物可以直接当 AlertChannel 使用
    const channel = createChannel(makeConfig('email', emailConfig))
    expect(typeof channel.name).toBe('string')
    expect(typeof channel.send).toBe('function')
  })

  it('每次调用都新建实例（不缓存）', () => {
    // 断言：工厂是纯工厂，不复用单例
    const a = createChannel(makeConfig('email', emailConfig))
    const b = createChannel(makeConfig('email', emailConfig))
    expect(a).not.toBe(b)
    expect(h.calls).toHaveLength(2)
  })
})

describe('T1132 createChannel — config / options 透传', () => {
  beforeEach(() => {
    h.calls.length = 0
  })

  it('email：config 按引用原样传给构造器', () => {
    // 断言：config 不被复制/改写
    createChannel(makeConfig('email', emailConfig))
    expect(h.calls[0].config).toBe(emailConfig)
  })

  it('slack：config 按引用原样传给构造器', () => {
    // 断言：config 不被复制/改写
    createChannel(makeConfig('slack', slackConfig))
    expect(h.calls[0].config).toBe(slackConfig)
  })

  it('pagerduty：config 按引用原样传给构造器', () => {
    // 断言：config 不被复制/改写
    createChannel(makeConfig('pagerduty', pagerdutyConfig))
    expect(h.calls[0].config).toBe(pagerdutyConfig)
  })

  it('slack-enhanced：config 按引用原样传给构造器', () => {
    // 断言：config 不被复制/改写
    createChannel(makeConfig('slack-enhanced', enhancedSlackConfig))
    expect(h.calls[0].config).toBe(enhancedSlackConfig)
  })

  it('options 缺省时构造第二参为 undefined（不做默认替换）', () => {
    // 断言：工厂层不做 `options ?? {}` 归一化，undefined 原样下传
    createChannel(makeConfig('email', emailConfig))
    expect(h.calls[0].options).toBeUndefined()
  })

  it('slack：options 缺省时构造第二参为 undefined', () => {
    // 断言：同上，slack 分支行为一致
    createChannel(makeConfig('slack', slackConfig))
    expect(h.calls[0].options).toBeUndefined()
  })

  it('pagerduty：options 缺省时构造第二参为 undefined', () => {
    // 断言：同上，pagerduty 分支行为一致
    createChannel(makeConfig('pagerduty', pagerdutyConfig))
    expect(h.calls[0].options).toBeUndefined()
  })

  it('slack-enhanced：options 缺省时构造第二参为 undefined', () => {
    // 断言：同上，slack-enhanced 分支行为一致
    createChannel(makeConfig('slack-enhanced', enhancedSlackConfig))
    expect(h.calls[0].options).toBeUndefined()
  })

  it('email：options 存在时按引用原样传给构造器', () => {
    // 断言：options 直接透传，无拷贝
    const options = { to: ['a@example.com'], priority: 'high' as const }
    createChannel(makeConfig('email', emailConfig) as ChannelConfig)
    createChannel({ type: 'email', config: emailConfig, options } as ChannelConfig)
    expect(h.calls[1].options).toBe(options)
  })

  it('slack：options 存在时按引用原样传给构造器', () => {
    // 断言：options 直接透传
    const options = { channel: '#ops', includeFields: true }
    createChannel({ type: 'slack', config: slackConfig, options } as unknown as ChannelConfig)
    expect(h.calls[0].options).toBe(options)
  })

  it('pagerduty：options 存在时按引用原样传给构造器', () => {
    // 断言：options 直接透传
    const options = { action: 'trigger' as const, severity: 'critical' as const }
    createChannel({
      type: 'pagerduty',
      config: pagerdutyConfig,
      options,
    } as unknown as ChannelConfig)
    expect(h.calls[0].options).toBe(options)
  })

  it('slack-enhanced：options 存在时按引用原样传给构造器', () => {
    // 断言：options 直接透传
    const options = { skipThrottle: true }
    createChannel({
      type: 'slack-enhanced',
      config: enhancedSlackConfig,
      options,
    } as unknown as ChannelConfig)
    expect(h.calls[0].options).toBe(options)
  })

  it('options 为空对象时按引用原样传给构造器（不与 undefined 混淆）', () => {
    // 断言：{} 与 undefined 是不同入参，工厂不做等价化
    const options = {}
    createChannel({ type: 'email', config: emailConfig, options } as unknown as ChannelConfig)
    expect(h.calls[0].options).toBe(options)
    expect(h.calls[0].options).not.toBeUndefined()
  })
})

describe('T1132 createChannel — 未知 type 抛错', () => {
  beforeEach(() => {
    h.calls.length = 0
  })

  it('未知 type 抛 Error 且信息含该 type 字符串', () => {
    // 断言：错误文案为 `Unknown channel type: <type>`
    expect(() => createChannel(makeConfig('sms', {}))).toThrowError(
      'Unknown channel type: sms'
    )
  })

  it('未知 type 抛错时不创建任何通道实例', () => {
    // 断言：default 分支在构造之前就抛错
    expect(() => createChannel(makeConfig('sms', {}))).toThrow()
    expect(h.calls).toHaveLength(0)
  })

  it('type 为空字符串时同样抛错并含空串位置', () => {
    // 断言：空串不被当作「无 type」特殊处理
    expect(() => createChannel(makeConfig('', {}))).toThrowError(
      'Unknown channel type: '
    )
  })

  it('type 字段缺失（undefined）时报错信息含 undefined', () => {
    // 断言：缺 type 时错误信息字面量是 `Unknown channel type: undefined`
    expect(() => createChannel({ config: emailConfig } as unknown as ChannelConfig)).toThrowError(
      'Unknown channel type: undefined'
    )
  })

  it('未知 type 抛的是 Error 实例（可被 catch 捕获）', () => {
    // 断言：抛的是普通 Error
    let caught: unknown
    try {
      createChannel(makeConfig('carrier-pigeon', {}))
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain('carrier-pigeon')
  })

  it('大小写敏感：EMAIL 不被识别为 email', () => {
    // 断言：switch 严格匹配，未做小写归一化
    expect(() => createChannel(makeConfig('EMAIL', emailConfig))).toThrowError(
      'Unknown channel type: EMAIL'
    )
  })
})

describe('T1132 createChannels — 批量创建', () => {
  beforeEach(() => {
    h.calls.length = 0
  })

  it('空数组返回空数组', () => {
    // 断言：空输入 → 空输出，且不构造任何实例
    const channels = createChannels([])
    expect(channels).toEqual([])
    expect(channels).toHaveLength(0)
    expect(h.calls).toHaveLength(0)
  })

  it('空数组每次返回新数组引用（非共享常量）', () => {
    // 断言：每次调用都是新数组
    const a = createChannels([])
    const b = createChannels([])
    expect(a).not.toBe(b)
  })

  it('单配置返回长度为 1 的数组', () => {
    // 断言：长度与输入一一对应
    const channels = createChannels([makeConfig('email', emailConfig)])
    expect(channels).toHaveLength(1)
    expect(channels[0]).toBeInstanceOf(h.EmailChannel)
  })

  it('多配置按输入顺序一一对应', () => {
    // 断言：顺序与 configs 数组一致
    const channels = createChannels([
      makeConfig('email', emailConfig),
      makeConfig('slack', slackConfig),
      makeConfig('pagerduty', pagerdutyConfig),
      makeConfig('slack-enhanced', enhancedSlackConfig),
    ])
    expect(channels).toHaveLength(4)
    expect(channels[0]).toBeInstanceOf(h.EmailChannel)
    expect(channels[1]).toBeInstanceOf(h.SlackChannel)
    expect(channels[2]).toBeInstanceOf(h.PagerDutyChannel)
    expect(channels[3]).toBeInstanceOf(h.EnhancedSlackChannel)
  })

  it('批量创建的构造入参与单条创建完全一致', () => {
    // 断言：批量与单条走同一条代码路径（config/options 透传一致）
    const options = { to: ['b@example.com'] }
    createChannels([
      { type: 'email', config: emailConfig, options } as unknown as ChannelConfig,
    ])
    expect(h.calls[0].config).toBe(emailConfig)
    expect(h.calls[0].options).toBe(options)
  })

  it('批量创建时每个实例都是独立对象', () => {
    // 断言：不存在实例复用
    const channels = createChannels([
      makeConfig('email', emailConfig),
      makeConfig('email', emailConfig),
    ])
    expect(channels[0]).not.toBe(channels[1])
  })

  it('任一配置非法 → 整体抛错', () => {
    // 断言：非法项让整个 createChannels 失败
    expect(() =>
      createChannels([makeConfig('email', emailConfig), makeConfig('sms', {})])
    ).toThrowError('Unknown channel type: sms')
  })

  it('非法项排在中间时，前面已创建的实例不回收（真实怪癖）', () => {
    // 断言：map 的短路语义 —— 第一项已经构造完成且不会回滚/回收
    expect(() =>
      createChannels([
        makeConfig('email', emailConfig),
        makeConfig('sms', {}),
        makeConfig('slack', slackConfig),
      ])
    ).toThrow()
    // 第一项已构造
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].channel).toBe('email')
  })

  it('非法项在首位时不会构造任何实例', () => {
    // 断言：非法项靠前时同样短路
    expect(() =>
      createChannels([makeConfig('sms', {}), makeConfig('email', emailConfig)])
    ).toThrow()
    expect(h.calls).toHaveLength(0)
  })

  it('批量创建失败时抛出的是 Error 实例', () => {
    // 断言：错误类型与单条一致
    let caught: unknown
    try {
      createChannels([makeConfig('fax', {})])
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
  })

  it('重复的同一 type 会被创建多个独立实例', () => {
    // 断言：不做去重
    const channels = createChannels([
      makeConfig('slack', slackConfig),
      makeConfig('slack', slackConfig),
    ])
    expect(channels).toHaveLength(2)
    expect(channels[0]).not.toBe(channels[1])
  })

  it('批量创建的产物同样具备 AlertChannel 形态（name + send）', () => {
    // 断言：批量产物可直接注册到 alerter
    const channels = createChannels([
      makeConfig('email', emailConfig),
      makeConfig('slack-enhanced', enhancedSlackConfig),
    ])
    for (const channel of channels) {
      expect(typeof channel.name).toBe('string')
      expect(typeof channel.send).toBe('function')
    }
  })
})
