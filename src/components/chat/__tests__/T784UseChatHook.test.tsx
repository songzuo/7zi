/**
 * T784 — useChat hook 状态机直测（renderHook）
 * 与 T781 去重：T781 经 AIChat 组件间接覆盖了发送/typing/750ms进度回复/快捷写入/关开保留；
 * 本文件只测 hook 本体未覆盖分支：初始状态精确值、空/空白拦截、trim、消息形状/ID/时间戳、
 * 749/750ms 边界、generateResponse 全部 6 分支具体文案与优先级、成员前缀与 memberId、
 * 闭包捕获语义（发送后改选中成员/改 props 不影响在途回复）、快速连发、D1 深层行为
 * （快捷操作从已有草稿调用时发送旧草稿）、滚动副作用、卸载重挂重置、定时器清理。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useChat } from '../useChat'
import { initialMessage, teamMembers as chatMembers } from '../data'
import type { UnifiedTeamMember } from '@/types/members'

const members = chatMembers as unknown as UnifiedTeamMember[]
const setup = (m: UnifiedTeamMember[] = members) => renderHook(() => useChat(m))

function send(h: ReturnType<typeof setup>, text: string) {
  act(() => { h.result.current.setInputValue(text) })
  act(() => { h.result.current.handleSend() })
}
function advance(ms: number) { act(() => { vi.advanceTimersByTime(ms) }) }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('T784 useChat 初始状态', () => {
  it('初始消息恰为 data.initialMessage 一条（id=1/assistant/欢迎全文）', () => {
    const h = setup()
    expect(h.result.current.messages).toHaveLength(1)
    expect(h.result.current.messages[0]).toBe(initialMessage)
    expect(h.result.current.messages[0].role).toBe('assistant')
    expect(h.result.current.messages[0].content).toBe(
      '您好！我是 7zi Studio 的 AI 助手。我们的团队由 11 位专业 AI 代理组成，随时为您服务！有什么可以帮助您的吗？')
    expect(h.result.current.messages[0].timestamp).toBeInstanceOf(Date)
  })
  it('初始 inputValue 为空、isTyping=false、selectedMemberId 为空串', () => {
    const h = setup()
    expect(h.result.current.inputValue).toBe('')
    expect(h.result.current.isTyping).toBe(false)
    expect(h.result.current.selectedMemberId).toBe('')
  })
  it('messagesEndRef/inputRef 初始 current 为 null', () => {
    const h = setup()
    expect(h.result.current.messagesEndRef.current).toBeNull()
    expect(h.result.current.inputRef.current).toBeNull()
  })
  it('setInputValue 更新输入，空串可再次清空草稿', () => {
    const h = setup()
    act(() => { h.result.current.setInputValue('草稿abc') })
    expect(h.result.current.inputValue).toBe('草稿abc')
    act(() => { h.result.current.setInputValue('') })
    expect(h.result.current.inputValue).toBe('')
  })
  it('setSelectedMemberId 可设可清，空串表示不指定成员', () => {
    const h = setup()
    act(() => { h.result.current.setSelectedMemberId('3') })
    expect(h.result.current.selectedMemberId).toBe('3')
    act(() => { h.result.current.setSelectedMemberId('') })
    expect(h.result.current.selectedMemberId).toBe('')
  })
})

describe('T784 发送拦截与消息形状', () => {
  it('空输入 handleSend：无新消息、无 typing、无定时器', () => {
    const h = setup()
    act(() => { h.result.current.handleSend() })
    expect(h.result.current.messages).toHaveLength(1)
    expect(h.result.current.isTyping).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('纯空白（含制表/换行）拦截且输入原文不变', () => {
    const h = setup()
    act(() => { h.result.current.setInputValue('   \t\n ') })
    act(() => { h.result.current.handleSend() })
    advance(2000)
    expect(h.result.current.messages).toHaveLength(1)
    expect(h.result.current.inputValue).toBe('   \t\n ')
  })
  it('发送 trim 内容：用户消息为去空白文本且输入框清空', () => {
    const h = setup()
    send(h, '  你好xyz  ')
    expect(h.result.current.messages).toHaveLength(2)
    expect(h.result.current.messages[1]).toMatchObject({ role: 'user', content: '你好xyz' })
    expect(h.result.current.inputValue).toBe('')
  })
  it('用户消息形状：UUID id、Date 时间戳、无 memberId 字段', () => {
    const h = setup()
    send(h, '形状检查')
    const m = h.result.current.messages[1]
    expect(m.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(m.timestamp).toBeInstanceOf(Date)
    expect(m.memberId).toBeUndefined()
    expect('memberId' in m).toBe(false)
  })
  it('发送后立即 isTyping=true 且输入清空（750ms 前）', () => {
    const h = setup()
    send(h, '计时检查')
    expect(h.result.current.isTyping).toBe(true)
    expect(h.result.current.inputValue).toBe('')
  })
})

describe('T784 模拟回复时序与分支文案', () => {
  it('749ms 时无助手回复且仍 typing，+1ms 恰好追加并关闭 typing', () => {
    const h = setup()
    send(h, '边界检查')
    advance(749)
    expect(h.result.current.messages).toHaveLength(2)
    expect(h.result.current.isTyping).toBe(true)
    advance(1)
    expect(h.result.current.messages).toHaveLength(3)
    expect(h.result.current.isTyping).toBe(false)
    expect(h.result.current.messages[2].role).toBe('assistant')
  })
  it('你好分支：精确问候文案与四项可问主题', () => {
    const h = setup()
    send(h, '你好')
    advance(750)
    const c = h.result.current.messages[2].content
    expect(c).toContain('您好！我是 7zi Studio 的 AI 助手。我们的团队由 11 位专业 AI 代理组成，随时为您服务！')
    expect(c).toContain('• 团队介绍\n• 项目进度\n• 服务内容• 联系方式'.replace('服务内容•', '服务内容\n•'))
    expect(c).toContain('或者直接点击下方的快捷按钮！')
  })
  it('团队分支：含 11 位成员称谓行与团队状态引导', () => {
    const h = setup()
    send(h, '介绍一下团队成员')
    advance(750)
    const c = h.result.current.messages[2].content
    expect(c).toContain('我们 7zi Studio 由 11 位专业 AI 代理组成：')
    for (const s of ['🌟 **智能体专家**', '📚 **咨询师**', '🧪 **测试员**', '📺 **媒体**'])
      expect(c).toContain(s)
    expect(c).toContain('点击"团队状态"按钮可以查看实时在线情况！')
  })
  it('进度分支：精确完成清单与计数文案', () => {
    const h = setup()
    send(h, '今天的工作进度怎样')
    advance(750)
    const c = h.result.current.messages[2].content
    expect(c).toContain('📊 **当前项目进度**')
    expect(c).toContain('✅ 主页已完成\n✅ 团队页面已上线\n✅ AI 聊天组件已集成\n🔄 博客系统开发中\n⏳ 联系表单优化中')
    expect(c).toContain('今天完成了 3 个功能模块，代码提交 15 次，团队效率优秀！')
  })
  it('「状态」关键词同样命中进度分支', () => {
    const h = setup()
    send(h, '项目状态如何')
    advance(750)
    expect(h.result.current.messages[2].content).toContain('当前项目进度')
  })
  it('联系分支：精确邮箱/Telegram/GitHub 与 24/7 文案', () => {
    const h = setup()
    send(h, '联系方式是什么')
    advance(750)
    const c = h.result.current.messages[2].content
    expect(c).toContain('📬 **联系方式**')
    expect(c).toContain('📧 Email: business@7zi.studio')
    expect(c).toContain('💬 Telegram: @7zistudio')
    expect(c).toContain('🔗 GitHub: github.com/7zi-studio')
    expect(c).toContain('我们 24/7 在线，随时为您服务！')
  })
  it('服务分支：包含五项服务与 AI 团队收尾', () => {
    const h = setup()
    send(h, '你们能做什么服务')
    advance(750)
    const c = h.result.current.messages[2].content
    expect(c).toContain('💼 **我们的服务**')
    expect(c).toContain('💻 **网站开发** - 高性能现代网站和 Web 应用')
    expect(c).toContain('📱 **移动应用** - 跨平台移动解决方案')
    expect(c).toContain('每个项目都有专业的 AI 团队负责！')
  })
  it('兜底分支：原样引用用户文本（含大小写保留）', () => {
    const h = setup()
    send(h, 'HelloXYZ无关键词')
    advance(750)
    const c = h.result.current.messages[2].content
    expect(c).toContain('感谢您的消息！"HelloXYZ无关键词"')
    expect(c).toContain('或者直接点击下方的快捷按钮！')
  })
  it('分支优先级：同时含团队+进度时命中团队分支（源码顺序在先）', () => {
    const h = setup()
    send(h, '团队进度和成员状态')
    advance(750)
    const c = h.result.current.messages[2].content
    expect(c).toContain('由 11 位专业 AI 代理组成')
    expect(c).not.toContain('当前项目进度')
  })
  it('助手消息 id 与用户消息不同、时间戳不早于用户消息', () => {
    const h = setup()
    send(h, '时间检查')
    const userTs = h.result.current.messages[1].timestamp.getTime()
    advance(750)
    const a = h.result.current.messages[2]
    expect(a.id).not.toBe(h.result.current.messages[1].id)
    expect(a.timestamp.getTime()).toBeGreaterThanOrEqual(userTs)
  })
})

describe('T784 成员派生（前缀/memberId/闭包捕获）', () => {
  it('选中成员时回复带 **emoji 名称**: 前缀且 memberId 为该 id', () => {
    const h = setup()
    act(() => { h.result.current.setSelectedMemberId('2') })
    send(h, '你好')
    advance(750)
    const a = h.result.current.messages[2]
    expect(a.content.startsWith('**📚 咨询师**: 您好！')).toBe(true)
    expect(a.memberId).toBe('2')
  })
  it('未选成员时回复无前缀且 memberId 为 undefined', () => {
    const h = setup()
    send(h, '你好')
    advance(750)
    const a = h.result.current.messages[2]
    expect(a.content.startsWith('您好！')).toBe(true)
    expect(a.memberId).toBeUndefined()
  })
  it('未知成员 id：无前缀，但 memberId 仍写入该未知 id（真实行为锁定）', () => {
    const h = setup()
    act(() => { h.result.current.setSelectedMemberId('999') })
    send(h, '你好')
    advance(750)
    const a = h.result.current.messages[2]
    expect(a.content.startsWith('您好！')).toBe(true)
    expect(a.memberId).toBe('999')
  })
  it('成员前缀同样作用于兜底分支', () => {
    const h = setup()
    act(() => { h.result.current.setSelectedMemberId('4') })
    send(h, '随便聊聊xyz')
    advance(750)
    const a = h.result.current.messages[2]
    expect(a.content.startsWith('**⚡ Executor**: 感谢您的消息！"随便聊聊xyz"')).toBe(true)
    expect(a.memberId).toBe('4')
  })
  it('发送后改选中成员不影响在途回复（闭包捕获发送时选中值）', () => {
    const h = setup()
    act(() => { h.result.current.setSelectedMemberId('2') })
    send(h, '你好')
    act(() => { h.result.current.setSelectedMemberId('4') })
    advance(750)
    const a = h.result.current.messages[2]
    expect(a.content.startsWith('**📚 咨询师**:')).toBe(true)
    expect(a.memberId).toBe('2')
  })
  it('发送后更换 teamMembers props 不影响在途回复前缀（捕获旧名单）', () => {
    const renamed = members.map(m => m.id === '2' ? { ...m, name: '改名咨询师', emoji: '🔥' } : m)
    const h = renderHook(({ ms }: { ms: UnifiedTeamMember[] }) => useChat(ms), { initialProps: { ms: members } })
    act(() => { h.result.current.setSelectedMemberId('2') })
    send(h, '你好')
    h.rerender({ ms: renamed })
    advance(750)
    expect(h.result.current.messages[2].content.startsWith('**📚 咨询师**:')).toBe(true)
  })
  it('空成员名单时选中任意 id 均无前缀、memberId 照写', () => {
    const h = setup([])
    act(() => { h.result.current.setSelectedMemberId('1') })
    send(h, '你好')
    advance(750)
    const a = h.result.current.messages[2]
    expect(a.content.startsWith('您好！')).toBe(true)
    expect(a.memberId).toBe('1')
  })
})

describe('T784 连发与顺序', () => {
  it('串行两轮：消息顺序为 欢迎→问1→答1→问2→答2 且角色交替', () => {
    const h = setup()
    send(h, '第一问xyz')
    advance(750)
    send(h, '第二问xyz')
    advance(750)
    expect(h.result.current.messages.map(m => m.role))
      .toEqual(['assistant', 'user', 'assistant', 'user', 'assistant'])
    expect(h.result.current.messages.map(m => m.content)).toContain('第一问xyz')
    expect(h.result.current.messages.map(m => m.content)).toContain('第二问xyz')
  })
  it('750ms 内快速连发：两问先入列，两次定时器各追加一答，首答落地时 typing 先关（真实行为）', () => {
    const h = setup()
    send(h, '连发一xyz')
    send(h, '连发二xyz')
    expect(h.result.current.messages).toHaveLength(3) // 欢迎+两问，无答
    expect(h.result.current.isTyping).toBe(true)
    advance(750)
    // 两次发送同 tick 安排，advance(750) 触发两答
    expect(h.result.current.messages).toHaveLength(5)
    expect(h.result.current.isTyping).toBe(false)
    const contents = h.result.current.messages.map(m => m.content)
    expect(contents[3]).toContain('感谢您的消息！"连发一xyz"')
    expect(contents[4]).toContain('感谢您的消息！"连发二xyz"')
  })
  it('所有消息 id 互不重复（含欢迎语 id=1）', () => {
    const h = setup()
    send(h, '唯一性检查')
    advance(750)
    const ids = h.result.current.messages.map(m => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids[0]).toBe('1')
  })
})

describe('T784 快捷操作缺陷 D1（真实行为锁定）', () => {
  it('空草稿点快捷操作：只写入输入框，100ms 旧闭包发送被拦截，不产生消息（D1）', () => {
    const h = setup()
    act(() => { h.result.current.handleQuickAction('介绍一下团队') })
    expect(h.result.current.inputValue).toBe('介绍一下团队')
    advance(1000)
    expect(h.result.current.messages).toHaveLength(1)
    expect(h.result.current.isTyping).toBe(false)
  })
  it('已有草稿时点快捷操作：100ms 后发送的是旧草稿而非快捷文案（D1 深层）', () => {
    const h = setup()
    act(() => { h.result.current.setInputValue('旧草稿xyz') })
    act(() => { h.result.current.handleQuickAction('联系方式') })
    expect(h.result.current.inputValue).toBe('联系方式')
    advance(100)
    // 旧闭包 handleSend 捕获 inputValue='旧草稿xyz'，发出旧草稿并清空当前输入
    expect(h.result.current.messages).toHaveLength(2)
    expect(h.result.current.messages[1]).toMatchObject({ role: 'user', content: '旧草稿xyz' })
    expect(h.result.current.inputValue).toBe('')
    advance(750)
    expect(h.result.current.messages).toHaveLength(3)
    expect(h.result.current.messages[2].content).toContain('感谢您的消息！"旧草稿xyz"')
  })
  it('空白草稿点快捷操作（空白亦被旧闭包拦截）：仅写入输入不发送', () => {
    const h = setup()
    act(() => { h.result.current.setInputValue('   ') })
    act(() => { h.result.current.handleQuickAction('项目状态如何') })
    advance(1000)
    expect(h.result.current.messages).toHaveLength(1)
    expect(h.result.current.inputValue).toBe('项目状态如何')
  })
})

describe('T784 滚动副作用与清理/重挂', () => {
  it('消息变化时对 messagesEndRef 调用 scrollIntoView({behavior:"smooth"})', () => {
    const h = setup()
    const scrollIntoView = vi.fn()
    h.result.current.messagesEndRef.current = { scrollIntoView } as unknown as HTMLDivElement
    send(h, '滚动检查')
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' })
  })
  it('messagesEndRef 为 null 时发送不抛错（可选链）', () => {
    const h = setup()
    expect(() => { send(h, '无滚动节点'); advance(750) }).not.toThrow()
    expect(h.result.current.messages).toHaveLength(3)
  })
  it('rerender 保留输入/选中/消息状态（同一 hook 实例不重置）', () => {
    const h = setup()
    act(() => { h.result.current.setInputValue('保留草稿') })
    act(() => { h.result.current.setSelectedMemberId('5') })
    h.rerender()
    expect(h.result.current.inputValue).toBe('保留草稿')
    expect(h.result.current.selectedMemberId).toBe('5')
    expect(h.result.current.messages).toHaveLength(1)
  })
  it('卸载后推进定时器不抛错（750ms 回调操作已卸载组件无异常冒泡）', () => {
    const h = setup()
    send(h, '卸载检查')
    h.unmount()
    expect(() => { vi.advanceTimersByTime(2000) }).not.toThrow()
  })
  it('卸载重挂重置为初始欢迎态（状态归 hook 本地，父级须自身持有实例保持——T781 关开保留）', () => {
    const h1 = setup()
    send(h1, '重挂检查')
    advance(750)
    expect(h1.result.current.messages).toHaveLength(3)
    h1.unmount()
    const h2 = setup()
    expect(h2.result.current.messages).toHaveLength(1)
    expect(h2.result.current.messages[0]).toBe(initialMessage)
    expect(h2.result.current.inputValue).toBe('')
    expect(h2.result.current.isTyping).toBe(false)
  })
  it('Enter/Shift+Enter 不在 hook 内：hook 无键盘处理导出，仅 handleSend 命令式发送', () => {
    const h = setup()
    const keys = Object.keys(h.result.current).sort()
    expect(keys).toEqual(['handleQuickAction', 'handleSend', 'inputRef', 'inputValue', 'isTyping',
      'messages', 'messagesEndRef', 'selectedMemberId', 'setInputValue', 'setSelectedMemberId'])
  })
})
