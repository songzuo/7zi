/**
 * T860 — CategoryFilter + CategoryFilterWrapper
 *   src/app/[locale]/portfolio/components/CategoryFilter.tsx
 *   src/app/[locale]/portfolio/components/CategoryFilterWrapper.tsx
 *
 * Full source read before writing (49 + 48 lines):
 *
 * CategoryFilter ('use client', default export = memo(CategoryFilter)):
 *   props: { activeCategory: ProjectCategory | 'all', labels: {all,website,app,ai,design} }
 *   - CATEGORIES const array of 5 entries: all/website/app/ai/design (labelKey === key).
 *   - href = key === 'all' ? '/portfolio' : `/portfolio?category=${key}`
 *   - className base: rounded-full px-5 py-2.5 text-sm font-medium transition-all duration-300
 *     active   (activeCategory === key): bg-gradient-to-r from-cyan-500 to-purple-600 text-white
 *               shadow-lg shadow-cyan-500/25
 *     inactive: border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100
 *               dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700
 *   - label text = labels[labelKey] (no fallback)
 *   - container div: flex flex-wrap justify-center gap-3
 *
 * CategoryFilterWrapper ('use client', named export, NOT memo):
 *   props: { locale: string, activeCategory: string, onCategoryChange?: (category:string)=>void }
 *   - labels built by useMemo([locale]); locale === 'zh' ? zh : en (STRICT ===, so 'zh-CN' is EN).
 *     all/website/app/ai/design => 全部/网站/应用/AI/设计  |  All/Website/App/AI/Design
 *   - useTransition -> [isPending, startTransition]
 *   - _handleCategoryChange is defined but NEVER wired to any DOM node nor passed to
 *     CategoryFilter => onCategoryChange can never fire, isPending can never become true.
 *     Locked as a source quirk (source NOT modified).
 *   - outer div className = isPending ? 'opacity-50 transition-opacity' : ''
 *   - <CategoryFilter activeCategory={activeCategory as ...} labels={labels} />
 *
 * Stubs ONLY:
 *   - '@/i18n/routing' Link (recording fake) — CategoryFilter half (top-level vi.mock).
 *   - './CategoryFilter' (recording fake)    — CategoryFilterWrapper half (vi.doMock + dynamic
 *     import, so the real CategoryFilter module is untouched for the upper half).
 * Both components' own logic (useMemo / useTransition / memo / className logic) runs REAL.
 * No timers, no sleeps, no probe/temp files.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const { linkCalls } = vi.hoisted(() => ({ linkCalls: [] as any[] }))

vi.mock('@/i18n/routing', () => ({
  Link: (props: any) => {
    linkCalls.push({ ...props })
    const { href, children, className, ...rest } = props
    return (
      <a href={typeof href === 'string' ? href : JSON.stringify(href)} className={className} {...rest}>
        {children}
      </a>
    )
  },
}))

import CategoryFilter from '../CategoryFilter'

/* ------------------------------------------------------------------ */
/* Shared fixtures                                                     */
/* ------------------------------------------------------------------ */

const EN_LABELS = {
  all: 'All',
  website: 'Website',
  app: 'App',
  ai: 'AI',
  design: 'Design',
}

const ZH_LABELS = {
  all: '全部',
  website: '网站',
  app: '应用',
  ai: 'AI',
  design: '设计',
}

const CATEGORY_KEYS = ['all', 'website', 'app', 'ai', 'design'] as const

const ACTIVE_CLASSES = [
  'bg-gradient-to-r',
  'from-cyan-500',
  'to-purple-600',
  'text-white',
  'shadow-lg',
  'shadow-cyan-500/25',
]

const INACTIVE_CLASSES = [
  'border',
  'border-zinc-200',
  'bg-white',
  'text-zinc-600',
  'hover:bg-zinc-100',
  'dark:border-zinc-700',
  'dark:bg-zinc-800',
  'dark:text-zinc-400',
  'dark:hover:bg-zinc-700',
]

const BASE_CLASSES = [
  'rounded-full',
  'px-5',
  'py-2.5',
  'text-sm',
  'font-medium',
  'transition-all',
  'duration-300',
]

beforeEach(() => {
  cleanup()
  linkCalls.length = 0
})

/* ================================================================== */
/* PART 1 — CategoryFilter (real component, only @/i18n/routing stub) */
/* ================================================================== */

describe('T860 CategoryFilter — href shape per category', () => {
  it('renders exactly 5 links (one per CATEGORIES entry)', () => {
    render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    expect(linkCalls).toHaveLength(5)
    expect(document.querySelectorAll('a')).toHaveLength(5)
  })

  it.each([
    ['all', '/portfolio'],
    ['website', '/portfolio?category=website'],
    ['app', '/portfolio?category=app'],
    ['ai', '/portfolio?category=ai'],
    ['design', '/portfolio?category=design'],
  ] as const)('key "%s": href === "%s"', (key, href) => {
    render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    const call = linkCalls.find((c) => c.href === href)
    expect(call).toBeTruthy()
    expect(call!.href).toBe(href)
  })

  it('"all" href has NO query string; the other four carry ?category=<key> verbatim', () => {
    render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    const hrefs = linkCalls.map((c) => c.href)
    expect(hrefs).toEqual([
      '/portfolio',
      '/portfolio?category=website',
      '/portfolio?category=app',
      '/portfolio?category=ai',
      '/portfolio?category=design',
    ])
    expect(
      hrefs.filter((h) => h.includes('?')).every((h) => h.startsWith('/portfolio?category='))
    ).toBe(true)
  })

  it('href order matches CATEGORIES declaration order', () => {
    render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    expect(linkCalls.map((c) => c.children)).toEqual(['All', 'Website', 'App', 'AI', 'Design'])
  })
})

describe('T860 CategoryFilter — label text mapping (labels[labelKey])', () => {
  it.each([
    ['all', 'All'],
    ['website', 'Website'],
    ['app', 'App'],
    ['ai', 'AI'],
    ['design', 'Design'],
  ] as const)('labels.%s renders text "%s" on its own link', (labelKey, text) => {
    render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    expect(screen.getByText(text)).toBeTruthy()
    const el = screen.getByText(text).closest('a') as HTMLAnchorElement
    const call = linkCalls.find((c) => c.children === text)
    expect(el.getAttribute('href')).toBe(call!.href)
    expect(el.textContent).toBe(text)
    expect(labelKey).toBeTruthy()
  })

  it('label text comes from labels[labelKey], not a hardcoded map (custom labels win)', () => {
    const custom = { all: 'ZZZ', website: 'WWW', app: 'AAA', ai: 'III', design: 'DDD' }
    render(<CategoryFilter activeCategory="all" labels={custom} />)
    expect(screen.queryByText('All')).toBeNull()
    for (const t of ['ZZZ', 'WWW', 'AAA', 'III', 'DDD']) expect(screen.getByText(t)).toBeTruthy()
  })

  it('labels key set is exactly {all,website,app,ai,design} — mapping is complete (guards enum drift)', () => {
    expect(Object.keys(EN_LABELS).sort()).toEqual(['ai', 'all', 'app', 'design', 'website'])
    expect(Object.keys(ZH_LABELS).sort()).toEqual(['ai', 'all', 'app', 'design', 'website'])
    expect(Object.keys(EN_LABELS).sort()).toEqual([...CATEGORY_KEYS].sort())
  })

  it('every rendered link carries exactly one label and all 5 labels appear once', () => {
    render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    for (const t of ['All', 'Website', 'App', 'AI', 'Design']) {
      expect(screen.getAllByText(t)).toHaveLength(1)
    }
  })

  it('empty-string label renders an empty anchor (no fallback text)', () => {
    render(<CategoryFilter activeCategory="all" labels={{ ...EN_LABELS, all: '' }} />)
    const anchors = Array.from(document.querySelectorAll('a'))
    expect(anchors[0].textContent).toBe('')
    expect(screen.queryByText('All')).toBeNull()
  })
})

describe('T860 CategoryFilter — active / inactive styling', () => {
  it.each(CATEGORY_KEYS)('activeCategory="%s": that link has the gradient active classes', (key) => {
    render(<CategoryFilter activeCategory={key} labels={EN_LABELS} />)
    const idx = CATEGORY_KEYS.indexOf(key)
    const call = linkCalls[idx]
    for (const cls of ACTIVE_CLASSES) expect(call.className).toContain(cls)
    for (const cls of INACTIVE_CLASSES) expect(call.className).not.toContain(cls)
  })

  it.each(CATEGORY_KEYS)(
    'activeCategory="%s": the other four links have the bordered inactive classes',
    (key) => {
      render(<CategoryFilter activeCategory={key} labels={EN_LABELS} />)
      const idx = CATEGORY_KEYS.indexOf(key)
      linkCalls.forEach((call, i) => {
        if (i === idx) return
        for (const cls of INACTIVE_CLASSES) expect(call.className).toContain(cls)
        expect(call.className).not.toContain('bg-gradient-to-r')
        expect(call.className).not.toContain('from-cyan-500')
      })
    }
  )

  it.each(CATEGORY_KEYS)('activeCategory="%s": exactly one active item is rendered', (key) => {
    const { container } = render(<CategoryFilter activeCategory={key} labels={EN_LABELS} />)
    const anchors = Array.from(container.querySelectorAll('a'))
    const active = anchors.filter((a) => (a.className || '').includes('bg-gradient-to-r'))
    expect(active).toHaveLength(1)
    expect(active[0].getAttribute('href')).toBe(
      key === 'all' ? '/portfolio' : `/portfolio?category=${key}`
    )
  })

  it.each(CATEGORY_KEYS)('activeCategory="%s": the active link keeps the shared base classes', (key) => {
    render(<CategoryFilter activeCategory={key} labels={EN_LABELS} />)
    const idx = CATEGORY_KEYS.indexOf(key)
    for (const cls of BASE_CLASSES) expect(linkCalls[idx].className).toContain(cls)
  })

  it('all 5 links always carry the shared base classes', () => {
    render(<CategoryFilter activeCategory="ai" labels={EN_LABELS} />)
    linkCalls.forEach((call) => {
      for (const cls of BASE_CLASSES) expect(call.className).toContain(cls)
    })
  })

  it('unknown activeCategory (cast): NO link is active, all five are inactive-styled (locked quirk)', () => {
    const { container } = render(<CategoryFilter activeCategory={'iot' as never} labels={EN_LABELS} />)
    const anchors = Array.from(container.querySelectorAll('a'))
    expect(anchors).toHaveLength(5)
    expect(anchors.filter((a) => (a.className || '').includes('bg-gradient-to-r'))).toHaveLength(0)
    linkCalls.forEach((call) => {
      for (const cls of INACTIVE_CLASSES) expect(call.className).toContain(cls)
    })
  })

  it('container div carries flex flex-wrap justify-center gap-3', () => {
    const { container } = render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    const root = container.firstElementChild as HTMLElement
    expect(root.tagName).toBe('DIV')
    expect(root.className).toContain('flex')
    expect(root.className).toContain('flex-wrap')
    expect(root.className).toContain('justify-center')
    expect(root.className).toContain('gap-3')
    expect(root.querySelectorAll('a')).toHaveLength(5)
  })

  it('active class list and inactive class list are mutually exclusive on every link', () => {
    render(<CategoryFilter activeCategory="website" labels={EN_LABELS} />)
    linkCalls.forEach((call) => {
      const hasActive = ACTIVE_CLASSES.some((c) => call.className.includes(c))
      const hasInactive = INACTIVE_CLASSES.some((c) => call.className.includes(c))
      expect(hasActive).not.toBe(hasInactive)
    })
  })
})

describe('T860 CategoryFilter — memo behaviour and rerender', () => {
  it('same props => memo hit => links are NOT re-rendered', () => {
    const { rerender } = render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    const before = linkCalls.length
    rerender(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    rerender(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    expect(linkCalls.length).toBe(before)
  })

  it('new labels object (same values) => memo shallow-compare misses => re-render', () => {
    const { rerender } = render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    const before = linkCalls.length
    rerender(<CategoryFilter activeCategory="all" labels={{ ...EN_LABELS }} />)
    expect(linkCalls.length).toBeGreaterThan(before)
  })

  it('activeCategory change re-renders and moves the gradient to the new key', () => {
    const { rerender, container } = render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    rerender(<CategoryFilter activeCategory="design" labels={EN_LABELS} />)
    const anchors = Array.from(container.querySelectorAll('a'))
    const active = anchors.filter((a) => (a.className || '').includes('bg-gradient-to-r'))
    expect(active).toHaveLength(1)
    expect(active[0].getAttribute('href')).toBe('/portfolio?category=design')
  })

  it('labels change updates the rendered text', () => {
    const { rerender } = render(<CategoryFilter activeCategory="all" labels={EN_LABELS} />)
    rerender(<CategoryFilter activeCategory="all" labels={ZH_LABELS} />)
    expect(screen.getByText('全部')).toBeTruthy()
    expect(screen.queryByText('All')).toBeNull()
  })
})

/* ================================================================== */
/* PART 2 — CategoryFilterWrapper (stubbed ./CategoryFilter)           */
/* ================================================================== */

const { filterStubCalls } = vi.hoisted(() => ({ filterStubCalls: [] as any[] }))

interface WrapperProps {
  locale: string
  activeCategory: string
  onCategoryChange?: (category: string) => void
}

/**
 * Loads a FRESH instance of CategoryFilterWrapper whose './CategoryFilter' dependency is
 * replaced by a recording stub. The real CategoryFilter module (used by PART 1) is untouched
 * because vi.doMock only affects the dynamic import performed here.
 */
async function loadWrapper(): Promise<(props: WrapperProps) => React.JSX.Element> {
  vi.doMock('../CategoryFilter', () => ({
    default: (p: any) => {
      filterStubCalls.push({ ...p })
      return (
        <div
          data-testid="stub-category-filter"
          data-active={p.activeCategory}
          data-labels={JSON.stringify(p.labels)}
        />
      )
    },
  }))
  const mod = await import('../CategoryFilterWrapper')
  return mod.CategoryFilterWrapper as unknown as (props: WrapperProps) => React.JSX.Element
}

beforeEach(() => {
  filterStubCalls.length = 0
})

describe('T860 CategoryFilterWrapper — locale driven labels (strict === "zh")', () => {
  it('locale "zh": five Chinese labels passed down verbatim', async () => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="zh" activeCategory="all" />)
    expect(filterStubCalls).toHaveLength(1)
    expect(filterStubCalls[0].labels).toEqual(ZH_LABELS)
  })

  it.each([
    ['all', '全部'],
    ['website', '网站'],
    ['app', '应用'],
    ['ai', 'AI'],
    ['design', '设计'],
  ] as const)('locale "zh": labels.%s === "%s"', async (key, text) => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="zh" activeCategory="all" />)
    expect(filterStubCalls[0].labels[key]).toBe(text)
  })

  it('locale "en": five English labels passed down verbatim', async () => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="all" />)
    expect(filterStubCalls).toHaveLength(1)
    expect(filterStubCalls[0].labels).toEqual(EN_LABELS)
  })

  it.each([
    ['all', 'All'],
    ['website', 'Website'],
    ['app', 'App'],
    ['ai', 'AI'],
    ['design', 'Design'],
  ] as const)('locale "en": labels.%s === "%s"', async (key, text) => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="all" />)
    expect(filterStubCalls[0].labels[key]).toBe(text)
  })

  it.each(['fr', 'zh-CN', 'zh-TW', '', 'EN', 'Zh'])(
    'locale "%s" (not strictly "zh"): falls back to English labels (locked strict ===)',
    async (locale) => {
      const Wrapper = await loadWrapper()
      render(<Wrapper locale={locale} activeCategory="all" />)
      expect(filterStubCalls[0].labels).toEqual(EN_LABELS)
    }
  )

  it('labels.ai is "AI" in both locales (identical value — locale independent)', async () => {
    const WrapperZh = await loadWrapper()
    render(<WrapperZh locale="zh" activeCategory="all" />)
    expect(filterStubCalls[0].labels.ai).toBe('AI')
    const WrapperEn = await loadWrapper()
    render(<WrapperEn locale="en" activeCategory="all" />)
    expect(filterStubCalls[1].labels.ai).toBe('AI')
  })

  it('useMemo: same locale across re-renders keeps the SAME labels object reference', async () => {
    const Wrapper = await loadWrapper()
    const { rerender } = render(<Wrapper locale="zh" activeCategory="all" />)
    rerender(<Wrapper locale="zh" activeCategory="all" />)
    expect(filterStubCalls).toHaveLength(2)
    expect(filterStubCalls[0].labels).toBe(filterStubCalls[1].labels)
  })

  it('useMemo: changing locale produces a NEW labels object with English values', async () => {
    const Wrapper = await loadWrapper()
    const { rerender } = render(<Wrapper locale="zh" activeCategory="all" />)
    rerender(<Wrapper locale="en" activeCategory="all" />)
    expect(filterStubCalls).toHaveLength(2)
    expect(filterStubCalls[0].labels).not.toBe(filterStubCalls[1].labels)
    expect(filterStubCalls[1].labels).toEqual(EN_LABELS)
  })
})

describe('T860 CategoryFilterWrapper — activeCategory passthrough', () => {
  it.each(['all', 'website', 'app', 'ai', 'design'])(
    'activeCategory "%s" is forwarded verbatim to CategoryFilter',
    async (active) => {
      const Wrapper = await loadWrapper()
      render(<Wrapper locale="en" activeCategory={active} />)
      expect(filterStubCalls[0].activeCategory).toBe(active)
    }
  )

  it('unknown activeCategory (cast): forwarded verbatim, no validation/normalisation', async () => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="iot" />)
    expect(filterStubCalls[0].activeCategory).toBe('iot')
  })

  it('empty-string activeCategory is forwarded verbatim', async () => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="" />)
    expect(filterStubCalls[0].activeCategory).toBe('')
  })

  it('exactly one CategoryFilter instance is rendered', async () => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="all" />)
    expect(screen.getAllByTestId('stub-category-filter')).toHaveLength(1)
  })
})

describe('T860 CategoryFilterWrapper — callback surface (locked dead-code quirk)', () => {
  it('onCategoryChange is NOT forwarded to CategoryFilter (only activeCategory + labels)', async () => {
    const cb = vi.fn()
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="all" onCategoryChange={cb} />)
    expect(Object.keys(filterStubCalls[0]).sort()).toEqual(['activeCategory', 'labels'])
    expect((filterStubCalls[0] as any).onCategoryChange).toBeUndefined()
  })

  it('with onCategoryChange: rendering does not invoke the callback', async () => {
    const cb = vi.fn()
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="all" onCategoryChange={cb} />)
    expect(cb).not.toHaveBeenCalled()
  })

  it('without onCategoryChange: rendering does not throw', async () => {
    const Wrapper = await loadWrapper()
    render(<Wrapper locale="en" activeCategory="all" />)
    expect(screen.getAllByTestId('stub-category-filter')).toHaveLength(1)
  })

  it('without onCategoryChange: clicking the rendered subtree does not throw', async () => {
    const Wrapper = await loadWrapper()
    const { container } = render(<Wrapper locale="en" activeCategory="all" />)
    const stub = container.querySelector('[data-testid="stub-category-filter"]') as HTMLElement
    expect(() => stub.click()).not.toThrow()
  })
})

describe('T860 CategoryFilterWrapper — outer div / isPending surface', () => {
  it('outer div className is empty string when not pending (isPending === false)', async () => {
    const Wrapper = await loadWrapper()
    const { container } = render(<Wrapper locale="en" activeCategory="all" />)
    const outer = container.firstElementChild as HTMLElement
    expect(outer.tagName).toBe('DIV')
    expect(outer.className).toBe('')
    expect(outer.className).not.toContain('opacity-50')
  })

  it('outer div never reaches the pending classes because no transition is ever started', async () => {
    const Wrapper = await loadWrapper()
    const { container } = render(<Wrapper locale="en" activeCategory="all" />)
    const outer = container.firstElementChild as HTMLElement
    expect(outer.className).not.toContain('transition-opacity')
  })

  it('outer div wraps exactly one CategoryFilter stub', async () => {
    const Wrapper = await loadWrapper()
    const { container } = render(<Wrapper locale="en" activeCategory="all" />)
    const outer = container.firstElementChild as HTMLElement
    expect(outer.querySelectorAll('[data-testid="stub-category-filter"]')).toHaveLength(1)
  })
})
