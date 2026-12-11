/**
 * T805 — BudgetParser real-behavior tests
 * Subject: src/lib/performance/budget-control/budget-parser.ts
 * All error-string assertions are locked to the exact source validate() strings.
 */
import { describe, it, expect } from 'vitest'
import BudgetParserDefault, {
  BudgetParser,
  budgetParser,
  VALID_METRICS,
  DEFAULT_TOLERANCES,
  RECOMMENDED_BUDGETS,
} from '../budget-parser'

const validObj = () => ({
  budgets: [
    {
      path: '/',
      timings: [
        { metric: 'LCP', budget: 2500, tolerance: 0.1 },
        { metric: 'FID', budget: 100 },
      ],
    },
  ],
})

describe('exports & constants', () => {
  it('VALID_METRICS has the six metrics in source order', () => {
    expect([...VALID_METRICS]).toEqual(['LCP', 'FID', 'CLS', 'TBT', 'TTFB', 'FCP'])
  })
  it('DEFAULT_TOLERANCES and RECOMMENDED_BUDGETS exact values', () => {
    expect(DEFAULT_TOLERANCES).toEqual({ LCP: 0.1, FID: 0.15, CLS: 0.2, TBT: 0.15, TTFB: 0.2, FCP: 0.15 })
    expect(RECOMMENDED_BUDGETS).toEqual({ LCP: 2500, FID: 100, CLS: 0.1, TBT: 300, TTFB: 800, FCP: 1800 })
  })
  it('default export is the BudgetParser class; singleton is an instance', () => {
    expect(BudgetParserDefault).toBe(BudgetParser)
    expect(budgetParser).toBeInstanceOf(BudgetParser)
  })
  it('singleton parses a valid config', () => {
    const r = budgetParser.parseObject(validObj())
    expect(r.success).toBe(true)
    expect(r.config?.budgets[0].path).toBe('/')
  })
})

describe('parse() JSON handling', () => {
  const p = new BudgetParser()
  it('valid JSON string → success, no errors/warnings', () => {
    const r = p.parse(JSON.stringify(validObj()))
    expect(r.success).toBe(true)
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
    expect(r.config?.budgets[0].timings[0]).toMatchObject({ metric: 'LCP', budget: 2500 })
  })
  it('invalid JSON → success false, null config, "Invalid JSON: " prefix', () => {
    const r = p.parse('{not json')
    expect(r.success).toBe(false)
    expect(r.config).toBeNull()
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0].startsWith('Invalid JSON: ')).toBe(true)
    expect(r.warnings).toEqual([])
  })
  it('empty string → Invalid JSON', () => {
    const r = p.parse('')
    expect(r.success).toBe(false)
    expect(r.errors[0]).toMatch(/^Invalid JSON: /)
  })
  it('JSON non-objects (null/number/string/boolean) → "Configuration must be an object"', () => {
    for (const s of ['null', '42', '"hello"', 'true']) {
      const r = p.parse(s)
      expect(r.success).toBe(false)
      expect(r.errors).toEqual(['Configuration must be an object'])
    }
  })
  it('JSON array → passes object check, then "Missing required field: budgets"', () => {
    // BUG-LOCKED: typeof [] === 'object', so arrays are not rejected as non-objects;
    // they fall through to the missing-field error.
    const r = p.parse('[]')
    expect(r.success).toBe(false)
    expect(r.errors).toEqual(['Missing required field: budgets'])
  })
})

describe('validate() top-level structure', () => {
  const p = new BudgetParser()
  it('null / undefined / primitives → Configuration must be an object', () => {
    for (const v of [null, undefined, 42, 'x', true]) {
      expect(p.validate(v)).toEqual({ valid: false, errors: ['Configuration must be an object'] })
    }
  })
  it('missing budgets field', () => {
    expect(p.validate({})).toEqual({ valid: false, errors: ['Missing required field: budgets'] })
    expect(p.validate({ other: 1 }).errors).toEqual(['Missing required field: budgets'])
  })
  it('budgets not an array → "budgets must be an array" (early return, no further errors)', () => {
    expect(p.validate({ budgets: {} }).errors).toEqual(['budgets must be an array'])
    expect(p.validate({ budgets: 'x' }).errors).toEqual(['budgets must be an array'])
    expect(p.validate({ budgets: null }).errors).toEqual(['budgets must be an array'])
  })
  it('empty budgets array is valid', () => {
    expect(p.validate({ budgets: [] })).toEqual({ valid: true, errors: [] })
  })
  it('valid config validates clean', () => {
    expect(p.validate(validObj())).toEqual({ valid: true, errors: [] })
  })
})

describe('validate() budget entries: path & timings structure', () => {
  const p = new BudgetParser()
  const withBudget = (b: unknown) => p.validate({ budgets: [b] }).errors
  it('non-object budget entries → "budgets[i] must be an object"', () => {
    expect(withBudget(null)).toEqual(['budgets[0] must be an object'])
    expect(withBudget(42)).toEqual(['budgets[0] must be an object'])
    expect(p.validate({ budgets: [{ path: '/', timings: [] }, 'x'] }).errors)
      .toEqual(['budgets[1] must be an object'])
  })
  it('missing / empty / non-string path → "budgets[0].path must be a non-empty string"', () => {
    expect(withBudget({ timings: [] })).toEqual(['budgets[0].path must be a non-empty string'])
    expect(withBudget({ path: '', timings: [] })).toEqual(['budgets[0].path must be a non-empty string'])
    expect(withBudget({ path: 123, timings: [] })).toEqual(['budgets[0].path must be a non-empty string'])
  })
  it('path error does not stop timings validation (errors accumulate)', () => {
    expect(withBudget({})).toEqual([
      'budgets[0].path must be a non-empty string',
      'budgets[0].timings must be an array',
    ])
  })
  it('missing / non-array timings → "budgets[0].timings must be an array" and early return per budget', () => {
    expect(withBudget({ path: '/' })).toEqual(['budgets[0].timings must be an array'])
    expect(withBudget({ path: '/', timings: {} })).toEqual(['budgets[0].timings must be an array'])
    // early return: no per-timing errors appended after timings-array error
    expect(withBudget({ path: '/', timings: 'nope' })).toHaveLength(1)
  })
  it('empty timings array is valid', () => {
    expect(withBudget({ path: '/', timings: [] })).toEqual([])
  })
  it('non-object timing entry → "budgets[0].timings[0] must be an object"', () => {
    expect(withBudget({ path: '/', timings: [null] })).toEqual(['budgets[0].timings[0] must be an object'])
    expect(withBudget({ path: '/', timings: [42] })).toEqual(['budgets[0].timings[0] must be an object'])
  })
})

describe('validate() timing fields: metric / budget', () => {
  const p = new BudgetParser()
  const withTiming = (t: unknown) => p.validate({ budgets: [{ path: '/', timings: [t] }] }).errors
  it('missing or non-string metric → "…metric must be a string"', () => {
    expect(withTiming({ budget: 100 })).toEqual(['budgets[0].timings[0].metric must be a string'])
    expect(withTiming({ metric: 7, budget: 100 })).toEqual(['budgets[0].timings[0].metric must be a string'])
  })
  it('unknown metric name → exact "must be one of" string with got value', () => {
    expect(withTiming({ metric: 'XYZ', budget: 100 })).toEqual([
      'budgets[0].timings[0].metric must be one of: LCP, FID, CLS, TBT, TTFB, FCP (got: XYZ)',
    ])
    // case-sensitive: lowercase is rejected
    expect(withTiming({ metric: 'lcp', budget: 100 })[0]).toContain('(got: lcp)')
    // empty string is a string but not a valid metric
    expect(withTiming({ metric: '', budget: 100 })[0]).toContain('(got: )')
  })
  it('every VALID_METRIC is accepted', () => {
    for (const m of VALID_METRICS) {
      expect(withTiming({ metric: m, budget: 100 })).toEqual([])
    }
  })
  it('missing or non-number budget → "…budget must be a number"', () => {
    expect(withTiming({ metric: 'LCP' })).toEqual(['budgets[0].timings[0].budget must be a number'])
    expect(withTiming({ metric: 'LCP', budget: '2500' })).toEqual(['budgets[0].timings[0].budget must be a number'])
  })
  it('zero and negative budget → "must be positive (got: …)"', () => {
    expect(withTiming({ metric: 'LCP', budget: 0 })).toEqual(['budgets[0].timings[0].budget must be positive (got: 0)'])
    expect(withTiming({ metric: 'LCP', budget: -5 })).toEqual(['budgets[0].timings[0].budget must be positive (got: -5)'])
  })
  it('negative zero budget is rejected (<= 0), rendered as 0', () => {
    expect(withTiming({ metric: 'LCP', budget: -0 })).toEqual(['budgets[0].timings[0].budget must be positive (got: 0)'])
  })
  it('NaN budget passes validation (typeof number, NaN <= 0 is false) — BUG-LOCKED', () => {
    // Source has no Number.isFinite check; NaN slips through both budget and tolerance checks.
    expect(withTiming({ metric: 'LCP', budget: NaN })).toEqual([])
  })
  it('Infinity budget passes validation — BUG-LOCKED (no finite check)', () => {
    expect(withTiming({ metric: 'LCP', budget: Infinity })).toEqual([])
  })
  it('small positive / fractional budget accepted', () => {
    expect(withTiming({ metric: 'CLS', budget: 0.001 })).toEqual([])
  })
  it('multiple timing errors accumulate in field order metric→budget→tolerance', () => {
    expect(withTiming({ metric: 'BAD', budget: -1, tolerance: -0.5 })).toEqual([
      'budgets[0].timings[0].metric must be one of: LCP, FID, CLS, TBT, TTFB, FCP (got: BAD)',
      'budgets[0].timings[0].budget must be positive (got: -1)',
      'budgets[0].timings[0].tolerance must be non-negative (got: -0.5)',
    ])
  })
})

describe('validate() tolerance bounds & strict mode', () => {
  const strict = new BudgetParser({ strict: true })
  const lax = new BudgetParser({ strict: false })
  const withTol = (parser: BudgetParser, tol: unknown) =>
    parser.validate({ budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 100, tolerance: tol }] }] }).errors
  it('non-number tolerance → "…tolerance must be a number" (both modes)', () => {
    expect(withTol(lax, '0.1')).toEqual(['budgets[0].timings[0].tolerance must be a number'])
    expect(withTol(strict, null)).toEqual(['budgets[0].timings[0].tolerance must be a number'])
  })
  it('negative tolerance → "must be non-negative" in BOTH modes', () => {
    expect(withTol(lax, -0.1)).toEqual(['budgets[0].timings[0].tolerance must be non-negative (got: -0.1)'])
    expect(withTol(strict, -1)).toEqual(['budgets[0].timings[0].tolerance must be non-negative (got: -1)'])
  })
  it('tolerance 0 and 1 are valid boundary values', () => {
    expect(withTol(lax, 0)).toEqual([])
    expect(withTol(lax, 1)).toEqual([])
    expect(withTol(strict, 0)).toEqual([])
    expect(withTol(strict, 1)).toEqual([])
  })
  it('negative zero tolerance (-0) is NOT < 0 → valid', () => {
    expect(withTol(lax, -0)).toEqual([])
    expect(withTol(strict, -0)).toEqual([])
  })
  it('tolerance > 1: non-strict silently passes (no error, no warning)', () => {
    expect(withTol(lax, 1.5)).toEqual([])
    expect(withTol(lax, 100)).toEqual([])
  })
  it('tolerance > 1: BUG-LOCKED — error wording says "should be" but invalidates validation', () => {
    // Source comment says "Warning … (but not error)" yet pushes into errors[] in strict mode,
    // making validate() return valid:false. Locked as-is.
    const r = strict.validate({ budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 100, tolerance: 1.5 }] }] })
    expect(r.valid).toBe(false)
    expect(r.errors).toEqual(['budgets[0].timings[0].tolerance should be between 0 and 1 (got: 1.5)'])
  })
  it('NaN tolerance passes both modes (all comparisons false) — BUG-LOCKED', () => {
    expect(withTol(lax, NaN)).toEqual([])
    expect(withTol(strict, NaN)).toEqual([])
  })
  it('default constructor (no options) is non-strict', () => {
    expect(withTol(new BudgetParser(), 2)).toEqual([])
  })
})

describe('unknown fields & duplicates (source has NO such checks)', () => {
  const p = new BudgetParser()
  const strict = new BudgetParser({ strict: true })
  it('unknown top-level/budget/timing fields are accepted in non-strict mode', () => {
    const cfg = {
      budgets: [{ path: '/', extra: true, timings: [{ metric: 'LCP', budget: 1, name: 'x', value: 9 }] }],
      bogusTop: 123,
    }
    expect(p.validate(cfg)).toEqual({ valid: true, errors: [] })
  })
  it('unknown fields are ALSO accepted in strict mode — BUG-LOCKED vs task spec expectation', () => {
    // Task text hypothesized strict-vs-warning for unknown fields; source validate() never
    // inspects unknown fields in either mode. strict only affects tolerance > 1.
    const cfg = { budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 1, unknownField: 'x' }] }] }
    expect(strict.validate(cfg)).toEqual({ valid: true, errors: [] })
  })
  it('duplicate metrics within one budget timings are accepted — BUG-LOCKED (no dedup check)', () => {
    const cfg = { budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 1 }, { metric: 'LCP', budget: 2 }] }] }
    expect(p.validate(cfg)).toEqual({ valid: true, errors: [] })
    const r = p.parseObject(cfg)
    expect(r.success).toBe(true)
    expect(r.config?.budgets[0].timings).toHaveLength(2)
  })
  it('duplicate paths across budgets are accepted', () => {
    const cfg = { budgets: [{ path: '/', timings: [] }, { path: '/', timings: [] }] }
    expect(p.validate(cfg).valid).toBe(true)
  })
})

describe('applyDefaults via parse/parseObject: tolerance filling & path normalization', () => {
  const p = new BudgetParser()
  it('missing tolerance filled from DEFAULT_TOLERANCES per metric', () => {
    const r = p.parseObject({ budgets: [{ path: '/', timings: VALID_METRICS.map(m => ({ metric: m, budget: 1 })) }] })
    expect(r.success).toBe(true)
    expect(r.config!.budgets[0].timings.map(t => t.tolerance)).toEqual(VALID_METRICS.map(m => DEFAULT_TOLERANCES[m]))
  })
  it('explicit tolerance preserved (including 0 — nullish coalescing, not ||)', () => {
    const r = p.parseObject({ budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 1, tolerance: 0 }, { metric: 'CLS', budget: 1, tolerance: 0.99 }] }] })
    expect(r.config!.budgets[0].timings[0].tolerance).toBe(0)
    expect(r.config!.budgets[0].timings[1].tolerance).toBe(0.99)
  })
  it('path normalization: adds leading slash, strips one trailing slash, keeps root and *-paths', () => {
    const r = p.parseObject({
      budgets: [
        { path: 'dashboard', timings: [] },
        { path: '/dashboard/', timings: [] },
        { path: '/', timings: [] },
        { path: '*', timings: [] },
        { path: '*/', timings: [] },
      ],
    })
    expect(r.success).toBe(true)
    expect(r.config!.budgets.map(b => b.path)).toEqual(['/dashboard', '/dashboard', '/', '*', '*'])
  })
  it('applyDefaults drops unknown budget-level fields but keeps timing extras via spread', () => {
    // applyDefaults rebuilds budget objects as {path, timings} only, but spreads each timing.
    const r = p.parseObject({ budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 1, note: 'keep-me' }] , extraBudget: 1 }] })
    expect(r.success).toBe(true)
    expect((r.config!.budgets[0] as unknown as Record<string, unknown>).extraBudget).toBeUndefined()
    expect((r.config!.budgets[0].timings[0] as unknown as Record<string, unknown>).note).toBe('keep-me')
  })
  it('top-level unknown fields are dropped from normalized config', () => {
    const r = p.parseObject({ budgets: [], meta: { version: 1 } })
    expect(r.success).toBe(true)
    expect(Object.keys(r.config!)).toEqual(['budgets'])
  })
  it('does not mutate the input object', () => {
    const input = { budgets: [{ path: 'abc/', timings: [{ metric: 'LCP' as const, budget: 1 }] }] }
    const snapshot = JSON.stringify(input)
    p.parseObject(input)
    expect(JSON.stringify(input)).toBe(snapshot)
    expect(input.budgets[0].timings[0]).not.toHaveProperty('tolerance')
  })
})

describe('parseObject parity with parse() and validate()', () => {
  const p = new BudgetParser()
  it('parseObject(valid object) ≡ parse(JSON) result', () => {
    const a = p.parseObject(validObj())
    const b = p.parse(JSON.stringify(validObj()))
    expect(a).toEqual(b)
  })
  it('parseObject(invalid) ≡ parse(invalid JSON-shape) errors, null config', () => {
    const a = p.parseObject({ budgets: 'nope' })
    const b = p.parse('{"budgets":"nope"}')
    expect(a.success).toBe(false)
    expect(a.config).toBeNull()
    expect(a.errors).toEqual(b.errors)
    expect(a.warnings).toEqual([])
  })
  it('parseObject(non-object) → Configuration must be an object', () => {
    expect(p.parseObject(null).errors).toEqual(['Configuration must be an object'])
    expect(p.parseObject('str').errors).toEqual(['Configuration must be an object'])
  })
  it('parse(valid) applies defaults identically to parseObject', () => {
    const obj = { budgets: [{ path: 'home/', timings: [{ metric: 'TTFB', budget: 800 }] }] }
    const a = p.parseObject(obj)
    const b = p.parse(JSON.stringify(obj))
    expect(a.config).toEqual(b.config)
    expect(a.config!.budgets[0].timings[0].tolerance).toBe(DEFAULT_TOLERANCES.TTFB)
  })
  it('strict parser: parse() of tolerance>1 fails with exact strict string', () => {
    const r = new BudgetParser({ strict: true }).parse(
      JSON.stringify({ budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 1, tolerance: 2 }] }] }),
    )
    expect(r.success).toBe(false)
    expect(r.config).toBeNull()
    expect(r.errors).toEqual(['budgets[0].timings[0].tolerance should be between 0 and 1 (got: 2)'])
  })
})

describe('static helpers reachable through class (sanity of exported surface)', () => {
  it('generateBudgetJson default: all metrics, recommended budgets/tolerances, round-trips through parse', () => {
    const json = BudgetParser.generateBudgetJson()
    const parsed = JSON.parse(json)
    expect(parsed.budgets).toHaveLength(1)
    expect(parsed.budgets[0].path).toBe('/')
    expect(parsed.budgets[0].timings.map((t: { metric: string }) => t.metric)).toEqual([...VALID_METRICS])
    const r = new BudgetParser().parse(json)
    expect(r.success).toBe(true)
    expect(r.config!.budgets[0].timings[0]).toMatchObject({ metric: 'LCP', budget: 2500, tolerance: 0.1 })
  })
  it('generateBudgetJson(paths, false): only LCP/FID/CLS per path', () => {
    const parsed = JSON.parse(BudgetParser.generateBudgetJson(['/a', '/b'], false))
    expect(parsed.budgets.map((b: { path: string }) => b.path)).toEqual(['/a', '/b'])
    for (const b of parsed.budgets) {
      expect(b.timings.map((t: { metric: string }) => t.metric)).toEqual(['LCP', 'FID', 'CLS'])
    }
  })
  it('mergeConfigs: same path merges timings, later timing overrides earlier metric', () => {
    const merged = BudgetParser.mergeConfigs(
      { budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 100, tolerance: 0.1 }, { metric: 'FID', budget: 50, tolerance: 0.1 }] }] },
      { budgets: [{ path: '/', timings: [{ metric: 'LCP', budget: 200, tolerance: 0.2 }] }, { path: '/x', timings: [] }] },
    )
    expect(merged.budgets).toHaveLength(2)
    expect(merged.budgets[0].timings).toEqual([
      { metric: 'LCP', budget: 200, tolerance: 0.2 },
      { metric: 'FID', budget: 50, tolerance: 0.1 },
    ])
    expect(merged.budgets[1].path).toBe('/x')
  })
  it('mergeConfigs with no args → empty budgets', () => {
    expect(BudgetParser.mergeConfigs()).toEqual({ budgets: [] })
  })
})
