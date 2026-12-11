/**
 * @fileoverview 聊天组件测试用 Provider 包装器
 * @description ChatMessage / TeamStatusPanel 等组件依赖 @/contexts/ChatContext，
 * 测试必须用真实 ChatProvider 包裹，否则会抛
 * `Error: useChatContext must be used within ChatProvider`。
 *
 * 注意：这里只做「包装」，不 mock context —— 保证测试走的是生产代码路径。
 */
import { ReactNode } from 'react'
import { ChatProvider } from '@/contexts/ChatContext'
import type { Message, TeamMember } from '../types'

/** 生成一个可用的 ChatProvider 包装器 */
export function withChatProvider(
  children: ReactNode,
  options: {
    teamMembers?: TeamMember[]
    messages?: Message[]
    inputValue?: string
    isTyping?: boolean
    selectedMemberId?: string
  } = {}
) {
  const {
    teamMembers = [],
    messages = [],
    inputValue = '',
    isTyping = false,
    selectedMemberId = '',
  } = options

  return (
    <ChatProvider
      teamMembers={teamMembers}
      messages={messages}
      inputValue={inputValue}
      isTyping={isTyping}
      selectedMemberId={selectedMemberId}
      setInputValue={() => {}}
      handleSend={() => {}}
      handleQuickAction={() => {}}
      setSelectedMemberId={() => {}}
    >
      {children}
    </ChatProvider>
  )
}
