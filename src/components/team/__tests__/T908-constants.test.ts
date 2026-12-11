import { describe, it, expect } from 'vitest'
import { TEAM_MEMBERS, COLLABORATION_ITEMS, BASE_URL } from '../constants'

describe('BASE_URL', () => {
  it('is the production studio URL', () => {
    expect(BASE_URL).toBe('https://7zi.studio')
  })

  it('parses as a valid https URL with studio host', () => {
    const url = new URL(BASE_URL)
    expect(url.protocol).toBe('https:')
    expect(url.hostname).toBe('7zi.studio')
    expect(url.pathname).toBe('/')
  })

  it('has no trailing path segments or query', () => {
    expect(BASE_URL.endsWith('/')).toBe(false)
    expect(BASE_URL).not.toContain('?')
    expect(BASE_URL).not.toContain('#')
  })
})

describe('TEAM_MEMBERS shape', () => {
  it('contains exactly 11 members', () => {
    expect(TEAM_MEMBERS).toHaveLength(11)
  })

  it('every member has all required fields non-empty', () => {
    for (const m of TEAM_MEMBERS) {
      expect(m.id).toBeGreaterThan(0)
      expect(m.name.length).toBeGreaterThan(0)
      expect(m.role.length).toBeGreaterThan(0)
      expect(m.emoji.length).toBeGreaterThan(0)
      expect(m.color.length).toBeGreaterThan(0)
      expect(m.key.length).toBeGreaterThan(0)
      expect(m.category.length).toBeGreaterThan(0)
      expect(m.status.length).toBeGreaterThan(0)
    }
  })

  it('ids are unique and contiguous 1..11 in order', () => {
    const ids = TEAM_MEMBERS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('keys are unique', () => {
    const keys = TEAM_MEMBERS.map((m) => m.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('names are unique', () => {
    const names = TEAM_MEMBERS.map((m) => m.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('key equals lowercase name for every member', () => {
    for (const m of TEAM_MEMBERS) {
      expect(m.key).toBe(m.name.toLowerCase())
    }
  })

  it('first member is the Expert/Strategy anchor', () => {
    const first = TEAM_MEMBERS[0]
    expect(first?.name).toBe('Expert')
    expect(first?.role).toBe('Strategy')
    expect(first?.status).toBe('online')
    expect(first?.emoji).toBe('🌟')
  })

  it('last member is Media', () => {
    const last = TEAM_MEMBERS[TEAM_MEMBERS.length - 1]
    expect(last?.name).toBe('Media')
    expect(last?.key).toBe('media')
  })

  it('spot-checks known members by key', () => {
    const byKey = new Map(TEAM_MEMBERS.map((m) => [m.key, m]))
    expect(byKey.get('architect')?.category).toBe('tech')
    expect(byKey.get('designer')?.category).toBe('creative')
    expect(byKey.get('sales')?.category).toBe('business')
    expect(byKey.get('executor')?.status).toBe('busy')
    expect(byKey.get('tester')?.status).toBe('idle')
  })

  it('every color is a two-stop tailwind gradient from-* to-*', () => {
    for (const m of TEAM_MEMBERS) {
      expect(m.color.startsWith('from-')).toBe(true)
      expect(m.color).toContain(' to-')
    }
  })

  it('categories are within the known set', () => {
    const allowed = new Set(['strategy', 'tech', 'creative', 'business'])
    for (const m of TEAM_MEMBERS) expect(allowed.has(m.category)).toBe(true)
  })

  it('statuses are within the known set', () => {
    const allowed = new Set(['online', 'working', 'busy', 'idle'])
    for (const m of TEAM_MEMBERS) expect(allowed.has(m.status)).toBe(true)
  })

  it('category counts: strategy 2, tech 4, creative 3, business 2', () => {
    const count = (cat: string): number => TEAM_MEMBERS.filter((m) => m.category === cat).length
    expect(count('strategy')).toBe(2)
    expect(count('tech')).toBe(4)
    expect(count('creative')).toBe(3)
    expect(count('business')).toBe(2)
  })

  it('role groups match source: Strategy 2, Technical 4, Creative 3, Business 2', () => {
    const count = (role: string): number => TEAM_MEMBERS.filter((m) => m.role === role).length
    expect(count('Strategy')).toBe(2)
    expect(count('Technical')).toBe(4)
    expect(count('Creative')).toBe(3)
    expect(count('Business')).toBe(2)
  })

  it('online members are exactly ids 1,2,5,8,10', () => {
    const online = TEAM_MEMBERS.filter((m) => m.status === 'online').map((m) => m.id)
    expect(online).toEqual([1, 2, 5, 8, 10])
  })
})

describe('COLLABORATION_ITEMS', () => {
  it('has exactly the four known keys', () => {
    expect(Object.keys(COLLABORATION_ITEMS).sort()).toEqual([
      'design',
      'promotion',
      'strategy',
      'testing',
    ])
  })

  it('each entry key field equals its record key', () => {
    for (const [recordKey, item] of Object.entries(COLLABORATION_ITEMS)) {
      expect(item.key).toBe(recordKey)
    }
  })

  it('every item has non-empty emoji and gradient color', () => {
    for (const item of Object.values(COLLABORATION_ITEMS)) {
      expect(item.emoji.length).toBeGreaterThan(0)
      expect(item.color.startsWith('from-')).toBe(true)
      expect(item.color).toContain(' to-')
    }
  })

  it('spot-checks emojis per item', () => {
    expect(COLLABORATION_ITEMS.strategy?.emoji).toBe('🎯')
    expect(COLLABORATION_ITEMS.design?.emoji).toBe('🎨')
    expect(COLLABORATION_ITEMS.testing?.emoji).toBe('🧪')
    expect(COLLABORATION_ITEMS.promotion?.emoji).toBe('📈')
  })

  it('design emoji coincides with Designer member emoji (cross-invariant)', () => {
    const designer = TEAM_MEMBERS.find((m) => m.key === 'designer')
    expect(COLLABORATION_ITEMS.design?.emoji).toBe(designer?.emoji)
  })

  it('testing emoji coincides with Tester member emoji (cross-invariant)', () => {
    const tester = TEAM_MEMBERS.find((m) => m.key === 'tester')
    expect(COLLABORATION_ITEMS.testing?.emoji).toBe(tester?.emoji)
  })

  it('no empty-key or placeholder entries', () => {
    for (const item of Object.values(COLLABORATION_ITEMS)) {
      expect(item.key).not.toBe('')
      expect(item.color).not.toContain('undefined')
    }
  })
})

describe('constants invariants', () => {
  it('constants are stable references across imports (same module instance)', async () => {
    const again = await import('../constants')
    expect(again.TEAM_MEMBERS).toBe(TEAM_MEMBERS)
    expect(again.COLLABORATION_ITEMS).toBe(COLLABORATION_ITEMS)
    expect(again.BASE_URL).toBe(BASE_URL)
  })

  it('member emojis are all distinct', () => {
    const emojis = TEAM_MEMBERS.map((m) => m.emoji)
    expect(new Set(emojis).size).toBe(emojis.length)
  })

  it('member gradient colors are all distinct', () => {
    const colors = TEAM_MEMBERS.map((m) => m.color)
    expect(new Set(colors).size).toBe(colors.length)
  })
})
