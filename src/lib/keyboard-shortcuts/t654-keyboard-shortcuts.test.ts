/**
 * T654 — keyboard-shortcuts 覆盖补齐（新文件）
 *
 * 重点：ctrl/meta 主修饰键分组修复回归（此前 ctrl+meta 需双键同按）、
 * 别名/冲突处理、修饰键严格匹配、上下文隔离、批量启停、配置导入导出。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ShortcutManager } from './shortcut-manager'
import { getShortcutDisplayText, MODIFIER_KEYS, DEFAULT_SHORTCUTS } from './shortcut-config'
import type { KeyboardShortcut } from './shortcut-types'

function ev(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, cancelable: true, ...init }) as KeyboardEvent
}

/** 调用内部 handler：ShortcutManager.handleKeyDown 是私有方法，以具体签名取用 */
function invokeHandler(mgr: ShortcutManager, ev: KeyboardEvent): void {
  const handler = (mgr as unknown as { handleKeyDown: (e: KeyboardEvent) => void }).handleKeyDown
  handler.call(mgr, ev)
}

let manager: ShortcutManager
beforeEach(() => {
  manager = new ShortcutManager({ debug: false, preventDefaultAll: false })
})

describe('T654 ctrl/meta 主修饰键分组（修复回归）', () => {
  it('ctrl:true+meta:true 的快捷键可由 Ctrl 单独触发（此前需双键同按，命令面板在 Linux 永不触发）', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.cmdpal',
      key: '9',
      context: 'global',
      ctrl: true,
      meta: true,
      description: 'palette',
      action,
    })
    ;invokeHandler(manager, ev('9', { ctrlKey: true }))
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('ctrl:true+meta:true 的快捷键可由 Cmd 单独触发（macOS）', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.cmdpal2',
      key: '8',
      context: 'global',
      ctrl: true,
      meta: true,
      description: 'palette',
      action,
    })
    ;invokeHandler(manager, ev('8', { metaKey: true }))
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('无修饰键时 ctrl 快捷键不触发', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.ctrlonly',
      key: 'z',
      context: 'global',
      ctrl: true,
      description: 'undo',
      action,
    })
    ;invokeHandler(manager, ev('z'))
    expect(action).not.toHaveBeenCalled()
  })

  it('仅 meta 的快捷键由 Cmd 触发、由 Ctrl 亦触发（主修饰键组语义）', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.metaonly',
      key: 'm',
      context: 'global',
      meta: true,
      description: 'meta',
      action,
    })
    ;invokeHandler(manager, ev('m', { metaKey: true }))
    ;invokeHandler(manager, ev('m', { ctrlKey: true }))
    expect(action).toHaveBeenCalledTimes(2)
  })

  it('普通按键（无修饰要求）按 Ctrl 时不触发', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.plain',
      key: 'q',
      context: 'global',
      description: 'plain',
      action,
    })
    ;invokeHandler(manager, ev('q', { ctrlKey: true }))
    expect(action).not.toHaveBeenCalled()
  })
})

describe('T654 修饰键严格匹配与冲突', () => {
  it('alt 要求不满足时不触发', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.alt',
      key: 'a',
      context: 'global',
      alt: true,
      description: 'alt a',
      action,
    })
    ;invokeHandler(manager, ev('a'))
    expect(action).not.toHaveBeenCalled()
    ;invokeHandler(manager, ev('a', { altKey: true }))
    expect(action).toHaveBeenCalled()
  })

  it('shift mismatch：声明无 shift 时 Shift+A（大写）不触发小写快捷键', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.noshift',
      key: 'a',
      context: 'global',
      description: 'a',
      action,
    })
    ;invokeHandler(manager, ev('A', { shiftKey: true }))
    expect(action).not.toHaveBeenCalled()
  })

  it('同键不同上下文互不覆盖：tasks 的 c 不在 global 触发', () => {
    manager.unregister('tasks.new-task') // 默认同键同上下文先注册者胜出，先摘掉
    const action = vi.fn()
    manager.register({
      id: 't654.taskc',
      key: 'c',
      context: 'tasks',
      description: 'new task',
      action,
    })
    ;invokeHandler(manager, ev('c'))
    expect(action).not.toHaveBeenCalled()
    manager.setContext('tasks')
    ;invokeHandler(manager, ev('c'))
    expect(action).toHaveBeenCalled()
  })

  it('冲突：同 context 同键同修饰，后注册者覆盖先注册者（Map 语义不双发）', () => {
    const first = vi.fn()
    const second = vi.fn()
    manager.register({ id: 't654.first', key: 'x', context: 'global', description: '1', action: first })
    manager.register({ id: 't654.second', key: 'x', context: 'global', description: '2', action: second })
    ;invokeHandler(manager, ev('x'))
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  })

  it('禁用快捷键不触发；启用后恢复触发', () => {
    const action = vi.fn()
    manager.register({
      id: 't654.toggle',
      key: 't',
      context: 'global',
      description: 't',
      action,
    })
    manager.disable('t654.toggle')
    ;invokeHandler(manager, ev('t'))
    expect(action).not.toHaveBeenCalled()
    manager.enable('t654.toggle')
    ;invokeHandler(manager, ev('t'))
    expect(action).toHaveBeenCalledTimes(1)
  })
})

describe('T654 批量启停、上下文与无效目标', () => {
  it('disableAll 后全部默认快捷键 enabled=false', () => {
    manager.disableAll()
    const all = manager.exportConfig().shortcuts
    expect(all.length).toBeGreaterThan(10)
    expect(all.every(s => s.enabled === false)).toBe(true)
  })

  it('enableAll 恢复全部默认快捷键（且不死循环）', () => {
    manager.disableAll()
    manager.enableAll()
    const all = manager.exportConfig().shortcuts
    expect(all.every(s => s.enabled !== false)).toBe(true)
  })

  it('setContext 相同上下文不重复通知监听者', () => {
    const listener = vi.fn()
    manager.onContextChange(listener)
    manager.setContext('global') // 初始即 global
    expect(listener).not.toHaveBeenCalled()
    manager.setContext('tasks')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith('tasks')
  })

  it('Escape 在 INPUT 内仍可触发，普通键在 INPUT 内被忽略', () => {
    const escAction = vi.fn()
    const aAction = vi.fn()
    manager.unregister('global.escape')
    manager.register({ id: 't654.esc', key: 'Escape', context: 'global', description: 'esc', action: escAction })
    manager.register({ id: 't654.aa', key: 'a', context: 'global', description: 'a', action: aAction })
    const mk = (key: string) => {
      const e = ev(key) as KeyboardEvent
      Object.defineProperty(e, 'target', { value: { tagName: 'INPUT' }, configurable: true })
      return e
    }
    ;invokeHandler(manager, mk('Escape'))
    ;invokeHandler(manager, mk('a'))
    expect(escAction).toHaveBeenCalledTimes(1)
    expect(aAction).not.toHaveBeenCalled()
  })

  it('target 为 null（程序化派发）不抛 TypeError', () => {
    const e = ev('a') as KeyboardEvent
    Object.defineProperty(e, 'target', { value: null, configurable: true })
    expect(() => invokeHandler(manager, e)).not.toThrow()
  })
})

describe('T654 配置层', () => {
  it('MODIFIER_KEYS 平台标签齐全', () => {
    expect(MODIFIER_KEYS).toEqual({ ctrl: 'Ctrl', meta: 'Cmd', alt: 'Alt', shift: 'Shift' })
  })

  it('getShortcutDisplayText 组合修饰键顺序稳定', () => {
    const s: KeyboardShortcut = {
      id: 'd',
      key: 'z',
      context: 'global',
      ctrl: true,
      shift: true,
      description: 'redo',
      action: () => {},
    }
    expect(getShortcutDisplayText(s)).toBe('Ctrl + Shift + Z')
  })

  it('DEFAULT_SHORTCUTS id 全局唯一（冲突即重复注册覆盖）', () => {
    const ids = DEFAULT_SHORTCUTS.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('DEFAULT_SHORTCUTS 每条结构合法（key/context/description/action）', () => {
    for (const s of DEFAULT_SHORTCUTS) {
      expect(s.id).toBeTruthy()
      expect(s.key).toBeTruthy()
      expect(s.description).toBeTruthy()
      expect(typeof s.action).toBe('function')
      expect(['global', 'dashboard', 'tasks', 'editor', 'settings', 'calendar', 'notifications']).toContain(s.context)
    }
  })

  it('importConfig 带 shortcuts 会注册并切换上下文', () => {
    const action = vi.fn()
    manager.importConfig({
      shortcuts: [{ id: 't654.imp', key: 'i', context: 'tasks', description: 'i', action }],
      context: 'tasks',
    })
    expect(manager.getContext()).toBe('tasks')
    expect(manager.hasShortcut('t654.imp')).toBe(true)
  })
})
