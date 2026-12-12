/**
 * @fileoverview Tests for getLocalizedSubject (src/lib/emailjs.ts)
 *
 * Gap rationale: existing emailjs tests (src/lib/__tests__/emailjs.test.ts,
 * src/test/lib/emailjs.test.ts) cover isEmailJSConfigured / getSubjectLabel /
 * SUBJECT_MAP, but no test anywhere referenced getLocalizedSubject
 * (verified by rg over *.test.* / *.spec.*). It is a pure function of
 * (subjectKey, locale) with zh fallback for locales absent from SUBJECT_MAP.
 */
import { describe, it, expect } from 'vitest'
import { getLocalizedSubject, SUBJECT_MAP } from '../emailjs'

describe('getLocalizedSubject', () => {
  it('returns zh labels by default and explicitly', () => {
    expect(getLocalizedSubject('project')).toBe('项目咨询')
    expect(getLocalizedSubject('cooperation', 'zh')).toBe('商务合作')
    expect(getLocalizedSubject('support', 'zh')).toBe('技术支持')
    expect(getLocalizedSubject('careers', 'zh')).toBe('加入我们')
    expect(getLocalizedSubject('other', 'zh')).toBe('其他')
  })

  it('returns en labels for en locale', () => {
    expect(getLocalizedSubject('project', 'en')).toBe('Project Inquiry')
    expect(getLocalizedSubject('cooperation', 'en')).toBe('Business Cooperation')
    expect(getLocalizedSubject('support', 'en')).toBe('Technical Support')
    expect(getLocalizedSubject('careers', 'en')).toBe('Join Us')
    expect(getLocalizedSubject('other', 'en')).toBe('Other')
  })

  it('falls back to zh map for locales absent from SUBJECT_MAP (ja/ko/...)', () => {
    // SUBJECT_MAP is Partial<Record<Locale, ...>> with only zh/en keys.
    expect(getLocalizedSubject('project', 'ja')).toBe('项目咨询')
    expect(getLocalizedSubject('support', 'ko')).toBe('技术支持')
    expect(getLocalizedSubject('other', 'de')).toBe('其他')
  })

  it('returns the raw key for unknown subject keys in any locale', () => {
    expect(getLocalizedSubject('unknown-key')).toBe('unknown-key')
    expect(getLocalizedSubject('unknown-key', 'en')).toBe('unknown-key')
    expect(getLocalizedSubject('custom 主题', 'ja')).toBe('custom 主题')
  })

  it('returns empty string for empty subject key', () => {
    expect(getLocalizedSubject('')).toBe('')
    expect(getLocalizedSubject('', 'en')).toBe('')
  })

  it('is case-sensitive: PROJECT is not a known key', () => {
    expect(getLocalizedSubject('PROJECT', 'en')).toBe('PROJECT')
    expect(getLocalizedSubject('Project', 'zh')).toBe('Project')
  })

  it('does not mutate SUBJECT_MAP', () => {
    const snapshot = JSON.parse(JSON.stringify(SUBJECT_MAP)) as unknown
    getLocalizedSubject('project', 'en')
    getLocalizedSubject('nope', 'ja')
    expect(JSON.parse(JSON.stringify(SUBJECT_MAP)) as unknown).toEqual(snapshot)
  })

  it('agrees with SUBJECT_MAP entries for every known key/locale', () => {
    for (const locale of ['zh', 'en'] as const) {
      const map = SUBJECT_MAP[locale]
      expect(map).toBeDefined()
      for (const [key, label] of Object.entries(map ?? {})) {
        expect(getLocalizedSubject(key, locale)).toBe(label)
      }
    }
  })
})
