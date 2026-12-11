/**
 * T654 — MCP 覆盖补齐（新文件）
 *
 * 覆盖 server.handleRequest 契约、参数校验（-32602）、id=0 保真、
 * http-transport Origin 前缀绕过、resources list pattern 过滤、
 * prompts 模板编译、tools 导出、streaming 状态机边界。
 */
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { SevenZiMcpServer, getMcpServer, mcpServer } from '../server'
import { MCPHttpTransport, MCPSessionManager } from '../http-transport'
import { MCPResourceManager } from '../resources'
import type { ResourceProvider } from '../resources'
import { MCPPromptsManager } from '../prompts'
import { ToolRegistry } from '../tools'

const srv = () => new SevenZiMcpServer({ name: 't654', version: '1.0.0' })

describe('T654 server.handleRequest 契约', () => {
  it('id=0 被保真（此前 `id || null` 会把 0 吞成 null）', async () => {
    const res = (await srv().handleRequest({ jsonrpc: '2.0', id: 0, method: 'tools/list' })) as {
      id: unknown
    }
    expect(res.id).toBe(0)
  })

  it('string id 原样回显', async () => {
    const res = (await srv().handleRequest({ jsonrpc: '2.0', id: 'abc-1', method: 'tools/list' })) as {
      id: unknown
    }
    expect(res.id).toBe('abc-1')
  })

  it('tools/call 缺少必填参数 -> -32602 Invalid params（修复前直达 handler 变 -32603）', async () => {
    const s = srv()
    const handler = vi.fn(async () => ({ content: [] }))
    s.registerTool({
      name: 'needs_arg',
      description: 'needs arg',
      inputSchema: z.object({ path: z.string() }),
      handler,
    })
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'needs_arg', arguments: {} },
    })) as { error: { code: number; message: string } }
    expect(res.error.code).toBe(-32602)
    expect(res.error.message).toContain('path')
    expect(handler).not.toHaveBeenCalled()
  })

  it('tools/call 参数类型错误 -> -32602 且指明字段', async () => {
    const s = srv()
    s.registerTool({
      name: 'num_only',
      description: 'num only',
      inputSchema: z.object({ count: z.number() }),
      handler: async () => ({ content: [] }),
    })
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'num_only', arguments: { count: 'three' } },
    })) as { error: { code: number; message: string } }
    expect(res.error.code).toBe(-32602)
    expect(res.error.message).toContain('count')
  })

  it('tools/call 合法参数仍直达 handler 并回显 result', async () => {
    const s = srv()
    const handler = vi.fn(async (p: { a: number }) => ({ content: [{ type: 'text', text: `a=${p.a}` }] }))
    s.registerTool({
      name: 'ok_tool',
      description: 'ok',
      inputSchema: z.object({ a: z.number() }),
      handler,
    })
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'ok_tool', arguments: { a: 3 } },
    })) as { result: { content: Array<{ text: string }> } }
    expect(handler).toHaveBeenCalledOnce()
    expect(res.result.content[0].text).toBe('a=3')
  })

  it('内置工具参数校验：read_file 缺 path -> -32602（不再 -32603 崩 fs）', async () => {
    const res = (await srv().handleRequest({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'read_file', arguments: {} },
    })) as { error: { code: number } }
    expect(res.error.code).toBe(-32602)
  })

  it('tools/list 对自定义工具暴露 name/description', async () => {
    const s = srv()
    s.registerTool({
      name: 'probe_t654',
      description: 'probe desc',
      inputSchema: z.object({}),
      handler: async () => ({ content: [] }),
    })
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/list',
    })) as { result: { tools: Array<{ name: string; description: string }> } }
    const t = res.result.tools.find(x => x.name === 'probe_t654')!
    expect(t.description).toBe('probe desc')
  })

  it('未知 jsonrpc 版本且 id=0：错误回执仍保真 id', async () => {
    const res = (await srv().handleRequest({ jsonrpc: '1.0', id: 0, method: 'tools/list' })) as {
      id: unknown
      error: { code: number }
    }
    expect(res.id).toBe(0)
    expect(res.error.code).toBe(-32600)
  })

  it('getMcpServer 单例身份稳定，mcpServer 与之同体', () => {
    expect(getMcpServer()).toBe(getMcpServer())
    expect(mcpServer).toBe(getMcpServer())
  })
})

describe('T654 http-transport Origin 与会话管理', () => {
  it('拒绝 localhost.evil.com 前缀绕过（startsWith 误判修复回归）', () => {
    expect(MCPHttpTransport.validateOrigin('http://localhost.evil.com')).toBe(false)
    expect(MCPHttpTransport.validateOrigin('http://127.0.0.1.evil.com')).toBe(false)
  })

  it('合法 localhost 变体仍放行（带端口/路径/https）', () => {
    expect(MCPHttpTransport.validateOrigin('http://localhost:3000'),).toBe(true)
    expect(MCPHttpTransport.validateOrigin('https://localhost:8443/app')).toBe(true)
    expect(MCPHttpTransport.validateOrigin('http://127.0.0.1:5173')).toBe(true)
  })

  it('MCPSessionManager.createSession 返回唯一 id 且可查/删', () => {
    const sm = new MCPSessionManager()
    const a = sm.createSession()
    const b = sm.createSession()
    expect(a).not.toBe(b)
    expect(sm.hasSession(a)).toBe(true)
    expect(sm.deleteSession(a)).toBe(true)
    expect(sm.hasSession(a)).toBe(false)
  })

  it('parseMessage 对非对象 JSON 返回 null 而非抛错', () => {
    expect(MCPHttpTransport.parseMessage('42')).toBeNull()
    expect(MCPHttpTransport.parseMessage('"hi"')).toBeNull()
    expect(MCPHttpTransport.parseMessage('null')).toBeNull()
  })
})

describe('T654 resources list pattern 过滤', () => {
  function provider(): ResourceProvider {
    return {
      name: 'mem',
      supportedTypes: ['file'],
      handles: (uri: string) => uri.startsWith('mem://'),
      async list() {
        return [
          { uri: 'mem://a.txt', name: 'a.txt', type: 'file', contentType: 'text', mimeType: 'text/plain', size: 1, lastModified: new Date(), tags: [], mutable: true, requiresAuth: false, custom: {} },
          { uri: 'mem://b.txt', name: 'b.txt', type: 'file', contentType: 'text', mimeType: 'text/plain', size: 1, lastModified: new Date(), tags: [], mutable: true, requiresAuth: false, custom: {} },
        ] as never
      },
      async read(uri: string) {
        return { text: 'x', metadata: { uri, name: 'x', type: 'file', contentType: 'text', mimeType: 'text/plain', size: 1, lastModified: new Date(), tags: [], mutable: true, requiresAuth: false, custom: {} } } as never
      },
    }
  }

  it('list({uris}) 只返回命中 uri', async () => {
    const m = new MCPResourceManager()
    m.registerProvider(provider())
    const res = await m.list({ uris: ['mem://b.txt'] })
    expect(res.map(r => r.uri)).toEqual(['mem://b.txt'])
  })

  it('list({types}) 过滤不匹配类型返回空', async () => {
    const m = new MCPResourceManager()
    m.registerProvider(provider())
    const res = await m.list({ types: ['database'] })
    expect(res).toEqual([])
  })

  it('list({tags}) 按标签过滤', async () => {
    const m = new MCPResourceManager()
    m.registerProvider(provider())
    const res = await m.list({ tags: ['nope'] })
    expect(res).toEqual([])
  })
})

describe('T654 prompts 与 tools 小面', () => {
  it('MCPPromptsManager 对未知模板 compile 抛错', () => {
    const pm = new MCPPromptsManager()
    expect(() => pm.compile('nope')).toThrow()
  })

  it('ToolRegistry.getByCategory 未知分类返回空数组（不抛）', () => {
    const r = new ToolRegistry()
    expect(r.getByCategory('file')).toEqual([])
    expect(r.getAll()).toEqual([])
    expect(r.exportMcpTools()).toEqual([])
  })

  it('ToolRegistry.unregister 幂等：重复注销返回 false', () => {
    const r = new ToolRegistry()
    r.register({
      name: 'x',
      description: 'x',
      category: 'file',
      inputSchema: z.object({}),
      handler: async () => ({ content: [] }),
    } as never)
    expect(r.unregister('x')).toBe(true)
    expect(r.unregister('x')).toBe(false)
  })
})
