/**
 * T634 回归：共享 Input 组件 label↔input 程序关联
 * - 无 id 时 useId 生成并关联（getByLabelText 可命中）
 * - 调用方显式传 id 时不覆盖（外部原生 label 仍可关联）
 * - error prop 提供时 aria-invalid/aria-describedby 关联错误文本
 */
import { render, screen } from '@testing-library/react'
import React from 'react'
import { Input } from '../Input'

describe('Input a11y (T634)', () => {
  it('label 可通过 getByLabelText 关联到 input（自动生成 id）', () => {
    render(<Input label="房间名称" placeholder="请输入" />)
    const input = screen.getByLabelText(/房间名称/)
    expect(input.tagName).toBe('INPUT')
    expect(input.id).toBeTruthy()
  })

  it('调用方显式传 id 时优先使用，不被覆盖', () => {
    render(
      <div>
        <label htmlFor="room-name">名称</label>
        <Input id="room-name" />
      </div>
    )
    expect(screen.getByLabelText('名称')).toHaveAttribute('id', 'room-name')
  })

  it('error 提供时关联 aria-describedby 与 aria-invalid', () => {
    render(<Input label="邮箱" error="邮箱格式不正确" />)
    const input = screen.getByLabelText(/邮箱/)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    const describedBy = input.getAttribute('aria-describedby') ?? ''
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy)?.textContent).toContain('邮箱格式不正确')
  })

  it('无 label 无 error 时不渲染空 label、不带 aria-invalid', () => {
    const { container } = render(<Input placeholder="搜索" />)
    expect(container.querySelector('label')).toBeNull()
    expect(screen.getByPlaceholderText('搜索')).not.toHaveAttribute('aria-invalid')
  })
})
