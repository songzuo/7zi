/**
 * T857 — ProjectCard (src/app/[locale]/portfolio/components/ProjectCard.tsx)
 *
 * Full source read before writing (88-line component + ../data types):
 * - 'use client', default export = memo(ProjectCard), props { project, locale, labels? }
 * - title/description pick Zh only when locale === 'zh' (strict), else en fields.
 * - Link href = `/portfolio/${project.slug}` (unicorn: no locale prefix in caller string).
 * - Image: src=thumbnail, alt=title(chosen locale), fill, sizes fixed string, object-cover class.
 * - Category badge: text category.toUpperCase(); gradient class from categoryColors record:
 *     website: from-blue-500 to-cyan-500 | app: from-purple-500 to-pink-500
 *     ai: from-green-500 to-emerald-500  | design: from-orange-500 to-red-500
 *   Unknown category would yield "undefined" in className (no fallback) — locked via cast test.
 * - ViewDetails overlay: labels?.viewDetails || 'View Details' (empty string also falls back).
 * - TechStack: slice(0,3) chips; if length>3 a "+<len-3>" chip. Exactly 3 => no +chip; 0 => none.
 * - Fields NOT rendered in card: id, images, client, duration, year, highlights*, links.
 * - React escapes text: <script> in title renders as text, no element created.
 *
 * Stubs ONLY: next/image and @/i18n/routing Link (recording fakes). Component logic real.
 * No timers/sleeps. memo behaviour observed via rerender (same object ref vs new object).
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import type { Project, ProjectCategory } from '../../data'
import { projects } from '../../data'

const imageCalls: any[] = []
const linkCalls: any[] = []

vi.mock('next/image', () => ({
  default: (props: any) => {
    imageCalls.push({ ...props })
    const { fill, sizes, src, alt, className, ...rest } = props
    return (
      <img
        data-testid="stub-image"
        data-src={src}
        data-fill={fill ? 'true' : undefined}
        data-sizes={sizes}
        alt={alt}
        className={className}
        {...rest}
      />
    )
  },
}))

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

import ProjectCard from '../ProjectCard'

function makeProject(over: Partial<Project> = {}): Project {
  return {
    id: '42',
    slug: 'my-project',
    title: 'English Title',
    titleZh: '中文标题',
    description: 'English description.',
    descriptionZh: '中文描述。',
    category: 'website',
    thumbnail: '/images/portfolio/my.jpg',
    images: ['/images/portfolio/my-1.jpg'],
    techStack: ['Next.js', 'TypeScript'],
    duration: '3 months',
    year: '2024',
    highlights: ['Highlight A'],
    highlightsZh: ['亮点甲'],
    links: { live: 'https://example.com/live' },
    ...over,
  }
}

const CATEGORIES: { category: ProjectCategory; gradient: string; badge: string }[] = [
  { category: 'website', gradient: 'from-blue-500 to-cyan-500', badge: 'WEBSITE' },
  { category: 'app', gradient: 'from-purple-500 to-pink-500', badge: 'APP' },
  { category: 'ai', gradient: 'from-green-500 to-emerald-500', badge: 'AI' },
  { category: 'design', gradient: 'from-orange-500 to-red-500', badge: 'DESIGN' },
]

beforeEach(() => {
  cleanup()
  imageCalls.length = 0
  linkCalls.length = 0
})

describe('T857 ProjectCard — category parameterisation (all ProjectCategory values)', () => {
  it.each(CATEGORIES)('category=$category: badge text $badge + gradient "$gradient"', ({ category, gradient, badge }) => {
    render(<ProjectCard project={makeProject({ category })} locale="en" />)
    const badgeEl = screen.getByText(badge)
    expect(badgeEl.className).toContain('bg-gradient-to-r')
    expect(badgeEl.className).toContain(gradient)
    expect(badgeEl.className).toContain('text-white')
    expect(badgeEl.className).toContain('rounded-full')
  })

  it.each(CATEGORIES)('category=$category: badge has responsive padding classes', ({ category }) => {
    render(<ProjectCard project={makeProject({ category })} locale="en" />)
    const badgeEl = screen.getByText(category.toUpperCase())
    expect(badgeEl.className).toContain('px-2.5')
    expect(badgeEl.className).toContain('sm:px-3')
    expect(badgeEl.className).toContain('py-1')
    expect(badgeEl.className).toContain('text-xs')
  })

  it('data.ts categories are exactly the 4 covered values (guards enum drift)', () => {
    const fromData = [...new Set(projects.map((p) => p.category))].sort()
    expect(fromData).toEqual(['ai', 'app', 'design', 'website'])
    expect(CATEGORIES.map((c) => c.category).sort()).toEqual(fromData)
  })

  it('unknown category (cast): badge text upper-cased but gradient class is literally "undefined" (no fallback — locked quirk)', () => {
    render(<ProjectCard project={makeProject({ category: 'iot' as ProjectCategory })} locale="en" />)
    const badgeEl = screen.getByText('IOT')
    expect(badgeEl.className).toContain('undefined')
    expect(badgeEl.className).not.toContain('from-blue-500')
  })
})

describe('T857 ProjectCard — locale selection (strict === "zh")', () => {
  it('locale zh: renders titleZh and descriptionZh', () => {
    render(<ProjectCard project={makeProject()} locale="zh" />)
    expect(screen.getByText('中文标题')).toBeTruthy()
    expect(screen.getByText('中文描述。')).toBeTruthy()
    expect(screen.queryByText('English Title')).toBeNull()
    expect(screen.queryByText('English description.')).toBeNull()
  })

  it('locale en: renders English title/description', () => {
    render(<ProjectCard project={makeProject()} locale="en" />)
    expect(screen.getByText('English Title')).toBeTruthy()
    expect(screen.getByText('English description.')).toBeTruthy()
    expect(screen.queryByText('中文标题')).toBeNull()
  })

  it.each(['fr', 'de', 'EN', 'Zh', 'zh-CN', 'zh-TW', '', 'en-US'])('locale "%s" (not strictly zh): falls back to English fields', (locale) => {
    render(<ProjectCard project={makeProject()} locale={locale} />)
    expect(screen.getByText('English Title')).toBeTruthy()
    expect(screen.getByText('English description.')).toBeTruthy()
    expect(screen.queryByText('中文标题')).toBeNull()
  })

  it('image alt follows chosen locale title', () => {
    const { rerender } = render(<ProjectCard project={makeProject()} locale="zh" />)
    expect(screen.getByTestId('stub-image').getAttribute('alt')).toBe('中文标题')
    rerender(<ProjectCard project={makeProject()} locale="en" />)
    expect(screen.getByTestId('stub-image').getAttribute('alt')).toBe('English Title')
  })
})

describe('T857 ProjectCard — link, image, structure', () => {
  it('Link href is exactly /portfolio/<slug> (recorded by stub)', () => {
    render(<ProjectCard project={makeProject({ slug: 'abc-def' })} locale="en" />)
    expect(linkCalls).toHaveLength(1)
    expect(linkCalls[0].href).toBe('/portfolio/abc-def')
    const a = screen.getByText('English Title').closest('a') as HTMLAnchorElement
    // title h3 is inside the anchor
    expect(a?.getAttribute('href')).toBe('/portfolio/abc-def')
  })

  it.each(['', 'a', 'with-dash_and_underscore', 'UPPER', '123'])('slug "%s": href = /portfolio/%s verbatim', (slug) => {
    render(<ProjectCard project={makeProject({ slug })} locale="en" />)
    expect(linkCalls[0].href).toBe(`/portfolio/${slug}`)
  })

  it('root Link className carries group/block/rounded/hover classes from source', () => {
    render(<ProjectCard project={makeProject()} locale="en" />)
    const cls = linkCalls[0].className as string
    expect(cls).toContain('group')
    expect(cls).toContain('block')
    expect(cls).toContain('overflow-hidden')
    expect(cls).toContain('rounded-2xl')
    expect(cls).toContain('hover:-translate-y-2')
    expect(cls).toContain('hover:shadow-2xl')
    expect(cls).toContain('dark:bg-zinc-900')
    expect(cls).toContain('touch-active')
  })

  it('Image stub received thumbnail src, fill, exact sizes string and object-cover class', () => {
    render(<ProjectCard project={makeProject({ thumbnail: '/img/x.png' })} locale="en" />)
    expect(imageCalls).toHaveLength(1)
    expect(imageCalls[0].src).toBe('/img/x.png')
    expect(imageCalls[0].fill).toBe(true)
    expect(imageCalls[0].sizes).toBe('(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw')
    expect(imageCalls[0].className).toContain('object-cover')
    expect(imageCalls[0].className).toContain('group-hover:scale-105')
    const img = screen.getByTestId('stub-image')
    expect(img.getAttribute('data-src')).toBe('/img/x.png')
    expect(img.getAttribute('data-fill')).toBe('true')
  })

  it('renders heading h3 with title and description paragraph', () => {
    render(<ProjectCard project={makeProject()} locale="en" />)
    const h = screen.getByText('English Title')
    expect(h.tagName).toBe('H3')
    expect(h.className).toContain('line-clamp-1')
    expect(h.className).toContain('sm:line-clamp-2')
    expect(screen.getByText('English description.').tagName).toBe('P')
  })

  it('thumbnail wrapper + gradient overlay + view-details overlay present by class', () => {
    const { container } = render(<ProjectCard project={makeProject()} locale="en" />)
    expect(container.querySelector('.aspect-\\[4\\/3\\]')).toBeTruthy()
    expect(container.querySelector('.from-black\\/60')).toBeTruthy()
    expect(container.querySelector('.group-hover\\:opacity-100')).toBeTruthy()
  })

  it('doES NOT render id/images/client/duration/year/highlights/links fields', () => {
    render(<ProjectCard project={makeProject()} locale="en" />)
    const text = document.body.textContent || ''
    for (const absent of ['42', '/images/portfolio/my-1.jpg', 'Highlight A', '亮点甲', 'https://example.com/live', '3 months', '2024']) {
      expect(text).not.toContain(absent)
    }
  })
})

describe('T857 ProjectCard — viewDetails label fallback', () => {
  it('labels.viewDetails custom string wins', () => {
    render(<ProjectCard project={makeProject()} locale="en" labels={{ viewDetails: '查看详情' }} />)
    expect(screen.getByText('查看详情')).toBeTruthy()
  })

  it('no labels prop: defaults to "View Details"', () => {
    render(<ProjectCard project={makeProject()} locale="en" />)
    expect(screen.getByText('View Details')).toBeTruthy()
  })

  it('labels with empty-string viewDetails: || fallback => "View Details" (locked quirk)', () => {
    render(<ProjectCard project={makeProject()} locale="en" labels={{ viewDetails: '' }} />)
    expect(screen.getByText('View Details')).toBeTruthy()
  })

  it.each(['Details →', '👀 View', '  padded  '])('viewDetails "%s" rendered verbatim (padded kept)', (label) => {
    render(<ProjectCard project={makeProject()} locale="en" labels={{ viewDetails: label }} />)
    // padded label: React keeps spaces in text node; getByText with exact false trimming — check textContent contains
    expect(document.body.textContent).toContain(label.trim() === label ? label : label.trim())
    if (label === label.trim()) expect(screen.getByText(label)).toBeTruthy()
  })
})

describe('T857 ProjectCard — techStack slicing and +N chip', () => {
  const chip = (t: string) => {
    const els = screen.queryAllByText(t)
    return els
  }

  it('0 techStack: no chips, no + chip', () => {
    render(<ProjectCard project={makeProject({ techStack: [] })} locale="en" />)
    expect(document.querySelectorAll('span.rounded-lg')).toHaveLength(0)
    expect(screen.queryByText(/^\+/)).toBeNull()
  })

  it('1 techStack: exactly that chip', () => {
    render(<ProjectCard project={makeProject({ techStack: ['Only'] })} locale="en" />)
    expect(chip('Only')).toHaveLength(1)
    expect(screen.queryByText(/^\+/)).toBeNull()
  })

  it('3 techStack: all three, no + chip (boundary)', () => {
    render(<ProjectCard project={makeProject({ techStack: ['A', 'B', 'C'] })} locale="en" />)
    for (const t of ['A', 'B', 'C']) expect(chip(t)).toHaveLength(1)
    expect(screen.queryByText(/^\+/)).toBeNull()
  })

  it('4 techStack: first 3 + "+1" chip, 4th hidden (locked)', () => {
    render(<ProjectCard project={makeProject({ techStack: ['A', 'B', 'C', 'D'] })} locale="en" />)
    for (const t of ['A', 'B', 'C']) expect(chip(t)).toHaveLength(1)
    expect(chip('D')).toHaveLength(0)
    expect(screen.getByText('+1')).toBeTruthy()
  })

  it('7 techStack: first 3 + "+4"', () => {
    render(<ProjectCard project={makeProject({ techStack: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] })} locale="en" />)
    expect(screen.getByText('+4')).toBeTruthy()
    expect(chip('G')).toHaveLength(0)
  })

  it('duplicate tech names: React key=tech duplicates — rendered count reflects both (locked, no dedup)', () => {
    render(<ProjectCard project={makeProject({ techStack: ['Dup', 'Dup'] })} locale="en" />)
    // Both spans in DOM despite duplicate keys (React warning only)
    expect(screen.getAllByText('Dup')).toHaveLength(2)
  })

  it('tech chip base classes present', () => {
    render(<ProjectCard project={makeProject({ techStack: ['X'] })} locale="en" />)
    const el = screen.getByText('X')
    expect(el.className).toContain('rounded-lg')
    expect(el.className).toContain('bg-zinc-100')
    expect(el.className).toContain('dark:bg-zinc-800')
  })
})

describe('T857 ProjectCard — long text / special characters / edge values', () => {
  it('long title/description render in full (line-clamp is CSS only, no truncation in DOM)', () => {
    const longTitle = 'T'.repeat(300)
    const longDesc = 'D'.repeat(1000)
    render(<ProjectCard project={makeProject({ title: longTitle, description: longDesc })} locale="en" />)
    expect(screen.getByText(longTitle)).toBeTruthy()
    expect(screen.getByText(longDesc)).toBeTruthy()
  })

  it('HTML/script in title is escaped as text (no script element created)', () => {
    const evil = '<script>alert(1)</script>'
    render(<ProjectCard project={makeProject({ title: evil, description: '<b>bold</b> & "quotes"' })} locale="en" />)
    expect(document.querySelector('script')).toBeNull()
    expect(document.querySelector('b')).toBeNull()
    expect(document.body.textContent).toContain(evil)
    expect(document.body.textContent).toContain('<b>bold</b>')
  })

  it('emoji / unicode / newline title renders verbatim', () => {
    const t = '🚀 平台升级 v2.0 — done!\n第二行'
    render(<ProjectCard project={makeProject({ title: t })} locale="en" />)
    expect(document.body.textContent).toContain('🚀 平台升级 v2.0')
  })

  it('empty title/description: empty h3/p still in DOM, alt empty', () => {
    const { container } = render(<ProjectCard project={makeProject({ title: '', description: '', titleZh: '', descriptionZh: '' })} locale="en" />)
    expect(container.querySelector('h3')?.textContent).toBe('')
    expect(container.querySelector('p')?.textContent).toBe('')
    expect(screen.getByTestId('stub-image').getAttribute('alt')).toBe('')
  })

  it('slug with spaces/special chars: href verbatim (no encoding by component — locked)', () => {
    render(<ProjectCard project={makeProject({ slug: 'a b?x=1&y=2' })} locale="en" />)
    expect(linkCalls[0].href).toBe('/portfolio/a b?x=1&y=2')
  })
})

describe('T857 ProjectCard — memo / rerender behaviour', () => {
  it('same project object + same locale/labels props: stub Link/Image not re-invoked on rerender (memo hit)', () => {
    const p = makeProject()
    const labels = { viewDetails: 'View' }
    const { rerender } = render(<ProjectCard project={p} locale="en" labels={labels} />)
    const l0 = linkCalls.length
    const i0 = imageCalls.length
    rerender(<ProjectCard project={p} locale="en" labels={labels} />)
    rerender(<ProjectCard project={p} locale="en" labels={labels} />)
    expect(linkCalls.length).toBe(l0)
    expect(imageCalls.length).toBe(i0)
    // content still present
    expect(screen.getByText('English Title')).toBeTruthy()
  })

  it('new project object (equal values, new ref): memo shallow-compare misses => re-renders', () => {
    const { rerender } = render(<ProjectCard project={makeProject()} locale="en" />)
    const l0 = linkCalls.length
    rerender(<ProjectCard project={makeProject()} locale="en" />)
    expect(linkCalls.length).toBeGreaterThan(l0)
  })

  it('locale change zh->en updates title/description/alt', () => {
    const p = makeProject()
    const { rerender } = render(<ProjectCard project={p} locale="zh" />)
    expect(screen.getByText('中文标题')).toBeTruthy()
    rerender(<ProjectCard project={p} locale="en" />)
    expect(screen.getByText('English Title')).toBeTruthy()
    expect(screen.queryByText('中文标题')).toBeNull()
  })

  it('project change updates href, badge and chips', () => {
    const { rerender } = render(<ProjectCard project={makeProject({ slug: 'one', category: 'app', techStack: ['A'] })} locale="en" />)
    expect(linkCalls[linkCalls.length - 1].href).toBe('/portfolio/one')
    rerender(<ProjectCard project={makeProject({ slug: 'two', category: 'ai', techStack: ['B', 'C', 'D', 'E'] })} locale="en" />)
    expect(linkCalls[linkCalls.length - 1].href).toBe('/portfolio/two')
    expect(screen.getByText('AI')).toBeTruthy()
    expect(screen.getByText('+1')).toBeTruthy()
    expect(screen.queryByText('A')).toBeNull()
  })

  it('rendering every real data.ts project survives (smoke over 6 fixtures)', () => {
    for (const proj of projects) {
      cleanup(); imageCalls.length = 0; linkCalls.length = 0
      render(<ProjectCard project={proj} locale="zh" />)
      expect(screen.getByText(proj.titleZh)).toBeTruthy()
      expect(linkCalls[0].href).toBe(`/portfolio/${proj.slug}`)
      expect(imageCalls[0].src).toBe(proj.thumbnail)
    }
  })
})
