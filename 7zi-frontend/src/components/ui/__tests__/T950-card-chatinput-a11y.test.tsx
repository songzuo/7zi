/**
 * T950 — Card 可点击键盘语义 + ChatInput accessible name 回归（R184-C §3.2/§5）
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { Card } from '../Card'
import { Card as SharedCard } from '../../../shared/components/ui/Card'
import { ChatInput } from '../ai-chat/ChatInput'

describe('T950 Card keyboard semantics', () => {
  it('clickable Card gets role=button/tabIndex=0 and Enter/Space trigger click', () => {
    const onClick = vi.fn()
    render(
      <Card clickable onClick={onClick}>
        可点击卡片
      </Card>
    )
    const el = screen.getByRole('button', { name: '可点击卡片' })
    expect(el).toHaveAttribute('tabIndex', '0')
    fireEvent.keyDown(el, { key: 'Enter' })
    fireEvent.keyDown(el, { key: ' ' })
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('non-clickable Card stays a plain div without button role', () => {
    const { container } = render(<Card>普通卡片</Card>)
    expect(container.firstChild).not.toHaveAttribute('role', 'button')
    expect(container.firstChild).not.toHaveAttribute('tabIndex')
  })

  it('keydown from inner real button is not double-triggered', () => {
    const onClick = vi.fn()
    render(
      <Card clickable onClick={onClick}>
        <button type="button" data-testid="inner-btn">
          内部按钮
        </button>
      </Card>
    )
    fireEvent.keyDown(screen.getByTestId('inner-btn'), { key: 'Enter' })
    expect(onClick).not.toHaveBeenCalled()
  })

  it('shared Card gets the same keyboard semantics', () => {
    const onClick = vi.fn()
    render(
      <SharedCard clickable onClick={onClick}>
        共享卡片
      </SharedCard>
    )
    const el = screen.getByRole('button', { name: '共享卡片' })
    fireEvent.keyDown(el, { key: 'Enter' })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('caller onKeyDown is preserved and still triggers click on Enter', () => {
    const onClick = vi.fn()
    const onKeyDown = vi.fn()
    render(
      <Card clickable onClick={onClick} onKeyDown={onKeyDown}>
        卡片
      </Card>
    )
    fireEvent.keyDown(screen.getByRole('button', { name: '卡片' }), { key: 'Enter' })
    expect(onKeyDown).toHaveBeenCalledTimes(1)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe('T950 ChatInput accessible names', () => {
  it('textarea has a default accessible name and send button is labelled', () => {
    render(<ChatInput value="你好" onChange={() => undefined} onSubmit={() => undefined} />)
    expect(screen.getByLabelText('聊天消息输入框')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发送消息' })).toBeInTheDocument()
  })

  it('streaming state exposes an accessible stop button', () => {
    render(
      <ChatInput
        value=""
        onChange={() => undefined}
        onSubmit={() => undefined}
        isStreaming
        onStop={() => undefined}
      />
    )
    expect(screen.getByRole('button', { name: '停止生成' })).toBeInTheDocument()
  })

  it('caller-provided aria-label overrides the default textarea name', () => {
    render(
      <ChatInput
        value=""
        onChange={() => undefined}
        onSubmit={() => undefined}
        aria-label="给 AI 发送消息"
      />
    )
    expect(screen.getByLabelText('给 AI 发送消息')).toBeInTheDocument()
  })
})
