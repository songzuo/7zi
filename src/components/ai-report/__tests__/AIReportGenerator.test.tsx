/**
 * @fileoverview AIReportGenerator 组件测试（T769）
 * @description
 * 覆盖：报告生成流程（输入 → 解析 → SQL → 图表配置 → 结果渲染）、
 * 章节派生（建议 / 模板 / 历史 / 图表类型）、加载态 / 错误态 / 空态、
 * 重新生成（新建）、导出入口回调契约。
 *
 * 只 mock 外部边界：navigator.clipboard、URL.createObjectURL、
 * anchor.click（浏览器下载副作用）、console（避免污染输出）。
 * 解析 / SQL 生成 / mock 数据生成 / 图表配置 / 渲染逻辑全部真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { AIReportGenerator, AIRaportSimple } from '../AIReportGenerator'
import type { ReportConfig } from '../types'

/**
 * 仅在需要触发 "解析失败返回 null" 分支时替换 useQueryParser 的 parse，
 * 其余导出（generateSuggestions 等）保持真实实现。
 */
const parserState = vi.hoisted(() => ({ parseReturnsNull: false }))

vi.mock('../QueryParser', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../QueryParser')>()
  return {
    ...actual,
    useQueryParser: () => {
      const hook = actual.useQueryParser()
      return {
        ...hook,
        parse: async (query: string) =>
          parserState.parseReturnsNull ? null : hook.parse(query),
      }
    },
  }
})

/** 记录被创建出来的 <a> 下载链接（用于断言文件名与 href） */
function captureDownloads() {
  const links: HTMLAnchorElement[] = []
  const blobs: Blob[] = []
  const originalCreate = document.createElement.bind(document)

  const createSpy = vi
    .spyOn(document, 'createElement')
    .mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const el = originalCreate(tagName, options)
      if (tagName === 'a') links.push(el as HTMLAnchorElement)
      return el
    }) as typeof document.createElement)

  const objectUrlSpy = vi
    .spyOn(URL, 'createObjectURL')
    .mockImplementation(((blob: Blob) => {
      blobs.push(blob)
      return 'blob:mock-url'
    }) as typeof URL.createObjectURL)

  const revokeSpy = vi
    .spyOn(URL, 'revokeObjectURL')
    .mockImplementation((() => undefined) as typeof URL.revokeObjectURL)

  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined)

  return { links, blobs, createSpy, objectUrlSpy, revokeSpy, clickSpy }
}

/** 通过 FileReader 读取 Blob 文本内容（Blob 属于外部边界，用标准 API 读取） */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

describe('AIReportGenerator', () => {
  let downloads: ReturnType<typeof captureDownloads>
  let clipboardWrite: ReturnType<typeof vi.fn>

  beforeEach(() => {
    downloads = captureDownloads()
    clipboardWrite = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function submitQuery(text: string) {
    const textarea = screen.getByPlaceholderText(/例如/)
    fireEvent.change(textarea, { target: { value: text } })
    const button = screen.getByRole('button', { name: /生成报表|处理中/ })
    await act(async () => {
      fireEvent.click(button)
    })
  }

  describe('基础渲染与输入', () => {
    it('渲染标题与说明文案', () => {
      render(<AIReportGenerator />)
      expect(screen.getByText('📊 AI 智能报表')).toBeInTheDocument()
      expect(screen.getByText(/用自然语言描述您的数据需求/)).toBeInTheDocument()
    })

    it('空查询时生成按钮禁用，输入后启用', () => {
      render(<AIReportGenerator />)
      const button = screen.getByRole('button', { name: /生成报表/ })
      expect(button).toBeDisabled()

      fireEvent.change(screen.getByPlaceholderText(/例如/), {
        target: { value: '本月销售总额' },
      })
      expect(screen.getByRole('button', { name: /生成报表/ })).not.toBeDisabled()
    })

    it('纯空白输入视为空查询，按钮保持禁用', () => {
      render(<AIReportGenerator />)
      fireEvent.change(screen.getByPlaceholderText(/例如/), { target: { value: '   ' } })
      expect(screen.getByRole('button', { name: /生成报表/ })).toBeDisabled()
    })

    it('AIRaportSimple 包装组件渲染出生成器', () => {
      render(<AIRaportSimple />)
      expect(screen.getByText('📊 AI 智能报表')).toBeInTheDocument()
    })

    it('自定义 className 透传到根节点', () => {
      const { container } = render(<AIReportGenerator className="my-custom" />)
      expect(container.firstChild).toHaveClass('my-custom')
    })
  })

  describe('模板与建议派生', () => {
    it('默认渲染 4 个模板按钮（按 title 定位）', () => {
      render(<AIReportGenerator />)
      expect(screen.getByTitle('按时间统计销售数据')).toBeInTheDocument()
      expect(screen.getByTitle('用户增长趋势分析')).toBeInTheDocument()
      expect(screen.getByTitle('订单数量和金额统计')).toBeInTheDocument()
      expect(screen.getByTitle('按地区分布统计')).toBeInTheDocument()
    })

    it('点击模板按钮把模板语句填入输入框', () => {
      render(<AIReportGenerator />)
      fireEvent.click(screen.getByTitle('按时间统计销售数据'))
      expect(screen.getByPlaceholderText(/例如/)).toHaveValue('本月销售总额')
    })

    it('自定义 templates prop 覆盖默认模板', () => {
      render(
        <AIReportGenerator
          templates={[
            {
              id: 'x',
              name: '自定义模板',
              description: '自定义描述',
              category: 'custom',
              template: '自定义查询语句',
              defaultTimeRange: 'month',
              defaultChartType: 'line',
              icon: '⭐',
            },
          ]}
        />
      )
      expect(screen.getByTitle('自定义描述')).toBeInTheDocument()
      expect(screen.queryByTitle('按时间统计销售数据')).not.toBeInTheDocument()
    })

    it('输入 1 个字符时展示默认建议（最多 3 条）', () => {
      render(<AIReportGenerator />)
      fireEvent.change(screen.getByPlaceholderText(/例如/), { target: { value: '销' } })
      expect(screen.getByRole('button', { name: '显示今天的销售总额' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '本月用户增长趋势' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '各产品类别销售占比' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '本周订单数量统计' })).not.toBeInTheDocument()
    })

    it('输入包含"销售"时派生销售类建议', () => {
      render(<AIReportGenerator />)
      fireEvent.change(screen.getByPlaceholderText(/例如/), { target: { value: '销售' } })
      expect(screen.getByRole('button', { name: '销售总额按地区分布' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '销售趋势分析' })).toBeInTheDocument()
    })

    it('点击建议按钮会更新输入框内容', () => {
      render(<AIReportGenerator />)
      fireEvent.change(screen.getByPlaceholderText(/例如/), { target: { value: '销售' } })
      fireEvent.click(screen.getByRole('button', { name: '销售排行榜' }))
      expect(screen.getByPlaceholderText(/例如/)).toHaveValue('销售排行榜')
    })

    it('空输入不渲染建议列表', () => {
      render(<AIReportGenerator />)
      expect(screen.queryByRole('button', { name: '显示今天的销售总额' })).not.toBeInTheDocument()
    })
  })

  describe('生成流程与结果渲染', () => {
    it('生成后渲染 SQL 区块与格式化 SQL', async () => {
      render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => {
        expect(screen.getByText('生成 SQL')).toBeInTheDocument()
      })
      expect(screen.getByText(/SELECT category, date, value/)).toBeInTheDocument()
      expect(screen.getByText(/FROM default/)).toBeInTheDocument()
    })

    it('生成后渲染执行时间与数据量统计', async () => {
      const { container } = render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => {
        expect(container.textContent).toMatch(/执行时间: \d+ms/)
      })
      expect(container.textContent).toMatch(/数据量: 6 条/)
    })

    it('聚合查询（多维度）渲染柱状图', async () => {
      const { container } = render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => {
        expect(container.querySelectorAll('rect').length).toBeGreaterThan(0)
      })
      // 柱状图 X 轴标签：category 字段首值 1月
      expect(container.textContent).toContain('1月')
    })

    it('趋势查询渲染折线图（path 折线）', async () => {
      const { container } = render(<AIReportGenerator />)
      await submitQuery('用户增长趋势')

      await waitFor(() => {
        expect(container.querySelector('svg path')).not.toBeNull()
      })
      const pathD = container.querySelector('svg path')?.getAttribute('d') || ''
      expect(pathD).toMatch(/^M [\d.]+ [\d.]+/)
      expect(container.querySelectorAll('circle').length).toBeGreaterThan(0)
    })

    it('分布查询（数据 > 5）渲染饼图与百分比图例', async () => {
      const { container } = render(<AIReportGenerator />)
      await submitQuery('各产品类别销售占比')

      await waitFor(() => {
        expect(container.querySelectorAll('svg path').length).toBeGreaterThan(0)
      })
      expect(container.textContent).toMatch(/1月: \d+\.\d%/)
    })

    it('onSave 回调收到完整 ReportConfig', async () => {
      const onSave = vi.fn()
      render(<AIReportGenerator onSave={onSave} />)
      await submitQuery('本月销售总额')

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledTimes(1)
      })
      const config = onSave.mock.calls[0][0] as ReportConfig
      expect(config.id).toMatch(/^report-\d+$/)
      expect(config.query).toBe('本月销售总额')
      expect(config.createdBy).toBe('user')
      expect(config.isPublic).toBe(false)
      expect(config.tags).toEqual([])
      expect(config.sql.sql).toContain('SELECT')
      expect(config.result.totalCount).toBe(6)
      expect(config.result.fields.map(f => f.name)).toEqual(['category', 'value'])
      expect(config.chartConfig.type).toBe('bar')
      expect(config.createdAt).toBeInstanceOf(Date)
      expect(config.updatedAt).toBeInstanceOf(Date)
    })

    it('报表名截断到 30 个字符', async () => {
      const onSave = vi.fn()
      const longQuery = '本月'.repeat(40)
      render(<AIReportGenerator onSave={onSave} />)
      await submitQuery(longQuery)

      await waitFor(() => expect(onSave).toHaveBeenCalled())
      const config = onSave.mock.calls[0][0] as ReportConfig
      expect(config.name).toHaveLength(30)
    })

    it('生成后写入查询历史并可点击回填输入框', async () => {
      render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => {
        expect(screen.getByText('📜 查询历史')).toBeInTheDocument()
      })
      const historyButton = screen.getByRole('button', { name: /本月销售总额/ })
      fireEvent.click(historyButton)
      expect(screen.getByPlaceholderText(/例如/)).toHaveValue('本月销售总额')
    })

    it('低置信度查询渲染 SQL 警告条', async () => {
      render(<AIReportGenerator />)
      await submitQuery('不存在的业务指标')
      await waitFor(() => {
        expect(screen.getByText(/查询解析置信度较低/)).toBeInTheDocument()
      })
    })

    it('过滤条件被拼进 SQL 的 WHERE 子句', async () => {
      const onSave = vi.fn()
      render(<AIReportGenerator onSave={onSave} />)
      await submitQuery('本月 price 大于 100 的销售统计')
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      const config = onSave.mock.calls[0][0] as ReportConfig
      expect(config.sql.sql).toContain("WHERE")
      expect(config.sql.sql).toContain('price > 100')
      expect(config.parsedQuery.filters[0]).toMatchObject({
        field: 'price',
        operator: 'gt',
        value: 100,
      })
    })

    it('"前 N" 限制被拼进 SQL 的 LIMIT 子句', async () => {
      const onSave = vi.fn()
      render(<AIReportGenerator onSave={onSave} />)
      await submitQuery('本月销售额 top 5 统计')
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      const config = onSave.mock.calls[0][0] as ReportConfig
      expect(config.sql.sql).toContain('LIMIT 5')
      expect(config.parsedQuery.limit).toBe(5)
    })

    it('降序关键字被拼进 SQL 的 ORDER BY 子句', async () => {
      const onSave = vi.fn()
      render(<AIReportGenerator onSave={onSave} />)
      await submitQuery('本月销售额降序统计')
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      const config = onSave.mock.calls[0][0] as ReportConfig
      expect(config.sql.sql).toContain('ORDER BY value DESC')
      expect(config.parsedQuery.orderBy).toEqual({ field: 'value', direction: 'desc' })
    })

    it('未知意图的查询图表类型退化为 bar', async () => {
      const onSave = vi.fn()
      render(<AIReportGenerator onSave={onSave} />)
      await submitQuery('不相关的表述')
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      const config = onSave.mock.calls[0][0] as ReportConfig
      expect(config.parsedQuery.intent).toBe('unknown')
      expect(config.chartConfig.type).toBe('bar')
    })

    it('复制按钮把 SQL 写入剪贴板', async () => {
      render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => expect(screen.getByText('复制')).toBeInTheDocument())
      fireEvent.click(screen.getByText('复制'))
      expect(clipboardWrite).toHaveBeenCalledTimes(1)
      expect(String(clipboardWrite.mock.calls[0][0])).toContain('SELECT')
    })
  })

  describe('加载态 / 错误态 / 重新生成', () => {
    it('提交后立刻进入处理中状态（按钮与输入框禁用）', async () => {
      render(<AIReportGenerator />)
      const textarea = screen.getByPlaceholderText(/例如/)
      fireEvent.change(textarea, { target: { value: '本月销售总额' } })

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /生成报表/ }))
      })

      expect(screen.getByText('处理中...')).toBeInTheDocument()
      expect(screen.getByText('正在分析...')).toBeInTheDocument()

      await waitFor(() => {
        expect(screen.getByText('生成 SQL')).toBeInTheDocument()
      })
    })

    it('生成异常时进入错误态并展示失败文案', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      vi.spyOn(Math, 'random').mockImplementation(() => {
        throw new Error('mock data boom')
      })

      render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => {
        expect(screen.getByText('查询处理失败')).toBeInTheDocument()
      })
      expect(screen.getByText(/请检查您的查询语句或稍后重试/)).toBeInTheDocument()
      expect(consoleError).toHaveBeenCalled()
    })

    it('解析返回空时进入错误态', async () => {
      parserState.parseReturnsNull = true
      try {
        render(<AIReportGenerator />)
        await submitQuery('本月销售总额')

        await waitFor(() => {
          expect(screen.getByText('查询处理失败')).toBeInTheDocument()
        })
      } finally {
        parserState.parseReturnsNull = false
      }
    })

    it('错误态点击重试回到初始态', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const randomSpy = vi.spyOn(Math, 'random')
      randomSpy.mockImplementationOnce(() => {
        throw new Error('mock data boom')
      })

      render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => expect(screen.getByText('查询处理失败')).toBeInTheDocument())
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      expect(screen.queryByText('查询处理失败')).not.toBeInTheDocument()
    })

    it('重新生成（新建）按钮清空查询与结果', async () => {
      render(<AIReportGenerator />)
      await submitQuery('本月销售总额')

      await waitFor(() => expect(screen.getByText('生成 SQL')).toBeInTheDocument())
      fireEvent.click(screen.getByRole('button', { name: /新建/ }))

      expect(screen.getByPlaceholderText(/例如/)).toHaveValue('')
      expect(screen.queryByText('生成 SQL')).not.toBeInTheDocument()
      // 历史记录不随"新建"清空（源码仅重置 query/status/reportConfig）
      expect(screen.getByText('📜 查询历史')).toBeInTheDocument()
    })

    it('重新生成后产生第二份报表配置', async () => {
      const onSave = vi.fn()
      render(<AIReportGenerator onSave={onSave} />)
      await submitQuery('本月销售总额')
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))

      await submitQuery('用户增长趋势')
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
      const second = onSave.mock.calls[1][0] as ReportConfig
      expect(second.query).toBe('用户增长趋势')
      expect(second.chartConfig.type).toBe('line')
    })
  })

  describe('导出入口契约', () => {
    it('导出按钮切换导出面板显示', async () => {
      render(<AIReportGenerator />)
      await submitQuery('本月销售总额')
      await waitFor(() => expect(screen.getByText('生成 SQL')).toBeInTheDocument())

      expect(screen.queryByText('导出报表')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /导出$/ }))
      expect(screen.getByText('导出报表')).toBeInTheDocument()
    })

    it('导出 CSV 时触发下载并回调 onExport', async () => {
      const onExport = vi.fn()
      render(<AIReportGenerator onExport={onExport} />)
      await submitQuery('本月销售总额')
      await waitFor(() => expect(screen.getByText('生成 SQL')).toBeInTheDocument())

      fireEvent.click(screen.getByRole('button', { name: /导出$/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
      })

      expect(onExport).toHaveBeenCalledTimes(1)
      expect(onExport.mock.calls[0][0]).toEqual({
        format: 'csv',
        includeChart: true,
        includeData: true,
        includeSQL: false,
      })
      expect(downloads.blobs).toHaveLength(1)
      expect(downloads.links[0].download).toBe('本月销售总额.csv')
    })

    it('导出 JSON 时 Blob 内容包含 query / sql / data', async () => {
      const onExport = vi.fn()
      render(<AIReportGenerator onExport={onExport} />)
      await submitQuery('本月销售总额')
      await waitFor(() => expect(screen.getByText('生成 SQL')).toBeInTheDocument())

      fireEvent.click(screen.getByRole('button', { name: /导出$/ }))
      fireEvent.click(screen.getByRole('button', { name: /JSON/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '导出 JSON' }))
      })

      expect(onExport.mock.calls[0][0].format).toBe('json')
      const text = await readBlobText(downloads.blobs[0])
      const parsed = JSON.parse(text)
      expect(parsed.query).toBe('本月销售总额')
      expect(parsed.sql.sql).toContain('SELECT')
      expect(parsed.data).toHaveLength(6)
      expect(downloads.links[0].download).toBe('本月销售总额.json')
    })
  })
})
