/**
 * React Compiler Reporter — 补充覆盖（diagnostics/reporter.ts）
 *
 * 重点：json/markdown/html 格式化、汇总统计、严重级别分组与排序。
 */

import { describe, it, expect } from 'vitest'
import {
  generateCompatibilityReport,
  generateMarkdownReport,
  generateHTMLReport,
  reportToString,
  CompatibilityReport,
} from '../diagnostics/reporter'
import { ScanResult, IncompatibilityReport, CompilerIssue } from '../diagnostics/scanner'

function issue(
  type: CompilerIssue['type'],
  severity: CompilerIssue['severity'],
  message: string,
  suggestion?: string
): CompilerIssue {
  return { type, severity, message, suggestion }
}

function mkReport(
  filePath: string,
  issues: CompilerIssue[],
  componentName?: string
): IncompatibilityReport {
  return {
    filePath,
    componentName,
    issues,
    canCompile: !issues.some(i => i.severity === 'high'),
    estimatedEffort: issues.length === 0 ? 'none' : 'low',
  }
}

function scanResult(reports: IncompatibilityReport[], totalFiles?: number): ScanResult {
  const byType: Record<string, number> = {}
  const bySeverity = { low: 0, medium: 0, high: 0 }
  for (const r of reports) {
    for (const i of r.issues) {
      byType[i.type] = (byType[i.type] || 0) + 1
      bySeverity[i.severity]++
    }
  }
  const compatibleFiles = reports.filter(r => r.canCompile).length
  return {
    totalFiles: totalFiles ?? reports.length,
    compatibleFiles,
    incompatibleFiles: reports.length - compatibleFiles,
    reports,
    summary: { byType, bySeverity },
  }
}

describe('reporter — generateCompatibilityReport 汇总统计', () => {
  it('空扫描结果汇总全为 0 且兼容性 0%', () => {
    const rep = generateCompatibilityReport(scanResult([]))
    expect(rep.summary.totalFiles).toBe(0)
    expect(rep.summary.compatibleFiles).toBe(0)
    expect(rep.summary.incompatibleFiles).toBe(0)
    expect(rep.summary.compatibilityRate).toBe(0)
  })

  it('兼容性百分比按 compatibleFiles/totalFiles 计算', () => {
    const result = scanResult([
      mkReport('a.tsx', []),
      mkReport('b.tsx', [issue('unsupported-pattern', 'high', 'bad')]),
    ])
    const rep = generateCompatibilityReport(result)
    expect(rep.summary.totalFiles).toBe(2)
    expect(rep.summary.compatibleFiles).toBe(1)
    expect(rep.summary.incompatibleFiles).toBe(1)
    expect(rep.summary.compatibilityRate).toBe(50)
  })

  it('默认 format 为 json，generatedAt 为 ISO 字符串', () => {
    const rep = generateCompatibilityReport(scanResult([]))
    expect(rep.format).toBe('json')
    expect(new Date(rep.generatedAt).toISOString()).toBe(rep.generatedAt)
  })

  it('传入 Promise 时降级为空的 scanResult 且 recommendations 为空数组', () => {
    const rep = generateCompatibilityReport(Promise.resolve(scanResult([])))
    expect(rep.scanResult).toBeUndefined()
    expect(rep.recommendations).toEqual([])
    expect(rep.summary.compatibilityRate).toBe(0)
  })

  it('includeDetails=false 时不生成 details', () => {
    const result = scanResult([mkReport('a.tsx', [issue('side-effect', 'medium', 'm')])])
    const rep = generateCompatibilityReport(result, { includeDetails: false })
    expect(rep.details).toBeUndefined()
  })
})

describe('reporter — 严重级别分组', () => {
  const result = scanResult([
    mkReport('high.tsx', [issue('unsupported-pattern', 'high', 'high issue')], 'HighComp'),
    mkReport('medium.tsx', [issue('side-effect', 'medium', 'medium issue')]),
    mkReport('low.tsx', [issue('performance-warning', 'low', 'low issue')]),
    mkReport('mixed.tsx', [
      issue('unsupported-pattern', 'high', 'high mixed'),
      issue('side-effect', 'medium', 'medium mixed'),
    ]),
  ])

  it('高严重级别分组只含含 high 的报告', () => {
    const rep = generateCompatibilityReport(result)
    expect(rep.details?.highSeverityIssues.map(r => r.filePath)).toEqual([
      'high.tsx',
      'mixed.tsx',
    ])
  })

  it('中严重级别分组排除同时含 high 的报告', () => {
    const rep = generateCompatibilityReport(result)
    expect(rep.details?.mediumSeverityIssues.map(r => r.filePath)).toEqual(['medium.tsx'])
  })

  it('低严重级别分组排除含 high/medium 的报告', () => {
    const rep = generateCompatibilityReport(result)
    expect(rep.details?.lowSeverityIssues.map(r => r.filePath)).toEqual(['low.tsx'])
  })

  it('没有任何问题时三个分组均为空数组', () => {
    const rep = generateCompatibilityReport(scanResult([mkReport('clean.tsx', [])]))
    expect(rep.details?.highSeverityIssues).toEqual([])
    expect(rep.details?.mediumSeverityIssues).toEqual([])
    expect(rep.details?.lowSeverityIssues).toEqual([])
  })
})

describe('reporter — 建议生成', () => {
  it('无扫描结果时建议为空', () => {
    expect(generateCompatibilityReport(Promise.resolve(scanResult([]))).recommendations).toEqual([])
  })

  it('兼容率 > 90% 时给出"逐步启用"建议', () => {
    const result = scanResult([mkReport('a.tsx', []), mkReport('b.tsx', []), mkReport('c.tsx', [])])
    // 3/3 = 100%
    const recs = generateCompatibilityReport(result).recommendations
    expect(recs[0]).toContain('兼容性良好')
  })

  it('兼容率在 70%~90% 时给出"先修复高优先级"建议', () => {
    const reports = [
      mkReport('ok1.tsx', []),
      mkReport('ok2.tsx', []),
      mkReport('ok3.tsx', []),
      mkReport('bad.tsx', [issue('unsupported-pattern', 'high', 'x')]),
    ]
    const result = scanResult(reports)
    const recs = generateCompatibilityReport(result).recommendations
    expect(recs[0]).toContain('兼容性中等')
  })

  it('兼容率 <= 70% 时给出"全面重构"建议', () => {
    const reports = [
      mkReport('bad1.tsx', [issue('unsupported-pattern', 'high', 'x')]),
      mkReport('bad2.tsx', [issue('unsupported-pattern', 'high', 'x')]),
    ]
    const recs = generateCompatibilityReport(scanResult(reports)).recommendations
    expect(recs[0]).toContain('兼容性较低')
  })

  it('列出最常见的问题类型与数量', () => {
    const result = scanResult([
      mkReport('a.tsx', [
        issue('side-effect', 'medium', 'm1'),
        issue('side-effect', 'medium', 'm2'),
      ]),
      mkReport('b.tsx', [issue('performance-warning', 'low', 'p')]),
    ])
    const recs = generateCompatibilityReport(result).recommendations
    expect(recs.some(r => r.includes('side-effect') && r.includes('2'))).toBe(true)
  })

  it('高严重程度问题数为 0 时不产生高危提示', () => {
    const result = scanResult([mkReport('a.tsx', [issue('performance-warning', 'low', 'p')])])
    const recs = generateCompatibilityReport(result).recommendations
    expect(recs.some(r => r.includes('高严重程度问题，需要优先修复'))).toBe(false)
  })

  it('高严重程度问题数 > 0 时产生高危提示', () => {
    const result = scanResult([mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'x')])])
    const recs = generateCompatibilityReport(result).recommendations
    expect(recs.some(r => r.includes('1 个高严重程度问题'))).toBe(true)
  })
})

describe('reporter — Markdown 格式化', () => {
  const result = scanResult([
    mkReport('high.tsx', [
      issue('unsupported-pattern', 'high', 'high issue', 'use useRef'),
    ], 'HighComp'),
    mkReport('low.tsx', [issue('performance-warning', 'low', 'low issue')]),
  ])

  it('包含标题与摘要字段', () => {
    const md = generateMarkdownReport(generateCompatibilityReport(result))
    expect(md).toContain('# React Compiler 兼容性报告')
    expect(md).toContain('**总文件数**: 2')
    expect(md).toContain('**兼容文件**: 1')
  })

  it('按严重级别输出分节标题', () => {
    const md = generateMarkdownReport(generateCompatibilityReport(result))
    expect(md).toContain('🔴 高严重程度问题')
    expect(md).toContain('🟢 低严重程度问题')
  })

  it('输出 issue 的 message 与 suggestion', () => {
    const md = generateMarkdownReport(generateCompatibilityReport(result))
    expect(md).toContain('high issue')
    expect(md).toContain('建议: use useRef')
  })

  it('没有中严重级别问题时省略中等级分节', () => {
    const md = generateMarkdownReport(generateCompatibilityReport(result))
    expect(md).not.toContain('🟡 中严重程度问题')
  })

  it('输出按类型与按严重程度的统计', () => {
    const md = generateMarkdownReport(generateCompatibilityReport(result))
    expect(md).toContain('### 按类型统计')
    expect(md).toContain('### 按严重程度统计')
    expect(md).toContain('- High: 1')
    expect(md).toContain('- Low: 1')
  })

  it('空报告仍能生成 Markdown（无 scanResult 统计兜底为 0）', () => {
    const md = generateMarkdownReport(generateCompatibilityReport(Promise.resolve(scanResult([]))))
    expect(md).toContain('# React Compiler 兼容性报告')
    expect(md).toContain('- High: 0')
  })
})

describe('reporter — HTML 格式化', () => {
  it('生成完整 HTML 文档骨架', () => {
    const html = generateHTMLReport(generateCompatibilityReport(scanResult([mkReport('a.tsx', [])])))
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('</html>')
    expect(html).toContain('React Compiler 兼容性报告')
  })

  it('包含摘要数值与建议列表', () => {
    const result = scanResult([mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'x')])])
    const html = generateHTMLReport(generateCompatibilityReport(result))
    expect(html).toContain('<div class="value">1</div>')
    expect(html).toContain('<li>')
  })

  it('无 details 时不输出详细问题分节', () => {
    const html = generateHTMLReport(
      generateCompatibilityReport(scanResult([mkReport('a.tsx', [])]), { includeDetails: false })
    )
    expect(html).not.toContain('🔍 详细问题')
  })
})

describe('reporter — reportToString 分派', () => {
  const base = generateCompatibilityReport(scanResult([mkReport('a.tsx', [])]))

  it('format=json 输出 JSON 字符串', () => {
    const out = reportToString({ ...base, format: 'json' })
    expect(() => JSON.parse(out)).not.toThrow()
    expect(JSON.parse(out).format).toBe('json')
  })

  it('format=markdown 输出 Markdown', () => {
    const out = reportToString({ ...base, format: 'markdown' })
    expect(out).toContain('# React Compiler 兼容性报告')
  })

  it('format=html 输出 HTML', () => {
    const out = reportToString({ ...base, format: 'html' })
    expect(out).toContain('<!DOCTYPE html>')
  })

  it('未知 format 回退为 JSON', () => {
    const out = reportToString({ ...base, format: 'xml' as any })
    expect(() => JSON.parse(out)).not.toThrow()
  })

  it('reportToString 生成的 JSON 与 report 内容一致', () => {
    const parsed = JSON.parse(reportToString(base)) as CompatibilityReport
    expect(parsed.summary).toEqual(base.summary)
  })
})
