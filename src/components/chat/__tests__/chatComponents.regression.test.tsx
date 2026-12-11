/**
 * @fileoverview 聊天组件回归测试
 * @description 覆盖 ChatHeader / ChatInput / QuickActions / MemberSelector /
 * TypingIndicator 以及 ChatProvider 集成行为，防止再次出现
 * 「组件依赖 context 但测试未包 Provider」类回归。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChatHeader } from '../ChatHeader'
import { ChatInput } from '../ChatInput'
import { QuickActions } from '../QuickActions'
import { MemberSelector } from '../MemberSelector'
import { TypingIndicator } from '../ChatMessage'
import { withChatProvider } from './chatTestUtils'
import type { TeamMember } from '../types'

const members: TeamMember[] = [
  {
    id: '1',
    name: '张三',
    role: 'Frontend',
    emoji: '👨‍💻',
    status: 'online',
    specialty: '前端开发',
  },
  {
    id: '2',
    name: '李四',
    role: 'Backend',
    emoji: '👩‍🔬',
    status: 'busy',
    specialty: '后端开发',
  },
  {
    id: '3',
    name: '王五',
    role: 'QA',
    emoji: '🧪',
    status: 'working',
    specialty: '测试',
  },
]

describe('ChatHeader', () => {
  const renderHeader = (overrides: Partial<Parameters<typeof ChatHeader>[0]> = {}) =>
    render(
      withChatProvider(
        <ChatHeader
          showTeamStatus={false}
          onToggleTeamStatus={() => {}}
          showMemberSelector={false}
          onToggleMemberSelector={() => {}}
          {...overrides}
        />,
        { teamMembers: members }
      )
    )

  it('应该渲染标题与机器人图标', () => {
    renderHeader()
    expect(screen.getByText('7zi AI 助手')).toBeInTheDocument()
    expect(screen.getByText('🤖')).toBeInTheDocument()
  })

  it('应该显示在线成员数量（online + working 都算在线）', () => {
    renderHeader()
    // members 中 online=1, working=1 → 2
    expect(screen.getByText('2 位成员在线')).toBeInTheDocument()
  })

  it('应该在 showTeamStatus=false 时显示"团队状态"按钮', () => {
    renderHeader({ showTeamStatus: false })
    expect(screen.getByText('团队状态')).toBeInTheDocument()
  })

  it('应该在 showTeamStatus=true 时显示"隐藏状态"按钮并触发回调', () => {
    const onToggle = vi.fn()
    renderHeader({ showTeamStatus: true, onToggleTeamStatus: onToggle })
    const btn = screen.getByText('隐藏状态')
    fireEvent.click(btn)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('展开成员选择器后应显示全部成员选项', () => {
    renderHeader({ showMemberSelector: true })
    expect(screen.getByText('🤖 全部成员')).toBeInTheDocument()
    expect(screen.getByText('张三')).toBeInTheDocument()
  })
})

describe('MemberSelector', () => {
  const baseProps = {
    teamMembers: members,
    selectedMemberId: '',
    onSelect: vi.fn(),
    isOpen: false,
    onToggle: vi.fn(),
  }

  it('未选中成员时显示"全部成员"', () => {
    render(<MemberSelector {...baseProps} />)
    expect(screen.getByText('全部成员')).toBeInTheDocument()
  })

  it('选中成员时显示该成员名称与 emoji', () => {
    render(<MemberSelector {...baseProps} selectedMemberId="1" />)
    expect(screen.getByText(/张三/)).toBeInTheDocument()
    expect(screen.getByText(/👨‍💻/)).toBeInTheDocument()
  })

  it('关闭状态下不应渲染下拉列表', () => {
    render(<MemberSelector {...baseProps} />)
    expect(screen.queryByText('🤖 全部成员')).not.toBeInTheDocument()
  })

  it('点击成员应回调 onSelect 并带上成员 id', () => {
    const onSelect = vi.fn()
    render(<MemberSelector {...baseProps} isOpen={true} onSelect={onSelect} />)
    fireEvent.click(screen.getByText('李四'))
    expect(onSelect).toHaveBeenCalledWith('2')
  })

  it('点击"全部成员"应回调 onSelect 传空字符串', () => {
    const onSelect = vi.fn()
    render(<MemberSelector {...baseProps} isOpen={true} onSelect={onSelect} />)
    fireEvent.click(screen.getByText('🤖 全部成员'))
    expect(onSelect).toHaveBeenCalledWith('')
  })
})

describe('ChatInput', () => {
  it('输入内容应触发 onChange', () => {
    const onChange = vi.fn()
    render(<ChatInput value="" onChange={onChange} onSend={() => {}} />)
    fireEvent.change(screen.getByPlaceholderText('输入消息...'), {
      target: { value: 'hi' },
    })
    expect(onChange).toHaveBeenCalledWith('hi')
  })

  it('点击发送按钮应触发 onSend', () => {
    const onSend = vi.fn()
    render(<ChatInput value="hello" onChange={() => {}} onSend={onSend} />)
    fireEvent.click(screen.getByLabelText('发送消息'))
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('按回车应触发 onSend', () => {
    const onSend = vi.fn()
    render(<ChatInput value="hello" onChange={() => {}} onSend={onSend} />)
    fireEvent.keyPress(screen.getByPlaceholderText('输入消息...'), {
      key: 'Enter',
      charCode: 13,
    })
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('空内容时发送按钮应禁用', () => {
    render(<ChatInput value="   " onChange={() => {}} onSend={() => {}} />)
    expect(screen.getByLabelText('发送消息')).toBeDisabled()
  })

  it('有内容时发送按钮应可用', () => {
    render(<ChatInput value="x" onChange={() => {}} onSend={() => {}} />)
    expect(screen.getByLabelText('发送消息')).not.toBeDisabled()
  })
})

describe('QuickActions', () => {
  it('应该渲染所有快捷操作按钮', () => {
    render(<QuickActions actions={['总结', '翻译']} onAction={() => {}} />)
    expect(screen.getByText('总结')).toBeInTheDocument()
    expect(screen.getByText('翻译')).toBeInTheDocument()
  })

  it('点击按钮应回调 onAction 并带上对应文本', () => {
    const onAction = vi.fn()
    render(<QuickActions actions={['总结']} onAction={onAction} />)
    fireEvent.click(screen.getByText('总结'))
    expect(onAction).toHaveBeenCalledWith('总结')
  })
})

describe('TypingIndicator', () => {
  it('应该渲染三个打字动画点', () => {
    const { container } = render(<TypingIndicator />)
    expect(container.querySelectorAll('.animate-bounce').length).toBe(3)
  })
})

describe('ChatProvider 集成', () => {
  it('在无 Provider 时应抛错（保证实现仍依赖 context）', () => {
    expect(() => render(<ChatHeader showTeamStatus={false} onToggleTeamStatus={() => {}} showMemberSelector={false} onToggleMemberSelector={() => {}} />)).toThrow(
      /must be used within ChatProvider/
    )
  })
})
