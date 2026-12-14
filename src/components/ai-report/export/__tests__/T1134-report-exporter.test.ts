/**
 * @fileoverview T1134 报表导出器直测
 * @description
 * 被测：`src/components/ai-report/export/ReportExporter.tsx` 的 `ReportExporter` 静态类
 * （CSV / JSON / Excel 降级 / PDF 打印）以及 `useReportExport` Hook 的分发逻辑。
 *
 * 桩点边界最小化：只桩真正的浏览器边界
 * —— `URL.createObjectURL` / `URL.revokeObjectURL`（jsdom 无实现）、
 * `HTMLAnchorElement.prototype.click`（触发真实导航）、
 * `window.open`（打印窗口）、`console.warn` / `console.log`。
 * CSV/JSON/HTML 的**内容拼装逻辑全部真跑**，断言针对当前真实行为。
 *
 * 已知并锁定的真实怪癖见文件末尾 `KNOWN_QUIRKS` 常量与 T1134_报告.md。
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
} from '../../types'

/* ------------------------------------------------------------------ */
/* 事件记录器：用于断言 downloadFile 的内部调用顺序                    */
/* ------------------------------------------------------------------ */

interface DownloadCapture {
  events: string[]
  blobs: Blob[]
  link: HTMLAnchorElement | null
}

let cap: DownloadCapture

/** 构造一个 jsdom 环境下的假下载产物记录器 */
function makeCapture(): DownloadCapture {
  return { events: [], blobs: [], link: null }
}

/* ------------------------------------------------------------------ */
/* 测试夹具                                                             */
/* ------------------------------------------------------------------ */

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
    chartConfig: {
      type: 'bar',
      title: '月度销售',
      series: [{ name: 'total', field: 'amount' }],
      responsive: true,
    },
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
    includeSQL: false,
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

/** 构造假打印窗口，并通过 unknown 收窄转为 Window 类型 */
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

/* ------------------------------------------------------------------ */
/* 生命周期                                                             */
/* ------------------------------------------------------------------ */

beforeEach(() => {
  cap = makeCapture()

  // 1) URL.createObjectURL / revokeObjectURL：jsdom 无实现，桩成可观测实现
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: (blob: Blob): string => {
      cap.events.push('createObjectURL')
      cap.blobs.push(blob)
      return 'blob:t1134-mock-url'
    },
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: (_url: string): void => {
      cap.events.push('revokeObjectURL')
    },
  })

  // 2) document.createElement('a')：记录创建事件，元素仍为真实 jsdom 元素
  const originalCreateElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(
    ((tagName: string) => {
      if (tagName === 'a') cap.events.push('createElement:a')
      return originalCreateElement(tagName)
    }) as typeof document.createElement
  )

  // 3) document.body.appendChild / removeChild：记录顺序，真实挂载
  const originalAppend = document.body.appendChild.bind(document.body)
  vi.spyOn(document.body, 'appendChild').mockImplementation(((node: Node) => {
    cap.events.push('appendChild')
    if (node instanceof HTMLAnchorElement) cap.link = node
    return originalAppend(node)
  }) as typeof document.body.appendChild)

  const originalRemove = document.body.removeChild.bind(document.body)
  vi.spyOn(document.body, 'removeChild').mockImplementation(((child: Node) => {
    cap.events.push('removeChild')
    return originalRemove(child)
  }) as typeof document.body.removeChild)

  // 4) 真实 click 会触发 jsdom "navigation not implemented"，桩成只记录
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    cap.events.push('click')
  })

  // 5) console 副作用桩
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/* ------------------------------------------------------------------ */
/* 1. toCSV —— 逐分支锁死                                              */
/* ------------------------------------------------------------------ */

describe('ReportExporter.toCSV', () => {
  it('空数组时静默返回：既不创建 Blob 也不创建任何 <a> 链接（真实怪癖：无任何输出）', () => {
    ReportExporter.toCSV([], 'empty')

    // 空数组直接 return —— 没有任何下载副作用
    expect(cap.blobs).toHaveLength(0)
    expect(cap.events).toEqual([])
  })

  it('表头只取第一行的 key，后续行多出的 key 被忽略', async () => {
    ReportExporter.toCSV(
      [
        { a: '1', b: '2' },
        { a: '3', b: '4', c: 'ignored' },
      ],
      'r'
    )

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe('a,b\n1,2\n3,4')
  })

  it('后续行缺少的 key 渲染为空串（不会变成 undefined 文本）', async () => {
    ReportExporter.toCSV([{ a: '1', b: '2' }, { a: '3' }], 'r')

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe('a,b\n1,2\n3,')
  })

  it('值为 null / undefined 时渲染为空串', async () => {
    ReportExporter.toCSV([{ a: null, b: undefined, c: 0 }], 'r')

    const blob = cap.blobs[0]
    // 0 是有效值，必须与 null/undefined 区分开
    expect(await blob.text()).toBe('a,b,c\n,,0')
  })

  it('字符串含逗号时用双引号包裹', async () => {
    ReportExporter.toCSV([{ a: 'x,y', b: 'plain' }], 'r')

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe('a,b\n"x,y",plain')
  })

  it('A1: 字符串内部的双引号按 RFC 4180 双写转义', async () => {
    ReportExporter.toCSV([{ a: 'say "hi", now' }], 'r')

    const blob = cap.blobs[0]
    // 修复前（固化缺陷）：'a\n"say "hi", now"' —— 非法 CSV，Excel 打开错列
    expect(await blob.text()).toBe('a\n"say ""hi"", now"')
  })

  it('数字与布尔值按 String(value) 渲染', async () => {
    ReportExporter.toCSV([{ n: 42, f: 3.5, t: true, b: false }], 'r')

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe('n,f,t,b\n42,3.5,true,false')
  })

  it('文件名后缀为 .csv，mime 为 text/csv;charset=utf-8;', () => {
    ReportExporter.toCSV([{ a: '1' }], 'report')

    expect(cap.link?.getAttribute('download')).toBe('report.csv')
    expect(cap.blobs[0].type).toBe('text/csv;charset=utf-8;')
  })

  it('downloadFile 内部顺序：createObjectURL → createElement(a) → appendChild → click → removeChild → revokeObjectURL', () => {
    ReportExporter.toCSV([{ a: '1' }], 'r')

    expect(cap.events).toEqual([
      'createObjectURL',
      'createElement:a',
      'appendChild',
      'click',
      'removeChild',
      'revokeObjectURL',
    ])
  })

  it('下载链接的 href 就是 createObjectURL 返回的 URL', () => {
    ReportExporter.toCSV([{ a: '1' }], 'r')

    expect(cap.link?.getAttribute('href')).toBe('blob:t1134-mock-url')
  })

  it('多行数据以换行符连接，且行数 = 数据行数 + 1（表头行）', async () => {
    ReportExporter.toCSV([{ a: '1' }, { a: '2' }, { a: '3' }], 'r')

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe('a\n1\n2\n3')
  })
})

/* ------------------------------------------------------------------ */
/* 2. toJSON                                                            */
/* ------------------------------------------------------------------ */

describe('ReportExporter.toJSON', () => {
  it('内容为 JSON.stringify(data, null, 2)（缩进 2 空格）', async () => {
    const payload = { a: 1, b: [1, 2], c: { d: 'x' } }
    ReportExporter.toJSON(payload, 'r')

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe(JSON.stringify(payload, null, 2))
    expect(await blob.text()).toContain('\n  "a": 1')
  })

  it('文件名后缀为 .json，mime 为 application/json', () => {
    ReportExporter.toJSON({ a: 1 }, 'report')

    expect(cap.link?.getAttribute('download')).toBe('report.json')
    expect(cap.blobs[0].type).toBe('application/json')
  })

  it('数组负载同样被缩进 2 空格美化', async () => {
    ReportExporter.toJSON([{ a: 1 }], 'r')

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe('[\n  {\n    "a": 1\n  }\n]')
  })

  it('空数组负载也会产出文件（与 toCSV 空数组静默返回的行为不一致，真实怪癖）', () => {
    ReportExporter.toJSON([], 'r')

    expect(cap.blobs).toHaveLength(1)
    expect(cap.link?.getAttribute('download')).toBe('r.json')
  })
})

/* ------------------------------------------------------------------ */
/* 3. toExcel —— 降级为 CSV                                             */
/* ------------------------------------------------------------------ */

describe('ReportExporter.toExcel', () => {
  it('降级为 CSV：文件名仍是 .csv 且 mime 是 text/csv', () => {
    ReportExporter.toExcel([{ a: '1' }], 'report')

    expect(cap.link?.getAttribute('download')).toBe('report.csv')
    expect(cap.blobs[0].type).toBe('text/csv;charset=utf-8;')
  })

  it('降级后 console.warn 提示未安装 xlsx 库', () => {
    ReportExporter.toExcel([{ a: '1' }], 'r')

    expect(console.warn).toHaveBeenCalledTimes(1)
    const msg = vi.mocked(console.warn).mock.calls[0]?.[0]
    expect(String(msg)).toContain('xlsx')
  })

  it('空数组同样静默无输出（继承 toCSV 的空数组怪癖）', () => {
    ReportExporter.toExcel([], 'r')

    expect(cap.blobs).toHaveLength(0)
    // 警告依然打印
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it('导出的 CSV 内容与直接调用 toCSV 完全一致', async () => {
    ReportExporter.toExcel([{ a: 'x,y' }], 'r')

    const blob = cap.blobs[0]
    expect(await blob.text()).toBe('a\n"x,y"')
  })
})

/* ------------------------------------------------------------------ */
/* 4. toPDF —— 打印窗口与 HTML 生成                                     */
/* ------------------------------------------------------------------ */

describe('ReportExporter.toPDF', () => {
  it('window.open 返回 null 时抛错，错误信息提示检查弹窗设置', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)

    await expect(
      ReportExporter.toPDF(makeConfig(), makeOptions())
    ).rejects.toThrow(/无法打开打印窗口/)
  })

  it('window.open 以空串与 _blank 打开新窗口', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(makePrintWindow().win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    expect(openSpy).toHaveBeenCalledWith('', '_blank')
  })

  it('正常路径：写入 HTML 后调用 document.close()', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    expect(state.written).toHaveLength(1)
    expect(state.closed).toBe(1)
  })

  it('打印在 onload 回调里触发：write/close 之后手动调用 onload 才 print', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    // 尚未触发 onload，print 未被调用
    expect(state.printed).toBe(0)
    expect(typeof state.onload).toBe('function')

    state.onload?.()
    expect(state.printed).toBe(1)
  })

  it('A6: toPDF 不再把导出选项打进 console（生产控制台泄漏已修复）', async () => {
    const { win } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    // 修复前（固化缺陷）：toPDF 调用了 console.log('PDF 导出选项:', options)
    expect(console.log).not.toHaveBeenCalled()
  })

  it('HTML 标题与 h1 使用 options.title（缺省时回落到 config.name）', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ title: '自定义标题' }))

    expect(state.written[0]).toContain('<title>自定义标题</title>')
    expect(state.written[0]).toContain('<h1>自定义标题</h1>')
  })

  it('options.title 为空串时回落到 config.name（真实怪癖：空串被当作缺省）', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ title: '' }))

    expect(state.written[0]).toContain('<title>月度销售报表</title>')
  })

  it('HTML 中包含查询描述（原始自然语言 query）', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    expect(state.written[0]).toContain('统计月度销售额')
    expect(state.written[0]).toContain('查询描述')
  })

  it('includeSQL 为 true 时才渲染 SQL 区块', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeSQL: true }))

    expect(state.written[0]).toContain('SQL 查询')
    expect(state.written[0]).toContain('SELECT name FROM orders')
    expect(state.written[0]).toContain('按月聚合订单金额')
  })

  it('includeSQL 为 false（默认）时不渲染 SQL 区块', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeSQL: false }))

    expect(state.written[0]).not.toContain('SQL 查询')
    expect(state.written[0]).not.toContain('SELECT name FROM orders')
  })

  it('生成时间使用 createdAt.toLocaleString(\'zh-CN\') 渲染', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)
    const config = makeConfig()

    await ReportExporter.toPDF(config, makeOptions())

    expect(state.written[0]).toContain(config.createdAt.toLocaleString('zh-CN'))
    expect(state.written[0]).toContain('生成时间:')
  })

  it('includeData 为 true 时渲染数据区块：总条数 + 表头 + 数据行', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)
    const config = makeConfig()

    await ReportExporter.toPDF(config, makeOptions({ includeData: true }))

    expect(state.written[0]).toContain('数据结果')
    expect(state.written[0]).toContain('共 1 条记录')
    expect(state.written[0]).toContain('<th>name</th>')
    expect(state.written[0]).toContain('<td>张三</td>')
  })

  it('includeData 为 false 时不渲染数据区块', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ includeData: false }))

    expect(state.written[0]).not.toContain('数据结果')
    expect(state.written[0]).not.toContain('共 1 条记录')
  })

  it('数据行缺失字段时渲染占位符 -', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)
    const config = makeConfig({
      result: {
        data: [{ other: 'x' }],
        fields: [{ name: 'name', type: 'string' }],
        totalCount: 1,
        executionTime: 1,
        cached: false,
      },
    })

    await ReportExporter.toPDF(config, makeOptions({ includeData: true }))

    expect(state.written[0]).toContain('<td>-</td>')
  })

  it('数据超过 100 条时只渲染前 100 条并给出提示（真实怪癖：静默截断）', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)
    const data = Array.from({ length: 120 }, (_, i) => ({ name: `n${i}` }))
    const config = makeConfig({
      result: {
        data,
        fields: [{ name: 'name', type: 'string' }],
        totalCount: 120,
        executionTime: 1,
        cached: false,
      },
    })

    await ReportExporter.toPDF(config, makeOptions({ includeData: true }))

    expect(state.written[0]).toContain('<td>n0</td>')
    expect(state.written[0]).toContain('<td>n99</td>')
    expect(state.written[0]).not.toContain('<td>n100</td>')
    expect(state.written[0]).toContain('仅显示前 100 条记录')
  })

  it('恰好 100 条时不显示"仅显示前 100 条"提示（边界：> 100 才提示）', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)
    const data = Array.from({ length: 100 }, (_, i) => ({ name: `n${i}` }))
    const config = makeConfig({
      result: {
        data,
        fields: [{ name: 'name', type: 'string' }],
        totalCount: 100,
        executionTime: 1,
        cached: false,
      },
    })

    await ReportExporter.toPDF(config, makeOptions({ includeData: true }))

    expect(state.written[0]).not.toContain('仅显示前 100 条记录')
  })

  it('options.author 存在时渲染作者行，缺省时不渲染', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions({ author: '宋琢' }))
    expect(state.written[0]).toContain('作者: 宋琢')

    const second = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(second.win)
    await ReportExporter.toPDF(makeConfig(), makeOptions())
    expect(second.state.written[0]).not.toContain('作者:')
  })

  it('HTML 是完整的 <!DOCTYPE html> 文档并带固定页脚', async () => {
    const { win, state } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    expect(state.written[0].startsWith('\n<!DOCTYPE html>')).toBe(true)
    expect(state.written[0]).toContain('Generated by 7zi Studio AI Report Generator')
  })

  it('toPDF 不触发任何文件下载（只写打印窗口，不产生 Blob）', async () => {
    const { win } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)

    await ReportExporter.toPDF(makeConfig(), makeOptions())

    expect(cap.blobs).toHaveLength(0)
    expect(cap.events).toEqual([])
  })
})

/* ------------------------------------------------------------------ */
/* 5. useReportExport —— 分发与错误处理                                 */
/* ------------------------------------------------------------------ */

describe('useReportExport', () => {
  it('format 为 csv 时分发到 toCSV', async () => {
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await result.current.exportReport(makeConfig(), makeOptions({ format: 'csv' }))
    })

    expect(cap.link?.getAttribute('download')).toBe('月度销售报表.csv')
  })

  it('format 为 json 时分发到 toJSON，且负载含 query / sql / data', async () => {
    const { result } = renderHook(() => useReportExport())
    const config = makeConfig()

    await act(async () => {
      await result.current.exportReport(config, makeOptions({ format: 'json' }))
    })

    expect(cap.link?.getAttribute('download')).toBe('月度销售报表.json')
    const blob = cap.blobs[0]
    const text = await blob.text()
    const payload = JSON.parse(text) as Record<string, unknown>
    // 修复前（固化缺陷）：只检查 query / sql / data，实际应为完整报表结构（A8）
    expect(payload.name).toBe(config.name)
    expect(payload.query).toBe(config.query)
    expect(payload.sql).toEqual(config.sql)
    expect(payload.parsedQuery).toEqual(config.parsedQuery)
    expect(payload.createdAt).toBe(config.createdAt.toISOString())
    expect(payload.result).toEqual(config.result)
    expect('description' in payload).toBe(true)
    expect(payload.description).toBeNull()
    // result 内部应保留 fields / totalCount / data
    expect(payload.result.fields).toEqual(config.result.fields)
    expect(payload.result.totalCount).toBe(config.result.totalCount)
    expect(payload.result.data).toEqual(config.result.data)
    // 旧字段 data 已不再是顶层 key，改由 result.data 承载
    expect(payload.data).toBeUndefined()
  })

  it('format 为 excel 时分发到 toExcel（降级 CSV 并 warn）', async () => {
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await result.current.exportReport(makeConfig(), makeOptions({ format: 'excel' }))
    })

    expect(cap.link?.getAttribute('download')).toBe('月度销售报表.csv')
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it('format 为 pdf 时分发到 toPDF（走打印窗口而非下载）', async () => {
    const { win } = makePrintWindow()
    vi.spyOn(window, 'open').mockReturnValue(win)
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await result.current.exportReport(makeConfig(), makeOptions({ format: 'pdf' }))
    })

    expect(cap.blobs).toHaveLength(0)
    expect(window.open).toHaveBeenCalled()
  })

  it('导出失败时 error 被写入 state，且原异常被重新抛出', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await expect(
        result.current.exportReport(makeConfig(), makeOptions({ format: 'pdf' }))
      ).rejects.toThrow(/无法打开打印窗口/)
    })

    expect(result.current.error?.message).toContain('无法打开打印窗口')
  })

  it('导出结束后 isExporting 复位为 false', async () => {
    const { result } = renderHook(() => useReportExport())

    await act(async () => {
      await result.current.exportReport(makeConfig(), makeOptions({ format: 'csv' }))
    })

    expect(result.current.isExporting).toBe(false)
    expect(result.current.error).toBeNull()
  })
})
