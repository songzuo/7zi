/**
 * T1116 — MessageBuilder 深度补测
 * 被测：src/lib/agents/communication/message-builder.ts（745 行）
 * 与既有 message-builder-boundary.test.ts 互补：本文件只测正常主流程、
 * setter 覆盖语义、序列化往返、多种 payload、批量/并发与错误顺序。
 * 全部断言锁定当前真实行为；任务书提到的 timeout/headers/attachments
 * 在实现中并不存在——timeout 对应 ttl()，retry 对应 metadata 的
 * retryCount/maxRetries，headers/attachments 只能塞进 metadata 任意键。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  MessageBuilder,
  Message,
  MessageParser,
} from '@/lib/agents/communication/message-builder'
import {
  AgentMessageEnvelope,
  MessageType,
  MessagePriority,
  PROTOCOL_VERSION,
} from '@/lib/agents/communication/types'

/** 通用合法基线构造器（正常主流程入口） */
function baseline() {
  return MessageBuilder.create()
    .from('alice')
    .to('bob')
    .type(MessageType.CUSTOM)
    .payload({ hello: 'world' })
}

// ---------------------------------------------------------------------------
// Builder 默认值与 setter 覆盖语义
// ---------------------------------------------------------------------------
describe('T1116 Builder 默认值与 setter 覆盖', () => {
  it('默认优先级 NORMAL，且不预置 ttl/correlationId/replyTo/metadata 键', () => {
    // 锁定真实行为：构造器只写 version/messageId/timestamp/priority 四个键，
    // 其余可选字段在 build 结果中是 undefined（键不存在）。
    const msg = baseline().build()
    expect(msg.priority).toBe(MessagePriority.NORMAL)
    expect(msg.ttl).toBeUndefined()
    expect(msg.correlationId).toBeUndefined()
    expect(msg.replyTo).toBeUndefined()
    expect(msg.metadata).toBeUndefined()
  })

  it('priority() 多次调用以后写覆盖先写（last-wins）', () => {
    // 锁定真实行为：普通赋值无累积，链上最后一次 priority 生效。
    const msg = baseline().priority(MessagePriority.LOW).priority(MessagePriority.URGENT).build()
    expect(msg.priority).toBe(MessagePriority.URGENT)
  })

  it('highPriority() 后再调 priority(LOW) 会降回 LOW', () => {
    // 锁定真实行为：highPriority 只是 priority(HIGH) 的别名，无任何防降级逻辑。
    const msg = baseline().highPriority().priority(MessagePriority.LOW).build()
    expect(msg.priority).toBe(MessagePriority.LOW)
  })

  it('urgent() 后再调 highPriority() 会降为 HIGH', () => {
    // 锁定真实行为：两个快捷 setter 互相覆盖，不取最大值。
    const msg = baseline().urgent().highPriority().build()
    expect(msg.priority).toBe(MessagePriority.HIGH)
  })

  it('type() 二次覆盖：后设置的 type 生效', () => {
    // 锁定真实行为：type 同样是整体替换，不合并。
    const msg = baseline().type(MessageType.TASK_ASSIGN).type(MessageType.DATA_PUSH).build()
    expect(msg.type).toBe(MessageType.DATA_PUSH)
  })

  it('from() 二次覆盖：后设置的发送方生效', () => {
    // 锁定真实行为：from 不做追加，字符串再次调用直接换人。
    const msg = baseline().from('mallory').build()
    expect(msg.from).toEqual({ agentId: 'mallory' })
  })

  it('to() 二次覆盖：单端点替换端点数组', () => {
    // 锁定真实行为：to 先设数组再设单字符串，最终只剩单端点（不合并）。
    const msg = baseline().to(['b1', 'b2']).to('solo').build()
    expect(msg.to).toEqual({ agentId: 'solo' })
  })

  it('payload() 二次覆盖：后设置的 payload 整体替换', () => {
    // 锁定真实行为：payload 不做对象合并，后写对象完全取代先写对象。
    const msg = baseline().payload({ a: 1 }).payload({ b: 2 }).build()
    expect(msg.payload).toEqual({ b: 2 })
  })

  it('correlationId() / replyTo() 二次覆盖为最后写入值', () => {
    // 锁定真实行为：两个关联字段均为覆盖赋值。
    const msg = baseline().correlationId('c-1').correlationId('c-2').replyTo('r-1').replyTo('r-2').build()
    expect(msg.correlationId).toBe('c-2')
    expect(msg.replyTo).toBe('r-2')
  })

  it('ttl() 二次覆盖：后设置的 TTL 生效', () => {
    // 锁定真实行为：ttl 覆盖而不累加。
    const msg = baseline().ttl(10).ttl(600).build()
    expect(msg.ttl).toBe(600)
  })

  it('ttl(极小正数 0.001) 合法：校验只拒绝 <= 0', () => {
    // 锁定真实行为：ttl 不要求整数、不设上限，浮点正数直接通过。
    const msg = baseline().ttl(0.001).build()
    expect(msg.ttl).toBe(0.001)
  })

  it('ttl(超大值) 合法：无上限校验', () => {
    // 锁定真实行为：ttl 没有最大值限制。
    const msg = baseline().ttl(Number.MAX_SAFE_INTEGER).build()
    expect(msg.ttl).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('payload(undefined) 后再 payload(value) 可自愈：build 以最终值为准', () => {
    // 锁定真实行为：校验只看 build 时刻的 payload，不记录中间非法状态。
    const msg = MessageBuilder.create().from('a').to('b').type(MessageType.CUSTOM)
      .payload(undefined).payload('ok').build()
    expect(msg.payload).toBe('ok')
  })

  it('缺省字段全链式调用顺序任意：payload 先行、from 最后亦可构建', () => {
    // 锁定真实行为：setter 无顺序依赖（除 build 前补齐必填四要素）。
    const msg = MessageBuilder.create()
      .payload([1, 2, 3])
      .ttl(30)
      .priority(MessagePriority.HIGH)
      .type(MessageType.DATA_REQUEST)
      .to('dest')
      .from('src')
      .build()
    expect(msg.from).toEqual({ agentId: 'src' })
    expect(msg.payload).toEqual([1, 2, 3])
    expect(msg.ttl).toBe(30)
  })

  it('build() 返回同一对象引用：重复 build 字段一致且 ===', () => {
    // 锁定真实行为（怪癖）：build 不是快照克隆，直接返回内部 message 对象引用。
    const builder = baseline()
    const first = builder.build()
    const second = builder.build()
    expect(second).toBe(first)
  })

  it('build() 后再改 builder 并 build：先前结果也随之改变（别名怪癖）', () => {
    // 锁定真实行为（怪癖）：已 build 的消息与 builder 共享同一对象，
    // 后续 setter 修改会污染先前拿到的消息引用。
    const builder = baseline().payload('v1')
    const first = builder.build()
    builder.payload('v2')
    const second = builder.build()
    expect(second).toBe(first)
    expect(first.payload).toBe('v2')
  })

  it('timestamp 在 create 时刻冻结，不随 build 推迟而变化', () => {
    // 锁定真实行为：时间戳在构造器写入，build 时不刷新。
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
      const builder = baseline()
      vi.setSystemTime(new Date('2030-01-02T00:00:00Z'))
      const msg = builder.build()
      expect(msg.timestamp.toISOString()).toBe('2030-01-01T00:00:00.000Z')
    } finally {
      vi.useRealTimers()
    }
  })
})

// ---------------------------------------------------------------------------
// 元数据 / 标签 / traceId 累积语义（metadata 覆盖 vs addMetadata 合并）
// ---------------------------------------------------------------------------
describe('T1116 metadata 累积与覆盖', () => {
  it('metadata() 整体替换：先 addMetadata 写入的字段会被整表丢弃', () => {
    // 锁定真实行为：metadata() 是赋值而非 Object.assign 合并。
    const msg = baseline().addMetadata('before', 1).metadata({ after: 2 }).build()
    expect(msg.metadata).toEqual({ after: 2 })
  })

  it('addMetadata 在 metadata() 之后继续累积', () => {
    // 锁定真实行为：addMetadata 就地写入现存对象，与 metadata() 混用以最后操作为准。
    const msg = baseline().metadata({ a: 1 }).addMetadata('b', 2).build()
    expect(msg.metadata).toEqual({ a: 1, b: 2 })
  })

  it('addMetadata 同键二次写入以后写覆盖', () => {
    // 锁定真实行为：同键覆盖，不报错也不保留历史。
    const msg = baseline().addMetadata('k', 'v1').addMetadata('k', 'v2').build()
    expect(msg.metadata?.k).toBe('v2')
  })

  it('addMetadata 可存任意类型值：对象/数组/null/数字', () => {
    // 锁定真实行为：metadata 值类型为 unknown，无任何校验直接存入。
    const msg = baseline()
      .addMetadata('obj', { x: 1 })
      .addMetadata('arr', [1, 2])
      .addMetadata('nil', null)
      .addMetadata('num', 42)
      .build()
    expect(msg.metadata).toEqual({ obj: { x: 1 }, arr: [1, 2], nil: null, num: 42 })
  })

  it('traceId() 二次调用覆盖 traceId 但保留其他 metadata 字段', () => {
    // 锁定真实行为：traceId 走 addMetadata 通道，覆盖单键不影响兄弟键。
    const msg = baseline().addMetadata('keep', 'yes').traceId('t-1').traceId('t-2').build()
    expect(msg.metadata).toEqual({ keep: 'yes', traceId: 't-2' })
  })

  it('addTag 多个标签累积到同一 tags 对象且不覆盖兄弟键', () => {
    // 锁定真实行为：tags 惰性创建后持续累积。
    const msg = baseline().addTag('env', 'prod').addTag('region', 'ap').build()
    expect(msg.metadata?.tags).toEqual({ env: 'prod', region: 'ap' })
  })

  it('addTag 同键覆盖，及 metadata 已有 tags 时在其上累积', () => {
    // 锁定真实行为：addTag 优先复用已有 tags 对象，仅同键覆盖。
    const msg = baseline()
      .metadata({ tags: { a: '1' } })
      .addTag('a', '2')
      .addTag('b', '3')
      .build()
    expect(msg.metadata?.tags).toEqual({ a: '2', b: '3' })
  })

  it('重试语义只能经 metadata.retryCount/maxRetries 表达（无专用 setter）', () => {
    // 锁定真实行为：任务书所说 retry 字段在 Builder 上不存在，
    // 只能用 metadata 任意键手动塞 retryCount/maxRetries 原样透传。
    const msg = baseline().addMetadata('retryCount', 2).addMetadata('maxRetries', 5).build()
    expect(msg.metadata?.retryCount).toBe(2)
    expect(msg.metadata?.maxRetries).toBe(5)
  })

  it('headers/attachments 只能经 metadata 任意键表达，无专用字段', () => {
    // 锁定真实行为：Builder 无 headers()/attachments() 方法，
    // 调用方只能把它们塞进 metadata，顶层不会出现同名字段。
    const msg = baseline()
      .addMetadata('headers', { 'x-trace': 'abc' })
      .addMetadata('attachments', [{ name: 'f.txt' }])
      .build()
    expect(msg.metadata?.headers).toEqual({ 'x-trace': 'abc' })
    expect(msg.metadata?.attachments).toEqual([{ name: 'f.txt' }])
    expect('headers' in msg).toBe(false)
    expect('attachments' in msg).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Message.from(original)：浅拷贝别名与字段继承
// ---------------------------------------------------------------------------
describe('T1116 MessageBuilder.from(original) 继承语义', () => {
  it('继承 type/priority/ttl/metadata，但 messageId 与 timestamp 刷新', () => {
    // 锁定真实行为：from() 展开原消息全字段，仅重置 id/timestamp，
    // priority/ttl/metadata 等原样保留（不重置为默认值）。
    const original = baseline()
      .type(MessageType.NOTIFY_WARNING)
      .priority(MessagePriority.HIGH)
      .ttl(120)
      .addMetadata('src', 'orig')
      .addTag('k', 'v')
      .build()
    const reply = MessageBuilder.from(original).build()
    expect(reply.messageId).not.toBe(original.messageId)
    expect(reply.messageId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(reply.type).toBe(MessageType.NOTIFY_WARNING)
    expect(reply.priority).toBe(MessagePriority.HIGH)
    expect(reply.ttl).toBe(120)
    expect(reply.metadata).toEqual({ src: 'orig', tags: { k: 'v' } })
    // 构造器先写 NORMAL/priority 后被展开覆盖的原值取代，最终仍为 HIGH。
  })

  it('timestamp 为新时刻而非原时刻（fake timers 锁定）', () => {
    // 锁定真实行为：from() 强制写入 new Date()，不沿用原 timestamp。
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2031-05-05T00:00:00Z'))
      const original = baseline().build()
      vi.setSystemTime(new Date('2031-05-06T12:00:00Z'))
      const reply = MessageBuilder.from(original).build()
      expect(reply.timestamp.toISOString()).toBe('2031-05-06T12:00:00.000Z')
      expect(original.timestamp.toISOString()).toBe('2031-05-05T00:00:00.000Z')
    } finally {
      vi.useRealTimers()
    }
  })

  it('浅拷贝别名怪癖：reply 与 original 共享 metadata 与 payload 引用', () => {
    // 锁定真实行为（怪癖）：from() 用展开运算符浅拷贝，
    // metadata/payload 仍是同一对象引用，改回复会污染原消息。
    const original = baseline().payload({ n: 1 }).addMetadata('m', 1).build()
    const replyBuilder = MessageBuilder.from(original)
    const reply = replyBuilder.build()
    expect(reply.metadata).toBe(original.metadata)
    expect(reply.payload).toBe(original.payload)
    replyBuilder.addMetadata('polluted', true)
    expect(original.metadata?.polluted).toBe(true)
  })

  it('from() 后改类型不回写原消息（顶层标量字段独立）', () => {
    // 锁定真实行为：type/priority 等顶层标量在展开后各自独立赋值。
    const original = baseline().build()
    const reply = MessageBuilder.from(original).type(MessageType.VOTE_CAST).build()
    expect(reply.type).toBe(MessageType.VOTE_CAST)
    expect(original.type).toBe(MessageType.CUSTOM)
  })

  it('from() 的 replyTo 指向原始发送方（链式二次 from 再指向其 from）', () => {
    // 锁定真实行为：每次 from() 都把 replyTo 重置为被回复者的 from.agentId，
    // correlationId 则沿原 correlationId 或原 messageId 逐级传递。
    const first = baseline().from('alice').build()
    const second = MessageBuilder.from(first).from('bob').build()
    const third = MessageBuilder.from(second).from('carol').build()
    expect(first.replyTo).toBeUndefined()
    expect(second.replyTo).toBe('alice')
    expect(third.replyTo).toBe('bob')
    expect(third.correlationId).toBe(second.correlationId)
  })

  it('from() 保留 version 字段（原消息版本透传）', () => {
    // 锁定真实行为：version 来自展开的原消息，from() 不做版本升级。
    const original = baseline().build()
    const reply = MessageBuilder.from(original).build()
    expect(reply.version).toBe(PROTOCOL_VERSION)
  })
})

// ---------------------------------------------------------------------------
// 多种 payload 类型的主流程
// ---------------------------------------------------------------------------
describe('T1116 payload 多类型', () => {
  it('payload 为字符串（含空字符串）合法', () => {
    // 锁定真实行为：校验只拒绝 undefined，空字符串是合法 payload。
    const a = baseline().payload('text').build()
    const b = baseline().payload('').build()
    expect(a.payload).toBe('text')
    expect(b.payload).toBe('')
  })

  it('payload 为数字 0 / 布尔 false 合法（不做 truthy 校验）', () => {
    // 锁定真实行为（怪癖）：校验用 === undefined，0 与 false 不会被误杀。
    expect(baseline().payload(0).build().payload).toBe(0)
    expect(baseline().payload(false).build().payload).toBe(false)
  })

  it('payload 为数组原样保留（含嵌套对象）', () => {
    // 锁定真实行为：数组 payload 不做任何归一化。
    const payload = [{ id: 1 }, { id: 2 }]
    expect(baseline().payload(payload).build().payload).toEqual(payload)
  })

  it('payload 为嵌套深层对象结构原样透传', () => {
    // 锁定真实行为：深层嵌套不被拍平或过滤。
    const payload = { a: { b: { c: [1, { d: null }] } } }
    expect(baseline().payload(payload).build().payload).toEqual(payload)
  })

  it('payload 可为 Date 对象，build 阶段不序列化', () => {
    // 锁定真实行为：Date 特殊处理只发生在 MessageParser.stringify，
    // build 出来的 payload 仍是 Date 实例。
    const when = new Date('2026-01-01T00:00:00Z')
    const msg = baseline().payload({ when }).build()
    const payload = msg.payload as { when: Date }
    expect(payload.when).toBe(when)
  })
})

// ---------------------------------------------------------------------------
// Message 快捷函数主流程补测（与既有边界测试不重叠的分支）
// ---------------------------------------------------------------------------
describe('T1116 Message 快捷函数补测', () => {
  it('taskAssign 显式 priority=low 时不被默认值覆盖', () => {
    // 锁定真实行为：priority 默认值只在 task.priority 为 falsy 时补 medium。
    const msg = Message.taskAssign('a', 'b', {
      taskId: 't1', taskType: 'code', title: 'T', description: 'D', priority: 'low',
    })
    const payload = msg.payload as { priority: string }
    expect(payload.priority).toBe('low')
    expect(msg.type).toBe(MessageType.TASK_ASSIGN)
  })

  it('taskAssign 的 deadline/dependencies/parameters/context 原样透传', () => {
    // 锁定真实行为：展开 ...task 后仅改写 priority，其余字段照单全收。
    const deadline = new Date('2026-06-01T00:00:00Z')
    const msg = Message.taskAssign('a', 'b', {
      taskId: 't2', taskType: 'code', title: 'T', description: 'D',
      deadline, dependencies: ['d1'], parameters: { x: 1 }, context: { y: 2 },
    })
    const payload = msg.payload as {
      deadline: Date; dependencies: string[]
      parameters: Record<string, unknown>; context: Record<string, unknown>
    }
    expect(payload.deadline).toBe(deadline)
    expect(payload.dependencies).toEqual(['d1'])
    expect(payload.parameters).toEqual({ x: 1 })
    expect(payload.context).toEqual({ y: 2 })
  })

  it('taskComplete 不传 result 时 payload.result 键存在但为 undefined', () => {
    // 锁定真实行为（怪癖）：对象字面量 { taskId, result, completedAt }
    // 中 result 键恒存在，未传时值为 undefined（序列化时会被 JSON 丢弃）。
    const msg = Message.taskComplete('a', 'b', 'task-9')
    const payload = msg.payload as { taskId: string; result: unknown }
    expect(payload.taskId).toBe('task-9')
    expect('result' in payload).toBe(true)
    expect(payload.result).toBeUndefined()
  })

  it('collabRequest 四种 type 字面量均原样透传（不校验枚举）', () => {
    // 锁定真实行为：collaboration 对象整体作 payload，不做白名单校验。
    const types = ['request', 'share', 'sync', 'handoff'] as const
    for (const t of types) {
      const msg = Message.collabRequest('a', 'b', { collaborationId: 'c', type: t, data: { t } })
      const payload = msg.payload as { type: string }
      expect(msg.type).toBe(MessageType.COLLAB_REQUEST)
      expect(payload.type).toBe(t)
    }
  })

  it('dataRequest query 与 pagination 一并透传', () => {
    // 锁定真实行为：request 对象整体作 payload。
    const msg = Message.dataRequest('a', 'b', {
      dataType: 'users', action: 'query',
      query: { active: true }, pagination: { page: 2, limit: 50 },
    })
    expect(msg.payload).toEqual({
      dataType: 'users', action: 'query',
      query: { active: true }, pagination: { page: 2, limit: 50 },
    })
  })

  it('dataResponse payload 形状为 { data } 单键包装', () => {
    // 锁定真实行为：dataResponse 把 data 包一层对象，而非直接作 payload。
    const msg = Message.dataResponse('a', 'b', 'corr-1', [1, 2, 3])
    expect(msg.payload).toEqual({ data: [1, 2, 3] })
    expect(msg.correlationId).toBe('corr-1')
  })

  it('notify 的 action 与 persistent 选项透传到 payload', () => {
    // 锁定真实行为：notification 对象原样作 payload，多余字段不被裁剪。
    const msg = Message.notify('a', 'b', {
      title: 'T', content: 'C', level: 'error',
      action: { type: 'open', target: '/x', label: 'Open' }, persistent: true,
    })
    expect(msg.type).toBe(MessageType.NOTIFY_ERROR)
    expect(msg.payload).toEqual({
      title: 'T', content: 'C', level: 'error',
      action: { type: 'open', target: '/x', label: 'Open' }, persistent: true,
    })
  })

  it('heartbeat 不传 metrics 时 payload 仅有 status 键', () => {
    // 锁定真实行为：展开 undefined 无效果，payload 不预置 metrics 占位键。
    const msg = Message.heartbeat('a', 'busy')
    expect(msg.payload).toEqual({ status: 'busy' })
    expect(msg.to).toEqual({ agentId: 'system' })
  })

  it('heartbeat metrics 展开后与 status 同层合并', () => {
    // 锁定真实行为：metrics 字段被平铺到 payload 顶层，而非嵌套 metrics 键下。
    const msg = Message.heartbeat('a', 'active', { load: 0.5, queueSize: 3, uptime: 100 })
    expect(msg.payload).toEqual({ status: 'active', load: 0.5, queueSize: 3, uptime: 100 })
  })

  it('capabilityResponse skills/limitations/preferences 原样透传', () => {
    // 锁定真实行为：capabilities 入参对象整体作 payload。
    const msg = Message.capabilityResponse('a', 'b', 'corr-2', {
      capabilities: ['chat'], skills: ['ts'], limitations: ['none'],
      preferences: { lang: 'zh' },
    })
    expect(msg.type).toBe(MessageType.CAPABILITY_RESPONSE)
    expect(msg.payload).toEqual({
      capabilities: ['chat'], skills: ['ts'], limitations: ['none'],
      preferences: { lang: 'zh' },
    })
  })

  it('meetingInvite 保留 agenda/type 且参与者转端点对象', () => {
    // 锁定真实行为：仅 participants 被 map 成端点数组，其余字段原样，
    // 且 endTime 缺省时不补任何默认值键。
    const startTime = new Date('2026-07-01T09:00:00Z')
    const msg = Message.meetingInvite('a', ['b', 'c'], {
      meetingId: 'm1', title: '站会', startTime,
      participants: ['p1', 'p2'], agenda: ['a1'], type: 'standup',
    })
    const payload = msg.payload as {
      participants: Array<{ agentId: string }>; startTime: Date; type: string
    }
    expect(payload.participants).toEqual([{ agentId: 'p1' }, { agentId: 'p2' }])
    expect(payload.startTime).toBe(startTime)
    expect(payload.type).toBe('standup')
    expect(msg.to).toEqual([{ agentId: 'b' }, { agentId: 'c' }])
  })

  it('voteStart 透传 options 与 anonymous/quorum', () => {
    // 锁定真实行为：vote 对象整体作 payload（deadline 不做 Date 转换）。
    const deadline = new Date('2026-08-01T00:00:00Z')
    const msg = Message.voteStart('a', 'b', {
      voteId: 'v1', topic: '午餐',
      options: [{ id: 'o1', label: '面' }, { id: 'o2', label: '饭', description: 'd' }],
      deadline, anonymous: true, quorum: 3,
    })
    expect(msg.type).toBe(MessageType.VOTE_START)
    expect(msg.payload).toEqual({
      voteId: 'v1', topic: '午餐',
      options: [{ id: 'o1', label: '面' }, { id: 'o2', label: '饭', description: 'd' }],
      deadline, anonymous: true, quorum: 3,
    })
  })

  it('custom 不传 options 时 ttl/metadata 均未设置、priority 为默认 NORMAL', () => {
    // 锁定真实行为：options 各字段用 if 真值才应用，缺省保持构造器默认。
    const msg = Message.custom('a', 'b', 'hi')
    expect(msg.type).toBe(MessageType.CUSTOM)
    expect(msg.priority).toBe(MessagePriority.NORMAL)
    expect(msg.ttl).toBeUndefined()
    expect(msg.metadata).toBeUndefined()
  })

  it('custom 的 ttl=0 被真值守卫忽略：不抛错也不设置 ttl（真实缺陷锁定）', () => {
    // 锁定真实行为（缺陷）：if (options?.ttl) 使 ttl=0 被静默跳过，
    // 绕过了 Builder.ttl() 对非正数的校验，属已知怪癖——在此锁定现状。
    const msg = Message.custom('a', 'b', 'hi', { ttl: 0 })
    expect(msg.ttl).toBeUndefined()
  })

  it('custom 的 priority 显式 NORMAL 可正常应用（枚举真值）', () => {
    // 锁定真实行为：priority 字串 'normal' 为真值，可被正常赋值。
    const msg = Message.custom('a', 'b', 'hi', { priority: MessagePriority.NORMAL })
    expect(msg.priority).toBe(MessagePriority.NORMAL)
  })

  it('全部快捷消息的 version 均为 PROTOCOL_VERSION', () => {
    // 锁定真实行为：所有快捷函数都走 MessageBuilder.create()，
    // 无一例外地写入当前 PROTOCOL_VERSION。
    const msgs: AgentMessageEnvelope[] = [
      Message.taskAssign('a', 'b', { taskId: 't', taskType: 'x', title: 't', description: 'd' }),
      Message.heartbeat('a', 'idle'),
      Message.capabilityQuery('a', 'b'),
      Message.custom('a', 'b', 1),
      Message.voteCast('a', 'b', 'v', 'o'),
    ]
    for (const m of msgs) expect(m.version).toBe(PROTOCOL_VERSION)
  })
})

// ---------------------------------------------------------------------------
// 序列化 / 反序列化往返一致性（含已知信息丢失点）
// ---------------------------------------------------------------------------
describe('T1116 stringify/parse 往返', () => {
  it('往返保持 version/messageId/type/priority/from/to/payload（对象）', () => {
    // 锁定真实行为：核心标量与端点在往返后逐一相等，payload 深相等。
    const original = baseline()
      .priority(MessagePriority.HIGH)
      .ttl(45)
      .correlationId('corr-x')
      .replyTo('alice')
      .addTag('k', 'v')
      .build()
    const roundTripped = MessageParser.parse(MessageParser.stringify(original))
    expect(roundTripped.version).toBe(original.version)
    expect(roundTripped.messageId).toBe(original.messageId)
    expect(roundTripped.type).toBe(original.type)
    expect(roundTripped.priority).toBe(original.priority)
    expect(roundTripped.from).toEqual(original.from)
    expect(roundTripped.to).toEqual(original.to)
    expect(roundTripped.payload).toEqual(original.payload)
    expect(roundTripped.ttl).toBe(45)
  })

  it('往返保持 timestamp 时刻相等（ISO 毫秒精度无损）', () => {
    // 锁定真实行为：Date→ISO→Date 往返毫秒级一致。
    const original = baseline().build()
    const roundTripped = MessageParser.parse(MessageParser.stringify(original))
    expect(roundTripped.timestamp.getTime()).toBe(original.timestamp.getTime())
  })

  it('往返保持 metadata 深层结构（含 tags 与任意键）', () => {
    // 锁定真实行为：metadata 作为对象整体透传，往返无损。
    const original = baseline()
      .addMetadata('traceId', 'tr-1')
      .addMetadata('retryCount', 3)
      .addTag('env', 'prod')
      .build()
    const roundTripped = MessageParser.parse(MessageParser.stringify(original))
    expect(roundTripped.metadata).toEqual(original.metadata)
  })

  it('往返保持数组型 to 端点（含 role 字段）', () => {
    // 锁定真实行为：端点数组经 parseSingleEndpoint 重建，role 保留。
    const original = MessageBuilder.create()
      .from('a')
      .to([{ agentId: 'b', role: 'worker' }, { agentId: 'c' }])
      .type(MessageType.CUSTOM)
      .payload(null)
      .build()
    const roundTripped = MessageParser.parse(MessageParser.stringify(original))
    expect(roundTripped.to).toEqual(original.to)
  })

  it('往返丢失 payload 内部的 Date：变回 ISO 字符串（已知信息丢失点）', () => {
    // 锁定真实行为（怪癖）：stringify 把嵌套 Date 转 ISO 字符串，
    // parse.Object 只还原顶层 timestamp，payload 内 Date 往返后成字符串。
    const when = new Date('2026-02-02T02:02:02.000Z')
    const original = baseline().payload({ when }).build()
    const roundTripped = MessageParser.parse(MessageParser.stringify(original))
    const payload = roundTripped.payload as { when: unknown }
    expect(payload.when).toBe('2026-02-02T02:02:02.000Z')
  })

  it('往返丢弃 payload 中值为 undefined 的键（JSON 天然行为）', () => {
    // 锁定真实行为：JSON.stringify 跳过 undefined 值键，
    // 如 taskComplete 未传 result 时往返后该键直接消失。
    const original = Message.taskComplete('a', 'b', 't-1')
    const roundTripped = MessageParser.parse(MessageParser.stringify(original))
    const payload = roundTripped.payload as Record<string, unknown>
    expect('result' in payload).toBe(false)
    expect(payload.taskId).toBe('t-1')
  })

  it('二次往返幂等：parse(stringify(roundTripped)) 与一次往返深相等', () => {
    // 锁定真实行为：往返系统在首轮后进入不动点，重复往返不漂移。
    const original = baseline().priority(MessagePriority.URGENT).ttl(9).build()
    const once = MessageParser.parse(MessageParser.stringify(original))
    const twice = MessageParser.parse(MessageParser.stringify(once))
    expect(twice).toEqual(once)
  })

  it('stringify 对标量 payload 输出合法 JSON 且可被 JSON.parse 还原', () => {
    // 锁定真实行为：stringify 只是带 Date 替换的 JSON.stringify，
    // 结果是标准 JSON 文本。
    const original = baseline().payload('plain').build()
    const json = MessageParser.stringify(original)
    const raw = JSON.parse(json) as { payload: unknown; timestamp: string }
    expect(raw.payload).toBe('plain')
    expect(typeof raw.timestamp).toBe('string')
  })
})

// ---------------------------------------------------------------------------
// Parser 多种 payload / 类型强制转换主流程
// ---------------------------------------------------------------------------
/** 最小合法解析对象工厂 */
function rapObj(overrides: Record<string, unknown>): Record<string, unknown> {
  const base: Record<string, unknown> = {
    version: '1.0.0',
    messageId: 'id-1',
    from: 'alice',
    to: 'bob',
    type: 'custom',
    payload: { ok: true },
  }
  return { ...base, ...overrides }
}

describe('T1116 Parser 类型强制转换与 payload 多样性', () => {
  it('payload 为字符串 / 数字 / 布尔 / 数组 / null 均合法', () => {
    // 锁定真实行为：parseObject 对 payload 类型零校验（仅查 !== undefined），
    // null 是合法 payload（与 Builder.build 的 undefined 拒绝一致）。
    const cases: unknown[] = ['str', 0, false, [1, 2], null, { a: 1 }]
    for (const p of cases) {
      const msg = MessageParser.parseObject(rapObj({ payload: p }))
      expect(msg.payload).toEqual(p)
    }
  })

  it('version/messageId 数值型输入被 String() 强制转换', () => {
    // 锁定真实行为：parseObject 用 String(obj.xxx) 归一化，不拒绝非字符串。
    const msg = MessageParser.parseObject(rapObj({ version: 2, messageId: 42 }))
    expect(msg.version).toBe('2')
    expect(msg.messageId).toBe('42')
  })

  it('ttl 为字符串数字时被 Number() 转换；ttl 缺省时不产生 ttl 键', () => {
    // 锁定真实行为：ttl!==undefined 才写入且经 Number() 强转，
    // '30' → 30；缺省则无键（不是 undefined 占位）。
    const withTtl = MessageParser.parseObject(rapObj({ ttl: '30' }))
    expect(withTtl.ttl).toBe(30)
    const without = MessageParser.parseObject(rapObj({}))
    expect('ttl' in without).toBe(false)
  })

  it('ttl=0 经 parseObject 保留为 0：解析层不做正数校验', () => {
    // 锁定真实行为（校验不一致怪癖）：Builder.ttl() 拒绝 <=0，
    // 但 Parser 只做 Number 强转不校验，0 原样入信封。
    const msg = MessageParser.parseObject(rapObj({ ttl: 0 }))
    expect(msg.ttl).toBe(0)
  })

  it('ttl 非数字字符串时经 Number() 变为 NaN 并保留', () => {
    // 锁定真实行为（怪癖）：Number('abc') 为 NaN，parseObject 不拦截。
    const msg = MessageParser.parseObject(rapObj({ ttl: 'abc' }))
    expect(Number.isNaN(msg.ttl)).toBe(true)
  })

  it('correlationId 为数字时被 String() 转换', () => {
    // 锁定真实行为：可选字段用真值守卫 + String() 强转。
    const msg = MessageParser.parseObject(rapObj({ correlationId: 777 }))
    expect(msg.correlationId).toBe('777')
  })

  it('correlationId 为空字符串时被丢弃（真值守卫）', () => {
    // 锁定真实行为（怪癖）：if (obj.correlationId) 使 '' 不写入信封。
    const msg = MessageParser.parseObject(rapObj({ correlationId: '' }))
    expect(msg.correlationId).toBeUndefined()
  })

  it('priority 缺省回退 NORMAL；显式字符串透传不校验枚举', () => {
    // 锁定真实行为：priority 用 || 回退且不做枚举白名单，
    // 非法字符串也能进入信封（只能靠 validate 兜底检查 type，priority 无此检查）。
    const def = MessageParser.parseObject(rapObj({}))
    expect(def.priority).toBe(MessagePriority.NORMAL)
    const weird = MessageParser.parseObject(rapObj({ priority: 'super-high' }))
    expect(weird.priority).toBe('super-high')
  })

  it('type 非法字符串不被 parseObject 拦截，原样进入信封', () => {
    // 锁定真实行为（校验分层怪癖）：parseObject 只查 type 真值，
    // 枚举合法性要到 MessageParser.validate 才报错。
    const msg = MessageParser.parseObject(rapObj({ type: 'not_a_type' }))
    expect(msg.type).toBe('not_a_type')
    const check = MessageParser.validate(msg)
    expect(check.valid).toBe(false)
    expect(check.errors).toContain('Invalid message type: not_a_type')
  })

  it('timestamp 为非法日期字符串时得到 Invalid Date 而非抛错', () => {
    // 锁定真实行为（怪癖）：new Date('garbage') 不抛错，
    // parseObject 也不校验 isNaN，信封里留着一个 Invalid Date。
    const msg = MessageParser.parseObject(rapObj({ timestamp: 'garbage' }))
    expect(msg.timestamp instanceof Date).toBe(true)
    expect(Number.isNaN(msg.timestamp.getTime())).toBe(true)
  })

  it('timestamp 为数字 0 时被真值守卫丢弃并回退为当前时间（epoch 0 无法表达）', () => {
    // 锁定真实行为（怪癖）：代码是 obj.timestamp ? new Date(...) : new Date()，
    // 数字 0 是 falsy，于是被当作缺省字段回退到解析时刻，而非 1970 纪元。
    const before = Date.now()
    const msg = MessageParser.parseObject(rapObj({ timestamp: 0 }))
    const after = Date.now()
    expect(msg.timestamp.getTime()).toBeGreaterThanOrEqual(before)
    expect(msg.timestamp.getTime()).toBeLessThanOrEqual(after)
  })

  it('未知顶层字段被丢弃：解析结果无多余键', () => {
    // 锁定真实行为：parseObject 是白名单构建，未知字段（如 attachments）不保留。
    const msg = MessageParser.parseObject(rapObj({ attachments: [{ name: 'x' }], extra: 1 }))
    expect('attachments' in msg).toBe(false)
    expect('extra' in msg).toBe(false)
  })

  it('metadata 对象引用原样透传（不克隆）', () => {
    // 锁定真实行为（别名怪癖）：metadata 直接赋值引用，外部修改会回污染信封。
    const metadata = { traceId: 't-9', nested: { a: 1 } }
    const msg = MessageParser.parseObject(rapObj({ metadata }))
    expect(msg.metadata).toBe(metadata)
  })

  it('数组 payload 与对象 payload 在 parse 后引用不变（parseObject 路径）', () => {
    // 锁定真实行为：parseObject 直接引用入参 payload，不做深拷贝。
    const payload = { deep: { list: [1] } }
    const msg = MessageParser.parseObject(rapObj({ payload }))
    expect(msg.payload).toBe(payload)
  })

  it('端点对象多余字段被剥离，仅保留 agentId/role/name/sessionId', () => {
    // 锁定真实行为：parseSingleEndpoint 是白名单重建，
    // 端点上的 avatar/url 等自定义字段被丢弃。
    const msg = MessageParser.parseObject(rapObj({
      from: { agentId: 'a', role: 'r', name: 'N', sessionId: 's', avatar: 'u', url: 'x' },
    }))
    expect(msg.from).toEqual({ agentId: 'a', role: 'r', name: 'N', sessionId: 's' })
  })

  it('端点 falsy 可选字段被丢弃：role 为空字符串时不写入键', () => {
    // 锁定真实行为：role/name/sessionId 用 if 真值守卫，'' 与 0 等被跳过。
    const msg = MessageParser.parseObject(rapObj({
      from: { agentId: 'a', role: '', name: 0 },
    }))
    expect(msg.from).toEqual({ agentId: 'a' })
    expect('role' in msg.from).toBe(false)
  })

  it('字符串端点数组中夹杂对象时逐项归一化', () => {
    // 锁定真实行为：数组逐项处理，字符串→{agentId}，对象→parseSingleEndpoint。
    const msg = MessageParser.parseObject(rapObj({
      to: ['b1', { agentId: 'b2', name: 'Bee' }],
    }))
    expect(msg.to).toEqual([{ agentId: 'b1' }, { agentId: 'b2', name: 'Bee' }])
  })

  it('单端点对象 to 归一化为单个对象（非数组）', () => {
    // 锁定真实行为：parseEndpoint 对单个对象返回对象，不自动包数组。
    const msg = MessageParser.parseObject(rapObj({ to: { agentId: 'only', role: 'lead' } }))
    expect(msg.to).toEqual({ agentId: 'only', role: 'lead' })
    expect(Array.isArray(msg.to)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 批量 / 并发构造
// ---------------------------------------------------------------------------
describe('T1116 批量与并发构造', () => {
  it('批量 100 条 create().build() messageId 全部唯一', () => {
    // 锁定真实行为：每实例构造器独立调 randomUUID，批量构建无 id 碰撞。
    const ids = new Set<string>()
    for (let i = 0; i < 100; i++) {
      ids.add(baseline().build().messageId)
    }
    expect(ids.size).toBe(100)
  })

  it('Promise.all 并发构造 50 条快捷消息 id 唯一且字段完整', () => {
    // 锁定真实行为：构建是纯同步 CPU 操作，并发只是宏任务轮次，
    // 每条消息仍拿到独立 UUID 与完整信封。
    const jobs = Array.from({ length: 50 }, (_, i) =>
      Promise.resolve().then(() =>
        Message.taskAssign('a', 'b', {
          taskId: `t-${i}`, taskType: 'code', title: 'T', description: 'D',
        }),
      ),
    )
    return Promise.all(jobs).then(msgs => {
      const ids = new Set(msgs.map(m => m.messageId))
      expect(ids.size).toBe(50)
      msgs.forEach((m, i) => {
        const payload = m.payload as { taskId: string }
        expect(payload.taskId).toBe(`t-${i}`)
      })
    })
  })

  it('两个独立 builder 实例互不串扰（build 一条不影响另一条的字段）', () => {
    // 锁定真实行为：实例状态隔离，setter 只写自身 message。
    const a = baseline().payload('A').priority(MessagePriority.LOW).build()
    const b = baseline().payload('B').priority(MessagePriority.URGENT).build()
    expect(a.payload).toBe('A')
    expect(b.payload).toBe('B')
    expect(a.priority).toBe(MessagePriority.LOW)
    expect(b.priority).toBe(MessagePriority.URGENT)
    expect(a.messageId).not.toBe(b.messageId)
  })

  it('同一 builder 循环构建 20 条 taskAssign 看 timestamp 单调不减', () => {
    // 锁定真实行为：同毫秒内构建 timestamp 相等，跨毫秒递增，绝不回退。
    let prev = -Infinity
    for (let i = 0; i < 20; i++) {
      const t = Message.taskAssign('a', 'b', {
        taskId: `x-${i}`, taskType: 'y', title: 't', description: 'd',
      }).timestamp.getTime()
      expect(t).toBeGreaterThanOrEqual(prev)
      prev = t
    }
  })

  it('批量解析 20 条 JSON 字符串全部成功且 payload 顺序保留', () => {
    // 锁定真实行为：parse 对每条独立处理，无全局状态污染。
    const jsons = Array.from({ length: 20 }, (_, i) =>
      MessageParser.stringify(baseline().payload({ seq: i }).build()),
    )
    const parsed = jsons.map(j => MessageParser.parse(j))
    parsed.forEach((m, i) => {
      const payload = m.payload as { seq: number }
      expect(payload.seq).toBe(i)
    })
  })
})

// ---------------------------------------------------------------------------
// 时间字段主流程
// ---------------------------------------------------------------------------
describe('T1116 时间字段', () => {
  it('timestamp 为 Date 实例且介于构建前后时刻之间', () => {
    // 锁定真实行为：timestamp 是真实 Date 对象，值落在 [before, after] 区间。
    const before = Date.now()
    const msg = baseline().build()
    const after = Date.now()
    expect(msg.timestamp instanceof Date).toBe(true)
    expect(msg.timestamp.getTime()).toBeGreaterThanOrEqual(before)
    expect(msg.timestamp.getTime()).toBeLessThanOrEqual(after)
  })

  it('fake timers 锁定下 taskComplete 的 completedAt 等于冻结时刻', () => {
    // 锁定真实行为：completedAt 在 payload 构建时 new Date()，
    // 与信封 timestamp 同源于同一时刻（fake 时钟下相等）。
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-03-03T03:03:03.000Z'))
      const msg = Message.taskComplete('a', 'b', 't-1', 'done')
      const payload = msg.payload as { completedAt: Date }
      expect(payload.completedAt.toISOString()).toBe('2026-03-03T03:03:03.000Z')
      expect(msg.timestamp.toISOString()).toBe('2026-03-03T03:03:03.000Z')
    } finally {
      vi.useRealTimers()
    }
  })

  it('fake timers 锁定下 voteCast 的 votedAt 等于冻结时刻', () => {
    // 锁定真实行为：voteCast payload 内 votedAt 为构建时刻 Date。
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-04-04T04:04:04.000Z'))
      const msg = Message.voteCast('a', 'b', 'v-1', 'o-1')
      const payload = msg.payload as { votedAt: Date }
      expect(payload.votedAt.toISOString()).toBe('2026-04-04T04:04:04.000Z')
    } finally {
      vi.useRealTimers()
    }
  })

  it('fake timers 锁定下 heartbeatAck 的 payload.timestamp 等于冻结时刻', () => {
    // 锁定真实行为：heartbeatAck 在 payload 中写入 { timestamp: new Date() }。
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-05-05T05:05:05.000Z'))
      const msg = Message.heartbeatAck('a', 'b', 'corr-hb')
      const payload = msg.payload as { timestamp: Date }
      expect(payload.timestamp.toISOString()).toBe('2026-05-05T05:05:05.000Z')
      expect(msg.correlationId).toBe('corr-hb')
    } finally {
      vi.useRealTimers()
    }
  })

  it('parse 缺省 timestamp 时回退为解析时刻（fake timers 锁定上界）', () => {
    // 锁定真实行为：无 timestamp 字段时 parseObject 填 new Date()。
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-06-06T06:06:06.000Z'))
      const msg = MessageParser.parseObject(rapObj({}))
      expect(msg.timestamp.toISOString()).toBe('2026-06-06T06:06:06.000Z')
    } finally {
      vi.useRealTimers()
    }
  })

  it('parse 保留显式 timestamp 的毫秒精度', () => {
    // 锁定真实行为：ISO 字符串解析后毫秒不变。
    const msg = MessageParser.parseObject(rapObj({ timestamp: '2026-01-02T03:04:05.678Z' }))
    expect(msg.timestamp.getTime()).toBe(Date.parse('2026-01-02T03:04:05.678Z'))
  })
})

// ---------------------------------------------------------------------------
// validate 错误累积顺序与 Builder.build 顺序（主流程互补）
// ---------------------------------------------------------------------------
describe('T1116 validate 错误顺序与分工', () => {
  it('validate 累积顺序固定：version → messageId → from → to → type → ttl', () => {
    // 锁定真实行为：validate 按源码声明顺序依次 push，
    // 全字段缺失时错误数组顺序恒定（而非字段迭代顺序）。
    const broken = {
      version: '', messageId: '', from: { agentId: '' }, to: { agentId: '' },
      type: '' as MessageType, priority: MessagePriority.NORMAL,
      payload: {}, ttl: -1, timestamp: new Date(),
    } satisfies AgentMessageEnvelope
    const result = MessageParser.validate(broken)
    expect(result.valid).toBe(false)
    expect(result.errors).toEqual([
      'Missing version',
      'Missing messageId',
      'Missing or invalid from field',
      'Invalid recipient',
      'Missing type',
      'TTL must be positive',
    ])
  })

  it('validate 只报真实有问题项：合法消息外加一步 ttl 负数仅一条错误', () => {
    // 锁定真实行为：validate 是累积式而非短路式，单项违规只产单条。
    const msg = { ...baseline().build(), ttl: -5 }
    const result = MessageParser.validate(msg)
    expect(result.errors).toEqual(['TTL must be positive'])
  })

  it('validate 检查 type 枚举合法性，但不检查 priority 枚举', () => {
    // 锁定真实行为（分层怪癖）：type 非法字符串被 validate 检出，
    // 而 priority 非法字符串不产任何错误（validate 对 priority 无检查）。
    const msg = {
      ...baseline().build(),
      type: 'bogus' as MessageType,
      priority: 'bogus-p' as MessagePriority,
    }
    const result = MessageParser.validate(msg)
    expect(result.errors).toEqual(['Invalid message type: bogus'])
  })

  it('validate 不检查 payload 是否存在（与 build/parseObject 的分工差异）', () => {
    // 锁定真实行为（校验分层怪癖）：payload=undefined 时 validate 仍 valid，
    // 只有 Builder.build 与 parseObject 会拒绝。
    const msg = { ...baseline().build(), payload: undefined }
    const result = MessageParser.validate(msg)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('build 失败顺序：同缺 from/type/payload 时先报 from（校验序固定）', () => {
    // 锁定真实行为：Builder.validate 按 from→to→type→payload 顺序短路抛错，
    // 第一缺口决定错误信息（与 parseObject 的检查顺序一致）。
    expect(() => MessageBuilder.create().build()).toThrow('Message must have a sender (from)')
    expect(() => MessageBuilder.create().from('a').build()).toThrow('Message must have a recipient (to)')
    expect(() => MessageBuilder.create().from('a').to('b').build()).toThrow('Message must have a type')
  })

  it('validate 对 to 为 undefined 报 Missing to field（区别于空数组文案）', () => {
    // 锁定真实行为：缺失与空列表是两条不同错误文案。
    const missing = { ...baseline().build(), to: undefined as unknown as AgentMessageEnvelope['to'] }
    expect(MessageParser.validate(missing).errors).toEqual(['Missing to field'])
    const empty = { ...baseline().build(), to: [] }
    expect(MessageParser.validate(empty).errors).toEqual(['Recipient list cannot be empty'])
  })

  it('validate 对 to 数组含空 agentId 成员报 Invalid recipient in list', () => {
    // 锁定真实行为：数组分支用 every 检查，任一空 agentId 即报整表错误。
    const msg = {
      ...baseline().build(),
      to: [{ agentId: 'ok' }, { agentId: '' }],
    }
    expect(MessageParser.validate(msg).errors).toEqual(['Invalid recipient in list'])
  })
})

afterEach(() => {
  vi.useRealTimers()
})
