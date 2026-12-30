/**
 * keyboard/defaults.ts 单元测试（R253 测试补强）
 *
 * 被测模块：src/lib/keyboard/defaults.ts —— 默认快捷键配置表、getDefaultShortcuts /
 * getShortcutsByCategory / getCategories / getPlatformKey。
 * 说明：此前零覆盖（src/lib/keyboard/ 下无 __tests__/）。本模块的平台互换逻辑
 * (getPlatformKey) 与配置合并纯函数、无 IO；action 的副作用仅 defaultShortcuts 中
 * 的 noop（调用 logger.debug），此处 mock logger 后可完全离线测。
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() })),
  },
}))

import {
  defaultShortcuts,
  getDefaultShortcuts,
  getShortcutsByCategory,
  getCategories,
  getPlatformKey,
} from '../defaults'
import { ShortcutRegistry } from '../shortcut-registry'
import { logger } from '@/lib/logger'

afterEach(() => {
  vi.restoreAllMocks()
  vi.stubGlobal('navigator', { platform: '' })
})

describe('defaultShortcuts 配置表（完整性 + 键/组合一致性）', () => {
  const expectedKeys = ['global-search', 'save', 'new-workflow', 'execute-workflow'] as const

  it.each(expectedKeys)('%s 的 key 与 defaultKeyCombo 一致且组合非空', keyName => {
    const shortcut = defaultShortcuts[keyName]
    expect(shortcut.key).toBe(shortcut.defaultKeyCombo)
    expect(shortcut.key.length).toBeGreaterThan(0)
  })

  it('恰有 4 项且 key 互不重复', () => {
    const entries = Object.values(defaultShortcuts)
    expect(entries).toHaveLength(4)
    expect(new Set(entries.map(s => s.key)).size).toBe(4)
  })

  it.each([
    ['save', 'cmd+s', '⌘S', 'system'],
    ['global-search', 'cmd+k', '⌘K', 'navigation'],
  ] as const)('%s 为 %s / %s / %s', (keyName, key, displayKey, category) => {
    const shortcut = defaultShortcuts[keyName]
    expect(shortcut.key).toBe(key)
    expect(shortcut.displayKey).toBe(displayKey)
    expect(shortcut.category).toBe(category)
  })

  it('所有项 description 非空字符串且 enabled=true', () => {
    for (const shortcut of Object.values(defaultShortcuts)) {
      expect(typeof shortcut.description).toBe('string')
      expect(shortcut.description.trim().length).toBeGreaterThan(0)
      expect(shortcut.enabled).toBe(true)
    }
  })

  it('action 为函数：被调用时不抛错并记录 logger.debug', () => {
    expect(() => defaultShortcuts.save.action()).not.toThrow()
    expect(logger.debug).toHaveBeenCalledWith('Shortcut triggered')
  })
})

describe('getDefaultShortcuts', () => {
  beforeEach(() => {
    vi.mocked(logger.debug).mockClear()
  })

  it('无参时返回 4 项默认快捷键（key/description/category/enabled）', () => {
    const result = getDefaultShortcuts()
    expect(result).toHaveLength(4)
    expect(result.map(s => s.key)).toEqual(['cmd+k', 'cmd+s', 'cmd+n', 'cmd+e'])
    expect(result.map(s => s.category)).toEqual(['navigation', 'system', 'workflow', 'workflow'])
    expect(result.every(s => s.enabled === true)).toBe(true)
  })

  it('透传各自定义 action 引用', () => {
    const onGlobalSearch = vi.fn()
    const onSave = vi.fn()
    const onNewWorkflow = vi.fn()
    const onExecuteWorkflow = vi.fn()
    const result = getDefaultShortcuts({ onGlobalSearch, onSave, onNewWorkflow, onExecuteWorkflow })
    expect(result.find(s => s.key === 'cmd+k')?.action).toBe(onGlobalSearch)
    expect(result.find(s => s.key === 'cmd+s')?.action).toBe(onSave)
    expect(result.find(s => s.key === 'cmd+n')?.action).toBe(onNewWorkflow)
    expect(result.find(s => s.key === 'cmd+e')?.action).toBe(onExecuteWorkflow)
  })

  it('部分自定义时其余回落默认 noop，且不被覆盖', () => {
    const onSave = vi.fn()
    const result = getDefaultShortcuts({ onSave })
    const save = result.find(s => s.key === 'cmd+s')
    const search = result.find(s => s.key === 'cmd+k')
    expect(save?.action).toBe(onSave)
    expect(search?.action).toBe(defaultShortcuts['global-search'].action)
    expect(search?.action).not.toBe(onSave)
  })

  it('空对象参数等价于无参', () => {
    const result = getDefaultShortcuts({})
    expect(result.map(s => s.key)).toEqual(getDefaultShortcuts().map(s => s.key))
    expect(result.map(s => s.description)).toEqual(getDefaultShortcuts().map(s => s.description))
  })

  it('返回新建数组/对象，不回写 defaultShortcuts（修改结果不影响配置表）', () => {
    const result = getDefaultShortcuts()
    result[0].key = 'tampered'
    result.pop()
    expect(defaultShortcuts['global-search'].key).toBe('cmd+k')
    expect(getDefaultShortcuts()).toHaveLength(4)
  })
})

describe('getShortcutsByCategory', () => {
  it.each([
    ['navigation', ['cmd+k']],
    ['system', ['cmd+s']],
    ['workflow', ['cmd+n', 'cmd+e']],
    ['editing', []],
  ] as const)('%s → %j', (category, expectedKeys) => {
    expect(getShortcutsByCategory(category).map(s => s.key)).toEqual([...expectedKeys])
  })

  it('只返回该类别的快捷键', () => {
    const workflow = getShortcutsByCategory('workflow')
    expect(workflow.every(s => s.category === 'workflow')).toBe(true)
    expect(workflow).toHaveLength(2)
  })

  it('非法类别字符串返回空数组（现状：filter 无匹配）', () => {
    const invalid = 'invalid-category' as unknown as Parameters<typeof getShortcutsByCategory>[0]
    expect(getShortcutsByCategory(invalid)).toEqual([])
  })
})

describe('getCategories', () => {
  it('返回固定四类清单且顺序稳定', () => {
    expect(getCategories()).toEqual(['navigation', 'editing', 'workflow', 'system'])
  })

  it('每次返回新数组（调用方修改不影响下次结果）', () => {
    const first = getCategories()
    first.push('tampered' as never)
    expect(getCategories()).toEqual(['navigation', 'editing', 'workflow', 'system'])
  })
})

describe('getPlatformKey — 非 Mac 平台（jsdom 默认 platform 为空）', () => {
  it('cmd 替换为 Ctrl（不区分大小写）', () => {
    expect(getPlatformKey('cmd+k')).toBe('Ctrl+k')
    expect(getPlatformKey('CMD+S')).toBe('Ctrl+S')
    expect(getPlatformKey('Cmd+Shift+P')).toBe('Ctrl+Shift+P')
  })

  it('ctrl 统一为 Ctrl', () => {
    expect(getPlatformKey('ctrl+k')).toBe('Ctrl+k')
    expect(getPlatformKey('CTRL+a')).toBe('Ctrl+a')
  })

  it('图标形式 ⌘ 不受影响（非 Mac 分支不替换）', () => {
    expect(getPlatformKey('⌘K')).toBe('⌘K')
  })

  it('普通按键原样返回', () => {
    expect(getPlatformKey('a')).toBe('a')
    expect(getPlatformKey('F5')).toBe('F5')
    expect(getPlatformKey('')).toBe('')
  })

  it('同名子串全部替换（cmd 与 ctrl 同时出现）', () => {
    expect(getPlatformKey('cmd+ctrl+k')).toBe('Ctrl+Ctrl+k')
  })
})

describe('getPlatformKey — Mac 平台分支', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' })
  })

  it('ctrl/cmd 均替换为 ⌘', () => {
    expect(getPlatformKey('ctrl+k')).toBe('⌘+k')
    expect(getPlatformKey('cmd+s')).toBe('⌘+s')
    expect(getPlatformKey('CMD+SHIFT+P')).toBe('⌘+SHIFT+P')
    expect(getPlatformKey('CTRL+A')).toBe('⌘+A')
  })

  it('iPhone/iPod/iPad 平台串同样走 Mac 分支', () => {
    vi.stubGlobal('navigator', { platform: 'iPhone' })
    expect(getPlatformKey('cmd+k')).toBe('⌘+k')
    vi.stubGlobal('navigator', { platform: 'iPad' })
    expect(getPlatformKey('ctrl+k')).toBe('⌘+k')
  })

  it('普通按键在 Mac 分支原样返回', () => {
    expect(getPlatformKey('a')).toBe('a')
    expect(getPlatformKey('')).toBe('')
  })
})

describe('getDefaultShortcuts — 非常规入参处理（R351-B 新增）', () => {
  it('undefined 入参：返回 4 项默认快捷键', () => {
    const result = getDefaultShortcuts(undefined)
    expect(result).toHaveLength(4)
    expect(result.map(s => s.key)).toEqual(['cmd+k', 'cmd+s', 'cmd+n', 'cmd+e'])
  })

  it('null 入参：不抛错，回落默认（actions || {} 兜底）', () => {
    expect(() => getDefaultShortcuts(null as unknown as never)).not.toThrow()
    expect(getDefaultShortcuts(null as unknown as never)).toHaveLength(4)
  })

  it('数字入参：不抛错（原始值解构无属性访问），返回默认', () => {
    expect(() => getDefaultShortcuts(123 as never)).not.toThrow()
    expect(getDefaultShortcuts(123 as never)).toHaveLength(4)
  })

  it('布尔入参：不抛错，返回默认', () => {
    expect(() => getDefaultShortcuts(true as never)).not.toThrow()
    expect(getDefaultShortcuts(true as never)).toHaveLength(4)
  })

  it('含多余未知属性的对象：未知属性被忽略', () => {
    const result = getDefaultShortcuts({ onUnknownExtra: vi.fn() } as never)
    expect(result).toHaveLength(4)
  })
})

describe('默认值回填语义（R351-B 新增）', () => {
  beforeEach(() => {
    vi.mocked(logger.debug).mockClear()
  })

  it('未提供的 action 回填 defaultShortcuts noop 且调用不抛错并记录日志', () => {
    const result = getDefaultShortcuts()
    for (const s of result) {
      expect(() => s.action()).not.toThrow()
    }
    expect(logger.debug).toHaveBeenCalledWith('Shortcut triggered')
  })

  it('所有回填项 enabled 均为 true', () => {
    const result = getDefaultShortcuts()
    expect(result.every(s => s.enabled === true)).toBe(true)
  })

  it('显式传入 undefined 值的 onSave 同样回填默认 noop', () => {
    const result = getDefaultShortcuts({ onSave: undefined })
    expect(result.find(s => s.key === 'cmd+s')?.action).toBe(defaultShortcuts.save.action)
  })

  it('显式传入 undefined 值的 onNewWorkflow 同样回填默认 noop', () => {
    const result = getDefaultShortcuts({ onNewWorkflow: undefined })
    expect(result.find(s => s.key === 'cmd+n')?.action).toBe(defaultShortcuts['new-workflow'].action)
  })

  it('回填的默认 action 与配置表 noop 为同一引用', () => {
    const result = getDefaultShortcuts()
    expect(result.find(s => s.key === 'cmd+k')?.action).toBe(defaultShortcuts['global-search'].action)
  })
})

describe('链式调用与 ShortcutRegistry 组合（R351-B 新增）', () => {
  it('返回数组可直接 .filter/.map 链式处理', () => {
    const workflowKeys = getDefaultShortcuts()
      .filter(s => s.category === 'workflow')
      .map(s => s.key)
    expect(workflowKeys).toEqual(['cmd+n', 'cmd+e'])
  })

  it('注册进 ShortcutRegistry 后 getAll 返回 4 项且 getByCategory 可用', () => {
    const registry = new ShortcutRegistry()
    getDefaultShortcuts({ onSave: vi.fn() }).forEach(s => registry.register(s))
    expect(registry.getAll()).toHaveLength(4)
    expect(registry.getByCategory('workflow').map(s => s.key)).toEqual(['cmd+n', 'cmd+e'])
  })

  it('registry.update/disable 不影响 getDefaultShortcuts 产出的源对象', () => {
    const registry = new ShortcutRegistry()
    const result = getDefaultShortcuts()
    result.forEach(s => registry.register(s))
    registry.disable('cmd+k')
    const inReg = registry.get('cmd+k')
    expect(inReg?.enabled).toBe(false)
    expect(result.find(s => s.key === 'cmd+k')?.enabled).toBe(true)
  })

  it('registry.update 修改 description 后源数组不受影响', () => {
    const registry = new ShortcutRegistry()
    const result = getDefaultShortcuts()
    result.forEach(s => registry.register(s))
    registry.update('cmd+s', { description: 'changed' })
    expect(registry.get('cmd+s')?.description).toBe('changed')
    expect(result.find(s => s.key === 'cmd+s')?.description).toBe(defaultShortcuts.save.description)
  })
})

describe('getPlatformKey — 边界与异常入参（R351-B 新增）', () => {
  it('多词键名中 cmd 作为分隔符一段被替换', () => {
    expect(getPlatformKey('shift+cmd+p')).toBe('shift+Ctrl+p')
  })

  it('连续分隔符与空白键名原样返回', () => {
    expect(getPlatformKey('+')).toBe('+')
    expect(getPlatformKey(' ')).toBe(' ')
  })

  it('非字符串入参（undefined）抛 TypeError（现状锁定）', () => {
    expect(() => getPlatformKey(undefined as unknown as string)).toThrow(TypeError)
  })
})
