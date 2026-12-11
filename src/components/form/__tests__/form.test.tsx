import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { renderHook } from '@testing-library/react'
import { FormField, Input, Textarea, Select, Checkbox } from '../FormField'
import { useFieldValidation } from '../useFieldValidation'
import * as formIndex from '../index'
import userEvent from '@testing-library/user-event'

const required = (v: string) => (!v.trim() ? '必填' : undefined)
const minLen = (n: number) => (v: string) => (v.length < n ? `至少${n}字` : undefined)
const emailRule = (v: string) => (!v ? '必填' : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? undefined : '邮箱格式错误')

describe('FormField', () => {
  it('renders label + required star only when required', () => {
    const { rerender } = render(<FormField label="姓名" required><input data-testid="c" /></FormField>)
    expect(screen.getByText('姓名')).toBeTruthy()
    expect(screen.getByText('*')).toBeTruthy()
    rerender(<FormField label="姓名"><input data-testid="c" /></FormField>)
    expect(screen.queryByText('*')).toBeNull()
  })
  it('hides label when absent, renders children', () => {
    render(<FormField><span>子内容</span></FormField>)
    expect(screen.getByText('子内容')).toBeTruthy()
  })
  it('shows error only when touched, hides hint then', () => {
    const { rerender } = render(<FormField label="L" error="错了" hint="提示" touched={false}><input /></FormField>)
    expect(screen.queryByText('错了')).toBeNull()
    expect(screen.getByText('提示')).toBeTruthy()
    rerender(<FormField label="L" error="错了" hint="提示" touched><input /></FormField>)
    expect(screen.getByText('错了')).toBeTruthy()
    expect(screen.queryByText('提示')).toBeNull()
  })
  it('no error/hint nodes when neither provided', () => {
    const { container } = render(<FormField label="L"><input /></FormField>)
    expect(container.textContent).not.toContain('错了')
  })
  it('applies custom className', () => {
    const { container } = render(<FormField className="mycls"><input /></FormField>)
    expect(container.firstChild).toHaveProperty('className', expect.stringContaining('mycls'))
  })
})

describe('Input', () => {
  it('uncontrolled: typing updates value and calls onChange', async () => {
    const onChange = vi.fn(); const user = userEvent.setup()
    render(<Input name="n1" placeholder="ph" onChange={onChange} />)
    const el = screen.getByPlaceholderText('ph') as HTMLInputElement
    await user.click(el); await user.type(el, 'hello')
    await waitFor(() => expect(el.value).toBe('hello'))
    expect(onChange).toHaveBeenCalled()
  })
  it('validates on blur by default, sets aria-invalid + describedby', async () => {
    render(<Input name="email" validate={emailRule} />)
    const el = screen.getByRole('textbox') as HTMLInputElement
    fireEvent.change(el, { target: { value: 'bad' } })
    expect(el.getAttribute('aria-invalid')).toBe('false')
    await act(async () => { fireEvent.blur(el) })
    expect(el.getAttribute('aria-invalid')).toBe('true')
    expect(el.getAttribute('aria-describedby')).toBe('email-error')
    expect(el.className).toContain('border-red-500')
  })
  it('valid value on blur keeps aria-invalid false', async () => {
    render(<Input name="email" validate={emailRule} />)
    const el = screen.getByRole('textbox') as HTMLInputElement
    fireEvent.change(el, { target: { value: 'a@b.com' } })
    await act(async () => { fireEvent.blur(el) })
    expect(el.getAttribute('aria-invalid')).toBe('false')
  })
  it('validateOn=change revalidates after touched', async () => {
    render(<Input name="x" validate={required} validateOn="change" />)
    const el = screen.getByRole('textbox') as HTMLInputElement
    await act(async () => { fireEvent.blur(el) }) // first blur validates (quirk) -> touched
    expect(el.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(el, { target: { value: 'ok' } })
    await waitFor(() => expect(el.getAttribute('aria-invalid')).toBe('false'))
  })
  it('external error/touched override internal', () => {
    render(<Input name="e" error="外部错误" touched validate={() => undefined} />)
    const el = screen.getByRole('textbox') as HTMLInputElement
    expect(el.getAttribute('aria-invalid')).toBe('true')
  })
  it('disabled / readOnly passthrough', () => {
    const { rerender } = render(<Input name="d" disabled />)
    expect((screen.getByRole('textbox') as HTMLInputElement).disabled).toBe(true)
    rerender(<Input name="d" readOnly />)
    expect((screen.getByRole('textbox') as HTMLInputElement).readOnly).toBe(true)
  })
  it('forwards ref and external onBlur', async () => {
    const ref = React.createRef<HTMLInputElement>()
    const onBlur = vi.fn()
    render(<Input name="r" ref={ref} onBlur={onBlur} />)
    expect(ref.current).toBeTruthy()
    await act(async () => { fireEvent.blur(ref.current!) })
    expect(onBlur).toHaveBeenCalled()
  })
  it('defaultValue initialises internal value', () => {
    render(<Input name="dv" defaultValue="初始" />)
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toContain('初始')
  })
})

describe('Textarea / Select / Checkbox', () => {
  it('Textarea typing + blur validation aria-invalid', async () => {
    render(<Textarea name="bio" validate={minLen(5)} placeholder="bio" />)
    const el = screen.getByPlaceholderText('bio') as HTMLTextAreaElement
    fireEvent.change(el, { target: { value: 'ab' } })
    await act(async () => { fireEvent.blur(el) })
    expect(el.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(el, { target: { value: 'abcdef' } })
    expect(el.value).toBe('abcdef')
  })
  it('Select renders placeholder + options, change fires, touched error style', () => {
    const onChange = vi.fn()
    render(<Select name="s" placeholder="请选择" options={[{ value: '1', label: '一' }, { value: '2', label: '二' }]} onChange={onChange} error="必选" touched />)
    const sel = screen.getByRole('combobox') as HTMLSelectElement
    expect(sel.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(sel, { target: { value: '2' } })
    expect(onChange).toHaveBeenCalled()
    expect(sel.value).toBe('2')
    expect(screen.getByText('请选择')).toBeTruthy()
  })
  it('Checkbox toggles, shows label and error', () => {
    const onChange = vi.fn()
    render(<Checkbox label="同意" error="须同意" onChange={onChange} />)
    const cb = screen.getByRole('checkbox') as HTMLInputElement
    fireEvent.click(cb)
    expect(onChange).toHaveBeenCalled()
    expect(cb.checked).toBe(true)
    expect(screen.getByText('同意')).toBeTruthy()
    expect(screen.getByText('须同意')).toBeTruthy()
  })
})

describe('useFieldValidation hook', () => {
  it('default (blur): change does not validate before touched, blur does', async () => {
    const { result } = renderHook(() => useFieldValidation({ validate: required }))
    expect(result.current.isValid).toBe(true)
    await act(async () => { result.current.handleChange({ target: { value: '' } } as any) })
    expect(result.current.error).toBeUndefined()
    await act(async () => { result.current.handleBlur({ target: { value: '' } } as any) })
    expect(result.current.error).toBe('必填')
    expect(result.current.isTouched).toBe(true)
    expect(result.current.isValid).toBe(false)
  })
  it('validateOn=change: after touched, change revalidates both ways', async () => {
    const { result } = renderHook(() => useFieldValidation({ validate: minLen(3), validateOn: 'change' }))
    await act(async () => { result.current.handleBlur({ target: { value: '' } } as any) })
    await act(async () => { result.current.handleChange({ target: { value: 'ab' } } as any) })
    expect(result.current.error).toBe('至少3字')
    await act(async () => { result.current.handleChange({ target: { value: 'abc' } } as any) })
    expect(result.current.error).toBeUndefined()
    expect(result.current.isValid).toBe(true)
  })
  it('manual validate() returns bool, sets touched; no validator always valid', async () => {
    const { result } = renderHook(() => useFieldValidation({ validate: required, defaultValue: '' }))
    let ok: boolean | undefined
    await act(async () => { ok = await result.current.validate() })
    expect(ok).toBe(false); expect(result.current.isTouched).toBe(true)
    const noFn = renderHook(() => useFieldValidation({}))
    await act(async () => { expect(await noFn.result.current.validate()).toBe(true) })
    expect(noFn.result.current.error).toBeUndefined()
  })
  it('setValue/setError direct, reset restores default & clears state (tree-compatible wait)', async () => {
    const { result } = renderHook(() => useFieldValidation({ validate: required, defaultValue: 'init' }))
    act(() => { result.current.setValue('x'); result.current.setError('手动错误') })
    expect(result.current.value).toBe('x'); expect(result.current.error).toBe('手动错误')
    act(() => { result.current.reset() })
    await waitFor(() => expect(result.current.value).toBe('init'))
    expect(result.current.error).toBeUndefined(); expect(result.current.isTouched).toBe(false)
  })
  it('email-like custom validator boundary via hook (valid/invalid/empty short-circuit message)', async () => {
    const { result } = renderHook(() => useFieldValidation({ validate: emailRule, validateOn: 'submit' }))
    // fresh hook per case: validate() closes over render-time value
    const cases = [['a@b.com', true, undefined], ['not-mail', false, '邮箱格式错误'], ['', false, '必填']] as const
    for (const [v, ok, err] of cases) {
      const h = renderHook(() => useFieldValidation({ validate: emailRule, defaultValue: v }))
      await act(async () => { expect(await h.result.current.validate()).toBe(ok) })
      expect(h.result.current.error).toBe(err)
      h.unmount()
    }
    void result
  })
  it('barrel index re-exports components and hook', () => {
    expect(formIndex.FormField).toBe(FormField)
    expect(formIndex.Input).toBe(Input)
    expect(formIndex.useFieldValidation).toBe(useFieldValidation)
  })
})
