/**
 * @fileoverview T1135 报表导出缺陷修复验证（A1–A8）
 * @description
 * 被测：`src/components/ai-report/export/ReportExporter.tsx`
 *
 * 本文件是 R225「修复轮」的**红/绿证据**：每个缺陷编号至少一条专用用例，
 * 用例名以缺陷编号开头（`A1: ...` ~ `A8: ...`），便于主管逐条核对。
 *
 * 覆盖的缺陷：
 * - A1 CSV 字段值内双引号未按 RFC 4180 双写转义
 * - A2 含换行的字段未触发引号包裹
 * - A3 打印 HTML 的动态插值零转义（HTML 注入）
 * - A4 `includeChart` 是死开关（勾了也没有图表区块）
 * - A5 `useReportExport` 的 switch 无 default，非法 format 静默成功
 * - A6 `console.log('PDF 导出选项:', options)` 泄漏生产控制台
 * - A7 数据区截断提示条件错误 + 页脚条数与展示行数不一致
 * - A8 JSON 导出负载丢字段（fields / totalCount / parsedQuery 全丢）
 *
 * 桩点边界最小化：只桩真正的浏览器边界
 * —— `URL.createObjectURL` / `URL.revokeObjectURL`、`HTMLAnchorElement.click`、
 * `window.open`（打印窗口）、`console.warn` / `console.log`。
 * CSV / JSON / HTML 的**内容拼装逻辑全部真跑**。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { ReportExporter, useReportExport } from '../ReportExporter'
import type {
  ExportOptions,
  ReportConfig,
  ParsedQuery,
  QueryResult,
  DataField,
  ChartConfig,
} from '../../types'

/* ------------------------------------------------------------------ */
/* 桩与夹具                                                             */
/* ------------------------------------------------------------------ */

let blobs: Blob[]
let links: HTMLAnchorElement[]

beforeEach(() => {
  blobs = []
  links = []

  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: (blob: Blob): string => {
      blobs.push(blob)
      return 'blob:t1135-mock-url'
    },
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: (_url: string): void => undefined,
  })

  const originalCreateElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(
    ((tagName: string) => {
      const el = originalCreateElement(tagName)
      if (tagName === 'a') links.push(el as HTMLAnchorElement)
      return el
    }) as typeof document.createElement
  )

  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** 构造最小但类型完整的 ReportConfig */
function makeConfig(overrides: Partial<ReportConfig> = {}): ReportConfig {
  const parsedQuery: ParsedQuery = {
    intent: 'aggregation',
    metrics: ['total'],
    dimensions: [],
    filters: [],
    aggregations: [{ function: 'sum', field: 'amount' }],
    confidence: 0.9,
  }
  const fields: DataField[] = [{ name: 'name', type: 'string' }]
  const result: QueryResult = {
    data: [{ name: '张三' }],
    fields,
    totalCount: 1,
    executionTime: 12,
    cached: false,
  }
  const chartConfig: ChartConfig = {
    type: 'bar',
    title: '月度销售',
    series: [{ name: 'total', field: 'amount' }],
    responsive: true,
  }
  return {
    id: 'report-1',
    name: '月度销售报表',
    query: '统计月度销售额',
    parsedQuery,
    sql: {
      sql: 'SELECT name FROM orders',
      params: {},
      explanation: '按月聚合订单金额',
      warnings: [],
    },
    chartConfig,
    result,
    createdAt: new Date('2024-01-15T08:00:00Z'),
    updatedAt: new Date('2024-01-16T08:00:00Z'),
    createdBy: 'tester',
    isPublic: false,
    tags: [],
    ...overrides,
  }
}

/** 构造最小但类型完整的 ExportOptions */
function makeOptions(overrides: Partial<ExportOptions> = {}): ExportOptions {
  return {
    format: 'pdf',
    includeChart: true,
    includeData: true,
    includeSQL: true,
    ...overrides,
  }
}

/** 假打印窗口：记录 write/close/print 调用 */
interface FakePrintWindow {
  written: string[]
  closed: number
  printed: number
  onload: (() => void) | null
  document: {
    write: (html: string) => void
    close: () => void
  }
  print: () => void
}

function makePrintWindow(): { win: Window; state: FakePrintWindow } {
  const state: FakePrintWindow = {
    written: [],
    closed: 0,
    printed: 0,
    onload: null,
    document: {
      write: (html: string) => {
        state.written.push(html)
      },
      close: () => {
        state.closed += 1
      },
    },
    print: () => {
      state.printed += 1
    },
  }
  const win = state as unknown as Window
  return { win, state }
}

/** 读取第 0 个 Blob 的文本内容 */
async function readBlobText(index = 0): Promise<string> {
  const blob = blobs[index]
  if (!blob) throw new Error(`没有第 ${index} 个 Blob`)
  return blob.text()
}

/* ------------------------------------------------------------------ */
/* A1 —— CSV 双引号转义                                                */
/* ------------------------------------------------------------------ */

describe('T1135 A1/A2 —— CSV 字段转义', () => {
  it('A1: 字段值内的双引号按 RFC 4180 双写转义（" → ""）并整体用双引号包裹', async () => {
    ReportExporter.toCSV([{ a: 'say "hi", now' }], 'r')

    // 修复前产出：`"say "hi", now"`（非法 CSV，Excel 打开错列）
    expect(await readBlobText()).toBe('a\n"say ""hi"", now"')
  })

  it('A1: 仅含双引号（不含逗号）的字段同样被引号包裹且双写', async () => {
    ReportExporter.toCSV([{ a: 'say "hi"' }], 'r')

    expect(await readBlobText()).toBe('a\n"say ""hi"""')
  })

  it('A1: 多个特殊字符组合（逗号 + 引号 + 换行）一次性正确转义', async () => {
    ReportExporter.toCSV([{ a: 'a,"b"\nc' }], 'r')

    expect(await readBlobText()).toBe('a\n"a,""b""\nc"')
  })

  it('A2: 含换行符的字段被双引号包裹（换行保留在引号内，不再拆行）', async () => {
    ReportExporter.toCSV([{ a: 'line1\nline2', b: 'plain' }], 'r')

    // 修复前：`a,b\nline1\nline2,plain`（行结构被拆开）
    expect(await readBlobText()).toBe('a,b\n"line1\nline2",plain')
  })

  it('A2: 含回车符的字段同样触发引号包裹', async () => {
    ReportExporter.toCSV([{ a: 'line1\r\nline2' }], 'r')

    expect(await readBlobText()).toBe('a\n"line1\r\nline2"')
  })

  it('A1: 不含特殊字符的普通字符串保持原样（不被多余引号包裹）', async () => {
    ReportExporter.toCSV([{ a: 'plain' }], 'r')

    expect(await readBlobText()).toBe('a\nplain')
  })
})

/* ------------------------------------------------------------------ */
/* A3 —— 打印 HTML 插值转义                                            */
/* ------------------------------------------------------------------ */

describe('T1135 A3 —— 打印 HTML 转义', () => {
  it('A3: options.title 中的 <script> 被转义，产物不含原始脚本片段', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(
      makeConfig(),
      makeOptions({ title: '<script>alert(1)</script>' })
    )

    const html = state.written[0]
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('</script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('A3: options.author 中的 <img onerror=...> 被转义', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(
      makeConfig(),
      makeOptions({ author: '<img src=x onerror=alert(1)>' })
    )

    const html = state.written[0]
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  it('A3: config.name 中的 HTML 被转义', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(
      makeConfig({ name: '<b>名称</b>' }),
      makeOptions()
    )

    const html = state.written[0]
    expect(html).not.toContain('<b>名称</b>')
    expect(html).toContain('&lt;b&gt;')
  })

  it('A3: query 中的 <script> 被转义', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(
      makeConfig({ query: '<script>alert("q")</script>' }),
      makeOptions()
    )

    const html = state.written[0]
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('A3: sql.sql 中的 <script> 被转义', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const config = makeConfig()
    await ReportExporter.toPDF(
      {
        ...config,
        sql: { ...config.sql, sql: "SELECT '<script>alert(1)</script>'" },
      },
      makeOptions({ includeSQL: true })
    )

    const html = state.written[0]
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('A3: sql.explanation 中的 <script> 被转义', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const config = makeConfig()
    await ReportExporter.toPDF(
      {
        ...config,
        sql: { ...config.sql, explanation: '<script>alert("e")</script>' },
      },
      makeOptions({ includeSQL: true })
    )

    const html = state.written[0]
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('A3: 列名（<th>）中的 HTML 被转义', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const config = makeConfig()
    await ReportExporter.toPDF(
      {
        ...config,
        result: {
          ...config.result,
          fields: [{ name: '<script>col</script>', type: 'string' }],
          data: [{ '<script>col</script>': 'v' }],
        },
      },
      makeOptions()
    )

    const html = state.written[0]
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('A3: 单元格值（<td>）中的 HTML 被转义', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const config = makeConfig()
    await ReportExporter.toPDF(
      {
        ...config,
        result: {
          ...config.result,
          fields: [{ name: 'name', type: 'string' }],
          data: [{ name: '<img src=x onerror=alert(1)>' }],
        },
      },
      makeOptions()
    )

    const html = state.written[0]
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  it('A3: 双引号与单引号被转义为实体（避免属性上下文逃逸）', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(
      makeConfig(),
      makeOptions({ title: `he said "hi" & it's` })
    )

    const html = state.written[0]
    expect(html).toContain('&quot;hi&quot;')
    expect(html).toContain('&amp;')
    expect(html).toContain('&#39;')
  })
})

/* ------------------------------------------------------------------ */
/* A4 —— includeChart 死开关                                            */
/* ------------------------------------------------------------------ */

describe('T1135 A4 —— includeChart 开关生效', () => {
  it('A4: includeChart=true 且存在 chartConfig 时输出图表区块', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeChart: true }))

    const html = state.written[0]
    expect(html).toContain('chart-container')
    // 图表区块标注了数据来源
    expect(html).toContain('数据来源')
  })

  it('A4: includeChart=false 时不输出图表区块', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeChart: false }))

    expect(state.written[0]).not.toContain('chart-container')
  })

  it('A4: includeChart=true 与 false 生成的 HTML 逐字节不同', async () => {
    const first = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(first.win)
    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeChart: true }))

    const second = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(second.win)
    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeChart: false }))

    expect(first.state.written[0]).not.toBe(second.state.written[0])
  })

  it('A4: chartConfig 缺失时即使 includeChart=true 也不输出图表区块', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const config = makeConfig()
    // 通过 unknown 收窄构造「运行时缺失 chartConfig」的边界（ReportConfig 类型
    // 上 chartConfig 必填，但真实数据可能来自反序列化/旧版本，运行时可能缺失）
    const brokenConfig = {
      ...config,
      chartConfig: undefined,
    } as unknown as ReportConfig

    await ReportExporter.toPDF(brokenConfig, makeOptions({ includeChart: true }))

    expect(state.written[0]).not.toContain('chart-container')
  })

  it('A4: 图表区块包含 chartConfig 的标题与类型（内容可观测）', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeChart: true }))

    const html = state.written[0]
    expect(html).toContain('月度销售')
    expect(html).toContain('bar')
  })
})

/* ------------------------------------------------------------------ */
/* A5 —— 非法 format 不得静默成功                                      */
/* ------------------------------------------------------------------ */

describe('T1135 A5 —— 非法 format 抛错', () => {
  it('A5: 非法 format 抛出 Error（不再静默什么都不做）', async () => {
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await expect(
        result.current.exportReport(
          makeConfig(),
          makeOptions({ format: 'xml' as never })
        )
      ).rejects.toThrow(/不支持的导出格式/)
    })
  })

  it('A5: 非法 format 时不产生任何下载产物', async () => {
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await result.current
        .exportReport(makeConfig(), makeOptions({ format: 'xml' as never }))
        .catch(() => undefined)
    })

    expect(blobs).toHaveLength(0)
    expect(links).toHaveLength(0)
  })

  it('A5: 非法 format 的错误被写入 hook 的 error state 并原样抛出', async () => {
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await expect(
        result.current.exportReport(
          makeConfig(),
          makeOptions({ format: 'xml' as never })
        )
      ).rejects.toThrow(/不支持的导出格式/)
    })

    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.error?.message).toMatch(/不支持的导出格式/)
    expect(result.current.isExporting).toBe(false)
  })
})

/* ------------------------------------------------------------------ */
/* A6 —— 生产控制台泄漏                                                */
/* ------------------------------------------------------------------ */

describe('T1135 A6 —— 移除 PDF 导出选项日志', () => {
  it('A6: toPDF 不再把导出选项打进 console（不调用 console.log）', async () => {
    const { win } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    expect(console.log).not.toHaveBeenCalled()
  })

  it('A6: toExcel 的 console.warn 降级提示保留（那是给用户的必要提示）', () => {
    ReportExporter.toExcel([{ a: '1' }], 'r')

    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(String(vi.mocked(console.warn).mock.calls[0]?.[0])).toContain('xlsx')
  })
})

/* ------------------------------------------------------------------ */
/* A7 —— 截断提示条件                                                  */
/* ------------------------------------------------------------------ */

describe('T1135 A7 —— 数据截断提示与条数一致性', () => {
  it('A7: totalCount 大于本次取回条数时也显示「仅显示前 100 条」提示', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const config = makeConfig()
    await ReportExporter.toPDF(
      {
        ...config,
        result: {
          data: [{ name: 'n0' }, { name: 'n1' }],
          fields: [{ name: 'name', type: 'string' }],
          totalCount: 500,
          executionTime: 1,
          cached: false,
        },
      },
      makeOptions()
    )

    const html = state.written[0]
    // 修复前：`result.data.length > 100` 为 false → 提示缺失
    expect(html).toContain('仅显示前 100 条记录')
    // 页脚声明条数取 totalCount
    expect(html).toContain('共 500 条记录')
  })

  it('A7: 展示行数与 totalCount 一致时不显示截断提示', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const data = Array.from({ length: 100 }, (_, i) => ({ name: `n${i}` }))
    const config = makeConfig()
    await ReportExporter.toPDF(
      {
        ...config,
        result: {
          data,
          fields: [{ name: 'name', type: 'string' }],
          totalCount: 100,
          executionTime: 1,
          cached: false,
        },
      },
      makeOptions()
    )

    expect(state.written[0]).not.toContain('仅显示前 100 条记录')
  })

  it('A7: 截断到 100 行时页脚条数仍为 totalCount 且提示同时出现', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    const data = Array.from({ length: 120 }, (_, i) => ({ name: `n${i}` }))
    const config = makeConfig()
    await ReportExporter.toPDF(
      {
        ...config,
        result: {
          data,
          fields: [{ name: 'name', type: 'string' }],
          totalCount: 120,
          executionTime: 1,
          cached: false,
        },
      },
      makeOptions()
    )

    const html = state.written[0]
    expect(html).toContain('<td>n0</td>')
    expect(html).toContain('<td>n99</td>')
    expect(html).not.toContain('<td>n100</td>')
    expect(html).toContain('共 120 条记录')
    expect(html).toContain('仅显示前 100 条记录')
  })
})

/* ------------------------------------------------------------------ */
/* A8 —— JSON 负载完整                                                 */
/* ------------------------------------------------------------------ */

describe('T1135 A8 —— JSON 导出负载完整', () => {
  it('A8: JSON 负载含 name / query / sql / parsedQuery / result / createdAt', async () => {
    const { result } = renderHook(() => useReportExport())
    const config = makeConfig()

    await act(async () => {
      await result.current.exportReport(config, makeOptions({ format: 'json' }))
    })

    const payload = JSON.parse(await readBlobText()) as Record<string, unknown>
    expect(payload.name).toBe(config.name)
    expect(payload.query).toBe(config.query)
    expect(payload.sql).toEqual(config.sql)
    expect(payload.parsedQuery).toEqual(config.parsedQuery)
    expect(payload.createdAt).toBe(config.createdAt.toISOString())
  })

  it('A8: JSON 负载的 result 含 fields 与 totalCount（原缺陷中全部丢失）', async () => {
    const { result } = renderHook(() => useReportExport())
    const config = makeConfig()

    await act(async () => {
      await result.current.exportReport(config, makeOptions({ format: 'json' }))
    })

    const payload = JSON.parse(await readBlobText()) as {
      result: { fields: unknown[]; totalCount: number; data: unknown[] }
    }
    expect(payload.result.fields).toEqual(config.result.fields)
    expect(payload.result.totalCount).toBe(config.result.totalCount)
    expect(payload.result.data).toEqual(config.result.data)
  })

  it('A8: 可选字段缺失时用 null 占位（description 缺省 → null）', async () => {
    const { result } = renderHook(() => useReportExport())
    const config = makeConfig()

    await act(async () => {
      await result.current.exportReport(config, makeOptions({ format: 'json' }))
    })

    const payload = JSON.parse(await readBlobText()) as Record<string, unknown>
    expect('description' in payload).toBe(true)
    expect(payload.description).toBeNull()
  })
})
