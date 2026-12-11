/**
 * T774 — ReviewItem component coverage tests
 *
 * Exclusive domain: src/components/rating/ReviewItem.tsx
 *
 * Real behaviour locked here (read from source, not invented):
 * - Stars: always 5 rendered; filled count = Math.floor(rating.rating) via
 *   `i < Math.floor(rating.rating)`; filled -> 'fill-yellow-400 text-yellow-400',
 *   empty -> 'text-zinc-300'. There is NO percentage text and NO level/grade label
 *   in this component, so the derivation assertions target the concrete
 *   filled/empty split and the colour branch.
 * - Display name = rating.user_id.substring(0, 8); avatar initials =
 *   rating.user_id.substring(0, 2).toUpperCase().
 * - `expanded` is initialised to true and never toggled by any control, so the
 *   built-in "Admin" reply block is always visible while showReplies is true.
 * - The component declares no aria-* attributes; the a11y cases therefore lock
 *   the *absence* of aria labels plus the semantics that do exist (real <button>
 *   elements, alt text on images, textarea rows/placeholder).
 * - Button order in the DOM: [flag|delete] , helpful, not-helpful, reply.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'

// ---------------------------------------------------------------------------
// Local mocks (self-contained so this exact file behaves identically in both
// repository trees, whose global setup files mock these modules differently).
//
// - workspace tree  src/components/rating/ReviewItem.tsx renders <Image> from
//   'next/image'; the server tree renders a plain <img>. The mock below always
//   produces a real <img> with the alt/src/width/height attributes preserved,
//   so image assertions hold in both trees.
// - lucide-react icons are rendered as <span data-lucide="Name"> carrying the
//   className, which lets the star fill / colour / rotation branches be
//   asserted directly.
// ---------------------------------------------------------------------------
vi.mock('next/image', async () => {
  const { createElement: ce } = await import('react')
  return {
    default: ({ src, alt, width, height, ...rest }: Record<string, unknown>) =>
      ce('img', {
        src: typeof src === 'string' ? src : undefined,
        alt: typeof alt === 'string' ? alt : undefined,
        width: typeof width === 'number' ? width : undefined,
        height: typeof height === 'number' ? height : undefined,
        ...rest,
      }),
  }
})

vi.mock('lucide-react', async () => {
  const { createElement: ce } = await import('react')
  const icon = (name: string) => ({ className }: { className?: string }) =>
    ce('span', { 'data-lucide': name, className })
  return {
    Star: icon('Star'),
    ThumbsUp: icon('ThumbsUp'),
    MessageCircle: icon('MessageCircle'),
    Flag: icon('Flag'),
    Trash2: icon('Trash2'),
    ChevronDown: icon('ChevronDown'),
    ChevronUp: icon('ChevronUp'),
    User: icon('User'),
  }
})
import { ReviewItem, ReviewItem as NamedReviewItem } from '../ReviewItem'
import DefaultReviewItem from '../ReviewItem'
import type { Rating } from '@/types/feedback'

type AnyRating = Rating & Record<string, unknown>

const baseRating = (overrides: Partial<AnyRating> = {}): AnyRating =>
  ({
    id: 'rating-1',
    user_id: 'user-1234567890',
    target_type: 'agent',
    target_id: 'agent-1',
    rating: 4,
    title: 'Great service',
    description: 'The agent handled my request very well.',
    helpful_count: 12,
    not_helpful_count: 3,
    is_helpful: false,
    verified: true,
    status: 'approved',
    created_at: '2024-01-15T12:00:00Z',
    updated_at: '2024-02-20T12:00:00Z',
    ...overrides,
  }) as AnyRating

const stars = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-lucide="Star"]'))

const iconEl = (container: HTMLElement, icon: string) => {
  const el = container.querySelector(`[data-lucide="${icon}"]`)
  if (!el) throw new Error(`icon ${icon} not found`)
  return el as HTMLElement
}

const iconButton = (container: HTMLElement, icon: string) => {
  const btn = iconEl(container, icon).closest('button')
  if (!btn) throw new Error(`no button wrapping icon ${icon}`)
  return btn as HTMLButtonElement
}

/** helpful button = button wrapping the FIRST ThumbsUp icon */
const helpfulButton = (container: HTMLElement) => {
  const thumbs = container.querySelectorAll('[data-lucide="ThumbsUp"]')
  const btn = thumbs[0]?.closest('button')
  if (!btn) throw new Error('helpful button not found')
  return btn as HTMLButtonElement
}

/** not-helpful button = button wrapping the SECOND ThumbsUp icon */
const notHelpfulButton = (container: HTMLElement) => {
  const thumbs = container.querySelectorAll('[data-lucide="ThumbsUp"]')
  const btn = thumbs[1]?.closest('button')
  if (!btn) throw new Error('not-helpful button not found')
  return btn as HTMLButtonElement
}

const descBlock = (container: HTMLElement) =>
  container.querySelector('div.mb-4.text-zinc-700') as HTMLElement

describe('ReviewItem (T774)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // -------------------------------------------------------------------
  // 1. Exports & module surface
  // -------------------------------------------------------------------
  describe('exports', () => {
    it('exposes the same component as named and default export', () => {
      expect(DefaultReviewItem).toBe(ReviewItem)
      expect(NamedReviewItem).toBe(ReviewItem)
    })

    it('renders without crashing when only the required rating prop is given', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      expect(container.firstChild).toBeTruthy()
    })
  })

  // -------------------------------------------------------------------
  // 2. Identity / header rendering
  // -------------------------------------------------------------------
  describe('header rendering', () => {
    it('shows the first 8 characters of user_id as the display name', () => {
      render(<ReviewItem rating={baseRating({ user_id: 'user-1234567890' })} />)
      expect(screen.getByText('user-123')).toBeInTheDocument()
    })

    it('shows the whole id when it is shorter than 8 characters', () => {
      render(<ReviewItem rating={baseRating({ user_id: 'abc' })} />)
      expect(screen.getByText('abc')).toBeInTheDocument()
    })

    it('derives the avatar initials as the first 2 chars uppercased', () => {
      const { container } = render(<ReviewItem rating={baseRating({ user_id: 'alice' })} />)
      const avatar = container.querySelector('div.h-10.w-10') as HTMLElement
      expect(avatar.textContent).toBe('AL')
    })

    it('renders the "Verified" badge when rating.verified is true', () => {
      render(<ReviewItem rating={baseRating({ verified: true })} />)
      expect(screen.getByText('Verified')).toBeInTheDocument()
    })

    it('omits the "Verified" badge when rating.verified is falsy', () => {
      render(<ReviewItem rating={baseRating({ verified: false })} />)
      expect(screen.queryByText('Verified')).not.toBeInTheDocument()
    })

    it('renders the title in an h4 heading', () => {
      render(<ReviewItem rating={baseRating({ title: 'Excellent support' })} />)
      expect(screen.getByText('Excellent support').tagName).toBe('H4')
    })

    it('omits the title block when title is an empty string', () => {
      const { container } = render(<ReviewItem rating={baseRating({ title: '' })} />)
      expect(container.querySelector('h4')).toBeNull()
    })

    it('formats created_at with en-US year/month/day', () => {
      render(<ReviewItem rating={baseRating({ created_at: '2024-01-15T12:00:00Z' })} />)
      expect(screen.getByText('Jan 15, 2024')).toBeInTheDocument()
    })

    it('formats a different created_at month correctly', () => {
      render(<ReviewItem rating={baseRating({ created_at: '2024-06-30T12:00:00Z' })} />)
      expect(screen.getByText('Jun 30, 2024')).toBeInTheDocument()
    })

    it('formats updated_at in the built-in Admin reply block', () => {
      render(<ReviewItem rating={baseRating({ updated_at: '2024-02-20T12:00:00Z' })} />)
      expect(screen.getByText('Admin')).toBeInTheDocument()
      expect(screen.getByText('Feb 20, 2024')).toBeInTheDocument()
    })
  })

  // -------------------------------------------------------------------
  // 3. Rating -> stars derivation (concrete numbers)
  // -------------------------------------------------------------------
  describe('rating to star derivation', () => {
    const filledStars = (container: HTMLElement) =>
      stars(container).filter(s => s.className.includes('fill-yellow-400'))

    it('always renders exactly 5 stars', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 3 })} />)
      expect(stars(container)).toHaveLength(5)
    })

    it('fills 4 stars for rating 4', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 4 })} />)
      expect(filledStars(container)).toHaveLength(4)
    })

    it('fills 0 stars for rating 0', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 0 })} />)
      expect(filledStars(container)).toHaveLength(0)
    })

    it('fills 5 stars for rating 5', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 5 })} />)
      expect(filledStars(container)).toHaveLength(5)
    })

    it('floors a fractional rating 3.9 down to 3 filled stars', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 3.9 })} />)
      expect(filledStars(container)).toHaveLength(3)
    })

    it('floors a fractional rating 4.5 down to 4 filled stars', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 4.5 })} />)
      expect(filledStars(container)).toHaveLength(4)
    })

    it('marks the unfilled stars with the zinc colour class', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 2 })} />)
      const empty = stars(container).filter(s => s.className.includes('text-zinc-300'))
      expect(empty).toHaveLength(3)
    })

    it('assigns every star the h-4 w-4 sizing class', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 3 })} />)
      for (const s of stars(container)) {
        expect(s.className).toContain('h-4')
        expect(s.className).toContain('w-4')
      }
    })

    it('never fills more than 5 stars when the rating exceeds 5', () => {
      const { container } = render(<ReviewItem rating={baseRating({ rating: 7 })} />)
      expect(filledStars(container)).toHaveLength(5)
    })
  })

  // -------------------------------------------------------------------
  // 4. Long text expand / collapse
  // -------------------------------------------------------------------
  describe('long text expansion', () => {
    const longText = 'a'.repeat(250)

    it('truncates a 250 char description to 200 chars plus an ellipsis', () => {
      const { container } = render(<ReviewItem rating={baseRating({ description: longText })} />)
      const text = descBlock(container).childNodes[0].textContent as string
      expect(text).toHaveLength(203)
      expect(text.endsWith('...')).toBe(true)
    })

    it('shows a "Show more" button for long text', () => {
      render(<ReviewItem rating={baseRating({ description: longText })} />)
      expect(screen.getByText('Show more')).toBeInTheDocument()
      expect(screen.queryByText('Show less')).not.toBeInTheDocument()
    })

    it('expands to the full text when "Show more" is clicked', () => {
      const { container } = render(<ReviewItem rating={baseRating({ description: longText })} />)
      fireEvent.click(screen.getByText('Show more'))
      expect(descBlock(container).childNodes[0].textContent).toBe(longText)
    })

    it('swaps "Show more" for "Show less" after expanding', () => {
      render(<ReviewItem rating={baseRating({ description: longText })} />)
      fireEvent.click(screen.getByText('Show more'))
      expect(screen.queryByText('Show more')).not.toBeInTheDocument()
      expect(screen.getByText('Show less')).toBeInTheDocument()
    })

    it('collapses back to the truncated text when "Show less" is clicked', () => {
      const { container } = render(<ReviewItem rating={baseRating({ description: longText })} />)
      fireEvent.click(screen.getByText('Show more'))
      fireEvent.click(screen.getByText('Show less'))
      expect((descBlock(container).childNodes[0].textContent as string).endsWith('...')).toBe(true)
      expect(screen.getByText('Show more')).toBeInTheDocument()
    })

    it('does not truncate a description of exactly 200 chars', () => {
      const exact = 'b'.repeat(200)
      const { container } = render(<ReviewItem rating={baseRating({ description: exact })} />)
      expect(descBlock(container).childNodes[0].textContent).toBe(exact)
      expect(screen.queryByText('Show more')).not.toBeInTheDocument()
    })

    it('truncates a description of 201 chars (boundary +1)', () => {
      render(<ReviewItem rating={baseRating({ description: 'c'.repeat(201) })} />)
      expect(screen.getByText('Show more')).toBeInTheDocument()
    })

    it('renders a short description without any toggle', () => {
      render(<ReviewItem rating={baseRating({ description: 'short and sweet' })} />)
      expect(screen.getByText('short and sweet')).toBeInTheDocument()
      expect(screen.queryByText('Show more')).not.toBeInTheDocument()
      expect(screen.queryByText('Show less')).not.toBeInTheDocument()
    })
  })

  // -------------------------------------------------------------------
  // 5. Degraded / empty data
  // -------------------------------------------------------------------
  describe('degraded input handling', () => {
    it('renders no description block for an empty description', () => {
      const { container } = render(<ReviewItem rating={baseRating({ description: '' })} />)
      expect(container.querySelector('div.mb-4.text-zinc-700')).toBeNull()
    })

    it('renders no description block when description is undefined', () => {
      const { container } = render(<ReviewItem rating={baseRating({ description: undefined })} />)
      expect(container.querySelector('div.mb-4.text-zinc-700')).toBeNull()
      expect(screen.getByText('Great service')).toBeInTheDocument()
    })

    it('renders an empty user_id without throwing and without "undefined" text', () => {
      const { container } = render(<ReviewItem rating={baseRating({ user_id: '' })} />)
      expect(container.firstChild).toBeTruthy()
      expect(container.textContent).not.toContain('undefined')
    })

    it('renders zero helpful counts as 0', () => {
      render(<ReviewItem rating={baseRating({ helpful_count: 0, not_helpful_count: 0 })} />)
      expect(screen.getAllByText('0')).toHaveLength(2)
    })

    it('renders the helpful_count and not_helpful_count numbers', () => {
      render(<ReviewItem rating={baseRating({ helpful_count: 12, not_helpful_count: 3 })} />)
      expect(screen.getByText('12')).toBeInTheDocument()
      expect(screen.getByText('3')).toBeInTheDocument()
    })

    it('renders no image gallery when images is an empty array', () => {
      const { container } = render(<ReviewItem rating={baseRating({ images: [] })} />)
      expect(container.querySelector('img')).toBeNull()
    })

    it('renders no image gallery when images is undefined', () => {
      const { container } = render(<ReviewItem rating={baseRating({ images: undefined })} />)
      expect(container.querySelector('img')).toBeNull()
    })
  })

  // -------------------------------------------------------------------
  // 6. Images
  // -------------------------------------------------------------------
  describe('review images', () => {
    it('renders one image per url with a 1-based alt text', () => {
      const { container } = render(
        <ReviewItem rating={baseRating({ images: ['https://x.test/a.png', 'https://x.test/b.png'] })} />
      )
      const imgs = Array.from(container.querySelectorAll('img'))
      expect(imgs).toHaveLength(2)
      expect(imgs[0].getAttribute('alt')).toBe('Review image 1')
      expect(imgs[1].getAttribute('alt')).toBe('Review image 2')
    })

    it('renders the image src from the rating payload', () => {
      const { container } = render(
        <ReviewItem rating={baseRating({ images: ['https://x.test/a.png'] })} />
      )
      expect(container.querySelector('img')?.getAttribute('src')).toBe('https://x.test/a.png')
    })

    it('applies the 80x80 thumbnail styling to each image', () => {
      const { container } = render(
        <ReviewItem rating={baseRating({ images: ['https://x.test/a.png'] })} />
      )
      const img = container.querySelector('img') as HTMLElement
      expect(img.className).toContain('h-20')
      expect(img.className).toContain('w-20')
    })
  })

  // -------------------------------------------------------------------
  // 7. Action callbacks & payloads
  // -------------------------------------------------------------------
  describe('action callbacks', () => {
    it('calls onLike with (id, false) when the rating is not yet helpful', async () => {
      const onLike = vi.fn().mockResolvedValue(undefined)
      const { container } = render(
        <ReviewItem rating={baseRating({ id: 'r-42', is_helpful: false })} onLike={onLike} />
      )
      fireEvent.click(helpfulButton(container))
      await waitFor(() => expect(onLike).toHaveBeenCalledWith('r-42', false))
    })

    it('calls onLike with (id, true) to unlike an already helpful rating', async () => {
      const onLike = vi.fn().mockResolvedValue(undefined)
      const { container } = render(
        <ReviewItem rating={baseRating({ id: 'r-42', is_helpful: true })} onLike={onLike} />
      )
      fireEvent.click(helpfulButton(container))
      await waitFor(() => expect(onLike).toHaveBeenCalledWith('r-42', true))
    })

    it('does not throw when onLike is not provided', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      expect(() => fireEvent.click(helpfulButton(container))).not.toThrow()
    })

    it('calls onHelpful with (id, false) from the not-helpful button', async () => {
      const onHelpful = vi.fn().mockResolvedValue(undefined)
      const { container } = render(
        <ReviewItem rating={baseRating({ id: 'r-7' })} onHelpful={onHelpful} />
      )
      fireEvent.click(notHelpfulButton(container))
      await waitFor(() => expect(onHelpful).toHaveBeenCalledWith('r-7', false))
    })

    it('does not throw when onHelpful is not provided', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      expect(() => fireEvent.click(notHelpfulButton(container))).not.toThrow()
    })

    it('calls onFlag with the rating id', async () => {
      const onFlag = vi.fn().mockResolvedValue(undefined)
      const { container } = render(
        <ReviewItem rating={baseRating({ id: 'r-9' })} onFlag={onFlag} />
      )
      fireEvent.click(iconButton(container, 'Flag'))
      await waitFor(() => expect(onFlag).toHaveBeenCalledWith('r-9'))
    })

    it('does not throw when onFlag is not provided', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      expect(() => fireEvent.click(iconButton(container, 'Flag'))).not.toThrow()
    })

    it('calls onDelete with the rating id after the confirm dialog is accepted', async () => {
      const onDelete = vi.fn().mockResolvedValue(undefined)
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
      const { container } = render(
        <ReviewItem rating={baseRating({ id: 'r-11' })} isAdmin onDelete={onDelete} />
      )
      fireEvent.click(iconButton(container, 'Trash2'))
      await waitFor(() => expect(onDelete).toHaveBeenCalledWith('r-11'))
      expect(confirmSpy).toHaveBeenCalledWith('Are you sure you want to delete this review?')
    })

    it('does not call onDelete when the confirm dialog is cancelled', async () => {
      const onDelete = vi.fn().mockResolvedValue(undefined)
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const { container } = render(
        <ReviewItem rating={baseRating({ id: 'r-11' })} isAdmin onDelete={onDelete} />
      )
      fireEvent.click(iconButton(container, 'Trash2'))
      expect(confirmSpy).toHaveBeenCalledTimes(1)
      expect(onDelete).not.toHaveBeenCalled()
    })

    it('does not open a confirm dialog when onDelete is not provided', () => {
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
      const { container } = render(<ReviewItem rating={baseRating()} isAdmin />)
      fireEvent.click(iconButton(container, 'Trash2'))
      expect(confirmSpy).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------
  // 8. Permission branches
  // -------------------------------------------------------------------
  describe('permission branches', () => {
    it('hides the flag button for the owner', () => {
      const { container } = render(<ReviewItem rating={baseRating()} isOwner />)
      expect(container.querySelector('[data-lucide="Flag"]')).toBeNull()
    })

    it('hides the flag button for an admin', () => {
      const { container } = render(<ReviewItem rating={baseRating()} isAdmin />)
      expect(container.querySelector('[data-lucide="Flag"]')).toBeNull()
    })

    it('shows the flag button for a regular reader', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      expect(container.querySelector('[data-lucide="Flag"]')).not.toBeNull()
    })

    it('shows the delete button for an admin', () => {
      const { container } = render(<ReviewItem rating={baseRating()} isAdmin />)
      expect(container.querySelector('[data-lucide="Trash2"]')).not.toBeNull()
    })

    it('hides the delete button for a regular reader', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      expect(container.querySelector('[data-lucide="Trash2"]')).toBeNull()
    })

    it('hides the delete button for the owner (owner is not admin)', () => {
      const { container } = render(<ReviewItem rating={baseRating()} isOwner />)
      expect(container.querySelector('[data-lucide="Trash2"]')).toBeNull()
    })

    it('applies the red delete styling to the admin delete button', () => {
      const { container } = render(<ReviewItem rating={baseRating()} isAdmin />)
      expect(iconButton(container, 'Trash2').className).toContain('text-red-500')
    })
  })

  // -------------------------------------------------------------------
  // 9. Reply flow
  // -------------------------------------------------------------------
  describe('reply flow', () => {
    it('hides the Reply button when showReplies is false', () => {
      render(<ReviewItem rating={baseRating()} showReplies={false} onReply={vi.fn()} />)
      expect(screen.queryByText('Reply')).not.toBeInTheDocument()
    })

    it('hides the Reply button when no onReply handler is provided', () => {
      render(<ReviewItem rating={baseRating()} />)
      expect(screen.queryByText('Reply')).not.toBeInTheDocument()
    })

    it('opens the reply form when the Reply button is clicked', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      expect(screen.getByPlaceholderText('Write your reply...')).toBeInTheDocument()
    })

    it('hides the built-in Admin reply block when showReplies is false', () => {
      render(<ReviewItem rating={baseRating()} showReplies={false} />)
      expect(screen.queryByText('Admin')).not.toBeInTheDocument()
    })

    it('disables the Send Reply button while the reply is empty', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      expect(screen.getByText('Send Reply').closest('button')).toBeDisabled()
    })

    it('disables the Send Reply button for whitespace-only content', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.change(screen.getByPlaceholderText('Write your reply...'), {
        target: { value: '   ' },
      })
      expect(screen.getByText('Send Reply').closest('button')).toBeDisabled()
    })

    it('enables the Send Reply button once text is typed', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.change(screen.getByPlaceholderText('Write your reply...'), {
        target: { value: 'thanks' },
      })
      expect(screen.getByText('Send Reply').closest('button')).not.toBeDisabled()
    })

    it('calls onReply with (rating id, typed content)', async () => {
      const onReply = vi.fn().mockResolvedValue(undefined)
      render(<ReviewItem rating={baseRating({ id: 'r-77' })} onReply={onReply} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.change(screen.getByPlaceholderText('Write your reply...'), {
        target: { value: 'thanks a lot' },
      })
      fireEvent.click(screen.getByText('Send Reply'))
      await waitFor(() => expect(onReply).toHaveBeenCalledWith('r-77', 'thanks a lot'))
    })

    it('passes the untrimmed reply content to onReply', async () => {
      const onReply = vi.fn().mockResolvedValue(undefined)
      render(<ReviewItem rating={baseRating()} onReply={onReply} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.change(screen.getByPlaceholderText('Write your reply...'), {
        target: { value: '  padded  ' },
      })
      fireEvent.click(screen.getByText('Send Reply'))
      await waitFor(() => expect(onReply).toHaveBeenCalledWith('rating-1', '  padded  '))
    })

    it('shows "Sending..." while the reply promise is pending', async () => {
      let resolveReply: () => void = () => {}
      const onReply = vi.fn(
        () =>
          new Promise<void>(resolve => {
            resolveReply = resolve
          })
      )
      render(<ReviewItem rating={baseRating()} onReply={onReply} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.change(screen.getByPlaceholderText('Write your reply...'), {
        target: { value: 'hi' },
      })
      await act(async () => {
        fireEvent.click(screen.getByText('Send Reply'))
      })
      expect(screen.getByText('Sending...')).toBeInTheDocument()
      expect(screen.queryByText('Send Reply')).toBeNull()
      await act(async () => {
        resolveReply()
      })
    })

    it('closes the reply form after a successful reply', async () => {
      const onReply = vi.fn().mockResolvedValue(undefined)
      render(<ReviewItem rating={baseRating()} onReply={onReply} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.change(screen.getByPlaceholderText('Write your reply...'), {
        target: { value: 'done' },
      })
      await act(async () => {
        fireEvent.click(screen.getByText('Send Reply'))
      })
      expect(screen.queryByPlaceholderText('Write your reply...')).not.toBeInTheDocument()
    })

    it('closes the reply form when Cancel is clicked', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.click(screen.getByText('Cancel'))
      expect(screen.queryByPlaceholderText('Write your reply...')).not.toBeInTheDocument()
    })

    it('re-opens the reply form after Cancel when Reply is clicked again', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.click(screen.getByText('Cancel'))
      fireEvent.click(screen.getByText('Reply'))
      expect(screen.getByPlaceholderText('Write your reply...')).toBeInTheDocument()
    })

    it('does not submit when the reply content is empty', async () => {
      const onReply = vi.fn().mockResolvedValue(undefined)
      render(<ReviewItem rating={baseRating()} onReply={onReply} />)
      fireEvent.click(screen.getByText('Reply'))
      fireEvent.click(screen.getByText('Send Reply'))
      await waitFor(() => expect(onReply).not.toHaveBeenCalled())
    })
  })

  // -------------------------------------------------------------------
  // 10. Styling branches
  // -------------------------------------------------------------------
  describe('styling branches', () => {
    it('uses the highlighted blue style for the helpful button when is_helpful is true', () => {
      const { container } = render(<ReviewItem rating={baseRating({ is_helpful: true })} />)
      const cls = helpfulButton(container).className
      expect(cls).toContain('bg-blue-50')
      expect(cls).toContain('text-blue-600')
    })

    it('uses the neutral zinc style for the helpful button when is_helpful is false', () => {
      const { container } = render(<ReviewItem rating={baseRating({ is_helpful: false })} />)
      const cls = helpfulButton(container).className
      expect(cls).toContain('text-zinc-600')
      expect(cls).not.toContain('bg-blue-50')
    })

    it('fills the thumbs-up icon when the rating is helpful', () => {
      const { container } = render(<ReviewItem rating={baseRating({ is_helpful: true })} />)
      expect(iconEl(container, 'ThumbsUp').className).toContain('fill-current')
    })

    it('does not fill the thumbs-up icon when the rating is not helpful', () => {
      const { container } = render(<ReviewItem rating={baseRating({ is_helpful: false })} />)
      expect(iconEl(container, 'ThumbsUp').className).not.toContain('fill-current')
    })

    it('renders the not-helpful thumbs-up rotated by 180 degrees', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      const thumbs = container.querySelectorAll('[data-lucide="ThumbsUp"]')
      expect(thumbs).toHaveLength(2)
      expect((thumbs[1] as HTMLElement).className).toContain('rotate-180')
    })

    it('appends a custom className to the root element', () => {
      const { container } = render(<ReviewItem rating={baseRating()} className="my-custom" />)
      expect(container.firstChild).toHaveClass('my-custom')
      expect(container.firstChild).toHaveClass('border-b')
    })

    it('keeps the default root classes when no className is given', () => {
      const { container } = render(<ReviewItem rating={baseRating()} />)
      expect(container.firstChild).toHaveClass('border-b')
      expect(container.firstChild).toHaveClass('py-6')
    })
  })

  // -------------------------------------------------------------------
  // 11. Accessibility surface
  // -------------------------------------------------------------------
  describe('accessibility surface', () => {
    it('exposes the action controls as real buttons', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      expect(screen.getAllByRole('button').length).toBeGreaterThanOrEqual(3)
    })

    it('gives the images an accessible alt attribute', () => {
      const { container } = render(
        <ReviewItem rating={baseRating({ images: ['https://x.test/a.png'] })} />
      )
      expect(container.querySelector('img')?.getAttribute('alt')).toBe('Review image 1')
    })

    it('adds no aria-* attributes (the component declares none)', () => {
      const { container } = render(
        <ReviewItem rating={baseRating({ images: ['https://x.test/a.png'] })} />
      )
      expect(container.querySelector('[aria-label]')).toBeNull()
      expect(container.querySelector('[aria-describedby]')).toBeNull()
    })

    it('exposes the reply textarea with a placeholder', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      expect(screen.getByPlaceholderText('Write your reply...')).toBeInTheDocument()
    })

    it('renders the reply textarea with rows=3', () => {
      render(<ReviewItem rating={baseRating()} onReply={vi.fn()} />)
      fireEvent.click(screen.getByText('Reply'))
      expect(screen.getByPlaceholderText('Write your reply...')).toHaveAttribute('rows', '3')
    })
  })
})
