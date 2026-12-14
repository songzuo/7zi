/**
 * Tests for LazyLoadImage component
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LazyLoadImage from '../LazyLoadImage'

// Mock IntersectionObserver
// 依据实现（LazyLoadImage.tsx:60-66）：组件使用 `new IntersectionObserver(callback, opts)`
// —— 必须是可构造函数（constructible）。原先用箭头函数 vi.fn(...) 桩，
// 箭头函数没有 [[Construct]] 内部槽 → 运行时报
// "TypeError: (callback) => ({...}) is not a constructor"。
// 改用 class 桩：既能 new，又能把 callback 收集起来供用例手动触发。
const observerCallbacks: IntersectionObserverCallback[] = []

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null
  readonly rootMargin: string = '50px'
  readonly thresholds: ReadonlyArray<number> = [0.01]
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
  takeRecords = vi.fn(() => [] as IntersectionObserverEntry[])

  constructor(callback: IntersectionObserverCallback) {
    observerCallbacks.push(callback)
  }
}

vi.stubGlobal('IntersectionObserver', MockIntersectionObserver)

describe('LazyLoadImage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    observerCallbacks.length = 0
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  it('renders with placeholder when image is loading', () => {
    render(
      <LazyLoadImage
        src="test-image.jpg"
        alt="Test Image"
        placeholder="data:image/svg+xml;base64,test"
      />
    )

    // 依据实现（LazyLoadImage.tsx:116-126）：未加载且未出错时渲染 placeholder <img alt="">，
    // 它带 aria-hidden="true"，role 被屏蔽 → getByRole('img', { hidden: true }) 仍取不到。
    // 正确做法：按 alt="" 定位这张占位图。
    const placeholder = document.querySelector('img[alt=""]')
    expect(placeholder).toBeInTheDocument()
    expect(placeholder).toHaveAttribute('src', 'data:image/svg+xml;base64,test')
  })

  it('loads image when in viewport', async () => {
    const mockEntry = { isIntersecting: true }

    render(<LazyLoadImage src="test-image.jpg" alt="Test Image" priority={false} />)

    // Simulate intersection：用例桩在构造时收集了 callback
    expect(observerCallbacks.length).toBeGreaterThan(0)
    act(() => {
      observerCallbacks[observerCallbacks.length - 1](
        [mockEntry as unknown as IntersectionObserverEntry],
        {} as IntersectionObserver
      )
    })

    await waitFor(() => {
      const img = screen.getByAltText('Test Image')
      expect(img).toBeInTheDocument()
    })
  })

  it('loads image immediately when priority is true', async () => {
    render(<LazyLoadImage src="test-image.jpg" alt="Test Image" priority={true} />)

    await waitFor(() => {
      const img = screen.getByAltText('Test Image')
      expect(img).toBeInTheDocument()
    })
  })

  it('handles image load error', async () => {
    render(<LazyLoadImage src="test-image.jpg" alt="Test Image" priority={true} />)

    const img = await screen.findByAltText('Test Image')

    // Simulate error
    act(() => {
      img.dispatchEvent(new Event('error'))
    })

    await waitFor(() => {
      const errorIcon = screen.getByRole('img', { name: /Failed to load/i })
      expect(errorIcon).toBeInTheDocument()
    })
  })

  it('applies custom className', () => {
    render(
      <LazyLoadImage
        src="test-image.jpg"
        alt="Test Image"
        className="custom-class"
        priority={true}
      />
    )

    const container = screen.getByRole('img').parentElement
    expect(container).toHaveClass('custom-class')
  })

  it('respects width and height props', () => {
    render(
      <LazyLoadImage
        src="test-image.jpg"
        alt="Test Image"
        width={200}
        height={150}
        priority={true}
      />
    )

    const container = screen.getByRole('img').parentElement
    expect(container).toHaveStyle({ width: '200px', height: '150px' })
  })
})
