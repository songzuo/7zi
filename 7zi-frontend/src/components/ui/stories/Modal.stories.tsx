import type { Meta, StoryObj } from '@storybook/react'
import { Modal } from '../Modal'
import { Button } from '../Button'
import * as React from 'react'

/**
 * Modal 组件 - 模态框组件
 * 支持多种尺寸、动画效果
 * 
 * ## 组件特性
 * - 多种尺寸：sm、md、lg、xl、full
 * - 点击遮罩关闭
 * - 按 ESC 关闭
 * - 焦点管理
 * - 背景滚动锁定
 */
const meta: Meta<typeof Modal> = {
  title: 'Components/Modal',
  component: Modal,
  parameters: {
    docs: {
      description: {
        component: `
# Modal 组件

模态框组件，用于在不离开当前页面的情况下显示重要信息或操作。

## 使用场景
- 确认对话框
- 表单填写
- 内容预览
- 设置面板

## 组件 API
- \`isOpen\`: 是否显示
- \`onClose\`: 关闭回调
- \`title\`: 标题
- \`size\`: 模态框大小 (sm | md | lg | xl | full)
- \`showCloseButton\`: 是否显示关闭按钮
- \`closeOnOverlayClick\`: 点击遮罩是否关闭
- \`showOverlay\`: 是否显示遮罩层
- \`footer\`: 页脚内容
        `,
      },
    },
    layout: 'centered',
  },
  argTypes: {
    isOpen: {
      control: 'boolean',
      description: '是否显示',
      table: {
        type: { summary: 'boolean' },
      },
    },
    title: {
      control: 'text',
      description: '标题',
    },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg', 'xl', 'full'],
      description: '模态框大小',
      table: {
        defaultValue: { summary: 'md' },
      },
    },
    showCloseButton: {
      control: 'boolean',
      description: '是否显示关闭按钮',
      table: {
        defaultValue: { summary: 'true' },
      },
    },
    closeOnOverlayClick: {
      control: 'boolean',
      description: '点击遮罩层是否关闭',
      table: {
        defaultValue: { summary: 'true' },
      },
    },
    showOverlay: {
      control: 'boolean',
      description: '是否显示遮罩层',
      table: {
        defaultValue: { summary: 'true' },
      },
    },
    children: {
      control: 'text',
      description: '内容',
    },
  },
  tags: ['autodocs'],
}

export default meta
type Story = StoryObj<typeof Modal>

/**
 * 默认模态框
 */
export const Default: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    return (
      <>
        <Button onClick={() => setIsOpen(true)}>打开模态框</Button>
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="示例模态框"
        >
          <p className="text-gray-600">
            这是模态框的内容区域。你可以在这里放置任何内容，包括文本、表单、图片等。
          </p>
          <p className="mt-4 text-gray-600">
            点击遮罩层或按 ESC 键可以关闭模态框。
          </p>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '点击按钮打开模态框，点击遮罩层或 ESC 关闭。',
      },
    },
  },
}

/**
 * 带页脚的模态框
 */
export const WithFooter: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    return (
      <>
        <Button onClick={() => setIsOpen(true)}>打开确认框</Button>
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="确认操作"
          footer={
            <>
              <Button variant="ghost" onClick={() => setIsOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  alert('已确认!')
                  setIsOpen(false)
                }}
              >
                确认
              </Button>
            </>
          }
        >
          <p className="text-gray-600">
            你确定要执行此操作吗？此操作无法撤销。
          </p>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '带页脚按钮的模态框，页脚通常放置取消和确认按钮。',
      },
    },
  },
}

/**
 * 不同大小
 */
export const Sizes: Story = {
  render: () => {
    const [openSize, setOpenSize] = React.useState<string | null>(null)
    const sizes: Array<{ key: string; label: string; desc: string }> = [
      { key: 'sm', label: '小', desc: 'max-w-md' },
      { key: 'md', label: '中', desc: 'max-w-lg' },
      { key: 'lg', label: '大', desc: 'max-w-2xl' },
      { key: 'xl', label: '超大', desc: 'max-w-4xl' },
    ]

    return (
      <div className="flex flex-wrap gap-3">
        {sizes.map(({ key, label }) => (
          <Button key={key} variant="outline" onClick={() => setOpenSize(key)}>
            {label}模态框
          </Button>
        ))}
        {sizes.map(({ key, label, desc }) => (
          <Modal
            key={key}
            isOpen={openSize === key}
            onClose={() => setOpenSize(null)}
            title={`${label}模态框`}
            size={key as any}
          >
            <p className="text-gray-600">
              这是{label}尺寸（{desc}）的模态框。
            </p>
            <p className="mt-2 text-sm text-gray-500">
              适用于不同的内容场景：小尺寸用于确认框，中尺寸用于表单，大尺寸用于内容展示。
            </p>
          </Modal>
        ))}
      </div>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '展示不同尺寸的模态框：sm、md、lg、xl。',
      },
    },
  },
}

/**
 * 全屏模态框
 */
export const FullScreen: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    return (
      <>
        <Button onClick={() => setIsOpen(true)}>打开全屏模态框</Button>
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="全屏模态框"
          size="full"
        >
          <p className="text-gray-600">
            这是全屏尺寸的模态框，几乎占满整个屏幕宽度。
          </p>
          <p className="mt-2 text-gray-600">
            适用于需要展示大量内容或复杂界面的场景，如图片预览、详细编辑等。
          </p>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '全屏模态框占满可用宽度，适合展示复杂内容。',
      },
    },
  },
}

/**
 * 无标题模态框
 */
export const WithoutTitle: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    return (
      <>
        <Button onClick={() => setIsOpen(true)}>打开无标题模态框</Button>
        <Modal isOpen={isOpen} onClose={() => setIsOpen(false)}>
          <div className="py-8 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
              <svg className="h-8 w-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h3 className="text-lg font-semibold text-gray-900">操作成功</h3>
            <p className="mt-2 text-gray-600">你的数据已保存成功。</p>
            <Button className="mt-6" onClick={() => setIsOpen(false)}>
              知道了
            </Button>
          </div>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '无标题模态框，适合成功提示、简单确认等场景。',
      },
    },
  },
}

/**
 * 点击遮罩不关闭
 */
export const NoCloseOnOverlay: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    return (
      <>
        <Button onClick={() => setIsOpen(true)}>打开模态框</Button>
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="重要提示"
          closeOnOverlayClick={false}
          footer={
            <Button onClick={() => setIsOpen(false)}>我知道了</Button>
          }
        >
          <p className="text-gray-600">
            此模态框点击遮罩层不会关闭，必须点击按钮或按 ESC 关闭。
          </p>
          <p className="mt-2 text-sm text-red-600">
            这适用于需要用户明确确认的重要操作。
          </p>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '设置 closeOnOverlayClick=false 时，点击遮罩不会关闭模态框。',
      },
    },
  },
}

/**
 * 无遮罩层
 */
export const WithoutOverlay: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    return (
      <>
        <Button onClick={() => setIsOpen(true)}>打开无遮罩模态框</Button>
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="无遮罩层"
          showOverlay={false}
        >
          <p className="text-gray-600">
            这个模态框没有遮罩层，背景内容仍然可见。
          </p>
          <p className="mt-2 text-sm text-gray-500">
            注意：由于没有遮罩层，模态框的定位可能需要特别处理。
          </p>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '无遮罩层的模态框，背景内容可见。',
      },
    },
  },
}

/**
 * 表单模态框
 */
export const FormModal: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    const [formData, setFormData] = React.useState({ name: '', email: '' })

    return (
      <>
        <Button onClick={() => setIsOpen(true)}>打开表单模态框</Button>
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="用户信息"
          footer={
            <>
              <Button variant="ghost" onClick={() => setIsOpen(false)}>
                取消
              </Button>
              <Button
                onClick={() => {
                  alert(`提交成功!\n姓名: ${formData.name}\n邮箱: ${formData.email}`)
                  setIsOpen(false)
                }}
              >
                保存
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">
                姓名
              </label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="请输入姓名"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">
                邮箱
              </label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="请输入邮箱"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '模态框中包含表单，用户填写信息后提交。',
      },
    },
  },
}

/**
 * 危险确认框
 */
export const DangerConfirm: Story = {
  render: () => {
    const [isOpen, setIsOpen] = React.useState(false)
    return (
      <>
        <Button variant="danger" onClick={() => setIsOpen(true)}>
          删除数据
        </Button>
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="确认删除"
          footer={
            <>
              <Button variant="ghost" onClick={() => setIsOpen(false)}>
                取消
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  alert('数据已删除')
                  setIsOpen(false)
                }}
              >
                确认删除
              </Button>
            </>
          }
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-red-100">
              <svg className="h-5 w-5 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div>
              <p className="text-gray-900">
                你确定要删除这条数据吗？
              </p>
              <p className="mt-1 text-sm text-gray-500">
                删除操作无法撤销，请谨慎操作。
              </p>
            </div>
          </div>
        </Modal>
      </>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '危险操作确认框，使用红色主题提示用户谨慎操作。',
      },
    },
  },
}
