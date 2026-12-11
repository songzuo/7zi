/**
 * T670 — keyboard-shortcuts 补测（新文件，只新增不改既有断言）
 * 覆盖：getShortcutDisplayText 特殊键表、配置常量结构、Tooltip 系列组件、
 *       use-keyboard-shortcuts 系列 hooks（此前零覆盖）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react'
import {
  getShortcutDisplayText,
  MODIFIER_KEYS,
  SHORTCUT_CATEGORIES,
  DEFAULT_USER_SHORTCUTS,
  DEFAULT_SHORTCUTS,
} from './shortcut-config'
import {
  ShortcutBadge,
  ShortcutDisplay,
  ShortcutMenuButton,
  withShortcutTooltip,
} from './shortcut-tooltip'
import {
  useShortcutManager,
  useShortcutsDisplay,
  useGlobalShortcuts,
  useShortcutCustomization,
} from './use-keyboard-shortcuts'
import { getShortcutManager, destroyShortcutManager, initShortcutManager } from './shortcut-manager'
import type { KeyboardShortcut } from './shortcut-types'

const mk = (p: Partial<KeyboardShortcut> & { key: string }): KeyboardShortcut =>
  ({ id: 't670.x', context: 'global', description: 'test', action: () => {}, ...p }) as KeyboardShortcut

describe('T670 getShortcutDisplayText 特殊键', () => {
  it('Space 键显示为 Space', () => {
    expect(getShortcutDisplayText(mk({ key: ' ' }))).toBe('Space')
  })
  it('方向键显示为箭头符号', () => {
    expect(getShortcutDisplayText(mk({ key: 'ArrowUp' }))).toBe('↑')
    expect(getShortcutDisplayText(mk({ key: 'ArrowDown' }))).toBe('↓')
    expect(getShortcutDisplayText(mk({ key: 'ArrowLeft' }))).toBe('←')
    expect(getShortcutDisplayText(mk({ key: 'ArrowRight' }))).toBe('→')
  })
  it('Enter/Escape/Backspace/Delete 显示为符号缩写', () => {
    expect(getShortcutDisplayText(mk({ key: 'Enter' }))).toBe('↵')
    expect(getShortcutDisplayText(mk({ key: 'Escape' }))).toBe('Esc')
    expect(getShortcutDisplayText(mk({ key: 'Backspace' }))).toBe('⌫')
    expect(getShortcutDisplayText(mk({ key: 'Delete' }))).toBe('⌦')
  })
  it('普通字母键大写显示', () => {
    expect(getShortcutDisplayText(mk({ key: 'a' }))).toBe('A')
  })
  it('四修饰键按 Ctrl+Cmd+Alt+Shift 顺序拼接', () => {
    expect(
      getShortcutDisplayText(mk({ key: 'z', ctrl: true, meta: true, alt: true, shift: true }))
    ).toBe('Ctrl + Cmd + Alt + Shift + Z')
  })
  it('仅 shift 修饰', () => {
    expect(getShortcutDisplayText(mk({ key: '?', shift: true }))).toBe('Shift + ?')
  })
})

describe('T670 配置常量结构', () => {
  it('MODIFIER_KEYS 为平台标签映射', () => {
    expect(MODIFIER_KEYS).toEqual({ ctrl: 'Ctrl', meta: 'Cmd', alt: 'Alt', shift: 'Shift' })
  })
  it('SHORTCUT_CATEGORIES 覆盖 navigation/actions/ui/formatting/help', () => {
    for (const k of ['navigation', 'actions', 'ui', 'formatting', 'help']) {
      expect(SHORTCUT_CATEGORIES[k]).toBeTruthy()
    }
  })
  it('DEFAULT_USER_SHORTCUTS 默认为空对象', () => {
    expect(DEFAULT_USER_SHORTCUTS).toEqual({})
  })
  it('DEFAULT_SHORTCUTS 每条 category 都能在 SHORTCUT_CATEGORIES 找到', () => {
    for (const s of DEFAULT_SHORTCUTS) {
      expect(SHORTCUT_CATEGORIES[s.category as string]).toBeTruthy()
    }
  })
  it('DEFAULT_SHORTCUTS id 全局唯一', () => {
    const ids = DEFAULT_SHORTCUTS.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('T670 Tooltip 组件', () => {
  it('ShortcutBadge 渲染显示文本与 description title', () => {
    render(<ShortcutBadge shortcut={mk({ key: 'k', ctrl: true, description: 'Open palette' })} />)
    const el = screen.getByText('Ctrl + K')
    expect(el.getAttribute('title')).toBe('Open palette')
  })
  it('ShortcutBadge showTooltip=false 时无 title', () => {
    render(<ShortcutBadge shortcut={mk({ key: 'k', description: 'hidden' })} showTooltip={false} />)
    expect(screen.getByText('K').getAttribute('title')).toBeNull()
  })
  it('ShortcutDisplay 多键渲染分隔符与描述', () => {
    render(<ShortcutDisplay keys="Ctrl + Shift + P" description="Palette" />)
    expect(screen.getByText('Ctrl')).toBeTruthy()
    expect(screen.getByText('Shift')).toBeTruthy()
    expect(screen.getByText('Palette')).toBeTruthy()
    expect(screen.getAllByText('+').length).toBe(2)
  })
  it('ShortcutDisplay 单键无分隔符、无描述', () => {
    render(<ShortcutDisplay keys="Escape" />)
    expect(screen.getByText('Escape')).toBeTruthy()
    expect(screen.queryByText('+')).toBeNull()
  })
  it('ShortcutMenuButton 默认文案与点击回调', () => {
    const onClick = vi.fn()
    render(<ShortcutMenuButton onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Shortcuts' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
  it('ShortcutMenuButton 自定义 icon 与 text', () => {
    render(<ShortcutMenuButton text="Keys" icon={<span>ICO</span>} />)
    expect(screen.getByText('ICO')).toBeTruthy()
    expect(screen.getByText('Keys')).toBeTruthy()
  })
  it('withShortcutTooltip 渲染子组件并悬停显示快捷键', () => {
    const Inner = ({ label }: { label: string }) => <span>{label}</span>
    const Wrapped = withShortcutTooltip(Inner, mk({ key: 's', ctrl: true }))
    render(<Wrapped label="Save" />)
    expect(screen.getByText('Save')).toBeTruthy()
    expect(screen.getByText('Ctrl + S')).toBeTruthy()
  })
  it('withShortcutTooltip 未传 shortcut 时仅渲染子组件', () => {
    const Inner = () => <span>plain</span>
    const Wrapped = withShortcutTooltip(Inner)
    render(<Wrapped />)
    expect(screen.getByText('plain')).toBeTruthy()
  })
})

describe('T670 hooks', () => {
  beforeEach(() => destroyShortcutManager())
  afterEach(() => destroyShortcutManager())

  it('useShortcutManager 返回全局单例', () => {
    const { result } = renderHook(() => useShortcutManager())
    expect(result.current).toBe(getShortcutManager())
  })
  it('useShortcutsDisplay(global) 返回 global 上下文快捷键', () => {
    const { result } = renderHook(() => useShortcutsDisplay('global'))
    const expected = getShortcutManager().getShortcutsForContext('global')
    expect(result.current).toEqual(expected)
    expect(result.current.length).toBeGreaterThan(0)
  })
  it('useShortcutsDisplay(tasks) 仅 tasks 快捷键', () => {
    const { result } = renderHook(() => useShortcutsDisplay('tasks'))
    expect(result.current.every(s => s.context === 'tasks')).toBe(true)
  })
  it('useGlobalShortcuts 注册并可触发 Escape handler，卸载后注销', () => {
    initShortcutManager() // attach document listener（真实实现需显式 init）
    const onEscape = vi.fn()
    const { result, unmount } = renderHook(() => useGlobalShortcuts({ onEscape }))
    void result
    const mgr = getShortcutManager()
    expect(mgr.getShortcut('global.escape')).toBeDefined()
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onEscape).toHaveBeenCalledTimes(1)
    unmount()
    expect(mgr.getShortcut('global.escape')).toBeUndefined()
  })
  it('useShortcutCustomization customize/reset/resetAll 同步 manager', () => {
    const { result } = renderHook(() => useShortcutCustomization())
    act(() => result.current.customize('global.search', { key: 'f' }))
    expect(result.current.customizations['global.search']?.key).toBe('f')
    act(() => result.current.reset('global.search'))
    expect(result.current.customizations['global.search']).toBeUndefined()
    act(() => result.current.customize('global.escape', { key: 'q' }))
    act(() => result.current.resetAll())
    expect(result.current.customizations).toEqual({})
  })
})
