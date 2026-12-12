'use client'

import { useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { locales, type Locale } from '@/i18n/config'
import { useUserPreferences } from '@/lib/user-preferences'

const languageNames: Partial<Record<Locale, { name: string; flag: string }>> = {
  zh: { name: '中文', flag: '🇨🇳' },
  en: { name: 'English', flag: '🇺🇸' },
  ja: { name: '日本語', flag: '🇯🇵' },
  ko: { name: '한국어', flag: '🇰🇷' },
  fr: { name: 'Français', flag: '🇫🇷' },
  de: { name: 'Deutsch', flag: '🇩🇪' },
}

interface LanguageSwitcherProps {
  className?: string
}

export function LanguageSwitcher({ className = '' }: LanguageSwitcherProps) {
  const currentLocale = useLocale() as Locale
  const { updateLocale } = useUserPreferences()
  const [isOpen, setIsOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const switchLocale = (newLocale: Locale) => {
    // Save preference and navigate
    void updateLocale(newLocale)
    setIsOpen(false)
    buttonRef.current?.focus()
  }

  return (
    <div
      className={`group relative ${className}`}
      onMouseEnter={() => setIsOpen(true)}
      onMouseLeave={() => setIsOpen(false)}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls="language-switcher-menu"
        aria-label={`Switch language, current: ${languageNames[currentLocale]?.name || currentLocale}`}
        onClick={() => setIsOpen(open => !open)}
        onKeyDown={event => {
          if (event.key === 'Escape') setIsOpen(false)
        }}
        className="flex items-center gap-2 rounded-lg bg-zinc-100 px-3 py-2 transition-colors hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:bg-zinc-800 dark:hover:bg-zinc-700"
      >
        <span className="text-lg" aria-hidden="true">
          {languageNames[currentLocale]?.flag}
        </span>
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          {languageNames[currentLocale]?.name}
        </span>
        <svg
          className="h-4 w-4 text-zinc-500"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Dropdown — opened by click/keyboard (state) as well as hover; T946 a11y fix */}
      <div
        id="language-switcher-menu"
        role="menu"
        aria-label="Switch language"
        onKeyDown={event => {
          if (event.key === 'Escape') {
            setIsOpen(false)
            buttonRef.current?.focus()
          }
        }}
        className={`absolute top-full right-0 z-50 mt-2 w-40 rounded-xl border border-zinc-200 bg-white py-2 shadow-xl transition-all duration-200 dark:border-zinc-700 dark:bg-zinc-800 ${
          isOpen ? 'visible opacity-100' : 'invisible opacity-0'
        }`}
      >
        {locales.map(locale => (
          <button
            key={locale}
            type="button"
            role="menuitemradio"
            aria-checked={locale === currentLocale}
            aria-label={languageNames[locale]?.name || locale}
            onClick={() => switchLocale(locale)}
            className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-zinc-100 focus-visible:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:hover:bg-zinc-700 dark:focus-visible:bg-zinc-700 ${
              locale === currentLocale
                ? 'font-medium text-cyan-500'
                : 'text-zinc-700 dark:text-zinc-300'
            }`}
          >
            <span className="text-lg" aria-hidden="true">
              {languageNames[locale]?.flag || locale}
            </span>
            <span className="text-sm">{languageNames[locale]?.name || locale}</span>
            {locale === currentLocale && (
              <svg
                className="ml-auto h-4 w-4"
                fill="currentColor"
                viewBox="0 0 20 20"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                  clipRule="evenodd"
                />
              </svg>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

// 简洁版语言切换器（仅显示图标）
export function LanguageSwitcherCompact({ className = '' }: LanguageSwitcherProps) {
  const currentLocale = useLocale() as Locale
  const { updateLocale } = useUserPreferences()

  const toggleLocale = () => {
    const newLocale = currentLocale === 'zh' ? 'en' : 'zh'
    updateLocale(newLocale)
  }

  return (
    <button
      onClick={toggleLocale}
      className={`flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 transition-colors hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 ${className}`}
      aria-label={`Switch to ${currentLocale === 'zh' ? 'English' : '中文'}`}
      title={currentLocale === 'zh' ? 'Switch to English' : '切换到中文'}
    >
      <span className="text-lg" aria-hidden="true">
        {currentLocale === 'zh' ? '🇺🇸' : '🇨🇳'}
      </span>
    </button>
  )
}
