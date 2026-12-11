/**
 * T634 回归：三个已确认缺 Esc 的 Modal 按 Esc 关闭，关闭/卸载后监听清理
 */
import { render, fireEvent } from '@testing-library/react'
import { vi, describe, it, expect } from 'vitest'
import React from 'react'
import { FeedbackModal } from '../FeedbackModal'
import { EnhancedFeedbackModal } from '../EnhancedFeedbackModal'
import { RoomCreateModal } from '../dashboard/RoomCreateModal'

const noop = () => {}

function pressEscape() {
  fireEvent.keyDown(document, { key: 'Escape' })
}

describe('Modal Esc 关闭 (T634)', () => {
  it('FeedbackModal 按 Esc 调用 onClose', () => {
    const onClose = vi.fn()
    render(<FeedbackModal isOpen onClose={onClose} onSubmit={noop} />)
    pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('FeedbackModal 关闭后 Esc 不再触发（监听已清理）', () => {
    const onClose = vi.fn()
    const { rerender } = render(<FeedbackModal isOpen onClose={onClose} onSubmit={noop} />)
    rerender(<FeedbackModal isOpen={false} onClose={onClose} onSubmit={noop} />)
    pressEscape()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('EnhancedFeedbackModal 按 Esc 调用 onClose', () => {
    const onClose = vi.fn()
    render(<EnhancedFeedbackModal isOpen onClose={onClose} onSubmit={async () => {}} />)
    pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('RoomCreateModal 按 Esc 调用 onClose', () => {
    const onClose = vi.fn()
    render(<RoomCreateModal isOpen onClose={onClose} onSubmit={noop} />)
    pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('RoomCreateModal 非 Esc 按键不关闭', () => {
    const onClose = vi.fn()
    render(<RoomCreateModal isOpen onClose={onClose} onSubmit={noop} />)
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(onClose).not.toHaveBeenCalled()
  })
})
