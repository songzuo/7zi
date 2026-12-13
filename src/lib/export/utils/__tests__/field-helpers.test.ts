/**
 * @fileoverview 导出字段辅助函数与模板注册表单元测试
 * @description 覆盖：createFields / createEnhancedFields / getFieldsByGroup / sortFields / 模板注册表 CRUD
 */

import { describe, it, expect, beforeEach } from 'vitest'
import {
  createFields,
  createEnhancedFields,
  getFieldsByGroup,
  sortFields,
  DEFAULT_FIELD_GROUP,
} from '../field-helpers'
import {
  registerTemplate,
  getTemplate,
  getAllTemplates,
  deleteTemplate,
  clearTemplates,
} from '../template-registry'
import type { ExportField } from '../../core/exporter'

// type 别名（而非 interface）带隐式索引签名，满足生产泛型约束
// T extends Record<string, unknown>（interface 无索引签名会报 TS2344）。
type Row = {
  id: number
  name: string
  email: string
}

describe('export/utils/field-helpers', () => {
  describe('createFields', () => {
    it('应按 keys 生成字段且默认选中', () => {
      const fields = createFields<Row>(['id', 'name'])
      expect(fields).toHaveLength(2)
      expect(fields[0].key).toBe('id')
      expect(fields[0].label).toBe('id')
      expect(fields[0].defaultSelected).toBe(true)
    })

    it('labels 映射应覆盖默认 label', () => {
      const fields = createFields<Row>(['id', 'name'], { id: 'ID' })
      expect(fields[0].label).toBe('ID')
      expect(fields[1].label).toBe('name')
    })

    it('空数组应返回空数组', () => {
      expect(createFields<Row>([])).toEqual([])
    })
  })

  describe('createEnhancedFields', () => {
    it('应按索引填充 order', () => {
      const fields = createEnhancedFields<Row>([
        { key: 'name' },
        { key: 'id' },
      ])
      expect(fields[0].order).toBe(0)
      expect(fields[1].order).toBe(1)
    })

    it('未指定 label 时应回退为 key 的字符串形式', () => {
      const fields = createEnhancedFields<Row>([{ key: 'email' }])
      expect(fields[0].label).toBe('email')
    })

    it('应透传 group / width / required / numFmt', () => {
      const fields = createEnhancedFields<Row>([
        { key: 'id', group: '基础', width: 100, required: true, numFmt: '0.00' },
      ])
      expect(fields[0].group).toBe('基础')
      expect(fields[0].width).toBe(100)
      expect(fields[0].required).toBe(true)
      expect(fields[0].numFmt).toBe('0.00')
    })

    it('defaultSelected 缺省为 true，显式 false 应保留', () => {
      const fields = createEnhancedFields<Row>([
        { key: 'id' },
        { key: 'name', defaultSelected: false },
      ])
      expect(fields[0].defaultSelected).toBe(true)
      expect(fields[1].defaultSelected).toBe(false)
    })
  })

  describe('getFieldsByGroup', () => {
    it('无 group 的字段应归入 default 组', () => {
      const groups = getFieldsByGroup<Row>([createFields<Row>(['id'])[0]])
      expect(Object.keys(groups)).toContain(DEFAULT_FIELD_GROUP)
      expect(groups[DEFAULT_FIELD_GROUP]).toHaveLength(1)
    })

    it('应按 group 分组', () => {
      const fields = createEnhancedFields<Row>([
        { key: 'id', group: 'A' },
        { key: 'name', group: 'B' },
        { key: 'email', group: 'A' },
      ])
      const groups = getFieldsByGroup(fields)
      expect(groups.A).toHaveLength(2)
      expect(groups.B).toHaveLength(1)
    })

    it('空数组应返回空对象', () => {
      expect(getFieldsByGroup([])).toEqual({})
    })
  })

  describe('sortFields', () => {
    it('应按 order 升序排列', () => {
      const fields: ExportField<Row>[] = [
        { key: 'email', label: 'E', order: 2 },
        { key: 'id', label: 'I', order: 0 },
        { key: 'name', label: 'N', order: 1 },
      ]
      expect(sortFields(fields).map(f => f.key)).toEqual(['id', 'name', 'email'])
    })

    it('没有 order 的字段应排在最后', () => {
      const fields: ExportField<Row>[] = [
        { key: 'name', label: 'N' },
        { key: 'id', label: 'I', order: 5 },
      ]
      expect(sortFields(fields).map(f => f.key)).toEqual(['id', 'name'])
    })

    it('不应修改原数组', () => {
      const fields: ExportField<Row>[] = [
        { key: 'email', label: 'E', order: 2 },
        { key: 'id', label: 'I', order: 0 },
      ]
      const copy = [...fields]
      sortFields(fields)
      expect(fields).toEqual(copy)
    })

    it('空数组应返回空数组', () => {
      expect(sortFields([])).toEqual([])
    })
  })
})

describe('export/utils/template-registry', () => {
  beforeEach(() => {
    clearTemplates()
  })

  it('注册后应能按 id 取回模板', () => {
    registerTemplate({ id: 't1', name: '模板1', fields: [] })
    expect(getTemplate('t1')?.name).toBe('模板1')
  })

  it('取不存在的模板应返回 undefined', () => {
    expect(getTemplate('nope')).toBeUndefined()
  })

  it('空 id 应返回 undefined', () => {
    expect(getTemplate('')).toBeUndefined()
  })

  it('缺少 id 时注册应抛错', () => {
    expect(() => registerTemplate({ id: '', name: 'x', fields: [] })).toThrow()
  })

  it('缺少 fields 时应补空数组', () => {
    const t = registerTemplate({ id: 't2', name: '无字段' } as never)
    expect(t.fields).toEqual([])
  })

  it('同 id 重复注册应覆盖旧模板', () => {
    registerTemplate({ id: 't3', name: '旧', fields: [] })
    registerTemplate({ id: 't3', name: '新', fields: [] })
    expect(getTemplate('t3')?.name).toBe('新')
    expect(getAllTemplates()).toHaveLength(1)
  })

  it('注册时应写入 createdAt 与 updatedAt', () => {
    const t = registerTemplate({ id: 't4', name: 'x', fields: [] })
    expect(t.createdAt).toBeTruthy()
    expect(t.updatedAt).toBeTruthy()
  })

  it('显式传入 createdAt 应被保留', () => {
    const t = registerTemplate({ id: 't5', name: 'x', fields: [], createdAt: '2020-01-01T00:00:00.000Z' })
    expect(t.createdAt).toBe('2020-01-01T00:00:00.000Z')
  })

  it('getAllTemplates 应返回全部已注册模板', () => {
    registerTemplate({ id: 'a', name: 'A', fields: [] })
    registerTemplate({ id: 'b', name: 'B', fields: [] })
    expect(getAllTemplates()).toHaveLength(2)
  })

  it('deleteTemplate 删除已存在模板应返回 true', () => {
    registerTemplate({ id: 'a', name: 'A', fields: [] })
    expect(deleteTemplate('a')).toBe(true)
    expect(getTemplate('a')).toBeUndefined()
  })

  it('deleteTemplate 删除不存在的模板应返回 false', () => {
    expect(deleteTemplate('ghost')).toBe(false)
  })

  it('deleteTemplate 空 id 应返回 false', () => {
    expect(deleteTemplate('')).toBe(false)
  })

  it('clearTemplates 应清空注册表', () => {
    registerTemplate({ id: 'a', name: 'A', fields: [] })
    clearTemplates()
    expect(getAllTemplates()).toEqual([])
  })
})
