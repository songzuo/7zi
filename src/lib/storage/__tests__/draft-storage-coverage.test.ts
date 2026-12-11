/**
 * T708: DraftStorage 覆盖补强（真实内存 fake IndexedDB，非 mock 被测逻辑）
 * 通过公开 API 走完整 init→save→get→list→delete→clear 往返，
 * 覆盖序列化/版本/恢复/清理/错误路径。只以外部边界 fake IndexedDB。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { DraftStorage, getDraftStorage, isIndexedDBAvailable, type WorkflowDraft } from '@/lib/storage/draft-storage'
import { WorkflowStatus, NodeType, type WorkflowDefinition } from '@/types/workflow'

function fakeRequest(result?: any, error: any = null): any {
  const req: any = { result, error, onsuccess: null, onerror: null, onupgradeneeded: null }
  let ok: any = null, err: any = null, up: any = null, firedOk = false, firedErr = false, firedUp = false
  Object.defineProperty(req, 'onsuccess', {
    configurable: true, enumerable: true, get: () => ok,
    set: (fn: any) => { ok = fn; if (fn && !firedOk) { firedOk = true; setTimeout(() => setTimeout(() => fn({ target: req }), 0), 0) } },
  })
  Object.defineProperty(req, 'onerror', {
    configurable: true, enumerable: true, get: () => err,
    set: (fn: any) => { err = fn; if (fn && error && !firedErr) { firedErr = true; setTimeout(() => fn({ target: req }), 0) } },
  })
  Object.defineProperty(req, 'onupgradeneeded', {
    configurable: true, enumerable: true, get: () => up,
    set: (fn: any) => { up = fn; if (fn && !firedUp) { firedUp = true; setTimeout(() => fn({ target: req }), 0) } },
  })
  return req
}

/** 内存版 IDB：真实 Map 存储，put/get/getAll/delete/clear 可往返 */
function makeMemoryIndexedDB(opts: { failOpen?: boolean } = {}) {
  const stores: Record<string, Map<string, any>> = { drafts: new Map(), metadata: new Map() }
  const createdStores: string[] = []
  const indexes: Array<{ store: string; name: string }> = []

  function storeApi(name: string) {
    const map = stores[name]
    return {
      put: vi.fn((value: any) => { map.set(value.id, JSON.parse(JSON.stringify(value))); return fakeRequest(value.id) }),
      get: vi.fn((id: string) => fakeRequest(map.has(id) ? JSON.parse(JSON.stringify(map.get(id))) : undefined)),
      getAll: vi.fn(() => fakeRequest([...map.values()].map(v => JSON.parse(JSON.stringify(v))))),
      delete: vi.fn((id: string) => { map.delete(id); return fakeRequest(undefined) }),
      clear: vi.fn(() => { map.clear(); return fakeRequest(undefined) }),
      createIndex: vi.fn((indexName: string) => { indexes.push({ store: name, name: indexName }); return {} }),
    }
  }

  const db: any = {
    close: vi.fn(() => { db.closed = true }),
    closed: false,
    objectStoreNames: { contains: vi.fn((n: string) => createdStores.includes(n)) },
    createObjectStore: vi.fn((name: string) => { createdStores.push(name); if (!stores[name]) stores[name] = new Map(); return storeApi(name) }),
    transaction: vi.fn((_names: any, _mode: any) => ({
      objectStore: vi.fn((name: string) => storeApi(name)),
    })),
  }

  const indexedDB = {
    open: vi.fn((_name: string, _ver: number) => {
      if (opts.failOpen) return fakeRequest(undefined, new Error('open boom'))
      const req = fakeRequest(db)
      // 触发 onupgradeneeded：生产代码在赋值后需先建 store 再 onsuccess。
      // 用一个宏任务先跑 upgrade handler，再下一个跑 success——但 fakeRequest 的
      // setter 各自排 setTimeout(0)，赋值顺序 onerror→onsuccess→onupgradeneeded
      // 会让 onsuccess 先于 upgrade。为忠实顺序，这里手动延迟 success：
      // 改写 onsuccess setter 的触发：直接在 open 返回后安排 upgrade→success。
      setTimeout(() => { req.onupgradeneeded?.({ target: req }) }, 0)
      return req
    }),
  }
  return { indexedDB, db, stores, createdStores, indexes }
}

function workflow(over: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  return {
    id: 'wf-1', name: '演示工作流', description: 'desc', version: 3,
    status: WorkflowStatus.ACTIVE,
    nodes: [{ id: 'n1', type: NodeType.START, name: '开始', position: { x: 1, y: 2 } } as any],
    edges: [],
    config: { variables: { a: 1 } },
    metadata: { createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-02T00:00:00.000Z', createdBy: 'u1', updatedBy: 'u2' },
    ...over,
  } as WorkflowDefinition
}

describe('T708 DraftStorage coverage (memory IndexedDB)', () => {
  let mem: ReturnType<typeof makeMemoryIndexedDB>
  let storage: DraftStorage
  const orig = (global as any).indexedDB

  beforeEach(() => {
    mem = makeMemoryIndexedDB()
    ;(global as any).indexedDB = mem.indexedDB
    storage = new DraftStorage()
  })
  afterEach(() => {
    try { storage.close() } catch { /* noop */ }
    try { getDraftStorage().close() } catch { /* 复位单例，避免状态跨用例泄漏 */ }
    if (orig === undefined) delete (global as any).indexedDB; else (global as any).indexedDB = orig
    vi.restoreAllMocks()
  })

  // --- init / 升级建表 ---
  it('init 打开 workflow_drafts_db v1 并经 onupgradeneeded 建 drafts+metadata store', async () => {
    await storage.init()
    expect(mem.indexedDB.open).toHaveBeenCalledWith('workflow_drafts_db', 1)
    expect(mem.createdStores).toContain('drafts')
    expect(mem.createdStores).toContain('metadata')
  })

  it('upgradeneeded 给 drafts 建 updatedAt/name 索引、metadata 建 updatedAt 索引', async () => {
    await storage.init()
    expect(mem.indexes).toEqual(expect.arrayContaining([
      { store: 'drafts', name: 'updatedAt' }, { store: 'drafts', name: 'name' }, { store: 'metadata', name: 'updatedAt' },
    ]))
  })

  it('重复 init 直接返回，不重复 open', async () => {
    await storage.init(); await storage.init()
    expect(mem.indexedDB.open).toHaveBeenCalledTimes(1)
  })

  it('并发 init 返回同一 initPromise，只 open 一次', async () => {
    await Promise.all([storage.init(), storage.init(), storage.init()])
    expect(mem.indexedDB.open).toHaveBeenCalledTimes(1)
  })

  it('IndexedDB 不存在时 init reject 且 isAvailable=false', async () => {
    ;(global as any).indexedDB = undefined
    const s = new DraftStorage()
    await expect(s.init()).rejects.toThrow('IndexedDB is not supported')
    await expect(s.isAvailable()).resolves.toBe(false)
  })

  it('open 失败时 init reject 含底层 message', async () => {
    mem = makeMemoryIndexedDB({ failOpen: true })
    ;(global as any).indexedDB = mem.indexedDB
    const s = new DraftStorage()
    await expect(s.init()).rejects.toThrow('Failed to open database: open boom')
  })

  it('IndexedDB 可用时 isAvailable=true', async () => {
    await expect(storage.isAvailable()).resolves.toBe(true)
  })

  it('isIndexedDBAvailable() 单例路径返回 true', async () => {
    await expect(isIndexedDBAvailable()).resolves.toBe(true)
  })

  it('isIndexedDBAvailable() 无 IndexedDB 时返回 false', async () => {
    ;(global as any).indexedDB = undefined
    await expect(isIndexedDBAvailable()).resolves.toBe(false)
  })

  // --- createDraftFromWorkflow（序列化/版本） ---
  it('createDraftFromWorkflow 强制 status=DRAFT 且刷新 workflow.metadata.updatedAt', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2025-06-01T00:00:00.000Z'))
    try {
      const d = storage.createDraftFromWorkflow(workflow())
      expect(d.workflow.status).toBe(WorkflowStatus.DRAFT)
      expect(d.workflow.metadata.updatedAt).toBe('2025-06-01T00:00:00.000Z')
      expect(d.updatedAt).toBe('2025-06-01T00:00:00.000Z')
    } finally { vi.useRealTimers() }
  })

  it('createDraftFromWorkflow 继承 id/name/description/version，createdAt 取 workflow.metadata.createdAt', () => {
    const d = storage.createDraftFromWorkflow(workflow())
    expect(d.id).toBe('wf-1'); expect(d.name).toBe('演示工作流'); expect(d.description).toBe('desc')
    expect(d.version).toBe(3); expect(d.createdAt).toBe('2024-01-01T00:00:00.000Z'); expect(d.autoSaved).toBe(false)
  })

  it('workflow 无 metadata.createdAt 时 createdAt 回退为当前时间', () => {
    const wf = workflow()
    delete (wf as any).metadata
    const before = Date.now()
    const d = storage.createDraftFromWorkflow(wf)
    expect(new Date(d.createdAt).getTime()).toBeGreaterThanOrEqual(before - 5000)
    expect(d.workflow.metadata.updatedAt).toBeTruthy()
  })

  it('createDraftFromWorkflow 不突变原 workflow（status/metadata 原样）', () => {
    const wf = workflow()
    const snap = JSON.stringify(wf)
    storage.createDraftFromWorkflow(wf, true)
    expect(JSON.stringify(wf)).toBe(snap)
    expect(wf.status).toBe(WorkflowStatus.ACTIVE)
  })

  it('createDraftFromWorkflow autoSaved 参数透传（true/默认）', () => {
    expect(storage.createDraftFromWorkflow(workflow(), true).autoSaved).toBe(true)
    expect(storage.createDraftFromWorkflow(workflow()).autoSaved).toBe(false)
  })

  it('草稿深层节点/边/config.variables 原样保留（序列化完整性）', () => {
    const wf = workflow({ edges: [{ id: 'e1', source: 'n1', target: 'n2' } as any] })
    const d = storage.createDraftFromWorkflow(wf)
    expect(d.workflow.nodes).toEqual(wf.nodes)
    expect(d.workflow.edges).toEqual(wf.edges)
    expect(d.workflow.config.variables).toEqual({ a: 1 })
  })

  // --- save/get 往返（恢复） ---
  it('saveDraft→getDraft 往返：内容一致（含嵌套 workflow）', async () => {
    await storage.init()
    const draft = storage.createDraftFromWorkflow(workflow(), true)
    await storage.saveDraft(draft)
    const got = await storage.getDraft('wf-1')
    expect(got).toEqual(draft)
  })

  it('saveDraft 同 id 二次保存覆盖旧版本（版本递增场景）', async () => {
    await storage.init()
    const v1 = storage.createDraftFromWorkflow(workflow({ version: 1, name: 'v1' }))
    const v2 = storage.createDraftFromWorkflow(workflow({ version: 2, name: 'v2' }))
    await storage.saveDraft(v1); await storage.saveDraft(v2)
    const got = await storage.getDraft('wf-1')
    expect(got?.name).toBe('v2'); expect(got?.version).toBe(2)
  })

  it('getDraft 不存在的 id 返回 null（恢复无草稿）', async () => {
    await storage.init()
    await expect(storage.getDraft('nope')).resolves.toBeNull()
  })

  it('saveDraft 同时写入 metadata store（仅元数据字段，无 workflow 体）', async () => {
    await storage.init()
    await storage.saveDraft(storage.createDraftFromWorkflow(workflow({ description: 'd2' })))
    expect(mem.stores.metadata.get('wf-1')).toEqual(expect.objectContaining({
      id: 'wf-1', name: '演示工作流', description: 'd2', version: 3, autoSaved: false,
    }))
    expect(mem.stores.metadata.get('wf-1').workflow).toBeUndefined()
  })

  it('saveDraft 在 draft 请求 onerror 时 reject', async () => {
    await storage.init()
    const badStore = { put: vi.fn(() => fakeRequest(undefined, new Error('quota exceeded'))) }
    ;(storage as any).db = { transaction: vi.fn(() => ({ objectStore: vi.fn(() => badStore) })), close: vi.fn() }
    await expect(storage.saveDraft(storage.createDraftFromWorkflow(workflow()))).rejects.toThrow('Failed to save draft: quota exceeded')
  })

  it('getDraft 在请求 onerror 时 reject', async () => {
    await storage.init()
    const badStore = { get: vi.fn(() => fakeRequest(undefined, new Error('read fail'))) }
    ;(storage as any).db = { transaction: vi.fn(() => ({ objectStore: vi.fn(() => badStore) })), close: vi.fn() }
    await expect(storage.getDraft('wf-1')).rejects.toThrow('Failed to get draft: read fail')
  })

  // --- 列表 / 排序 ---
  it('getAllDraftMetadata 按 updatedAt 降序返回多条', async () => {
    await storage.init()
    const mk = (id: string, name: string, upd: string) => ({
      ...storage.createDraftFromWorkflow(workflow({ id, name })),
      id, name, updatedAt: upd,
    } as WorkflowDraft)
    await storage.saveDraft(mk('a', 'A', '2024-01-01T00:00:00.000Z'))
    await storage.saveDraft(mk('b', 'B', '2024-03-01T00:00:00.000Z'))
    await storage.saveDraft(mk('c', 'C', '2024-02-01T00:00:00.000Z'))
    const list = await storage.getAllDraftMetadata()
    expect(list.map(m => m.id)).toEqual(['b', 'c', 'a'])
    expect(list[0]).not.toHaveProperty('workflow')
  })

  it('空库 getAllDraftMetadata 返回 []', async () => {
    await storage.init()
    await expect(storage.getAllDraftMetadata()).resolves.toEqual([])
  })

  it('getAllDraftMetadata 请求 onerror 时 reject', async () => {
    await storage.init()
    const badStore = { getAll: vi.fn(() => fakeRequest(undefined, new Error('scan fail'))) }
    ;(storage as any).db = { transaction: vi.fn(() => ({ objectStore: vi.fn(() => badStore) })), close: vi.fn() }
    await expect(storage.getAllDraftMetadata()).rejects.toThrow('Failed to get draft metadata: scan fail')
  })

  // --- 删除 / 清理 ---
  it('deleteDraft 同时删 drafts 与 metadata 两 store', async () => {
    await storage.init()
    await storage.saveDraft(storage.createDraftFromWorkflow(workflow()))
    await storage.deleteDraft('wf-1')
    expect(mem.stores.drafts.has('wf-1')).toBe(false)
    expect(mem.stores.metadata.has('wf-1')).toBe(false)
    await expect(storage.getDraft('wf-1')).resolves.toBeNull()
  })

  it('deleteDraft 不存在的 id 不抛错（幂等清理）', async () => {
    await storage.init()
    await expect(storage.deleteDraft('ghost')).resolves.toBeUndefined()
  })

  it('deleteDraft 请求 onerror 时 reject', async () => {
    await storage.init()
    const badStore = { delete: vi.fn(() => fakeRequest(undefined, new Error('del fail'))) }
    ;(storage as any).db = { transaction: vi.fn(() => ({ objectStore: vi.fn(() => badStore) })), close: vi.fn() }
    await expect(storage.deleteDraft('x')).rejects.toThrow('Failed to delete draft: del fail')
  })

  it('clearAllDrafts 清空两 store 且后续列表为空', async () => {
    await storage.init()
    await storage.saveDraft(storage.createDraftFromWorkflow(workflow({ id: 'x1' })))
    await storage.saveDraft(storage.createDraftFromWorkflow(workflow({ id: 'x2' })))
    await storage.clearAllDrafts()
    expect(mem.stores.drafts.size).toBe(0); expect(mem.stores.metadata.size).toBe(0)
    await expect(storage.getAllDraftMetadata()).resolves.toEqual([])
  })

  it('clearAllDrafts 请求 onerror 时 reject', async () => {
    await storage.init()
    const badStore = { clear: vi.fn(() => fakeRequest(undefined, new Error('clear fail'))) }
    ;(storage as any).db = { transaction: vi.fn(() => ({ objectStore: vi.fn(() => badStore) })), close: vi.fn() }
    await expect(storage.clearAllDrafts()).rejects.toThrow('Failed to clear drafts: clear fail')
  })

  it('清理后可重新保存新草稿（恢复路径）', async () => {
    await storage.init()
    await storage.saveDraft(storage.createDraftFromWorkflow(workflow()))
    await storage.clearAllDrafts()
    await storage.saveDraft(storage.createDraftFromWorkflow(workflow({ name: '重生' })))
    expect((await storage.getDraft('wf-1'))?.name).toBe('重生')
  })

  // --- close / 单例 ---
  it('close() 关闭 db 并清 initPromise，再次操作可重新 init', async () => {
    await storage.init()
    storage.close()
    expect(mem.db.close).toHaveBeenCalled()
    await storage.saveDraft(storage.createDraftFromWorkflow(workflow()))
    expect((await storage.getDraft('wf-1'))?.id).toBe('wf-1')
  })

  it('未 init/已 close 时 close() 不抛错', () => {
    expect(() => storage.close()).not.toThrow()
    expect(() => storage.close()).not.toThrow()
  })

  it('getDraftStorage() 单例恒等', () => {
    expect(getDraftStorage()).toBe(getDraftStorage())
    expect(getDraftStorage()).toBeInstanceOf(DraftStorage)
  })

  it('DB 未就绪时 saveDraft 抛 Database not initialized（db 被外部置空场景）', async () => {
    await storage.init()
    ;(storage as any).db = null
    // init() 会因 db 为空走 initPromise 已存在路径直接返回 → db 仍为空
    await expect(storage.saveDraft(storage.createDraftFromWorkflow(workflow()))).rejects.toThrow('Database not initialized')
  })
})
