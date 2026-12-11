/**
 * T632: locale → <html lang> 纯函数测试（lang 输出的判定逻辑）
 */
import { describe, it, expect } from 'vitest'
import { localeToHtmlLang, isLocale } from '@/lib/i18n/html-lang'

describe('localeToHtmlLang（T632）', () => {
  it('zh 输出 zh-CN', () => {
    expect(localeToHtmlLang('zh')).toBe('zh-CN')
  })

  it('en 输出 en', () => {
    expect(localeToHtmlLang('en')).toBe('en')
  })

  it('其余支持 locale 输出自身语言码', () => {
    expect(localeToHtmlLang('ja')).toBe('ja')
    expect(localeToHtmlLang('ko')).toBe('ko')
    expect(localeToHtmlLang('fr')).toBe('fr')
  })

  it('未知 / 空值回退到默认 zh-CN', () => {
    expect(localeToHtmlLang(null)).toBe('zh-CN')
    expect(localeToHtmlLang(undefined)).toBe('zh-CN')
    expect(localeToHtmlLang('')).toBe('zh-CN')
    expect(localeToHtmlLang('xx')).toBe('zh-CN')
  })

  it('isLocale 只认白名单', () => {
    expect(isLocale('en')).toBe(true)
    expect(isLocale('xx')).toBe(false)
    expect(isLocale(null)).toBe(false)
  })
})
