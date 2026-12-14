import type { Meta, StoryObj } from '@storybook/react'
import { Input, Textarea } from '../Input'
import * as React from 'react'

/**
 * Input 组件 - 输入框组件
 * 支持文本、密码、邮箱等多种类型，包含增强的验证反馈
 *
 * ## 组件特性
 * - 多种输入类型（text、password、email、number等）
 * - 验证状态（valid、invalid、warning）
 * - 前后缀图标支持
 * - 密码可见性切换
 * - 标签和帮助文本
 */
const meta: Meta<typeof Input> = {
  title: 'Components/Input',
  component: Input,
  parameters: {
    docs: {
      description: {
        component: `
# Input 组件

输入框组件，支持多种类型和验证状态。

## 使用场景
- 表单输入
- 搜索框
- 登录注册
- 数据录入

## 组件 API
- \`label\`: 标签文本
- \`error\`: 错误信息
- \`success\`: 成功信息
- \`warning\`: 警告信息
- \`helperText\`: 帮助文本
- \`prefix\`: 前缀图标
- \`suffix\`: 后缀图标
- \`size\`: 输入框大小 (sm | md | lg)
- \`validationState\`: 验证状态
- \`showValidationIcon\`: 是否显示验证图标
        `,
      },
    },
    layout: 'padded',
  },
  argTypes: {
    label: {
      control: 'text',
      description: '标签',
    },
    placeholder: {
      control: 'text',
      description: '占位符文本',
    },
    type: {
      control: 'select',
      options: ['text', 'password', 'email', 'number', 'tel', 'url', 'search', 'date', 'time'],
      description: '输入类型',
    },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
      description: '输入框大小',
      table: {
        defaultValue: { summary: 'md' },
      },
    },
    error: {
      control: 'text',
      description: '错误信息',
    },
    success: {
      control: 'text',
      description: '成功信息',
    },
    warning: {
      control: 'text',
      description: '警告信息',
    },
    helperText: {
      control: 'text',
      description: '帮助文本',
    },
    validationState: {
      control: 'select',
      options: ['none', 'valid', 'invalid', 'warning'],
      description: '验证状态',
    },
    disabled: {
      control: 'boolean',
      description: '是否禁用',
    },
    required: {
      control: 'boolean',
      description: '是否必填',
    },
  },
  tags: ['autodocs'],
}

export default meta
type Story = StoryObj<typeof Input>

/**
 * 默认输入框
 */
export const Default: Story = {
  args: {
    placeholder: '请输入文本',
  },
}

/**
 * 带标签的输入框
 */
export const WithLabel: Story = {
  args: {
    label: '用户名',
    placeholder: '请输入用户名',
  },
  parameters: {
    docs: {
      description: {
        story: '带标签的输入框，标签显示在输入框上方。',
      },
    },
  },
}

/**
 * 密码输入框
 */
export const Password: Story = {
  args: {
    label: '密码',
    type: 'password',
    placeholder: '请输入密码',
  },
  parameters: {
    docs: {
      description: {
        story: '密码输入框，包含可见性切换按钮。',
      },
    },
  },
}

/**
 * 邮箱输入框
 */
export const Email: Story = {
  args: {
    label: '邮箱地址',
    type: 'email',
    placeholder: 'example@email.com',
  },
}

/**
 * 不同大小
 */
export const Sizes: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-4">
      <Input label="小输入框" size="sm" placeholder="小尺寸输入框" />
      <Input label="中输入框" size="md" placeholder="中尺寸输入框" />
      <Input label="大输入框" size="lg" placeholder="大尺寸输入框" />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '展示不同尺寸的输入框：sm、md、lg。',
      },
    },
  },
}

/**
 * 验证状态
 */
export const ValidationStates: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-4">
      <Input label="正常状态" placeholder="正常输入" helperText="这是帮助文本" />
      <Input
        label="有效状态"
        placeholder="有效输入"
        success="输入验证成功"
        validationState="valid"
      />
      <Input
        label="错误状态"
        placeholder="错误输入"
        error="这是一个错误信息"
        validationState="invalid"
      />
      <Input
        label="警告状态"
        placeholder="警告输入"
        warning="这是一个警告信息"
        validationState="warning"
      />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '输入框的验证状态：正常、有效、错误、警告。每种状态都有不同的颜色和图标。',
      },
    },
  },
}

/**
 * 错误状态
 */
export const WithError: Story = {
  args: {
    label: '邮箱',
    placeholder: '请输入邮箱',
    error: '邮箱格式不正确',
    validationState: 'invalid',
  },
}

/**
 * 成功状态
 */
export const WithSuccess: Story = {
  args: {
    label: '用户名',
    placeholder: '请输入用户名',
    success: '用户名可用',
    validationState: 'valid',
  },
}

/**
 * 警告状态
 */
export const WithWarning: Story = {
  args: {
    label: '密码强度',
    placeholder: '请输入密码',
    warning: '密码强度较弱，建议使用更复杂的密码',
    validationState: 'warning',
  },
}

/**
 * 带前缀图标
 */
export const WithPrefix: Story = {
  args: {
    label: '搜索',
    placeholder: '搜索内容...',
    prefix: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
        />
      </svg>
    ),
  },
  parameters: {
    docs: {
      description: {
        story: '带前缀图标的输入框，图标显示在输入区域左侧。',
      },
    },
  },
}

/**
 * 带后缀图标
 */
export const WithSuffix: Story = {
  args: {
    label: '金额',
    placeholder: '请输入金额',
    suffix: <span className="text-sm text-gray-500">¥</span>,
  },
  parameters: {
    docs: {
      description: {
        story: '带后缀图标的输入框，图标显示在输入区域右侧。',
      },
    },
  },
}

/**
 * 前后缀图标组合
 */
export const WithPrefixAndSuffix: Story = {
  render: () => (
    <div className="max-w-md">
      <Input
        label="网址"
        placeholder="www.example.com"
        prefix={
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9"
            />
          </svg>
        }
        suffix={<span className="text-sm font-medium text-blue-600">.com</span>}
      />
    </div>
  ),
}

/**
 * 禁用状态
 */
export const Disabled: Story = {
  args: {
    label: '禁用输入框',
    placeholder: '无法输入',
    disabled: true,
  },
}

/**
 * 必填字段
 */
export const Required: Story = {
  args: {
    label: '必填字段',
    placeholder: '请输入内容',
    required: true,
  },
  parameters: {
    docs: {
      description: {
        story: '必填字段在浏览器原生验证中使用。',
      },
    },
  },
}

/**
 * 数字输入框
 */
export const NumberInput: Story = {
  args: {
    label: '年龄',
    type: 'number',
    placeholder: '请输入年龄',
  },
}

/**
 * 交互示例 - 受控组件
 */
export const Interactive: Story = {
  render: () => {
    const [value, setValue] = React.useState('')
    const [error, setError] = React.useState('')

    const validate = (val: string) => {
      if (val.length < 3) {
        setError('至少需要 3 个字符')
      } else if (val.length > 20) {
        setError('最多 20 个字符')
      } else {
        setError('')
      }
    }

    return (
      <div className="max-w-md">
        <Input
          label="用户名"
          placeholder="输入用户名验证"
          value={value}
          onChange={e => {
            setValue(e.target.value)
            validate(e.target.value)
          }}
          error={error || undefined}
          success={!error && value ? '验证通过!' : undefined}
          validationState={error ? 'invalid' : value ? 'valid' : 'none'}
          helperText="长度需在 3-20 个字符之间"
        />
        <p className="mt-4 text-sm text-gray-600">当前值: {value || '(空)'}</p>
      </div>
    )
  },
  parameters: {
    docs: {
      description: {
        story: '受控输入框示例，带有实时验证反馈。',
      },
    },
  },
}

/**
 * Textarea 组件
 */
export const TextareaStory: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-6">
      <Textarea label="备注" placeholder="请输入备注信息" helperText="最多 500 个字符" />
      <Textarea
        label="描述"
        placeholder="请输入详细描述"
        maxLength={200}
        showCount
        helperText="请输入详细描述"
      />
      <Textarea label="错误示例" placeholder="输入内容" error="内容不能为空" />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component: 'Textarea 组件用于多行文本输入，支持字符计数和错误状态。',
        story: '展示 Textarea 组件的不同状态。',
      },
    },
  },
}
