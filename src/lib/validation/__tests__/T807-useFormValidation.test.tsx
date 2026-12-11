// @vitest-environment jsdom
/**
 * T807 — useFormValidation hook (src/lib/validation/useFormValidation.ts)
 * Pure React state hook; renderHook + act, no external stubs.
 */
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useFormValidation } from '../useFormValidation'
import type { ValidationSchema } from '../types'

type Form = { name: string; email: string; age: number | string; code: string }

const schema: ValidationSchema<Form> = {
  name: { required: true, minLength: 2, maxLength: 5 },
  email: { required: '邮箱必填', pattern: /^[^@\s]+@[^@\s]+$/ },
  age: {},
  code: { custom: { rule: (v: string) => v === 'OK', message: '代码必须是 OK' } },
}
const init: Form = { name: '', email: '', age: '', code: '' }

const changeEv = (name: string, value: string, type = 'text') =>
  ({ target: { name, value, type }, preventDefault: () => {} }) as never
const blurEv = (name: string) => ({ target: { name } }) as never
const submitEv = () => ({ preventDefault: vi.fn() }) as never

describe('T807 useFormValidation — initial state', () => {
  it('01 initial values passthrough, errors/touched empty, isDirty false', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    expect(result.current.values).toEqual(init)
    expect(result.current.errors).toEqual({})
    expect(result.current.touched).toEqual({})
    expect(result.current.isDirty).toBe(false)
  })

  it('02 [LOCKED BUG] initial isValid=true even when required fields empty (no initial validation run)', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    expect(result.current.isValid).toBe(true)
  })

  it('03 default export is same hook', async () => {
    const mod = await import('../useFormValidation')
    expect(mod.default).toBe(useFormValidation)
  })
})

describe('T807 — validateField direct', () => {
  const setup = () => renderHook(() => useFormValidation<Form>(init, schema)).result

  it('04 required=true boolean -> default message 此字段为必填项', () => {
    expect(setup().current.validateField('name', '')).toBe('此字段为必填项')
  })
  it('05 required string -> custom message', () => {
    expect(setup().current.validateField('email', '')).toBe('邮箱必填')
  })
  it('06 whitespace-only counts as empty for required', () => {
    expect(setup().current.validateField('name', '   ')).toBe('此字段为必填项')
  })
  it('07 minLength violation message', () => {
    expect(setup().current.validateField('name', 'a')).toBe('最少需要 2 个字符')
  })
  it('08 maxLength violation message', () => {
    expect(setup().current.validateField('name', 'abcdef')).toBe('最多允许 5 个字符')
  })
  it('09 pattern violation -> 格式不正确', () => {
    expect(setup().current.validateField('email', 'not-an-email')).toBe('格式不正确')
  })
  it('10 valid values pass all rules -> undefined', () => {
    const r = setup().current
    expect(r.validateField('name', 'ab')).toBeUndefined()
    expect(r.validateField('email', 'a@b.co')).toBeUndefined()
    expect(r.validateField('code', 'OK')).toBeUndefined()
  })
  it('11 custom rule failure -> custom message', () => {
    expect(setup().current.validateField('code', 'XX')).toBe('代码必须是 OK')
  })
  it('12 empty non-required field skips min/pattern/custom', () => {
    // code is not required; empty -> undefined despite custom rule failing on ''
    expect(setup().current.validateField('code', '')).toBeUndefined()
    expect(setup().current.validateField('code', '  ')).toBeUndefined()
  })
  it('13 field with empty schema -> always undefined', () => {
    expect(setup().current.validateField('age', '')).toBeUndefined()
    expect(setup().current.validateField('age', 'anything')).toBeUndefined()
  })
  it('14 field absent from schema -> undefined', () => {
    const r = renderHook(() => useFormValidation<Form>(init, { name: { required: true } })).result
    expect(r.current.validateField('email', '')).toBeUndefined()
  })
  it('15 non-string values coerced via String(value ?? "")', () => {
    const r = setup().current
    expect(r.validateField('name', null)).toBe('此字段为必填项')
    expect(r.validateField('name', undefined)).toBe('此字段为必填项')
    expect(r.validateField('name', 12)).toBeUndefined() // "12" length 2 OK
  })
  it('16 [LOCKED] async custom rule: Promise is truthy -> treated as pass (no async support)', () => {
    const s: ValidationSchema<Form> = { code: { custom: { rule: (() => Promise.resolve(false)) as never, message: 'no' } } }
    const r = renderHook(() => useFormValidation<Form>(init, s)).result
    expect(r.current.validateField('code', 'x')).toBeUndefined()
  })
})

describe('T807 — setValue / handleChange', () => {
  it('17 setValue updates value and sets isDirty, untouched untouched', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.setValue('name', 'ab'))
    expect(result.current.values.name).toBe('ab')
    expect(result.current.isDirty).toBe(true)
    expect(result.current.touched).toEqual({})
  })

  it('18 [LOCKED] default validateOnChange=false: no error even after touched+invalid change', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.setTouched('name'))
    expect(result.current.errors.name).toBe('此字段为必填项')
    act(() => result.current.setValue('name', 'a'))
    // stale error retained, not revalidated
    expect(result.current.errors.name).toBe('此字段为必填项')
    expect(result.current.isValid).toBe(false)
  })

  it('19 validateOnChange=true but untouched: no validation on change', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema, { validateOnChange: true }))
    act(() => result.current.setValue('name', 'a'))
    expect(result.current.errors).toEqual({})
    expect(result.current.isValid).toBe(true)
  })

  it('20 validateOnChange=true + touched: validates, clears error when fixed (error key set undefined)', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema, { validateOnChange: true }))
    act(() => result.current.setTouched('name'))
    expect(result.current.errors.name).toBe('此字段为必填项')
    act(() => result.current.setValue('name', 'ab'))
    expect(result.current.errors.name).toBeUndefined()
    expect('name' in result.current.errors).toBe(true) // [LOCKED] key retained w/ undefined
    expect(result.current.isValid).toBe(true)
  })

  it('21 handleChange text updates string value', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.handleChange(changeEv('name', 'hi')))
    expect(result.current.values.name).toBe('hi')
  })

  it('22 handleChange type=number coerces to Number; empty string -> 0 [LOCKED]', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.handleChange(changeEv('age', '42', 'number')))
    expect(result.current.values.age).toBe(42)
    act(() => result.current.handleChange(changeEv('age', '', 'number')))
    expect(result.current.values.age).toBe(0)
  })

  it('23 setValues merges partial, sets isDirty, no validation/touched change', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.setValues({ name: 'ab', email: 'bad' }))
    expect(result.current.values).toEqual({ name: 'ab', email: 'bad', age: '', code: '' })
    expect(result.current.errors).toEqual({})
    expect(result.current.isDirty).toBe(true)
  })
})

describe('T807 — blur / touched semantics', () => {
  it('24 handleBlur marks touched and (default validateOnBlur) validates', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.handleBlur(blurEv('email')))
    expect(result.current.touched.email).toBe(true)
    expect(result.current.errors.email).toBe('邮箱必填')
    expect(result.current.isValid).toBe(false)
  })

  it('25 validateOnBlur=false: touched set but no error', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema, { validateOnBlur: false }))
    act(() => result.current.handleBlur(blurEv('email')))
    expect(result.current.touched.email).toBe(true)
    expect(result.current.errors.email).toBeUndefined()
    expect(result.current.isValid).toBe(true)
  })

  it('26 setTouched on valid field: no error, isValid stays true', () => {
    const { result } = renderHook(() => useFormValidation<Form>({ ...init, name: 'ab' }, schema))
    act(() => result.current.setTouched('name'))
    expect(result.current.touched.name).toBe(true)
    expect(result.current.isValid).toBe(true)
  })

  it('27 getFieldState: hasError requires error AND touched', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.setErrors({ name: '此字段为必填项' }))
    expect(result.current.getFieldState('name')).toEqual({ value: '', error: '此字段为必填项', touched: false, hasError: false })
    act(() => result.current.setTouched('name'))
    expect(result.current.getFieldState('name').hasError).toBe(true)
  })

  it('28 getFieldProps: name, String(value ?? ""), wired handlers', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    const props = result.current.getFieldProps('name')
    expect(props.name).toBe('name')
    expect(props.value).toBe('')
    act(() => (props.onChange as never)(changeEv('name', 'xy')))
    expect(result.current.values.name).toBe('xy')
    expect(result.current.getFieldProps('age').value).toBe('')
    act(() => result.current.setValue('age', 7))
    expect(result.current.getFieldProps('age').value).toBe('7')
  })
})

describe('T807 — validateAllFields / setErrors', () => {
  it('29 validateAllFields returns full error map and sets isValid=false', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    let errs: unknown
    act(() => { errs = result.current.validateAllFields() })
    expect(errs).toEqual({ name: '此字段为必填项', email: '邮箱必填' })
    expect(result.current.errors).toEqual(errs)
    expect(result.current.isValid).toBe(false)
  })

  it('30 validateAllFields on valid form: errors {} and isValid true (replaces stale errors)', () => {
    const { result } = renderHook(() => useFormValidation<Form>({ name: 'ab', email: 'a@b.co', age: '', code: 'OK' }, schema))
    act(() => result.current.setErrors({ name: 'stale' }))
    let errs: unknown
    act(() => { errs = result.current.validateAllFields() })
    expect(errs).toEqual({})
    expect(result.current.errors).toEqual({})
    expect(result.current.isValid).toBe(true)
  })

  it('31 setErrors merges and recomputes isValid (undefined counts valid)', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.setErrors({ name: 'e1' }))
    expect(result.current.isValid).toBe(false)
    act(() => result.current.setErrors({ name: undefined }))
    expect(result.current.isValid).toBe(true)
    expect(result.current.errors.name).toBeUndefined()
  })
})

describe('T807 — handleSubmit', () => {
  it('32 invalid submit: preventDefault, touches all schema fields, onSubmit NOT called', async () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    const onSubmit = vi.fn()
    const ev = { preventDefault: vi.fn() }
    await act(async () => { await result.current.handleSubmit(onSubmit)(ev as never) })
    expect(ev.preventDefault).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(result.current.touched).toEqual({ name: true, email: true, age: true, code: true })
    expect(result.current.errors).toEqual({ name: '此字段为必填项', email: '邮箱必填' })
    expect(result.current.isValid).toBe(false)
  })

  it('33 valid submit: onSubmit called once with current values', async () => {
    const vals: Form = { name: 'ab', email: 'a@b.co', age: 3, code: 'OK' }
    const { result } = renderHook(() => useFormValidation<Form>(vals, schema))
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    await act(async () => { await result.current.handleSubmit(onSubmit)(submitEv()) })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith(vals)
  })

  it('34 [LOCKED] validateOnSubmit=false: submits even invalid values, no touch marking', async () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema, { validateOnSubmit: false }))
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    await act(async () => { await result.current.handleSubmit(onSubmit)(submitEv()) })
    expect(onSubmit).toHaveBeenCalledWith(init)
    expect(result.current.touched).toEqual({})
  })

  it('35 after fixing values post-failed-submit, resubmit succeeds', async () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    await act(async () => { await result.current.handleSubmit(onSubmit)(submitEv()) })
    expect(onSubmit).not.toHaveBeenCalled()
    act(() => result.current.setValues({ name: 'ab', email: 'a@b.co', code: 'OK' }))
    await act(async () => { await result.current.handleSubmit(onSubmit)(submitEv()) })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(result.current.isValid).toBe(true)
  })
})

describe('T807 — reset & schema change', () => {
  it('36 reset restores initialValues, clears errors/touched/isDirty, isValid=true', () => {
    const { result } = renderHook(() => useFormValidation<Form>(init, schema))
    act(() => result.current.setValue('name', 'a'))
    act(() => result.current.setTouched('name'))
    act(() => result.current.reset())
    expect(result.current.values).toEqual(init)
    expect(result.current.errors).toEqual({})
    expect(result.current.touched).toEqual({})
    expect(result.current.isDirty).toBe(false)
    expect(result.current.isValid).toBe(true)
  })

  it('37 schema change: no auto-revalidation of existing state; new validateField uses new rules', () => {
    const s2: ValidationSchema<Form> = { name: { required: true, minLength: 10 } }
    const { result, rerender } = renderHook(
      ({ s }: { s: ValidationSchema<Form> }) => useFormValidation<Form>({ ...init, name: 'ab', email: 'a@b.co' }, s),
      { initialProps: { s: schema } },
    )
    act(() => { result.current.validateAllFields() })
    expect(result.current.isValid).toBe(true) // 'ab' ok under old schema
    rerender({ s: s2 })
    // state not revalidated automatically [LOCKED behavior]
    expect(result.current.isValid).toBe(true)
    expect(result.current.errors.name).toBeUndefined()
    // but direct validation uses new schema
    expect(result.current.validateField('name', 'ab')).toBe('最少需要 10 个字符')
    expect(result.current.validateField('email', '')).toBeUndefined() // email no longer in schema
  })

  it('38 initialValues prop change without reset: values stay stale; reset uses latest initialValues', () => {
    const a: Form = { ...init, name: 'A' }
    const b: Form = { ...init, name: 'B' }
    const { result, rerender } = renderHook(
      ({ v }: { v: Form }) => useFormValidation<Form>(v, schema),
      { initialProps: { v: a } },
    )
    rerender({ v: b })
    expect(result.current.values.name).toBe('A') // [LOCKED] no sync effect
    act(() => result.current.reset())
    expect(result.current.values.name).toBe('B')
  })
})
