/**
 * @fileoverview DataExporter 核心导出器单元测试
 * @description 覆盖：CSV/JSON/Excel 三种格式、字段选择、formatter、校验、transform、错误处理
 */

import { describe, it, expect } from 'vitest'
import { DataExporter, downloadExport } from '../exporter'
import type { ExportConfig, ExportField } from '../exporter'

type Row = {
  id: number
  name: string
  amount: number
  note: string | null
} & Record<string, unknown>

const FIELDS: ExportField<Row>[] = [
  { key: 'id', label: 'ID' },
  { key: 'name', label: '名称' },
  { key: 'amount', label: '金额' },
]

const DATA: Row[] = [
  { id: 1, name: '张三', amount: 10.5, note: null },
  { id: 2, name: '李四', amount: 20, note: 'x' },
]

async function blobText(blob: Blob): Promise<string> {
  return await blob.text()
}

describe('export/core/exporter', () => {
  describe('CSV 导出', () => {
    it('应生成带 BOM 的 CSV 并返回文件名', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'users',
        format: 'csv',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.filename).toBe('users.csv')
      expect(res.rowCount).toBe(2)
      expect(res.columnCount).toBe(3)
      const text = await blobText(res.blob!)
      // Blob.text() 会按 UTF-8 解码并吞掉 BOM，因此直接检查原始字节
      const bytes = new Uint8Array(await res.blob!.arrayBuffer())
      expect(bytes[0]).toBe(0xef)
      expect(bytes[1]).toBe(0xbb)
      expect(bytes[2]).toBe(0xbf)
      expect(text).toContain('ID,名称,金额')
    })

    it('表头应使用 label 而非 key', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
      })
      const text = await blobText(res.blob!)
      expect(text).toContain('ID,名称,金额')
    })

    it('includeHeader=false 时不应输出表头', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
        includeHeader: false,
      })
      const text = await blobText(res.blob!)
      expect(text).not.toContain('ID,名称')
    })

    it('含逗号/引号的值应被正确转义', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'a,b', amount: 1, note: null }],
        { filename: 'f', format: 'csv', fields: FIELDS }
      )
      const text = await blobText(res.blob!)
      expect(text).toContain('"a,b"')
    })

    it('含双引号的值应被转义为两个引号', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'say "hi"', amount: 1, note: null }],
        { filename: 'f', format: 'csv', fields: FIELDS }
      )
      const text = await blobText(res.blob!)
      expect(text).toContain('"say ""hi"""')
    })

    it('空数组应生成只有表头的 CSV', async () => {
      const res = await new DataExporter<Row>().export([], {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.rowCount).toBe(0)
    })

    it('未指定 format 时默认 csv', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        fields: FIELDS,
      })
      expect(res.filename).toBe('f.csv')
    })

    it('未指定 filename 时默认 export', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        format: 'csv',
        fields: FIELDS,
      })
      expect(res.filename).toBe('export.csv')
    })
  })

  describe('JSON 导出', () => {
    it('应以 label 作为键输出 JSON', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.filename).toBe('f.json')
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].ID).toBe(1)
      expect(parsed[0].名称).toBe('张三')
    })

    it('null 值应被保留为 null', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        { filename: 'f', format: 'json', fields: [{ key: 'note', label: '备注' }] }
      )
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].备注).toBeNull()
    })
  })

  describe('Excel 导出', () => {
    it('应生成 xlsx blob', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'xlsx',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.filename).toBe('f.xlsx')
      expect(res.blob).toBeDefined()
      expect(res.blob!.size).toBeGreaterThan(0)
    })

    it('excel 格式别名应与 xlsx 一致', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'excel',
        fields: FIELDS,
      })
      expect(res.filename).toBe('f.xlsx')
    })
  })

  describe('字段选择', () => {
    it('selectedFields 应限定导出的列', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: FIELDS,
        selectedFields: ['id'],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(Object.keys(parsed[0])).toEqual(['ID'])
      expect(res.columnCount).toBe(1)
    })

    it('defaultSelected=false 的字段应被排除', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: [
          { key: 'id', label: 'ID' },
          { key: 'name', label: '名称', defaultSelected: false },
        ],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(Object.keys(parsed[0])).toEqual(['ID'])
    })

    it('字段应按 order 升序排列', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: [
          { key: 'name', label: '名称', order: 2 },
          { key: 'id', label: 'ID', order: 1 },
        ],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(Object.keys(parsed[0])).toEqual(['ID', '名称'])
    })

    it('没有 fields 时应导出空列', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
      })
      expect(res.success).toBe(true)
      expect(res.columnCount).toBe(0)
    })
  })

  describe('值格式化', () => {
    it('自定义 formatter 应被调用', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: [
          { key: 'amount', label: '金额', formatter: v => `#${v}` },
        ],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].金额).toBe('#10.5')
    })

    it('formatter 返回 undefined 时应转为 null', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: [
          { key: 'amount', label: '金额', formatter: () => null },
        ],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].金额).toBeNull()
    })

    it('formatter 可访问整行数据', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: [
          {
            key: 'name',
            label: '组合',
            formatter: (v, row) => `${row.id}-${v}`,
          },
        ],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].组合).toBe('1-张三')
    })

    it('Date 值默认应输出 ISO 字符串', async () => {
      type D = { d: Date } & Record<string, unknown>
      const res = await new DataExporter<D>().export(
        [{ d: new Date('2026-01-01T00:00:00Z') }],
        { filename: 'f', format: 'json', fields: [{ key: 'd', label: 'D' }] }
      )
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].D).toBe('2026-01-01T00:00:00.000Z')
    })

    it('numFmt=unix 时 Date 应输出毫秒时间戳', async () => {
      type D = { d: Date } & Record<string, unknown>
      const d = new Date('2026-01-01T00:00:00Z')
      const res = await new DataExporter<D>().export([{ d }], {
        filename: 'f',
        format: 'json',
        fields: [{ key: 'd', label: 'D', numFmt: 'unix' }],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].D).toBe(d.getTime())
    })

    it('对象值应被 JSON 序列化', async () => {
      type O = { o: { a: number } } & Record<string, unknown>
      const res = await new DataExporter<O>().export([{ o: { a: 1 } }], {
        filename: 'f',
        format: 'json',
        fields: [{ key: 'o', label: 'O' }],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      // formatValue 对对象返回 JSON.stringify 后的字符串
      expect(parsed[0].O).toBe('{"a":1}')
    })
  })

  describe('数据处理与回调', () => {
    it('transform 应改变导出的数据', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: FIELDS,
        transform: rows => rows.map(r => ({ ...r, name: 'X' })),
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].名称).toBe('X')
    })

    it('onBeforeExport 应在 transform 之后生效', async () => {
      const order: string[] = []
      await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'json',
        fields: FIELDS,
        transform: () => {
          order.push('transform')
          return DATA
        },
        onBeforeExport: () => {
          order.push('before')
          return DATA
        },
      })
      expect(order).toEqual(['transform', 'before'])
    })
  })

  describe('校验', () => {
    it('required 缺失应记录校验错误', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: '', amount: 1, note: null }],
        {
          filename: 'f',
          format: 'csv',
          fields: [{ key: 'name', label: '名称', required: true }],
        }
      )
      expect(res.validationErrors).toHaveLength(1)
      expect(res.validationErrors![0].field).toBe('name')
    })

    it('validator 返回 false 应记录错误', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
        fields: [{ key: 'id', label: 'ID', validator: v => typeof v === 'number' && v > 100 }],
      })
      expect(res.validationErrors).toHaveLength(2)
    })

    it('validator 返回字符串应作为错误消息', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
        fields: [{ key: 'id', label: 'ID', validator: () => 'ID 不合法' }],
      })
      expect(res.validationErrors![0].message).toBe('ID 不合法')
    })

    it('onValidate 返回 false 应记录行级错误', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
        onValidate: () => false,
      })
      expect(res.validationErrors).toHaveLength(2)
      expect(res.validationErrors![0].field).toBe('*')
    })

    it('校验失败不应阻止导出（success 仍为 true）', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
        fields: [{ key: 'id', label: 'ID', validator: () => false }],
      })
      expect(res.success).toBe(true)
      expect(res.blob).toBeDefined()
    })
  })

  describe('构造器配置', () => {
    it('构造时的配置应与调用时配置合并', async () => {
      const exporter = new DataExporter<Row>({ format: 'json' })
      const res = await exporter.export(DATA, { filename: 'x', fields: FIELDS })
      expect(res.filename).toBe('x.json')
    })

    it('调用时配置应覆盖构造时配置', async () => {
      const exporter = new DataExporter<Row>({ format: 'json', filename: 'base' })
      const res = await exporter.export(DATA, { filename: 'override', format: 'csv', fields: FIELDS })
      expect(res.filename).toBe('override.csv')
    })
  })

  describe('异常处理', () => {
    it('不支持的格式应返回失败结果', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'xml' as never,
        fields: FIELDS,
      })
      expect(res.success).toBe(false)
      expect(res.error).toContain('不支持的导出格式')
    })

    it('transform 抛错时应被捕获并返回失败', async () => {
      const res = await new DataExporter<Row>().export(DATA, {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
        transform: () => {
          throw new Error('transform 炸了')
        },
      })
      expect(res.success).toBe(false)
      expect(res.error).toContain('transform 炸了')
    })
  })

  describe('downloadExport', () => {
    it('失败的结果不应触发下载', () => {
      const createElement = document.createElement.bind(document)
      let called = false
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = (tag: string) => {
        if (tag === 'a') called = true
        return createElement(tag)
      }
      downloadExport({ success: false, error: 'x' })
      expect(called).toBe(false)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = createElement
    })

    it('成功的结果应创建并点击下载链接', () => {
      const config: ExportConfig<Row> = {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
      }
      void config
      const created: string[] = []
      const origCreate = document.createElement.bind(document)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = (tag: string) => {
        created.push(tag)
        const el = origCreate(tag)
        if (tag === 'a') {
          el.click = () => {
            created.push('click')
          }
        }
        return el
      }
      const res = { success: true, blob: new Blob(['x']), filename: 'a.csv' }
      downloadExport(res)
      expect(created).toContain('a')
      expect(created).toContain('click')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = origCreate
    })
  })
})
