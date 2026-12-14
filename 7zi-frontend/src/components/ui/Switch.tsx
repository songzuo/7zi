'use client'

import React from 'react'

export interface SwitchProps extends React.InputHTMLAttributes<HTMLInputElement> {
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
}

export const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, checked, onCheckedChange, ...props }, ref) => {
    return (
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        onChange={e => onCheckedChange?.(e.target.checked)}
        className={`text-primary focus:ring-primary h-4 w-4 rounded border-gray-300 focus:ring-2 focus:ring-offset-2 ${className || ''}`}
        {...props}
      />
    )
  }
)
Switch.displayName = 'Switch'
