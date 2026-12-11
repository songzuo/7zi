/**
 * 将应用 locale 映射为 `<html lang>` 属性值（T632）。
 *
 * 应用 locale 定义见 `@/i18n/config`（zh/en/ja/ko/es/fr/de）。
 * BCP 47 形式：zh → "zh-CN"，其余语言码本身即合法 lang（如 "en"、"ja"）。
 * 无法确定 / 不在白名单时回退到默认 locale（zh → "zh-CN"），与历史行为一致。
 */

import { defaultLocale, locales, type Locale } from '@/i18n/config'

const LANG_BY_LOCALE: Record<Locale, string> = {
  zh: 'zh-CN',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  es: 'es',
  fr: 'fr',
  de: 'de',
}

/** 判断任意字符串是否为应用支持的 locale。 */
export function isLocale(value: string | null | undefined): value is Locale {
  return !!value && (locales as readonly string[]).includes(value)
}

/** locale → `<html lang>` 值。 */
export function localeToHtmlLang(locale: string | null | undefined): string {
  const normalized = isLocale(locale) ? locale : defaultLocale
  return LANG_BY_LOCALE[normalized]
}
