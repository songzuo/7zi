/**
 * T550 — SevenZiMcpServer.handleRequest JSON-RPC 路由覆盖补齐
 * 仅真实引用生产实现；文件/网络类 handler 不在断言路径（用注册的自定义工具代替）。
 */
import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { SevenZiMcpServer } from '../server'

function server() {
  return new SevenZiMcpServer({ name: 't550-test', version: '9.9.9' })
}

describe('SevenZiMcpServer default tool surface (T550)', () => {
  it('registers the six core tools by default', () => {
    const names = server().getTools().map(t => t.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'read_file',
        'write_file',
        'list_directory',
        'execute_command',
        'search_files',
        'get_system_info',
        'http_request',
      ])
    )
  })

  it('getServer returns the underlying McpServer instance (stable identity)', () => {
    const s = server()
    expect(s.getServer()).toBe(s.getServer())
    expect(s.getServer()).toBeDefined()
  })

  it('registerTool overwrites same-name tool (Map semantics, no throw)', async () => {
    const s = server()
    s.registerTool({
      name: 'echo',
      description: 'echo v1',
      inputSchema: z.object({ text: z.string() }),
      handler: async () => ({ content: [{ type: 'text', text: 'v1' }] }),
    })
    s.registerTool({
      name: 'echo',
      description: 'echo v2',
      inputSchema: z.object({ text: z.string() }),
      handler: async () => ({ content: [{ type: 'text', text: 'v2' }] }),
    })
    const names = s.getTools().map(t => t.name)
    expect(names.filter(n => n === 'echo')).toHaveLength(1)
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'echo', arguments: { text: 'x' } },
    })) as { result: { content: Array<{ text: string }> } }
    expect(res.result.content[0].text).toBe('v2')
  })
})

describe('SevenZiMcpServer.handleRequest (T550)', () => {
  it('rejects non-2.0 jsonrpc with -32600 and echoes the id', async () => {
    const s = server()
    const res = (await s.handleRequest({
      jsonrpc: '1.0',
      id: 'req-42',
      method: 'tools/list',
    })) as { error: { code: number; message: string }; id: unknown }
    expect(res.error.code).toBe(-32600)
    expect(res.id).toBe('req-42')
  })

  it('missing jsonrpc field is also -32600, id defaults to null', async () => {
    const s = server()
    const res = (await s.handleRequest({ method: 'tools/list' })) as {
      error: { code: number }
      id: unknown
    }
    expect(res.error.code).toBe(-32600)
    expect(res.id).toBeNull()
  })

  it('tools/list returns every registered tool with name/description', async () => {
    const s = server()
    s.registerTool({
      name: 'custom_probe',
      description: 'probe tool',
      inputSchema: z.object({}),
      handler: async () => ({ content: [] }),
    })
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })) as {
      result: {
        tools: Array<{ name: string; description: string; title?: string }>
      }
    }
    const names = res.result.tools.map(t => t.name)
    expect(names).toContain('custom_probe')
    expect(names).toContain('read_file')
    const probe = res.result.tools.find(t => t.name === 'custom_probe')!
    expect(probe.description).toBe('probe tool')
  })

  it('tools/call on unknown tool -> -32601 Method not found', async () => {
    const s = server()
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'does_not_exist', arguments: {} },
    })) as { error: { code: number; message: string } }
    expect(res.error.code).toBe(-32601)
    expect(res.error.message).toContain('does_not_exist')
  })

  it('unknown method -> -32601', async () => {
    const s = server()
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'resources/list',
    })) as { error: { code: number; message: string } }
    expect(res.error.code).toBe(-32601)
    expect(res.error.message).toContain('resources/list')
  })

  it('tools/call passes arguments through and returns handler result verbatim', async () => {
    const s = server()
    let received: unknown
    s.registerTool({
      name: 'capture',
      description: 'captures args',
      inputSchema: z.object({ a: z.number() }),
      handler: async (params: { a: number }) => {
        received = params
        return { content: [{ type: 'text', text: `a=${params.a}` }] }
      },
    })
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'capture', arguments: { a: 7 } },
    })) as { id: unknown; result: { content: Array<{ text: string }> } }
    expect(received).toEqual({ a: 7 })
    expect(res.id).toBe(4)
    expect(res.result.content[0].text).toBe('a=7')
  })

  it('throwing handler -> -32603 Internal error', async () => {
    const s = server()
    s.registerTool({
      name: 'explode',
      description: 'throws',
      inputSchema: z.object({}),
      handler: async () => {
        throw new Error('kaboom')
      },
    })
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'explode', arguments: {} },
    })) as { error: { code: number; message: string } }
    expect(res.error.code).toBe(-32603)
    expect(res.error.message).toContain('kaboom')
  })

  it('tools/call without params -> -32601 (name undefined), no crash', async () => {
    const s = server()
    const res = (await s.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
    })) as { error: { code: number } }
    expect(res.error.code).toBe(-32601)
  })
})
