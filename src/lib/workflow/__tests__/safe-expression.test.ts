import { describe, expect, it } from 'vitest'
import {
  evaluateSafeBooleanExpression,
  evaluateSafeExpression,
  isSafeExpression,
} from '../safe-expression'

describe('safe-expression evaluator', () => {
  it('evaluates supported data expressions without code generation', () => {
    const context = {
      ...{ amount: 12, status: 'ready', threshold: 10 },
      inputs: { amount: 12, status: 'ready', nested: { enabled: true } },
      variables: { threshold: 10, tags: ['workflow', 'safe'] },
      data: { amount: 12, status: 'ready', nested: { enabled: true }, threshold: 10 },
    }

    expect(evaluateSafeExpression('inputs.amount > variables.threshold', context)).toBe(true)
    expect(evaluateSafeExpression('data.nested.enabled && status === "ready"', context)).toBe(true)
    expect(evaluateSafeExpression('amount > threshold', { amount: 12, threshold: 10 })).toBe(true)
    expect(evaluateSafeExpression('{{inputs.amount}} > 10', { inputs: { amount: 12 } })).toBe(true)
    expect(evaluateSafeExpression('contains(variables.tags, "safe")', context)).toBe(true)
    expect(evaluateSafeExpression('variables.tags[1]', context)).toBe('safe')
  })

  it('rejects calls, assignments, prototypes, and dynamic-code constructs', () => {
    const unsafe = [
      'process.mainModule.require("child_process")',
      'inputs.constructor',
      'inputs["__proto__"]',
      'globalThis.process',
      'inputs.amount = 99',
      'fetch("https://example.com")',
      'new Function("return 1")()',
      'eval("1")',
      'inputs.amount.toString()',
      'delete inputs.amount',
    ]

    for (const expression of unsafe) {
      expect(isSafeExpression(expression), expression).toBe(false)
      expect(evaluateSafeBooleanExpression(expression, { inputs: {} }), expression).toBe(false)
    }
  })

  it('keeps template variables as data paths, not source substitution', () => {
    expect(evaluateSafeExpression('{{amount}} > 10', { amount: 12 })).toBe(true)
    expect(() => evaluateSafeExpression('{{amount;', { amount: 12 })).toThrow()
  })
})
