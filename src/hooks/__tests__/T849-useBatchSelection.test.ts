/**
 * @vitest-environment jsdom
 * T849 — useBatchSelection uncovered surfaces.
 * Existing src/hooks/useBatchSelection.test.ts covers basic init/select/toggle/
 * selectAll/shift/max/callback/batch-success. This file locks mode transitions,
 * indeterminate transitions, performBatchAction details, idempotency/no-notify
 * no-ops, ordering, and quirks (unknown ids accepted into selectedIds).
 */
import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { useBatchSelection } from '../useBatchSelection'

interface Item { id: string; name: string }
const items: Item[] = ['1','2','3','4','5'].map(id => ({ id, name: `Item ${id}` }))
const getItemId = (i: Item) => i.id
const shift = () => new MouseEvent('click', { shiftKey: true }) as unknown as React.MouseEvent
const setup = (opts: Partial<Parameters<typeof useBatchSelection<Item>>[0]> = {}) =>
  renderHook(() => useBatchSelection<Item>({ items, getItemId, ...opts }))

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

describe('selection-mode transitions (T849)', () => {
  it('enterSelectionMode does not clear or notify existing selection', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => result.current.selectItem('1'))
    on.mockClear()
    act(() => result.current.enterSelectionMode())
    expect(result.current.isSelectionMode).toBe(true)
    expect(result.current.selectedIds.has('1')).toBe(true)
    expect(on).not.toHaveBeenCalled()
  })
  it('enterSelectionMode twice is idempotent', () => {
    const { result } = setup()
    act(() => { result.current.enterSelectionMode(); result.current.enterSelectionMode() })
    expect(result.current.isSelectionMode).toBe(true)
  })
  it('toggleSelectionMode ON does not notify and preserves selection', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => result.current.selectItem('2')); on.mockClear()
    act(() => result.current.toggleSelectionMode())
    expect(result.current.isSelectionMode).toBe(true)
    expect(result.current.selectedIds.has('2')).toBe(true)
    expect(on).not.toHaveBeenCalled()
  })
  it('toggleSelectionMode OFF clears selection and notifies once with empty Set', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => { result.current.enterSelectionMode(); result.current.selectItem('1'); result.current.selectItem('2') })
    on.mockClear()
    act(() => result.current.toggleSelectionMode())
    expect(result.current.isSelectionMode).toBe(false)
    expect(result.current.selectedIds.size).toBe(0)
    expect(on).toHaveBeenCalledTimes(1); expect(on).toHaveBeenCalledWith(new Set())
  })
  it('exitSelectionMode when already exited still clears and notifies empty', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => result.current.selectItem('1')); on.mockClear()
    act(() => { result.current.exitSelectionMode(); result.current.exitSelectionMode() })
    expect(result.current.isSelectionMode).toBe(false)
    expect(result.current.selectedIds.size).toBe(0)
    expect(on).toHaveBeenCalledTimes(2)
    expect(on).toHaveBeenLastCalledWith(new Set())
  })
  it('exitSelectionMode resets shift-range anchor (next shift-click is plain toggle)', () => {
    const { result } = setup()
    act(() => { result.current.enterSelectionMode(); result.current.selectItem('1') })
    act(() => result.current.exitSelectionMode())
    act(() => result.current.toggleItem('3', shift()))
    expect([...result.current.selectedIds]).toEqual(['3'])
  })
  it('clearSelection exits selection mode as well as clearing', () => {
    const { result } = setup()
    act(() => { result.current.enterSelectionMode(); result.current.selectAll() })
    act(() => result.current.clearSelection())
    expect(result.current.isSelectionMode).toBe(false)
    expect(result.current.selectionCount).toBe(0)
    expect(result.current.isIndeterminate).toBe(false)
  })
  it('selection operations work outside selection mode (no gating)', () => {
    const { result } = setup()
    expect(result.current.isSelectionMode).toBe(false)
    act(() => result.current.selectItem('1'))
    expect(result.current.selectedIds.has('1')).toBe(true)
    expect(result.current.isSelectionMode).toBe(false)
  })
})

describe('indeterminate / all-selected transitions (T849)', () => {
  it('indeterminate follows 0 -> partial -> all -> partial -> 0', () => {
    const { result } = setup()
    expect(result.current.isIndeterminate).toBe(false)
    act(() => result.current.selectItem('1'))
    expect(result.current.isIndeterminate).toBe(true); expect(result.current.isAllSelected).toBe(false)
    act(() => result.current.selectAll())
    expect(result.current.isIndeterminate).toBe(false); expect(result.current.isAllSelected).toBe(true)
    act(() => result.current.deselectItem('3'))
    expect(result.current.isIndeterminate).toBe(true); expect(result.current.isAllSelected).toBe(false)
    act(() => result.current.deselectAll())
    expect(result.current.isIndeterminate).toBe(false)
  })
  it('single-item list: selecting it is all-selected, never indeterminate', () => {
    const { result } = renderHook(() => useBatchSelection<Item>({ items: [items[0]], getItemId }))
    act(() => result.current.selectItem('1'))
    expect(result.current.isAllSelected).toBe(true); expect(result.current.isIndeterminate).toBe(false)
  })
  it('empty list: selectAll/toggleSelectAll keep isAllSelected false (length>0 guard)', () => {
    const { result } = renderHook(() => useBatchSelection<Item>({ items: [], getItemId }))
    act(() => result.current.toggleSelectAll())
    expect(result.current.isAllSelected).toBe(false); expect(result.current.isIndeterminate).toBe(false)
    expect(result.current.selectionCount).toBe(0)
  })
  it('toggleSelectAll from partial state selects all (not clear)', () => {
    const { result } = setup()
    act(() => result.current.selectItem('1'))
    act(() => result.current.toggleSelectAll())
    expect(result.current.isAllSelected).toBe(true); expect(result.current.selectionCount).toBe(5)
  })
  it('maxSelections caps selectAll below all-selected so indeterminate stays true', () => {
    const { result } = setup({ maxSelections: 2 })
    act(() => result.current.selectAll())
    expect(result.current.selectionCount).toBe(2)
    expect(result.current.isAllSelected).toBe(false); expect(result.current.isIndeterminate).toBe(true)
  })
  it('selectionCount mirrors selectedIds.size through mixed ops', () => {
    const { result } = setup()
    act(() => { result.current.selectItem('1'); result.current.selectItem('2'); result.current.toggleItem('2') })
    expect(result.current.selectionCount).toBe(1)
    expect(result.current.selectionCount).toBe(result.current.selectedIds.size)
  })
})

describe('idempotency & no-notify no-ops (T849)', () => {
  it('re-selecting an already selected id does not notify and keeps Set identity', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => result.current.selectItem('1'))
    const before = result.current.selectedIds; on.mockClear()
    act(() => result.current.selectItem('1'))
    expect(result.current.selectedIds).toBe(before); expect(on).not.toHaveBeenCalled()
  })
  it('deselecting an unselected id does not notify and keeps Set identity', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => result.current.selectItem('1'))
    const before = result.current.selectedIds; on.mockClear()
    act(() => result.current.deselectItem('2'))
    expect(result.current.selectedIds).toBe(before); expect(on).not.toHaveBeenCalled()
  })
  it('toggle beyond maxSelections: state unchanged but toggleItem still notifies unchanged Set (quirk)', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on, maxSelections: 1 })
    act(() => result.current.selectItem('1')); on.mockClear()
    act(() => result.current.toggleItem('2'))
    expect(result.current.selectedIds.has('2')).toBe(false)
    expect(on).toHaveBeenCalledTimes(1); expect(on).toHaveBeenCalledWith(new Set(['1']))
  })
  it('selectItem beyond maxSelections is a true silent no-op (contrast toggleItem)', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on, maxSelections: 1 })
    act(() => result.current.selectItem('1')); on.mockClear()
    act(() => result.current.selectItem('2'))
    expect(result.current.selectedIds.has('2')).toBe(false); expect(on).not.toHaveBeenCalled()
  })
  it('deselectAll twice: second still notifies empty Set (not guarded)', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => { result.current.deselectAll(); result.current.deselectAll() })
    expect(on).toHaveBeenCalledTimes(2); expect(on).toHaveBeenLastCalledWith(new Set())
  })
  it('selectAll twice yields same ids, notifies each time (fresh Set)', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => result.current.selectAll()); const first = result.current.selectedIds
    act(() => result.current.selectAll())
    expect(result.current.selectedIds).toEqual(first); expect(result.current.selectedIds).not.toBe(first)
    expect(on).toHaveBeenCalledTimes(2)
  })
  it('clearSelection on empty selection still notifies and exits mode', () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    act(() => { result.current.enterSelectionMode(); result.current.clearSelection() })
    expect(on).toHaveBeenCalledWith(new Set()); expect(result.current.isSelectionMode).toBe(false)
  })
  it('toggleItem twice returns to empty and anchor cleared (shift then plain)', () => {
    const { result } = setup()
    act(() => result.current.toggleItem('2'))
    act(() => result.current.toggleItem('2'))
    expect(result.current.selectionCount).toBe(0)
    act(() => result.current.toggleItem('4', shift()))
    expect([...result.current.selectedIds]).toEqual(['4'])
  })
  it('each successful change produces a new Set (previous snapshot untouched)', () => {
    const { result } = setup()
    act(() => result.current.selectItem('1')); const snap = result.current.selectedIds
    act(() => result.current.selectItem('2'))
    expect(snap).toEqual(new Set(['1'])); expect(result.current.selectedIds).not.toBe(snap)
  })
})

describe('performBatchAction details (T849)', () => {
  it('passes selectedItems in items order, not selection order', async () => {
    const { result } = setup()
    act(() => { result.current.selectItem('3'); result.current.selectItem('1') })
    const action = vi.fn().mockResolvedValue(undefined)
    await act(async () => { await result.current.performBatchAction(action) })
    expect(action).toHaveBeenCalledWith([items[0], items[2]])
  })
  it('sync (non-promise) action is awaited and clears selection + exits mode', async () => {
    const { result } = setup()
    act(() => { result.current.enterSelectionMode(); result.current.selectItem('1') })
    const action = vi.fn()
    await act(async () => { await result.current.performBatchAction(action) })
    expect(action).toHaveBeenCalledTimes(1)
    expect(result.current.selectedIds.size).toBe(0); expect(result.current.isSelectionMode).toBe(false)
  })
  it('second performBatchAction after success is a no-op (selection cleared)', async () => {
    const { result } = setup()
    act(() => result.current.selectItem('1'))
    const action = vi.fn().mockResolvedValue(undefined)
    await act(async () => { await result.current.performBatchAction(action) })
    await act(async () => { await result.current.performBatchAction(action) })
    expect(action).toHaveBeenCalledTimes(1)
  })
  it('failure: rethrows, logs console.error, and RETAINS selection/mode', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = setup()
    act(() => { result.current.enterSelectionMode(); result.current.selectItem('1'); result.current.selectItem('2') })
    const action = vi.fn().mockRejectedValue(new Error('boom'))
    await expect(act(async () => { await result.current.performBatchAction(action) })).rejects.toThrow('boom')
    expect(errSpy).toHaveBeenCalledWith('Batch action failed:', expect.any(Error))
    expect(result.current.selectedIds.size).toBe(2); expect(result.current.isSelectionMode).toBe(true)
  })
  it('sync-throwing action also rethrows and retains selection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = setup()
    act(() => result.current.selectItem('1'))
    const action = vi.fn(() => { throw new Error('sync boom') })
    await expect(act(async () => { await result.current.performBatchAction(action) })).rejects.toThrow('sync boom')
    expect(result.current.selectedIds.has('1')).toBe(true)
  })
  it('empty selection: action never called, resolves undefined, no notify from action path', async () => {
    const on = vi.fn(); const { result } = setup({ onSelectionChange: on })
    const action = vi.fn().mockResolvedValue(undefined)
    await act(async () => { await expect(result.current.performBatchAction(action)).resolves.toBeUndefined() })
    expect(action).not.toHaveBeenCalled(); expect(on).not.toHaveBeenCalled()
  })
  it('retry after failure with succeeding action then clears', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = setup()
    act(() => result.current.selectItem('2'))
    const fail = vi.fn().mockRejectedValue(new Error('x'))
    await expect(act(async () => { await result.current.performBatchAction(fail) })).rejects.toThrow('x')
    const ok = vi.fn().mockResolvedValue(undefined)
    await act(async () => { await result.current.performBatchAction(ok) })
    expect(ok).toHaveBeenCalledWith([items[1]]); expect(result.current.selectionCount).toBe(0)
  })
})

describe('quirks & ordering (T849)', () => {
  it('unknown id via selectItem enters selectedIds/count but not selectedItems', () => {
    const { result } = setup()
    act(() => result.current.selectItem('ghost'))
    expect(result.current.selectedIds.has('ghost')).toBe(true)
    expect(result.current.selectionCount).toBe(1)
    expect(result.current.selectedItems).toEqual([])
    expect(result.current.isSelected('ghost')).toBe(true)
    expect(result.current.isIndeterminate).toBe(true)
  })
  it('unknown-only selection makes performBatchAction a no-op (selectedItems empty)', async () => {
    const { result } = setup()
    act(() => result.current.selectItem('ghost'))
    const action = vi.fn()
    await act(async () => { await result.current.performBatchAction(action) })
    expect(action).not.toHaveBeenCalled()
  })
  it('selectedItems follows items order regardless of click order', () => {
    const { result } = setup()
    act(() => { result.current.selectItem('5'); result.current.selectItem('2'); result.current.selectItem('4') })
    expect(result.current.selectedItems.map(i => i.id)).toEqual(['2','4','5'])
  })
  it('shift-click on the anchor itself falls through to plain toggle (deselects)', () => {
    const { result } = setup()
    act(() => result.current.selectItem('2'))
    act(() => result.current.toggleItem('2', shift()))
    expect(result.current.selectedIds.size).toBe(0)
  })
  it('shift range exceeding maxSelections adds nothing (all-or-nothing)', () => {
    const { result } = setup({ maxSelections: 2 })
    act(() => result.current.selectItem('1'))
    act(() => result.current.toggleItem('4', shift()))
    expect([...result.current.selectedIds]).toEqual(['1'])
  })
  it('shrinking items: stale ids stay in selectedIds but drop from selectedItems', () => {
    const { result, rerender } = renderHook(
      ({ list }: { list: Item[] }) => useBatchSelection<Item>({ items: list, getItemId }),
      { initialProps: { list: items } })
    act(() => { result.current.selectItem('1'); result.current.selectItem('5') })
    rerender({ list: items.slice(0, 2) })
    expect(result.current.selectedItems.map(i => i.id)).toEqual(['1'])
    expect(result.current.selectedIds.has('5')).toBe(true)
    expect(result.current.selectionCount).toBe(2)
  })
})
