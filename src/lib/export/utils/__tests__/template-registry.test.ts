/**
 * R166-B — src/lib/export/utils/template-registry.ts 专属单测
 *
 * 此前该模块仅被 src/lib/export/__tests__/export{,-edge-cases}.test.ts 间接引用，
 * 其所在 __tests__/ 目录下无专属测试。本文件只补注册表契约，不改业务代码。
 * 源码契约（以实现为准）：
 *  - registerTemplate: 无 id（含 null/undefined 模板）抛「模板必须包含 id」；
 *    fields 缺省补 []；createdAt 缺省补当前 ISO，显式值保留；updatedAt 恒刷新为当前 ISO；
 *    同 id 覆盖。返回存储副本。
 *  - getTemplate: 空串 → undefined；未知 id → undefined。
 *  - deleteTemplate: 空串 → false；未知 id → false；已存在 → true 且不再可查。
 *  - getAllTemplates / clearTemplates: 列举与清空。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  registerTemplate,
  getTemplate,
  getAllTemplates,
  deleteTemplate,
  clearTemplates,
} from '../template-registry'

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

beforeEach(() => clearTemplates())

describe('R166-B template-registry / registerTemplate', () => {
  it('注册后可按 id 查回，补齐 fields/createdAt/updatedAt', () => {
    const stored = registerTemplate({ id: 'a', name: '模板A' } as never)
    expect(stored.fields).toEqual([])
    expect(stored.createdAt).toMatch(ISO_RE)
    expect(stored.updatedAt).toMatch(ISO_RE)
    expect(getTemplate('a')?.name).toBe('模板A')
  })

  it('显式 createdAt 保留，updatedAt 仍刷新', () => {
    const stored = registerTemplate({
      id: 'b',
      name: 'B',
      fields: [],
      createdAt: '2020-01-01T00:00:00.000Z',
    })
    expect(stored.createdAt).toBe('2020-01-01T00:00:00.000Z')
    expect(stored.updatedAt).toMatch(ISO_RE)
    expect(stored.updatedAt).not.toBe(stored.createdAt)
  })

  it('缺 id / 空 id / null 模板抛错且不入表', () => {
    expect(() => registerTemplate({ name: 'x', fields: [] } as never)).toThrow('模板必须包含 id')
    expect(() => registerTemplate({ id: '', name: 'x', fields: [] })).toThrow('模板必须包含 id')
    expect(() => registerTemplate(null as never)).toThrow('模板必须包含 id')
    expect(getAllTemplates()).toHaveLength(0)
  })

  it('同 id 重复注册覆盖旧值，条目数不变', () => {
    registerTemplate({ id: 'dup', name: '第一个', fields: [] })
    registerTemplate({ id: 'dup', name: '第二个', fields: [] })
    expect(getAllTemplates()).toHaveLength(1)
    expect(getTemplate('dup')?.name).toBe('第二个')
  })
})

describe('R166-B template-registry / 查询与删除', () => {
  it('getTemplate: 空串与未知 id 返回 undefined', () => {
    expect(getTemplate('')).toBeUndefined()
    expect(getTemplate('nope')).toBeUndefined()
  })

  it('getAllTemplates 列举全部，clearTemplates 清空', () => {
    registerTemplate({ id: 't1', name: '1', fields: [] })
    registerTemplate({ id: 't2', name: '2', fields: [] })
    expect(getAllTemplates().map((t) => t.id).sort()).toEqual(['t1', 't2'])
    clearTemplates()
    expect(getAllTemplates()).toEqual([])
    expect(getTemplate('t1')).toBeUndefined()
  })

  it('deleteTemplate: 空串/未知 id 为 false，存在为 true 且查不到', () => {
    registerTemplate({ id: 'to-delete', name: 'D', fields: [] })
    expect(deleteTemplate('')).toBe(false)
    expect(deleteTemplate('nope')).toBe(false)
    expect(deleteTemplate('to-delete')).toBe(true)
    expect(getTemplate('to-delete')).toBeUndefined()
    expect(deleteTemplate('to-delete')).toBe(false)
  })

  it('模块状态隔离: beforeEach clearTemplates 后互不残留', () => {
    expect(getAllTemplates()).toHaveLength(0)
  })
})
