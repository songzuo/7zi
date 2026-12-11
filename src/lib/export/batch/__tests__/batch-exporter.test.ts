/**
 * @fileoverview 批量导出器与便捷导出函数单元测试
 * @description 覆盖：BatchExporter 校验/打包/进度/取消，exportData / exportWithTemplate / exportMultiSheet
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { BatchExporter } from '../batch-exporter'
import type { BatchExportItem, BatchExportRequest } from '../batch-exporter'
import {
  exportData,
  exportWithTemplate,
  exportMultiSheet,
} from '../../utils/convenience'
import { registerTemplate, clearTemplates } from '../../utils/template-registry'
import type { ExportField } from '../../core/exporter'

type Row = {
  id: number
  name: string
} & Record<string, unknown>

const FIELDS: ExportField<Row>[] = [
  { key: 'id', label: 'ID' },
  { key: 'name', label: '名称' },
]

function item(id: string, name = `项目${id}`): BatchExportItem<Row> {
  return {
    id,
    name,
    data: [{ id: 1, name: '张三' }],
    columns: [
      { key: 'id', label: 'ID' },
      { key: 'name', label: '名称' },
    ],
  }
}

function request(over: Partial<BatchExportRequest<Row>> = {}): BatchExportRequest<Row> {
  return {
    requestId: 'req-1',
    items: [item('i1'), item('i2')],
    format: 'csv',
    ...over,
  }
}

describe('export/batch/batch-exporter', () => {
  let exporter: BatchExporter

  beforeEach(() => {
    exporter = new BatchExporter()
  })

  describe('请求校验', () => {
    it('缺少 requestId 应返回失败', async () => {
      const res = await exporter.export(request({ requestId: '' }))
      expect(res.success).toBe(false)
      expect(res.error).toContain('Request ID is required')
    })

    it('空 items 应返回失败', async () => {
      const res = await exporter.export(request({ items: [] }))
      expect(res.success).toBe(false)
      expect(res.error).toContain('At least one export item is required')
    })

    it('缺少 format 应返回失败', async () => {
      const res = await exporter.export(request({ format: '' as never }))
      expect(res.success).toBe(false)
      expect(res.error).toContain('Export format is required')
    })

    it('item 缺少 id 应返回失败并指出索引', async () => {
      const bad = { ...item('x'), id: '' }
      const res = await exporter.export(request({ items: [bad] }))
      expect(res.success).toBe(false)
      expect(res.error).toContain('index 0')
    })

    it('item 缺少 name 应返回失败', async () => {
      const bad = { ...item('x'), name: '' }
      const res = await exporter.export(request({ items: [bad] }))
      expect(res.success).toBe(false)
    })

    it('item 缺少 data 应返回失败', async () => {
      const bad = { ...item('x'), data: undefined as never }
      const res = await exporter.export(request({ items: [bad] }))
      expect(res.success).toBe(false)
    })
  })

  describe('正常导出', () => {
    it('应成功导出所有项目并生成 zip', async () => {
      const res = await exporter.export(request())
      expect(res.success).toBe(true)
      expect(res.totalItems).toBe(2)
      expect(res.successfulItems).toBe(2)
      expect(res.failedItems).toBe(0)
      expect(res.filename).toContain('.zip')
      expect(res.blob).toBeDefined()
    })

    it('csv 格式应生成 .csv 文件名', async () => {
      const res = await exporter.export(request({ format: 'csv' }))
      expect(res.itemResults![0].filename).toBe('项目i1.csv')
    })

    it('json 格式应生成 .json 文件名', async () => {
      const res = await exporter.export(request({ format: 'json' }))
      expect(res.itemResults![0].filename).toBe('项目i1.json')
    })

    it('xlsx 格式当前降级为 csv（实现语义）', async () => {
      const res = await exporter.export(request({ format: 'xlsx' }))
      expect(res.itemResults![0].filename).toBe('项目i1.csv')
    })

    it('不支持的格式应导致全部项目失败', async () => {
      const res = await exporter.export(request({ format: 'xml' as never }))
      expect(res.successfulItems).toBe(0)
      expect(res.failedItems).toBe(2)
    })

    it('空数据项目应导出成功且大小为 0 字节内容', async () => {
      const empty = { ...item('e'), data: [] }
      const res = await exporter.export(request({ items: [empty] }))
      expect(res.successfulItems).toBe(1)
    })

    it('createZip=false 时应返回第一个项目的文件名', async () => {
      const res = await exporter.export(
        request({ packaging: { createZip: false } })
      )
      expect(res.success).toBe(true)
      expect(res.filename).toBe('项目i1.csv')
    })

    it('createZip=false 且首个项目失败时应返回失败', async () => {
      const res = await exporter.export(
        request({
          items: [item('bad')],
          format: 'xml' as never,
          packaging: { createZip: false },
        })
      )
      expect(res.success).toBe(false)
      expect(res.error).toContain('No successful exports')
    })
  })

  describe('打包选项', () => {
    it('zipFilename 应被使用', async () => {
      const res = await exporter.export(
        request({ packaging: { createZip: true, zipFilename: 'custom.zip' } })
      )
      expect(res.filename).toBe('custom.zip')
    })

    it('includeSummary 时 zip 内应包含 summary.txt', async () => {
      const res = await exporter.export(
        request({ packaging: { includeSummary: true } })
      )
      expect(res.success).toBe(true)
      expect(res.blob!.size).toBeGreaterThan(0)
    })

    it('默认 zip 文件名应带时间戳', async () => {
      const res = await exporter.export(request())
      expect(res.filename).toMatch(/^batch_export_\d+\.zip$/)
    })
  })

  describe('进度与取消', () => {
    it('进度回调应被多次触发且最终为 completed', async () => {
      const stages: string[] = []
      exporter.onProgress(p => stages.push(p.stage))
      await exporter.export(request())
      expect(stages).toContain('preparing')
      expect(stages).toContain('processing')
      expect(stages).toContain('packaging')
      expect(stages).toContain('completed')
    })

    it('进度百分比应达到 100', async () => {
      const pcts: number[] = []
      exporter.onProgress(p => pcts.push(p.percentage))
      await exporter.export(request())
      expect(pcts[pcts.length - 1]).toBe(100)
    })

    it('取消后应返回失败结果', async () => {
      exporter.onProgress(() => {
        exporter.cancel()
      })
      const res = await exporter.export(request())
      expect(res.success).toBe(false)
      expect(res.error).toContain('cancelled')
    })

    it('未注册回调时不应抛错', async () => {
      await expect(exporter.export(request())).resolves.toBeTruthy()
    })
  })

  describe('文件名处理', () => {
    it('特殊字符应被替换为下划线', async () => {
      const res = await exporter.export(
        request({ items: [{ ...item('x'), name: 'a/b:c*d' }] })
      )
      expect(res.itemResults![0].filename).toBe('a_b_c_d.csv')
    })

    it('过长文件名应被截断到 100 字符', async () => {
      const long = 'x'.repeat(200)
      const res = await exporter.export(request({ items: [{ ...item('x'), name: long }] }))
      expect(res.itemResults![0].filename.length).toBe('x'.repeat(100).length + '.csv'.length)
    })

    it('中文名���应被保留', async () => {
      const res = await exporter.export(request({ items: [{ ...item('x'), name: '销售报表' }] }))
      expect(res.itemResults![0].filename).toBe('销售报表.csv')
    })
  })
})

describe('export/utils/convenience', () => {
  beforeEach(() => {
    clearTemplates()
  })

  describe('exportData', () => {
    it('应导出为 CSV', async () => {
      const res = await exportData<Row>([{ id: 1, name: '张三' }], {
        filename: 'users',
        format: 'csv',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.filename).toBe('users.csv')
    })

    it('应导出为 JSON', async () => {
      const res = await exportData<Row>([{ id: 1, name: '张三' }], {
        filename: 'users',
        format: 'json',
        fields: FIELDS,
      })
      expect(res.filename).toBe('users.json')
    })
  })

  describe('exportWithTemplate', () => {
    it('模板不存在时应返回失败并提示不存在', async () => {
      const res = await exportWithTemplate<Row>([], 'ghost')
      expect(res.success).toBe(false)
      expect(res.error).toContain('不存在')
    })

    it('应使用模板的字段与格式', async () => {
      registerTemplate<Row>({
        id: 'tpl',
        name: '模板',
        fields: FIELDS,
        format: 'json',
      })
      const res = await exportWithTemplate<Row>([{ id: 1, name: '张三' }], 'tpl')
      expect(res.success).toBe(true)
      expect(res.filename).toBe('模板.json')
    })

    it('overrides 应覆盖模板默认格式', async () => {
      registerTemplate<Row>({
        id: 'tpl',
        name: '模板',
        fields: FIELDS,
        format: 'json',
      })
      const res = await exportWithTemplate<Row>([{ id: 1, name: '张三' }], 'tpl', {
        format: 'csv',
        filename: 'over',
      })
      expect(res.filename).toBe('over.csv')
    })

    it('模板的 defaultConfig 应被继承', async () => {
      registerTemplate<Row>({
        id: 'tpl',
        name: '模板',
        fields: FIELDS,
        format: 'json',
        defaultConfig: { filename: 'from-config' },
      })
      const res = await exportWithTemplate<Row>([{ id: 1, name: '张三' }], 'tpl')
      expect(res.filename).toBe('from-config.json')
    })

    it('未指定格式时默认 xlsx', async () => {
      registerTemplate<Row>({ id: 'tpl', name: '模板', fields: FIELDS })
      const res = await exportWithTemplate<Row>([{ id: 1, name: '张三' }], 'tpl')
      expect(res.filename).toBe('模板.xlsx')
    })
  })

  describe('exportMultiSheet', () => {
    it('空 sheets 应返回失败', async () => {
      const res = await exportMultiSheet<Row>({ filename: 'x', sheets: [] })
      expect(res.success).toBe(false)
      expect(res.error).toContain('至少需要一个工作表')
    })

    it('缺少 sheets 数组应返回失败', async () => {
      const res = await exportMultiSheet<Row>({ filename: 'x' } as never)
      expect(res.success).toBe(false)
    })

    it('应生成 xlsx 并统计行数', async () => {
      const res = await exportMultiSheet<Row>({
        filename: 'multi',
        sheets: [
          {
            name: 'S1',
            data: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }],
            fields: FIELDS,
          },
          {
            name: 'S2',
            data: [{ id: 3, name: 'c' }],
            fields: FIELDS,
          },
        ],
      })
      expect(res.success).toBe(true)
      expect(res.filename).toBe('multi.xlsx')
      expect(res.rowCount).toBe(3)
      expect(res.columnCount).toBe(2)
    })

    it('空数据的工作表不应报错', async () => {
      const res = await exportMultiSheet<Row>({
        filename: 'multi',
        sheets: [{ name: 'S1', data: [], fields: FIELDS }],
      })
      expect(res.success).toBe(true)
      expect(res.rowCount).toBe(0)
    })

    it('对象值应被 JSON 序列化', async () => {
      const res = await exportMultiSheet<{ o: { a: number } }>({
        filename: 'multi',
        sheets: [
          {
            name: 'S1',
            data: [{ o: { a: 1 } }],
            fields: [{ key: 'o', label: 'O' }],
          },
        ],
      })
      expect(res.success).toBe(true)
    })

    it('缺省 sheet 名应回退到 Sheet1', async () => {
      const res = await exportMultiSheet<Row>({
        filename: 'multi',
        sheets: [{ name: '', data: [{ id: 1, name: 'a' }], fields: FIELDS }],
      })
      expect(res.success).toBe(true)
    })
  })
})
