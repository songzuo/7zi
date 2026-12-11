/**
 * T839 — useWorkflowDraft tests
 * Source: src/hooks/useWorkflowDraft.ts
 *
 * Storage choice (documented): the hook does NOT read localStorage at all.
 * It delegates to DraftStorage (IndexedDB, DB `workflow_drafts_db` v1,
 * stores `drafts`/`metadata`) via `getDraftStorage()` / `isIndexedDBAvailable()`
 * imported from '@/lib/storage/draft-storage'. Therefore we mock that module
 * with a controllable, recording in-memory fake (controllable availability,
 * injectable errors, recorded calls) rather than a localStorage fake.
 * The fake's `createDraftFromWorkflow` faithfully mirrors the real one:
 * id/name/description/version from workflow, status forced to 'draft',
 * metadata.updatedAt refreshed, createdAt = workflow.metadata.createdAt || now.
 * Timers: FAKE timers for autosave tests; no real sleeps.
 *
 * Quirks locked (see report):
 * Q1 autoSaveInterval=0 does NOT disable autosave (setInterval(fn,0)); only
 *    enableAutoSave=false disables. With fake timers, 0 collapses to ~1ms tick.
 * Q2 triggerAutoSave() only stashes pending workflow; no immediate save.
 * Q3 Autosave with no pending workflow is a silent no-op.
 * Q4 Autosave fires onAutoSave, NOT onDraftChange (manual saveDraft fires onDraftChange).
 * Q5 loadDraft swallows errors -> returns null; saveDraft/deleteDraft/clearAllDrafts rethrow.
 * Q6 When storage unavailable: saveDraft/loadDraft/deleteDraft/clearAllDrafts throw
 *    'Draft storage not initialized', but refreshDraftList silently no-ops.
 * Q7 No JSON parsing exists in the hook (no localStorage); "malformed storage"
 *    tolerance is locked at the storage-error surface: getAllDraftMetadata()
 *    rejection -> onError + draftList stays [], isLoading still false.
 * Q8 deleteDraft clears currentDraft only if id matches current draft.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useWorkflowDraft, type UseWorkflowDraftOptions } from '@/hooks/useWorkflowDraft'
import { WorkflowStatus, NodeType, type WorkflowDefinition } from '@/types/workflow'

// ── recording fake for draft-storage ──────────────────────────────────────────
const fake = vi.hoisted(() => {
  const drafts = new Map<string, any>()
  const state = {
    available: true,
    initError: null as Error | null,
    metadataError: null as Error | null,
    saveError: null as Error | null,
    getError: null as Error | null,
    deleteError: null as Error | null,
    clearError: null as Error | null,
  }
  const metaOf = (d: any) => ({
    id: d.id, name: d.name, description: d.description,
    createdAt: d.createdAt, updatedAt: d.updatedAt, autoSaved: d.autoSaved, version: d.version,
  })
  const storage = {
    init: vi.fn(async () => { if (state.initError) throw state.initError }),
    saveDraft: vi.fn(async (d: any) => { if (state.saveError) throw state.saveError; drafts.set(d.id, d) }),
    getDraft: vi.fn(async (id: string) => { if (state.getError) throw state.getError; return drafts.get(id) ?? null }),
    getAllDraftMetadata: vi.fn(async () => {
      if (state.metadataError) throw state.metadataError
      return [...drafts.values()].map(metaOf).sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))
    }),
    deleteDraft: vi.fn(async (id: string) => { if (state.deleteError) throw state.deleteError; drafts.delete(id) }),
    clearAllDrafts: vi.fn(async () => { if (state.clearError) throw state.clearError; drafts.clear() }),
    createDraftFromWorkflow: vi.fn((workflow: any, autoSaved = false) => {
      const now = new Date().toISOString()
      return {
        id: workflow.id, name: workflow.name, description: workflow.description,
        workflow: { ...workflow, status: 'draft', metadata: { ...workflow.metadata, updatedAt: now } },
        createdAt: workflow.metadata?.createdAt || now, updatedAt: now, autoSaved, version: workflow.version,
      }
    }),
    isAvailable: vi.fn(async () => state.available),
  }
  const isIndexedDBAvailable = vi.fn(async () => {
    if (state.initError) throw state.initError
    return state.available
  })
  const reset = () => {
    drafts.clear()
    state.available = true
    state.initError = state.metadataError = state.saveError = state.getError =
      state.deleteError = state.clearError = null
    for (const m of [storage.saveDraft, storage.getDraft, storage.getAllDraftMetadata,
      storage.deleteDraft, storage.clearAllDrafts, storage.createDraftFromWorkflow, isIndexedDBAvailable]) {
      m.mockClear()
    }
    // defensive: restore implementations clearAllMocks in global setup may have kept, re-assert behavior via state flags is enough
  }
  const seed = (d: any) => drafts.set(d.id, d)
  return { drafts, state, storage, isIndexedDBAvailable, reset, seed, metaOf }
})

vi.mock('@/lib/storage/draft-storage', () => ({
  getDraftStorage: () => fake.storage,
  isIndexedDBAvailable: (...a: any[]) => (fake.isIndexedDBAvailable as any)(...a),
  DraftStorage: class {},
}))

// ── helpers ───────────────────────────────────────────────────────────────────
const mkWf = (over: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  id: 'wf-1', name: '测试工作流', description: 'desc', version: 1,
  status: WorkflowStatus.ACTIVE,
  nodes: [{ id: 'n1', type: NodeType.START, name: '开始', position: { x: 0, y: 0 } } as any],
  edges: [], config: { variables: {} },
  metadata: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', createdBy: 'u', updatedBy: 'u' },
  ...over,
})
const mkDraft = (id = 'wf-1', name = '测试工作流') => fake.storage.createDraftFromWorkflow(mkWf({ id, name }))

async function renderReady(options: UseWorkflowDraftOptions = {}) {
  const h = renderHook(({ opts }) => useWorkflowDraft(opts), { initialProps: { opts: options } })
  await act(async () => {})
  await waitFor(() => expect(h.result.current.isLoading).toBe(false))
  return h
}
async function renderReadyFakeTimers(options: UseWorkflowDraftOptions = {}) {
  // Hybrid: render+init under REAL timers with autosave OFF (no interval yet),
  // then install FAKE timers and rerender with autosave ON so the hook's
  // setInterval is created (and driven) under fake timers. Rerenders with the
  // initialProps mechanism work under fake timers; only cold mount freezes.
  const initial: UseWorkflowDraftOptions = { ...options, enableAutoSave: false }
  const h = await renderReady(initial)
  vi.useFakeTimers()
  act(() => { h.rerender({ opts: options }) })
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  if (!h.result.current) throw new Error('hook lost result after fake-timer resubscribe')
  return h
}
const flush = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(0) }) }

beforeEach(() => { fake.reset() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); fake.reset() })

// ── initial state ─────────────────────────────────────────────────────────────
describe('initial state', () => {
  it('starts loading with empty/null defaults synchronously', () => {
    const { result } = renderHook(() => useWorkflowDraft())
    expect(result.current.isLoading).toBe(true)
    expect(result.current.currentDraft).toBeNull()
    expect(result.current.draftList).toEqual([])
    expect(result.current.isSaving).toBe(false)
    expect(result.current.isAvailable).toBe(false)
    expect(result.current.lastSavedAt).toBeNull()
  })
  it('after init: isLoading false, isAvailable true when storage available', async () => {
    const { result } = await renderReady()
    expect(result.current.isAvailable).toBe(true)
    expect(result.current.isLoading).toBe(false)
  })
  it('exposes full return API surface', async () => {
    const { result } = await renderReady()
    for (const k of ['saveDraft', 'loadDraft', 'deleteDraft', 'refreshDraftList', 'triggerAutoSave', 'clearAllDrafts'])
      expect(typeof (result.current as any)[k]).toBe('function')
  })
  it('restores existing draft metadata list on init (draftList from storage)', async () => {
    fake.seed(mkDraft('wf-old', '旧草稿'))
    const { result } = await renderReady()
    expect(result.current.draftList).toHaveLength(1)
    expect(result.current.draftList[0].id).toBe('wf-old')
    expect(result.current.draftList[0].name).toBe('旧草稿')
  })
  it('does NOT auto-restore currentDraft on init even if drafts exist (Q: list only)', async () => {
    fake.seed(mkDraft())
    const { result } = await renderReady()
    expect(result.current.currentDraft).toBeNull()
    expect(result.current.draftList).toHaveLength(1)
  })
  it('isAvailable false + isLoading false when IndexedDB unavailable', async () => {
    fake.state.available = false
    const { result } = await renderReady()
    expect(result.current.isAvailable).toBe(false)
    expect(result.current.draftList).toEqual([])
  })
  it('init rejection -> onError called, isLoading false, isAvailable stays false', async () => {
    const onError = vi.fn(); fake.state.initError = new Error('idb boom')
    const { result } = await renderReady({ onError })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'idb boom' }))
    expect(result.current.isLoading).toBe(false)
    expect(result.current.isAvailable).toBe(false)
  })
  it('metadata rejection on init (malformed/corrupt storage surface, Q7) -> onError, draftList [], not stuck loading', async () => {
    const onError = vi.fn(); fake.state.metadataError = new Error('corrupt metadata')
    const { result } = await renderReady({ onError })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'corrupt metadata' }))
    expect(result.current.draftList).toEqual([])
    expect(result.current.isLoading).toBe(false)
    expect(result.current.isAvailable).toBe(true)
  })
})

// ── saveDraft ─────────────────────────────────────────────────────────────────
describe('saveDraft', () => {
  it('persists via storage.saveDraft with faithful draft shape (status forced draft, autoSaved=false default)', async () => {
    const { result } = await renderReady()
    await act(async () => { await result.current.saveDraft(mkWf()) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
    const saved = fake.storage.saveDraft.mock.calls[0][0]
    expect(saved.id).toBe('wf-1'); expect(saved.name).toBe('测试工作流')
    expect(saved.autoSaved).toBe(false); expect(saved.version).toBe(1)
    expect(saved.workflow.status).toBe('draft') // ACTIVE input forced to DRAFT by createDraftFromWorkflow
    expect(saved.createdAt).toBe('2026-01-01T00:00:00.000Z') // from workflow.metadata.createdAt
    expect(fake.drafts.has('wf-1')).toBe(true)
  })
  it('sets currentDraft, lastSavedAt (Date), fires onDraftChange with the draft', async () => {
    const onDraftChange = vi.fn()
    const { result } = await renderReady({ onDraftChange })
    await act(async () => { await result.current.saveDraft(mkWf()) })
    expect(result.current.currentDraft?.id).toBe('wf-1')
    expect(result.current.lastSavedAt).toBeInstanceOf(Date)
    expect(onDraftChange).toHaveBeenCalledTimes(1)
    expect(onDraftChange.mock.calls[0][0].id).toBe('wf-1')
  })
  it('manual flag: saveDraft(wf, true) marks autoSaved=true', async () => {
    const { result } = await renderReady()
    await act(async () => { await result.current.saveDraft(mkWf(), true) })
    expect(fake.storage.saveDraft.mock.calls[0][0].autoSaved).toBe(true)
    expect(result.current.currentDraft?.autoSaved).toBe(true)
  })
  it('refreshes draftList after save', async () => {
    const { result } = await renderReady()
    await act(async () => { await result.current.saveDraft(mkWf()) })
    expect(result.current.draftList.map(d => d.id)).toEqual(['wf-1'])
  })
  it('second save of same id overwrites (merge/update semantics: storage keyed by id, list length 1)', async () => {
    const { result } = await renderReady()
    await act(async () => { await result.current.saveDraft(mkWf({ name: 'v1name' })) })
    await act(async () => { await result.current.saveDraft(mkWf({ name: 'v2name', version: 2 })) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(2)
    expect(result.current.draftList).toHaveLength(1)
    expect(result.current.currentDraft?.name).toBe('v2name')
    expect(result.current.currentDraft?.version).toBe(2)
  })
  it('saving a different id appends to draftList and moves currentDraft', async () => {
    const { result } = await renderReady()
    await act(async () => { await result.current.saveDraft(mkWf({ id: 'a' })) })
    await act(async () => { await result.current.saveDraft(mkWf({ id: 'b' })) })
    expect(result.current.draftList.map(d => d.id).sort()).toEqual(['a', 'b'])
    expect(result.current.currentDraft?.id).toBe('b')
  })
  it('storage save error -> onError + rethrows, isSaving reset, currentDraft unchanged (Q5)', async () => {
    const onError = vi.fn(); fake.state.saveError = new Error('quota')
    const { result } = await renderReady({ onError })
    await act(async () => { await expect(result.current.saveDraft(mkWf())).rejects.toThrow('quota') })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'quota' }))
    expect(result.current.isSaving).toBe(false)
    expect(result.current.currentDraft).toBeNull()
  })
  it('throws "Draft storage not initialized" when unavailable (Q6)', async () => {
    fake.state.available = false
    const { result } = await renderReady()
    await act(async () => { await expect(result.current.saveDraft(mkWf())).rejects.toThrow('Draft storage not initialized') })
  })
  it('isSaving is true during save then false', async () => {
    let release!: () => void
    fake.storage.saveDraft.mockImplementationOnce(() => new Promise<void>(r => { release = r }))
    const { result } = await renderReady()
    let p!: Promise<void>
    act(() => { p = result.current.saveDraft(mkWf()) })
    expect(result.current.isSaving).toBe(true)
    await act(async () => { release(); await p })
    expect(result.current.isSaving).toBe(false)
  })
})

// ── loadDraft ─────────────────────────────────────────────────────────────────
describe('loadDraft', () => {
  it('loads existing draft, sets currentDraft, fires onDraftChange, returns draft', async () => {
    const seeded = mkDraft('wf-9', '九号'); fake.seed(seeded)
    const onDraftChange = vi.fn()
    const { result } = await renderReady({ onDraftChange })
    let ret: any
    await act(async () => { ret = await result.current.loadDraft('wf-9') })
    expect(ret.id).toBe('wf-9')
    expect(result.current.currentDraft?.id).toBe('wf-9')
    expect(onDraftChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'wf-9' }))
  })
  it('missing id -> returns null, currentDraft untouched, no onDraftChange', async () => {
    const onDraftChange = vi.fn()
    const { result } = await renderReady({ onDraftChange })
    let ret: any
    await act(async () => { ret = await result.current.loadDraft('nope') })
    expect(ret).toBeNull(); expect(result.current.currentDraft).toBeNull()
    expect(onDraftChange).not.toHaveBeenCalled()
  })
  it('storage error -> returns null (swallowed, Q5), onError fired, isLoading reset', async () => {
    const onError = vi.fn(); fake.state.getError = new Error('read fail')
    const { result } = await renderReady({ onError })
    let ret: any
    await act(async () => { ret = await result.current.loadDraft('x') })
    expect(ret).toBeNull()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'read fail' }))
    expect(result.current.isLoading).toBe(false)
  })
  it('throws when storage not initialized (Q6)', async () => {
    fake.state.available = false
    const { result } = await renderReady()
    await act(async () => { await expect(result.current.loadDraft('x')).rejects.toThrow('Draft storage not initialized') })
  })
})

// ── deleteDraft / clearAllDrafts / refreshDraftList ──────────────────────────
describe('deleteDraft', () => {
  it('deleting current draft clears currentDraft + fires onDraftChange(null) + refreshes list', async () => {
    const onDraftChange = vi.fn()
    const { result } = await renderReady({ onDraftChange })
    await act(async () => { await result.current.saveDraft(mkWf()) })
    onDraftChange.mockClear()
    await act(async () => { await result.current.deleteDraft('wf-1') })
    expect(fake.storage.deleteDraft).toHaveBeenCalledWith('wf-1')
    expect(result.current.currentDraft).toBeNull()
    expect(onDraftChange).toHaveBeenCalledWith(null)
    expect(result.current.draftList).toEqual([])
  })
  it('deleting a non-current draft keeps currentDraft (Q8)', async () => {
    fake.seed(mkDraft('other', '其他'))
    const { result } = await renderReady()
    await act(async () => { await result.current.saveDraft(mkWf()) })
    await act(async () => { await result.current.deleteDraft('other') })
    expect(result.current.currentDraft?.id).toBe('wf-1')
    expect(result.current.draftList.map(d => d.id)).toEqual(['wf-1'])
  })
  it('delete error -> onError + rethrows', async () => {
    const onError = vi.fn(); fake.state.deleteError = new Error('del fail')
    const { result } = await renderReady({ onError })
    await act(async () => { await expect(result.current.deleteDraft('wf-1')).rejects.toThrow('del fail') })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'del fail' }))
  })
  it('throws when not initialized (Q6)', async () => {
    fake.state.available = false
    const { result } = await renderReady()
    await act(async () => { await expect(result.current.deleteDraft('x')).rejects.toThrow('Draft storage not initialized') })
  })
})

describe('clearAllDrafts', () => {
  it('clears storage, currentDraft, draftList; fires onDraftChange(null)', async () => {
    const onDraftChange = vi.fn()
    const { result } = await renderReady({ onDraftChange })
    await act(async () => { await result.current.saveDraft(mkWf()) })
    await act(async () => { await result.current.saveDraft(mkWf({ id: 'wf-2' })) })
    onDraftChange.mockClear()
    await act(async () => { await result.current.clearAllDrafts() })
    expect(fake.storage.clearAllDrafts).toHaveBeenCalledTimes(1)
    expect(result.current.currentDraft).toBeNull()
    expect(result.current.draftList).toEqual([])
    expect(onDraftChange).toHaveBeenCalledWith(null)
    expect(fake.drafts.size).toBe(0)
  })
  it('clear error -> onError + rethrows, state retained', async () => {
    const onError = vi.fn(); fake.state.clearError = new Error('clear fail')
    const { result } = await renderReady({ onError })
    await act(async () => { await expect(result.current.clearAllDrafts()).rejects.toThrow('clear fail') })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'clear fail' }))
  })
  it('throws when not initialized (Q6)', async () => {
    fake.state.available = false
    const { result } = await renderReady()
    await act(async () => { await expect(result.current.clearAllDrafts()).rejects.toThrow('Draft storage not initialized') })
  })
})

describe('refreshDraftList', () => {
  it('pulls latest metadata (external seed picked up)', async () => {
    const { result } = await renderReady()
    fake.seed(mkDraft('ext', '外部'))
    await act(async () => { await result.current.refreshDraftList() })
    expect(result.current.draftList.map(d => d.id)).toEqual(['ext'])
  })
  it('metadata error -> onError, draftList unchanged, no throw', async () => {
    const onError = vi.fn()
    const { result } = await renderReady({ onError })
    fake.state.metadataError = new Error('meta boom')
    await act(async () => { await result.current.refreshDraftList() })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'meta boom' }))
    expect(result.current.draftList).toEqual([])
  })
  it('silently no-ops when storage unavailable — no throw, no onError (Q6)', async () => {
    const onError = vi.fn(); fake.state.available = false
    const { result } = await renderReady({ onError })
    await act(async () => { await result.current.refreshDraftList() })
    expect(onError).not.toHaveBeenCalled()
    expect(fake.storage.getAllDraftMetadata).not.toHaveBeenCalled()
  })
})

// ── autosave (fake timers) ────────────────────────────────────────────────────
describe('autoSave interval', () => {
  it('triggerAutoSave alone saves nothing immediately (Q2)', async () => {
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000 })
    act(() => { result.current.triggerAutoSave(mkWf()) })
    await flush()
    expect(fake.storage.saveDraft).not.toHaveBeenCalled()
  })
  it('saves pending workflow every interval: exact count and content after 3 ticks', async () => {
    const onAutoSave = vi.fn()
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000, onAutoSave })
    act(() => { result.current.triggerAutoSave(mkWf({ name: '自动' })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(3)
    const d = fake.storage.saveDraft.mock.calls[2][0]
    expect(d.autoSaved).toBe(true); expect(d.name).toBe('自动'); expect(d.id).toBe('wf-1')
    expect(onAutoSave).toHaveBeenCalledTimes(3)
    expect(result.current.currentDraft?.id).toBe('wf-1')
    expect(result.current.lastSavedAt).toBeInstanceOf(Date)
  })
  it('does not fire before the first interval elapses', async () => {
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000 })
    act(() => { result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(999) })
    expect(fake.storage.saveDraft).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
  })
  it('no pending workflow -> tick is silent no-op (Q3)', async () => {
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 500 })
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(fake.storage.saveDraft).not.toHaveBeenCalled()
    expect(result.current.currentDraft).toBeNull()
  })
  it('latest triggerAutoSave wins (pending ref overwritten / merge across updates)', async () => {
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000 })
    act(() => { result.current.triggerAutoSave(mkWf({ name: 'first' })) })
    act(() => { result.current.triggerAutoSave(mkWf({ name: 'second', version: 7 })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
    expect(fake.storage.saveDraft.mock.calls[0][0].name).toBe('second')
    expect(fake.storage.saveDraft.mock.calls[0][0].version).toBe(7)
  })
  it('autosave fires onAutoSave but NOT onDraftChange (Q4)', async () => {
    const onAutoSave = vi.fn(), onDraftChange = vi.fn()
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000, onAutoSave, onDraftChange })
    act(() => { result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(onAutoSave).toHaveBeenCalledTimes(1)
    expect(onDraftChange).not.toHaveBeenCalled()
  })
  it('enableAutoSave=false disables interval entirely (no saves despite pending + long advance)', async () => {
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 100, enableAutoSave: false })
    act(() => { result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(fake.storage.saveDraft).not.toHaveBeenCalled()
  })
  it('manual saveDraft still works when enableAutoSave=false', async () => {
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000, enableAutoSave: false })
    await act(async () => { await result.current.saveDraft(mkWf()) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
    expect(result.current.currentDraft?.id).toBe('wf-1')
  })
  it('autoSaveInterval=0 does NOT disable — hook passes 0 to setInterval (Q1)', async () => {
    // A literal 0ms interval spins forever under sinon fake timers, so the
    // harness clamps ONLY the firing delay to 1000ms while recording the
    // delay the hook actually requested. Lock: 0 is NOT treated as disabled
    // (no falsy-interval guard in source; only enableAutoSave=false disables).
    const h = await renderReady({ autoSaveInterval: 0, enableAutoSave: false })
    vi.useFakeTimers()
    const realFakeSetInterval = globalThis.setInterval
    const delays: any[] = []
    globalThis.setInterval = ((fn: any, d?: any, ...rest: any[]) => {
      delays.push(d)
      return realFakeSetInterval(fn, d === 0 ? 1000 : d, ...rest)
    }) as any
    act(() => { h.rerender({ opts: { autoSaveInterval: 0 } }) })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    globalThis.setInterval = realFakeSetInterval
    expect(delays).toContain(0)
    act(() => { h.result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
    expect(fake.storage.saveDraft.mock.calls[0][0].autoSaved).toBe(true)
  })
  it('default interval is 30000ms', async () => {
    const { result } = await renderReadyFakeTimers()
    act(() => { result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(29999) })
    expect(fake.storage.saveDraft).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
  })
  it('unavailable storage -> autosave effect never subscribes (no saves)', async () => {
    fake.state.available = false
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000 })
    act(() => { result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(fake.storage.saveDraft).not.toHaveBeenCalled()
  })
  it('autosave storage error -> onError fired, isSaving reset, ticking continues next interval', async () => {
    const onError = vi.fn()
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000, onError })
    act(() => { result.current.triggerAutoSave(mkWf()) })
    fake.state.saveError = new Error('auto quota')
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'auto quota' }))
    expect(result.current.isSaving).toBe(false)
    fake.state.saveError = null
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(2)
    expect(result.current.currentDraft?.id).toBe('wf-1')
  })
  it('unmount clears interval: no saves after unmount', async () => {
    const { result, unmount } = await renderReadyFakeTimers({ autoSaveInterval: 1000 })
    act(() => { result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
    unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
  })
  it('changing autoSaveInterval resubscribes: old cadence stops, new cadence applies', async () => {
    const opts1: UseWorkflowDraftOptions = { autoSaveInterval: 1000 }
    const h = await renderReadyFakeTimers(opts1)
    act(() => { h.result.current.triggerAutoSave(mkWf()) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
    h.rerender({ opts: { autoSaveInterval: 5000 } })
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1) // old 1000 cadence gone
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(2) // new 5000 cadence fires
  })
  it('toggling enableAutoSave true->false stops saves; false->true resumes', async () => {
    const h = await renderReadyFakeTimers({ autoSaveInterval: 1000, enableAutoSave: true })
    act(() => { h.result.current.triggerAutoSave(mkWf()) })
    h.rerender({ opts: { autoSaveInterval: 1000, enableAutoSave: false } })
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(fake.storage.saveDraft).not.toHaveBeenCalled()
    h.rerender({ opts: { autoSaveInterval: 1000, enableAutoSave: true } })
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(fake.storage.saveDraft).toHaveBeenCalledTimes(1)
  })
  it('pending workflow survives across ticks (same content saved repeatedly until replaced)', async () => {
    const { result } = await renderReadyFakeTimers({ autoSaveInterval: 1000 })
    act(() => { result.current.triggerAutoSave(mkWf({ name: 'sticky' })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(fake.storage.saveDraft.mock.calls.map(c => c[0].name)).toEqual(['sticky', 'sticky'])
  })
})
