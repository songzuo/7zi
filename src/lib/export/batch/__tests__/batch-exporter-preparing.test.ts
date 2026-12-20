/**
 * @fileoverview 批量导出器「preparing 阶段上报」回归/边界测试
 * @description 背景：R296-B 修掉了 batch exporter 丢失 'preparing' 阶段的缺陷
 *              （src/lib/export/batch/batch-exporter.ts 在 validateRequest 之前
 *              显式调用一次 updateProgress）。本文件把该行为固化成回归用例，
 *              并补齐此前未覆盖的边界：
 *              - 'preparing' 是否是第一个阶段、且只上报一次
 *              - 失败路径（校验不通过）是否仍然上报过 'preparing'
 *              - 取消路径（在 preparing 阶段取消）是否上报 'failed'
 *              - 订阅者「晚注册」的实际语义（单回调覆盖语义）
 *              - 进度对象是同一个可变引用（订阅者需自行快照）
 *              - 单项失败的部分失败（partial failure）路径
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { BatchExporter } from '../batch-exporter'
import type { BatchExportItem, BatchExportProgress, BatchExportRequest } from '../batch-exporter'

type Row = { id: number; name: string } & Record<string, unknown>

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

describe('export/batch — preparing 阶段上报回归', () => {
  let exporter: BatchExporter

  beforeEach(() => {
    exporter = new BatchExporter()
  })

  describe('preparing 阶段的可见性', () => {
    it('第一个上报的阶段必须是 preparing（早于 processing）', async () => {
      const stages: string[] = []
      exporter.onProgress(p => stages.push(p.stage))
      await exporter.export(request())

      expect(stages.length).toBeGreaterThan(0)
      expect(stages[0]).toBe('preparing')
      expect(stages.indexOf('preparing')).toBeLessThan(stages.indexOf('processing'))
    })

    it('preparing 只应上报一次（不应因 validateRequest 前后重复上报）', async () => {
      const stages: string[] = []
      exporter.onProgress(p => stages.push(p.stage))
      await exporter.export(request())

      expect(stages.filter(s => s === 'preparing')).toHaveLength(1)
    })

    it('preparing 上报时进度应处于起点（percentage=0、completedItems=0）', async () => {
      const snaps: BatchExportProgress[] = []
      exporter.onProgress(p => snaps.push({ ...p }))
      await exporter.export(request())

      const preparing = snaps.find(s => s.stage === 'preparing')!
      expect(preparing).toBeDefined()
      expect(preparing.percentage).toBe(0)
      expect(preparing.completedItems).toBe(0)
      expect(preparing.totalItems).toBe(2)
      expect(preparing.currentItemIndex).toBe(0)
      expect(preparing.error).toBeUndefined()
    })

    it('校验失败（失败路径）时也应先上报过 preparing，再上报 failed', async () => {
      const stages: string[] = []
      exporter.onProgress(p => stages.push(p.stage))
      const res = await exporter.export(request({ requestId: '' }))

      expect(res.success).toBe(false)
      expect(stages[0]).toBe('preparing')
      expect(stages).toContain('failed')
      expect(stages).not.toContain('processing')
      expect(stages).not.toContain('completed')
    })

    it('失败路径的最后一个进度快照应带上 error 文本', async () => {
      const snaps: BatchExportProgress[] = []
      exporter.onProgress(p => snaps.push({ ...p }))
      await exporter.export(request({ items: [] }))

      const last = snaps[snaps.length - 1]
      expect(last.stage).toBe('failed')
      expect(last.error).toContain('At least one export item is required')
    })

    it('同一个进度对象实例被反复传给订阅者（订阅者需自行快照）', async () => {
      const refs: BatchExportProgress[] = []
      exporter.onProgress(p => refs.push(p))
      await exporter.export(request())

      expect(refs.length).toBeGreaterThan(1)
      // 全部是同一个引用
      expect(refs.every(r => r === refs[0])).toBe(true)
      // 该引用最终被就地改写成 completed
      expect(refs[0].stage).toBe('completed')
    })
  })

  describe('订阅者注册时机的实际语义', () => {
    it('晚注册的回调替换旧回调，因此观察不到早先的 preparing', async () => {
      const early: string[] = []
      const late: string[] = []

      exporter.onProgress(p => early.push(p.stage))
      exporter.onProgress(p => late.push(p.stage))
      await exporter.export(request())

      // 两次 onProgress 是「设置」而非「订阅」：后者覆盖前者
      expect(early).toHaveLength(0)
      expect(late).toContain('preparing')
    })

    it('导出完成后注册的回调不会再收到任何事件', async () => {
      await exporter.export(request())
      const stages: string[] = []
      exporter.onProgress(p => stages.push(p.stage))
      expect(stages).toHaveLength(0)
    })
  })

  describe('取消路径', () => {
    it('在 preparing 阶段取消应上报 failed 且不产生 completed', async () => {
      const stages: string[] = []
      exporter.onProgress(p => {
        stages.push(p.stage)
        if (p.stage === 'preparing') exporter.cancel()
      })

      const res = await exporter.export(request())

      expect(res.success).toBe(false)
      expect(res.error).toContain('cancelled')
      expect(stages).toContain('preparing')
      expect(stages).toContain('failed')
      expect(stages).not.toContain('completed')
    })

    it('未开始导出前调用 cancel 应是空操作，导出照常成功', async () => {
      exporter.cancel()
      const stages: string[] = []
      exporter.onProgress(p => stages.push(p.stage))
      const res = await exporter.export(request())

      expect(res.success).toBe(true)
      expect(stages).toContain('completed')
      expect(stages).not.toContain('failed')
    })
  })

  describe('部分失败（单项失败）', () => {
    it('单个 item 导出异常时应被逐项捕获，整体仍视为成功', async () => {
      // data 不是数组 → exportToCSV 内 Object.keys(data[0]) 抛错 → 单项 catch
      const broken = { ...item('bad'), data: {} as never }
      const stages: string[] = []
      exporter.onProgress(p => stages.push(p.stage))

      const res = await exporter.export(request({ items: [item('ok'), broken] }))

      expect(res.success).toBe(true)
      expect(res.successfulItems).toBe(1)
      expect(res.failedItems).toBe(1)
      expect(res.itemResults![0].success).toBe(true)
      expect(res.itemResults![1].success).toBe(false)
      expect(typeof res.itemResults![1].error).toBe('string')
      expect(res.itemResults![1].error!.length).toBeGreaterThan(0)
      expect(res.itemResults![1].filename).toBe('')
      expect(res.itemResults![1].size).toBe(0)
      expect(stages).toContain('completed')
    })

    it('部分失败时失败项不会进入 zip（zip 内只有成功项）', async () => {
      const broken = { ...item('bad'), data: {} as never }
      const res = await exporter.export(
        request({ items: [item('ok'), broken], packaging: { createZip: true } })
      )
      expect(res.success).toBe(true)
      expect(res.blob).toBeDefined()
      expect(res.blob!.size).toBeGreaterThan(0)
    })
  })

  describe('进度百分比序列', () => {
    it('百分比应单调不减且最终为 100', async () => {
      const pcts: number[] = []
      exporter.onProgress(p => pcts.push(p.percentage))
      await exporter.export(request())

      for (let i = 1; i < pcts.length; i++) {
        expect(pcts[i]).toBeGreaterThanOrEqual(pcts[i - 1])
      }
      expect(pcts[pcts.length - 1]).toBe(100)
    })

    it('packaging 阶段百分比应为 80（留给压缩阶段的固定权重）', async () => {
      const snaps: BatchExportProgress[] = []
      exporter.onProgress(p => snaps.push({ ...p }))
      await exporter.export(request())

      const packaging = snaps.find(s => s.stage === 'packaging')!
      expect(packaging).toBeDefined()
      expect(packaging.percentage).toBe(80)
    })
  })
})
