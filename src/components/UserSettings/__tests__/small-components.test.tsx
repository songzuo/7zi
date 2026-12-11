import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'

vi.mock('next/image', () => ({
  default: (props: { src: string; alt: string }) => (
    // eslint-disable-next-line jsx-a11y/alt-text
    <img src={props.src} alt={props.alt} />
  ),
}))

import ToggleSwitch from '../ToggleSwitch'
import SectionCard from '../SectionCard'
import AvatarUpload from '../AvatarUpload'
import { validateNickname, validateBio, validatePassword, validateConfirmPassword } from '../validation'
import * as UserSettingsBarrel from '../index'
import * as validation from '../validation'
import ToggleSwitchDirect from '../ToggleSwitch'
import SectionCardDirect from '../SectionCard'
import AvatarUploadDirect from '../AvatarUpload'

describe('validation: validateNickname branches', () => {
  it('empty / whitespace-only -> required error (trim short-circuit)', () => {
    expect(validateNickname('')).toBe('昵称不能为空')
    expect(validateNickname('   ')).toBe('昵称不能为空')
  })

  it('single char (after passing non-empty) -> length<2 error', () => {
    expect(validateNickname('a')).toBe('昵称至少需要 2 个字符')
  })

  it('21 chars -> too long error; exactly 20 chars passes length gate', () => {
    expect(validateNickname('a'.repeat(21))).toBe('昵称不能超过 20 个字符')
    expect(validateNickname('a'.repeat(20))).toBeUndefined()
  })

  it('illegal chars (emoji / hyphen / space inside) -> charset error', () => {
    expect(validateNickname('ab-c')).toBe('昵称只能包含中文、字母、数字和下划线')
    expect(validateNickname('a b')).toBe('昵称只能包含中文、字母、数字和下划线')
    expect(validateNickname('😀a')).toBe('昵称只能包含中文、字母、数字和下划线')
  })

  it('valid Chinese/letter/digit/underscore combos pass', () => {
    expect(validateNickname('小明_01')).toBeUndefined()
    expect(validateNickname('Ab9_')).toBeUndefined()
  })
})

describe('validation: validateBio branches', () => {
  it('empty and exactly 200 chars pass; 201 fails', () => {
    expect(validateBio('')).toBeUndefined()
    expect(validateBio('x'.repeat(200))).toBeUndefined()
    expect(validateBio('x'.repeat(201))).toBe('简介不能超过 200 个字符')
  })
})

describe('validation: validatePassword ordered branches', () => {
  it('empty -> 请输入密码 (before length)', () => {
    expect(validatePassword('')).toBe('请输入密码')
  })

  it('short (<8) fails even if composition is valid', () => {
    expect(validatePassword('Ab1')).toBe('密码至少需要 8 个字符')
  })

  it('missing uppercase -> uppercase error (checked before lowercase/digit)', () => {
    expect(validatePassword('abcdefgh1')).toBe('密码需要包含至少一个大写字母')
  })

  it('missing lowercase -> lowercase error', () => {
    expect(validatePassword('ABCDEFGH1')).toBe('密码需要包含至少一个小写字母')
  })

  it('missing digit -> digit error', () => {
    expect(validatePassword('Abcdefgh')).toBe('密码需要包含至少一个数字')
  })

  it('valid 8+ mixed password passes; exactly 8 boundary passes', () => {
    expect(validatePassword('Abcdef1x')).toBeUndefined()
    expect(validatePassword('Abcdef12')).toBeUndefined()
  })
})

describe('validation: validateConfirmPassword branches', () => {
  it('empty confirm -> 请确认密码 (even if password also empty)', () => {
    expect(validateConfirmPassword('', '')).toBe('请确认密码')
    expect(validateConfirmPassword('Abcdef12', '')).toBe('请确认密码')
  })

  it('mismatch -> 两次输入的密码不一致; match passes', () => {
    expect(validateConfirmPassword('Abcdef12', 'Abcdef13')).toBe('两次输入的密码不一致')
    expect(validateConfirmPassword('Abcdef12', 'Abcdef12')).toBeUndefined()
  })
})

describe('UserSettings barrel identity (validation + components)', () => {
  it('barrel re-exports validation fns and default components identically', () => {
    expect(UserSettingsBarrel.validateNickname).toBe(validation.validateNickname)
    expect(UserSettingsBarrel.validateBio).toBe(validation.validateBio)
    expect(UserSettingsBarrel.validatePassword).toBe(validation.validatePassword)
    expect(UserSettingsBarrel.validateConfirmPassword).toBe(validation.validateConfirmPassword)
    expect(UserSettingsBarrel.ToggleSwitch).toBe(ToggleSwitchDirect)
    expect(UserSettingsBarrel.SectionCard).toBe(SectionCardDirect)
    expect(UserSettingsBarrel.AvatarUpload).toBe(AvatarUploadDirect)
  })
})

describe('ToggleSwitch', () => {
  it('checked=true: aria-checked true, cyan bg, knob translate-x-6; click calls onChange(false)', () => {
    const onChange = vi.fn()
    render(<ToggleSwitch checked onChange={onChange} label="通知" />)
    const btn = screen.getByRole('switch')
    expect(btn).toHaveAttribute('aria-checked', 'true')
    expect(btn).toHaveAttribute('aria-label', '通知')
    expect(btn.className).toContain('bg-cyan-500')
    expect(btn.firstElementChild?.className).toContain('translate-x-6')
    fireEvent.click(btn)
    expect(onChange).toHaveBeenCalledWith(false)
  })

  it('checked=false: aria-checked false, zinc bg, knob translate-x-1; click calls onChange(true)', () => {
    const onChange = vi.fn()
    render(<ToggleSwitch checked={false} onChange={onChange} />)
    const btn = screen.getByRole('switch')
    expect(btn).toHaveAttribute('aria-checked', 'false')
    expect(btn.className).toContain('bg-zinc-300')
    expect(btn.firstElementChild?.className).toContain('translate-x-1')
    fireEvent.click(btn)
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('disabled: button disabled attr, opacity class, click never fires onChange', () => {
    const onChange = vi.fn()
    render(<ToggleSwitch checked onChange={onChange} disabled label="锁定" />)
    const btn = screen.getByRole('switch')
    expect(btn).toBeDisabled()
    expect(btn.className).toContain('opacity-50')
    expect(btn.className).toContain('cursor-not-allowed')
    fireEvent.click(btn)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('controlled: rerender with flipped checked does not self-toggle', () => {
    const onChange = vi.fn()
    const { rerender } = render(<ToggleSwitch checked={false} onChange={onChange} />)
    fireEvent.click(screen.getByRole('switch'))
    // parent did not update prop -> still unchecked visually
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
    rerender(<ToggleSwitch checked onChange={onChange} />)
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  })
})

describe('SectionCard', () => {
  it('renders icon + title in h2 and children in padded body', () => {
    const { container } = render(
      <SectionCard title="个人资料" icon="👤">
        <p>body-content</p>
      </SectionCard>
    )
    const heading = screen.getByRole('heading', { level: 2 })
    expect(heading.textContent).toContain('👤')
    expect(heading.textContent).toContain('个人资料')
    expect(screen.getByText('body-content')).toBeInTheDocument()
    expect(container.querySelector('.p-6')).not.toBeNull()
  })

  it('custom className is appended to outer container', () => {
    const { container } = render(
      <SectionCard title="T" icon="i" className="my-extra">
        x
      </SectionCard>
    )
    expect(container.firstElementChild?.className).toContain('my-extra')
    expect(container.firstElementChild?.className).toContain('rounded-2xl')
  })

  it('default className (omitted) leaves no literal "undefined"', () => {
    const { container } = render(
      <SectionCard title="T" icon="i">
        x
      </SectionCard>
    )
    expect(container.firstElementChild?.className).not.toContain('undefined')
  })
})

describe('AvatarUpload (URL.createObjectURL stubbed at external boundary)', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mock-preview') })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('empty avatar shows ? placeholder and 更换头像 label; input accept=image/*', () => {
    const { container } = render(<AvatarUpload avatar="" onAvatarChange={vi.fn()} />)
    expect(screen.getByText('?')).toBeInTheDocument()
    expect(screen.getByText('更换头像')).toBeInTheDocument()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(input.accept).toBe('image/*')
  })

  it('existing avatar renders next/image with alt 用户头像 instead of placeholder', () => {
    const { container } = render(<AvatarUpload avatar="https://cdn.test/a.png" onAvatarChange={vi.fn()} />)
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toContain('a.png')
    expect(img?.getAttribute('alt')).toBe('用户头像')
    expect(screen.queryByText('?')).toBeNull()
  })

  it('selecting a file calls URL.createObjectURL(file) and onAvatarChange(blob url)', () => {
    const onAvatarChange = vi.fn()
    const { container } = render(<AvatarUpload avatar="" onAvatarChange={onAvatarChange} />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(URL.createObjectURL).toHaveBeenCalledWith(file)
    expect(onAvatarChange).toHaveBeenCalledWith('blob:mock-preview')
  })

  it('change with no file does not call onAvatarChange nor createObjectURL', () => {
    const onAvatarChange = vi.fn()
    const { container } = render(<AvatarUpload avatar="" onAvatarChange={onAvatarChange} />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [] } })
    expect(onAvatarChange).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('hover overlay toggles opacity-100 on mouseEnter and back on mouseLeave', () => {
    const { container } = render(<AvatarUpload avatar="" onAvatarChange={vi.fn()} />)
    const root = container.firstElementChild as HTMLElement
    const overlay = () => root.querySelector('.absolute.inset-0') as HTMLElement
    expect(overlay().className).toContain('opacity-0')
    fireEvent.mouseEnter(root)
    expect(overlay().className).toContain('opacity-100')
    fireEvent.mouseLeave(root)
    expect(overlay().className).toContain('opacity-0')
  })
})
