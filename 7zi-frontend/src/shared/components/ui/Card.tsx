/**
 * Card 组件 - 卡片组件
 * 用于展示内容、图片、信息等
 */

import React from 'react'
import clsx from 'clsx'

export interface CardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onClick'> {
  /** 卡片内容 */
  children: React.ReactNode
  /** 是否有阴影 */
  shadow?: 'none' | 'sm' | 'md' | 'lg' | 'xl'
  /** 是否可点击 */
  clickable?: boolean
  /** 自定义类名 */
  className?: string
  /** 点击事件（收到原生鼠标事件） */
  onClick?: React.MouseEventHandler<HTMLDivElement>
}

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  (
    {
      children,
      shadow = 'md',
      clickable = false,
      className,
      onClick,
      onKeyDown,
      tabIndex,
      role,
      ...props
    },
    ref
  ) => {
    const shadowStyles = {
      none: '',
      sm: 'shadow-sm',
      md: 'shadow-md',
      lg: 'shadow-lg',
      xl: 'shadow-xl',
    }

    const classes = clsx(
      'bg-white rounded-lg border border-gray-200',
      shadowStyles[shadow],
      clickable && 'cursor-pointer hover:shadow-lg transition-shadow duration-200',
      className
    )

    const isInteractive = Boolean(clickable || onClick)

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(event)
      if (!isInteractive || event.defaultPrevented) return
      // 键盘事件来自卡片内真实控件（按钮/链接/输入）时，交给控件自身语义处理，避免重复触发；
      // 卡片自身 role="button" 不算内部控件（closest 会命中 currentTarget，需排除）
      const innerInteractive = (event.target as HTMLElement).closest(
        'button, a, input, textarea, select, [role="button"], [role="link"]'
      )
      if (innerInteractive && innerInteractive !== event.currentTarget) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        event.currentTarget.click()
      }
    }

    return (
      <div
        ref={ref}
        className={classes}
        role={role ?? (isInteractive ? 'button' : undefined)}
        tabIndex={tabIndex ?? (isInteractive ? 0 : undefined)}
        onClick={onClick}
        onKeyDown={handleKeyDown}
        {...props}
      >
        {children}
      </div>
    )
  }
)

Card.displayName = 'Card'

export interface CardHeaderProps {
  children: React.ReactNode
  className?: string
}

export const CardHeader: React.FC<CardHeaderProps> = ({ children, className }) => {
  return <div className={clsx('border-b border-gray-200 px-6 py-4', className)}>{children}</div>
}

export interface CardBodyProps {
  children: React.ReactNode
  className?: string
}

export const CardBody: React.FC<CardBodyProps> = ({ children, className }) => {
  return <div className={clsx('px-6 py-4', className)}>{children}</div>
}

export interface CardFooterProps {
  children: React.ReactNode
  className?: string
}

export const CardFooter: React.FC<CardFooterProps> = ({ children, className }) => {
  return (
    <div className={clsx('border-t border-gray-200 bg-gray-50 px-6 py-4', className)}>
      {children}
    </div>
  )
}

export interface CardImageProps {
  src: string
  alt: string
  className?: string
}

export const CardImage: React.FC<CardImageProps> = ({ src, alt, className }) => {
  return <img src={src} alt={alt} className={clsx('h-48 w-full object-cover', className)} />
}

export interface CardTitleProps {
  children: React.ReactNode
  className?: string
}

export const CardTitle: React.FC<CardTitleProps> = ({ children, className }) => {
  return <h3 className={clsx('text-lg font-semibold text-gray-900', className)}>{children}</h3>
}

export interface CardTextProps {
  children: React.ReactNode
  className?: string
}

export const CardText: React.FC<CardTextProps> = ({ children, className }) => {
  return <p className={clsx('mt-2 text-gray-600', className)}>{children}</p>
}
