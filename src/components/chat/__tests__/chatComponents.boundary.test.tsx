/**
 * @fileoverview 聊天组件边界回归测试（第70轮 T432）
 * @description 覆盖 ChatMessage / TeamStatusPanel / ChatInput / QuickActions /
 *          MemberSelector 在边界条件下的行为：
 *          1. Provider 缺失时必须有明确报错（防止有人把 Provider 依赖删掉）
 *          2. 未知 memberId 时不渲染发送者行
 *          3. 空成员列表不崩溃
 *          4. 状态色覆盖全部 status 分支
 *          5. ChatInput 空白输入禁用发送、回车触发发送
 *          6. 长文本 / 特殊字符安全渲染
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChatMessage, TypingIndicator } from '../ChatMessage'
import { TeamStatusPanel } from '../TeamStatusPanel'
import { ChatInput } from '../ChatInput'
import { QuickActions } from '../QuickActions'
import { MemberSelector } from '../MemberSelector'
import { withChatProvider } from './chatTestUtils'
import type { Message, TeamMember } from '../types'

const makeMember = (id: string, overrides: Partial<TeamMember> = {}): TeamMember =>
  ({
    id,
    name: `Member ${id}`,
    emoji: '🤖',
    specialty: '通用',
    status: 'online',
    ...overrides,
  }) as unknown as TeamMember

const makeMessage = (overrides: Partial<Message> = {}): Message => ({
  id: 'm1',
  role: 'assistant',
  content: 'hello',
  timestamp: new Date('2024-01-01T10:30:00Z'),
  ...overrides,
})

describe('聊天组件边界回归', () => {
  describe('ChatProvider 契约', () => {
    it('缺少 ChatProvider 时应抛出 useChatContext 错误', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(() => render(<ChatMessage message={makeMessage()} />)).toThrow(
        /useChatContext must be used within ChatProvider/
      )
      spy.mockRestore()
    })

    it('TeamStatusPanel 缺少 ChatProvider 时同样应报错', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(() => render(<TeamStatusPanel />)).toThrow(
        /useChatContext must be used within ChatProvider/
      )
      spy.mockRestore()
    })
  })

  describe('ChatMessage 边界', () => {
    it('memberId 指向不存在的成员时不应渲染发送者行', () => {
      render(
        withChatProvider(<ChatMessage message={makeMessage({ memberId: 'ghost' })} />, {
          teamMembers: [makeMember('a')],
        })
      )
      expect(screen.queryByText(/Member a/)).not.toBeInTheDocument()
      expect(screen.getByText('hello')).toBeInTheDocument()
    })

    it('memberId 存在时应显示 emoji 与名字', () => {
      render(
        withChatProvider(<ChatMessage message={makeMessage({ memberId: 'a' })} />, {
          teamMembers: [makeMember('a', { name: '小智', emoji: '🧠' })],
        })
      )
      expect(screen.getByText(/小智/)).toBeInTheDocument()
      expect(screen.getByText(/🧠/)).toBeInTheDocument()
    })

    it('user 角色的消息不应显示成员名', () => {
      render(
        withChatProvider(
          <ChatMessage message={makeMessage({ role: 'user', memberId: 'a', content: 'hi' })} />,
          { teamMembers: [makeMember('a', { name: '小智' })] }
        )
      )
      expect(screen.queryByText(/小智/)).not.toBeInTheDocument()
      expect(screen.getByText('hi')).toBeInTheDocument()
    })

    it('空内容消息不应崩溃', () => {
      render(withChatProvider(<ChatMessage message={makeMessage({ content: '' })} />))
      expect(document.querySelector('p')).toBeInTheDocument()
    })

    it('超长内容应完整渲染', () => {
      const long = 'x'.repeat(5000)
      render(withChatProvider(<ChatMessage message={makeMessage({ content: long })} />))
      expect(screen.getByText(long)).toBeInTheDocument()
    })

    it('特殊字符应按纯文本渲染（不执行）', () => {
      const payload = '<script>alert("xss")</script>'
      render(withChatProvider(<ChatMessage message={makeMessage({ content: payload })} />))
      expect(screen.getByText(payload)).toBeInTheDocument()
      expect(document.querySelector('script')).toBeNull()
    })

    it('换行内容应保留（whitespace-pre-wrap）', () => {
      render(withChatProvider(<ChatMessage message={makeMessage({ content: 'line1\nline2' })} />))
      expect(screen.getByText(/line1/)).toBeInTheDocument()
    })

    it('TypingIndicator 应渲染三个跳动圆点', () => {
      const { container } = render(<TypingIndicator />)
      expect(container.querySelectorAll('.animate-bounce').length).toBe(3)
    })
  })

  describe('TeamStatusPanel 边界', () => {
    it('空成员列表不应崩溃', () => {
      render(withChatProvider(<TeamStatusPanel />, { teamMembers: [] }))
      expect(document.querySelector('.grid')).toBeInTheDocument()
    })

    it('每个成员应渲染一个状态点', () => {
      render(
        withChatProvider(<TeamStatusPanel />, {
          teamMembers: [makeMember('a'), makeMember('b'), makeMember('c')],
        })
      )
      expect(document.querySelectorAll('.rounded-full.h-2.w-2').length).toBe(3)
    })

    it('online/working 状态为绿色', () => {
      render(
        withChatProvider(<TeamStatusPanel />, {
          teamMembers: [makeMember('a', { status: 'working' })],
        })
      )
      expect(document.querySelector('.bg-green-500')).not.toBeNull()
    })

    it('busy 状态为黄色', () => {
      render(
        withChatProvider(<TeamStatusPanel />, {
          teamMembers: [makeMember('a', { status: 'busy' })],
        })
      )
      expect(document.querySelector('.bg-yellow-500')).not.toBeNull()
    })

    it('idle 状态为灰色', () => {
      render(
        withChatProvider(<TeamStatusPanel />, {
          teamMembers: [makeMember('a', { status: 'idle' })],
        })
      )
      expect(document.querySelector('.bg-zinc-400')).not.toBeNull()
    })

    it('成员 specialty 应作为 title 属性', () => {
      render(
        withChatProvider(<TeamStatusPanel />, {
          teamMembers: [makeMember('a', { specialty: '数据分析' })],
        })
      )
      expect(screen.getByTitle('数据分析')).toBeInTheDocument()
    })
  })

  describe('ChatInput 边界', () => {
    it('空输入时发送按钮应禁用', () => {
      const ref = { current: null }
      render(<ChatInput value="" onChange={vi.fn()} onSend={vi.fn()} ref={ref} />)
      expect(screen.getByLabelText('发送消息')).toBeDisabled()
    })

    it('纯空格输入时发送按钮应禁用', () => {
      const ref = { current: null }
      render(<ChatInput value="   " onChange={vi.fn()} onSend={vi.fn()} ref={ref} />)
      expect(screen.getByLabelText('发送消息')).toBeDisabled()
    })

    it('有内容时发送按钮可用', () => {
      const ref = { current: null }
      render(<ChatInput value="hi" onChange={vi.fn()} onSend={vi.fn()} ref={ref} />)
      expect(screen.getByLabelText('发送消息')).not.toBeDisabled()
    })

    it('回车应触发 onSend', () => {
      const onSend = vi.fn()
      const ref = { current: null }
      render(<ChatInput value="hi" onChange={vi.fn()} onSend={onSend} ref={ref} />)
      fireEvent.keyPress(screen.getByPlaceholderText('输入消息...'), { key: 'Enter', charCode: 13 })
      expect(onSend).toHaveBeenCalled()
    })

    it('非回车键不应触发 onSend', () => {
      const onSend = vi.fn()
      const ref = { current: null }
      render(<ChatInput value="hi" onChange={vi.fn()} onSend={onSend} ref={ref} />)
      fireEvent.keyPress(screen.getByPlaceholderText('输入消息...'), { key: 'a', charCode: 65 })
      expect(onSend).not.toHaveBeenCalled()
    })

    it('点击发送按钮应触发 onSend', () => {
      const onSend = vi.fn()
      const ref = { current: null }
      render(<ChatInput value="hi" onChange={vi.fn()} onSend={onSend} ref={ref} />)
      fireEvent.click(screen.getByLabelText('发送消息'))
      expect(onSend).toHaveBeenCalled()
    })

    it('输入变化应调用 onChange 并传新值', () => {
      const onChange = vi.fn()
      const ref = { current: null }
      render(<ChatInput value="" onChange={onChange} onSend={vi.fn()} ref={ref} />)
      fireEvent.change(screen.getByPlaceholderText('输入消息...'), { target: { value: 'abc' } })
      expect(onChange).toHaveBeenCalledWith('abc')
    })
  })

  describe('QuickActions 边界', () => {
    it('应渲染全部快捷操作', () => {
      render(<QuickActions actions={['查状态', '写报告']} onAction={vi.fn()} />)
      expect(screen.getByText('查状态')).toBeInTheDocument()
      expect(screen.getByText('写报告')).toBeInTheDocument()
    })

    it('空列表不应崩溃', () => {
      render(<QuickActions actions={[]} onAction={vi.fn()} />)
      expect(document.body).toBeInTheDocument()
    })

    it('点击应回调对应 action', () => {
      const onAction = vi.fn()
      render(<QuickActions actions={['查状态']} onAction={onAction} />)
      fireEvent.click(screen.getByText('查状态'))
      expect(onAction).toHaveBeenCalledWith('查状态')
    })
  })

  describe('MemberSelector 边界', () => {
    it('关闭状态时不应渲染成员列表', () => {
      render(
        <MemberSelector
          teamMembers={[makeMember('a')]}
          selectedMemberId=""
          onSelect={vi.fn()}
          isOpen={false}
          onToggle={vi.fn()}
        />
      )
      expect(screen.queryByText(/Member a/)).not.toBeInTheDocument()
    })

    it('打开状态时应渲染成员列表', () => {
      render(
        <MemberSelector
          teamMembers={[makeMember('a')]}
          selectedMemberId=""
          onSelect={vi.fn()}
          isOpen
          onToggle={vi.fn()}
        />
      )
      expect(screen.getByText(/Member a/)).toBeInTheDocument()
    })
  })
})
