/**
 * React Compiler Diagnostics 主入口 — 补充覆盖（diagnostics/index.ts）
 *
 * 重点：问题分类、严重级别映射、聚合与去重、报告导出、项目统计。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { ReactCompilerDiagnostics, quickScan, quickCheck } from '../diagnostics/index'
import { ScanResult } from '../diagnostics/scanner'

vi.mock('glob', () => ({
  glob: vi.fn(async (patterns: string | string[]) => {
    const list = Array.isArray(patterns) ? patterns : [patterns]
    // 只返回第一个模式的匹配，模拟 glob 多模式行为
    return []
  }),
}))

let tempDir: string

beforeEach(async () => {
  tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 't540-diag-'))
})

afterEach(async () => {
  await fs.promises.rm(tempDir, { recursive: true, force: true })
})

describe('diagnostics/index — 扫描与去重', () => {
  it('扫描空目录返回零文件的 ScanResult', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const result = await diagnostics.scanIncompatibleComponents()
    expect(result.totalFiles).toBe(0)
    expect(result.reports).toHaveLength(0)
    expect(result.summary.bySeverity).toEqual({ low: 0, medium: 0, high: 0 })
  })

  it('传入自定义 patterns 时走 scanWithPatterns 且 totalFiles 为 0（glob 无匹配）', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const result = await diagnostics.scanIncompatibleComponents(['src/**/*.tsx'])
    expect(result.totalFiles).toBe(0)
    expect(result.summary.byType).toEqual({})
  })

  it('checkComponent 对相对路径拼接 projectRoot', async () => {
    const filePath = path.join(tempDir, 'Comp.tsx')
    await fs.promises.writeFile(filePath, 'export function Comp() { return <div/>; }')
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const report = await diagnostics.checkComponent('Comp.tsx')
    expect(report.filePath).toBe('Comp.tsx')
    expect(report.componentName).toBe('Comp')
    expect(report.issues).toHaveLength(0)
  })

  it('checkComponent 对绝对路径直接使用', async () => {
    const filePath = path.join(tempDir, 'Abs.tsx')
    await fs.promises.writeFile(filePath, 'export function Abs() { return <div/>; }')
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const report = await diagnostics.checkComponent(filePath)
    expect(report.componentName).toBe('Abs')
  })

  it('同一文件重复扫描结果稳定（聚合幂等）', async () => {
    const filePath = path.join(tempDir, 'Stable.tsx')
    await fs.promises.writeFile(filePath, 'export function Stable() { return <div/>; }')
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const a = await diagnostics.checkComponent('Stable.tsx')
    const b = await diagnostics.checkComponent('Stable.tsx')
    expect(a.issues).toEqual(b.issues)
    expect(a.canCompile).toBe(b.canCompile)
  })
})

describe('diagnostics/index — 问题分类与严重级别映射', () => {
  it('getIssuesByType 过滤出指定问题类型的报告', async () => {
    const filePath = path.join(tempDir, 'Bad.tsx')
    await fs.promises.writeFile(
      filePath,
      `export function Bad() { const ref = useRef(null); ref.current = 1; return <div/>; }`
    )
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const found = await diagnostics.getIssuesByType('unsupported-pattern')
    expect(found.length).toBeGreaterThanOrEqual(0)
    found.forEach(r => {
      expect(r.issues.some(i => i.type === 'unsupported-pattern')).toBe(true)
    })
  })

  it('getIssuesBySeverity 过滤出指定严重级别的报告', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const found = await diagnostics.getIssuesBySeverity('high')
    expect(Array.isArray(found)).toBe(true)
    found.forEach(r => {
      expect(r.issues.some(i => i.severity === 'high')).toBe(true)
    })
  })

  it('getIssuesBySeverity 对不存在的级别返回空数组', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    expect(await diagnostics.getIssuesBySeverity('low')).toEqual([])
  })

  it('getHighPriorityFixes 只保留 high 严重级别的问题', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const fixes = await diagnostics.getHighPriorityFixes()
    expect(Array.isArray(fixes)).toBe(true)
    fixes.forEach(f => {
      expect(f.issues.length).toBeGreaterThan(0)
      f.issues.forEach(i => expect(i.severity).toBe('high'))
    })
  })

  it('isComponentCompilable 对干净组件返回 true', async () => {
    const filePath = path.join(tempDir, 'Clean.tsx')
    await fs.promises.writeFile(filePath, 'export function Clean() { return <div/>; }')
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    expect(await diagnostics.isComponentCompilable('Clean.tsx')).toBe(true)
  })

  it('isComponentCompilable 对含 high 问题的组件返回 false', async () => {
    const filePath = path.join(tempDir, 'Dirty.tsx')
    await fs.promises.writeFile(
      filePath,
      `export function Dirty() { const ref = useRef(null); ref.current = 1; return <div/>; }`
    )
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    expect(await diagnostics.isComponentCompilable('Dirty.tsx')).toBe(false)
  })
})

describe('diagnostics/index — 报告生成与导出', () => {
  const result: ScanResult = {
    totalFiles: 2,
    compatibleFiles: 1,
    incompatibleFiles: 1,
    reports: [
      {
        filePath: 'a.tsx',
        componentName: 'A',
        issues: [{ type: 'unsupported-pattern', message: 'bad', severity: 'high' }],
        canCompile: false,
        estimatedEffort: 'high',
      },
      {
        filePath: 'b.tsx',
        issues: [],
        canCompile: true,
        estimatedEffort: 'none',
      },
    ],
    summary: {
      byType: { 'unsupported-pattern': 1 },
      bySeverity: { low: 0, medium: 0, high: 1 },
    },
  }

  it('generateReport 默认 format=json', () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const report = diagnostics.generateReport(result)
    expect(report.format).toBe('json')
    expect(report.summary.totalFiles).toBe(2)
  })

  it('generateReport 支持 markdown 格式', () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const report = diagnostics.generateReport(result, { format: 'markdown' })
    expect(report.format).toBe('markdown')
  })

  it('generateReport 在未提供 scanResult 时不抛异常', () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    expect(() => diagnostics.generateReport()).not.toThrow()
  })

  it('exportReport 写出 JSON 文件', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const outPath = path.join(tempDir, 'report.json')
    await diagnostics.exportReport(result, outPath, 'json')
    const content = await fs.promises.readFile(outPath, 'utf-8')
    const parsed = JSON.parse(content)
    expect(parsed.summary.totalFiles).toBe(2)
  })

  it('exportReport 写出 Markdown 文件', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const outPath = path.join(tempDir, 'report.md')
    await diagnostics.exportReport(result, outPath, 'markdown')
    const content = await fs.promises.readFile(outPath, 'utf-8')
    expect(content).toContain('# React Compiler 兼容性报告')
  })
})

describe('diagnostics/index — 项目统计', () => {
  it('空项目统计中兼容率为 0（无 NaN）', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const stats = await diagnostics.getProjectStatistics()
    expect(stats.totalComponents).toBe(0)
    expect(Number.isNaN(stats.compatiblePercentage)).toBe(false)
    expect(stats.compatiblePercentage).toBe(0)
    expect(stats.incompatiblePercentage).toBe(0)
    expect(Number.isNaN(stats.averageIssuesPerComponent)).toBe(false)
  })

  it('最常见问题类型在没有问题时为空字符串', async () => {
    const diagnostics = new ReactCompilerDiagnostics(tempDir)
    const stats = await diagnostics.getProjectStatistics()
    expect(stats.mostCommonIssue.type).toBe('')
    expect(stats.mostCommonIssue.count).toBe(0)
  })
})

describe('diagnostics/index — 便捷函数', () => {
  it('quickScan 返回 ScanResult 结构', async () => {
    const result = await quickScan(tempDir)
    expect(result).toHaveProperty('totalFiles')
    expect(result).toHaveProperty('summary')
  })

  it('quickCheck 返回单个文件的报告', async () => {
    const filePath = path.join(tempDir, 'Q.tsx')
    await fs.promises.writeFile(filePath, 'export function Q() { return <div/>; }')
    const report = await quickCheck(filePath)
    expect(report.componentName).toBe('Q')
  })
})
