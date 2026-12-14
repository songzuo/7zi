/**
 * @fileoverview 报表导出功能
 * @description 支持 PDF/Excel/CSV/JSON 格式导出
 */

'use client'

import { useState, useCallback } from 'react'
import type {ExportFormat, ExportOptions, ReportConfig, ChartConfig} from '../types'

/**
 * 导出服务类
 */
export class ReportExporter {
  /**
   * 导出为 CSV
   */
  static toCSV(data: Record<string, unknown>[], filename: string): void {
    if (data.length === 0) return
    
    const headers = Object.keys(data[0])
    const csvContent = [
      headers.join(','),
      ...data.map(row =>
        headers.map(h => escapeCSVField(row[h])).join(',')
      )
    ].join('\n')
    
    downloadFile(csvContent, `${filename}.csv`, 'text/csv;charset=utf-8;')
  }
  
  /**
   * 导出为 JSON
   */
  static toJSON(data: unknown, filename: string): void {
    const jsonContent = JSON.stringify(data, null, 2)
    downloadFile(jsonContent, `${filename}.json`, 'application/json')
  }
  
  /**
   * 导出为 Excel (简化版，实际需要 xlsx 库)
   */
  static toExcel(data: Record<string, unknown>[], filename: string): void {
    // 简化实现：使用 CSV 作为替代
    // 实际项目中应使用 xlsx 库
    this.toCSV(data, filename)
    console.warn('Excel 导出已降级为 CSV 格式，建议安装 xlsx 库')
  }
  
  /**
   * 导出为 PDF (简化版)
   */
  static async toPDF(
    config: ReportConfig,
    options: ExportOptions
  ): Promise<void> {
    // PDF 导出需要 html2pdf 或类似库
    // 这里提供简化实现

    // 创建临时容器用于打印
    const printWindow = window.open('', '_blank')
    if (!printWindow) {
      throw new Error('无法打开打印窗口，请检查浏览器弹窗设置')
    }
    
    const htmlContent = generatePrintableHTML(config, options)
    printWindow.document.write(htmlContent)
    printWindow.document.close()
    
    // 等待内容加载后打印
    printWindow.onload = () => {
      printWindow.print()
    }
  }
}

/**
 * CSV 字段转义（RFC 4180）
 *
 * - 值为 null / undefined → 空串
 * - 含 `,` / `"` / `\n` / `\r` 的值一律用双引号包裹
 * - 包裹后字段内部的双引号双写（`"` → `""`）
 *
 * 修复 A1（双引号不转义）与 A2（换行不触发引号包裹）。
 */
function escapeCSVField(value: unknown): string {
  if (value === null || value === undefined) return ''

  const text = typeof value === 'string' ? value : String(value)
  const needsQuoting =
    text.includes(',') ||
    text.includes('"') ||
    text.includes('\n') ||
    text.includes('\r')

  if (!needsQuoting) return text

  return `"${text.replace(/"/g, '""')}"`
}

/**
 * 打印数据区的最大行数（保留既有常量，本轮不调整该上限）
 */
const MAX_PRINT_ROWS = 100

/**
 * 是否需要显示「仅显示前 100 条」提示
 *
 * 判定基于**实际展示行数**与**声明总条数**的差：
 * 展示行数 = min(data.length, MAX_PRINT_ROWS)，声明总条数 = totalCount。
 * 修复 A7：原判定 `data.length > 100` 在 totalCount=500 但本次只取回 120 条时
 * 会漏提示（取回条数不足即代表结果被服务端截断）。
 */
function shouldShowTruncationNotice(result: {
  data: unknown[]
  totalCount: number
}): boolean {
  const displayedRows = Math.min(result.data.length, MAX_PRINT_ROWS)
  return result.totalCount > displayedRows
}

/**
 * HTML 实体转义
 *
 * 对 `&` `<` `>` `"` `'` 做实体转义，用于打印 HTML 的全部动态插值，
 * 避免同源打印窗口内执行注入脚本。修复 A3。
 */
function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return ''

  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 下载文件辅助函数
 */
function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * 渲染图表区块（A4）
 *
 * 仅在 `options.includeChart === true` 且 `chartConfig` 存在时输出；
 * 否则返回空串。区块内容包含图表类型、标题与数据来源标注，
 * 使「包含图表」开关在产物中**可观测**。
 */
function renderChartSection(
  chartConfig: ChartConfig | undefined,
  options: ExportOptions,
  result: { data: Record<string, unknown>[]; fields: { name: string }[] }
): string {
  if (options.includeChart !== true) return ''
  if (!chartConfig) return ''

  const safeChartTitle = escapeHtml(chartConfig.title)
  const safeChartType = escapeHtml(chartConfig.type)
  const safeSubtitle = chartConfig.subtitle
    ? escapeHtml(chartConfig.subtitle)
    : ''

  const series = Array.isArray(chartConfig.series) ? chartConfig.series : []
  const safeSeries = series
    .map(s => `<li>${escapeHtml(s.name)}（${escapeHtml(s.field)}）</li>`)
    .join('')

  // 用首个系列字段从结果数据里取样，作为图表占位的数据来源标注
  const sampleField = series[0]?.field
  const sampleValue = sampleField
    ? escapeHtml(result.data[0]?.[sampleField] ?? '-')
    : '-'

  return `
  <div class="section">
    <h2>📊 图表</h2>
    <div class="report-chart chart-container" data-chart-type="${safeChartType}">
      <h3>${safeChartTitle}</h3>
      ${safeSubtitle ? `<p>${safeSubtitle}</p>` : ''}
      <ul class="report-chart-series">${safeSeries}</ul>
      <div class="report-chart-placeholder" style="height: 160px; border: 1px dashed #d1d5db; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #9ca3af;">
        图表占位（${safeChartType}）
      </div>
      <p class="report-chart-meta">数据来源: 报表结果集（示例值 ${sampleValue}）</p>
    </div>
  </div>
  `
}

/**
 * 生成可打印的 HTML
 */
function generatePrintableHTML(
  config: ReportConfig,
  options: ExportOptions
): string {
  const { name, query, sql, chartConfig, result, createdAt } = config

  // 全部动态插值统一转义（A3）
  // name 已通过 safeTitle（options.title || name）进入输出，无需单独转义副本
  const safeTitle = escapeHtml(options.title || name)
  const safeAuthor = escapeHtml(options.author)
  const safeQuery = escapeHtml(query)
  const safeSql = escapeHtml(sql.sql)
  const safeExplanation = escapeHtml(sql.explanation)
  const safeCreatedAt = escapeHtml(createdAt.toLocaleString('zh-CN'))

  // A4：includeChart 是有效开关 —— 勾选且存在 chartConfig 时才渲染图表区块
  const chartSection = renderChartSection(chartConfig, options, result)

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${safeTitle}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      padding: 40px;
      color: #1a1a1a;
    }
    .header {
      text-align: center;
      margin-bottom: 40px;
      border-bottom: 2px solid #e5e7eb;
      padding-bottom: 20px;
    }
    .header h1 {
      margin: 0 0 10px 0;
      color: #06b6d4;
    }
    .header p {
      color: #6b7280;
      margin: 5px 0;
    }
    .section {
      margin-bottom: 30px;
    }
    .section h2 {
      color: #374151;
      border-bottom: 1px solid #e5e7eb;
      padding-bottom: 10px;
    }
    .query-box {
      background: #f9fafb;
      padding: 15px;
      border-radius: 8px;
      font-family: monospace;
    }
    .sql-box {
      background: #1f2937;
      color: #e5e7eb;
      padding: 15px;
      border-radius: 8px;
      font-family: monospace;
      white-space: pre-wrap;
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 10px;
    }
    th, td {
      border: 1px solid #e5e7eb;
      padding: 10px;
      text-align: left;
    }
    th {
      background: #f9fafb;
      font-weight: 600;
    }
    tr:nth-child(even) {
      background: #f9fafb;
    }
    .report-chart {
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 15px;
      background: #ffffff;
    }
    .report-chart-meta {
      color: #6b7280;
      font-size: 12px;
      margin-top: 8px;
    }
    .footer {
      margin-top: 40px;
      text-align: center;
      color: #9ca3af;
      font-size: 12px;
    }
    @media print {
      body { padding: 20px; }
      .section { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${safeTitle}</h1>
    <p>生成时间: ${safeCreatedAt}</p>
    ${options.author ? `<p>作者: ${safeAuthor}</p>` : ''}
  </div>

  ${chartSection}

  <div class="section">
    <h2>📊 查询描述</h2>
    <div class="query-box">${safeQuery}</div>
  </div>

  ${options.includeSQL ? `
  <div class="section">
    <h2>🔍 SQL 查询</h2>
    <div class="sql-box">${safeSql}</div>
    <p style="color: #6b7280; margin-top: 10px;">${safeExplanation}</p>
  </div>
  ` : ''}

  ${options.includeData ? `
  <div class="section">
    <h2>📈 数据结果</h2>
    <p>共 ${result.totalCount} 条记录</p>
    <table>
      <thead>
        <tr>
          ${result.fields.map(f => `<th>${escapeHtml(f.name)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${result.data.slice(0, 100).map(row => `
          <tr>
            ${result.fields.map(f => `<td>${escapeHtml(row[f.name] ?? '-')}</td>`).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>
    ${shouldShowTruncationNotice(result) ? '<p style="color: #6b7280;">仅显示前 100 条记录</p>' : ''}
  </div>
  ` : ''}
  
  <div class="footer">
    <p>Generated by 7zi Studio AI Report Generator</p>
  </div>
</body>
</html>
  `
}

/**
 * 导出面板组件
 */
export function ExportPanel({
  onExport,
  disabled = false,
  className = ''
}: {
  onExport: (options: ExportOptions) => Promise<void>
  disabled?: boolean
  className?: string
}) {
  const [format, setFormat] = useState<ExportFormat>('csv')
  const [includeChart, _setIncludeChart] = useState(true)
  const [includeData, setIncludeData] = useState(true)
  const [includeSQL, setIncludeSQL] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  
  const handleExport = async () => {
    setIsExporting(true)
    try {
      await onExport({
        format,
        includeChart,
        includeData,
        includeSQL
      })
    } finally {
      setIsExporting(false)
    }
  }
  
  const formatOptions: { value: ExportFormat; label: string; icon: string }[] = [
    { value: 'csv', label: 'CSV', icon: '📄' },
    { value: 'excel', label: 'Excel', icon: '📊' },
    { value: 'pdf', label: 'PDF', icon: '📑' },
    { value: 'json', label: 'JSON', icon: '{ }' }
  ]
  
  return (
    <div className={`rounded-xl bg-white p-6 shadow-lg dark:bg-zinc-800 ${className}`}>
      <h3 className="mb-4 text-lg font-bold text-zinc-900 dark:text-white">
        导出报表
      </h3>
      
      {/* 格式选择 */}
      <div className="mb-4">
        <label className="mb-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300">
          导出格式
        </label>
        <div className="flex flex-wrap gap-2">
          {formatOptions.map(opt => (
            <button
              key={opt.value}
              onClick={() => setFormat(opt.value)}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all ${
                format === opt.value
                  ? 'bg-gradient-to-r from-cyan-500 to-purple-600 text-white shadow-md'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-600'
              }`}
            >
              <span>{opt.icon}</span>
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      
      {/* 选项 */}
      <div className="mb-6 space-y-2">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={includeData}
            onChange={e => setIncludeData(e.target.checked)}
            className="h-4 w-4 rounded border-zinc-300 text-cyan-600 focus:ring-cyan-500"
          />
          <span className="text-sm text-zinc-700 dark:text-zinc-300">包含数据</span>
        </label>
        
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={includeSQL}
            onChange={e => setIncludeSQL(e.target.checked)}
            className="h-4 w-4 rounded border-zinc-300 text-cyan-600 focus:ring-cyan-500"
          />
          <span className="text-sm text-zinc-700 dark:text-zinc-300">包含 SQL 语句</span>
        </label>
      </div>
      
      {/* 导出按钮 */}
      <button
        onClick={handleExport}
        disabled={disabled || isExporting}
        className="w-full rounded-lg bg-gradient-to-r from-cyan-500 to-purple-600 px-4 py-3 font-medium text-white transition-all hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isExporting ? (
          <span className="flex items-center justify-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
            导出中...
          </span>
        ) : (
          `导出 ${format.toUpperCase()}`
        )}
      </button>
    </div>
  )
}

/**
 * 导出 Hook
 */
export function useReportExport() {
  const [isExporting, setIsExporting] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  
  const exportReport = useCallback(async (
    config: ReportConfig,
    options: ExportOptions
  ) => {
    setIsExporting(true)
    setError(null)
    
    try {
      switch (options.format) {
        case 'csv':
          ReportExporter.toCSV(config.result.data, config.name)
          break
        case 'json':
          ReportExporter.toJSON({
            id: config.id,
            name: config.name,
            description: config.description ?? null,
            query: config.query,
            parsedQuery: config.parsedQuery,
            sql: config.sql,
            chartConfig: config.chartConfig,
            result: config.result,
            createdAt: config.createdAt.toISOString(),
            updatedAt: config.updatedAt.toISOString(),
            createdBy: config.createdBy,
            isPublic: config.isPublic,
            tags: config.tags
          }, config.name)
          break
        case 'excel':
          ReportExporter.toExcel(config.result.data, config.name)
          break
        case 'pdf':
          await ReportExporter.toPDF(config, options)
          break
        default:
          throw new Error(`不支持的导出格式: ${String(options.format)}`)
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error('导出失败')
      setError(error)
      throw error
    } finally {
      setIsExporting(false)
    }
  }, [])
  
  return {
    exportReport,
    isExporting,
    error
  }
}