/**
 * @fileoverview T782 — UndoRedo 本体专属覆盖（不测 HistoryViewer，见 T780/T721）
 * 真实源码核查：UndoRedo.tsx 无 keydown 监听、无 maxHistory/clear 逻辑；
 * enableShortcuts/undoShortcut/redoShortcut 仅为 props（本树未接线），
 * 栈真值由 useUndoRedo() 提供，本文件 mock 该 store 并断言组件的派生计数/禁用/派发顺序。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'

const { mockStore } = vi.hoisted(() => ({ mockStore: { state: {
  undo: vi.fn(), redo: vi.fn(), canUndo: false, canRedo: false,
  history: [] as Array<Record<string, unknown>>, currentIndex: -1,
}}}))
vi.mock('@/lib/undo-redo', () => ({ useUndoRedo: () => mockStore.state }))
import { UndoRedo } from '@/components/undo-redo/UndoRedo'

function hist(n: number) { return Array.from({ length: n }, (_, i) => ({ id: `e${i}`, type: 'update', description: `d${i}` })) }
function set(p: Partial<typeof mockStore.state>) { Object.assign(mockStore.state, p) }
beforeEach(() => { mockStore.state.undo = vi.fn(); mockStore.state.redo = vi.fn(); mockStore.state.canUndo = false; mockStore.state.canRedo = false; mockStore.state.history = []; mockStore.state.currentIndex = -1 })
const btns = (c: HTMLElement) => Array.from(c.querySelectorAll('button')) as HTMLButtonElement[]
const badges = (c: HTMLElement) => Array.from(c.querySelectorAll('span.absolute')).map(s => s.textContent)

describe('T782 UndoRedo', () => {
  it('空历史：两按钮禁用、无徽标', () => { const { container } = render(<UndoRedo />); expect(btns(container).map(b => b.disabled)).toEqual([true, true]); expect(badges(container)).toEqual([]) })
  it('仅 canUndo：撤销可用、重做禁用', () => { set({ canUndo: true, history: hist(1), currentIndex: 0 }); const { container } = render(<UndoRedo />); expect(btns(container).map(b => b.disabled)).toEqual([false, true]) })
  it('仅 canRedo：重做可用、撤销禁用（边界互斥）', () => { set({ canRedo: true, history: hist(2), currentIndex: -1 }); const { container } = render(<UndoRedo />); expect(btns(container).map(b => b.disabled)).toEqual([true, false]) })
  it('点击撤销只调 undo 一次、不调 redo', () => { set({ canUndo: true, history: hist(1), currentIndex: 0 }); const { container } = render(<UndoRedo />); fireEvent.click(btns(container)[0]); expect(mockStore.state.undo).toHaveBeenCalledTimes(1); expect(mockStore.state.redo).not.toHaveBeenCalled() })
  it('点击重做只调 redo 一次、不调 undo', () => { set({ canRedo: true, history: hist(2), currentIndex: 0 }); const { container } = render(<UndoRedo />); fireEvent.click(btns(container)[1]); expect(mockStore.state.redo).toHaveBeenCalledTimes(1); expect(mockStore.state.undo).not.toHaveBeenCalled() })
  it('派发顺序序列：undo,undo,redo,undo 精确记录', () => { const seq: string[] = []; mockStore.state.undo = vi.fn(() => seq.push('undo')); mockStore.state.redo = vi.fn(() => seq.push('redo')); set({ canUndo: true, canRedo: true, history: hist(5), currentIndex: 2 }); const { container } = render(<UndoRedo />); const [u, r] = btns(container); fireEvent.click(u); fireEvent.click(u); fireEvent.click(r); fireEvent.click(u); expect(seq).toEqual(['undo', 'undo', 'redo', 'undo']) })
  it('徽标派生：past=currentIndex+1、future=len-currentIndex-1（5条/idx2 → [3,2]）', () => { set({ canUndo: true, canRedo: true, history: hist(5), currentIndex: 2 }); const { container } = render(<UndoRedo />); expect(badges(container)).toEqual(['3', '2']) })
  it('边界 idx=-1（全始）：redo 徽标=全长 3，undo 无徽标', () => { set({ canRedo: true, history: hist(3), currentIndex: -1 }); const { container } = render(<UndoRedo />); expect(badges(container)).toEqual(['3']) })
  it('边界 idx=len-1（全末）：undo 徽标=全长 4，redo 无徽标', () => { set({ canUndo: true, history: hist(4), currentIndex: 3 }); const { container } = render(<UndoRedo />); expect(badges(container)).toEqual(['4']) })
  it('showCount=false 两徽标皆隐', () => { set({ canUndo: true, canRedo: true, history: hist(3), currentIndex: 1 }); const { container } = render(<UndoRedo showCount={false} />); expect(badges(container)).toEqual([]) })
  it('canUndo=false 时即便 past>0 也不显示撤销徽标（门控于 canUndo）', () => { set({ canRedo: true, history: hist(3), currentIndex: 1 }); const { container } = render(<UndoRedo />); expect(badges(container)).toEqual(['1']); expect(btns(container)[0].textContent).toBe('') })
  it('快捷键（真实源码未接线）：Ctrl+Z/Cmd+Shift+Z/Ctrl+Y 均不触发 undo/redo', () => { set({ canUndo: true, canRedo: true, history: hist(2), currentIndex: 0 }); render(<UndoRedo />); fireEvent.keyDown(document, { key: 'z', ctrlKey: true }); fireEvent.keyDown(window, { key: 'Z', metaKey: true, shiftKey: true }); fireEvent.keyDown(document, { key: 'y', ctrlKey: true }); expect(mockStore.state.undo).not.toHaveBeenCalled(); expect(mockStore.state.redo).not.toHaveBeenCalled() })
  it('enableShortcuts=false 渲染不变且键盘仍不触发（该 prop 未接线）', () => { set({ canUndo: true, history: hist(1), currentIndex: 0 }); const { container } = render(<UndoRedo enableShortcuts={false} />); fireEvent.keyDown(document, { key: 'z', ctrlKey: true }); expect(mockStore.state.undo).not.toHaveBeenCalled(); expect(btns(container)).toHaveLength(2) })
  it('卸载清理：unmount 后键盘事件仍不触发（无残留监听）', () => { set({ canUndo: true, canRedo: true, history: hist(2), currentIndex: 0 }); const { unmount } = render(<UndoRedo />); unmount(); fireEvent.keyDown(document, { key: 'z', ctrlKey: true }); fireEvent.keyDown(window, { key: 'y', ctrlKey: true }); expect(mockStore.state.undo).not.toHaveBeenCalled(); expect(mockStore.state.redo).not.toHaveBeenCalled() })
  it('大历史不截断：100 条 idx99 徽标=100（组件无 maxHistory）', () => { set({ canUndo: true, history: hist(100), currentIndex: 99 }); const { container } = render(<UndoRedo />); expect(badges(container)).toEqual(['100']) })
  it('禁用按钮点击不派发（disabled 语义）', () => { const { container } = render(<UndoRedo />); fireEvent.click(btns(container)[0]); fireEvent.click(btns(container)[1]); expect(mockStore.state.undo).not.toHaveBeenCalled(); expect(mockStore.state.redo).not.toHaveBeenCalled() })
})
