/**
 * React Compiler Migration Guide — 补充覆盖（diagnostics/migration-guide.ts）
 *
 * 重点：按诊断输出迁移步骤、规则→建议映射、无诊断时的空输出、优先级分组、时间估算。
 */

import { describe, it, expect } from 'vitest'
import { generateMigrationGuide } from '../diagnostics/migration-guide'
import { ScanResult, IncompatibilityReport, CompilerIssue } from '../diagnostics/scanner'

function issue(
  type: CompilerIssue['type'],
  severity: CompilerIssue['severity'],
  message: string
): CompilerIssue {
  return { type, severity, message }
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

function scanResult(reports: IncompatibilityReport[]): ScanResult {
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
    totalFiles: reports.length,
    compatibleFiles,
    incompatibleFiles: reports.length - compatibleFiles,
    reports,
    summary: { byType, bySeverity },
  }
}

describe('migration-guide — 无诊断时的空输出', () => {
  it('空扫描结果生成空指南', async () => {
    const guide = await generateMigrationGuide(scanResult([]))
    expect(guide.title).toBe('React Compiler 迁移指南')
    expect(guide.summary.totalComponents).toBe(0)
    expect(guide.summary.componentsNeedingMigration).toBe(0)
    expect(guide.summary.estimatedTotalTime).toBe('0 分钟')
    expect(guide.byPriority.high).toEqual([])
    expect(guide.byPriority.medium).toEqual([])
    expect(guide.byPriority.low).toEqual([])
    expect(guide.commonIssues).toEqual({})
    expect(guide.quickWins).toEqual([])
  })

  it('全部组件兼容时无需迁移且无 commonIssues', async () => {
    const guide = await generateMigrationGuide(scanResult([mkReport('clean.tsx', [])]))
    expect(guide.summary.componentsNeedingMigration).toBe(0)
    expect(guide.commonIssues).toEqual({})
    expect(guide.quickWins).toHaveLength(0)
  })

  it('recommendedOrder 始终给出 5 条固定步骤', async () => {
    const guide = await generateMigrationGuide(scanResult([]))
    expect(guide.recommendedOrder).toHaveLength(5)
    expect(guide.recommendedOrder[0]).toContain('high')
  })
})

describe('migration-guide — 按诊断输出迁移步骤', () => {
  it('为每个 issue 生成一步，step 从 1 递增', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [
          issue('unsupported-pattern', 'high', 'm1'),
          issue('side-effect', 'medium', 'm2'),
          issue('performance-warning', 'low', 'm3'),
        ]),
      ])
    )
    const steps = guide.byPriority.high[0].steps
    expect(steps).toHaveLength(3)
    expect(steps.map(s => s.step)).toEqual([1, 2, 3])
  })

  it('步骤按严重级别排序（high → medium → low）', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [
          issue('performance-warning', 'low', 'low message'),
          issue('unsupported-pattern', 'high', 'high message'),
          issue('side-effect', 'medium', 'medium message'),
        ]),
      ])
    )
    const steps = guide.byPriority.high[0].steps
    expect(steps[0].description).toBe('high message')
    expect(steps[1].description).toBe('medium message')
    expect(steps[2].description).toBe('low message')
  })

  it('步骤 notes 包含严重程度与修复指南描述', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'ref.current issue')])])
    )
    const step = guide.byPriority.high[0].steps[0]
    expect(step.notes).toBeDefined()
    expect(step.notes![0]).toBe('严重程度: high')
    expect(step.notes!.length).toBeGreaterThan(1)
  })

  it('未知 issue 类型没有 notes（无规则映射）', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('a.tsx', [issue('error', 'high', 'unknown type')])])
    )
    const step = guide.byPriority.high[0].steps[0]
    expect(step.notes).toBeUndefined()
    expect(step.description).toBe('unknown type')
  })
})

describe('migration-guide — 规则→建议映射', () => {
  it('ref.current 规则映射到 useState/useEffect 指南', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'ref.current assignment')])])
    )
    expect(guide.commonIssues['unsupported-pattern']).toBeDefined()
    expect(guide.commonIssues['unsupported-pattern'].fixGuide).toContain('useState')
  })

  it('dangerouslySetInnerHTML 规则映射到 DOMPurify 指南', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [
          issue('unsupported-pattern', 'medium', 'dangerouslySetInnerHTML is not supported'),
        ]),
      ])
    )
    expect(guide.commonIssues['unsupported-pattern'].fixGuide).toContain('DOMPurify')
  })

  it('commonIssues 统计各类型出现次数', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [issue('side-effect', 'medium', 'x')]),
        mkReport('b.tsx', [issue('side-effect', 'medium', 'y')]),
        mkReport('c.tsx', [issue('performance-warning', 'low', 'z')]),
      ])
    )
    expect(guide.commonIssues['side-effect'].count).toBe(2)
    expect(guide.commonIssues['performance-warning'].count).toBe(1)
  })

  it('未映射规则的类型回退到"请查阅官方文档"', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('a.tsx', [issue('error', 'high', 'x')])])
    )
    expect(guide.commonIssues['error'].fixGuide).toBe('请查阅官方文档')
  })

  it('quickWins 按出现次数降序，最多 3 条', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [
          issue('side-effect', 'medium', 'x'),
          issue('performance-warning', 'low', 'y'),
        ]),
        mkReport('b.tsx', [issue('side-effect', 'medium', 'z')]),
        mkReport('c.tsx', [issue('unsupported-pattern', 'high', 'w')]),
        mkReport('d.tsx', [issue('error', 'high', 'v')]),
      ])
    )
    expect(guide.quickWins.length).toBeLessThanOrEqual(3)
    expect(guide.quickWins[0]).toContain('side-effect')
  })
})

describe('migration-guide — 优先级分组与难度/时间估算', () => {
  it('含 high 严重级别问题的组件归入 hard（high 组）', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'x')])])
    )
    expect(guide.byPriority.high).toHaveLength(1)
    expect(guide.byPriority.high[0].difficulty).toBe('hard')
  })

  it('medium 问题超过 2 个归入 medium 组', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [
          issue('side-effect', 'medium', 'x'),
          issue('side-effect', 'medium', 'y'),
          issue('side-effect', 'medium', 'z'),
        ]),
      ])
    )
    expect(guide.byPriority.medium).toHaveLength(1)
    expect(guide.byPriority.medium[0].difficulty).toBe('medium')
  })

  it('少量 low 问题归入 low（easy）组', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('a.tsx', [issue('performance-warning', 'low', 'x')])])
    )
    expect(guide.byPriority.low).toHaveLength(1)
    expect(guide.byPriority.low[0].difficulty).toBe('easy')
  })

  it('easy 组件的预估时间为 issue 数 × 5 分钟', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('a.tsx', [issue('performance-warning', 'low', 'x')])])
    )
    expect(guide.byPriority.low[0].estimatedTime).toBe('5 分钟')
  })

  it('hard 组件的预估时间为 issue 数 × 20 分钟', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [
          issue('unsupported-pattern', 'high', 'x'),
          issue('error', 'high', 'y'),
        ]),
      ])
    )
    expect(guide.byPriority.high[0].estimatedTime).toBe('40 分钟')
  })

  it('总时间超过 60 分钟时以小时表示', async () => {
    const guide = await generateMigrationGuide(
      scanResult([
        mkReport('a.tsx', [
          issue('unsupported-pattern', 'high', 'x'),
          issue('error', 'high', 'y'),
          issue('side-effect', 'high', 'z'),
          issue('performance-warning', 'high', 'w'),
        ]),
      ])
    )
    expect(guide.summary.estimatedTotalTime).toContain('小时')
  })

  it('组件名缺失时 filePath 仍然记录', async () => {
    const guide = await generateMigrationGuide(
      scanResult([mkReport('anon.tsx', [issue('unsupported-pattern', 'high', 'x')])])
    )
    expect(guide.byPriority.high[0].filePath).toBe('anon.tsx')
    expect(guide.byPriority.high[0].componentName).toBeUndefined()
  })
})
