import { describe, expect, it } from 'vitest'
import { createTranslator } from 'use-intl/core'
import de from './messages/de.json'
import en from './messages/en.json'
import es from './messages/es.json'
import fr from './messages/fr.json'
import ja from './messages/ja.json'
import ko from './messages/ko.json'
import zh from './messages/zh.json'

const catalogs = { de, en, es, fr, ja, ko, zh } as const
const languages = Object.keys(catalogs) as Array<keyof typeof catalogs>

const dashboardKeys = [
  'titleShort',
  'autoRefresh',
  'updated',
  'refresh',
  'stats',
  'quickActions',
  'recentActivity',
  'members',
  'working',
  'busy',
  'idle',
  'offline',
  'footer',
] as const

describe('R196-F shipped i18n catalogs', () => {
  it('resolves every nav-reachable dashboard label in all seven locales', () => {
    for (const locale of languages) {
      const t = createTranslator({ locale, messages: catalogs[locale], namespace: 'dashboard' })
      for (const key of dashboardKeys) {
        const value = t(key)
        expect(value, `${locale}.dashboard.${key}`).not.toBe(`dashboard.${key}`)
        expect(value.trim(), `${locale}.dashboard.${key}`).not.toBe('')
      }
    }
  })

  it('keeps the documented common.siteName hook example backed by every catalog', () => {
    for (const locale of languages) {
      const t = createTranslator({ locale, messages: catalogs[locale], namespace: 'common' })
      expect(t('siteName'), `${locale}.common.siteName`).not.toBe('common.siteName')
    }
  })
})
