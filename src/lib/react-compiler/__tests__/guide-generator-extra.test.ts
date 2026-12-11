/**
 * React Compiler Migration Guide Generator — 补充覆盖（migration/guide-generator.ts）
 *
 * 重点：指南结构完整性、幂等性、状态/风险/时间计算、Markdown 输出、批量摘要。
 */

import { describe, it, expect } from 'vitest'
import { MigrationGuideGenerator, generateBatchGuides } from '../migration/guide-generator'
import { IncompatibilityReport, CompilerIssue } from '../diagnostics/scanner'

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

describe('guide-generator — 指南结构完整性', () => {
  const generator = new MigrationGuideGenerator()

  it('无问题的组件状态为 ready 且只含测试步骤', () => {
    const guide = generator.generateGuide(mkReport('clean.tsx', [], 'Clean'))
    expect(guide.currentStatus).toBe('ready')
    expect(guide.steps).toHaveLength(1)
    expect(guide.steps[0].type).toBe('test')
    expect(guide.steps[0].order).toBe(1)
  })

  it('组件名缺失时回退为 Unknown', () => {
    const guide = generator.generateGuide(mkReport('anon.tsx', []))
    expect(guide.componentName).toBe('Unknown')
  })

  it('文件路径原样保留', () => {
    const guide = generator.generateGuide(mkReport('src/a/Bad.tsx', []))
    expect(guide.filePath).toBe('src/a/Bad.tsx')
  })

  it('步骤 order 连续递增', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [
        issue('unsupported-pattern', 'high', 'x'),
        issue('side-effect', 'medium', 'y'),
        issue('performance-warning', 'low', 'z'),
      ])
    )
    expect(guide.steps.map(s => s.order)).toEqual([1, 2, 3, 4])
  })

  it('unsupported-pattern 步骤类型为 fix 且带代码示例', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'ref.current assignment here')])
    )
    const step = guide.steps[0]
    expect(step.type).toBe('fix')
    expect(step.codeExample?.before).toContain('useRef')
    expect(step.codeExample?.after).toContain('useEffect')
  })

  it('dangerouslySetInnerHTML 步骤给出 DOMPurify 示例', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('unsupported-pattern', 'medium', 'dangerouslySetInnerHTML usage')])
    )
    expect(guide.steps[0].codeExample?.before).toContain('dangerouslySetInnerHTML')
    expect(guide.steps[0].codeExample?.after).toContain('DOMPurify')
  })

  it('side-effect 步骤类型为 fix', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', [issue('side-effect', 'medium', 'x')]))
    expect(guide.steps[0].type).toBe('fix')
    expect(guide.steps[0].estimatedTime).toBe('20 min')
  })

  it('performance-warning 步骤类型为 optimize', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('performance-warning', 'low', 'x')])
    )
    expect(guide.steps[0].type).toBe('optimize')
    expect(guide.steps[0].priority).toBe('low')
  })

  it('未知 issue 类型不生成步骤（只保留测试步骤）', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', [issue('error', 'high', 'x')]))
    expect(guide.steps).toHaveLength(1)
    expect(guide.steps[0].type).toBe('test')
  })

  it('unsupported-pattern 的 high 严重级别耗时 30 分钟', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'x')])
    )
    expect(guide.steps[0].estimatedTime).toBe('30 min')
  })

  it('unsupported-pattern 的 low 严重级别耗时 15 分钟', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('unsupported-pattern', 'low', 'x')])
    )
    expect(guide.steps[0].estimatedTime).toBe('15 min')
  })
})

describe('guide-generator — 状态与风险等级', () => {
  const generator = new MigrationGuideGenerator()

  it('high 问题超过 2 个状态为 complex', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [
        issue('unsupported-pattern', 'high', 'x'),
        issue('error', 'high', 'y'),
        issue('side-effect', 'high', 'z'),
      ])
    )
    expect(guide.currentStatus).toBe('complex')
  })

  it('少量问题状态为 needs-fixes', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', [issue('side-effect', 'medium', 'x')]))
    expect(guide.currentStatus).toBe('needs-fixes')
  })

  it('无问题风险等级为 low', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', []))
    expect(guide.riskLevel).toBe('low')
  })

  it('仅含 high 问题但数量少时风险等级为 medium', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'x')])
    )
    expect(guide.riskLevel).toBe('medium')
  })

  it('high 问题且数量多时风险等级为 high', () => {
    const issues = Array.from({ length: 6 }, (_, i) =>
      issue('unsupported-pattern', 'high', `x${i}`)
    )
    const guide = generator.generateGuide(mkReport('a.tsx', issues))
    expect(guide.riskLevel).toBe('high')
  })

  it('问题数多但无 high 时风险等级为 medium', () => {
    const issues = Array.from({ length: 6 }, (_, i) =>
      issue('performance-warning', 'low', `x${i}`)
    )
    const guide = generator.generateGuide(mkReport('a.tsx', issues))
    expect(guide.riskLevel).toBe('medium')
  })

  it('全部为 performance-warning 时可自动修复', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('performance-warning', 'low', 'x')])
    )
    expect(guide.autoFixable).toBe(true)
  })

  it('含非 performance-warning 时不可自动修复', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [
        issue('performance-warning', 'low', 'x'),
        issue('side-effect', 'medium', 'y'),
      ])
    )
    expect(guide.autoFixable).toBe(false)
  })

  it('无问题时 autoFixable 为 true（空数组 every）', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', []))
    expect(guide.autoFixable).toBe(true)
  })
})

describe('guide-generator — 总时间估算', () => {
  const generator = new MigrationGuideGenerator()

  it('总时间在 30~59 分钟之间时仍直接输出分钟数', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', [issue('side-effect', 'medium', 'x')]))
    expect(guide.estimatedTotalTime).toBe('30 min')
  })

  it('总时间达到小时级时输出 h + min 组合', () => {
    const issues = Array.from({ length: 6 }, (_, i) =>
      issue('unsupported-pattern', 'high', `x${i}`)
    )
    const guide = generator.generateGuide(mkReport('a.tsx', issues))
    expect(guide.estimatedTotalTime).toContain('h')
  })

  it('整小时时只输出 h（不带 0min）', () => {
    const issues = [
      issue('unsupported-pattern', 'high', 'x1'),
      issue('unsupported-pattern', 'high', 'x2'),
      issue('side-effect', 'medium', 'y1'),
      issue('side-effect', 'medium', 'y2'),
      issue('performance-warning', 'low', 'z1'),
    ]
    // 30*2 + 20*2 + 10*1 + 测试步骤 10 = 120 分钟 = 2h
    const guide = generator.generateGuide(mkReport('a.tsx', issues))
    expect(guide.estimatedTotalTime).toBe('2h')
  })
})

describe('guide-generator — 幂等性', () => {
  const generator = new MigrationGuideGenerator()
  const report = mkReport(
    'a.tsx',
    [
      issue('unsupported-pattern', 'high', 'ref.current assignment'),
      issue('performance-warning', 'low', 'nested map'),
    ],
    'A'
  )

  it('对同一报告重复生成结果完全一致', () => {
    const g1 = generator.generateGuide(report)
    const g2 = generator.generateGuide(report)
    expect(g1).toEqual(g2)
  })

  it('重复生成不累积状态（步骤数不增长）', () => {
    generator.generateGuide(report)
    generator.generateGuide(report)
    const g3 = generator.generateGuide(report)
    expect(g3.steps).toHaveLength(3)
  })

  it('不同实例生成同一报告结果一致', () => {
    const a = new MigrationGuideGenerator().generateGuide(report)
    const b = new MigrationGuideGenerator().generateGuide(report)
    expect(a).toEqual(b)
  })
})

describe('guide-generator — Markdown 输出', () => {
  const generator = new MigrationGuideGenerator()

  it('包含标题、文件、状态、时间与风险等级', () => {
    const guide = generator.generateGuide(mkReport('src/a.tsx', [], 'MyComp'))
    const md = generator.generateMarkdown(guide)
    expect(md).toContain('# Migration Guide: MyComp')
    expect(md).toContain('src/a.tsx')
    expect(md).toContain('**Status**: ready')
    expect(md).toContain('**Risk Level**: low')
  })

  it('输出每个步骤的编号/类型/优先级/耗时', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', [issue('side-effect', 'medium', 'x')]))
    const md = generator.generateMarkdown(guide)
    expect(md).toContain('### 1.')
    expect(md).toContain('**Type**: fix')
    expect(md).toContain('**Priority**: medium')
  })

  it('有代码示例时输出 Before/After 代码块', () => {
    const guide = generator.generateGuide(
      mkReport('a.tsx', [issue('unsupported-pattern', 'high', 'ref.current x')])
    )
    const md = generator.generateMarkdown(guide)
    expect(md).toContain('**Before**:')
    expect(md).toContain('**After**:')
    expect(md).toContain('```jsx')
  })

  it('无代码示例时不输出 Before/After', () => {
    const guide = generator.generateGuide(mkReport('a.tsx', [issue('side-effect', 'medium', 'x')]))
    const md = generator.generateMarkdown(guide)
    expect(md).not.toContain('**Before**:')
  })
})

describe('guide-generator — 批量生成', () => {
  it('批量生成与逐个生成结果一致', () => {
    const reports = [
      mkReport('a.tsx', [], 'A'),
      mkReport('b.tsx', [issue('side-effect', 'medium', 'x')], 'B'),
    ]
    const { guides } = generateBatchGuides(reports)
    const generator = new MigrationGuideGenerator()
    expect(guides[0]).toEqual(generator.generateGuide(reports[0]))
    expect(guides[1]).toEqual(generator.generateGuide(reports[1]))
  })

  it('批量摘要统计 ready / needs-fixes / complex 数量', () => {
    const reports = [
      mkReport('a.tsx', [], 'A'),
      mkReport('b.tsx', [issue('side-effect', 'medium', 'x')], 'B'),
      mkReport(
        'c.tsx',
        [
          issue('unsupported-pattern', 'high', 'x'),
          issue('error', 'high', 'y'),
          issue('side-effect', 'high', 'z'),
        ],
        'C'
      ),
    ]
    const { summary } = generateBatchGuides(reports)
    expect(summary).toContain('Ready for React Compiler: 1 components')
    expect(summary).toContain('Need minor fixes: 1 components')
    expect(summary).toContain('Complex migration: 1 components')
    expect(summary).toContain('Total: 3 components analyzed')
  })

  it('空数组批量生成摘要为 0', () => {
    const { guides, summary } = generateBatchGuides([])
    expect(guides).toEqual([])
    expect(summary).toContain('Total: 0 components analyzed')
  })
})
