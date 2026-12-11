/**
 * T861 — PortfolioGrid (src/app/[locale]/portfolio/components/PortfolioGrid.tsx)
 *
 * Full source read before writing (48-line component + ../data):
 * - 'use client'; default export = memo(PortfolioGrid).
 * - Props: { projects: Project[]; locale: string; labels?: { viewDetails: string };
 *            emptyMessage?: { title: string; description: string } }
 * - Body: const deferredProjects = useDeferredValue(projects)
 *   - if (deferredProjects.length === 0 && emptyMessage) -> <EmptyState title description />
 *   - else -> <div class="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-8 lg:grid-cols-3">
 *              {deferredProjects.map(p => <ProjectCard key={p.id} project={p} locale={locale} labels={labels} />)}
 * - EmptyState = memo component, displayName 'EmptyState':
 *     <div class="py-20 text-center">
 *       <div class="mb-4 text-6xl" role="img" aria-label="No projects">📭</div>
 *       <h3 class="mb-2 text-xl font-bold text-zinc-900 dark:text-white">{title}</h3>
 *       <p class="text-zinc-600 dark:text-zinc-400">{description}</p>
 * - Quirks locked (source as-is, NOT changed):
 *   * Empty branch requires BOTH empty array AND emptyMessage; empty array without
 *     emptyMessage renders the grid container with zero children (no EmptyState).
 *   * emptyMessage is ignored entirely when there is at least one project.
 *   * ProjectCard receives `labels` as-is (undefined when not provided) — PortfolioGrid
 *     does not default it; the fallback 'View Details' lives inside ProjectCard.
 *   * key = project.id (duplicate ids => React duplicate-key warning; locked).
 *   * `locale` is passed through verbatim to every card; PortfolioGrid itself never
 *     branches on locale.
 *   * PortfolioGrid is memo()'d: identical prop references => no re-render at all.
 *   * useDeferredValue: on a projects-reference change the grid eventually renders the
 *     NEW list; the intermediate "stale" frame is not observable synchronously in
 *     RTL (React flushes the deferred render inside act) — see report.
 *
 * Stubs ONLY: './ProjectCard' (recording stub rendering a data-id placeholder).
 * PortfolioGrid body incl. EmptyState + useDeferredValue runs REAL.
 * No timers / no sleeps.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import type { Project } from '../../data'
import { projects as realProjects } from '../../data'

const cardCalls: Array<{ project: Project; locale: string; labels?: { viewDetails: string } }> = []

vi.mock('../ProjectCard', () => ({
  default: (props: any) => {
    cardCalls.push({ project: props.project, locale: props.locale, labels: props.labels })
    const { project, locale, labels } = props
    return (
      <div
        data-testid="stub-card"
        data-id={project?.id}
        data-slug={project?.slug}
        data-locale={locale}
        data-labels={labels === undefined ? 'undefined' : JSON.stringify(labels)}
      />
    )
  },
}))

import PortfolioGrid from '../PortfolioGrid'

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

/** Grid wrapper class list produced by the component (exact, as in source). */
const GRID_CLASS = 'grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-8 lg:grid-cols-3'

/** Flush React's deferred (useDeferredValue) work without any real sleeping. */
async function flushDeferred() {
  await act(async () => {
    await Promise.resolve()
  })
}

function cardNodes() {
  return screen.queryAllByTestId('stub-card')
}

function gridNode() {
  const el = document.querySelector(`.${GRID_CLASS.split(' ')[0]}`)
  return el as HTMLElement | null
}

beforeEach(() => {
  cardCalls.length = 0
  cleanup()
})

describe('T861 PortfolioGrid — EmptyState branch (empty projects + emptyMessage)', () => {
  const emptyMessage = { title: '暂无作品', description: '敬请期待更多案例' }

  it('renders the EmptyState root container with the exact class list', () => {
    render(<PortfolioGrid projects={[]} locale="zh" emptyMessage={emptyMessage} />)
    const root = document.querySelector('.py-20.text-center')
    expect(root).not.toBeNull()
    expect(root!.className).toBe('py-20 text-center')
  })

  it('renders the 📭 glyph inside a role="img" aria-label="No projects" node', () => {
    render(<PortfolioGrid projects={[]} locale="zh" emptyMessage={emptyMessage} />)
    const emoji = screen.getByRole('img', { name: 'No projects' })
    expect(emoji.textContent).toBe('📭')
    expect(emoji.className).toBe('mb-4 text-6xl')
  })

  it('renders emptyMessage.title inside the h3 heading', () => {
    render(<PortfolioGrid projects={[]} locale="zh" emptyMessage={emptyMessage} />)
    const h3 = document.querySelector('h3')!
    expect(h3.textContent).toBe('暂无作品')
    expect(h3.className).toBe('mb-2 text-xl font-bold text-zinc-900 dark:text-white')
  })

  it('renders emptyMessage.description inside the paragraph', () => {
    render(<PortfolioGrid projects={[]} locale="zh" emptyMessage={emptyMessage} />)
    const p = document.querySelector('p')!
    expect(p.textContent).toBe('敬请期待更多案例')
    expect(p.className).toBe('text-zinc-600 dark:text-zinc-400')
  })

  it('renders NO ProjectCard and NO grid container in the empty-state branch', () => {
    render(<PortfolioGrid projects={[]} locale="zh" emptyMessage={emptyMessage} />)
    expect(cardNodes()).toHaveLength(0)
    expect(cardCalls).toHaveLength(0)
    expect(gridNode()).toBeNull()
  })

  it('empty-state branch is locale independent (same DOM for zh/en)', () => {
    const { container, unmount } = render(
      <PortfolioGrid projects={[]} locale="zh" emptyMessage={emptyMessage} />
    )
    const zhHtml = container.innerHTML
    unmount()
    const { container: enContainer } = render(
      <PortfolioGrid projects={[]} locale="en" emptyMessage={emptyMessage} />
    )
    expect(enContainer.innerHTML).toBe(zhHtml)
  })

  it('emptyMessage with empty title/description still renders the emoji and empty h3/p', () => {
    render(
      <PortfolioGrid
        projects={[]}
        locale="en"
        emptyMessage={{ title: '', description: '' }}
      />
    )
    expect(screen.getByRole('img', { name: 'No projects' })).toBeTruthy()
    expect(document.querySelector('h3')!.textContent).toBe('')
    expect(document.querySelector('p')!.textContent).toBe('')
  })

  it('extra unknown fields on emptyMessage are ignored (only title/description used)', () => {
    render(
      <PortfolioGrid
        projects={[]}
        locale="en"
        emptyMessage={{ ...emptyMessage, extra: 'ignored' } as any}
      />
    )
    expect(document.querySelector('h3')!.textContent).toBe(emptyMessage.title)
    expect(document.querySelector('p')!.textContent).toBe(emptyMessage.description)
  })

  it('labels prop is ignored in the empty-state branch (no card, so never forwarded)', () => {
    render(
      <PortfolioGrid
        projects={[]}
        locale="zh"
        labels={{ viewDetails: '查看详情' }}
        emptyMessage={emptyMessage}
      />
    )
    expect(cardCalls).toHaveLength(0)
    expect(document.querySelector('h3')!.textContent).toBe(emptyMessage.title)
  })
})

describe('T861 PortfolioGrid — empty projects WITHOUT emptyMessage (quirk lock)', () => {
  it('renders the grid container even though there are no projects', () => {
    render(<PortfolioGrid projects={[]} locale="zh" />)
    const g = gridNode()
    expect(g).not.toBeNull()
    expect(g!.className).toBe(GRID_CLASS)
  })

  it('grid container has exactly zero children (no card, no placeholder)', () => {
    render(<PortfolioGrid projects={[]} locale="zh" />)
    expect(gridNode()!.children.length).toBe(0)
    expect(cardNodes()).toHaveLength(0)
    expect(cardCalls).toHaveLength(0)
  })

  it('does NOT render the EmptyState emoji / heading / paragraph', () => {
    render(<PortfolioGrid projects={[]} locale="zh" />)
    expect(screen.queryByRole('img', { name: 'No projects' })).toBeNull()
    expect(document.querySelector('h3')).toBeNull()
    expect(document.querySelector('p')).toBeNull()
    expect(document.querySelector('.py-20.text-center')).toBeNull()
  })

  it('emptyMessage={undefined} behaves exactly like omitting it', () => {
    render(<PortfolioGrid projects={[]} locale="zh" emptyMessage={undefined} />)
    expect(gridNode()!.children.length).toBe(0)
    expect(screen.queryByRole('img', { name: 'No projects' })).toBeNull()
  })
})

describe('T861 PortfolioGrid — non-empty projects', () => {
  it('renders exactly one card per project', () => {
    render(
      <PortfolioGrid
        projects={[makeProject({ id: 'a' }), makeProject({ id: 'b' })]}
        locale="en"
      />
    )
    expect(cardNodes()).toHaveLength(2)
    expect(cardCalls).toHaveLength(2)
  })

  it.each([1, 2, 3, 6])('renders exactly %i card(s) for %i project(s)', n => {
    const list = Array.from({ length: n }, (_, i) => makeProject({ id: `p${i}` }))
    render(<PortfolioGrid projects={list} locale="en" />)
    expect(cardNodes()).toHaveLength(n)
    expect(cardCalls).toHaveLength(n)
  })

  it('renders the grid container with the exact class list when projects exist', () => {
    render(<PortfolioGrid projects={[makeProject()]} locale="en" />)
    expect(gridNode()!.className).toBe(GRID_CLASS)
  })

  it('emptyMessage is ignored when at least one project exists (no EmptyState)', () => {
    render(
      <PortfolioGrid
        projects={[makeProject({ id: 'a' })]}
        locale="en"
        emptyMessage={{ title: 'T', description: 'D' }}
      />
    )
    expect(cardNodes()).toHaveLength(1)
    expect(screen.queryByRole('img', { name: 'No projects' })).toBeNull()
    expect(document.querySelector('h3')).toBeNull()
  })

  it('forwards the project object verbatim (same reference) to each card', () => {
    const p = makeProject({ id: 'x' })
    render(<PortfolioGrid projects={[p]} locale="en" />)
    expect(cardCalls[0].project).toBe(p)
  })

  it('forwards the locale string verbatim to each card', () => {
    render(
      <PortfolioGrid projects={[makeProject({ id: 'a' }), makeProject({ id: 'b' })]} locale="zh" />
    )
    expect(cardCalls.map(c => c.locale)).toEqual(['zh', 'zh'])
  })

  it.each(['zh', 'en', 'fr', 'zh-CN', ''])('forwards locale %j to every card', locale => {
    render(<PortfolioGrid projects={[makeProject({ id: 'a' })]} locale={locale} />)
    expect(cardCalls[0].locale).toBe(locale)
  })

  it('forwards the labels object verbatim (same reference) when provided', () => {
    const labels = { viewDetails: '查看详情' }
    render(<PortfolioGrid projects={[makeProject()]} locale="zh" labels={labels} />)
    expect(cardCalls[0].labels).toBe(labels)
  })

  it('forwards labels as undefined when the prop is omitted (no default in the grid)', () => {
    render(<PortfolioGrid projects={[makeProject()]} locale="en" />)
    expect(cardCalls[0].labels).toBeUndefined()
    expect(cardNodes()[0].getAttribute('data-labels')).toBe('undefined')
  })

  it('forwards labels as undefined when explicitly set to undefined', () => {
    render(<PortfolioGrid projects={[makeProject()]} locale="en" labels={undefined} />)
    expect(cardCalls[0].labels).toBeUndefined()
  })

  it('renders cards in projects array order (key = project.id ordering observable)', () => {
    const list = [
      makeProject({ id: 'c', slug: 'third' }),
      makeProject({ id: 'a', slug: 'first' }),
      makeProject({ id: 'b', slug: 'second' }),
    ]
    render(<PortfolioGrid projects={list} locale="en" />)
    expect(cardNodes().map(n => n.getAttribute('data-id'))).toEqual(['c', 'a', 'b'])
    expect(cardCalls.map(c => c.project.id)).toEqual(['c', 'a', 'b'])
  })

  it('renders the whole real data.ts fixture set (6 projects) with stable order', () => {
    render(<PortfolioGrid projects={realProjects} locale="en" />)
    expect(cardNodes()).toHaveLength(6)
    expect(cardNodes().map(n => n.getAttribute('data-id'))).toEqual(
      realProjects.map(p => p.id)
    )
  })

  it('grid container children count equals number of projects', () => {
    const list = Array.from({ length: 4 }, (_, i) => makeProject({ id: `g${i}` }))
    render(<PortfolioGrid projects={list} locale="en" />)
    expect(gridNode()!.children.length).toBe(4)
  })
})

describe('T861 PortfolioGrid — rerender / memo / useDeferredValue behaviour', () => {
  it('renders the new list after the projects array reference changes', async () => {
    const first = [makeProject({ id: 'a' }), makeProject({ id: 'b' })]
    const second = [makeProject({ id: 'c' })]
    const { rerender } = render(<PortfolioGrid projects={first} locale="en" />)
    expect(cardNodes()).toHaveLength(2)
    rerender(<PortfolioGrid projects={second} locale="en" />)
    await flushDeferred()
    expect(cardNodes()).toHaveLength(1)
    expect(cardNodes()[0].getAttribute('data-id')).toBe('c')
  })

  it('adds cards when a project is appended to a NEW array reference', async () => {
    const { rerender } = render(<PortfolioGrid projects={[makeProject({ id: 'a' })]} locale="en" />)
    rerender(
      <PortfolioGrid projects={[makeProject({ id: 'a' }), makeProject({ id: 'b' })]} locale="en" />
    )
    await flushDeferred()
    expect(cardNodes().map(n => n.getAttribute('data-id'))).toEqual(['a', 'b'])
  })

  it('switches to the EmptyState branch when projects become empty and emptyMessage is set', async () => {
    const { rerender } = render(
      <PortfolioGrid
        projects={[makeProject({ id: 'a' })]}
        locale="zh"
        emptyMessage={{ title: '空', description: '无内容' }}
      />
    )
    expect(cardNodes()).toHaveLength(1)
    rerender(<PortfolioGrid projects={[]} locale="zh" emptyMessage={{ title: '空', description: '无内容' }} />)
    await flushDeferred()
    expect(cardNodes()).toHaveLength(0)
    expect(screen.getByRole('img', { name: 'No projects' })).toBeTruthy()
    expect(document.querySelector('h3')!.textContent).toBe('空')
  })

  it('memo: identical prop references do not re-render the grid (no extra card calls)', () => {
    const list = [makeProject({ id: 'a' })]
    const labels = { viewDetails: 'V' }
    const { rerender } = render(
      <PortfolioGrid projects={list} locale="en" labels={labels} />
    )
    const before = cardCalls.length
    rerender(<PortfolioGrid projects={list} locale="en" labels={labels} />)
    rerender(<PortfolioGrid projects={list} locale="en" labels={labels} />)
    expect(cardCalls.length).toBe(before)
  })

  it('memo: a NEW but value-equal projects array reference DOES re-render', () => {
    const { rerender } = render(<PortfolioGrid projects={[makeProject({ id: 'a' })]} locale="en" />)
    const before = cardCalls.length
    rerender(<PortfolioGrid projects={[makeProject({ id: 'a' })]} locale="en" />)
    expect(cardCalls.length).toBeGreaterThan(before)
  })

  it('locale change re-renders the grid and updates every card locale', () => {
    const list = [makeProject({ id: 'a' }), makeProject({ id: 'b' })]
    const { rerender } = render(<PortfolioGrid projects={list} locale="en" />)
    rerender(<PortfolioGrid projects={list} locale="zh" />)
    expect(cardCalls.map(c => c.locale)).toEqual(['en', 'en', 'zh', 'zh'])
    expect(cardNodes().map(n => n.getAttribute('data-locale'))).toEqual(['zh', 'zh'])
  })

  it('labels change re-renders the grid and updates the forwarded labels', () => {
    const list = [makeProject({ id: 'a' })]
    const { rerender } = render(
      <PortfolioGrid projects={list} locale="en" labels={{ viewDetails: 'A' }} />
    )
    rerender(<PortfolioGrid projects={list} locale="en" labels={{ viewDetails: 'B' }} />)
    expect(cardCalls[cardCalls.length - 1].labels).toEqual({ viewDetails: 'B' })
  })

  it('emptyMessage change re-renders the EmptyState text', () => {
    const { rerender } = render(
      <PortfolioGrid projects={[]} locale="zh" emptyMessage={{ title: 'A', description: 'DA' }} />
    )
    expect(document.querySelector('h3')!.textContent).toBe('A')
    rerender(
      <PortfolioGrid projects={[]} locale="zh" emptyMessage={{ title: 'B', description: 'DB' }} />
    )
    expect(document.querySelector('h3')!.textContent).toBe('B')
    expect(document.querySelector('p')!.textContent).toBe('DB')
  })

  it('duplicate project ids trigger the React duplicate-key warning (quirk lock)', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(
        <PortfolioGrid
          projects={[makeProject({ id: 'dup' }), makeProject({ id: 'dup' })]}
          locale="en"
        />
      )
      const messages = spy.mock.calls.map(c => String(c[0])).join('\n')
      expect(messages).toContain('same key')
    } finally {
      spy.mockRestore()
    }
  })

  it('renders every real data.ts project through the grid without throwing', () => {
    expect(() => render(<PortfolioGrid projects={realProjects} locale="zh" />)).not.toThrow()
    expect(cardCalls).toHaveLength(6)
  })
})
