import type { Meta, StoryObj } from '@storybook/react'
import { Button, IconButton, ButtonGroup } from '../Button'
import * as React from 'react'

/**
 * Button 组件 - 按钮组件
 * 支持多种变体、大小、状态，包含增强的交互反馈
 * 
 * ## 组件特性
 * - 多种变体：primary、secondary、outline、ghost、danger、success
 * - 多种大小：xs、sm、md、lg、xl
 * - 加载状态、禁用状态
 * - 涟漪效果
 * - 支持图标按钮和按钮组
 */
const meta: Meta<typeof Button> = {
  title: 'Components/Button',
  component: Button,
  parameters: {
    docs: {
      description: {
        component: `
# Button 组件

按钮组件，支持多种变体、大小和状态。

## 使用场景
- 表单提交
- 操作确认
- 导航触发
- 功能入口

## 组件 API
- \`variant\`: 按钮变体 (primary | secondary | outline | ghost | danger | success)
- \`size\`: 按钮大小 (xs | sm | md | lg | xl)
- \`disabled\`: 是否禁用
- \`loading\`: 是否加载中
- \`fullWidth\`: 是否全宽
- \`ripple\`: 是否启用涟漪效果
        `,
      },
    },
    layout: 'centered',
  },
  argTypes: {
    variant: {
      control: 'select',
      options: ['primary', 'secondary', 'outline', 'ghost', 'danger', 'success'],
      description: '按钮变体',
      table: {
        type: { summary: 'string' },
        defaultValue: { summary: 'primary' },
      },
    },
    size: {
      control: 'select',
      options: ['xs', 'sm', 'md', 'lg', 'xl'],
      description: '按钮大小',
      table: {
        type: { summary: 'string' },
        defaultValue: { summary: 'md' },
      },
    },
    disabled: {
      control: 'boolean',
      description: '是否禁用',
      table: {
        type: { summary: 'boolean' },
        defaultValue: { summary: 'false' },
      },
    },
    loading: {
      control: 'boolean',
      description: '是否加载中',
      table: {
        type: { summary: 'boolean' },
        defaultValue: { summary: 'false' },
      },
    },
    fullWidth: {
      control: 'boolean',
      description: '是否全宽',
      table: {
        type: { summary: 'boolean' },
        defaultValue: { summary: 'false' },
      },
    },
    ripple: {
      control: 'boolean',
      description: '是否启用涟漪效果',
      table: {
        type: { summary: 'boolean' },
        defaultValue: { summary: 'true' },
      },
    },
    children: {
      control: 'text',
      description: '按钮内容',
    },
    onClick: {
      description: '点击事件处理器',
    },
  },
  tags: ['autodocs'],
}

export default meta
type Story = StoryObj<typeof Button>

/**
 * 默认按钮 - 主要操作按钮
 */
export const Default: Story = {
  args: {
    children: '默认按钮',
    variant: 'primary',
    size: 'md',
  },
}

/**
 * 主要按钮 - 用于主要操作
 */
export const Primary: Story = {
  args: {
    children: '主要按钮',
    variant: 'primary',
  },
  parameters: {
    docs: {
      description: {
        story: '主要按钮用于页面中的主要操作，如提交、保存等。',
      },
    },
  },
}

/**
 * 次要按钮 - 用于次要操作
 */
export const Secondary: Story = {
  args: {
    children: '次要按钮',
    variant: 'secondary',
  },
}

/**
 * 轮廓按钮 - 边框样式
 */
export const Outline: Story = {
  args: {
    children: '轮廓按钮',
    variant: 'outline',
  },
}

/**
 * 幽灵按钮 - 无背景样式
 */
export const Ghost: Story = {
  args: {
    children: '幽灵按钮',
    variant: 'ghost',
  },
}

/**
 * 危险按钮 - 用于删除、危险操作
 */
export const Danger: Story = {
  args: {
    children: '危险按钮',
    variant: 'danger',
  },
  parameters: {
    docs: {
      description: {
        story: '危险按钮用于删除、清空等危险操作，需要用户谨慎点击。',
      },
    },
  },
}

/**
 * 成功按钮 - 用于成功确认操作
 */
export const Success: Story = {
  args: {
    children: '成功按钮',
    variant: 'success',
  },
}

/**
 * 所有变体展示
 */
export const AllVariants: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      <Button variant="primary">主要按钮</Button>
      <Button variant="secondary">次要按钮</Button>
      <Button variant="outline">轮廓按钮</Button>
      <Button variant="ghost">幽灵按钮</Button>
      <Button variant="danger">危险按钮</Button>
      <Button variant="success">成功按钮</Button>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '展示所有按钮变体。',
      },
    },
  },
}

/**
 * 不同大小
 */
export const Sizes: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="xs">超小按钮</Button>
      <Button size="sm">小按钮</Button>
      <Button size="md">中按钮</Button>
      <Button size="lg">大按钮</Button>
      <Button size="xl">超大按钮</Button>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '展示不同尺寸的按钮。',
      },
    },
  },
}

/**
 * 加载状态
 */
export const Loading: Story = {
  args: {
    children: '加载中',
    loading: true,
  },
  parameters: {
    docs: {
      description: {
        story: '加载状态按钮，显示旋转的加载图标。',
      },
    },
  },
}

/**
 * 禁用状态
 */
export const Disabled: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      <Button disabled>禁用按钮</Button>
      <Button variant="outline" disabled>禁用轮廓</Button>
      <Button variant="ghost" disabled>禁用幽灵</Button>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '禁用状态的按钮，无法点击，样式呈灰色。',
      },
    },
  },
}

/**
 * 全宽按钮
 */
export const FullWidth: Story = {
  args: {
    children: '全宽按钮',
    fullWidth: true,
  },
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        story: '全宽按钮会占满父容器宽度，适合移动端或表单布局。',
      },
    },
  },
}

/**
 * 带图标的按钮
 */
export const WithIcon: Story = {
  render: () => (
    <div className="flex gap-3">
      <Button>
        <span>⬇️</span>
        <span>下载</span>
      </Button>
      <Button variant="outline">
        <span>🔍</span>
        <span>搜索</span>
      </Button>
      <Button variant="success">
        <span>✓</span>
        <span>确认</span>
      </Button>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '带图标的按钮，在文字前后可添加图标增强视觉效果。',
      },
    },
  },
}

/**
 * 图标按钮
 */
export const IconButtonStory: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      <IconButton
        icon={<span>⚙️</span>}
        aria-label="设置"
        variant="primary"
      />
      <IconButton
        icon={<span>🔔</span>}
        aria-label="通知"
        variant="outline"
      />
      <IconButton
        icon={<span>👤</span>}
        aria-label="用户"
        variant="ghost"
      />
      <IconButton
        icon={<span>🗑️</span>}
        aria-label="删除"
        variant="danger"
      />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '仅包含图标的按钮，适合工具栏、操作按钮组等场景。',
      },
    },
  },
}

/**
 * 按钮组
 */
export const ButtonGroupStory: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <div>
        <p className="mb-2 text-sm text-gray-600">水平按钮组</p>
        <ButtonGroup orientation="horizontal" gap="sm">
          <Button variant="outline">左</Button>
          <Button variant="outline">中</Button>
          <Button variant="outline">右</Button>
        </ButtonGroup>
      </div>
      <div>
        <p className="mb-2 text-sm text-gray-600">垂直按钮组</p>
        <ButtonGroup orientation="vertical" gap="sm">
          <Button variant="outline" size="sm">上</Button>
          <Button variant="outline" size="sm">下</Button>
        </ButtonGroup>
      </div>
      <div>
        <p className="mb-2 text-sm text-gray-600">带间距的按钮组</p>
        <ButtonGroup orientation="horizontal" gap="md">
          <Button>保存</Button>
          <Button variant="secondary">取消</Button>
          <Button variant="danger">删除</Button>
        </ButtonGroup>
      </div>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '按钮组用于组合相关的操作按钮，支持水平和垂直布局。',
      },
    },
  },
}

/**
 * 交互示例 - 点击计数器
 */
export const Interactive: Story = {
  render: () => {
    const [count, setCount] = React.useState(0)
    return (
      <div className="flex items-center gap-4">
        <Button onClick={() => setCount(c => c + 1)}>点击计数：{count}</Button>
        <Button variant="ghost" onClick={() => setCount(0)}>重置</Button>
      </div>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '可交互的按钮示例，点击按钮计数会增加。',
      },
    },
  },
}
