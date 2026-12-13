/**
 * WebhookConfigPanel 组件单元测试
 *
 * 覆盖：渲染契约、表单校验、保存（create/edit）、密钥生成/显隐/复制、事件多选。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { WebhookSubscription } from '@/lib/webhook'

const hooks = vi.hoisted(() => ({
  createSubscription: vi.fn(),
  updateSubscription: vi.fn(),
  isLoading: false,
}))

vi.mock('@/hooks/useWebhooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useWebhooks')>()
  return {
    ...actual,
    useWebhooks: () => ({
      createSubscription: hooks.createSubscription,
      updateSubscription: hooks.updateSubscription,
      isLoading: hooks.isLoading,
    }),
  }
})

import { WebhookConfigPanel } from '../WebhookConfigPanel'

const existingSubscription: WebhookSubscription = {
  id: 'sub-1',
  name: '已有 Webhook',
  description: '旧描述',
  url: 'https://old.example.com/hook',
  secret: 'old-secret',
  events: ['workflow.completed'],
  isActive: true,
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/**
 * 找到某个分类容器内的 checkbox（按分类标题定位）
 *
 * 注意：分类名与事件名可能重名（如分类「自定义事件」下也有事件「自定义事件」），
 * 所以分类标题必须按 h3 标题元素定位，不能用 getByText 的全文匹配。
 */
function categoryHeading(categoryName: string): HTMLElement {
  const headings = screen.getAllByText(categoryName)
  const heading = headings.find(el => el.tagName.toLowerCase() === 'h3')
  if (!heading) throw new Error(`找不到分类标题 ${categoryName}`)
  return heading as HTMLElement
}

/** 找到某个分类容器内的 checkbox */
function checkboxInCategory(categoryName: string, eventLabel: string): HTMLInputElement {
  const container = categoryHeading(categoryName).closest('div.border') as HTMLElement
  if (!container) throw new Error(`分类 ${categoryName} 没有容器`)
  const labels = Array.from(container.querySelectorAll('label'))
  const match = labels.find(l => l.textContent?.trim() === eventLabel)
  if (!match) throw new Error(`分类 ${categoryName} 下找不到事件 ${eventLabel}`)
  const input = match.querySelector('input[type="checkbox"]')
  if (!input) throw new Error(`事件 ${eventLabel} 没有 checkbox`)
  return input as HTMLInputElement
}

function fillRequiredFields(name = '新 Webhook', url = 'https://example.com/hook') {
  fireEvent.change(screen.getByPlaceholderText('例如：工作流完成通知'), {
    target: { value: name },
  })
  fireEvent.change(screen.getByPlaceholderText('https://example.com/webhook'), {
    target: { value: url },
  })
}

describe('WebhookConfigPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hooks.isLoading = false
    hooks.createSubscription.mockResolvedValue(existingSubscription)
    hooks.updateSubscription.mockResolvedValue(existingSubscription)
    vi.stubGlobal('alert', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('渲染契约', () => {
    it('create 模式渲染标题「创建 Webhook」', () => {
      render(<WebhookConfigPanel />)
      expect(screen.getByRole('heading', { name: '创建 Webhook' })).toBeInTheDocument()
    })

    it('edit 模式渲染标题「编辑 Webhook」', () => {
      render(<WebhookConfigPanel mode="edit" subscription={existingSubscription} />)
      expect(screen.getByRole('heading', { name: '编辑 Webhook' })).toBeInTheDocument()
    })

    it('edit 模式回填已有订阅字段', () => {
      render(<WebhookConfigPanel mode="edit" subscription={existingSubscription} />)
      expect(screen.getByPlaceholderText('例如：工作流完成通知')).toHaveValue('已有 Webhook')
      expect(screen.getByPlaceholderText('https://example.com/webhook')).toHaveValue(
        'https://old.example.com/hook'
      )
      expect(screen.getByPlaceholderText('简要描述此 Webhook 的用途')).toHaveValue('旧描述')
    })

    it('edit 模式预勾选已订阅事件', () => {
      render(<WebhookConfigPanel mode="edit" subscription={existingSubscription} />)
      expect(checkboxInCategory('工作流事件', '工作流完成')).toBeChecked()
    })

    it('未传 onClose 时不渲染关闭与取消按钮', () => {
      render(<WebhookConfigPanel />)
      expect(screen.queryByRole('button', { name: '✕' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '取消' })).not.toBeInTheDocument()
    })

    it('未传 onClose 时仍渲染保存按钮', () => {
      render(<WebhookConfigPanel />)
      expect(screen.getByRole('button', { name: '创建' })).toBeInTheDocument()
    })

    it('渲染全部 5 个事件分类', () => {
      render(<WebhookConfigPanel />)
      for (const name of ['工作流事件', '节点执行事件', '告警事件', '监控事件', '自定义事件']) {
        expect(categoryHeading(name)).toBeInTheDocument()
      }
    })

    it('「启用此 Webhook」默认勾选', () => {
      render(<WebhookConfigPanel />)
      expect(screen.getByLabelText('启用此 Webhook')).toBeChecked()
    })
  })

  describe('表单校验', () => {
    it('名称为空时报错且不调用保存', async () => {
      render(<WebhookConfigPanel />)
      fireEvent.change(screen.getByPlaceholderText('https://example.com/webhook'), {
        target: { value: 'https://example.com/hook' },
      })
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      expect(await screen.findByText('请输入 Webhook 名称')).toBeInTheDocument()
      expect(hooks.createSubscription).not.toHaveBeenCalled()
    })

    it('URL 为空时报错', async () => {
      render(<WebhookConfigPanel />)
      fireEvent.change(screen.getByPlaceholderText('例如：工作流完成通知'), {
        target: { value: '名称' },
      })
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      expect(await screen.findByText('请输入 Webhook URL')).toBeInTheDocument()
      expect(hooks.createSubscription).not.toHaveBeenCalled()
    })

    it('URL 非法时报错', async () => {
      render(<WebhookConfigPanel />)
      fillRequiredFields('名称', 'not-a-url')
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      expect(await screen.findByText('请输入有效的 URL')).toBeInTheDocument()
      expect(hooks.createSubscription).not.toHaveBeenCalled()
    })

    it('未选择事件时报错', async () => {
      render(<WebhookConfigPanel />)
      fillRequiredFields()
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      expect(await screen.findByText('请至少选择一个事件类型')).toBeInTheDocument()
      expect(hooks.createSubscription).not.toHaveBeenCalled()
    })

    it('名称/URL 首尾空白被 trim 后仍视为已填', async () => {
      render(<WebhookConfigPanel />)
      fillRequiredFields('   ', 'https://example.com/hook')
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      expect(await screen.findByText('请输入 Webhook 名称')).toBeInTheDocument()
    })
  })

  describe('保存', () => {
    it('create 模式调用 createSubscription 并触发 onSave/onClose', async () => {
      const onSave = vi.fn()
      const onClose = vi.fn()
      render(<WebhookConfigPanel onSave={onSave} onClose={onClose} />)

      fillRequiredFields('  我的 Hook  ', '  https://example.com/hook  ')
      fireEvent.click(checkboxInCategory('告警事件', '告警触发'))
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      await waitFor(() => expect(hooks.createSubscription).toHaveBeenCalledTimes(1))
      expect(hooks.createSubscription).toHaveBeenCalledWith({
        name: '我的 Hook',
        description: '',
        url: 'https://example.com/hook',
        secret: undefined,
        events: ['alert.triggered'],
        isActive: true,
      })
      expect(onSave).toHaveBeenCalledWith(existingSubscription)
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('edit 模式调用 updateSubscription 并带上订阅 id', async () => {
      const onSave = vi.fn()
      render(
        <WebhookConfigPanel
          mode="edit"
          subscription={existingSubscription}
          onSave={onSave}
        />
      )

      fireEvent.change(screen.getByPlaceholderText('例如：工作流完成通知'), {
        target: { value: '改过的名字' },
      })
      fireEvent.click(screen.getByRole('button', { name: '保存' }))

      await waitFor(() => expect(hooks.updateSubscription).toHaveBeenCalledTimes(1))
      expect(hooks.updateSubscription).toHaveBeenCalledWith('sub-1', {
        name: '改过的名字',
        description: '旧描述',
        url: 'https://old.example.com/hook',
        secret: 'old-secret',
        events: ['workflow.completed'],
        isActive: true,
      })
      expect(onSave).toHaveBeenCalledWith(existingSubscription)
      expect(hooks.createSubscription).not.toHaveBeenCalled()
    })

    it('edit 模式缺少 subscription 时提示「订阅不存在」', async () => {
      render(<WebhookConfigPanel mode="edit" />)
      fillRequiredFields()
      fireEvent.click(checkboxInCategory('自定义事件', '自定义事件'))
      fireEvent.click(screen.getByRole('button', { name: '保存' }))

      expect(await screen.findByText('订阅不存在')).toBeInTheDocument()
      expect(hooks.updateSubscription).not.toHaveBeenCalled()
    })

    it('保存抛错时展示错误信息', async () => {
      hooks.createSubscription.mockRejectedValueOnce(new Error('网络异常'))
      render(<WebhookConfigPanel />)

      fillRequiredFields()
      fireEvent.click(checkboxInCategory('自定义事件', '自定义事件'))
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      expect(await screen.findByText('网络异常')).toBeInTheDocument()
    })

    it('isLoading 时保存按钮禁用且文案变为「保存中...」', () => {
      hooks.isLoading = true
      render(<WebhookConfigPanel />)
      const btn = screen.getByRole('button', { name: '保存中...' })
      expect(btn).toBeDisabled()
    })
  })

  describe('签名密钥', () => {
    it('create 模式提供「生成」按钮，edit 模式不提供', () => {
      const { unmount } = render(<WebhookConfigPanel />)
      expect(screen.getByRole('button', { name: '生成' })).toBeInTheDocument()
      unmount()

      render(<WebhookConfigPanel mode="edit" subscription={existingSubscription} />)
      expect(screen.queryByRole('button', { name: '生成' })).not.toBeInTheDocument()
    })

    it('「生成」产生 64 位十六进制密钥', () => {
      render(<WebhookConfigPanel />)
      fireEvent.click(screen.getByRole('button', { name: '生成' }))
      const secretInput = screen.getByPlaceholderText('留空自动生成') as HTMLInputElement
      expect(secretInput.value).toMatch(/^[0-9a-f]{64}$/)
    })

    it('「显示」/「隐藏」切换密钥输入框类型', () => {
      render(<WebhookConfigPanel />)
      const secretInput = screen.getByPlaceholderText('留空自动生成')
      expect(secretInput).toHaveAttribute('type', 'password')

      fireEvent.click(screen.getByRole('button', { name: '显示' }))
      expect(secretInput).toHaveAttribute('type', 'text')
      expect(screen.getByRole('button', { name: '隐藏' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: '隐藏' }))
      expect(secretInput).toHaveAttribute('type', 'password')
    })

    it('密钥为空时不显示「复制」按钮', () => {
      render(<WebhookConfigPanel />)
      expect(screen.queryByRole('button', { name: '复制' })).not.toBeInTheDocument()
    })

    it('「复制」写入剪贴板并提示', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      })

      render(<WebhookConfigPanel />)
      fireEvent.click(screen.getByRole('button', { name: '生成' }))
      fireEvent.click(screen.getByRole('button', { name: '复制' }))

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
      expect(writeText.mock.calls[0][0]).toMatch(/^[0-9a-f]{64}$/)
      expect(alert).toHaveBeenCalledWith('密钥已复制到剪贴板')
    })

    it('剪贴板失败时提示复制失败', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('denied'))
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      })

      render(<WebhookConfigPanel />)
      fireEvent.click(screen.getByRole('button', { name: '生成' }))
      fireEvent.click(screen.getByRole('button', { name: '复制' }))

      await waitFor(() => expect(alert).toHaveBeenCalledWith('复制失败，请手动复制'))
    })
  })

  describe('事件选择', () => {
    it('点击 checkbox 切换事件选中状态', () => {
      render(<WebhookConfigPanel />)
      const cb = checkboxInCategory('监控事件', '服务宕机')
      expect(cb).not.toBeChecked()
      fireEvent.click(cb)
      expect(cb).toBeChecked()
      fireEvent.click(cb)
      expect(cb).not.toBeChecked()
    })

    it('「全选」选中该分类全部事件，「取消全选」清空', () => {
      render(<WebhookConfigPanel />)
      const heading = categoryHeading('告警事件')
      const container = heading.closest('div.border') as HTMLElement
      const toggle = Array.from(container.querySelectorAll('button')).find(
        b => b.textContent === '全选'
      ) as HTMLButtonElement

      fireEvent.click(toggle)
      expect(checkboxInCategory('告警事件', '告警触发')).toBeChecked()
      expect(checkboxInCategory('告警事件', '告警解决')).toBeChecked()
      expect(checkboxInCategory('告警事件', '告警升级')).toBeChecked()

      const cancelToggle = Array.from(container.querySelectorAll('button')).find(
        b => b.textContent === '取消全选'
      ) as HTMLButtonElement
      fireEvent.click(cancelToggle)
      expect(checkboxInCategory('告警事件', '告警触发')).not.toBeChecked()
      expect(checkboxInCategory('告警事件', '告警解决')).not.toBeChecked()
    })

    it('「全选」不会影响其他分类的选中状态', () => {
      render(<WebhookConfigPanel />)
      fireEvent.click(checkboxInCategory('自定义事件', '自定义事件'))
      fireEvent.click(checkboxInCategory('告警事件', '告警触发'))

      const heading = categoryHeading('监控事件')
      const container = heading.closest('div.border') as HTMLElement
      const toggle = Array.from(container.querySelectorAll('button')).find(
        b => b.textContent === '全选'
      ) as HTMLButtonElement
      fireEvent.click(toggle)

      expect(checkboxInCategory('自定义事件', '自定义事件')).toBeChecked()
      expect(checkboxInCategory('告警事件', '告警触发')).toBeChecked()
    })

    it('关闭「启用此 Webhook」后保存 isActive=false', async () => {
      render(<WebhookConfigPanel />)
      fillRequiredFields()
      fireEvent.click(checkboxInCategory('自定义事件', '自定义事件'))
      fireEvent.click(screen.getByLabelText('启用此 Webhook'))
      fireEvent.click(screen.getByRole('button', { name: '创建' }))

      await waitFor(() => expect(hooks.createSubscription).toHaveBeenCalledTimes(1))
      expect(hooks.createSubscription.mock.calls[0][0].isActive).toBe(false)
    })
  })

  describe('关闭按钮', () => {
    it('点击 ✕ 触发 onClose', () => {
      const onClose = vi.fn()
      render(<WebhookConfigPanel onClose={onClose} />)
      fireEvent.click(screen.getByRole('button', { name: '✕' }))
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('点击「取消」触发 onClose', () => {
      const onClose = vi.fn()
      render(<WebhookConfigPanel onClose={onClose} />)
      fireEvent.click(screen.getByRole('button', { name: '取消' }))
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })
})
