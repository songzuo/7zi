'use client'
import { InputHTMLAttributes, useId } from 'react'
import { useTranslations } from 'next-intl'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  labelKey?: string
  placeholderKey?: string
  required?: boolean
  /** 错误文本；提供时通过 id + aria-describedby + aria-invalid 与输入框关联 */
  error?: string
}

export function Input({
  label,
  labelKey,
  placeholderKey,
  required,
  error,
  id,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...props
}: InputProps) {
  const t = useTranslations('ui.input')
  // 稳定生成 id 关联 label↔input；调用方显式传入 id 时优先使用，不覆盖
  const generatedId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const inputId = id ?? generatedId
  const errorId = `${inputId}-error`

  const labelText = labelKey ? t(label as keyof typeof t) : label
  const placeholderText = placeholderKey ? t(placeholderKey as keyof typeof t) : props.placeholder

  const describedBy = [ariaDescribedBy, error ? errorId : undefined].filter(Boolean).join(' ') || undefined

  return (
    <div className="flex flex-col gap-1">
      {labelText && (
        <label htmlFor={inputId} className="text-sm font-medium">
          {labelText}
          {required && <span className="ml-1 text-red-500">*</span>}
        </label>
      )}
      <input
        {...props}
        id={inputId}
        placeholder={placeholderText}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        required={required}
        className={`rounded-lg border border-zinc-300 px-4 py-2 focus:border-transparent focus:ring-2 focus:ring-blue-500 dark:border-zinc-600 dark:bg-zinc-800 dark:text-white ${className}`}
      />
      {error && (
        <p id={errorId} role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
    </div>
  )
}
