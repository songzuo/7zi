/**
 * AI 会话共享存储（R184-B F3）
 *
 * 列表路由 `src/app/api/ai/conversations/route.ts` 与按 id 的
 * `[id]`、`[id]/archive` 路由必须共享同一份会话数据，否则列表可见的会话
 * 在详情/删除/归档时会 404。原实现把 Map 内联在列表路由模块内，
 * 跨路由实例不共享；此处抽出为独立模块（进程内内存存储）。
 */

export interface AIMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: number
  isStreaming?: boolean
  error?: string
}

export interface AIConversation {
  id: string
  title: string
  messages: AIMessage[]
  createdAt: number
  updatedAt: number
  status: 'active' | 'archived'
  tokenCount?: number
  tags?: string[]
}

export const conversationsStore = new Map<string, AIConversation>()

/** 预填充示例对话（首次加载时写入，避免覆盖已有会话） */
function seedIfEmpty() {
  if (conversationsStore.size > 0) return
  const now = Date.now()
  const samples: AIConversation[] = [
    {
      id: 'conv_sample_1',
      title: '工作流配置咨询',
      messages: [
        { id: 'msg_1', role: 'user', content: '如何创建定时工作流？', timestamp: now - 86400000 },
        {
          id: 'msg_2',
          role: 'assistant',
          content:
            '创建定时工作流需要以下步骤...\n\n1. 进入工作流编辑器\n2. 选择触发类型为"定时"\n3. 配置 Cron 表达式\n4. 添加执行步骤',
          timestamp: now - 86400000 + 1000,
        },
      ],
      createdAt: now - 86400000,
      updatedAt: now - 86400000 + 1000,
      status: 'active',
      tags: ['workflow'],
    },
    {
      id: 'conv_sample_2',
      title: '代码优化建议',
      messages: [
        { id: 'msg_3', role: 'user', content: '帮我优化这个函数', timestamp: now - 172800000 },
        {
          id: 'msg_4',
          role: 'assistant',
          content: '我可以帮你优化代码。请提供具体的代码片段，我会分析性能瓶颈并给出优化建议。',
          timestamp: now - 172800000 + 1000,
        },
      ],
      createdAt: now - 172800000,
      updatedAt: now - 172800000 + 1000,
      status: 'archived',
      tags: ['code'],
    },
  ]
  for (const conv of samples) conversationsStore.set(conv.id, conv)
}

seedIfEmpty()
