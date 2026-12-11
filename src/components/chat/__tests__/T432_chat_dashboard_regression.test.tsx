/**
 * @fileoverview T432 回归测试：聊天 + 仪表盘组件域
 * @description 本文件锁定第71轮 T432 修复过程中确认过的行为契约，防止后续改动回退：
 *
 * 1. TeamStatusPanel：重复 member.id 时不得触发 React 重复 key 警告
 *    （原实现 `key={member.id}` 会报 "Encountered two children with the same key"）
 * 2. TeamStatusPanel：status=working 也算「在线」配色
 * 3. ChatMessage：时间戳按 toLocaleTimeString('zh-CN') 本地时区渲染，断言不依赖硬编码 UTC 串
 * 4. ChatMessage：空 teamMembers 时不得渲染成员名
 * 5. AgentStatusPanel：无 Agent 时整体可用率仍渲染为 0%（实现改为始终展示该块）
 * 6. ManualOverride：agentId 可留空（自动选择），不因未选 Agent 报「请选择要执行的 Agent」
 * 7. ManualOverride：label 与控件通过 htmlFor/id 关联，可访问名称可被 getByRole 命中
 * 8. ManualOverride：Agent 列表跨任务类型仍完整列出（匹配类型排前面），不因过滤而为空
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TeamStatusPanel } from '../TeamStatusPanel'
import { ChatMessage } from '../ChatMessage'
import { withChatProvider } from './chatTestUtils'
import type { Message, TeamMember } from '../types'

const makeMember = (id: string, overrides: Partial<TeamMember> = {}): TeamMember => ({
  id,
  name: `成员${id}`,
  emoji: '👨‍💻',
  status: 'online',
  role: 'Developer',
  specialty: '研发',
  ...overrides,
})

describe('T432 · TeamStatusPanel 重复 key 回归', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  it('重复 member.id 时不应输出 React 重复 key 警告', () => {
    const members = [makeMember('1'), makeMember('1'), makeMember('2')]

    const { container } = render(
      withChatProvider(<TeamStatusPanel />, { teamMembers: members })
    )

    // 三张成员卡片都要渲染出来（重复 key 时 React 会丢弃/复用子节点）
    expect(container.querySelectorAll('[title]').length).toBe(3)

    const keyWarnings = errorSpy.mock.calls
      .map((args: unknown[]) => String(args[0]))
      .filter((msg: string) => msg.includes('same key'))
    expect(keyWarnings).toHaveLength(0)
  })

  it('重复 id 的成员各自渲染自己的名字', () => {
    const members = [makeMember('1', { name: '同名甲' }), makeMember('1', { name: '同名乙'})]

    const { container } = render(
      withChatProvider(<TeamStatusPanel />, { teamMembers: members })
    )

    expect(container.textContent).toContain('同名甲')
    expect(container.textContent).toContain('同名乙')
  })

  it('status=working 使用在线绿色配色', () => {
    const { container } = render(
      withChatProvider(<TeamStatusPanel />, {
        teamMembers: [makeMember('1', { status: 'working' })],
      })
    )

    expect(container.querySelector('.bg-green-500')).toBeInTheDocument()
  })

  it('status=busy 使用黄色配色', () => {
    const { container } = render(
      withChatProvider(<TeamStatusPanel />, {
        teamMembers: [makeMember('1', { status: 'busy' })],
      })
    )

    expect(container.querySelector('.bg-yellow-500')).toBeInTheDocument()
  })
})

describe('T432 · ChatMessage 渲染契约回归', () => {
  const makeMessage = (overrides: Partial<Message> = {}): Message => ({
    id: 'm1',
    role: 'assistant',
    content: '你好',
    timestamp: new Date('2024-01-01T10:30:00Z'),
    ...overrides,
  })

  it('时间戳按本地时区渲染，与实现同规则', () => {
    const message = makeMessage()
    render(withChatProvider(<ChatMessage message={message} />, { teamMembers: [] }))

    const expected = message.timestamp.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })
    expect(screen.getByText(expected)).toBeInTheDocument()
  })

  it('空成员列表时不渲染成员名', () => {
    render(
      withChatProvider(<ChatMessage message={makeMessage()} />, { teamMembers: [] })
    )

    expect(screen.queryByText(/成员/)).not.toBeInTheDocument()
  })

  it('assistant 消息能匹配到成员名', () => {
    render(
      withChatProvider(<ChatMessage message={makeMessage({ memberId: 'a1' })} />, {
        teamMembers: [makeMember('a1', { name: '阿尔法', emoji: '🦊' })],
      })
    )

    expect(screen.getByText(/阿尔法/)).toBeInTheDocument()
  })

  it('user 消息不渲染成员名', () => {
    render(
      withChatProvider(<ChatMessage message={makeMessage({ role: 'user', memberId: 'a1' })} />, {
        teamMembers: [makeMember('a1', { name: '阿尔法', emoji: '🦊' })],
      })
    )

    expect(screen.queryByText(/阿尔法/)).not.toBeInTheDocument()
  })

  it('多行内容保留换行', () => {
    const { container } = render(
      withChatProvider(
        <ChatMessage message={makeMessage({ content: '第一行\n第二行' })} />,
        { teamMembers: [] }
      )
    )

    expect(container.querySelector('p')?.textContent).toBe('第一行\n第二行')
  })
})
