import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { FormField, Input, Textarea, Select, Checkbox } from '../FormField'
import { useFieldValidation } from '../useFieldValidation'
import { act } from 'react'

// Mock next/navigation
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

describe('FormField', () => {
  it('renders label when provided', () => {
    const { container } = render(
      <FormField label="Email">
        <input type="email" />
      </FormField>
    )
    expect(screen.getByText('Email')).toBeInTheDocument()
  })

  it('renders required asterisk when required', () => {
    render(
      <FormField label="Name" required>
        <input type="text" />
      </FormField>
    )
    expect(screen.getByText('*')).toBeInTheDocument()
  })

  it('shows error when touched and error provided', () => {
    render(
      <FormField label="Name" error="Name is required" touched>
        <input type="text" />
      </FormField>
    )
    expect(screen.getByText('Name is required')).toBeInTheDocument()
  })

  it('hides error when not touched', () => {
    render(
      <FormField label="Name" error="Name is required" touched={false}>
        <input type="text" />
      </FormField>
    )
    expect(screen.queryByText('Name is required')).not.toBeInTheDocument()
  })

  it('shows hint when no error', () => {
    render(
      <FormField label="Name" hint="Enter your full name" touched={false} error={undefined}>
        <input type="text" />
      </FormField>
    )
    expect(screen.getByText('Enter your full name')).toBeInTheDocument()
  })

  it('hides hint when error shown', () => {
    render(
      <FormField label="Name" error="Error" hint="Hint" touched>
        <input type="text" />
      </FormField>
    )
    expect(screen.queryByText('Hint')).not.toBeInTheDocument()
  })

  it('applies custom className', () => {
    const { container } = render(
      <FormField label="Name" className="custom-class">
        <input type="text" />
      </FormField>
    )
    expect(container.firstElementChild?.className).toContain('custom-class')
  })

  it('passes children through', () => {
    render(
      <FormField label="Name">
        <input type="text" data-testid="child-input" />
      </FormField>
    )
    expect(screen.getByTestId('child-input')).toBeInTheDocument()
  })

  it('renders error with icon', () => {
    const { container } = render(
      <FormField label="Name" error="Error" touched>
        <input type="text" />
      </FormField>
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('handles special characters in label', () => {
    render(
      <FormField label="用户名/邮箱">
        <input type="text" />
      </FormField>
    )
    expect(screen.getByText('用户名/邮箱')).toBeInTheDocument()
  })
})

describe('Input', () => {
  const validate = vi.fn()

  beforeEach(() => {
    validate.mockReset()
  })

  it('renders input with value', () => {
    const { container } = render(
      <Input name="test" defaultValue="hello" />
    )
    expect(screen.getByDisplayValue('hello')).toBeInTheDocument()
  })

  it('calls onChange with new value', () => {
    const onChange = vi.fn()
    render(
      <Input name="test" onChange={onChange} />
    )
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'new' } })
    expect(onChange).toHaveBeenCalled()
  })

  it('shows error when touched and validation fails', async () => {
    validate.mockImplementation((v) => v.length < 3 ? 'Too short' : undefined)
    const { container } = render(
      <Input name="test" validate={validate} validateOn="blur" defaultValue="ab" />
    )
    fireEvent.blur(screen.getByRole('textbox'))
    await waitFor(() => {
      expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
    })
  })

  it('validates on change when validateOn=change', async () => {
    validate.mockImplementation((v) => v.length < 3 ? 'Too short' : undefined)
    render(
      <Input name="test" validate={validate} validateOn="change" defaultValue="ab" />
    )
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'abc' } })
    await waitFor(() => {
      expect(screen.queryByText('Too short')).not.toBeInTheDocument()
    })
  })

  it('applies error classes when showError', () => {
    render(
      <Input name="test" error="Error" touched />
    )
    expect(screen.getByRole('textbox')).toHaveClass('border-red-500')
  })

  it('applies focus classes', () => {
    render(
      <Input name="test" />
    )
    fireEvent.focus(screen.getByRole('textbox'))
    expect(screen.getByRole('textbox')).toHaveClass('focus:ring-4')
  })

  it('sets aria-invalid when error', () => {
    render(
      <Input name="test" error="Error" touched />
    )
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
  })

  it('sets aria-describedby when error', () => {
    render(
      <Input name="test" error="Error" touched />
    )
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-describedby', 'test-error')
  })

  it('handles empty string defaultValue', () => {
    const { container } = render(
      <Input name="test" defaultValue="" />
    )
    expect(screen.getByDisplayValue('')).toBeInTheDocument()
  })

  it('handles special characters in value', () => {
    render(
      <Input name="test" defaultValue="<script>alert(1)</script>" />
    )
    expect(screen.getByDisplayValue('<script>alert(1)</script>')).toBeInTheDocument()
  })

  it('handles very long string', () => {
    const longStr = 'a'.repeat(1000)
    render(
      <Input name="test" defaultValue={longStr} />
    )
    expect(screen.getByDisplayValue(longStr)).toBeInTheDocument()
  })

  it('ref is forwarded', () => {
    const ref = React.createRef<HTMLInputElement>()
    render(
      <Input name="test" ref={ref} />
    )
    expect(ref.current).toBeInstanceOf(HTMLInputElement)
  })
})

describe('Textarea', () => {
  it('renders textarea with value', () => {
    render(
      <Textarea name="test" defaultValue="Hello world" />
    )
    expect(screen.getByDisplayValue('Hello world')).toBeInTheDocument()
  })

  it('shows error when validation fails', async () => {
    const validate = vi.fn((v) => v.length < 5 ? 'Too short' : undefined)
    render(
      <Textarea name="test" validate={validate} validateOn="blur" defaultValue="hi" />
    )
    fireEvent.blur(screen.getByRole('textbox'))
    await waitFor(() => {
      expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
    })
  })

  it('applies error classes', () => {
    render(
      <Textarea name="test" error="Error" touched />
    )
    expect(screen.getByRole('textbox')).toHaveClass('border-red-500')
  })

  it('handles multiline value', () => {
    const multi = 'Line 1\nLine 2\nLine 3'
    render(
      <Textarea name="test" defaultValue={multi} />
    )
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(multi)
  })

  it('resize-none class applied', () => {
    const { container } = render(
      <Textarea name="test" />
    )
    expect(screen.getByRole('textbox')).toHaveClass('resize-none')
  })

  it('ref is forwarded', () => {
    const ref = React.createRef<HTMLTextAreaElement>()
    render(
      <Textarea name="test" ref={ref} />
    )
    expect(ref.current).toBeInstanceOf(HTMLTextAreaElement)
  })

  it('handles empty value', () => {
    render(
      <Textarea name="test" defaultValue="" />
    )
    expect(screen.getByDisplayValue('')).toBeInTheDocument()
  })

  it('applies className', () => {
    const { container } = render(
      <Textarea name="test" className="custom-cls" />
    )
    expect(screen.getByRole('textbox')).toHaveClass('custom-cls')
  })
})

describe('Select', () => {
  const options = [
    { value: 'a', label: 'Option A' },
    { value: 'b', label: 'Option B' },
    { value: 'c', label: 'Option C' },
  ]

  it('renders select with options', () => {
    render(
      <Select name="test" options={options} />
    )
    expect(screen.getByRole('combobox')).toBeInTheDocument()
    options.forEach(opt => {
      expect(screen.getByRole('option', { name: opt.label })).toBeInTheDocument()
    })
  })

  it('renders placeholder option', () => {
    render(
      <Select name="test" options={options} placeholder="Choose..." />
    )
    expect(screen.getByRole('option', { name: 'Choose...' })).toBeInTheDocument()
  })

  it('shows error when touched and error provided', () => {
    render(
      <Select name="test" options={options} error="Required" touched />
    )
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true')
  })

  it('applies error classes', () => {
    render(
      <Select name="test" options={options} error="Error" touched />
    )
    expect(screen.getByRole('combobox')).toHaveClass('border-red-500')
  })

  it('applies focus classes', () => {
    render(
      <Select name="test" options={options} />
    )
    fireEvent.focus(screen.getByRole('combobox'))
    expect(screen.getByRole('combobox')).toHaveClass('focus:border-cyan-500')
  })

  it('ref is forwarded', () => {
    const ref = React.createRef<HTMLSelectElement>()
    render(
      <Select name="test" options={options} ref={ref} />
    )
    expect(ref.current).toBeInstanceOf(HTMLSelectElement)
  })

  it('handles empty options array', () => {
    render(
      <Select name="test" options={[]} />
    )
    expect(screen.getByRole('combobox')).toBeInTheDocument()
  })

  it('handles special characters in labels', () => {
    const specialOptions = [
      { value: 'x', label: 'Option <script>' },
      { value: 'y', label: '中文选项' },
    ]
    render(
      <Select name="test" options={specialOptions} />
    )
    expect(screen.getByRole('option', { name: '中文选项' })).toBeInTheDocument()
  })
})

describe('Checkbox', () => {
  it('renders checkbox with label', () => {
    render(
      <Checkbox label="I agree" />
    )
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
    expect(screen.getByText('I agree')).toBeInTheDocument()
  })

  it('shows error when provided', () => {
    render(
      <Checkbox label="Agree" error="Required" />
    )
    expect(screen.getByText('Required')).toBeInTheDocument()
  })

  it('applies checked state', () => {
    render(
      <Checkbox label="Agree" defaultChecked />
    )
    expect(screen.getByRole('checkbox')).toBeChecked()
  })

  it('ref is forwarded', () => {
    const ref = React.createRef<HTMLInputElement>()
    render(
      <Checkbox label="Agree" ref={ref} />
    )
    expect(ref.current).toBeInstanceOf(HTMLInputElement)
  })

  it('applies className', () => {
    const { container } = render(
      <Checkbox label="Agree" className="custom-cls" />
    )
    expect(container.firstElementChild).toHaveClass('custom-cls')
  })

  it('handles special characters in label', () => {
    render(
      <Checkbox label="我同意 <条款>" />
    )
    expect(screen.getByText('我同意 <条款>')).toBeInTheDocument()
  })

  it('checkbox has correct size classes', () => {
    const { container } = render(
      <Checkbox label="Agree" />
    )
    expect(screen.getByRole('checkbox')).toHaveClass('h-5')
    expect(screen.getByRole('checkbox')).toHaveClass('w-5')
  })

  it('clicking label toggles checkbox', () => {
    render(
      <Checkbox label="Agree" />
    )
    fireEvent.click(screen.getByText('Agree'))
    expect(screen.getByRole('checkbox')).toBeChecked()
  })
})

describe('useFieldValidation hook', () => {
  it('returns initial state', () => {
    const { result } = renderHook(() =>
      useFieldValidation({ defaultValue: 'test' })
    )
    expect(result.current.value).toBe('test')
    expect(result.current.error).toBeUndefined()
    expect(result.current.isTouched).toBe(false)
    expect(result.current.isValid).toBe(true)
    expect(result.current.isValidating).toBe(false)
  })

  it('setValue updates value', () => {
    const { result } = renderHook(() => useFieldValidation())
    act(() => {
      result.current.setValue('new value')
    })
    expect(result.current.value).toBe('new value')
  })

  it('setError sets error message', () => {
    const { result } = renderHook(() => useFieldValidation())
    act(() => {
      result.current.setError('Error message')
    })
    expect(result.current.error).toBe('Error message')
    expect(result.current.isValid).toBe(false)
  })

  it('handleChange updates value', () => {
    const { result } = renderHook(() => useFieldValidation())
    act(() => {
      result.current.handleChange({ target: { value: 'changed' } } as React.ChangeEvent<HTMLInputElement>)
    })
    expect(result.current.value).toBe('changed')
  })

  it('handleBlur sets isTouched true', () => {
    const { result } = renderHook(() => useFieldValidation())
    act(() => {
      result.current.handleBlur({ target: { value: 'test' } } as React.FocusEvent<HTMLInputElement>)
    })
    expect(result.current.isTouched).toBe(true)
  })

  it('validate runs validation function', async () => {
    const validate = vi.fn((v) => v.length < 3 ? 'Too short' : undefined)
    const { result } = renderHook(() => useFieldValidation({ validate, defaultValue: 'ab' }))
    act(() => {
      result.current.setValue('ab')
    })
    let isValid = true
    await act(async () => { isValid = await result.current.validate() })
    expect(isValid).toBe(false)
    expect(result.current.error).toBe('Too short')
  })

  it('validate returns true when valid', async () => {
    const validate = vi.fn((v) => v.length >= 3 ? undefined : 'Too short')
    const { result } = renderHook(() => useFieldValidation({ validate, defaultValue: 'abc' }))
    let isValid = false
    await act(async () => { isValid = await result.current.validate() })
    expect(isValid).toBe(true)
    expect(result.current.error).toBeUndefined()
  })

  it('reset clears all state', () => {
    const { result } = renderHook(() => useFieldValidation({ defaultValue: 'initial' }))
    act(() => {
      result.current.setValue('changed')
      result.current.setError('Error')
    })
    act(() => {
      result.current.reset()
    })
    expect(result.current.value).toBe('initial')
    expect(result.current.error).toBeUndefined()
    expect(result.current.isTouched).toBe(false)
    expect(result.current.isValidating).toBe(false)
  })

  it('validateOnChange triggers on change', async () => {
    const validate = vi.fn((v) => v.length < 3 ? 'Too short' : undefined)
    const { result } = renderHook(() =>
      useFieldValidation({ validate, validateOn: 'change', defaultValue: 'ab' })
    )
    act(() => {
      result.current.handleChange({ target: { value: 'abc' } } as React.ChangeEvent<HTMLInputElement>)
    })
    await waitFor(() => {
      expect(result.current.error).toBeUndefined()
    })
  })

  it('validateOnBlur triggers on blur', async () => {
    const validate = vi.fn((v) => v.length < 3 ? 'Too short' : undefined)
    const { result } = renderHook(() =>
      useFieldValidation({ validate, validateOn: 'blur', defaultValue: 'ab' })
    )
    act(() => {
      result.current.handleBlur({ target: { value: 'ab' } } as React.FocusEvent<HTMLInputElement>)
    })
    await waitFor(() => {
      expect(result.current.error).toBe('Too short')
    })
  })

  it('validateOnChange=false does not validate on change', async () => {
    const validate = vi.fn((v) => 'Always error')
    const { result } = renderHook(() =>
      useFieldValidation({ validate, validateOn: 'blur', defaultValue: 'ab' })
    )
    act(() => {
      result.current.handleChange({ target: { value: 'abc' } } as React.ChangeEvent<HTMLInputElement>)
    })
    await waitFor(() => {
      expect(validate).not.toHaveBeenCalled()
    })
  })

  it('async validation function works', async () => {
    const validate = vi.fn(async (v) => {
      await Promise.resolve()
      return v.length < 3 ? 'Too short' : undefined
    })
    const { result } = renderHook(() => useFieldValidation({ validate, defaultValue: 'ab' }))
    let isValid = true
    await act(async () => { isValid = await result.current.validate() })
    expect(isValid).toBe(false)
  })

  it('handles empty validation function', async () => {
    const { result } = renderHook(() => useFieldValidation({ defaultValue: 'test' }))
    const isValid = await result.current.validate()
    expect(isValid).toBe(true)
  })

  it('defaultValue change triggers reset', async () => {
    const { result, rerender } = renderHook(
      ({ defaultValue }) => useFieldValidation({ defaultValue }),
      { initialProps: { defaultValue: 'old' } }
    )
    act(() => {
      result.current.setValue('modified')
    })
    rerender({ defaultValue: 'new' })
    await waitFor(() => expect(result.current.value).toBe('new'))
  })
})

// Helper for renderHook (minimal, props-aware)
function renderHook<T, P>(hook: (props: P) => T, options?: { initialProps: P }) {
  let result: { current: T } = { current: null as unknown as T }
  let currentProps: P | undefined = options?.initialProps
  const TestComponent: React.FC = () => {
    result.current = hook(currentProps as P)
    return null
  }
  const utils = render(<TestComponent />)
  return {
    result,
    rerender: (props: P) => {
      currentProps = props
      utils.rerender(<TestComponent />)
    },
    unmount: utils.unmount,
  }
}
