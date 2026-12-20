/**
 * T698 supplementary coverage for undo-redo (manager + middleware + index helpers)
 * Real production implementations only; no mocking of code under test.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { create } from 'zustand'
import {
  useUndoRedoManager,
  createHistoryEntry,
  pushOperation,
  executeOperation,
} from '../manager'
import { undoRedo } from '../middleware'

const st = () => useUndoRedoManager.getState()
const entry = (
  type = 'update',
  desc = 'op',
  undo?: () => void,
  redo?: () => void,
  data?: unknown
) => createHistoryEntry(type, desc, undo, redo, data)

beforeEach(() => {
  st().clear()
  localStorage.clear()
})
afterEach(() => vi.restoreAllMocks())

describe('manager extra', () => {
  it('executeOperation executes, registers undo/redo with result', () => {
    let val = 0
    const undoFn = vi.fn((r: number) => { val -= r })
    const result = executeOperation('add', 'add 5', () => { val += 5; return 5 }, undoFn)
    expect(result).toBe(5); expect(val).toBe(5)
    expect(st().history).toHaveLength(1)
    st().undo(); expect(undoFn).toHaveBeenCalledWith(5); expect(val).toBe(0)
    st().redo(); expect(val).toBe(5) // redo re-executes
  })

  it('executeOperation propagates execute error and does not push', () => {
    expect(() => executeOperation('boom', 'x', () => { throw new Error('fail') }, () => {})).toThrow('fail')
    expect(st().history).toHaveLength(0)
  })

  it('undo on empty and redo at end are no-ops', () => {
    st().undo(); expect(st().currentIndex).toBe(-1)
    st().push(entry()); st().redo()
    expect(st().currentIndex).toBe(0); expect(st().canRedo).toBe(false)
  })

  it('undo/redo entries without callbacks do not throw', () => {
    st().push(entry('a', 'no-cb'))
    expect(() => st().undo()).not.toThrow()
    expect(st().currentIndex).toBe(-1); expect(st().canRedo).toBe(true)
    expect(() => st().redo()).not.toThrow()
    expect(st().currentIndex).toBe(0)
  })

  it('pushBatch default description and group stats/totalOperations by type+user', () => {
    const a: any = entry('create', 'c1'); a.userId = 'u1'
    const b: any = entry('delete', 'd1'); b.userId = 'u1'
    const c: any = entry('create', 'c2'); c.userId = 'u2'
    st().pushBatch([a, b, c])
    const s = st()
    expect(s.history[0].type).toBe('group')
    expect(s.history[0].description).toBe('Group of 3 operations')
    expect(s.totalOperations).toBe(3)
    expect(s.operationsByType).toEqual({ create: 2, delete: 1 })
    expect(s.operationsByUser).toEqual({ u1: 2, u2: 1 })
  })

  it('push increments totalOperations and per-user stats only when userId present', () => {
    const a: any = entry('update', '1'); a.userId = 'alice'
    st().push(a); st().push(entry('update', '2'))
    expect(st().totalOperations).toBe(2)
    expect(st().operationsByUser).toEqual({ alice: 1 })
    expect(st().operationsByType).toEqual({ update: 2 })
  })

  it('clear resets grouping, groupStack, maxHistorySize and stats', () => {
    st().setMaxHistorySize(3); st().startGroup(); st().push(entry())
    expect(st().isGrouping).toBe(true)
    st().clear()
    const s = st()
    expect(s.isGrouping).toBe(false); expect(s.groupStack).toEqual([])
    expect(s.maxHistorySize).toBe(100); expect(s.totalOperations).toBe(0)
    expect(s.operationsByType).toEqual({}); expect(s.pastStatesCount).toBe(0)
  })

  it('endGroup with entries creates one group and clears grouping flags', () => {
    st().startGroup(); st().push(entry('a', '1')); st().push(entry('b', '2'))
    // grouping pushes do not touch main history/stats yet
    expect(st().history).toHaveLength(0); expect(st().totalOperations).toBe(0)
    st().endGroup('my group')
    const s = st()
    expect(s.isGrouping).toBe(false); expect(s.groupStack).toEqual([])
    expect(s.history).toHaveLength(1); expect(s.history[0].description).toBe('my group')
    expect((s.history[0].data as any).entries).toHaveLength(2)
    expect(s.totalOperations).toBe(2)
  })

  it('startGroup resets a previous unfinished groupStack', () => {
    st().startGroup(); st().push(entry()); st().push(entry())
    st().startGroup()
    expect(st().groupStack).toEqual([]); expect(st().isGrouping).toBe(true)
    st().push(entry()); st().endGroup('g')
    expect((st().history[0].data as any).entries).toHaveLength(1)
  })

  it('endGroup when not grouping / empty only clears flag, no history', () => {
    st().endGroup('noop')
    expect(st().history).toHaveLength(0); expect(st().isGrouping).toBe(false)
  })

  it('skipNext only warns (documented placeholder) and does not change history', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    st().push(entry()); st().skipNext()
    expect(warn).toHaveBeenCalled(); expect(st().history).toHaveLength(1)
  })

  it('getHistory / getCurrentEntry reflect index across undo/redo', () => {
    const e1 = entry('a', '1'); const e2 = entry('b', '2')
    st().push(e1); st().push(e2)
    expect(st().getHistory()).toHaveLength(2)
    expect(st().getCurrentEntry()?.id).toBe(e2.id)
    st().undo(); expect(st().getCurrentEntry()?.id).toBe(e1.id)
    st().undo(); expect(st().getCurrentEntry()).toBeNull()
    st().redo(); expect(st().getCurrentEntry()?.id).toBe(e1.id)
  })

  it('derived counts past/future stay consistent through undo/redo/push-branch', () => {
    st().push(entry()); st().push(entry()); st().push(entry())
    let s = st(); expect(s.pastStatesCount).toBe(2); expect(s.futureStatesCount).toBe(0)
    s.undo(); s = st(); expect(s.pastStatesCount).toBe(1); expect(s.futureStatesCount).toBe(1)
    s.undo(); s = st(); expect(s.pastStatesCount).toBe(0); expect(s.futureStatesCount).toBe(2); expect(s.canUndo).toBe(true); expect(s.canRedo).toBe(true) // idx0 still undoable (undoes entry0 itself)
    s.undo(); s = st(); expect(s.currentIndex).toBe(-1); expect(s.canUndo).toBe(false); expect(s.futureStatesCount).toBe(3)
    s.redo(); s = st(); expect(s.currentIndex).toBe(0)
    s.redo(); s = st(); expect(s.pastStatesCount).toBe(1); expect(s.futureStatesCount).toBe(1)
    s.push(entry()); s = st(); expect(s.futureStatesCount).toBe(0); expect(s.canRedo).toBe(false)
  })

  it('setMaxHistorySize keeps newest entries and fixes index/counts', () => {
    const es = [entry('a', '1'), entry('a', '2'), entry('a', '3'), entry('a', '4')]
    es.forEach(e => st().push(e))
    st().setMaxHistorySize(2)
    const s = st()
    expect(s.history.map(e => e.id)).toEqual([es[2].id, es[3].id])
    expect(s.currentIndex).toBe(1); expect(s.pastStatesCount).toBe(1); expect(s.canUndo).toBe(true)
  })

  it('setMaxHistorySize larger than history and zero', () => {
    st().push(entry()); st().setMaxHistorySize(50)
    expect(st().history).toHaveLength(1); expect(st().maxHistorySize).toBe(50)
    st().setMaxHistorySize(0)
    const s = st(); expect(s.history).toHaveLength(0); expect(s.currentIndex).toBe(-1); expect(s.canUndo).toBe(false)
  })

  it('statistics oldest/newest from explicit timestamps and per-user', () => {
    const t1 = new Date('2024-01-01T00:00:00Z'); const t2 = new Date('2024-06-01T00:00:00Z')
    st().push({ id: '1', type: 'create', description: 'a', timestamp: t1, userId: 'u' } as any)
    st().push({ id: '2', type: 'create', description: 'b', timestamp: t2 } as any)
    const stats = st().getStatistics()
    expect(stats.oldestEntry).toEqual(t1); expect(stats.newestEntry).toEqual(t2)
    expect(stats.operationsByUser).toEqual({ u: 1 }); expect(stats.totalGroups).toBe(0)
  })

  it('createHistoryEntry: unique ids, data passthrough, timestamp near now', () => {
    const before = Date.now()
    const a = entry('t', 'd', undefined, undefined, { x: 1 } as any)
    const b = entry('t', 'd')
    expect(a.id).not.toBe(b.id)
    expect((a.data as any).x).toBe(1); expect(b.data).toBeUndefined()
    expect(a.timestamp.getTime()).toBeGreaterThanOrEqual(before)
    expect(a.timestamp.getTime()).toBeLessThanOrEqual(Date.now())
  })

  it('pushOperation undo/redo callbacks actually mutate external state', () => {
    let v = 10
    pushOperation('set', 'to 20', () => { v = 10 }, () => { v = 20 })
    st().undo(); expect(v).toBe(10)
    st().redo(); expect(v).toBe(20)
  })

  it('export empty history and import empty entries', () => {
    const data = JSON.parse(st().export())
    expect(data.entries).toEqual([]); expect(data.version).toBe('1.0.0')
    const r = st().import(JSON.stringify({ entries: [], exportedAt: new Date(), version: '1.0.0' }))
    expect(r).toEqual({ success: true, imported: 0 })
    expect(st().currentIndex).toBe(-1); expect(st().canUndo).toBe(false)
  })

  it('import round-trip preserves ids/types, resets stats, replaces existing', () => {
    const a: any = entry('create', 'keep'); a.userId = 'bob'
    st().push(a)
    const json = st().export()
    st().push(entry('delete', 'extra'))
    expect(st().history).toHaveLength(2)
    const r = st().import(json)
    expect(r.success).toBe(true); expect(r.imported).toBe(1)
    const s = st()
    expect(s.history).toHaveLength(1); expect(s.history[0].id).toBe(a.id); expect(s.history[0].type).toBe('create')
    expect(s.operationsByUser).toEqual({ bob: 1 }); expect(s.totalOperations).toBe(1)
    expect(s.canUndo).toBe(true); expect(s.canRedo).toBe(false); expect(s.currentIndex).toBe(0)
  })

  it('import rejects null/missing entries and leaves state unchanged', () => {
    st().push(entry())
    for (const bad of ['{}', '{"entries":null}', '{"entries":123}', 'null', '[]']) {
      const r = st().import(bad)
      expect(r.success).toBe(false)
    }
    expect(st().history).toHaveLength(1)
  })

  it('push trims to maxHistorySize keeping newest (via setMaxHistorySize small)', () => {
    st().setMaxHistorySize(3)
    const ids: string[] = []
    for (let i = 0; i < 6; i++) { const e = entry('u', `op${i}`); ids.push(e.id); st().push(e) }
    expect(st().history.map(e => e.id)).toEqual(ids.slice(-3))
    expect(st().history.map(e => e.description)).toEqual(['op3', 'op4', 'op5'])
  })

  it('pushBatch after undo discards future branch', () => {
    st().push(entry('a', '1')); st().push(entry('a', '2')); st().undo()
    expect(st().futureStatesCount).toBe(1)
    st().pushBatch([entry('a', '3')], 'branch')
    const s = st()
    expect(s.futureStatesCount).toBe(0); expect(s.history).toHaveLength(2)
    expect(s.history[1].type).toBe('group')
  })
})

// ---------- middleware extra ----------
function counterStore(config?: any) {
  const useStore = create<any>()(
    undoRedo((set: any, get: any) => ({
      count: 0,
      label: 'init',
      inc: () => set((s: any) => ({ count: s.count + 1 })),
      setLabel: (v: string) => set({ label: v }),
      setSame: () => set((s: any) => ({ count: s.count })),
      setCount: (n: number) => set({ count: n }),
    }), config)
  )
  return useStore
}
const gs = (u: any) => u.getState()

describe('middleware extra', () => {
  it('undo/redo on empty history are no-ops preserving state', () => {
    const u = counterStore()
    gs(u).undo(); gs(u).redo()
    expect(gs(u).count).toBe(0); expect(gs(u).pastStatesCount).toBe(0); expect(gs(u).futureStatesCount).toBe(0)
  })

  it('no-change set does not create history entry', () => {
    const u = counterStore()
    gs(u).setSame()
    expect(gs(u).pastStatesCount).toBe(0); expect(gs(u).canUndo).toBe(false)
    gs(u).inc(); gs(u).setSame()
    expect(gs(u).pastStatesCount).toBe(1)
  })

  it('double undo then double redo round-trips counts and values', () => {
    const u = counterStore()
    gs(u).inc(); gs(u).inc(); gs(u).inc()
    gs(u).undo(); gs(u).undo()
    expect(gs(u).count).toBe(1); expect(gs(u).pastStatesCount).toBe(1); expect(gs(u).futureStatesCount).toBe(2)
    gs(u).redo(); gs(u).redo()
    expect(gs(u).count).toBe(3); expect(gs(u).pastStatesCount).toBe(3); expect(gs(u).futureStatesCount).toBe(0)
    gs(u).redo(); expect(gs(u).count).toBe(3) // redo at end no-op
  })

  it('clearHistory keeps present value, blocks undo, next change starts fresh', () => {
    const u = counterStore()
    gs(u).inc(); gs(u).inc(); gs(u).clearHistory()
    expect(gs(u).count).toBe(2); expect(gs(u).canUndo).toBe(false); expect(gs(u).canRedo).toBe(false)
    gs(u).undo(); expect(gs(u).count).toBe(2)
    gs(u).inc(); expect(gs(u).pastStatesCount).toBe(1)
    gs(u).undo(); expect(gs(u).count).toBe(2)
  })

  it('skipNextHistoryPush is consumed once; following change is recorded', () => {
    const u = counterStore()
    gs(u).skipNextHistoryPush(); gs(u).inc()
    expect(gs(u).count).toBe(1); expect(gs(u).pastStatesCount).toBe(0)
    gs(u).inc(); expect(gs(u).pastStatesCount).toBe(1)
    gs(u).undo(); expect(gs(u).count).toBe(1) // past held count=1 state
  })

  it('getHistorySnapshot returns copies; mutating them does not affect store', () => {
    const u = counterStore(); gs(u).inc()
    const snap = gs(u).getHistorySnapshot()
    expect(snap.past).toHaveLength(1); expect(snap.present.count).toBe(1)
    snap.past.push({ count: 999 } as any); snap.present.count = 999
    expect(gs(u).pastStatesCount).toBe(1); expect(gs(u).count).toBe(1)
    gs(u).undo(); expect(gs(u).count).toBe(0)
  })

  it('exportHistory after undo includes future and parseable exportedAt', () => {
    const u = counterStore(); gs(u).inc(); gs(u).inc(); gs(u).undo()
    const data = JSON.parse(gs(u).exportHistory())
    expect(data.past).toHaveLength(1); expect(data.future).toHaveLength(1)
    expect(Number.isNaN(Date.parse(data.exportedAt))).toBe(false)
    expect(data.present.count).toBe(1)
  })

  it('importHistory rejects malformed shapes and leaves state unchanged', () => {
    const u = counterStore(); gs(u).inc()
    for (const bad of ['{}', '{"past":[],"future":[]}', '{"past":"x","future":[],"present":{"count":9}}', '{"past":[],"future":[],"present":null}']) {
      const r = gs(u).importHistory(bad)
      expect(r.success).toBe(false)
    }
    expect(gs(u).count).toBe(1)
  })

  it('importHistory with future enables redo after import', () => {
    const a = counterStore(); gs(a).inc(); gs(a).inc(); gs(a).undo()
    const json = gs(a).exportHistory()
    const b = counterStore()
    expect(gs(b).importHistory(json).success).toBe(true)
    expect(gs(b).count).toBe(1); expect(gs(b).canRedo).toBe(true); expect(gs(b).futureStatesCount).toBe(1)
    gs(b).redo(); expect(gs(b).count).toBe(2)
    gs(b).undo(); gs(b).undo(); expect(gs(b).count).toBe(0)
  })

  it('maxHistorySize trimming: oldest states unreachable after many undos', () => {
    const u = counterStore({ maxHistorySize: 2 })
    for (let i = 0; i < 5; i++) gs(u).inc()
    expect(gs(u).pastStatesCount).toBe(2)
    gs(u).undo(); gs(u).undo()
    expect(gs(u).count).toBe(3)
    gs(u).undo(); expect(gs(u).count).toBe(3) // no more past
  })

  it('shouldRecordAction=false for all: state changes but no history', () => {
    const u = counterStore({ shouldRecordAction: () => false })
    gs(u).inc(); gs(u).inc()
    expect(gs(u).count).toBe(2); expect(gs(u).pastStatesCount).toBe(0); expect(gs(u).canUndo).toBe(false)
  })

  it('shouldRecordAction receives synthetic unknown type for function updaters', () => {
    const seen: string[] = []
    const u = counterStore({ shouldRecordAction: (a: any) => { seen.push(a.type); return true } })
    gs(u).inc(); gs(u).setLabel('x')
    expect(seen).toContain('unknown')
    expect(gs(u).pastStatesCount).toBe(2)
  })

  it('custom getActionType drives excludeActionTypes', () => {
    const u = counterStore({
      getActionType: (a: any) => a.kind ?? 'unknown',
      excludeActionTypes: ['temp'],
    })
    // use raw setCount-like via store creator not available; use inc (unknown, recorded) only
    gs(u).inc(); expect(gs(u).pastStatesCount).toBe(1)
    // directly exercise through a custom store below
    const u2 = create<any>()(undoRedo((set: any, get: any) => ({
      n: 0,
      temp: () => set({ type: 'TEMP', n: get().n + 1 }),
      real: () => set({ type: 'REAL', n: get().n + 1 }),
    }), { getActionType: (a: any) => String(a.type).toLowerCase(), excludeActionTypes: ['temp'] }))
    gs(u2).temp(); expect(gs(u2).n).toBe(1); expect(gs(u2).pastStatesCount).toBe(0)
    gs(u2).real(); expect(gs(u2).n).toBe(2); expect(gs(u2).pastStatesCount).toBe(1)
  })

  it('persistence enabled writes to localStorage and new store restores present+history', () => {
    const key = 't698-persist-key'
    const u = counterStore({ enablePersistence: true, persistenceKey: key })
    gs(u).inc(); gs(u).inc()
    const raw = localStorage.getItem(key)
    expect(raw).toBeTruthy()
    const saved = JSON.parse(raw!)
    expect(saved.present.count).toBe(2); expect(saved.past).toHaveLength(2)
    const u2 = counterStore({ enablePersistence: true, persistenceKey: key })
    expect(gs(u2).count).toBe(2); expect(gs(u2).canUndo).toBe(true); expect(gs(u2).pastStatesCount).toBe(2)
    gs(u2).undo(); expect(gs(u2).count).toBe(1)
  })

  it('persistence disabled (default) does not write localStorage', () => {
    const u = counterStore(); gs(u).inc()
    expect(localStorage.getItem('undo-redo-history')).toBeNull()
  })

  it('persistence corrupted saved JSON falls back to initial state and logs error', () => {
    localStorage.setItem('t698-bad', '{not json')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const u = counterStore({ enablePersistence: true, persistenceKey: 't698-bad' })
    expect(gs(u).count).toBe(0); expect(err).toHaveBeenCalled()
    gs(u).inc(); expect(gs(u).count).toBe(1)
  })

  it('string/boolean-ish fields undo correctly', () => {
    const u = counterStore()
    gs(u).setLabel('hello'); gs(u).setLabel('world')
    expect(gs(u).label).toBe('world')
    gs(u).undo(); expect(gs(u).label).toBe('hello')
    gs(u).undo(); expect(gs(u).label).toBe('init')
    gs(u).redo(); expect(gs(u).label).toBe('hello')
  })

  it('independent stores do not share persisted history when keys differ', () => {
    const a = counterStore({ enablePersistence: true, persistenceKey: 't698-a' })
    gs(a).inc(); gs(a).inc()
    const b = counterStore({ enablePersistence: true, persistenceKey: 't698-b' })
    expect(gs(b).count).toBe(0); expect(gs(b).pastStatesCount).toBe(0)
  })
})
