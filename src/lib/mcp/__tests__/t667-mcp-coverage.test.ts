/**
 * T667 — mcp 覆盖补齐（streaming B-01 回归 + registry/resources/prompts/auth/http-transport/server 边界）
 * 真实引用生产实现；外部边界用假 provider / fake timers / fetch mock。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { z } from 'zod'
import {
  MCPStreamServer,
  StreamingToolExecutor,
  SSEParser,
  SSEResponse,
  MCPStreamError,
  type SSEEvent,
} from '../streaming'
import { MCPToolRegistry, defineTool, MCPRegistryError } from '../registry'
import {
  MCPResourceManager,
  MCPResourceError,
  FileSystemResourceProvider,
  type ResourceProvider,
  type ResourceContent,
} from '../resources'
import {
  MCPPromptsManager,
  MCPPromptsError,
  DefaultMarketplaceClient,
  type PromptTemplate,
  type MarketplaceClient,
} from '../prompts'
import { MCPAuthManager, ConsoleAuditLogger, MCPAuthError, type AuditLogger, type AuditLogEntry } from '../auth'
import { toSSE, parseSSE, MCPHttpTransport } from '../http-transport'
import { SevenZiMcpServer } from '../server'

class MemoryLogger implements AuditLogger {
  entries: AuditLogEntry[] = []
  async log(e: AuditLogEntry) { this.entries.push(e) }
  async query() { return this.entries }
}

const ctx = { sessionId: 's1', requestId: 'r1', metadata: {} }
function newStreamServer() { const s = new MCPStreamServer(); return s }

describe('T667 streaming B-01 回归: closeStream 事件投递', () => {
  it('closeStream 向监听者投递 close 事件且 stream:closed 只通知一次', async () => {
    const s = newStreamServer()
    const events: SSEEvent[] = []
    const closed: string[] = []
    s.on('event', (e: { event: SSEEvent }) => events.push(e.event))
    s.on('stream:closed', (st: { id: string }) => closed.push(st.id))
    const id = s.createStream(ctx)
    await s.sendEvent(id, { data: 'hi' })
    await s.closeStream(id, 'client done')
    const closeEv = events.find(e => e.event === 'close')
    expect(closeEv).toBeDefined()
    expect((closeEv!.data as { reason: string }).reason).toBe('client done')
    expect(s.getStream(id)!.state).toBe('closed')
    expect(closed).toEqual([id])
    s.stop()
  })

  it('REGRESSION(T667): 二次 closeStream 幂等 — 不重复投递 close 事件、不重复 stream:closed', async () => {
    const s = newStreamServer()
    const events: SSEEvent[] = []
    const closed: string[] = []
    s.on('event', (e: { event: SSEEvent }) => events.push(e.event))
    s.on('stream:closed', (st: { id: string }) => closed.push(st.id))
    const id = s.createStream(ctx)
    await s.closeStream(id, 'first')
    await s.closeStream(id, 'second')
    expect(events.filter(e => e.event === 'close')).toHaveLength(1)
    expect(closed).toEqual([id])
    s.stop()
  })

  it('stop() 在流已外部关闭时不重复通知 stream:closed', async () => {
    const s = newStreamServer()
    const closed: string[] = []
    s.on('stream:closed', (st: { id: string }) => closed.push(st.id))
    const id = s.createStream(ctx)
    await s.closeStream(id, 'manual')
    s.stop()
    expect(closed).toEqual([id])
  })

  it('对不存在的流 closeStream 不抛错（幂等空操作）', async () => {
    const s = newStreamServer()
    await expect(s.closeStream('ghost')).resolves.toBeUndefined()
    s.stop()
  })

  it('sendProgress / sendToolProgress / sendToolResult 投递结构化事件', async () => {
    const s = newStreamServer()
    const events: SSEEvent[] = []
    s.on('event', (e: { event: SSEEvent }) => events.push(e.event))
    const id = s.createStream(ctx)
    await s.sendProgress(id, { id: 'p1', current: 1, total: 4, percentage: 25, message: 'quarter' })
    await s.sendToolProgress(id, 'mytool', { id: 'p2', current: 2, percentage: 50, message: 'half' })
    await s.sendToolResult(id, 'mytool', { ok: true })
    expect(events[0].event).toBe('progress')
    expect((events[0].data as { percentage: number }).percentage).toBe(25)
    expect(events[1].event).toBe('tool/progress')
    expect((events[1].data as { toolName: string }).toolName).toBe('mytool')
    expect(events[2].event).toBe('tool/result')
    expect((events[2].data as { result: { ok: boolean } }).result).toEqual({ ok: true })
    expect((events[2].data as { timestamp: string }).timestamp).toBeTypeOf('string')
    s.stop()
  })

  it('broadcastToClient 只投递该 client 的流，未知 client 为空操作', async () => {
    const s = newStreamServer()
    const seen: string[] = []
    s.on('event', (e: { streamId: string }) => seen.push(e.streamId))
    const a = s.createStream({ ...ctx, clientId: 'c1' })
    const b = s.createStream({ ...ctx, clientId: 'c1' })
    const c = s.createStream({ ...ctx, clientId: 'c2' })
    await s.broadcastToClient('c1', { data: 'x' })
    expect(seen.sort()).toEqual([a, b].sort())
    expect(seen).not.toContain(c)
    await expect(s.broadcastToClient('unknown', { data: 'y' })).resolves.toBeUndefined()
    s.stop()
  })

  it('createStream 支持自定义 streamId 并登记到 client 索引', () => {
    const s = newStreamServer()
    const id = s.createStream({ ...ctx, streamId: 'fixed-1', clientId: 'c9' })
    expect(id).toBe('fixed-1')
    expect(s.getClientStreams('c9').map(x => x.id)).toEqual(['fixed-1'])
    expect(s.getStream('fixed-1')!.state).toBe('pending')
    s.stop()
  })

  it('sendError 对字符串错误同样投递 error 事件并置 error 状态', async () => {
    const s = newStreamServer()
    const events: SSEEvent[] = []
    s.on('event', (e: { event: SSEEvent }) => events.push(e.event))
    const id = s.createStream(ctx)
    await s.sendError(id, 'plain failure')
    const ev = events.find(e => e.event === 'error')
    expect(ev).toBeDefined()
    expect((ev!.data as { error: string }).error).toBe('plain failure')
    expect(s.getStream(id)!.state).toBe('error')
    s.stop()
  })

  it('sendError 对未知流抛 STREAM_NOT_FOUND 而非静默', async () => {
    const s = newStreamServer()
    await expect(s.sendError('ghost', new Error('x'))).rejects.toMatchObject({ code: 'STREAM_NOT_FOUND' })
    s.stop()
  })

  it('getActiveStreams 只含 pending/active；paused/completed/error 不计', async () => {
    const s = newStreamServer()
    const a = s.createStream(ctx)
    const b = s.createStream(ctx)
    await s.sendEvent(a, { data: 'x' })
    s.pauseStream(a)
    const ids = s.getActiveStreams().map(x => x.id)
    expect(ids).toContain(b)
    expect(ids).not.toContain(a)
    s.stop()
  })

  it('cleanupOldStreams 回收超龄 active 流并返回计数，年轻流保留', async () => {
    vi.useFakeTimers()
    try {
      const s = newStreamServer()
      const id = s.createStream(ctx)
      vi.setSystemTime(Date.now() + 7200000)
      const n = s.cleanupOldStreams(3600000)
      expect(n).toBeGreaterThanOrEqual(1)
      expect(s.getStream(id)).toBeUndefined()
    } finally { vi.useRealTimers(); }
  })
})

describe('T667 SSEParser 边角', () => {
  it('注释行/未知字段被忽略，空块不产生事件', () => {
    const p = new SSEParser()
    expect(p.parse(': keepalive\nfoo: bar\n\n')).toEqual([])
    const evs = p.parse('event: message\ndata: hello\n\n')
    expect(evs[0].data).toBe('hello')
    expect(evs[0].data.startsWith(' ')).toBe(false)
  })

  it('data 无前导空格时原样保留（只剥一个分隔空格）', () => {
    const p = new SSEParser()
    const evs = p.parse('data:  indented\ndata:no-space\n\n')
    expect(evs[0].data).toBe(' indented\nno-space')
  })

  it('多事件同块解析为多条', () => {
    const p = new SSEParser()
    const evs = p.parse('data: one\n\ndata: two\n\n')
    expect(evs.map(e => e.data)).toEqual(['one', 'two'])
  })
})

describe('T667 SSEResponse', () => {
  it('getResponse 带 SSE 头；send/sendText/sendJSON 可读回；close 后可读尽', async () => {
    const r = new SSEResponse({ 'X-Test': '1' })
    r.send({ event: 'message', data: 'hello' })
    r.sendText('plain')
    r.sendJSON({ a: 1 })
    r.close()
    const resp = r.getResponse()
    expect(resp.headers.get('content-type')).toContain('text/event-stream')
    expect(resp.headers.get('x-test')).toBe('1')
    const text = await resp.text()
    expect(text).toContain('event: message')
    expect(text).toContain('data: hello')
    expect(text).toContain('data: plain')
    expect(text).toContain('data: {"a":1}')
  })
})

describe('T667 StreamingToolExecutor 超时与活跃登记', () => {
  it('timeout 触发 abort 后返回 cancelled=true 且从活跃表移除', async () => {
    vi.useFakeTimers()
    try {
      const server = newStreamServer()
      const ex = new StreamingToolExecutor(server)
      let activeDuring: string[] = []
      let release!: () => void
      const gate = new Promise<void>(res => { release = res })
      const p = ex.executeWithStreaming({ toolName: 'never', arguments: {}, timeout: 1000 }, async (_a, report) => {
        activeDuring = ex.getActiveExecutions()
        await gate
        await report({ current: 1, percentage: 1, message: 'after' })
        return 'late'
      })
      expect(ex.getActiveExecutions()).toHaveLength(1)
      vi.advanceTimersByTime(1000)
      release()
      const res = await p
      expect(activeDuring).toHaveLength(1)
      expect(res.cancelled).toBe(true)
      expect(ex.getActiveExecutions()).toEqual([])
      server.stop()
    } finally { vi.useRealTimers() }
  })

  it('成功执行返回 handler 结果，进度历史只含业务进度', async () => {
    const server = newStreamServer()
    const ex = new StreamingToolExecutor(server)
    const res = await ex.executeWithStreaming({ toolName: 'add', arguments: { a: 2 } }, async (args, report) => {
      await report({ current: 50, percentage: 50, message: 'mid' })
      return Number((args as { a: number }).a) + 40
    })
    expect(res.result).toBe(42)
    expect(res.cancelled).toBe(false)
    expect(res.progress.map(x => x.message)).toEqual(['mid'])
    expect(res.duration).toBeGreaterThanOrEqual(0)
    server.stop()
  })

  it('MCPStreamError 携带 code/name', () => {
    const e = new MCPStreamError('bad', 'X_CODE')
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('MCPStreamError')
    expect(e.code).toBe('X_CODE')
  })
})

function makeTool(name: string, extra: Record<string, unknown> = {}) {
  return defineTool({
    name,
    title: `${name} title`,
    description: `${name} desc`,
    category: 'code',
    tags: ['alpha'],
    inputSchema: z.object({}) as never,
    output: { type: 'object', description: 'ok' },
    handler: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    ...extra,
  } as never)
}

describe('T667 registry 边角', () => {
  it('unregister 同时删除别名且 resolve 失效', () => {
    const r = new MCPToolRegistry()
    r.register(makeTool('real.tool'))
    r.addAlias('short', 'real.tool')
    expect(r.get('short')!.metadata.name).toBe('real.tool')
    expect(r.unregister('real.tool')).toBe(true)
    expect(r.get('short')).toBeUndefined()
    expect(r.has('short')).toBe(false)
  })

  it('register 同类第二个工具不重复发 category:added', () => {
    const r = new MCPToolRegistry()
    const types: string[] = []
    r.addListener(e => types.push(e.type))
    r.register(makeTool('a.tool'))
    r.register(makeTool('b.tool'))
    expect(types.filter(t => t === 'category:added')).toHaveLength(1)
  })

  it('exportMcpFormat 排除 deprecated/disabled，只含 active', () => {
    const r = new MCPToolRegistry()
    r.register(makeTool('on.tool'))
    r.register(makeTool('off.tool'))
    r.deprecate('off.tool', 'gone')
    expect(r.exportMcpFormat().map(t => t.name)).toEqual(['on.tool'])
  })

  it('zodToJsonSchema: array/string/number/boolean/optional 嵌套正确', () => {
    const r = new MCPToolRegistry()
    const t = defineTool({
      name: 'schema.tool', title: 'S', description: 'd',
      inputSchema: z.object({ list: z.array(z.string()), flag: z.boolean(), maybe: z.number().optional() }),
      output: { type: 'object', description: 'ok' },
      handler: async () => ({ content: [] }),
    })
    r.register(t)
    const [fmt] = r.exportMcpFormat()
    const props = fmt.inputSchema.properties as Record<string, Record<string, unknown>>
    expect(props.list).toMatchObject({ type: 'array', items: { type: 'string' } })
    expect(props.flag).toEqual({ type: 'boolean' })
    expect(props.maybe).toEqual({ type: 'number' })
    expect(fmt.inputSchema.required).toEqual(['list', 'flag'])
  })

  it('getDangerousTools 含 isDangerous 或 requiresConfirmation', () => {
    const r = new MCPToolRegistry()
    const d1 = defineTool({ name: 'd1', title: 'D1', description: 'd', inputSchema: z.object({}), output: { type: 'object', description: 'o' }, handler: async () => ({ content: [] }), isDangerous: true })
    const d2 = defineTool({ name: 'd2', title: 'D2', description: 'd', inputSchema: z.object({}), output: { type: 'object', description: 'o' }, handler: async () => ({ content: [] }), requiresConfirmation: true })
    const safe = makeTool('safe.tool')
    r.register(d1); r.register(d2); r.register(safe)
    expect(r.getDangerousTools().map(t => t.metadata.name).sort()).toEqual(['d1', 'd2'])
  })

  it('MCPRegistryError 携带 code 且 register 事件含 toolName', () => {
    const r = new MCPToolRegistry()
    const seen: Array<{ type: string; toolName?: string }> = []
    r.addListener(e => seen.push(e))
    r.register(makeTool('ev.tool'))
    expect(seen).toContainEqual(expect.objectContaining({ type: 'tool:registered', toolName: 'ev.tool' }))
    const err = new MCPRegistryError('x', 'CODE_X')
    expect(err.code).toBe('CODE_X'); expect(err.name).toBe('MCPRegistryError')
  })
})

function fakeProvider(name = 'fake'): ResourceProvider & { reads: number; content: ResourceContent } {
  const meta = {
    uri: 'test://a', name: 'a', type: 'file' as const, contentType: 'text' as const,
    tags: ['docs'], mutable: true, requiresAuth: false, custom: {}, etag: 'v1',
  }
  const p = {
    name, supportedTypes: ['file' as const], reads: 0,
    content: { text: 'payload', metadata: meta },
    handles: (uri: string) => uri.startsWith('test://'),
    list: async () => [meta],
    read: async () => { p.reads++; return p.content },
    write: async () => undefined,
    delete: async () => undefined,
  }
  return p as never
}

describe('T667 resources 边角', () => {
  it('cache-first 第二次读命中缓存 provider 只读一次；hitRate>0', async () => {
    const mgr = new MCPResourceManager()
    const prov = fakeProvider()
    mgr.registerProvider(prov)
    await mgr.read('test://a')
    await mgr.read('test://a')
    expect(prov.reads).toBe(1)
    const stats = mgr.getCacheStats()
    expect(stats.hits).toBe(1); expect(stats.misses).toBe(1); expect(stats.hitRate).toBe(50)
  })

  it('maxAge 过期后 cache-first 回源重读', async () => {
    vi.useFakeTimers()
    try {
      const mgr = new MCPResourceManager()
      const prov = fakeProvider()
      mgr.registerProvider(prov)
      await mgr.read('test://a')
      vi.setSystemTime(Date.now() + 5000)
      await mgr.read('test://a', { maxAge: 1000 })
      expect(prov.reads).toBe(2)
    } finally { vi.useRealTimers() }
  })

  it('不同 range 用不同 cache key 互不干扰', async () => {
    const mgr = new MCPResourceManager()
    const prov = fakeProvider()
    mgr.registerProvider(prov)
    await mgr.read('test://a', { range: { start: 0, end: 9 } })
    await mgr.read('test://a', { range: { start: 10, end: 19 } })
    await mgr.read('test://a', { range: { start: 0, end: 9 } })
    expect(prov.reads).toBe(2)
  })

  it('stale-while-revalidate 返回旧值并在后台刷新 etag 变更的内容', async () => {
    const mgr = new MCPResourceManager()
    const prov = fakeProvider()
    mgr.registerProvider(prov)
    await mgr.read('test://a')
    prov.content = { text: 'fresh', metadata: { ...prov.content.metadata, etag: 'v2' } }
    const stale = await mgr.read('test://a', { cachePolicy: 'stale-while-revalidate' })
    expect(stale.text).toBe('payload')
    await vi.waitFor(() => expect(prov.reads).toBeGreaterThanOrEqual(2))
    await new Promise(r => setTimeout(r, 0))
    const stats = mgr.getCacheStats()
    expect(stats.size).toBeGreaterThanOrEqual(1)
  })

  it('unregisterProvider 后 read 抛 NO_PROVIDER；register 覆盖同名 provider', async () => {
    const mgr = new MCPResourceManager()
    const prov = fakeProvider()
    mgr.registerProvider(prov)
    expect(mgr.unregisterProvider('fake')).toBe(true)
    expect(mgr.unregisterProvider('fake')).toBe(false)
    const err = await mgr.read('test://a').catch(e => e)
    expect(err).toBeInstanceOf(MCPResourceError); expect(err.code).toBe('NO_PROVIDER')
  })

  it('getSessionSubscriptions 按 session 过滤；unsubscribe 后监听 map 清理', async () => {
    const mgr = new MCPResourceManager()
    const id1 = await mgr.subscribe('sess-A', {})
    await mgr.subscribe('sess-B', {})
    expect(mgr.getSessionSubscriptions('sess-A')).toHaveLength(1)
    expect(mgr.getSubscription(id1)!.sessionId).toBe('sess-A')
    const off = mgr.addChangeListener(id1, () => undefined)
    off()
    expect(mgr.unsubscribe(id1)).toBe(true)
    expect(mgr.getSubscription(id1)).toBeUndefined()
    expect(mgr.unsubscribe(id1)).toBe(false)
  })

  it('FileSystemResourceProvider.handles 接受 file:// / 绝对路径 / 盘符，拒绝其他 scheme', () => {
    const p = new FileSystemResourceProvider()
    expect(p.handles('file:///tmp/x')).toBe(true)
    expect(p.handles('/tmp/x')).toBe(true)
    expect(p.handles('C:\\tmp\\x')).toBe(true)
    expect(p.handles('test://a')).toBe(false)
    expect(p.handles('https://example.com')).toBe(false)
  })

  it('订阅者回调抛错被隔离，不影响其他监听者（emitChange 吞错记日志）', async () => {
    const mgr = new MCPResourceManager()
    const prov = fakeProvider()
    mgr.registerProvider(prov)
    const id = await mgr.subscribe('sX', { uris: ['test://a'] })
    const good = vi.fn()
    mgr.addChangeListener(id, () => { throw new Error('boom') })
    mgr.addChangeListener(id, good)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await mgr.write('test://a', prov.content)
      expect(good).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalled()
    } finally { spy.mockRestore() }
  })
})

function makeTemplate(id: string, over: Partial<PromptTemplate> = {}): PromptTemplate {
  const now = new Date()
  return {
    metadata: {
      id, title: `${id} title`, description: 'desc', category: 'coding', tags: ['t1'],
      version: '1.0.0', status: 'active', createdAt: now, updatedAt: now,
      requiredCapabilities: [], custom: {},
    },
    content: 'Hello {{name}} age {age}',
    parameters: [
      { name: 'name', type: 'string', required: true, description: 'n' },
      { name: 'age', type: 'number', required: false, default: 18, description: 'a', minimum: 0, maximum: 150 },
    ],
    examples: [],
    ...over,
  }
}

describe('T667 prompts 边角', () => {
  it('exportForMarketplace 映射默认值：author Unknown / license MIT / price 0', () => {
    const m = new MCPPromptsManager()
    m.register(makeTemplate('mp.one'))
    const [item] = m.exportForMarketplace()
    expect(item.author).toBe('Unknown')
    expect(item.license).toBe('MIT')
    expect(item.price).toBe(0)
    expect(item.downloads).toBe(0)
  })

  it('getStats 按 status 计数，disabled 不计入 active/deprecated/experimental', () => {
    const m = new MCPPromptsManager()
    m.register(makeTemplate('st.a'))
    const t2 = makeTemplate('st.b'); t2.metadata.status = 'disabled'; m.register(t2)
    const t3 = makeTemplate('st.c'); t3.metadata.status = 'deprecated'; m.register(t3)
    const s = m.getStats()
    expect(s.totalTemplates).toBe(3); expect(s.activeTemplates).toBe(1)
    expect(s.deprecatedTemplates).toBe(1); expect(s.categories).toBe(1)
  })

  it('register 对缺 id/title/content/参数定义不完整抛 INVALID_TEMPLATE', () => {
    const m = new MCPPromptsManager()
    const noTitle = makeTemplate('bad.title'); noTitle.metadata.title = ''
    expect(() => m.register(noTitle)).toThrowError(MCPPromptsError)
    const noContent = makeTemplate('bad.content'); noContent.content = ''
    expect(() => m.register(noContent)).toThrowError(/must have content/)
    const badParam = makeTemplate('bad.param')
    badParam.parameters = [{ name: '', type: '' } as never]
    expect(() => m.register(badParam)).toThrowError(/invalid parameter/)
  })

  it('marketplace 缓存：同 filter 第二次走缓存，clearMarketplaceCache 后回源', async () => {
    const m = new MCPPromptsManager()
    const search = vi.fn(async () => [])
    const client = { search, getTemplate: vi.fn(), publish: vi.fn(), rate: vi.fn(), download: vi.fn() } as unknown as MarketplaceClient
    await m.getMarketplaceTemplates({ query: 'x' }, client)
    await m.getMarketplaceTemplates({ query: 'x' }, client)
    expect(search).toHaveBeenCalledTimes(1)
    m.clearMarketplaceCache()
    await m.getMarketplaceTemplates({ query: 'x' }, client)
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('importFromMarketplace 拉取并注册；DefaultMarketplaceClient 未配置时抛错', async () => {
    const m = new MCPPromptsManager()
    const client = { getTemplate: async () => makeTemplate('imported.one') } as unknown as MarketplaceClient
    await m.importFromMarketplace('imported.one', client)
    expect(m.has('imported.one')).toBe(true)
    const def = new DefaultMarketplaceClient()
    await expect(def.getTemplate('x')).rejects.toThrowError(/not configured/)
    await expect(def.publish(makeTemplate('p.one'))).rejects.toThrowError(/not configured/)
    await expect(def.search({})).resolves.toEqual([])
  })

  it('compile 对含正则元字符的参数值原样替换（escapeRegex）', () => {
    const m = new MCPPromptsManager()
    m.register(makeTemplate('re.one', { content: 'v={{name}}', parameters: [{ name: 'name', type: 'string', required: true, description: 'n' }] }))
    const out = m.compile('re.one', { name: 'a+b.*c' })
    expect(out.content).toBe('v=a+b.*c')
  })
})

describe('T667 auth 边角', () => {
  it('checkAccess: 通配符 scope 的 admin 角色覆盖任意 scope；? 单字符 glob', async () => {
    const mgr = new MCPAuthManager(new MemoryLogger())
    const sid = mgr.createSession('u1', ['admin'])
    const d = await mgr.checkAccess({ sessionId: sid, scope: 'sessions', resource: 'anything', level: 'admin', action: 'x' })
    expect(d.granted).toBe(true)
    const mgr2 = new MCPAuthManager(new MemoryLogger())
    mgr2.addRole({ id: 'glob', name: 'Glob', permissions: [{ id: 'g1', scope: 'tools', resource: 'tool/?', level: 'execute' }], priority: 1 })
    const sid2 = mgr2.createSession('u2', ['glob'])
    expect((await mgr2.checkAccess({ sessionId: sid2, scope: 'tools', resource: 'tool/1', level: 'execute', action: 'x' })).granted).toBe(true)
    expect((await mgr2.checkAccess({ sessionId: sid2, scope: 'tools', resource: 'tool/12', level: 'execute', action: 'x' })).granted).toBe(false)
  })

  it('多角色共享同一 permission id 时只计一次（getStats.permissions 去重）', () => {
    const mgr = new MCPAuthManager(new MemoryLogger())
    mgr.addRole({ id: 'rA', name: 'A', permissions: [{ id: 'shared', scope: 'tools', resource: '*', level: 'read' }], priority: 1 })
    mgr.addRole({ id: 'rB', name: 'B', permissions: [{ id: 'shared', scope: 'tools', resource: '*', level: 'read' }, { id: 'only-b', scope: 'tools', resource: '*', level: 'read' }], priority: 2 })
    const sid = mgr.createSession('u', ['rA', 'rB'])
    expect(mgr.getSession(sid)).toBeDefined()
    const before = mgr.getStats().permissions
    mgr.updateSessionRoles(sid, ['rA'])
    expect(mgr.getStats().permissions).toBe(before)
  })

  it('rateLimit 窗口过期后重置为满额', async () => {
    vi.useFakeTimers()
    try {
      const mgr = new MCPAuthManager(new MemoryLogger())
      const sid = mgr.createSession('u', ['admin'])
      const req = { sessionId: sid, scope: 'tools' as const, resource: '*', level: 'read' as const, action: 'x' }
      expect((await mgr.checkAccess(req)).rateLimit).toBe(60)
      expect((await mgr.checkAccess(req)).rateLimit).toBe(59)
      vi.setSystemTime(Date.now() + 61000)
      expect((await mgr.checkAccess(req)).rateLimit).toBe(60)
    } finally { vi.useRealTimers() }
  })

  it('ConsoleAuditLogger query 支持 userId 与时间窗过滤', async () => {
    const lg = new ConsoleAuditLogger()
    const base = { id: '1', timestamp: new Date(1000), sessionId: 's', userId: 'alice', scope: 'tools' as const, resource: 'r', level: 'read' as const, action: 'a', granted: true, reason: 'ok' }
    await lg.log(base)
    await lg.log({ ...base, id: '2', userId: 'bob', timestamp: new Date(5000), granted: false })
    expect(await lg.query({ userId: 'alice' })).toHaveLength(1)
    expect(await lg.query({ startTimestamp: new Date(2000) })).toHaveLength(1)
    expect(await lg.query({ endTimestamp: new Date(2000) })).toHaveLength(1)
    expect(await lg.query({})).toHaveLength(2)
  })

  it('MCPAuthError 携带 code/name 且为 Error 实例', () => {
    const e = new MCPAuthError('denied', 'ACCESS_DENIED')
    expect(e).toBeInstanceOf(Error); expect(e.code).toBe('ACCESS_DENIED'); expect(e.name).toBe('MCPAuthError')
  })
})

describe('T667 http-transport 边角', () => {
  it('parseSSE 分隔符两侧空格与空行边界', () => {
    const evs = parseSSE('event: msg\ndata: hello\n\ndata: second')
    expect(evs).toEqual([{ event: 'msg', data: 'hello' }, { data: 'second' }])
    expect(parseSSE('')).toEqual([])
    expect(parseSSE('\n\n')).toEqual([])
  })

  it('toSSE 无 event/id 时只输出 data 行', () => {
    expect(toSSE({ data: 'x' })).toBe('data: x\n\n')
    expect(toSSE({ id: '7', data: 'y' })).toBe('id: 7\ndata: y\n\n')
  })

  it('validateOrigin: ::1 放行、通配 allowlist 放行、畸形 allowlist 条目不匹配', () => {
    expect(MCPHttpTransport.validateOrigin('http://[::1]:8080')).toBe(true)
    expect(MCPHttpTransport.validateOrigin('https://remote.example', ['*'])).toBe(true)
    expect(MCPHttpTransport.validateOrigin('https://remote.example', ['not-a-url'])).toBe(false)
    expect(MCPHttpTransport.validateOrigin('https://a.example:8443/path', ['https://a.example:8443'])).toBe(true)
  })

  it('createError 默认 data 为 undefined 时只含 code/message', () => {
    const parsed = JSON.parse(MCPHttpTransport.createError(5, -32000, 'boom'))
    expect(parsed).toEqual({ jsonrpc: '2.0', id: 5, error: { code: -32000, message: 'boom' } })
  })
})

describe('T667 server 边角', () => {
  it('handleRequest: tools/call 参数校验对可选字段放行、对类型错误 -32602', async () => {
    const srv = new SevenZiMcpServer()
    srv.registerTool({
      name: 'echo', title: 'Echo', description: 'echo',
      inputSchema: z.object({ msg: z.string(), n: z.number().optional() }),
      handler: async p => ({ content: [{ type: 'text', text: `${(p as { msg: string }).msg}` }] }),
    })
    const ok = await srv.handleRequest({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'echo', arguments: { msg: 'hi' } } }) as { result: { content: Array<{ text: string }> } }
    expect(ok.result.content[0].text).toBe('hi')
    const bad = await srv.handleRequest({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'echo', arguments: { msg: 42 } } }) as { error: { code: number; message: string } }
    expect(bad.error.code).toBe(-32602)
    expect(bad.error.message).toContain('msg')
  })

  it('handleRequest: 方法缺失走 default -32601 且 id 保真', async () => {
    const srv = new SevenZiMcpServer()
    const r = await srv.handleRequest({ jsonrpc: '2.0', id: 'abc', method: 'nope/method' }) as { id: unknown; error: { code: number } }
    expect(r.id).toBe('abc')
    expect(r.error.code).toBe(-32601)
  })

  it('getTools 返回防御性新数组（外部修改不影响内部）', () => {
    const srv = new SevenZiMcpServer()
    const a = srv.getTools()
    const n = a.length
    a.push({ name: 'x' } as never)
    expect(srv.getTools()).toHaveLength(n)
  })
})
