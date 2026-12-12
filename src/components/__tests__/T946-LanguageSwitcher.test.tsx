import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { LanguageSwitcher, LanguageSwitcherCompact } from '../LanguageSwitcher'
import { locales } from '@/i18n/config'

let mockLocale = 'zh' as string
const mockUpdateLocale = vi.fn().mockResolvedValue(undefined)

vi.mock('next-intl', () => ({
  useLocale: () => mockLocale,
}))

vi.mock('@/lib/user-preferences', () => ({
  useUserPreferences: () => ({ updateLocale: mockUpdateLocale }),
}))

const trigger = () => screen.getByRole('button', { name: /Switch language/ })
const menu = () => document.getElementById('language-switcher-menu')!

describe('T946 LanguageSwitcher a11y + interaction', () => {
  beforeEach(() => {
    mockLocale = 'zh'
    mockUpdateLocale.mockClear()
  })

  it('trigger exposes menu semantics and starts collapsed', () => {
    render(<LanguageSwitcher />)
    const btn = trigger()
    expect(btn).toHaveAttribute('aria-haspopup', 'menu')
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    expect(btn).toHaveAttribute('aria-controls', 'language-switcher-menu')
    expect(btn).toHaveAttribute('aria-label', 'Switch language, current: 中文')
    expect(menu()).toHaveAttribute('role', 'menu')
    expect(menu().className).toContain('invisible')
  })

  it('click opens (keyboard-reachable path, not hover-only) and click again closes', () => {
    render(<LanguageSwitcher />)
    fireEvent.click(trigger())
    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    expect(menu().className).toContain('visible')
    expect(menu().className).not.toContain('invisible')
    fireEvent.click(trigger())
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    expect(menu().className).toContain('invisible')
  })

  it('hover still opens/closes for mouse users (no UI regression)', () => {
    render(<LanguageSwitcher />)
    const wrapper = menu().parentElement!
    fireEvent.mouseEnter(wrapper)
    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.mouseLeave(wrapper)
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
  })

  it('renders one menuitemradio per locale, current checked, others unchecked', () => {
    render(<LanguageSwitcher />)
    const items = screen.getAllByRole('menuitemradio')
    expect(items).toHaveLength(locales.length)
    const zh = screen.getByRole('menuitemradio', { name: '中文' })
    expect(zh).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute(
      'aria-checked',
      'false'
    )
    // unknown locale falls back to code label (none in list, 'es' has no name entry)
    expect(screen.getByRole('menuitemradio', { name: 'es' })).toBeInTheDocument()
  })

  it('selecting a locale calls updateLocale, closes and refocuses trigger', () => {
    render(<LanguageSwitcher />)
    fireEvent.click(trigger())
    fireEvent.click(screen.getByRole('menuitemradio', { name: '日本語' }))
    expect(mockUpdateLocale).toHaveBeenCalledWith('ja')
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(trigger())
  })

  it('Escape inside open menu closes and refocuses trigger', () => {
    render(<LanguageSwitcher />)
    fireEvent.click(trigger())
    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(menu(), { key: 'Escape' })
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(trigger())
  })

  it('decorative flag/check icons are aria-hidden', () => {
    render(<LanguageSwitcher />)
    fireEvent.click(trigger())
    const hidden = document.querySelectorAll('[aria-hidden="true"]')
    expect(hidden.length).toBeGreaterThan(0)
  })

  it('reflects non-zh current locale + checked state', () => {
    mockLocale = 'en'
    render(<LanguageSwitcher />)
    expect(trigger()).toHaveAttribute('aria-label', 'Switch language, current: English')
    expect(screen.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
  })
})

describe('T946 LanguageSwitcherCompact', () => {
  beforeEach(() => {
    mockLocale = 'zh'
    mockUpdateLocale.mockClear()
  })

  it('zh -> en toggle with aria-label naming the target', () => {
    render(<LanguageSwitcherCompact />)
    const btn = screen.getByRole('button', { name: 'Switch to English' })
    fireEvent.click(btn)
    expect(mockUpdateLocale).toHaveBeenCalledWith('en')
  })

  it('en -> zh toggle with aria-label naming the target', () => {
    mockLocale = 'en'
    render(<LanguageSwitcherCompact />)
    const btn = screen.getByRole('button', { name: 'Switch to 中文' })
    fireEvent.click(btn)
    expect(mockUpdateLocale).toHaveBeenCalledWith('zh')
  })

  it('flag glyph is aria-hidden so it does not pollute the accessible name', () => {
    render(<LanguageSwitcherCompact />)
    const btn = screen.getByRole('button', { name: 'Switch to English' })
    expect(btn.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })
})
