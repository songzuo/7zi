/**
 * 边界回归测试 —— ai/code 域
 *
 * 覆盖：修复建议生成的模板匹配、diff 生成、空输入、
 * 代码分析器统计口径、复杂度边界。
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { FixSuggester } from '../fix-suggester'
import { CodeAnalyzer } from '../code-analyzer'

describe('ai/code 边界回归', () => {
  let suggester: FixSuggester

  beforeEach(() => {
    suggester = new FixSuggester({ enableCache: false })
  })

  describe('FixSuggester', () => {
    it('空 issues 列表不产生任何建议', async () => {
      const fixes = await suggester.suggest('const x = 1', [], 'typescript')

      expect(fixes).toHaveLength(0)
    })

    it('未知 issue 类型产生一条通用建议', async () => {
      const fixes = await suggester.suggest('const x = 1', [
        {
          type: 'totally_unknown_issue',
          message: 'unknown',
          location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
        },
      ], 'typescript')

      expect(fixes).toHaveLength(1)
      expect(fixes[0].description).toContain('unknown')
      expect(fixes[0].riskLevel).toBe('moderate')
    })

    it('同一个 issue 只生成一条建议', async () => {
      const fixes = await suggester.suggest('const x = eval("1")', [
        {
          type: 'null_reference',
          message: 'eval usage',
          location: { start: { line: 1, column: 1 }, end: { line: 1, column: 10 } },
        },
      ], 'typescript')

      expect(fixes).toHaveLength(1)
    })

    it('多条 issue 会产生多条建议', async () => {
      const fixes = await suggester.suggest('const x = eval("1")\nconst y = eval("2")', [
        {
          type: 'null_reference',
          message: 'first',
          location: { start: { line: 1, column: 1 }, end: { line: 1, column: 10 } },
        },
        {
          type: 'null_reference',
          message: 'second',
          location: { start: { line: 2, column: 1 }, end: { line: 2, column: 10 } },
        },
      ], 'typescript')

      expect(fixes).toHaveLength(2)
    })

    it('建议按风险等级排序（safe 优先）', async () => {
      const fixes = await suggester.suggest('code', [
        {
          type: 'null_reference',
          message: 'generic',
          location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
        },
        {
          type: 'python_mutable_default',
          message: 'mutable',
          location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
        },
      ], 'typescript')

      const riskOrder = { safe: 0, moderate: 1, risky: 2 }
      const levels = fixes.map(f => riskOrder[f.riskLevel])

      expect(levels).toEqual([...levels].sort((a, b) => a - b))
    })

    it('生成的 diff 包含文件头', () => {
      const diff = suggester.generateDiff('src/a.ts', 'const a = 1', [
        {
          filePath: 'src/a.ts',
          range: { start: { line: 1, column: 1 }, end: { line: 1, column: 5 } },
          oldCode: 'const a = 1',
          newCode: 'const a = 2',
          reason: 'test',
        },
      ])

      expect(diff.diff).toContain('--- a/src/a.ts')
      expect(diff.diff).toContain('+++ b/src/a.ts')
      expect(diff.stats.changes).toBe(1)
      expect(diff.stats.additions).toBeGreaterThan(0)
      expect(diff.stats.deletions).toBeGreaterThan(0)
    })

    it('生成 diff 时不修改原始代码', () => {
      const original = 'const a = 1'
      suggester.generateDiff('src/a.ts', original, [
        {
          filePath: 'src/a.ts',
          range: { start: { line: 1, column: 1 }, end: { line: 1, column: 5 } },
          oldCode: original,
          newCode: 'const a = 2',
          reason: 'test',
        },
      ])

      expect(original).toBe('const a = 1')
    })

    it('空变更列表生成只有头部的 diff', () => {
      const diff = suggester.generateDiff('src/a.ts', 'const a = 1', [])

      expect(diff.diff).toContain('--- a/src/a.ts')
      expect(diff.stats.changes).toBe(0)
    })

    it('python 可变默认参数建议包含 None 兜底', async () => {
      const code = 'def create_list(items=[]):\n    return items'
      const fixes = await suggester.suggest(code, [
        {
          type: 'python_mutable_default',
          message: 'Mutable default argument',
          location: { start: { line: 1, column: 1 }, end: { line: 1, column: 25 } },
        },
      ], 'python')

      expect(fixes.length).toBeGreaterThan(0)
      expect(fixes[0].changes[0].newCode).toContain('None')
    })

    it('rust unwrap 建议改写为 match 或 ?', async () => {
      const code = 'let result = Some(42).unwrap();'
      const fixes = await suggester.suggest(code, [
        {
          type: 'rust_unwrap',
          message: 'Unwrap without error handling',
          location: { start: { line: 1, column: 1 }, end: { line: 1, column: 30 } },
        },
      ], 'rust')

      expect(fixes.length).toBeGreaterThan(0)
      expect(fixes[0].changes[0].newCode).not.toBe(code)
    })

    it('go goroutine 建议传入参数', async () => {
      const code = 'for _, item := range items {\n    go func() {\n        process(item)\n    }()\n}'
      const fixes = await suggester.suggest(code, [
        {
          type: 'go_goroutine_loop',
          message: 'Goroutine captures loop variable',
          location: { start: { line: 2, column: 1 }, end: { line: 4, column: 4 } },
        },
      ], 'go')

      expect(fixes.length).toBeGreaterThan(0)
      expect(fixes[0].riskLevel).toBe('moderate')
    })
  })

  describe('CodeAnalyzer', () => {
    let analyzer: CodeAnalyzer

    beforeEach(() => {
      analyzer = new CodeAnalyzer({ enableCache: false })
    })

    it('空字符串分析不报错', async () => {
      const result = await analyzer.analyze('', 'typescript')

      expect(result.stats.linesOfCode).toBe(0)
      expect(result.stats.classes).toBe(0)
      expect(result.stats.functions).toBe(0)
    })

    it('只含注释的代码没有函数与类', async () => {
      const result = await analyzer.analyze('// 只有注释\n/* block */', 'typescript')

      expect(result.stats.classes).toBe(0)
      expect(result.stats.functions).toBe(0)
    })

    it('统计 TypeScript 的 class 与 interface', async () => {
      const result = await analyzer.analyze(
        'class A {}\ninterface B {}\nclass C {}',
        'typescript'
      )

      expect(result.stats.classes).toBe(3)
    })

    it('统计 Python 的 class 与 def', async () => {
      const result = await analyzer.analyze(
        'class A:\n    pass\n\ndef f():\n    pass',
        'python'
      )

      expect(result.stats.classes).toBe(1)
      expect(result.stats.functions).toBeGreaterThanOrEqual(1)
    })

    it('统计 Go 的 struct', async () => {
      const result = await analyzer.analyze('type User struct {\n\tName string\n}', 'go')

      expect(result.stats.classes).toBe(1)
    })

    it('统计 Rust 的 struct 与 enum', async () => {
      const result = await analyzer.analyze('struct A { x: i32 }\nenum B { C }', 'rust')

      expect(result.stats.classes).toBe(2)
    })

    it('空代码的循环复杂度为 1', async () => {
      const result = await analyzer.analyze('', 'typescript')

      expect(result.complexity.cyclomatic).toBe(1)
    })

    it('复杂度随分支数量增长', async () => {
      const simple = await analyzer.analyze('function f(a) { return a }', 'typescript')
      const complex = await analyzer.analyze(
        'function f(a) { if (a) { return 1 } else { return 2 } }',
        'typescript'
      )

      expect(complex.complexity.cyclomatic).toBeGreaterThan(simple.complexity.cyclomatic)
    })

    it('提取外部 import 依赖并过滤相对路径', async () => {
      const result = await analyzer.analyze(
        "import { a } from './a'\nimport b from 'b-lib'",
        'typescript'
      )

      expect(result.dependencies).toContain('b-lib')
      expect(result.dependencies).not.toContain('./a')
    })

    it('启用缓存后相同输入返回相同结果', async () => {
      const cached = new CodeAnalyzer({ enableCache: true })
      const code = 'class A {}'

      const first = await cached.analyze(code, 'typescript')
      const second = await cached.analyze(code, 'typescript')

      expect(second.stats.classes).toBe(first.stats.classes)
      expect(second.stats.functions).toBe(first.stats.functions)
    })

    it('维护性指数落在 0-100 区间', async () => {
      const result = await analyzer.analyze('class A { m() { return 1 } }', 'typescript')

      expect(result.complexity.maintainability).toBeGreaterThanOrEqual(0)
      expect(result.complexity.maintainability).toBeLessThanOrEqual(100)
    })
  })
})
