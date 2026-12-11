/**
 * T838 — task-parser-integration.ts
 * Only stub: CodeEnhancer from '../index' (hand-written fake recording args,
 * programmable returns). Integration layer runs real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  interface Call { args: any[] }
  class FakeCodeEnhancer {
    static instances: FakeCodeEnhancer[] = []
    constructorConfig: any
    fullAnalysisCalls: Call[] = []
    suggestFixesCalls: Call[] = []
    fullAnalysisImpl: (...a: any[]) => any = () => h.defaultFullAnalysis()
    suggestFixesImpl: (...a: any[]) => any = () => h.defaultFixes()
    constructor(config?: any) {
      this.constructorConfig = config
      FakeCodeEnhancer.instances.push(this)
    }
    async fullAnalysis(code: string, language: string) {
      this.fullAnalysisCalls.push({ args: [code, language] })
      return this.fullAnalysisImpl(code, language)
    }
    async suggestFixes(code: string, issues: any, language: string) {
      this.suggestFixesCalls.push({ args: [code, issues, language] })
      return this.suggestFixesImpl(code, issues, language)
    }
    // extra surface recordings (in case integration calls them)
    async analyze(...a: any[]) { this.fullAnalysisCalls.push({ args: a }); return h.defaultFullAnalysis() }
    async review(...a: any[]) { this.fullAnalysisCalls.push({ args: a }); return {} }
  }
  const defaultFullAnalysis = () => ({
    analysis: { language: 'typescript', complexity: { cyclomatic: 1, cognitive: 1, maintainability: 90 }, stats: { linesOfCode: 3, blankLines: 0, commentLines: 0, functions: 1, classes: 0 }, dependencies: [], exports: [], imports: [] },
    review: { issues: [], score: { overall: 100, readability: 100, maintainability: 100, security: 100, performance: 100 }, stats: { total: 0, critical: 0, high: 0, medium: 0, low: 0 } },
    bugs: [],
    fixes: [],
    summary: { totalIssues: 0, criticalIssues: 0, highIssues: 0, mediumIssues: 0, lowIssues: 0 },
  })
  const defaultFixes = () => [{ id: 'fix-1', description: 'd', changes: [], riskLevel: 'safe', estimatedSuccessRate: 0.9, explanation: 'e' }]
  return { FakeCodeEnhancer, defaultFullAnalysis, defaultFixes }
})

vi.mock('../index', () => ({ CodeEnhancer: h.FakeCodeEnhancer }))

import {
  IntelligentTaskParser,
  WorkflowCodeGenerator,
  intelligentTaskParser,
  workflowCodeGenerator,
} from '../task-parser-integration'

const instances = () => h.FakeCodeEnhancer.instances
const lastEnhancer = () => instances()[instances().length - 1]
function enhancerFor(parser: any) {
  // private field accessed for test inspection only
  return parser['codeEnhancer']
}

const bug = (over: any = {}) => ({
  type: 'null-deref',
  severity: 'high',
  message: 'possible null',
  location: { start: { line: 3, column: 5 }, end: { line: 3, column: 12 } },
  possibleCauses: ['x', 'y'],
  detectionMethod: 'pattern',
  ...over,
})

beforeEach(() => {
  for (const inst of instances()) {
    inst.fullAnalysisCalls.length = 0
    inst.suggestFixesCalls.length = 0
    inst.fullAnalysisImpl = () => h.defaultFullAnalysis()
    inst.suggestFixesImpl = () => h.defaultFixes()
  }
})

describe('constructor / config passthrough to CodeEnhancer', () => {
  it('IntelligentTaskParser({enableCache:true}) passes exact object', () => {
    const cfg = { enableCache: true }
    const p = new IntelligentTaskParser(cfg)
    expect(enhancerFor(p).constructorConfig).toBe(cfg)
    expect(enhancerFor(p).constructorConfig).toEqual({ enableCache: true })
  })
  it('passes {enableCache:false} verbatim', () => {
    const p = new IntelligentTaskParser({ enableCache: false })
    expect(enhancerFor(p).constructorConfig).toEqual({ enableCache: false })
  })
  it('no-arg constructor passes undefined to CodeEnhancer', () => {
    const p = new IntelligentTaskParser()
    expect(enhancerFor(p).constructorConfig).toBeUndefined()
  })
  it('empty object {} passes {} (no defaults injected by integration layer)', () => {
    const p = new IntelligentTaskParser({})
    expect(enhancerFor(p).constructorConfig).toEqual({})
  })
  it('WorkflowCodeGenerator passes undefined (no config shape at all)', () => {
    const g = new WorkflowCodeGenerator()
    expect(enhancerFor(g).constructorConfig).toBeUndefined()
  })
  it('each parser instance owns a distinct CodeEnhancer instance', () => {
    const a = new IntelligentTaskParser(); const b = new IntelligentTaskParser()
    expect(enhancerFor(a)).not.toBe(enhancerFor(b))
    expect(enhancerFor(a)).toBeInstanceOf(h.FakeCodeEnhancer)
  })
  it('singleton intelligentTaskParser was constructed with undefined config', () => {
    expect(enhancerFor(intelligentTaskParser).constructorConfig).toBeUndefined()
  })
  it('singleton workflowCodeGenerator was constructed with undefined config', () => {
    expect(enhancerFor(workflowCodeGenerator).constructorConfig).toBeUndefined()
  })
})

describe('analyzeCodeSnippet delegation + passthrough', () => {
  it('typescript: delegates fullAnalysis(code, language) and returns result verbatim', async () => {
    const p = new IntelligentTaskParser()
    const r: any = await p.analyzeCodeSnippet('const x=1', 'typescript')
    expect(enhancerFor(p).fullAnalysisCalls).toEqual([{ args: ['const x=1', 'typescript'] }])
    expect(r).toEqual(h.defaultFullAnalysis())
    expect(r.summary.totalIssues).toBe(0)
    expect(r.analysis.language).toBe('typescript')
  })
  it.each(['javascript', 'python', 'go', 'rust', 'java', 'csharp'] as const)(
    '%s: language delegated verbatim', async (lang) => {
      const p = new IntelligentTaskParser()
      await p.analyzeCodeSnippet('code', lang as any)
      expect(enhancerFor(p).fullAnalysisCalls[0].args).toEqual(['code', lang])
    })
  it('empty code string delegated without short-circuit (no guard in integration layer)', async () => {
    const p = new IntelligentTaskParser()
    await p.analyzeCodeSnippet('', 'typescript')
    expect(enhancerFor(p).fullAnalysisCalls[0].args).toEqual(['', 'typescript'])
  })
  it('whitespace-only code delegated verbatim', async () => {
    const p = new IntelligentTaskParser()
    await p.analyzeCodeSnippet('  \n\t ', 'python')
    expect(enhancerFor(p).fullAnalysisCalls[0].args).toEqual(['  \n\t ', 'python'])
  })
  it('QUIRK: invalid language delegated verbatim — no validation in integration layer', async () => {
    const p = new IntelligentTaskParser()
    await p.analyzeCodeSnippet('x', 'invalid-lang' as any)
    expect(enhancerFor(p).fullAnalysisCalls[0].args).toEqual(['x', 'invalid-lang'])
  })
  it('programmable structured result passed through by reference/value', async () => {
    const p = new IntelligentTaskParser()
    const custom = { marker: 'custom-result', summary: { totalIssues: 7 } }
    enhancerFor(p).fullAnalysisImpl = () => custom
    const r: any = await p.analyzeCodeSnippet('c', 'go')
    expect(r).toBe(custom)
  })
  it('async reject from fullAnalysis propagates', async () => {
    const p = new IntelligentTaskParser()
    enhancerFor(p).fullAnalysisImpl = () => { throw new Error('enhancer boom') }
    await expect(p.analyzeCodeSnippet('c', 'typescript')).rejects.toThrow('enhancer boom')
  })
  it('malformed: fullAnalysis returns null -> analyzeCodeSnippet locks passthrough (no guard)', async () => {
    const p = new IntelligentTaskParser()
    enhancerFor(p).fullAnalysisImpl = () => null
    await expect(p.analyzeCodeSnippet('c', 'typescript')).resolves.toBeNull()
  })
  it('malformed: fullAnalysis returns undefined -> undefined passthrough', async () => {
    const p = new IntelligentTaskParser()
    enhancerFor(p).fullAnalysisImpl = () => undefined
    await expect(p.analyzeCodeSnippet('c', 'typescript')).resolves.toBeUndefined()
  })
  it('malformed: fullAnalysis returns {} -> {} passthrough (no shape guard)', async () => {
    const p = new IntelligentTaskParser()
    enhancerFor(p).fullAnalysisImpl = () => ({})
    await expect(p.analyzeCodeSnippet('c', 'typescript')).resolves.toEqual({})
  })
})

describe('generateFixes mapping + delegation', () => {
  it('maps issues: keeps type/severity/message/location, drops possibleCauses & detectionMethod', async () => {
    const p = new IntelligentTaskParser()
    const r: any = await p.generateFixes('code', [bug()], 'typescript')
    const call = enhancerFor(p).suggestFixesCalls[0]
    expect(call.args[0]).toBe('code')
    expect(call.args[2]).toBe('typescript')
    expect(call.args[1]).toEqual([{
      type: 'null-deref', severity: 'high', message: 'possible null',
      location: { start: { line: 3, column: 5 }, end: { line: 3, column: 12 } },
    }])
    expect(call.args[1][0]).not.toHaveProperty('possibleCauses')
    expect(call.args[1][0]).not.toHaveProperty('detectionMethod')
    expect(r).toEqual(h.defaultFixes())
    expect(r[0].id).toBe('fix-1')
  })
  it('empty issues array delegated as []', async () => {
    const p = new IntelligentTaskParser()
    await p.generateFixes('c', [], 'python')
    expect(enhancerFor(p).suggestFixesCalls[0].args).toEqual(['c', [], 'python'])
  })
  it('multiple issues preserve order and location objects', async () => {
    const p = new IntelligentTaskParser()
    const issues = [bug({ type: 'a' }), bug({ type: 'b', severity: 'low', location: { start: { line: 9, column: 1 }, end: { line: 9, column: 2 } } })]
    await p.generateFixes('c', issues as any, 'rust')
    const mapped = enhancerFor(p).suggestFixesCalls[0].args[1]
    expect(mapped.map((m: any) => m.type)).toEqual(['a', 'b'])
    expect(mapped[1].location).toEqual({ start: { line: 9, column: 1 }, end: { line: 9, column: 2 } })
    expect(mapped[1].severity).toBe('low')
  })
  it('language param delegated verbatim incl. invalid language (no validation)', async () => {
    const p = new IntelligentTaskParser()
    await p.generateFixes('c', [bug()], 'nope' as any)
    expect(enhancerFor(p).suggestFixesCalls[0].args[2]).toBe('nope')
  })
  it('async reject from suggestFixes propagates', async () => {
    const p = new IntelligentTaskParser()
    enhancerFor(p).suggestFixesImpl = () => { throw new Error('fix boom') }
    await expect(p.generateFixes('c', [bug()], 'typescript')).rejects.toThrow('fix boom')
  })
  it('QUIRK lock: issue missing location -> rejects TypeError (unguarded .start access)', async () => {
    const p = new IntelligentTaskParser()
    const bad = { type: 'x', severity: 'high', message: 'm' } as any
    await expect(p.generateFixes('c', [bad], 'typescript')).rejects.toThrow(TypeError)
    expect(enhancerFor(p).suggestFixesCalls).toHaveLength(0)
  })
  it('QUIRK lock: null issue -> rejects TypeError, enhancer not called', async () => {
    const p = new IntelligentTaskParser()
    await expect(p.generateFixes('c', [null] as any, 'typescript')).rejects.toThrow(TypeError)
    expect(enhancerFor(p).suggestFixesCalls).toHaveLength(0)
  })
  it('programmable suggestFixes result passthrough by reference', async () => {
    const p = new IntelligentTaskParser()
    const custom = [{ id: 'z' }]
    enhancerFor(p).suggestFixesImpl = () => custom
    await expect(p.generateFixes('c', [bug()], 'java')).resolves.toBe(custom)
  })
})

describe('parseWithCodeGeneration orchestration (placeholder path)', () => {
  it('returns placeholder task, empty suggestions, null analysis', async () => {
    const p = new IntelligentTaskParser()
    const r = await p.parseWithCodeGeneration('build me a thing')
    expect(r.task).toEqual({ intent: 'automation', nodes: [], edges: [] })
    expect(r.codeSuggestions).toEqual([])
    expect(r.analysis).toBeNull()
  })
  it('result has exactly keys task/codeSuggestions/analysis', async () => {
    const p = new IntelligentTaskParser()
    const r = await p.parseWithCodeGeneration('x')
    expect(Object.keys(r).sort()).toEqual(['analysis', 'codeSuggestions', 'task'])
  })
  it('QUIRK: empty nodes => fullAnalysis never called (analysis branch is dead/placeholder)', async () => {
    const p = new IntelligentTaskParser()
    await p.parseWithCodeGeneration('anything with code class Foo {}')
    expect(enhancerFor(p).fullAnalysisCalls).toHaveLength(0)
    expect(enhancerFor(p).suggestFixesCalls).toHaveLength(0)
  })
  it('input ignored: varied inputs produce identical placeholder result', async () => {
    const p = new IntelligentTaskParser()
    const a = await p.parseWithCodeGeneration('first')
    const b = await p.parseWithCodeGeneration('')
    const c = await p.parseWithCodeGeneration('completely different task 日本語')
    expect(b).toEqual(a); expect(c).toEqual(a)
  })
  it('task object is fresh per call (not a shared mutable singleton)', async () => {
    const p = new IntelligentTaskParser()
    const a = await p.parseWithCodeGeneration('x'); const b = await p.parseWithCodeGeneration('x')
    expect(a.task).not.toBe(b.task)
    expect(a.codeSuggestions).not.toBe(b.codeSuggestions)
  })
})

describe('WorkflowCodeGenerator.generateNodeCode orchestration', () => {
  const cases: Array<[string, string]> = [
    ['agent', 'class AgentNode'],
    ['condition', 'class ConditionNode'],
    ['wait', 'class WaitNode'],
    ['http', 'class HttpNode'],
    ['parallel', 'class ParallelNode'],
  ]
  it.each(cases)('%s template selected: output contains %s', async (nodeType, marker) => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode(nodeType, {})
    expect(out).toContain(marker)
    expect(out).not.toContain('class WorkflowNode')
  })
  it('unknown nodeType falls back to default template (exact-ish)', async () => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode('nonexistent', {})
    expect(out).toContain('// Generic workflow node')
    expect(out).toContain('class WorkflowNode')
    expect(out).toContain('async execute(input: unknown)')
    expect(out).toContain('return input;')
  })
  it('empty-string nodeType falls back to default', async () => {
    const g = new WorkflowCodeGenerator()
    expect(await g.generateNodeCode('', {})).toContain('class WorkflowNode')
  })
  it('QUIRK: nodeType is case-sensitive — "Agent" falls back to default', async () => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode('Agent', {})
    expect(out).toContain('class WorkflowNode')
    expect(out).not.toContain('AgentNode')
  })
  it('agent template per-field content (prompt/agentId/execute)', async () => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode('agent', {})
    for (const s of ['private agentId', 'private prompt', 'async execute(input: unknown)', "return { result: 'success' }"]) expect(out).toContain(s)
  })
  it('condition template per-field content (eval/expression/labels)', async () => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode('condition', {})
    for (const s of ['const result = this.expression', 'trueLabel', 'falseLabel', 'nextNode']) expect(out).toContain(s)
    expect(out).not.toContain('eval(this.expression)')
  })
  it('wait template per-field content (multipliers)', async () => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode('wait', {})
    for (const s of ['convertToMs', 'seconds: 1000', 'minutes: 60000', 'hours: 3600000']) expect(out).toContain(s)
  })
  it('http template per-field content (fetch/method/url/headers)', async () => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode('http', {})
    for (const s of ['fetch(this.url', "|| 'GET'", 'JSON.stringify(data)']) expect(out).toContain(s)
  })
  it('parallel template per-field content (Promise.all/branches)', async () => {
    const g = new WorkflowCodeGenerator()
    const out = await g.generateNodeCode('parallel', {})
    for (const s of ['Promise.all(promises)', 'this.branches.map']) expect(out).toContain(s)
  })
  it('QUIRK: _language ignored — typescript vs python outputs identical, enhancer not called', async () => {
    const g = new WorkflowCodeGenerator()
    const a = await g.generateNodeCode('agent', {}, 'typescript')
    const b = await g.generateNodeCode('agent', {}, 'python')
    expect(a).toBe(b)
    expect(enhancerFor(g).fullAnalysisCalls).toHaveLength(0)
    expect(enhancerFor(g).suggestFixesCalls).toHaveLength(0)
  })
  it('QUIRK: config substitution is a no-op in practice — templates contain no ${key}/{{key}} placeholders', async () => {
    const g = new WorkflowCodeGenerator()
    const plain = await g.generateNodeCode('agent', {})
    const withCfg = await g.generateNodeCode('agent', { agentId: 'A1', prompt: 'P', '${agentId}': 'ZZZ', '{{prompt}}': 'YYY' })
    expect(withCfg).toBe(plain)
    expect(withCfg).not.toContain('A1')
  })
  it('returns a Promise<string> (async resolve)', async () => {
    const g = new WorkflowCodeGenerator()
    const r = g.generateNodeCode('wait', {})
    expect(r).toBeInstanceOf(Promise)
    await expect(r).resolves.toContain('class WaitNode')
  })
  it('QUIRK lock: null config -> rejects TypeError from Object.entries (no guard)', async () => {
    const g = new WorkflowCodeGenerator()
    await expect(g.generateNodeCode('agent', null as any)).rejects.toThrow(TypeError)
  })
  it('QUIRK lock: undefined config -> rejects TypeError from Object.entries', async () => {
    const g = new WorkflowCodeGenerator()
    await expect(g.generateNodeCode('agent', undefined as any)).rejects.toThrow(TypeError)
  })
})

describe('singleton identity', () => {
  it('intelligentTaskParser is instance of IntelligentTaskParser', () => {
    expect(intelligentTaskParser).toBeInstanceOf(IntelligentTaskParser)
  })
  it('workflowCodeGenerator is instance of WorkflowCodeGenerator', () => {
    expect(workflowCodeGenerator).toBeInstanceOf(WorkflowCodeGenerator)
  })
  it('singletons are not identical to fresh instances', () => {
    expect(intelligentTaskParser).not.toBe(new IntelligentTaskParser())
    expect(workflowCodeGenerator).not.toBe(new WorkflowCodeGenerator())
  })
  it('singleton analyzeCodeSnippet routes through its own CodeEnhancer', async () => {
    await intelligentTaskParser.analyzeCodeSnippet('sing', 'go')
    const enh = enhancerFor(intelligentTaskParser)
    expect(enh.fullAnalysisCalls).toEqual([{ args: ['sing', 'go'] }])
  })
  it('two imports of module yield same singleton references', async () => {
    const again: any = await import('../task-parser-integration')
    expect(again.intelligentTaskParser).toBe(intelligentTaskParser)
    expect(again.workflowCodeGenerator).toBe(workflowCodeGenerator)
    expect(again.IntelligentTaskParser).toBe(IntelligentTaskParser)
    expect(again.WorkflowCodeGenerator).toBe(WorkflowCodeGenerator)
  })
  it('singleton workflowCodeGenerator generates code via real template path', async () => {
    expect(await workflowCodeGenerator.generateNodeCode('http', {})).toContain('class HttpNode')
  })
})
