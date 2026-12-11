import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { z } from 'zod'
import { ToolRegistry, toolRegistry, type ExtendedToolDefinition } from '../tools'
import { mkdtemp, writeFile, readFile, rm } from 'fs/promises'
import { existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

function makeTool(overrides: Partial<ExtendedToolDefinition> = {}): ExtendedToolDefinition {
  return {
    name: 'demo_tool',
    title: 'Demo',
    description: 'demo desc',
    category: 'custom',
    inputSchema: z.object({ a: z.string() }),
    handler: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    ...overrides,
  } as ExtendedToolDefinition
}

describe('ToolRegistry', () => {
  let reg: ToolRegistry

  beforeEach(() => {
    reg = new ToolRegistry()
  })

  it('registers a tool and finds it', () => {
    reg.register(makeTool())
    expect(reg.has('demo_tool')).toBe(true)
    expect(reg.get('demo_tool')?.description).toBe('demo desc')
  })

  it('throws when registering duplicate name', () => {
    reg.register(makeTool())
    expect(() => reg.register(makeTool())).toThrow(/already registered/)
  })

  it('returns undefined for unknown tool', () => {
    expect(reg.get('nope')).toBeUndefined()
    expect(reg.has('nope')).toBe(false)
  })

  it('unregister removes tool and returns true', () => {
    reg.register(makeTool())
    expect(reg.unregister('demo_tool')).toBe(true)
    expect(reg.has('demo_tool')).toBe(false)
  })

  it('unregister unknown returns false', () => {
    expect(reg.unregister('ghost')).toBe(false)
  })

  it('unregister cleans up category index', () => {
    reg.register(makeTool({ category: 'file' }))
    reg.unregister('demo_tool')
    expect(reg.getByCategory('file')).toHaveLength(0)
  })

  it('getAll returns registered tools', () => {
    reg.register(makeTool())
    reg.register(makeTool({ name: 'other', category: 'system' }))
    expect(reg.getAll()).toHaveLength(2)
  })

  it('getByCategory filters by category', () => {
    reg.register(makeTool({ name: 'a', category: 'file' }))
    reg.register(makeTool({ name: 'b', category: 'network' }))
    expect(reg.getByCategory('file').map(t => t.name)).toEqual(['a'])
    expect(reg.getByCategory('network').map(t => t.name)).toEqual(['b'])
  })

  it('getByCategory returns empty for unknown category', () => {
    expect(reg.getByCategory('data')).toEqual([])
  })

  it('getNames returns keys in insertion order', () => {
    reg.register(makeTool({ name: 'first' }))
    reg.register(makeTool({ name: 'second' }))
    expect(reg.getNames()).toEqual(['first', 'second'])
  })

  it('getDangerousTools includes dangerous flag', () => {
    reg.register(makeTool({ name: 'd', dangerous: true }))
    expect(reg.getDangerousTools().map(t => t.name)).toEqual(['d'])
  })

  it('getDangerousTools includes requiresConfirmation flag', () => {
    reg.register(makeTool({ name: 'c', requiresConfirmation: true }))
    expect(reg.getDangerousTools().map(t => t.name)).toEqual(['c'])
  })

  it('getDangerousTools excludes safe tools', () => {
    reg.register(makeTool({ name: 'safe' }))
    expect(reg.getDangerousTools()).toHaveLength(0)
  })

  it('exportMcpTools maps name/title/description/inputSchema', () => {
    reg.register(makeTool({ name: 'x', title: 'X' }))
    const out = reg.exportMcpTools()
    expect(out).toHaveLength(1)
    expect(out[0].name).toBe('x')
    expect(out[0].title).toBe('X')
    expect(out[0].description).toBe('demo desc')
    expect(out[0].inputSchema).toBeDefined()
  })

  it('exportMcpTools works on empty registry', () => {
    expect(reg.exportMcpTools()).toEqual([])
  })

  it('global toolRegistry is a ToolRegistry instance', () => {
    expect(toolRegistry).toBeInstanceOf(ToolRegistry)
  })
})

describe('initializeDefaultTools', () => {
  // initializeDefaultTools is not idempotent; use a fresh module instance per test
  async function loadFresh() {
    vi.resetModules()
    const mod = await import('../tools')
    mod.initializeDefaultTools()
    return mod
  }

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('registers default tools without throwing on a fresh module', async () => {
    const mod = await loadFresh()
    expect(mod.toolRegistry.has('read_file')).toBe(true)
  })

  it('registers read_file / write_file / delete_file / execute_command / http_get', async () => {
    const mod = await loadFresh()
    for (const n of ['read_file', 'write_file', 'delete_file', 'execute_command', 'http_get']) {
      expect(mod.toolRegistry.has(n)).toBe(true)
    }
  })

  it('read_file handler reads file content', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('read_file')!
    const dir = await mkdtemp(join(tmpdir(), 't510-'))
    const file = join(dir, 'a.txt')
    await writeFile(file, 'hello', 'utf-8')
    const res = await tool.handler({ path: file })
    expect(res.content[0].text).toBe('hello')
    await rm(dir, { recursive: true, force: true })
  })

  it('write_file handler writes content and reports path', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('write_file')!
    const dir = await mkdtemp(join(tmpdir(), 't510-'))
    const file = join(dir, 'b.txt')
    const res = await tool.handler({ path: file, content: 'data' })
    expect(res.content[0].text).toBe(`File written: ${file}`)
    expect(await readFile(file, 'utf-8')).toBe('data')
    await rm(dir, { recursive: true, force: true })
  })

  it('delete_file handler unlinks and reports path', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('delete_file')!
    const dir = await mkdtemp(join(tmpdir(), 't510-'))
    const file = join(dir, 'c.txt')
    await writeFile(file, 'x', 'utf-8')
    const res = await tool.handler({ path: file })
    expect(res.content[0].text).toBe(`File deleted: ${file}`)
    expect(existsSync(file)).toBe(false)
    await rm(dir, { recursive: true, force: true })
  })

  it('execute_command handler runs shell command and returns stdout', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('execute_command')!
    const res = await tool.handler({ command: 'printf stdout-text' })
    expect(res.content[0].text).toBe('stdout-text')
  })

  it('execute_command handler falls back to stderr', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('execute_command')!
    const res = await tool.handler({ command: 'printf stderr-text >&2' })
    expect(res.content[0].text).toBe('stderr-text')
  })

  it('execute_command handler rejects on error', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('execute_command')!
    await expect(tool.handler({ command: 'exit 3' })).rejects.toThrow()
  })

  it('http_get handler fetches url and returns body text', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('http_get')!
    const fetchMock = vi.fn().mockResolvedValue({ text: async () => 'body' })
    vi.stubGlobal('fetch', fetchMock)
    const res = await tool.handler({ url: 'https://example.com' })
    expect(fetchMock).toHaveBeenCalledWith('https://example.com', { headers: undefined })
    expect(res.content[0].text).toBe('body')
  })

  it('http_get handler forwards headers', async () => {
    const mod = await loadFresh()
    const tool = mod.toolRegistry.get('http_get')!
    const fetchMock = vi.fn().mockResolvedValue({ text: async () => 'ok' })
    vi.stubGlobal('fetch', fetchMock)
    await tool.handler({ url: 'https://x.dev', headers: { A: 'b' } })
    expect(fetchMock).toHaveBeenCalledWith('https://x.dev', { headers: { A: 'b' } })
  })

  it('default file tools are marked dangerous', async () => {
    const mod = await loadFresh()
    expect(mod.toolRegistry.get('write_file')?.dangerous).toBe(true)
    expect(mod.toolRegistry.get('delete_file')?.requiresConfirmation).toBe(true)
  })

  it('default http_get is categorized as network', async () => {
    const mod = await loadFresh()
    expect(mod.toolRegistry.get('http_get')?.category).toBe('network')
  })
})
