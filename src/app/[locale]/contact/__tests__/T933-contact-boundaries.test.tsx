import { cleanup, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createPageErrorBoundary, ContactError } from '@/components/errors/ErrorBoundaryFactory'
import ContactPageLoading from '../loading'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}))

vi.mock('@sentry/nextjs', () => ({
  withScope: (cb: (scope: { setTag: () => void; setExtra: () => void }) => void) =>
    cb({ setTag: () => undefined, setExtra: () => undefined }),
  captureException: vi.fn(),
}))

vi.mock('@/components/PageLoadingTemplate', () => ({
  default: () => <div data-testid="contact-loading-mock">Loading...</div>,
}))

function makeError(message = 'Simulated error') {
  return new Error(message)
}

describe('T933 Contact Page Boundaries Tests', () => {
  afterEach(cleanup)

  it('renders ContactError component for error boundary', () => {
    const PageError = createPageErrorBoundary('联系我们页面加载失败')
    const error = makeError()

    render(<PageError error={error} reset={() => {}} />)

    expect(screen.getByText('联系我们页面加载失败')).toBeInTheDocument()
    expect(screen.getByText('Simulated error')).toBeInTheDocument()
    expect(screen.queryByText('出现了一些问题')).not.toBeInTheDocument()
  })

  it('renders predefined ContactError with its fixed title', () => {
    render(<ContactError error={makeError()} reset={() => {}} />)
    expect(screen.getByText('联系我们页面加载失败')).toBeInTheDocument()
  })

  it('renders loading state for contact loading page', () => {
    render(<ContactPageLoading />)
    expect(screen.getByTestId('contact-loading-mock')).toBeInTheDocument()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
  })
})
