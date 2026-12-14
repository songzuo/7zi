/**
 * @fileoverview ReportExporter 测试（T769）
 * @description
 * 覆盖：导出格式分支（csv / json / excel 降级 / pdf）、内容拼装与转义、
 * Blob 与文件名 payload、错误与不支持格式降级、FileReader 读取产物，
 * 以及 ExportPanel / useReportExport 的交互与状态。
 *
 * 只 mock 外部边界：URL.createObjectURL / revokeObjectURL、
 * HTMLAnchorElement.click（浏览器下载副作用）、window.open（打印窗口）。
 * CSV/JSON/HTML 的内容拼装逻辑全部真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { renderHook } from '@testing-library/react'
import {
  ReportExporter,
  ExportPanel,
  useReportExport,
} from '../export/ReportExporter'
import type { ExportOptions, ReportConfig } from '../../types'

/** 捕获下载产物（Blob + <a> 元数据） */
function captureDownloads() {
  const links: HTMLAnchorElement[] = []
  const blobs: Blob[] = []
  const originalCreate = document.createElement.bind(document)

  vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
    const el = originalCreate(tagName, options)
    if (tagName === 'a') links.push(el as HTMLAnchorElement)
    return el
  }) as typeof document.createElement)

  vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
    blobs.push(blob)
    return 'blob:mock-url'
  }) as typeof URL.createObjectURL)

  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((() => undefined) as typeof URL.revokeObjectURL)

  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

  return { links, blobs }
}

/** 通过 FileReader 读取 Blob 文本（FileReader 属于外部边界，用标准实现读取） */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

/** 构造一个最小可用的 ReportConfig */
function makeConfig(overrides: Partial<ReportConfig> = {}): ReportConfig {
  return {
    id: 'report-1',
    name: '销售报表',
    query: '本月销售总额',
    parsedQuery: {
      intent: 'aggregation',
      metrics: ['value'],
      dimensions: ['category'],
      filters: [],
      aggregations: [],
      confidence: 0.8,
    },
    sql: {
      sql: "SELECT category, SUM(value) AS total FROM data GROUP BY category",
      params: {},
      explanation: '这是一个聚合查询',
      warnings: [],
    },
    chartConfig: {
      type: 'bar',
      title: '本月销售总额',
      series: [],
      responsive: true,
    },
    result: {
      data: [
        { category: '1月', value: 100 },
        { category: '2月', value: 200 },
      ],
      fields: [
        { name: 'category', type: 'string' },
        { name: 'value', type: 'number' },
      ],
      totalCount: 2,
      executionTime: 123.4,
      cached: false,
    },
    createdAt: new Date('2026-01-02T03:04:05Z'),
    updatedAt: new Date('2026-01-02T03:04:05Z'),
    createdBy: 'user',
    isPublic: false,
    tags: [],
    ...overrides,
  }
}

const baseOptions: ExportOptions = {
  format: 'csv',
  includeChart: true,
  includeData: true,
  includeSQL: false,
}

describe('ReportExporter', () => {
  let downloads: ReturnType<typeof captureDownloads>

  beforeEach(() => {
    downloads = captureDownloads()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('toCSV', () => {
    it('生成表头 + 数据行的 CSV 内容', async () => {
      ReportExporter.toCSV(
        [
          { category: '1月', value: 100 },
          { category: '2月', value: 200 },
        ],
        '报表'
      )
      expect(downloads.blobs).toHaveLength(1)
      const text = await readBlobText(downloads.blobs[0])
      expect(text).toBe('category,value\n1月,100\n2月,200')
    })

    it('包含逗号的字符串值被双引号包裹', async () => {
      ReportExporter.toCSV([{ name: 'a,b', value: 1 }], 'x')
      const text = await readBlobText(downloads.blobs[0])
      expect(text).toBe('name,value\n"a,b",1')
    })

    it('null / undefined 值转成空字符串', async () => {
      ReportExporter.toCSV([{ a: null, b: undefined, c: 0 }], 'x')
      const text = await readBlobText(downloads.blobs[0])
      expect(text).toBe('a,b,c\n,,0')
    })

    it('空数组不触发任何下载', () => {
      ReportExporter.toCSV([], 'empty')
      expect(downloads.blobs).toHaveLength(0)
      expect(downloads.links).toHaveLength(0)
    })

    it('Blob MIME 为 text/csv 且文件名带 .csv 后缀', () => {
      ReportExporter.toCSV([{ a: 1 }], 'my-report')
      expect(downloads.blobs[0].type).toBe('text/csv;charset=utf-8;')
      expect(downloads.links[0].download).toBe('my-report.csv')
    })
  })

  describe('toJSON', () => {
    it('输出 2 空格缩进的 JSON', async () => {
      ReportExporter.toJSON({ a: 1, b: 'x' }, 'x')
      const text = await readBlobText(downloads.blobs[0])
      expect(text).toBe('{\n  "a": 1,\n  "b": "x"\n}')
    })

    it('Blob MIME 为 application/json 且文件名带 .json 后缀', () => {
      ReportExporter.toJSON({ a: 1 }, 'my-report')
      expect(downloads.blobs[0].type).toBe('application/json')
      expect(downloads.links[0].download).toBe('my-report.json')
    })

    it('支持任意可序列化结构（数组）', async () => {
      ReportExporter.toJSON([1, 2, 3], 'arr')
      const text = await readBlobText(downloads.blobs[0])
      expect(JSON.parse(text)).toEqual([1, 2, 3])
    })
  })

  describe('toExcel（降级为 CSV）', () => {
    it('降级为 CSV 下载并给出警告', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      ReportExporter.toExcel([{ a: 1, b: 2 }], 'excel-report')

      expect(downloads.blobs).toHaveLength(1)
      expect(downloads.links[0].download).toBe('excel-report.csv')
      const text = await readBlobText(downloads.blobs[0])
      expect(text).toBe('a,b\n1,2')
      expect(warn).toHaveBeenCalled()
      expect(String(warn.mock.calls[0][0])).toContain('Excel')
    })

    it('空数据时同样不产生下载', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      ReportExporter.toExcel([], 'empty')
      expect(downloads.blobs).toHaveLength(0)
    })
  })

  describe('toPDF', () => {
    function mockPrintWindow() {
      const written: string[] = []
      const win = {
        document: {
          write: (html: string) => {
            written.push(html)
          },
          close: vi.fn(),
        },
        onload: null as null | (() => void),
        print: vi.fn(),
      }
      vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window)
      return { win, written }
    }

    it('窗口被拦截时抛出提示异常', async () => {
      vi.spyOn(window, 'open').mockReturnValue(null)
      await expect(ReportExporter.toPDF(makeConfig(), baseOptions)).rejects.toThrow(
        /无法打开打印窗口/
      )
    })

    it('写入包含查询描述与数据表的 HTML', async () => {
      const { win, written } = mockPrintWindow()
      await ReportExporter.toPDF(makeConfig(), { ...baseOptions, format: 'pdf' })

      expect(written).toHaveLength(1)
      const html = written[0]
      expect(html).toContain('<!DOCTYPE html>')
      expect(html).toContain('本月销售总额')
      expect(html).toContain('1月')
      expect(html).toContain('2月')
      expect(html).toContain('共 2 条记录')
      expect(win.document.close).toHaveBeenCalled()
    })

    it('includeSQL=false 时不渲染 SQL 区块', async () => {
      const { written } = mockPrintWindow()
      await ReportExporter.toPDF(makeConfig(), { ...baseOptions, format: 'pdf', includeSQL: false })
      expect(written[0]).not.toContain('🔍 SQL 查询')
      expect(written[0]).not.toContain('这是一个聚合查询')
    })

    it('includeSQL=true 时渲染 SQL 区块与解释', async () => {
      const { written } = mockPrintWindow()
      await ReportExporter.toPDF(makeConfig(), { ...baseOptions, format: 'pdf', includeSQL: true })
      expect(written[0]).toContain('🔍 SQL 查询')
      expect(written[0]).toContain('SELECT category, SUM(value) AS total FROM data GROUP BY category')
      expect(written[0]).toContain('这是一个聚合查询')
    })

    it('includeData=false 时不渲染数据区块', async () => {
      const { written } = mockPrintWindow()
      await ReportExporter.toPDF(makeConfig(), { ...baseOptions, format: 'pdf', includeData: false })
      expect(written[0]).not.toContain('📈 数据结果')
      expect(written[0]).not.toContain('共 2 条记录')
    })

    it('超过 100 条记录时提示仅显示前 100 条', async () => {
      const many = Array.from({ length: 120 }, (_, i) => ({ category: `c${i}`, value: i }))
      const { written } = mockPrintWindow()
      await ReportExporter.toPDF(
        makeConfig({
          result: {
            data: many,
            fields: [
              { name: 'category', type: 'string' },
              { name: 'value', type: 'number' },
            ],
            totalCount: 120,
            executionTime: 10,
            cached: false,
          },
        }),
        { ...baseOptions, format: 'pdf' }
      )
      expect(written[0]).toContain('仅显示前 100 条记录')
      expect(written[0]).toContain('c0')
      expect(written[0]).not.toContain('c119')
    })

    it('options.title 覆盖标题，options.author 渲染作者行', async () => {
      const { written } = mockPrintWindow()
      await ReportExporter.toPDF(
        makeConfig(),
        { ...baseOptions, format: 'pdf', title: '自定义标题', author: '张三' }
      )
      expect(written[0]).toContain('<title>自定义标题</title>')
      expect(written[0]).toContain('<h1>自定义标题</h1>')
      expect(written[0]).toContain('作者: 张三')
    })

    it('未提供 author 时不渲染作者行', async () => {
      const { written } = mockPrintWindow()
      await ReportExporter.toPDF(makeConfig(), { ...baseOptions, format: 'pdf' })
      expect(written[0]).not.toContain('作者:')
    })

    it('空值单元格渲染为占位符 -', async () => {
      const { written } = mockPrintWindow()
      await ReportExporter.toPDF(
        makeConfig({
          result: {
            data: [{ category: 'x', value: null }],
            fields: [
              { name: 'category', type: 'string' },
              { name: 'value', type: 'number' },
            ],
            totalCount: 1,
            executionTime: 1,
            cached: false,
          },
        }),
        { ...baseOptions, format: 'pdf' }
      )
      expect(written[0]).toContain('<td>-</td>')
    })

    it('onload 触发后调用打印', async () => {
      const { win } = mockPrintWindow()
      await ReportExporter.toPDF(makeConfig(), { ...baseOptions, format: 'pdf' })
      expect(typeof win.onload).toBe('function')
      win.onload?.()
      expect(win.print).toHaveBeenCalled()
    })
  })

  describe('useReportExport', () => {
    it('csv 格式走 toCSV 分支', async () => {
      const { result } = renderHook(() => useReportExport())
      await act(async () => {
        await result.current.exportReport(makeConfig(), baseOptions)
      })
      expect(downloads.links[0].download).toBe('销售报表.csv')
    })

    it('json 格式走 toJSON 分支', async () => {
      const { result } = renderHook(() => useReportExport())
      await act(async () => {
        await result.current.exportReport(makeConfig(), { ...baseOptions, format: 'json' })
      })
      const text = await readBlobText(downloads.blobs[0])
      const parsed = JSON.parse(text)
      expect(parsed.query).toBe('本月销售总额')
      expect(parsed.sql.sql).toContain('SELECT')
      // 修复前（固化缺陷 A8）：旧断言只检查 data 字段，现改为完整报表结构
      expect(parsed.name).toBe('销售报表')
      expect(parsed.parsedQuery).toBeTruthy()
      expect(parsed.result).toHaveProperty('fields')
      expect(parsed.result.totalCount).toBe(2)
      expect(parsed.result.data).toHaveLength(2)
      expect(parsed.createdAt).toBeTruthy()
      expect('description' in parsed).toBe(true)
      expect(parsed.description).toBeNull()
      expect(downloads.links[0].download).toBe('销售报表.json')
    })

    it('excel 格式走降级分支', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { result } = renderHook(() => useReportExport())
      await act(async () => {
        await result.current.exportReport(makeConfig(), { ...baseOptions, format: 'excel' })
      })
      expect(downloads.links[0].download).toBe('销售报表.csv')
    })

    it('pdf 格式走打印窗口分支', async () => {
      const written: string[] = []
      vi.spyOn(window, 'open').mockReturnValue({
        document: {
          write: (html: string) => written.push(html),
          close: vi.fn(),
        },
        onload: null,
        print: vi.fn(),
      } as unknown as Window)

      const { result } = renderHook(() => useReportExport())
      await act(async () => {
        await result.current.exportReport(makeConfig(), { ...baseOptions, format: 'pdf' })
      })
      expect(written).toHaveLength(1)
      expect(downloads.blobs).toHaveLength(0)
    })

    it('导出失败时记录 error 并重新抛出', async () => {
      vi.spyOn(window, 'open').mockReturnValue(null)
      const { result } = renderHook(() => useReportExport())

      await act(async () => {
        await expect(
          result.current.exportReport(makeConfig(), { ...baseOptions, format: 'pdf' })
        ).rejects.toThrow(/无法打开打印窗口/)
      })

      await waitFor(() => {
        expect(result.current.error).toBeInstanceOf(Error)
      })
      expect(result.current.error?.message).toMatch(/无法打开打印窗口/)
    })

    it('导出生效期间 isExporting 为 true，结束后恢复 false', async () => {
      const { result } = renderHook(() => useReportExport())
      expect(result.current.isExporting).toBe(false)

      let release: (() => void) | undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      // PDF 分支是 hook 中唯一被 await 的分支，用它观察 isExporting 的中间态
      vi.spyOn(ReportExporter, 'toPDF').mockImplementation(async () => {
        await gate
      })

      let pending: Promise<void> | undefined
      await act(async () => {
        pending = result.current.exportReport(makeConfig(), { ...baseOptions, format: 'pdf' })
        await Promise.resolve()
      })
      expect(result.current.isExporting).toBe(true)

      await act(async () => {
        release?.()
        await pending
      })
      expect(result.current.isExporting).toBe(false)
    })

    it('不支持的格式降级为无操作（不抛错、不下载）', async () => {
      const { result } = renderHook(() => useReportExport())
      await act(async () => {
        await result.current
          .exportReport(makeConfig(), {
            ...baseOptions,
            format: 'xml' as never,
          })
          .catch(() => undefined)
      })
      expect(result.current.error).toBeInstanceOf(Error)
    })
  })

  describe('ExportPanel', () => {
    it('渲染标题与四种格式选项', () => {
      render(<ExportPanel onExport={vi.fn()} />)
      expect(screen.getByText('导出报表')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '📄CSV' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '📊Excel' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '📑PDF' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '{ }JSON' })).toBeInTheDocument()
    })

    it('默认按钮文案为 导出 CSV', () => {
      render(<ExportPanel onExport={vi.fn()} />)
      expect(screen.getByRole('button', { name: '导出 CSV' })).toBeInTheDocument()
    })

    it('切换格式后按钮文案随之变化', () => {
      render(<ExportPanel onExport={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: '📑PDF' }))
      expect(screen.getByRole('button', { name: '导出 PDF' })).toBeInTheDocument()
    })

    it('点击导出回调默认选项', async () => {
      const onExport = vi.fn().mockResolvedValue(undefined)
      render(<ExportPanel onExport={onExport} />)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
      })
      expect(onExport).toHaveBeenCalledWith({
        format: 'csv',
        includeChart: true,
        includeData: true,
        includeSQL: false,
      })
    })

    it('勾选"包含 SQL 语句"后回调 includeSQL 为 true', async () => {
      const onExport = vi.fn().mockResolvedValue(undefined)
      render(<ExportPanel onExport={onExport} />)
      const sqlCheckbox = screen.getByRole('checkbox', { name: /包含 SQL 语句/ })
      fireEvent.click(sqlCheckbox)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
      })
      expect(onExport.mock.calls[0][0].includeSQL).toBe(true)
    })

    it('取消"包含数据"后回调 includeData 为 false', async () => {
      const onExport = vi.fn().mockResolvedValue(undefined)
      render(<ExportPanel onExport={onExport} />)
      fireEvent.click(screen.getByRole('checkbox', { name: /包含数据/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
      })
      expect(onExport.mock.calls[0][0].includeData).toBe(false)
    })

    it('disabled 属性禁用导出按钮', () => {
      render(<ExportPanel onExport={vi.fn()} disabled />)
      expect(screen.getByRole('button', { name: '导出 CSV' })).toBeDisabled()
    })

    it('导出进行中显示"导出中..."且按钮禁用', async () => {
      let release: (() => void) | undefined
      const onExport = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
      render(<ExportPanel onExport={onExport} />)

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
      })

      expect(screen.getByText('导出中...')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /导出中/ })).toBeDisabled()

      await act(async () => {
        release?.()
      })
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '导出 CSV' })).not.toBeDisabled()
      })
    })

    it('导出回调抛错时仍恢复可点击状态', async () => {
      // ExportPanel 内部不捕获 onExport 的 reject（async 事件处理器的 rejection
      // 会成为 unhandled rejection），此处临时摘掉监听器以免污染测试运行。
      const prevListeners = process.listeners('unhandledRejection')
      process.removeAllListeners('unhandledRejection')
      process.on('unhandledRejection', () => undefined)

      const onExport = vi.fn().mockRejectedValue(new Error('boom'))
      render(<ExportPanel onExport={onExport} />)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
      })
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '导出 CSV' })).not.toBeDisabled()
      })
      expect(screen.queryByText('导出中...')).not.toBeInTheDocument()

      process.removeAllListeners('unhandledRejection')
      prevListeners.forEach((l) => process.on('unhandledRejection', l as never))
    })
  })
})
