/**
 * ErrorFallback Component Tests
 * 错误回退组件测试
 */

import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import {
  SimpleErrorFallback,
  FullErrorFallback,
  CardErrorFallback,
  ErrorFallback,
} from '../ErrorFallback'
import type { RetryResult } from '@/lib/error-reporting/retry'

// Mock logger
vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}))

// Mock addErrorLog
vi.mock('@/lib/error-reporting/error-log-history', () => ({
  addErrorLog: vi.fn().mockResolvedValue(undefined),
}))

// Mock withRetry
vi.mock('@/lib/error-reporting/retry', () => ({
  withRetry: vi.fn(),
}))

describe('ErrorFallback Components', () => {
  const mockError = new Error('Test error')
  const mockErrorInfo = {
    componentStack: 'at Component\n  at ErrorBoundary\n  at App',
  }

  describe('SimpleErrorFallback', () => {
    it('should render error message', () => {
      render(
        <SimpleErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={vi.fn()} />
      )

      expect(screen.getByText('Something went wrong')).toBeInTheDocument()
    })

    it('should call resetError when Try Again is clicked', () => {
      const resetError = vi.fn()
      render(
        <SimpleErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={resetError} />
      )

      const tryAgainButton = screen.getByText('Try Again')
      fireEvent.click(tryAgainButton)

      expect(resetError).toHaveBeenCalledTimes(1)
    })
  })

  describe('FullErrorFallback', () => {
    it('should render title and message', () => {
      render(
        <FullErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={vi.fn()}
          config={{ title: 'Custom Title', message: 'Custom message' }}
        />
      )

      expect(screen.getByText('Custom Title')).toBeInTheDocument()
      expect(screen.getByText('Custom message')).toBeInTheDocument()
    })

    it('should show error details when toggle is clicked', () => {
      render(
        <FullErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={vi.fn()}
          config={{ showErrorDetails: true }}
        />
      )

      // 依据实现（ErrorFallback.tsx:139-141 / 300-315）：
      // showDetails 初值 = config.showErrorDetails ?? NODE_ENV === 'development'，
      // 显式传 showErrorDetails: true → 初值即 true → 按钮文案已经是 'Hide Error Details'，
      // 详情区（Error Information + 错误信息）默认就是展开的。
      // 原用例误以为初始是 'Show Error Details'（折叠态），因此找不到元素。
      const toggleButton = screen.getByText('Hide Error Details')
      expect(screen.getByText('Error Information')).toBeInTheDocument()
      expect(screen.getByText('Error: Test error')).toBeInTheDocument()

      // 点击后折叠：按钮变回 'Show Error Details'，详情区消失
      fireEvent.click(toggleButton)

      expect(screen.getByText('Show Error Details')).toBeInTheDocument()
      expect(screen.queryByText('Error Information')).not.toBeInTheDocument()
    })

    it('should copy error when Copy button is clicked', async () => {
      const mockWriteText = vi.fn().mockResolvedValue(undefined)
      Object.assign(navigator, { clipboard: { writeText: mockWriteText } })

      render(
        <FullErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={vi.fn()}
          config={{ showErrorDetails: true }}
        />
      )

      // 依据实现（ErrorFallback.tsx:139-141）：showErrorDetails: true → 详情默认展开，
      // 按钮文案已是 'Hide Error Details'，无需再点一次（点了反而会折叠掉 Copy 按钮）。
      expect(screen.getByText('Hide Error Details')).toBeInTheDocument()

      const copyButton = screen.getByText('Copy')
      fireEvent.click(copyButton)

      await waitFor(() => {
        expect(screen.getByText('Copied')).toBeInTheDocument()
      })

      expect(mockWriteText).toHaveBeenCalledWith(expect.stringContaining('Test error'))
    })

    it('should call onRetry and resetError when retry button is clicked', async () => {
      const { withRetry } = await import('@/lib/error-reporting/retry')
      const resetError = vi.fn()
      const onRetry = vi.fn().mockResolvedValue(undefined)

      vi.mocked(withRetry).mockImplementation(async (fn: () => Promise<unknown>) => {
        // 操作本身会抛出 'Success' 以触发组件的成功分支，这里保持原行为：
        // 先 await 操作（抛错则直接向上传播），未抛错时返回合法 RetryResult。
        await fn()
        return { success: true, attempts: 1, totalTime: 0 }
      })

      render(
        <FullErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={resetError}
          config={{
            retryConfig: { maxAttempts: 3 },
            onRetry,
          }}
        />
      )

      const retryButton = screen.getByText('Try Again')
      fireEvent.click(retryButton)

      await waitFor(() => {
        expect(onRetry).toHaveBeenCalled()
      })

      expect(resetError).toHaveBeenCalled()
    })

    it('should show retry status and error', async () => {
      const { withRetry } = await import('@/lib/error-reporting/retry')
      const resetError = vi.fn()

      vi.mocked(withRetry).mockResolvedValue({
        success: false,
        error: new Error('Retry failed'),
        attempts: 3,
        totalTime: 1000,
      })

      render(
        <FullErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={resetError}
          config={{
            retryConfig: { maxAttempts: 3 },
          }}
        />
      )

      const retryButton = screen.getByText('Try Again')
      fireEvent.click(retryButton)

      await waitFor(() => {
        expect(screen.getByText('Retry Failed')).toBeInTheDocument()
      })

      // 依据实现（ErrorFallback.tsx:283-286）：文案取 retryError.message，
      // 仅当 message 为空时才回退到 'An error occurred while attempting to recover.'。
      // 这里 mock 的错误是 new Error('Retry failed')，所以展示的是 'Retry failed'。
      expect(screen.getByText('Retry failed')).toBeInTheDocument()
    })

    it('should show retrying state while retrying', async () => {
      const { withRetry } = await import('@/lib/error-reporting/retry')
      const resetError = vi.fn()

      let resolveRetry!: (value: RetryResult<unknown>) => void
      const retryPromise = new Promise<RetryResult<unknown>>(resolve => {
        resolveRetry = resolve
      })

      vi.mocked(withRetry).mockReturnValue(retryPromise)

      render(
        <FullErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={resetError}
          config={{
            retryConfig: { maxAttempts: 3 },
          }}
        />
      )

      const retryButton = screen.getByText('Try Again')
      fireEvent.click(retryButton)

      expect(screen.getByText('Retrying...')).toBeInTheDocument()

      resolveRetry!({
        success: true,
        data: undefined,
        attempts: 1,
        totalTime: 100,
      })
    })

    it('should refresh page when Refresh Page is clicked', () => {
      const reloadMock = vi.fn()
      Object.defineProperty(window, 'location', {
        value: { reload: reloadMock, href: '/' },
        writable: true,
      })

      render(<FullErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={vi.fn()} />)

      const refreshButton = screen.getByText('Refresh Page')
      fireEvent.click(refreshButton)

      expect(reloadMock).toHaveBeenCalledTimes(1)
    })

    it('should go back when Go Back is clicked', () => {
      const mockHistory = { back: vi.fn(), length: 2 }
      Object.defineProperty(window, 'history', { value: mockHistory, writable: true })
      Object.defineProperty(window, 'location', { value: { href: '/test' }, writable: true })

      render(<FullErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={vi.fn()} />)

      const goBackButton = screen.getByText('Go Back')
      fireEvent.click(goBackButton)

      expect(mockHistory.back).toHaveBeenCalledTimes(1)
    })

    it('should navigate to home when Go to Home is clicked', () => {
      const hrefMock = { value: '/test' }
      Object.defineProperty(window, 'location', {
        value: { href: hrefMock.value },
        writable: true,
      })

      render(<FullErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={vi.fn()} />)

      const homeButton = screen.getByText('Go to Home')
      fireEvent.click(homeButton)

      expect(window.location.href).toBe('/')
    })

    it('should render additional actions', () => {
      const customAction = vi.fn()

      render(
        <FullErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={vi.fn()}
          config={{
            additionalActions: [{ label: 'Custom Action', onClick: customAction, icon: '🎯' }],
          }}
        />
      )

      // 依据实现（ErrorFallback.tsx:399-410）：自定义动作按钮的内容是
      // `{action.icon}{action.label}` 两个相邻文本节点，按钮 textContent 为
      // "🎯Custom Action"。testing-library 的 getNodeText 只取元素的文本内容，
      // 精确字符串 'Custom Action' / '🎯' 都匹配不上 → 改用正则 / 自定义匹配器。
      const customButton = screen.getByRole('button', { name: /Custom Action/ })
      expect(customButton).toBeInTheDocument()
      expect(customButton.textContent).toContain('🎯')

      fireEvent.click(customButton)
      expect(customAction).toHaveBeenCalled()
    })

    it('should disable buttons while retrying', async () => {
      const { withRetry } = await import('@/lib/error-reporting/retry')

      let resolveRetry!: (value: RetryResult<unknown>) => void
      const retryPromise = new Promise<RetryResult<unknown>>(resolve => {
        resolveRetry = resolve
      })

      vi.mocked(withRetry).mockReturnValue(retryPromise)

      render(<FullErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={vi.fn()} />)

      const retryButton = screen.getByText('Try Again')
      fireEvent.click(retryButton)

      await waitFor(() => {
        expect(screen.getByText('Retrying...')).toBeInTheDocument()
      })

      // Check that other buttons are disabled
      const refreshButton = screen.getByText('Refresh Page')
      expect(refreshButton).toBeDisabled()

      resolveRetry!({
        success: true,
        data: undefined,
        attempts: 1,
        totalTime: 100,
      })
    })
  })

  describe('CardErrorFallback', () => {
    it('should render card-style error UI', () => {
      render(
        <CardErrorFallback
          error={mockError}
          errorInfo={mockErrorInfo}
          resetError={vi.fn()}
          config={{ title: 'Card Error', message: 'Card message' }}
        />
      )

      expect(screen.getByText('Card Error')).toBeInTheDocument()
      expect(screen.getByText('Card message')).toBeInTheDocument()
    })

    it('should call resetError when Retry is clicked', () => {
      const resetError = vi.fn()
      render(
        <CardErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={resetError} />
      )

      const retryButton = screen.getByText('Retry')
      fireEvent.click(retryButton)

      expect(resetError).toHaveBeenCalledTimes(1)
    })
  })

  describe('ErrorFallback (default)', () => {
    it('should render FullErrorFallback by default', () => {
      render(<ErrorFallback error={mockError} errorInfo={mockErrorInfo} resetError={vi.fn()} />)

      expect(screen.getByText('Something went wrong')).toBeInTheDocument()
      expect(screen.getByText('Try Again')).toBeInTheDocument()
      expect(screen.getByText('Refresh Page')).toBeInTheDocument()
    })
  })
})
