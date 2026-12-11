/**
 * Zod Schema Adapter
 *
 * Integration with Zod schemas for type-safe validation
 */

import { z } from 'zod'
import type { ValidationRule, ValidationContext, Translator } from './types'
import { createResult, getErrorMessage } from './validators'

// ============================================================================
// Zod to ValidationRule Converter
// ============================================================================

/** Minimal structural view of a Zod v4 schema/check definition (internal `_zod.def`). */
interface ZodCheckDefLike {
  check?: string
  format?: string
  minimum?: number
  maximum?: number
  value?: number
  inclusive?: boolean
  pattern?: RegExp
  fn?: unknown
}

interface ZodSchemaDefLike {
  type?: string
  format?: string
  checks?: readonly { _zod: { def: ZodCheckDefLike } }[]
  options?: readonly unknown[]
  innerType?: unknown
  in?: unknown
  out?: unknown
}

interface ZodSchemaLike {
  _zod: { def: ZodSchemaDefLike }
}

function getZodDef(schema: unknown): ZodSchemaDefLike {
  return (schema as ZodSchemaLike)._zod.def
}

/** Structural subset of Zod's refinement context used by custom rules. */
interface RefinementContextLike {
  addIssue: (issue: {
    code?: string
    message?: string
    path?: readonly (string | number)[]
  }) => void
}

/** Convert a Zod schema to validation rules */
export function zodToRules<T = unknown>(
  schema: z.ZodSchema<T>,
  messages?: Record<string, string>,
  t?: Translator
): ValidationRule[] {
  const rules: ValidationRule[] = []

  // Traverse Zod schema to extract validation rules.
  // Zod v4 removed the v3 `_def`/`ZodEffects` API; definitions now live on
  // `_zod.def` with a `type` discriminator (see interfaces above).
  const processZodType = (zodType: unknown): void => {
    const def = getZodDef(zodType)

    // Wrapper types: recurse into the wrapped schema
    switch (def.type) {
      case 'union':
        def.options?.forEach((option) => processZodType(option))
        return
      case 'optional':
      case 'nullable':
      case 'default':
      case 'prefault':
      case 'catch':
      case 'readonly':
        if (def.innerType) processZodType(def.innerType)
        return
      case 'pipe': {
        // `.transform()` puts the input schema in `in`; `.preprocess()` puts
        // the inner schema in `out`. Recurse into whichever side is not the
        // bare transform so the readable constraints are still extracted.
        const inputDef = def.in ? getZodDef(def.in) : undefined
        const outputDef = def.out ? getZodDef(def.out) : undefined
        const target =
          inputDef && inputDef.type !== 'transform'
            ? def.in
            : outputDef && outputDef.type !== 'transform'
              ? def.out
              : undefined
        if (target) processZodType(target)
        return
      }
    }

    const checks = def.checks ?? []

    // Extract rules from string schemas (incl. top-level formats in Zod v4,
    // e.g. `z.email()`, which carry `format` on the schema itself)
    if (def.type === 'string') {
      if (def.format === 'email') rules.push(createEmailRule(messages, t))
      else if (def.format === 'url') rules.push(createUrlRule(messages, t))
      else if (def.format === 'uuid') rules.push(createUuidRule(messages, t))

      for (const check of checks) {
        const cdef = check._zod.def
        switch (cdef.check) {
          case 'min_length':
            if (typeof cdef.minimum === 'number') {
              rules.push(createMinLengthRule(cdef.minimum, messages, t))
            }
            break
          case 'max_length':
            if (typeof cdef.maximum === 'number') {
              rules.push(createMaxLengthRule(cdef.maximum, messages, t))
            }
            break
          case 'string_format':
            if (cdef.format === 'email') rules.push(createEmailRule(messages, t))
            else if (cdef.format === 'url') rules.push(createUrlRule(messages, t))
            else if (cdef.format === 'uuid') rules.push(createUuidRule(messages, t))
            else if (cdef.format === 'regex' && cdef.pattern instanceof RegExp) {
              rules.push(createPatternRule(cdef.pattern, messages, t))
            }
            break
        }
      }
    }

    // Extract rules from number schemas (`z.int()` carries format on the schema)
    if (def.type === 'number') {
      if (def.format === 'safeint' || def.format === 'int') {
        rules.push(createIntegerRule(messages, t))
      }

      for (const check of checks) {
        const cdef = check._zod.def
        switch (cdef.check) {
          case 'greater_than':
            if (cdef.inclusive && typeof cdef.value === 'number') {
              rules.push(createMinRule(cdef.value, messages, t))
            }
            break
          case 'less_than':
            if (cdef.inclusive && typeof cdef.value === 'number') {
              rules.push(createMaxRule(cdef.value, messages, t))
            }
            break
          case 'multiple_of':
            if (typeof cdef.value === 'number') {
              rules.push(createMultipleOfRule(cdef.value, messages, t))
            }
            break
          case 'number_format':
            if (cdef.format === 'safeint' || cdef.format === 'int') {
              rules.push(createIntegerRule(messages, t))
            }
            break
        }
      }
    }

    // Handle refine/custom validations. In Zod v4 `.refine()`/`.superRefine()`
    // attach a `custom` check; the callback is only readable for `refine()`
    // (`fn` on the check def), superRefine callbacks are not exposed this way.
    for (const check of checks) {
      const cdef = check._zod.def
      if (cdef.check === 'custom' && typeof cdef.fn === 'function') {
        rules.push(
          createCustomRule(
            cdef.fn as (value: unknown, ctx: RefinementContextLike) => unknown,
            messages,
            t
          )
        )
      }
    }
  }

  processZodType(schema)
  return rules
}

/** Create a minimum length rule from Zod */
function createMinLengthRule(
  min: number,
  messages?: Record<string, string>,
  t?: Translator
): ValidationRule {
  return {
    name: 'minLength',
    validate: (value: unknown) => {
      if (typeof value !== 'string' && !Array.isArray(value)) {
        return createResult(true)
      }
      const length = typeof value === 'string' ? value.length : value.length
      return length >= min
        ? createResult(true)
        : createResult(false, getErrorMessage('minLength', { min }, messages?.minLength, t))
    },
    message: messages?.minLength || getErrorMessage('minLength', { min }, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create a maximum length rule from Zod */
function createMaxLengthRule(
  max: number,
  messages?: Record<string, string>,
  t?: Translator
): ValidationRule {
  return {
    name: 'maxLength',
    validate: (value: unknown) => {
      if (typeof value !== 'string' && !Array.isArray(value)) {
        return createResult(true)
      }
      const length = typeof value === 'string' ? value.length : value.length
      return length <= max
        ? createResult(true)
        : createResult(false, getErrorMessage('maxLength', { max }, messages?.maxLength, t))
    },
    message: messages?.maxLength || getErrorMessage('maxLength', { max }, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create an email rule from Zod */
function createEmailRule(messages?: Record<string, string>, t?: Translator): ValidationRule {
  return {
    name: 'email',
    validate: (value: unknown) => {
      if (typeof value !== 'string') {
        return createResult(false, getErrorMessage('email', undefined, messages?.email, t))
      }
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      return emailRegex.test(value)
        ? createResult(true)
        : createResult(false, getErrorMessage('email', undefined, messages?.email, t))
    },
    message: messages?.email || getErrorMessage('email', undefined, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create a URL rule from Zod */
function createUrlRule(messages?: Record<string, string>, t?: Translator): ValidationRule {
  return {
    name: 'url',
    validate: (value: unknown) => {
      if (typeof value !== 'string') {
        return createResult(false, getErrorMessage('url', undefined, messages?.url, t))
      }
      try {
        new URL(value)
        return createResult(true)
      } catch {
        return createResult(false, getErrorMessage('url', undefined, messages?.url, t))
      }
    },
    message: messages?.url || getErrorMessage('url', undefined, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create a UUID rule from Zod */
function createUuidRule(messages?: Record<string, string>, t?: Translator): ValidationRule {
  return {
    name: 'uuid',
    validate: (value: unknown) => {
      if (typeof value !== 'string') {
        return createResult(false, getErrorMessage('uuid', undefined, messages?.uuid, t))
      }
      const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      return uuidRegex.test(value)
        ? createResult(true)
        : createResult(false, getErrorMessage('uuid', undefined, messages?.uuid, t))
    },
    message: messages?.uuid || getErrorMessage('uuid', undefined, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create a pattern rule from Zod */
function createPatternRule(
  regex: RegExp,
  messages?: Record<string, string>,
  t?: Translator
): ValidationRule {
  return {
    name: 'pattern',
    validate: (value: unknown) => {
      if (typeof value !== 'string') {
        return createResult(true)
      }
      return regex.test(value)
        ? createResult(true)
        : createResult(false, getErrorMessage('pattern', undefined, messages?.pattern, t))
    },
    message: messages?.pattern || getErrorMessage('pattern', undefined, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create a min value rule from Zod */
function createMinRule(min: number, messages?: Record<string, string>, t?: Translator): ValidationRule {
  return {
    name: 'min',
    validate: (value: unknown) => {
      const num = typeof value === 'string' ? parseFloat(value) : value
      if (typeof num !== 'number' || isNaN(num)) {
        return createResult(true)
      }
      return num >= min
        ? createResult(true)
        : createResult(false, getErrorMessage('min', { min }, messages?.min, t))
    },
    message: messages?.min || getErrorMessage('min', { min }, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create a max value rule from Zod */
function createMaxRule(max: number, messages?: Record<string, string>, t?: Translator): ValidationRule {
  return {
    name: 'max',
    validate: (value: unknown) => {
      const num = typeof value === 'string' ? parseFloat(value) : value
      if (typeof num !== 'number' || isNaN(num)) {
        return createResult(true)
      }
      return num <= max
        ? createResult(true)
        : createResult(false, getErrorMessage('max', { max }, messages?.max, t))
    },
    message: messages?.max || getErrorMessage('max', { max }, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create an integer rule from Zod */
function createIntegerRule(messages?: Record<string, string>, t?: Translator): ValidationRule {
  return {
    name: 'integer',
    validate: (value: unknown) => {
      const num = typeof value === 'string' ? parseFloat(value) : value
      return typeof num === 'number' && !isNaN(num) && Number.isInteger(num)
        ? createResult(true)
        : createResult(false, getErrorMessage('integer', undefined, messages?.integer, t))
    },
    message: messages?.integer || getErrorMessage('integer', undefined, undefined, t),
    skipIfEmpty: true,
  }
}

/** Create a multiple of rule from Zod */
function createMultipleOfRule(
  multipleOf: number,
  _messages?: Record<string, string>,
  _t?: Translator
): ValidationRule {
  return {
    name: 'multipleOf',
    validate: (value: unknown) => {
      const num = typeof value === 'string' ? parseFloat(value) : value
      if (typeof num !== 'number' || isNaN(num)) {
        return createResult(true)
      }
      return num % multipleOf === 0
        ? createResult(true)
        : createResult(
            false,
            `Value must be a multiple of ${multipleOf}`,
            'multipleOf'
          )
    },
    message: `Value must be a multiple of ${multipleOf}`,
    skipIfEmpty: true,
  }
}

/** Create a custom rule from Zod refinement */
function createCustomRule(
  refinement: (value: unknown, ctx: RefinementContextLike) => unknown,
  messages?: Record<string, string>,
  t?: Translator
): ValidationRule {
  return {
    name: 'custom',
    validate: (value: unknown, _context?: ValidationContext) => {
      try {
        // Zod v4's ctx exposes `addIssue` only (no `path` field)
        const mockCtx: RefinementContextLike = {
          addIssue: () => {},
        }
        refinement(value, mockCtx)
        return createResult(true)
      } catch {
        return createResult(
          false,
          messages?.custom || getErrorMessage('pattern', undefined, undefined, t),
          'custom'
        )
      }
    },
    message: messages?.custom || getErrorMessage('pattern', undefined, undefined, t),
    skipIfEmpty: true,
  }
}

// ============================================================================
// Validation with Zod Schema
// ============================================================================

/** Validate a value using a Zod schema directly */
export function validateWithZod<T = unknown>(
  value: unknown,
  schema: z.ZodSchema<T>
): { success: true; data: T } | { success: false; errors: string[] } {
  const result = schema.safeParse(value)

  if (result.success) {
    return { success: true, data: result.data }
  }

  const errors = result.error.issues.map((err: z.ZodIssue) => {
    const path = err.path.join('.')
    return path ? `${path}: ${err.message}` : err.message
  })

  return { success: false, errors }
}

/** Create a validation rule from a Zod schema */
export function zodRule<T = unknown>(
  schema: z.ZodSchema<T>,
  message?: string
): ValidationRule<T> {
  return {
    name: 'zod',
    validate: (value: T) => {
      const result = schema.safeParse(value)
      return result.success
        ? createResult(true)
        : createResult(
            false,
            message || result.error.issues[0]?.message || 'Validation failed',
            'zod'
          )
    },
    message: message || 'Validation failed',
    skipIfEmpty: true,
  }
}
