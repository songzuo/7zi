import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AnalyticsErrorBoundary, withAnalyticsErrorBoundary } from '../ErrorBoundary'

const pushMock = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
}))

let shouldThrow = false

function Bomb(): React.ReactElement {
  if (shouldThrow) throw new Error('kaboom')
  return <div>healthy child</div>
}

interface SentryLike {
  captureException: ReturnType<typeof vi.fn>
}

function installSentry(): SentryLike {
  const sentry: SentryLike = { captureException: vi.fn() }
  ;(window as unknown as { Sentry?: SentryLike }).Sentry = sentry
  return sentry
}

describe('AnalyticsErrorBoundary', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    shouldThrow = false
    pushMock.mockClear()
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    delete (window as unknown as { Sentry?: SentryLike }).Sentry
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
    delete (window as unknown as { Sentry?: SentryLike }).Sentry
  })

  it('renders children when no error', () => {
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(screen.getByText('healthy child')).toBeTruthy()
  })

  it('renders default fallback UI when child throws', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(screen.getByText('Something went wrong')).toBeTruthy()
    expect(screen.getByText(/encountered an error/i)).toBeTruthy()
    expect(screen.queryByText('healthy child')).toBeNull()
  })

  it('default fallback exposes Try Again and Go Home buttons', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /go home/i })).toBeTruthy()
  })

  it('uses custom fallback instead of default UI', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary fallback={<div>custom fallback</div>}>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(screen.getByText('custom fallback')).toBeTruthy()
    expect(screen.queryByText('Something went wrong')).toBeNull()
  })

  it('calls onError with the thrown error and errorInfo', () => {
    shouldThrow = true
    const onError = vi.fn()
    render(
      <AnalyticsErrorBoundary onError={onError}>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(onError).toHaveBeenCalledTimes(1)
    const [err, info] = onError.mock.calls[0] as [Error, { componentStack: string }]
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe('kaboom')
    expect(typeof info.componentStack).toBe('string')
  })

  it('does not call onError for healthy children', () => {
    const onError = vi.fn()
    render(
      <AnalyticsErrorBoundary onError={onError}>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(onError).not.toHaveBeenCalled()
  })

  it('logs caught error to console.error', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(consoleErrorSpy).toHaveBeenCalled()
    const flat = consoleErrorSpy.mock.calls
      .map((c: unknown[]) => c.map((a: unknown) => String(a)).join(' '))
      .join(' | ')
    expect(flat).toContain('AnalyticsErrorBoundary')
  })

  it('reports to Sentry when window.Sentry present', () => {
    const sentry = installSentry()
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(sentry.captureException).toHaveBeenCalledTimes(1)
    const [err, opts] = sentry.captureException.mock.calls[0] as [
      Error,
      { contexts: { react: { componentStack: string } } },
    ]
    expect(err.message).toBe('kaboom')
    expect(typeof opts.contexts.react.componentStack).toBe('string')
  })

  it('works without Sentry installed (no crash)', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(screen.getByText('Something went wrong')).toBeTruthy()
  })

  it('Try Again resets error state so healthy child renders again', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(screen.getByText('Something went wrong')).toBeTruthy()
    shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(screen.getByText('healthy child')).toBeTruthy()
  })

  it('Try Again with still-throwing child falls back again', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(screen.getByText('Something went wrong')).toBeTruthy()
  })

  it('Go Home pushes root path via router', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    fireEvent.click(screen.getByRole('button', { name: /go home/i }))
    expect(pushMock).toHaveBeenCalledWith('/')
  })

  it('renders arbitrary nested healthy children', () => {
    render(
      <AnalyticsErrorBoundary>
        <div>
          <span>one</span>
          <span>two</span>
        </div>
      </AnalyticsErrorBoundary>,
    )
    expect(screen.getByText('one')).toBeTruthy()
    expect(screen.getByText('two')).toBeTruthy()
  })

  it('dev-only details are hidden outside development env (lock)', () => {
    shouldThrow = true
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(screen.queryByText(/Error Details/)).toBeNull()
    expect(screen.queryByText(/kaboom/)).toBeNull()
  })

  it('recovers independently per mounted instance', () => {
    shouldThrow = true
    const first = render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    shouldThrow = false
    render(
      <AnalyticsErrorBoundary>
        <Bomb />
      </AnalyticsErrorBoundary>,
    )
    expect(first.getByText('Something went wrong')).toBeTruthy()
    expect(screen.getByText('healthy child')).toBeTruthy()
  })
})

describe('withAnalyticsErrorBoundary', () => {
  beforeEach(() => {
    shouldThrow = false
    pushMock.mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => vi.restoreAllMocks())

  it('wrapped component renders normally with props', () => {
    function Greeter(props: { name: string }): React.ReactElement {
      return <div>{`hello ${props.name}`}</div>
    }
    const Wrapped = withAnalyticsErrorBoundary(Greeter)
    render(<Wrapped name="world" />)
    expect(screen.getByText('hello world')).toBeTruthy()
  })

  it('wrapped throwing component shows default fallback', () => {
    shouldThrow = true
    const Wrapped = withAnalyticsErrorBoundary(Bomb)
    render(<Wrapped />)
    expect(screen.getByText('Something went wrong')).toBeTruthy()
  })

  it('wrapped component uses provided fallback', () => {
    shouldThrow = true
    const Wrapped = withAnalyticsErrorBoundary(Bomb, <div>wrapped fallback</div>)
    render(<Wrapped />)
    expect(screen.getByText('wrapped fallback')).toBeTruthy()
  })

  it('wrapped component forwards onError handler', () => {
    shouldThrow = true
    const onError = vi.fn()
    const Wrapped = withAnalyticsErrorBoundary(Bomb, undefined, onError)
    render(<Wrapped />)
    expect(onError).toHaveBeenCalledTimes(1)
    expect((onError.mock.calls[0]?.[0] as Error).message).toBe('kaboom')
  })

  it('wrapped Go Home still routes to root', () => {
    shouldThrow = true
    const Wrapped = withAnalyticsErrorBoundary(Bomb)
    render(<Wrapped />)
    fireEvent.click(screen.getByRole('button', { name: /go home/i }))
    expect(pushMock).toHaveBeenCalledWith('/')
  })
})
