/**
 * 通信域边界回归测试 —— MessageBuilder / Message / MessageParser
 *
 * 该域此前没有任何测试覆盖（src/lib/agents/communication/** 只有实现文件）。
 * 本文件聚焦「边界与异常路径」：
 *  - 构造器校验（缺 from/to/type/payload）
 *  - 收件人为空数组 / 数组首元素为 null
 *  - TTL 非正数
 *  - addTo 的三种形态（字符串 / 端点对象 / 已有数组）
 *  - metadata / tags 的惰性初始化
 *  - Parser 的字段缺失、类型转换、端点解析三种形态
 *  - stringify 的 Date → ISO 序列化
 *  - validate 的错误累积
 */

import { describe, it, expect } from 'vitest'
import {
  MessageBuilder,
  MessageParser,
} from '@/lib/agents/communication/message-builder'
import {
  Message,
} from '@/lib/agents/communication/message-builder'
import {
  MessageType,
  MessagePriority,
  PROTOCOL_VERSION,
} from '@/lib/agents/communication/types'

// ---------------------------------------------------------------------------
// MessageBuilder —— 基础构建
// ---------------------------------------------------------------------------

describe('MessageBuilder 基础构建', () => {
  it('create() 生成默认字段：协议版本、UUID、当前时间、NORMAL 优先级', () => {
    const before = Date.now()
    const msg = MessageBuilder.create().from('a').to('b').type(MessageType.CUSTOM).payload({}).build()

    expect(msg.version).toBe(PROTOCOL_VERSION)
    expect(msg.messageId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(msg.priority).toBe(MessagePriority.NORMAL)
    expect(msg.timestamp.getTime()).toBeGreaterThanOrEqual(before - 1000)
  })

  it('from() 接受字符串端点，转换为 { agentId }', () => {
    const msg = MessageBuilder.create().from('agent-x').to('agent-y').type(MessageType.CUSTOM).payload(1).build()
    expect(msg.from).toEqual({ agentId: 'agent-x' })
    expect(msg.to).toEqual({ agentId: 'agent-y' })
  })

  it('from() 接受完整端点对象并保留 role/name/sessionId', () => {
    const endpoint = { agentId: 'a1', role: 'worker', name: 'Worker A', sessionId: 's1' }
    const msg = MessageBuilder.create().from(endpoint).to('b').type(MessageType.CUSTOM).payload(null).build()
    expect(msg.from).toEqual(endpoint)
  })

  it('to() 接受字符串数组，映射为端点数组', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .to(['b', 'c'])
      .type(MessageType.CUSTOM)
      .payload(null)
      .build()
    expect(msg.to).toEqual([{ agentId: 'b' }, { agentId: 'c' }])
  })

  it('to() 接受端点对象数组，原样保留', () => {
    const eps = [{ agentId: 'b', role: 'r' }, { agentId: 'c' }]
    const msg = MessageBuilder.create().from('a').to(eps).type(MessageType.CUSTOM).payload(null).build()
    expect(msg.to).toEqual(eps)
  })

  it('所有 setter 返回 this（可链式调用）', () => {
    const builder = MessageBuilder.create()
    expect(builder.from('a')).toBe(builder)
    expect(builder.to('b')).toBe(builder)
    expect(builder.type(MessageType.CUSTOM)).toBe(builder)
    expect(builder.priority(MessagePriority.LOW)).toBe(builder)
    expect(builder.payload(null)).toBe(builder)
    expect(builder.correlationId('c1')).toBe(builder)
    expect(builder.replyTo('r1')).toBe(builder)
    expect(builder.ttl(10)).toBe(builder)
    expect(builder.metadata({ source: 'x' })).toBe(builder)
    expect(builder.addMetadata('k', 1)).toBe(builder)
    expect(builder.traceId('t1')).toBe(builder)
    expect(builder.addTag('k', 'v')).toBe(builder)
  })
})

// ---------------------------------------------------------------------------
// MessageBuilder —— 校验与异常
// ---------------------------------------------------------------------------

describe('MessageBuilder 校验与异常', () => {
  it('缺少 from 时 build() 抛错', () => {
    expect(() =>
      MessageBuilder.create().to('b').type(MessageType.CUSTOM).payload({}).build()
    ).toThrow(/sender/i)
  })

  it('缺少 to 时 build() 抛错', () => {
    expect(() =>
      MessageBuilder.create().from('a').type(MessageType.CUSTOM).payload({}).build()
    ).toThrow(/recipient/i)
  })

  it('缺少 type 时 build() 抛错', () => {
    expect(() =>
      MessageBuilder.create().from('a').to('b').payload({}).build()
    ).toThrow(/type/i)
  })

  it('payload 为 undefined 时 build() 抛错（null 合法）', () => {
    expect(() =>
      MessageBuilder.create().from('a').to('b').type(MessageType.CUSTOM).build()
    ).toThrow(/payload/i)

    const ok = MessageBuilder.create().from('a').to('b').type(MessageType.CUSTOM).payload(null).build()
    expect(ok.payload).toBeNull()
  })

  it('to([]) 抛错：收件人列表不能为空', () => {
    expect(() => MessageBuilder.create().to([])).toThrow(/cannot be empty/i)
  })

  it('to([undefined]) 抛错：首个收件人不能为空', () => {
    expect(() =>
      MessageBuilder.create().to([undefined as unknown as string])
    ).toThrow(/null or undefined/i)
  })

  it('ttl(0) 与 ttl(-1) 均抛错', () => {
    expect(() => MessageBuilder.create().ttl(0)).toThrow(/TTL must be positive/i)
    expect(() => MessageBuilder.create().ttl(-5)).toThrow(/TTL must be positive/i)
  })
})

// ---------------------------------------------------------------------------
// MessageBuilder —— addTo / metadata / tags
// ---------------------------------------------------------------------------

describe('MessageBuilder addTo 与元数据', () => {
  it('addTo 在无收件人时直接赋值', () => {
    const msg = MessageBuilder.create().from('a').addTo('b').type(MessageType.CUSTOM).payload(null).build()
    expect(msg.to).toEqual({ agentId: 'b' })
  })

  it('addTo 在单端点时升级为数组', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .to('b')
      .addTo('c')
      .type(MessageType.CUSTOM)
      .payload(null)
      .build()
    expect(msg.to).toEqual([{ agentId: 'b' }, { agentId: 'c' }])
  })

  it('addTo 在已是数组时追加而不是嵌套', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .to(['b', 'c'])
      .addTo('d')
      .type(MessageType.CUSTOM)
      .payload(null)
      .build()
    expect(msg.to).toEqual([{ agentId: 'b' }, { agentId: 'c' }, { agentId: 'd' }])
  })

  it('addTo 接受端点对象', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .addTo({ agentId: 'z', role: 'worker' })
      .type(MessageType.CUSTOM)
      .payload(null)
      .build()
    expect(msg.to).toEqual({ agentId: 'z', role: 'worker' })
  })

  it('addMetadata 在 metadata 缺失时惰性创建对象', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .to('b')
      .type(MessageType.CUSTOM)
      .payload(null)
      .addMetadata('attempt', 3)
      .build()
    expect(msg.metadata).toEqual({ attempt: 3 })
  })

  it('traceId 写入 metadata.traceId', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .to('b')
      .type(MessageType.CUSTOM)
      .payload(null)
      .traceId('trace-1')
      .build()
    expect(msg.metadata?.traceId).toBe('trace-1')
  })

  it('addTag 在 tags 缺失时惰性创建，且不覆盖已有 metadata 字段', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .to('b')
      .type(MessageType.CUSTOM)
      .payload(null)
      .addMetadata('source', 'svc')
      .addTag('env', 'prod')
      .addTag('region', 'cn')
      .build()
    expect(msg.metadata?.source).toBe('svc')
    expect(msg.metadata?.tags).toEqual({ env: 'prod', region: 'cn' })
  })

  it('highPriority / urgent 映射到 HIGH / URGENT', () => {
    const base = () => MessageBuilder.create().from('a').to('b').type(MessageType.CUSTOM).payload(null)
    expect(base().highPriority().build().priority).toBe(MessagePriority.HIGH)
    expect(base().urgent().build().priority).toBe(MessagePriority.URGENT)
  })

  it('MessageBuilder.from(original) 生成新 messageId、沿用 correlationId 并设置 replyTo', () => {
    const original = MessageBuilder.create()
      .from('sender')
      .to('target')
      .type(MessageType.DATA_REQUEST)
      .payload({ x: 1 })
      .build()

    const reply = MessageBuilder.from(original)
      .to('other')
      .type(MessageType.DATA_RESPONSE)
      .payload({ y: 2 })
      .build()

    expect(reply.messageId).not.toBe(original.messageId)
    expect(reply.correlationId).toBe(original.messageId)
    expect(reply.replyTo).toBe('sender')
  })

  it('MessageBuilder.from(original) 在原消息已有 correlationId 时优先沿用', () => {
    const original = MessageBuilder.create()
      .from('sender')
      .to('target')
      .type(MessageType.DATA_REQUEST)
      .payload({})
      .correlationId('corr-42')
      .build()

    const reply = MessageBuilder.from(original).type(MessageType.DATA_RESPONSE).payload({}).build()
    expect(reply.correlationId).toBe('corr-42')
    expect(reply.replyTo).toBe('sender')
  })
})

// ---------------------------------------------------------------------------
// Message 快捷函数
// ---------------------------------------------------------------------------

describe('Message 快捷函数', () => {
  it('taskAssign 默认 priority 为 medium', () => {
    const msg = Message.taskAssign('a', 'b', {
      taskId: 't1',
      taskType: 'code',
      title: 'T',
      description: 'D',
    })
    expect(msg.type).toBe(MessageType.TASK_ASSIGN)
    expect((msg.payload as { priority: string }).priority).toBe('medium')
  })

  it('taskAssign 保留显式 priority 与额外参数', () => {
    const msg = Message.taskAssign('a', 'b', {
      taskId: 't1',
      taskType: 'code',
      title: 'T',
      description: 'D',
      priority: 'urgent',
      parameters: { retries: 2 },
    })
    expect((msg.payload as { priority: string }).priority).toBe('urgent')
    expect((msg.payload as { parameters: unknown }).parameters).toEqual({ retries: 2 })
  })

  it('taskComplete 携带 taskId、result 与 completedAt', () => {
    const msg = Message.taskComplete('a', 'b', 't1', { ok: true })
    const p = msg.payload as { taskId: string; result: unknown; completedAt: Date }
    expect(msg.type).toBe(MessageType.TASK_COMPLETE)
    expect(p.taskId).toBe('t1')
    expect(p.result).toEqual({ ok: true })
    expect(p.completedAt).toBeInstanceOf(Date)
  })

  it('collabRequest 透传协作参数', () => {
    const msg = Message.collabRequest('a', 'b', {
      collaborationId: 'c1',
      type: 'handoff',
      resource: 'doc.md',
    })
    expect(msg.type).toBe(MessageType.COLLAB_REQUEST)
    expect((msg.payload as { collaborationId: string }).collaborationId).toBe('c1')
  })

  it('dataRequest / dataResponse 组成请求-响应对，correlationId 一致', () => {
    const req = Message.dataRequest('a', 'b', { dataType: 'rows', action: 'query' })
    const res = Message.dataResponse('b', 'a', 'corr-1', [{ id: 1 }])
    expect(req.type).toBe(MessageType.DATA_REQUEST)
    expect(res.type).toBe(MessageType.DATA_RESPONSE)
    expect(res.correlationId).toBe('corr-1')
    expect((res.payload as { data: unknown }).data).toEqual([{ id: 1 }])
  })

  it('notify 按 level 映射到四种通知类型', () => {
    const cases: Array<['info' | 'warning' | 'error' | 'success', MessageType]> = [
      ['info', MessageType.NOTIFY_INFO],
      ['warning', MessageType.NOTIFY_WARNING],
      ['error', MessageType.NOTIFY_ERROR],
      ['success', MessageType.NOTIFY_SUCCESS],
    ]
    for (const [level, expected] of cases) {
      const msg = Message.notify('a', 'b', { title: 'T', content: 'C', level })
      expect(msg.type).toBe(expected)
    }
  })

  it('notify 支持多收件人', () => {
    const msg = Message.notify('a', ['b', 'c'], { title: 'T', content: 'C', level: 'info' })
    expect(msg.to).toEqual([{ agentId: 'b' }, { agentId: 'c' }])
  })

  it('heartbeat 固定发往 system 并携带状态', () => {
    const msg = Message.heartbeat('a', 'busy', { load: 0.9 })
    expect(msg.type).toBe(MessageType.HEARTBEAT)
    expect(msg.to).toEqual({ agentId: 'system' })
    expect((msg.payload as { status: string }).status).toBe('busy')
    expect((msg.payload as { load: number }).load).toBe(0.9)
  })

  it('heartbeatAck 回填 correlationId 与 timestamp', () => {
    const msg = Message.heartbeatAck('a', 'b', 'corr-9')
    expect(msg.type).toBe(MessageType.HEARTBEAT_ACK)
    expect(msg.correlationId).toBe('corr-9')
    expect((msg.payload as { timestamp: Date }).timestamp).toBeInstanceOf(Date)
  })

  it('capabilityQuery / capabilityResponse 携带能力清单', () => {
    const q = Message.capabilityQuery('a', 'b')
    const r = Message.capabilityResponse('b', 'a', 'c1', { capabilities: ['x'], skills: ['y'] })
    expect(q.type).toBe(MessageType.CAPABILITY_QUERY)
    expect(q.payload).toEqual({})
    expect(r.type).toBe(MessageType.CAPABILITY_RESPONSE)
    expect(r.correlationId).toBe('c1')
    expect((r.payload as { capabilities: string[] }).capabilities).toEqual(['x'])
  })

  it('meetingInvite 将 participants 字符串数组转成端点数组', () => {
    const msg = Message.meetingInvite('a', ['b', 'c'], {
      meetingId: 'm1',
      title: 'Sync',
      startTime: new Date(),
      participants: ['d', 'e'],
      type: 'standup',
    })
    expect(msg.type).toBe(MessageType.MEETING_INVITE)
    expect((msg.payload as { participants: unknown }).participants).toEqual([
      { agentId: 'd' },
      { agentId: 'e' },
    ])
  })

  it('voteStart 透传选项与 quorum', () => {
    const msg = Message.voteStart('a', 'b', {
      voteId: 'v1',
      topic: 'Ship?',
      options: [{ id: 'o1', label: 'Yes' }, { id: 'o2', label: 'No' }],
      quorum: 2,
    })
    expect(msg.type).toBe(MessageType.VOTE_START)
    expect((msg.payload as { options: unknown[] }).options).toHaveLength(2)
  })

  it('voteCast 记录投票时间', () => {
    const msg = Message.voteCast('a', 'b', 'v1', 'o1')
    expect(msg.type).toBe(MessageType.VOTE_CAST)
    expect((msg.payload as { votedAt: Date }).votedAt).toBeInstanceOf(Date)
  })

  it('custom 应用可选的 priority / ttl / metadata', () => {
    const msg = Message.custom('a', 'b', { hello: 'world' }, {
      priority: MessagePriority.URGENT,
      ttl: 30,
      metadata: { source: 'test' },
    })
    expect(msg.type).toBe(MessageType.CUSTOM)
    expect(msg.priority).toBe(MessagePriority.URGENT)
    expect(msg.ttl).toBe(30)
    expect(msg.metadata?.source).toBe('test')
  })

  it('custom 不传 options 时使用默认优先级且无 ttl', () => {
    const msg = Message.custom('a', 'b', { hello: 'world' })
    expect(msg.priority).toBe(MessagePriority.NORMAL)
    expect(msg.ttl).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// MessageParser
// ---------------------------------------------------------------------------

describe('MessageParser', () => {
  const valid = {
    version: PROTOCOL_VERSION,
    messageId: 'm-1',
    timestamp: '2026-01-01T00:00:00.000Z',
    from: 'a',
    to: 'b',
    type: MessageType.CUSTOM,
    payload: { ok: true },
  }

  it('parse 解析合法 JSON 字符串并把 timestamp 转成 Date', () => {
    const msg = MessageParser.parse(JSON.stringify(valid))
    expect(msg.messageId).toBe('m-1')
    expect(msg.timestamp).toBeInstanceOf(Date)
    expect(msg.timestamp.toISOString()).toBe('2026-01-01T00:00:00.000Z')
  })

  it('parse 遇到非法 JSON 时抛出可读错误', () => {
    expect(() => MessageParser.parse('{not json')).toThrow(/Failed to parse message/i)
  })

  it('parseObject 拒绝 null / 非对象', () => {
    expect(() => MessageParser.parseObject(null)).toThrow(/must be an object/i)
    expect(() => MessageParser.parseObject('str')).toThrow(/must be an object/i)
  })

  it('parseObject 缺少必需字段时逐个报错', () => {
    expect(() => MessageParser.parseObject({ ...valid, version: undefined })).toThrow(/missing version/i)
    expect(() => MessageParser.parseObject({ ...valid, messageId: undefined })).toThrow(/missing messageId/i)
    expect(() => MessageParser.parseObject({ ...valid, from: undefined })).toThrow(/missing from/i)
    expect(() => MessageParser.parseObject({ ...valid, to: undefined })).toThrow(/missing to/i)
    expect(() => MessageParser.parseObject({ ...valid, type: undefined })).toThrow(/missing type/i)
    expect(() => MessageParser.parseObject({ ...valid, payload: undefined })).toThrow(/missing payload/i)
  })

  it('parseObject 接受字符串端点并归一化为对象', () => {
    const msg = MessageParser.parseObject(valid)
    expect(msg.from).toEqual({ agentId: 'a' })
    expect(msg.to).toEqual({ agentId: 'b' })
  })

  it('parseObject 支持数组端点（字符串与对象混合）', () => {
    const msg = MessageParser.parseObject({ ...valid, to: ['b', { agentId: 'c', role: 'worker' }] })
    expect(msg.to).toEqual([{ agentId: 'b' }, { agentId: 'c', role: 'worker' }])
  })

  it('parseObject 端点对象缺少 agentId 时抛错', () => {
    expect(() => MessageParser.parseObject({ ...valid, to: { role: 'worker' } })).toThrow(/missing agentId/i)
  })

  it('parseObject 缺少 timestamp 时回退为当前时间', () => {
    const { timestamp: _drop, ...noTs } = valid
    const msg = MessageParser.parseObject(noTs)
    expect(msg.timestamp).toBeInstanceOf(Date)
  })

  it('parseObject 归一化可选字段 ttl / correlationId / replyTo / metadata', () => {
    const msg = MessageParser.parseObject({
      ...valid,
      ttl: '45',
      correlationId: 123,
      replyTo: 456,
      metadata: { source: 'x' },
    })
    expect(msg.ttl).toBe(45)
    expect(msg.correlationId).toBe('123')
    expect(msg.replyTo).toBe('456')
    expect(msg.metadata).toEqual({ source: 'x' })
  })

  it('parseObject 默认 priority 为 NORMAL', () => {
    const msg = MessageParser.parseObject(valid)
    expect(msg.priority).toBe(MessagePriority.NORMAL)
  })

  it('stringify 将 Date 字段序列化为 ISO 字符串', () => {
    const msg = MessageBuilder.create()
      .from('a')
      .to('b')
      .type(MessageType.CUSTOM)
      .payload(null)
      .build()
    const json = MessageParser.stringify(msg)
    expect(json).toContain(msg.timestamp.toISOString())
    expect(JSON.parse(json).timestamp).toBe(msg.timestamp.toISOString())
  })

  it('stringify → parse 往返后核心字段保持一致', () => {
    const msg = Message.taskComplete('a', 'b', 't-7', { v: 1 })
    const round = MessageParser.parse(MessageParser.stringify(msg))
    expect(round.messageId).toBe(msg.messageId)
    expect(round.type).toBe(msg.type)
    // completedAt 是 Date，序列化后是 ISO 字符串 —— 按字段比较而非整体深比较
    const original = msg.payload as { taskId: string; result: unknown; completedAt: Date }
    const parsed = round.payload as { taskId: string; result: unknown; completedAt: string }
    expect(parsed.taskId).toBe(original.taskId)
    expect(parsed.result).toEqual(original.result)
    expect(parsed.completedAt).toBe(original.completedAt.toISOString())
  })

  it('validate 对完整消息返回 valid', () => {
    const msg = MessageBuilder.create().from('a').to('b').type(MessageType.CUSTOM).payload(null).build()
    expect(MessageParser.validate(msg)).toEqual({ valid: true, errors: [] })
  })

  it('validate 累积多条错误而不是只报第一条', () => {
    const result = MessageParser.validate({
      version: '',
      messageId: '',
      timestamp: new Date(),
      from: { agentId: '' },
      to: { agentId: '' },
      type: 'not_a_type' as MessageType,
      priority: MessagePriority.NORMAL,
      payload: null,
      ttl: 0,
    })
    expect(result.valid).toBe(false)
    expect(result.errors.length).toBeGreaterThanOrEqual(4)
    expect(result.errors.join(' ')).toMatch(/Missing version/i)
    expect(result.errors.join(' ')).toMatch(/Invalid message type/i)
    expect(result.errors.join(' ')).toMatch(/TTL must be positive/i)
  })

  it('validate 拒绝空的收件人数组', () => {
    const result = MessageParser.validate({
      version: PROTOCOL_VERSION,
      messageId: 'm',
      timestamp: new Date(),
      from: { agentId: 'a' },
      to: [],
      type: MessageType.CUSTOM,
      priority: MessagePriority.NORMAL,
      payload: null,
    })
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Recipient list cannot be empty')
  })

  it('validate 拒绝数组中缺少 agentId 的成员', () => {
    const result = MessageParser.validate({
      version: PROTOCOL_VERSION,
      messageId: 'm',
      timestamp: new Date(),
      from: { agentId: 'a' },
      to: [{ agentId: '' }],
      type: MessageType.CUSTOM,
      priority: MessagePriority.NORMAL,
      payload: null,
    })
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('Invalid recipient in list')
  })
})
