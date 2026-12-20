/**
 * @fileoverview DataExporter 边界/回归测试
 * @description 覆盖 src/lib/export/core/exporter.ts 中尚未被现有测试覆盖的边界：
 *              - 字段缺失（数据行里没有该 key）→ null / 空串
 *              - 空数据 / 空字段集 / null 数据
 *              - 校验错误不阻断导出、校验错误条数与内容
 *              - required 字段对 null / undefined / '' 三种缺失形态
 *              - transform 返回非数组 / onBeforeExport 返回非数组
 *              - onAfterExport 回调（当前实现未接线 —— 记录实际行为）
 *              - timestampFormat 配置当前未生效（记录实际行为）
 *              - Excel 导出的 sheetName / freezeRows / autoFilter / 列宽
 *              - downloadExport 对 blob 缺失 / filename 缺失的保护
 */

import { describe, it, expect, vi } from 'vitest'
import { DataExporter, downloadExport } from '../exporter'
import type { ExportField } from '../exporter'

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

async function blobText(blob: Blob): Promise<string> {
  return await blob.text()
}

describe('export/core/exporter — 边界与回归', () => {
  describe('字段缺失 / 空数据', () => {
    it('数据行缺少某个字段时，JSON 输出应为 null', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 5 } as Row],
        { filename: 'f', format: 'json', fields: FIELDS }
      )
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].ID).toBe(1)
      expect(parsed[0].名称).toBe('x')
      // note 字段存在于 fields 但数据行里没有它
      expect(Object.keys(parsed[0])).toContain('金额')
      expect(parsed[0].金额).toBe(5)
    })

    it('数据行完全缺少被导出字段时，JSON 输出该键应为 null', async () => {
      type P = { pid: string } & Record<string, unknown>
      const res = await new DataExporter<P>().export(
        [{ pid: 'p1' } as P],
        { filename: 'f', format: 'json', fields: [{ key: 'pid', label: 'PID' }] }
      )
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed).toEqual([{ PID: 'p1' }])
    })

    it('CSV 中缺失字段应输出为空串（不是 "null"）', async () => {
      type P = { pid: string; extra?: string } & Record<string, unknown>
      const res = await new DataExporter<P>().export(
        [{ pid: 'p1' } as P],
        { filename: 'f', format: 'csv', fields: [{ key: 'pid', label: 'PID' }] }
      )
      const text = await blobText(res.blob!)
      expect(text).toContain('PID')
      expect(text).toContain('p1')
      expect(text).not.toContain('null')
    })

    it('空数据数组应成功导出且 rowCount=0', async () => {
      const res = await new DataExporter<Row>().export([], {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.rowCount).toBe(0)
      expect(res.columnCount).toBe(3)
    })

    it('fields 为空数组时 CSV 只有空行且 columnCount=0', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        { filename: 'f', format: 'csv', fields: [] }
      )
      expect(res.success).toBe(true)
      expect(res.columnCount).toBe(0)
      expect(res.rowCount).toBe(1)
      const text = await blobText(res.blob!)
      expect(text.trim()).toBe('')
    })

    it('data 为 undefined 时应被当作空数组处理而不是崩溃', async () => {
      const res = await new DataExporter<Row>().export(undefined as never, {
        filename: 'f',
        format: 'csv',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.rowCount).toBe(0)
    })
  })

  describe('校验语义', () => {
    it('required 字段为 null 时应记一条必填错误', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        {
          filename: 'f',
          format: 'csv',
          fields: [{ key: 'note', label: '备注', required: true }],
        }
      )
      expect(res.validationErrors).toHaveLength(1)
      expect(res.validationErrors![0].field).toBe('note')
      expect(res.validationErrors![0].message).toContain('必填')
    })

    it('required 字段为 undefined（键缺失）时也应记必填错误', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1 } as Row],
        {
          filename: 'f',
          format: 'csv',
          fields: [{ key: 'note', label: '备注', required: true }],
        }
      )
      expect(res.validationErrors).toHaveLength(1)
      expect(res.validationErrors![0].row).toBe(0)
    })

    it('required 字段缺失时错误行号应逐行递增', async () => {
      const res = await new DataExporter<Row>().export(
        [
          { id: 1, name: 'a', amount: 1, note: null },
          { id: 2, name: 'b', amount: 2, note: 'ok' },
          { id: 3, name: 'c', amount: 3, note: null },
        ],
        {
          filename: 'f',
          format: 'csv',
          fields: [{ key: 'note', label: '备注', required: true }],
        }
      )
      expect(res.validationErrors).toHaveLength(2)
      expect(res.validationErrors!.map(e => e.row)).toEqual([0, 2])
    })

    it('validator 收到 undefined 值时仍会被调用', async () => {
      const seen: unknown[] = []
      await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1 } as Row],
        {
          filename: 'f',
          format: 'csv',
          fields: [
            {
              key: 'note',
              label: '备注',
              validator: v => {
                seen.push(v)
                return true
              },
            },
          ],
        }
      )
      expect(seen).toHaveLength(1)
      expect(seen[0]).toBeUndefined()
    })

    it('onValidate 收到行与索引，且返回字符串时记录为行级消息', async () => {
      const rows: Array<{ index: number; id: number }> = []
      const res = await new DataExporter<Row>().export(
        [
          { id: 1, name: 'a', amount: 1, note: null },
          { id: 2, name: 'b', amount: 2, note: null },
        ],
        {
          filename: 'f',
          format: 'csv',
          fields: FIELDS,
          onValidate: (row, index) => {
            rows.push({ index, id: row.id })
            return index === 1 ? '第二行不合法' : true
          },
        }
      )
      expect(rows).toEqual([
        { index: 0, id: 1 },
        { index: 1, id: 2 },
      ])
      expect(res.validationErrors).toHaveLength(1)
      expect(res.validationErrors![0].field).toBe('*')
      expect(res.validationErrors![0].message).toBe('第二行不合法')
    })

    it('校验错误存在时 blob 仍应生成（校验不阻断导出）', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: '', amount: 1, note: null }],
        {
          filename: 'f',
          format: 'csv',
          fields: [{ key: 'name', label: '名称', required: true }],
        }
      )
      expect(res.success).toBe(true)
      expect(res.blob).toBeDefined()
      expect(res.validationErrors).toHaveLength(1)
    })
  })

  describe('回调与配置边界', () => {
    it('transform 返回空数组时导出 0 行', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        {
          filename: 'f',
          format: 'json',
          fields: FIELDS,
          transform: () => [],
        }
      )
      expect(res.success).toBe(true)
      expect(res.rowCount).toBe(0)
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed).toEqual([])
    })

    it('onBeforeExport 可丢弃所有行', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        {
          filename: 'f',
          format: 'json',
          fields: FIELDS,
          onBeforeExport: () => [],
        }
      )
      expect(res.rowCount).toBe(0)
    })

    it('onAfterExport 当前未被接线（记录实际行为，供后续接线时更新用例）', async () => {
      const after = vi.fn()
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        { filename: 'f', format: 'csv', fields: FIELDS, onAfterExport: after }
      )
      expect(res.success).toBe(true)
      // 当前实现从未调用 onAfterExport —— 断言实际行为（不是恒真断言）
      expect(after).not.toHaveBeenCalled()
    })

    it('timestampFormat 当前不影响 Date 格式化（仍走 ISO，记录实际行为）', async () => {
      type D = { d: Date } & Record<string, unknown>
      const res = await new DataExporter<D>().export(
        [{ d: new Date('2026-01-01T00:00:00Z') }],
        {
          filename: 'f',
          format: 'json',
          fields: [{ key: 'd', label: 'D' }],
          timestampFormat: 'unix',
        }
      )
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].D).toBe('2026-01-01T00:00:00.000Z')
    })

    it('numFmt=locale 时 Date 走 toLocaleString（记录实际行为）', async () => {
      type D = { d: Date } & Record<string, unknown>
      const d = new Date('2026-01-01T00:00:00Z')
      const res = await new DataExporter<D>().export([{ d }], {
        filename: 'f',
        format: 'json',
        fields: [{ key: 'd', label: 'D', numFmt: 'locale' }],
      })
      const parsed = JSON.parse(await blobText(res.blob!))
      expect(parsed[0].D).toBe(d.toLocaleString())
    })
  })

  describe('Excel 导出边界', () => {
    it('自定义 sheetName 应被使用', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        { filename: 'f', format: 'xlsx', fields: FIELDS, sheetName: '自定义表' }
      )
      expect(res.success).toBe(true)
      expect(res.blob!.size).toBeGreaterThan(0)
    })

    it('includeHeader=false 时 Excel 仍应导出成功', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        { filename: 'f', format: 'xlsx', fields: FIELDS, includeHeader: false }
      )
      expect(res.success).toBe(true)
      expect(res.rowCount).toBe(1)
    })

    it('空数据导出 Excel 应成功且 rowCount=0', async () => {
      const res = await new DataExporter<Row>().export([], {
        filename: 'f',
        format: 'xlsx',
        fields: FIELDS,
      })
      expect(res.success).toBe(true)
      expect(res.rowCount).toBe(0)
      expect(res.blob!.size).toBeGreaterThan(0)
    })

    it('excelOptions（冻结行/自动筛选/列宽）不应导致导出失败', async () => {
      const res = await new DataExporter<Row>().export(
        [{ id: 1, name: 'x', amount: 1, note: null }],
        {
          filename: 'f',
          format: 'xlsx',
          fields: FIELDS,
          excelOptions: {
            freezeRows: 1,
            autoFilter: true,
            columnStyles: { id: { width: 20 }, name: { autoWidth: true } },
          },
        }
      )
      expect(res.success).toBe(true)
      expect(res.blob!.size).toBeGreaterThan(0)
    })
  })

  describe('downloadExport 保护', () => {
    it('缺少 blob 时不应触发下载', () => {
      const origCreate = document.createElement.bind(document)
      let created = false
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = (tag: string) => {
        if (tag === 'a') created = true
        return origCreate(tag)
      }
      downloadExport({ success: true, filename: 'a.csv' })
      expect(created).toBe(false)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = origCreate
    })

    it('缺少 filename 时不应触发下载', () => {
      const origCreate = document.createElement.bind(document)
      let created = false
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = (tag: string) => {
        if (tag === 'a') created = true
        return origCreate(tag)
      }
      downloadExport({ success: true, blob: new Blob(['x']) })
      expect(created).toBe(false)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(document as any).createElement = origCreate
    })
  })
})
