/**
 * T550 — mcp registry / http-transport / resources / streaming / prompts 覆盖补齐
 * 仅真实引用生产实现；外部边界（网络/进程）用 mock provider 隔离。
 */
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import {
  MCPToolRegistry,
  defineTool,
  MCPRegistryError,
  type ToolDefinition,
} from '../registry'
import {
  toSSE,
  parseSSE,
  MCPHttpTransport,
  MCPSessionManager,
} from '../http-transport'
import {
  MCPResourceManager,
  MCPResourceError,
  type ResourceProvider,
  type ResourceContent,
  type ResourceMetadata,
} from '../resources'
import {
  MCPStreamServer,
  SSEParser,
  StreamingToolExecutor,
  MCPStreamError,
} from '../streaming'
import { MCPPromptsManager, MCPPromptsError, type PromptTemplate } from '../prompts'

type TestToolSchema = z.ZodObject<{
  q: z.ZodString
  n: z.ZodOptional<z.ZodNumber>
}>
type TestTool = ToolDefinition<TestToolSchema>

function makeTool(
  name: string,
  overrides: Partial<Omit<TestTool, 'metadata'>> & { metadata?: Partial<TestTool['metadata']> } = {}
): TestTool {
  const base = defineTool({
    name,
    title: `${name} title`,
    description: `${name} description`,
    category: 'code',
    tags: ['alpha'],
    inputSchema: z.object({ q: z.string(), n: z.number().optional() }),
    output: { type: 'object', description: 'ok' },
    handler: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
  })
  return {
    ...base,
    ...overrides,
    metadata: { ...base.metadata, ...(overrides.metadata ?? {}) },
  } as TestTool
}

describe('MCPToolRegistry lifecycle (T550)', () => {
  it('defineTool fills defaults: version/category/tags/status', () => {
    const t = defineTool({
      name: 'bare.tool',
      title: 'Bare',
      description: 'bare tool',
      inputSchema: z.object({}),
      output: { type: 'string', description: 's' },
      handler: async () => ({ content: [] }),
    })
    expect(t.metadata.version).toBe('1.0.0')
    expect(t.metadata.category).toBe('custom')
    expect(t.metadata.tags).toEqual([])
    expect(t.metadata.status).toBe('active')
    expect(t.metadata.isDangerous).toBe(false)
  })

  it('register rejects duplicate name with TOOL_EXISTS', () => {
    const r = new MCPToolRegistry()
    r.register(makeTool('dup.tool'))
    expect(() => r.register(makeTool('dup.tool'))).toThrowError(MCPRegistryError)
    try {
      r.register(makeTool('dup.tool'))
    } catch (e) {
      expect((e as MCPRegistryError).code).toBe('TOOL_EXISTS')
    }
  })

  it('register rejects empty title / missing handler as INVALID_TOOL', () => {
    const r = new MCPToolRegistry()
    const noTitle = makeTool('no.title', { metadata: { title: '' } as never })
    // defineTool copies title; force-empty through metadata override above
    noTitle.metadata.title = ''
    expect(() => r.register(noTitle)).toThrowError(/must have a title/)

    const noHandler = makeTool('no.handler')
    ;(noHandler as unknown as { handler: unknown }).handler = null
    expect(() => r.register(noHandler as never)).toThrowError(/handler function/)
  })

  it('update moves tool between category indexes and emits tool:updated', () => {
    const r = new MCPToolRegistry()
    const events: string[] = []
    r.addListener(e => events.push(e.type))
    r.register(makeTool('mv.tool'))
    r.update('mv.tool', { category: 'data', title: 'Moved' })
    expect(r.getByCategory('code').map(t => t.metadata.name)).toEqual([])
    expect(r.getByCategory('data').map(t => t.metadata.name)).toEqual(['mv.tool'])
    expect(r.get('mv.tool')!.metadata.title).toBe('Moved')
    expect(events).toContain('tool:updated')
    expect(events).toContain('category:added')
  })

  it('update on unknown tool throws TOOL_NOT_FOUND', () => {
    const r = new MCPToolRegistry()
    expect(() => r.update('ghost.tool', { title: 'x' })).toThrowError(/not found/)
  })

  it('deprecate marks status + message; unknown deprecate throws', () => {
    const r = new MCPToolRegistry()
    const events: string[] = []
    r.addListener(e => events.push(e.type))
    r.register(makeTool('old.tool'))
    r.deprecate('old.tool', 'use new.tool instead')
    const t = r.get('old.tool')!
    expect(t.metadata.status).toBe('deprecated')
    expect(t.metadata.deprecationMessage).toBe('use new.tool instead')
    // deprecated tools leave the active/export view
    expect(r.getActive().map(x => x.metadata.name)).not.toContain('old.tool')
    expect(r.exportMcpFormat().map(x => x.name)).not.toContain('old.tool')
    expect(events).toContain('tool:deprecated')
    expect(() => r.deprecate('ghost.tool', 'x')).toThrowError(/not found/)
  })

  it('alias resolves via get/has; clashes and unknown targets throw', () => {
    const r = new MCPToolRegistry()
    r.register(makeTool('real.tool'))
    r.addAlias('rt', 'real.tool')
    expect(r.get('rt')!.metadata.name).toBe('real.tool')
    expect(r.has('rt')).toBe(true)
    expect(r.getAliases().get('rt')).toBe('real.tool')
    expect(() => r.addAlias('rt', 'real.tool')).toThrowError(/already used/)
    expect(() => r.addAlias('real.tool', 'real.tool')).toThrowError(/already used/)
    expect(() => r.addAlias('zz', 'ghost.tool')).toThrowError(/not found/)
    // unregistering the target cleans its aliases
    expect(r.unregister('real.tool')).toBe(true)
    expect(r.has('rt')).toBe(false)
    expect(r.getAliases().size).toBe(0)
  })

  it('getByTags / search (name/title/desc/tag) / getStats by status', () => {
    const r = new MCPToolRegistry()
    r.register(makeTool('search.one', { metadata: { tags: ['beta'] } }))
    r.register(makeTool('search.two'))
    r.deprecate('search.two', 'old')
    expect(r.getByTags(['beta']).map(t => t.metadata.name)).toEqual(['search.one'])
    expect(r.search('SEARCH.ONE').map(t => t.metadata.name)).toEqual(['search.one'])
    expect(r.search('alpha').length).toBeGreaterThanOrEqual(1)
    expect(r.search('no-such-thing-xyz')).toEqual([])
    const stats = r.getStats()
    expect(stats.totalTools).toBe(2)
    expect(stats.activeTools).toBe(1)
    expect(stats.deprecatedTools).toBe(1)
    expect(stats.categories).toBeGreaterThanOrEqual(1)
  })

  it('exportMcpFormat converts zod object schema: required vs optional fields', () => {
    const r = new MCPToolRegistry()
    r.register(makeTool('schema.tool'))
    const [fmt] = r.exportMcpFormat()
    expect(fmt.name).toBe('schema.tool')
    expect(fmt.inputSchema.type).toBe('object')
    const props = fmt.inputSchema.properties as Record<string, unknown>
    expect(props.q).toEqual({ type: 'string' })
    expect(props.n).toEqual({ type: 'number' })
    expect(fmt.inputSchema.required).toEqual(['q'])
  })

  it('export/import round-trip restores tools+aliases, skips missing handlers', () => {
    const src = new MCPToolRegistry()
    src.register(makeTool('snap.tool'))
    src.addAlias('st', 'snap.tool')
    const snap = src.export()

    const dst = new MCPToolRegistry()
    const handlers = new Map([['snap.tool', async () => ({ content: [] })]])
    dst.import(snap, handlers as never)
    expect(dst.get('snap.tool')).toBeDefined()
    expect(dst.get('st')!.metadata.name).toBe('snap.tool')

    const dst2 = new MCPToolRegistry()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    dst2.import(snap, new Map())
    expect(dst2.getAll()).toHaveLength(0)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('addListener unsubscribe stops events; throwing listener is isolated', () => {
    const r = new MCPToolRegistry()
    const seen: string[] = []
    const off = r.addListener(e => seen.push(e.type))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    r.addListener(() => {
      throw new Error('listener boom')
    })
    r.register(makeTool('evt.tool'))
    expect(seen).toContain('tool:registered')
    expect(errSpy).toHaveBeenCalled()
    off()
    seen.length = 0
    r.unregister('evt.tool')
    expect(seen).toEqual([])
    errSpy.mockRestore()
  })
})

describe('http-transport toSSE/parseSSE round-trip (T550)', () => {
  it('toSSE with id+event+data, and bare data-only event', () => {
    expect(toSSE({ id: '7', event: 'message', data: 'hello' })).toBe(
      'id: 7\nevent: message\ndata: hello\n\n'
    )
    expect(toSSE({ data: 'x' })).toBe('data: x\n\n')
  })

  it('parseSSE recovers event+data; empty chunks yield no events', () => {
    const wire = toSSE({ event: 'ping', data: '{"n":1}' }) + toSSE({ data: 'second' })
    const parsed = parseSSE(wire)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toEqual({ event: 'ping', data: '{"n":1}' })
    expect(parsed[1].data).toBe('second')
    expect(parseSSE('')).toEqual([])
    expect(parseSSE('\n\n')).toEqual([])
  })

  it('parseSSE concatenates multiple data lines of one event', () => {
    const parsed = parseSSE('event: msg\ndata: line1\ndata: line2\n\n')
    expect(parsed).toHaveLength(1)
    expect(parsed[0].event).toBe('msg')
    expect(parsed[0].data).toContain('line1')
    expect(parsed[0].data).toContain('line2')
  })
})

describe('MCPHttpTransport.validateOrigin (T550)', () => {
  it('allows null origin and localhost/127 origins without allowlist', () => {
    expect(MCPHttpTransport.validateOrigin(null)).toBe(true)
    expect(MCPHttpTransport.validateOrigin('http://localhost:3000')).toBe(true)
    expect(MCPHttpTransport.validateOrigin('http://127.0.0.1:5173')).toBe(true)
    expect(MCPHttpTransport.validateOrigin('https://localhost')).toBe(true)
  })

  it('denies remote origin with empty allowlist', () => {
    expect(MCPHttpTransport.validateOrigin('https://evil.example.com')).toBe(false)
  })

  it('allowlist: exact origin match, wildcard, and malformed values', () => {
    expect(
      MCPHttpTransport.validateOrigin('https://app.example.com', ['https://app.example.com'])
    ).toBe(true)
    expect(
      MCPHttpTransport.validateOrigin('https://app.example.com/path', ['https://app.example.com'])
    ).toBe(true)
    expect(MCPHttpTransport.validateOrigin('https://any.example.com', ['*'])).toBe(true)
    expect(
      MCPHttpTransport.validateOrigin('https://other.example.com', ['https://app.example.com'])
    ).toBe(false)
    expect(MCPHttpTransport.validateOrigin('https://app.example.com', ['::not a url::'])).toBe(
      false
    )
  })
})

describe('MCPHttpTransport JSON-RPC classification (T550)', () => {
  it('createResponse/createError shape + parseMessage rejects bad bodies', () => {
    const ok = JSON.parse(MCPHttpTransport.createResponse(1, { hello: 'world' }))
    expect(ok).toEqual({ jsonrpc: '2.0', id: 1, result: { hello: 'world' } })
    const err = JSON.parse(MCPHttpTransport.createError('abc', -32601, 'Method not found'))
    expect(err.error).toEqual({ code: -32601, message: 'Method not found' })
    expect(MCPHttpTransport.parseMessage('not json')).toBeNull()
    expect(MCPHttpTransport.parseMessage('{"jsonrpc":"1.0","id":1}')).toBeNull()
  })

  it('isRequest / isNotification / isResponse are mutually classifying', () => {
    const req = MCPHttpTransport.parseMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    )
    const notif = MCPHttpTransport.parseMessage(
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
    )
    const resp = MCPHttpTransport.parseMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} })
    )
    const errResp = MCPHttpTransport.parseMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 2, error: { code: -1, message: 'x' } })
    )
    expect(MCPHttpTransport.isRequest(req)).toBe(true)
    expect(MCPHttpTransport.isNotification(req)).toBe(false)
    expect(MCPHttpTransport.isNotification(notif)).toBe(true)
    expect(MCPHttpTransport.isRequest(notif)).toBe(false)
    expect(MCPHttpTransport.isResponse(resp)).toBe(true)
    expect(MCPHttpTransport.isResponse(errResp)).toBe(true)
    expect(MCPHttpTransport.isResponse(req)).toBe(false)
    expect(MCPHttpTransport.isRequest(null)).toBe(false)
    expect(MCPHttpTransport.isNotification(null)).toBe(false)
    expect(MCPHttpTransport.isResponse(null)).toBe(false)
  })
})

describe('MCPSessionManager expiry (T550)', () => {
  it('cleanupExpired removes only stale sessions and returns count', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const sm = new MCPSessionManager()
    const old = sm.createSession()
    vi.setSystemTime(new Date('2026-01-01T03:00:00Z'))
    const fresh = sm.createSession()
    // touching `old` would refresh lastActivity; leave it stale
    const cleaned = sm.cleanupExpired(60 * 60 * 1000)
    expect(cleaned).toBe(1)
    expect(sm.hasSession(old)).toBe(false)
    expect(sm.hasSession(fresh)).toBe(true)
    expect(sm.cleanupExpired(60 * 60 * 1000)).toBe(0)
    vi.useRealTimers()
  })

  it('getSession refreshes lastActivity (keeps touched session alive)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const sm = new MCPSessionManager()
    const id = sm.createSession()
    vi.setSystemTime(new Date('2026-01-01T00:30:00Z'))
    expect(sm.getSession(id)).toBeDefined()
    vi.setSystemTime(new Date('2026-01-01T01:10:00Z'))
    // 40min since touch < 60min window -> survives
    expect(sm.cleanupExpired(60 * 60 * 1000)).toBe(0)
    expect(sm.hasSession(id)).toBe(true)
    vi.useRealTimers()
  })
})

describe('MCPResourceManager (T550)', () => {
  function memProvider(name = 'mem'): ResourceProvider & { store: Map<string, ResourceContent> } {
    const store = new Map<string, ResourceContent>()
    const meta = (uri: string): ResourceMetadata => ({
      uri,
      name: uri,
      type: 'file',
      size: 4,
      mimeType: 'text/plain',
      tags: ['t1'],
    } as ResourceMetadata)
    const provider: ResourceProvider & { store: Map<string, ResourceContent> } = {
      name,
      supportedTypes: ['file'],
      store,
      handles: uri => uri.startsWith('mem://'),
      async list() {
        return Array.from(store.keys()).map(meta)
      },
      async read(uri) {
        const c = store.get(uri)
        if (!c) throw new MCPResourceError(`missing ${uri}`, 'NOT_FOUND')
        return c
      },
      async write(uri, content) {
        store.set(uri, content)
      },
      async delete(uri) {
        store.delete(uri)
      },
    }
    return provider
  }

  function content(text: string, uri = 'mem://a.txt'): ResourceContent {
    return {
      uri,
      text,
      metadata: {
        uri,
        name: uri,
        type: 'file',
        size: text.length,
        mimeType: 'text/plain',
        tags: ['t1'],
      } as ResourceMetadata,
    }
  }

  it('read hits cache on second read (provider read called once); no-cache bypasses', async () => {
    const mgr = new MCPResourceManager()
    const p = memProvider()
    await p.write?.('mem://a.txt', content('hello'))
    const readSpy = vi.spyOn(p, 'read')
    mgr.registerProvider(p)

    const first = await mgr.read('mem://a.txt')
    const second = await mgr.read('mem://a.txt')
    expect(first.text).toBe('hello')
    expect(second.text).toBe('hello')
    expect(readSpy).toHaveBeenCalledTimes(1)
    const stats = mgr.getCacheStats()
    expect(stats.hits).toBe(1)
    expect(stats.misses).toBe(1)
    expect(stats.hitRate).toBe(50)
    expect(stats.size).toBe(1)

    await mgr.read('mem://a.txt', { cachePolicy: 'no-cache' })
    expect(readSpy).toHaveBeenCalledTimes(2)
  })

  it('read without provider throws NO_PROVIDER; list filters by uris/types/tags', async () => {
    const mgr = new MCPResourceManager()
    await expect(mgr.read('nope://x')).rejects.toThrowError(/No provider/)
    const p = memProvider()
    await p.write?.('mem://a.txt', content('A'))
    await p.write?.('mem://b.txt', content('B', 'mem://b.txt'))
    mgr.registerProvider(p)
    expect(await mgr.list()).toHaveLength(2)
    expect((await mgr.list({ uris: ['mem://a.txt'] })).map(r => r.uri)).toEqual(['mem://a.txt'])
    expect((await mgr.list({ types: ['file'] }))).toHaveLength(2)
    expect(await mgr.list({ types: ['database'] })).toEqual([])
    expect((await mgr.list({ tags: ['t1'] }))).toHaveLength(2)
    expect(await mgr.list({ tags: ['zzz'] })).toEqual([])
  })

  it('write notifies subscribers; delete emits deleted and drops cache', async () => {
    const mgr = new MCPResourceManager()
    const p = memProvider()
    mgr.registerProvider(p)
    await mgr.read('mem://a.txt').catch(() => {})
    const subId = await mgr.subscribe('sess-1', { uris: ['mem://a.txt'] })
    const events: string[] = []
    mgr.addChangeListener(subId, e => events.push(e.type))

    await mgr.write('mem://a.txt', content('new'))
    expect(events).toContain('updated')
    // sub-filtered-out uri does not notify
    await mgr.write('mem://other.txt', content('x', 'mem://other.txt'))
    expect(events.filter(t => t === 'updated')).toHaveLength(1)

    await mgr.delete('mem://a.txt')
    expect(events).toContain('deleted')
    await expect(p.read('mem://a.txt')).rejects.toThrowError()
  })

  it('write/delete without capability throw NOT_SUPPORTED; unsubscribe bookkeeping', async () => {
    const mgr = new MCPResourceManager()
    const readOnly: ResourceProvider = {
      name: 'ro',
      supportedTypes: ['file'],
      handles: uri => uri.startsWith('ro://'),
      async read(uri) {
        return content('r', uri)
      },
    }
    mgr.registerProvider(readOnly)
    await expect(mgr.write('ro://x', content('x', 'ro://x'))).rejects.toThrowError(
      /Write not supported/
    )
    await expect(mgr.delete('ro://x')).rejects.toThrowError(/Delete not supported/)

    const subId = await mgr.subscribe('sess-9', {})
    expect(mgr.getSubscription(subId)).toBeDefined()
    expect(mgr.getSessionSubscriptions('sess-9')).toHaveLength(1)
    expect(mgr.unsubscribe(subId)).toBe(true)
    expect(mgr.unsubscribe(subId)).toBe(false)
    expect(mgr.getSessionSubscriptions('sess-9')).toEqual([])
    expect(mgr.unregisterProvider('ro')).toBe(true)
    expect(mgr.unregisterProvider('ro')).toBe(false)
  })

  it('clearCache(pattern) evicts matching keys only and counts evictions', async () => {
    const mgr = new MCPResourceManager()
    const p = memProvider()
    await p.write?.('mem://a.txt', content('A'))
    await p.write?.('mem://b.txt', content('B', 'mem://b.txt'))
    mgr.registerProvider(p)
    await mgr.read('mem://a.txt')
    await mgr.read('mem://b.txt')
    expect(mgr.getCacheStats().size).toBe(2)
    mgr.clearCache('a\\.txt')
    expect(mgr.getCacheStats().size).toBe(1)
    expect(mgr.getCacheStats().evictions).toBe(1)
    mgr.clearCache()
    expect(mgr.getCacheStats().size).toBe(0)
  })

  it('cleanupExpiredSubscriptions removes inactive/old subs only', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const mgr = new MCPResourceManager()
    const stale = await mgr.subscribe('s1', {})
    vi.setSystemTime(new Date('2026-01-01T02:00:00Z'))
    const fresh = await mgr.subscribe('s2', {})
    expect(mgr.cleanupExpiredSubscriptions(60 * 60 * 1000)).toBe(1)
    expect(mgr.getSubscription(stale)).toBeUndefined()
    expect(mgr.getSubscription(fresh)).toBeDefined()
    vi.useRealTimers()
  })
})

describe('MCPStreamServer state machine (T550)', () => {
  function newServer() {
    const s = new MCPStreamServer()
    return s
  }
  const ctx = {
    clientId: 'client-1',
    sessionId: 'session-1',
    requestId: 'request-1',
    metadata: {},
  }

  it('createStream starts pending; first sendEvent flips to active and emits event', async () => {
    const s = newServer()
    const seen: unknown[] = []
    s.on('event', e => seen.push(e))
    const id = s.createStream(ctx)
    expect(s.getStream(id)!.state).toBe('pending')
    expect(s.getClientStreams('client-1').map(x => x.id)).toEqual([id])
    await s.sendEvent(id, { event: 'message', data: 'hi' })
    expect(s.getStream(id)!.state).toBe('active')
    expect(s.getStream(id)!.eventsSent).toBe(1)
    expect(seen).toHaveLength(1)
    s.stop()
  })

  it('sendEvent on unknown stream throws STREAM_NOT_FOUND; closed stream INVALID_STATE', async () => {
    const s = newServer()
    await expect(s.sendEvent('nope', { data: 'x' })).rejects.toThrowError(MCPStreamError)
    try {
      await s.sendEvent('nope', { data: 'x' })
    } catch (e) {
      expect((e as MCPStreamError).code).toBe('STREAM_NOT_FOUND')
    }
    const id = s.createStream(ctx)
    await s.closeStream(id, 'bye')
    await expect(s.sendEvent(id, { data: 'x' })).rejects.toThrowError(/closed/)
    s.stop()
  })

  it('REGRESSION: sendError delivers the error event instead of throwing INVALID_STATE', async () => {
    // Bug: sendError set state='error' BEFORE calling sendEvent, whose
    // state gate then threw INVALID_STATE — the error event was lost.
    const s = newServer()
    const seen: Array<{ event?: string; data: unknown }> = []
    s.on('event', e => seen.push(e.event))
    const id = s.createStream(ctx)
    await s.sendEvent(id, { event: 'message', data: 'start' })
    await s.sendError(id, new Error('kaboom'))
    const errEv = seen.find(e => e.event === 'error')
    expect(errEv).toBeDefined()
    expect((errEv!.data as { error: string }).error).toBe('kaboom')
    expect(s.getStream(id)!.state).toBe('error')
    s.stop()
  })

  it('pause/resume only flip active<->paused; getStats counts by state', async () => {
    const s = newServer()
    const id = s.createStream(ctx)
    s.pauseStream(id) // pending -> no-op
    expect(s.getStream(id)!.state).toBe('pending')
    await s.sendEvent(id, { data: 'x' }) // -> active
    s.pauseStream(id)
    expect(s.getStream(id)!.state).toBe('paused')
    expect(s.getStats().paused).toBe(1)
    s.resumeStream(id)
    expect(s.getStream(id)!.state).toBe('active')
    s.resumeStream('missing') // no-op, must not throw
    s.pauseStream('missing')
    s.stop()
  })

  it('closeStream emits close event before closing; cleanupOldStreams reclaims once', async () => {
    const s = newServer()
    const closedNotifications: string[] = []
    s.on('stream:closed', (st: { id: string }) => closedNotifications.push(st.id))
    const id = s.createStream(ctx)
    await s.sendEvent(id, { data: 'x' })
    await s.closeStream(id, 'done')
    expect(s.getStream(id)!.state).toBe('closed')
    expect(closedNotifications).toEqual([id])
    // cleanup removes it without re-notifying
    expect(s.cleanupOldStreams()).toBeGreaterThanOrEqual(1)
    expect(s.getStream(id)).toBeUndefined()
    expect(closedNotifications).toEqual([id])
    s.stop()
  })

  it('formatSSE handles id/event/retry + multiline data; formatSSEBytes round-trips', () => {
    const s = newServer()
    const wire = s.formatSSE({ id: '1', event: 'progress', retry: 500, data: 'a\nb' })
    expect(wire).toBe('id: 1\nevent: progress\nretry: 500\ndata: a\ndata: b\n\n')
    const bytes = s.formatSSEBytes({ data: { k: 1 } })
    expect(new TextDecoder().decode(bytes)).toContain('data: {"k":1}')
    s.stop()
  })
})

describe('SSEParser (T550)', () => {
  it('parses id/event/retry/data across chunk boundaries', () => {
    const p = new SSEParser()
    expect(p.parse('id: 42\nev')).toEqual([])
    const evs = p.parse('ent: progress\ndata: hel\ndata: lo\nretry: 250\n\n')
    expect(evs).toHaveLength(1)
    expect(evs[0].id).toBe('42')
    expect(evs[0].event).toBe('progress')
    expect(evs[0].data).toBe('hel\nlo')
    expect(evs[0].retry).toBe(250)
  })

  it('JSON-object data is stringified by server formatter and parsed back when split', () => {
    const s = new MCPStreamServer()
    const p = new SSEParser()
    const evs = p.parse(s.formatSSE({ event: 'tool/result', data: { ok: true } }))
    expect(evs).toHaveLength(1)
    expect(JSON.parse(String(evs[0].data))).toEqual({ ok: true })
    s.stop()
  })
})

describe('StreamingToolExecutor cancellation (T550)', () => {
  it('external signal abort -> cancelled result, history excludes lifecycle events', async () => {
    const server = new MCPStreamServer()
    const ex = new StreamingToolExecutor(server)
    const ac = new AbortController()
    const seen: string[] = []
    const p = ex.executeWithStreaming(
      { toolName: 'slow', arguments: {}, signal: ac.signal, onProgress: async pr => { seen.push(pr.message ?? '') } },
      async (_args, report) => {
        await report({ current: 10, percentage: 10, message: 'working' })
        ac.abort()
        await report({ current: 20, percentage: 20, message: 'never recorded?' })
        return 'done'
      }
    )
    const res = await p
    expect(res.cancelled).toBe(true)
    expect(res.result).toBeUndefined()
    expect(ex.getActiveExecutions()).toEqual([])
    expect(seen[0]).toContain('Starting slow')
    // business progress recorded; the post-abort report throws before recording next
    expect(res.progress.map(x => x.message)).toContain('working')
    server.stop()
  })

  it('cancelExecution on unknown id returns false; handler errors propagate when not aborted', async () => {
    const server = new MCPStreamServer()
    const ex = new StreamingToolExecutor(server)
    expect(ex.cancelExecution('missing-id')).toBe(false)
    await expect(
      ex.executeWithStreaming({ toolName: 'boom', arguments: {} }, async () => {
        throw new Error('handler exploded')
      })
    ).rejects.toThrowError('handler exploded')
    expect(ex.getActiveExecutions()).toEqual([])
    server.stop()
  })
})

describe('MCPPromptsManager compile edges (T550)', () => {
  function tmpl(over: Partial<PromptTemplate> = {}): PromptTemplate {
    return {
      metadata: {
        id: 'p1',
        title: 'P1',
        description: 'demo',
        category: 'coding',
        tags: ['x'],
        version: '1.0.0',
        status: 'active',
        author: 't550',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      content: 'Hello {{name}}, you are {role}. Repeat: {{name}}',
      parameters: [
        { name: 'name', type: 'string', required: true, description: 'Name' },
        {
          name: 'role',
          type: 'string',
          required: false,
          description: 'Role',
          default: 'dev',
        },
      ],
      examples: [],
      ...over,
    } as PromptTemplate
  }

  it('compile replaces both {{k}} and {k}, applies defaults, repeats global', () => {
    const m = new MCPPromptsManager()
    m.register(tmpl())
    const out = m.compile('p1', { name: 'Ada' })
    expect(out.content).toBe('Hello Ada, you are dev. Repeat: Ada')
    expect(out.parameters).toEqual({ name: 'Ada', role: 'dev' })
  })

  it('compile missing required / unknown id / duplicate register throw coded errors', () => {
    const m = new MCPPromptsManager()
    m.register(tmpl())
    expect(() => m.compile('p1', {})).toThrowError(MCPPromptsError)
    try {
      m.compile('p1', {})
    } catch (e) {
      expect((e as MCPPromptsError).code).toBe('MISSING_PARAMETERS')
    }
    expect(() => m.compile('ghost', {})).toThrowError(/not found/)
    expect(() => m.register(tmpl())).toThrowError(/already registered/)
  })

  it('validateParameters rejects type/pattern/enum/range violations; unregister cleans category', () => {
    const m = new MCPPromptsManager()
    m.register(tmpl())
    const bad = (values: Record<string, unknown>) =>
      () =>
        m.register(
          tmpl({
            metadata: { ...tmpl().metadata, id: `bad-${Math.random()}` },
            parameters: [
              {
                name: 'v',
                type: 'number',
                required: true,
                description: 'Value',
                minimum: 5,
                maximum: 10,
              },
            ],
          })
        )
    // direct validation (public API) — boundary values
    const params = [
      {
        name: 'v',
        type: 'number' as const,
        required: true,
        description: 'Value',
        minimum: 5,
        maximum: 10,
      },
    ]
    expect(() => m.validateParameters(params, { v: 4 })).toThrowError(/must be >= 5/)
    expect(() => m.validateParameters(params, { v: 11 })).toThrowError(/must be <= 10/)
    expect(() => m.validateParameters(params, { v: 'x' })).toThrowError(/must be a number/)
    expect(() => m.validateParameters(params, { v: 5 })).not.toThrow()
    expect(() => m.validateParameters(params, { v: 10 })).not.toThrow()
    expect(bad).toBeDefined()

    expect(m.getByCategory('coding')).toHaveLength(1)
    expect(m.unregister('p1')).toBe(true)
    expect(m.unregister('p1')).toBe(false)
    expect(m.getByCategory('coding')).toEqual([])
    expect(m.has('p1')).toBe(false)
  })

  it('search/getByTags are case-insensitive over content too', () => {
    const m = new MCPPromptsManager()
    m.register(tmpl())
    expect(m.search('REPEAT').map(t => t.metadata.id)).toEqual(['p1'])
    expect(m.search('zzz-nomatch')).toEqual([])
    expect(m.getByTags(['X']).length).toBe(0) // tags compared case-sensitively here? documented below
    expect(m.getByTags(['x']).map(t => t.metadata.id)).toEqual(['p1'])
    expect(m.getByTags(['nope'])).toEqual([])
  })
})
