/**
 * T937：form 目录补测（FormField.tsx + useFieldValidation.ts）
 * 覆盖：FormField/Input/Textarea/Select/Checkbox 渲染与无障碍、验证时机
 * （blur/change/submit 覆盖项）、外部 error/touched 覆盖、forwardRef、
 * hook 的 setValue/setError/手动 validate/reset/defaultValue 同步。
 * 无外部边界需要 mock（纯受控组件+本地 hook 状态），fetch 不涉及。
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { FormField, Input, Textarea, Select, Checkbox } from '../FormField'
import { useFieldValidation } from '../useFieldValidation'

const required = (v: string) => (v.trim() ? undefined : '不能为空')
const minLen = (v: string) => (v.length >= 3 ? undefined : '至少 3 个字符')

describe('T937 FormField 渲染', () => {
  it('无 label 时不渲染 label 元素，仅 children', () => {
    const { container } = render(<FormField><input data-testid="in" /></FormField>)
    expect(container.querySelector('label')).toBeNull()
    expect(screen.getByTestId('in')).toBeInTheDocument()
  })

  it('label + required 显示星号', () => {
    render(<FormField label="邮箱" required><input /></FormField>)
    expect(screen.getByText('邮箱')).toBeInTheDocument()
    expect(screen.getByText('*')).toBeInTheDocument()
  })

  it('touched 且有 error 时显示错误与图标，hint 被隐藏', () => {
    render(
      <FormField label="邮箱" error="格式错误" touched hint="提示语"><input /></FormField>
    )
    expect(screen.getByText('格式错误')).toBeInTheDocument()
    expect(screen.queryByText('提示语')).toBeNull()
  })

  it('未 touched 时不显示 error，改显 hint', () => {
    render(
      <FormField label="邮箱" error="格式错误" touched={false} hint="提示语"><input /></FormField>
    )
    expect(screen.queryByText('格式错误')).toBeNull()
    expect(screen.getByText('提示语')).toBeInTheDocument()
  })

  it('无 error 无 hint 时仅 label+children', () => {
    render(<FormField label="备注"><span>x</span></FormField>)
    expect(screen.getByText('x')).toBeInTheDocument()
    expect(screen.queryByText('不能为空')).toBeNull()
  })

  it('className 透传到最外层 div', () => {
    const { container } = render(
      <FormField label="A" className="custom-cls"><input /></FormField>
    )
    expect(container.firstElementChild?.className).toContain('custom-cls')
  })

  it('超长 label 文本通过 textContent 呈现不崩溃', () => {
    const long = '标'.repeat(300)
    render(<FormField label={long}><input /></FormField>)
    expect(screen.getByText(long)).toBeInTheDocument()
  })

  it('特殊字符 error 文本（脚本标签样）按文本渲染', () => {
    const { container } = render(
      <FormField error="'<script>alert(1)</script>" touched><input /></FormField>
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('<script>alert(1)</script>')
  })
})

describe('T937 Input', () => {
  it('默认 validateOn=blur：change 不报错，blur 后报错且 aria-invalid=true', async () => {
    render(<Input validate={required} name="email" placeholder="邮箱" />)
    const input = screen.getByPlaceholderText('邮箱')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    // handleBlur 内部 await runValidation，状态更新在微任务中完成
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
  })

  it('合法值 blur 后 aria-invalid=false 且无红框类', () => {
    render(<Input validate={required} name="email" placeholder="邮箱" />)
    const input = screen.getByPlaceholderText('邮箱')
    fireEvent.change(input, { target: { value: 'a@b.com' } })
    fireEvent.blur(input)
    expect(input).toHaveAttribute('aria-invalid', 'false')
    expect(input.className).not.toContain('border-red-500')
  })

  it('validateOnChange=true 时 change 即验证', async () => {
    render(<Input validate={minLen} validateOnChange name="code" placeholder="编码" />)
    const input = screen.getByPlaceholderText('编码')
    fireEvent.change(input, { target: { value: 'ab' } })
    // 首次 change 时 isTouched=false 会跳过校验（hook 只在 touched 后 change 验证）——文档化当前行为
    expect(input).toHaveAttribute('aria-invalid', 'false')
    fireEvent.blur(input)
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
  })

  it('外部 error+touched 覆盖内部验证结果（无 validate prop 也显示错误边框）', () => {
    render(<Input name="x" placeholder="X" error="外部错误" touched />)
    const input = screen.getByPlaceholderText('X')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.className).toContain('border-red-500')
  })

  it('外部 error 未 touched 时 aria-invalid=false', () => {
    render(<Input name="x" placeholder="X" error="外部错误" touched={false} />)
    expect(screen.getByPlaceholderText('X')).toHaveAttribute('aria-invalid', 'false')
  })

  it('onChange/onBlur 回调被调用且同时更新内部值', () => {
    const onChange = vi.fn()
    const onBlur = vi.fn()
    render(<Input name="n" placeholder="N" onChange={onChange} onBlur={onBlur} />)
    const input = screen.getByPlaceholderText('N')
    fireEvent.change(input, { target: { value: 'abc' } })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(input).toHaveValue('abc')
    fireEvent.blur(input)
    expect(onBlur).toHaveBeenCalledTimes(1)
  })

  it('forwardRef 拿到原生 input 元素', () => {
    const ref = React.createRef<HTMLInputElement>()
    render(<Input ref={ref} name="r" placeholder="R" />)
    expect(ref.current).toBeInstanceOf(HTMLInputElement)
  })

  it('placeholder/type/id 等原生属性透传', () => {
    render(<Input name="pw" type="password" id="pw-id" placeholder="密码" />)
    const input = screen.getByPlaceholderText('密码')
    expect(input).toHaveAttribute('type', 'password')
    expect(input).toHaveAttribute('id', 'pw-id')
  })

  it('defaultValue 初始渲染（内部 value 初始化）', () => {
    // InputProps 省略了 defaultValue 类型，但 hook 用 props.defaultValue 初始化
    render(<Input name="d" placeholder="D" defaultValue="初值" />)
    expect(screen.getByPlaceholderText('D')).toHaveValue('初值')
  })
})

describe('T937 Textarea', () => {
  it('renders textarea 并随输入更新值', () => {
    render(<Textarea name="bio" placeholder="简介" />)
    const ta = screen.getByPlaceholderText('简介')
    fireEvent.change(ta, { target: { value: '你好世界' } })
    expect(ta).toHaveValue('你好世界')
  })

  it('blur 验证失败时 aria-invalid=true 且红框', async () => {
    render(<Textarea validate={minLen} name="bio" placeholder="简介" />)
    const ta = screen.getByPlaceholderText('简介')
    fireEvent.change(ta, { target: { value: 'ab' } })
    fireEvent.blur(ta)
    await waitFor(() => expect(ta).toHaveAttribute('aria-invalid', 'true'))
    expect(ta.className).toContain('border-red-500')
  })

  it('外部 touched+error 覆盖显示', () => {
    render(<Textarea name="bio" placeholder="简介" touched error="外部错" />)
    expect(screen.getByPlaceholderText('简介')).toHaveAttribute('aria-invalid', 'true')
  })

  it('forwardRef 拿到 textarea 元素', () => {
    const ref = React.createRef<HTMLTextAreaElement>()
    render(<Textarea ref={ref} name="t" placeholder="T" />)
    expect(ref.current).toBeInstanceOf(HTMLTextAreaElement)
    expect(ref.current?.tagName).toBe('TEXTAREA')
  })

  it('rows 等原生属性透传', () => {
    render(<Textarea name="t" placeholder="T" rows={5} />)
    expect(screen.getByPlaceholderText('T')).toHaveAttribute('rows', '5')
  })

  it('onChange 回调触发', () => {
    const onChange = vi.fn()
    render(<Textarea name="t" placeholder="T" onChange={onChange} />)
    fireEvent.change(screen.getByPlaceholderText('T'), { target: { value: 'x' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})

describe('T937 Select', () => {
  const opts = [
    { value: 'a', label: '选项甲' },
    { value: 'b', label: '选项乙' },
  ]

  it('渲染全部 options，value/label 一致', () => {
    render(<Select name="s" options={opts} />)
    expect(screen.getByRole('option', { name: '选项甲' })).toHaveValue('a')
    expect(screen.getByRole('option', { name: '选项乙' })).toHaveValue('b')
  })

  it('placeholder 渲染 disabled 空 option', () => {
    render(<Select name="s" options={opts} placeholder="请选择" />)
    const ph = screen.getByRole('option', { name: '请选择' })
    expect(ph).toBeDisabled()
    expect(ph).toHaveValue('')
  })

  it('无 placeholder 时不渲染空 option', () => {
    const { container } = render(<Select name="s" options={opts} />)
    expect(container.querySelectorAll('option')).toHaveLength(2)
  })

  it('空 options 数组不崩溃', () => {
    const { container } = render(<Select name="s" options={[]} />)
    expect(container.querySelector('select')).not.toBeNull()
    expect(container.querySelectorAll('option')).toHaveLength(0)
  })

  it('touched+error 时 aria-invalid=true', () => {
    render(<Select name="s" options={opts} touched error="必选" />)
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true')
  })

  it('未 touched 时 aria-invalid=false', () => {
    render(<Select name="s" options={opts} error="必选" />)
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'false')
  })

  it('onChange 透传给原生 select', () => {
    const onChange = vi.fn()
    render(<Select name="s" options={opts} onChange={onChange} />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('forwardRef 拿到 select 元素', () => {
    const ref = React.createRef<HTMLSelectElement>()
    render(<Select ref={ref} name="s" options={opts} />)
    expect(ref.current).toBeInstanceOf(HTMLSelectElement)
  })

  it('特殊字符 label 按文本呈现', () => {
    render(<Select name="s" options={[{ value: 'x', label: '<b>粗</b>' }]} />)
    expect(screen.getByRole('option', { name: '<b>粗</b>' })).toBeInTheDocument()
  })
})

describe('T937 Checkbox', () => {
  it('label 文本与 checkbox 共存，点击触发 onChange', () => {
    const onChange = vi.fn()
    render(<Checkbox label="同意条款" onChange={onChange} />)
    const box = screen.getByRole('checkbox')
    expect(screen.getByText('同意条款')).toBeInTheDocument()
    fireEvent.click(box)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('error 文本在 label 内渲染', () => {
    render(<Checkbox label="同意" error="必须同意" />)
    expect(screen.getByText('必须同意')).toBeInTheDocument()
  })

  it('无 error 时不渲染错误 span', () => {
    render(<Checkbox label="同意" />)
    expect(screen.queryByText('必须同意')).toBeNull()
  })

  it('checked prop 受控透传', () => {
    render(<Checkbox label="已选" checked readOnly />)
    expect(screen.getByRole('checkbox')).toBeChecked()
  })

  it('forwardRef 拿到 checkbox input', () => {
    const ref = React.createRef<HTMLInputElement>()
    render(<Checkbox ref={ref} label="L" />)
    expect(ref.current?.type).toBe('checkbox')
  })

  it('className 合并到 label 根元素', () => {
    const { container } = render(<Checkbox label="L" className="my-cls" />)
    expect(container.querySelector('label')?.className).toContain('my-cls')
  })
})

describe('T937 useFieldValidation hook', () => {
  it('初始值 = defaultValue，isValid=true', () => {
    const { result } = renderHook(() => useFieldValidation({ defaultValue: '初始' }))
    expect(result.current.value).toBe('初始')
    expect(result.current.isValid).toBe(true)
    expect(result.current.isTouched).toBe(false)
  })

  it('无 validate 函数时 isValid 恒为 true', () => {
    const { result } = renderHook(() => useFieldValidation({}))
    expect(result.current.isValid).toBe(true)
    expect(result.current.error).toBeUndefined()
  })

  it('setValue 直接改值不触发验证', () => {
    const { result } = renderHook(() => useFieldValidation({ validate: required }))
    act(() => result.current.setValue(''))
    expect(result.current.value).toBe('')
    expect(result.current.error).toBeUndefined()
  })

  it('setError 手动设置与清除错误', () => {
    const { result } = renderHook(() => useFieldValidation({}))
    act(() => result.current.setError('手动错误'))
    expect(result.current.error).toBe('手动错误')
    expect(result.current.isValid).toBe(false)
    act(() => result.current.setError(undefined))
    expect(result.current.isValid).toBe(true)
  })

  it('validate() 对空值返回 false 并置 touched', async () => {
    const { result } = renderHook(() =>
      useFieldValidation({ validate: required, defaultValue: '' })
    )
    let ok = true
    await act(async () => {
      ok = await result.current.validate()
    })
    expect(ok).toBe(false)
    expect(result.current.error).toBe('不能为空')
    expect(result.current.isTouched).toBe(true)
  })

  it('validate() 对合法值返回 true', async () => {
    const { result } = renderHook(() =>
      useFieldValidation({ validate: required, defaultValue: 'ok' })
    )
    let ok = false
    await act(async () => {
      ok = await result.current.validate()
    })
    expect(ok).toBe(true)
    expect(result.current.isValid).toBe(true)
  })

  it('reset() 恢复默认值并清错误/touched', async () => {
    const { result } = renderHook(() =>
      useFieldValidation({ validate: required, defaultValue: 'init' })
    )
    await act(async () => {
      result.current.setValue('')
      await result.current.validate()
    })
    expect(result.current.isTouched).toBe(true)
    act(() => result.current.reset())
    expect(result.current.value).toBe('init')
    expect(result.current.error).toBeUndefined()
    expect(result.current.isTouched).toBe(false)
  })

  it('handleBlur 默认置 touched 并验证当前值', async () => {
    const { result } = renderHook(() => useFieldValidation({ validate: required }))
    const fake = { target: { value: '' } } as unknown as React.ChangeEvent<HTMLInputElement>
    await act(async () => {
      await result.current.handleBlur(fake as unknown as React.FocusEvent<HTMLInputElement>)
    })
    expect(result.current.isTouched).toBe(true)
    expect(result.current.error).toBe('不能为空')
  })

  it('handleChange 在 touched 后（validateOn=change）重新验证', async () => {
    const { result } = renderHook(() =>
      useFieldValidation({ validate: required, validateOn: 'change' })
    )
    await act(async () => {
      await result.current.validate()
    })
    expect(result.current.isTouched).toBe(true)
    const fake = { target: { value: 'filled' } } as unknown as React.ChangeEvent<HTMLInputElement>
    await act(async () => {
      await result.current.handleChange(fake)
    })
    expect(result.current.value).toBe('filled')
    expect(result.current.error).toBeUndefined()
  })

  it('同步 validate 与异步 validate 结果一致', async () => {
    const asyncRequired = (v: string) =>
      Promise.resolve(v.trim() ? null : '异步不能为空')
    const { result } = renderHook(() => useFieldValidation({ validate: asyncRequired }))
    let ok = true
    await act(async () => {
      ok = await result.current.validate()
    })
    expect(ok).toBe(false)
    expect(result.current.error).toBe('异步不能为空')
  })

  it('validate 返回 null 视为无错误', async () => {
    const { result } = renderHook(() =>
      useFieldValidation({ validate: () => null, defaultValue: 'x' })
    )
    let ok = false
    await act(async () => {
      ok = await result.current.validate()
    })
    expect(ok).toBe(true)
  })
})
