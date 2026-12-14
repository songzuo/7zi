import type { Meta, StoryObj } from '@storybook/react'
import {
  Card,
  CardHeader,
  CardBody,
  CardFooter,
  CardTitle,
  CardText,
  CardImage,
  CardBadge,
  CardActions,
  CardMeta,
} from '../Card'
import { Button } from '../Button'

/**
 * Card 组件 - 卡片组件
 * 用于展示内容、图片、信息等，包含增强的交互反馈
 *
 * ## 组件特性
 * - 多种阴影效果：none、sm、md、lg、xl
 * - 可点击状态和悬停效果
 * - 边框高亮
 * - 移动端响应式支持
 * - 图片组件和徽章组件
 */
const meta: Meta<typeof Card> = {
  title: 'Components/Card',
  component: Card,
  parameters: {
    docs: {
      description: {
        component: `
# Card 组件

卡片组件，用于展示内容、图片、信息等。

## 使用场景
- 文章列表
- 产品展示
- 信息卡片
- 数据统计

## 组件 API
- \`shadow\`: 阴影效果 (none | sm | md | lg | xl)
- \`clickable\`: 是否可点击
- \`hoverable\`: 是否启用悬浮效果
- \`bordered\`: 是否启用边框高亮
- \`fullWidthMobile\`: 是否在移动端全宽显示
- \`mobilePadding\`: 移动端内边距

## 子组件
- \`CardHeader\`: 卡片头部
- \`CardBody\`: 卡片主体
- \`CardFooter\`: 卡片底部
- \`CardTitle\`: 标题
- \`CardText\`: 文本
- \`CardImage\`: 图片
- \`CardBadge\`: 徽章
- \`CardActions\`: 操作按钮区
- \`CardMeta\`: 元数据信息
        `,
      },
    },
    layout: 'padded',
  },
  argTypes: {
    shadow: {
      control: 'select',
      options: ['none', 'sm', 'md', 'lg', 'xl'],
      description: '阴影效果',
      table: {
        defaultValue: { summary: 'md' },
      },
    },
    clickable: {
      control: 'boolean',
      description: '是否可点击',
      table: {
        defaultValue: { summary: 'false' },
      },
    },
    hoverable: {
      control: 'boolean',
      description: '是否启用悬浮效果',
      table: {
        defaultValue: { summary: 'true' },
      },
    },
    bordered: {
      control: 'boolean',
      description: '是否启用边框高亮',
      table: {
        defaultValue: { summary: 'false' },
      },
    },
    children: {
      control: 'text',
      description: '卡片内容',
    },
  },
  tags: ['autodocs'],
}

export default meta
type Story = StoryObj<typeof Card>

/**
 * 默认卡片
 */
export const Default: Story = {
  args: {
    children: (
      <div>
        <CardTitle>默认卡片</CardTitle>
        <CardText>这是一个默认的卡片组件，包含标题和内容文本。</CardText>
      </div>
    ),
  },
  decorators: [
    Story => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
}

/**
 * 带头尾的卡片
 */
export const WithHeaderFooter: Story = {
  render: () => (
    <div className="max-w-sm">
      <Card>
        <CardHeader>
          <CardTitle>卡片标题</CardTitle>
        </CardHeader>
        <CardBody>
          <CardText>这是卡片的主体内容区域。可以使用段落、列表、图片等多种内容形式。</CardText>
        </CardBody>
        <CardFooter>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-500">2024-01-15</span>
            <Button size="sm">查看详情</Button>
          </div>
        </CardFooter>
      </Card>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '带头部和底部的完整卡片结构。',
      },
    },
  },
}

/**
 * 带图片的卡片
 */
export const WithImage: Story = {
  render: () => (
    <div className="max-w-sm">
      <Card>
        <CardImage
          src="https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=800&q=80"
          alt="山景"
          height="md"
        />
        <CardBody>
          <CardTitle>美丽的山景</CardTitle>
          <CardText>
            这是一张美丽的山景图片。CardImage 组件支持多种高度和对象适应方式，
            还可以启用悬停缩放效果。
          </CardText>
          <CardMeta>
            <span>📍 阿尔卑斯山</span>
            <span>•</span>
            <span>👁️ 1.2k 浏览</span>
          </CardMeta>
        </CardBody>
      </Card>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '带图片的卡片，展示图片、标题、描述和元信息。',
      },
    },
  },
}

/**
 * 可点击卡片
 */
export const Clickable: Story = {
  render: () => (
    <div className="max-w-sm">
      <Card
        clickable
        onClick={() => alert('卡片被点击!')}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            alert('卡片被点击!')
          }
        }}
        role="button"
        tabIndex={0}
      >
        <CardBody>
          <CardTitle>可点击卡片</CardTitle>
          <CardText>
            点击这个卡片试试！可点击的卡片会显示悬停效果，并且可以响应点击和键盘事件。
          </CardText>
          <CardActions align="left">
            <span className="text-sm text-blue-600">点击查看 →</span>
          </CardActions>
        </CardBody>
      </Card>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '可点击卡片，带有悬停效果和点击反馈。适合用于文章列表、产品网格等场景。',
      },
    },
  },
}

/**
 * 带徽章的卡片
 */
export const WithBadge: Story = {
  render: () => (
    <div className="max-w-sm">
      <Card>
        <CardBody>
          <div className="mb-3 flex items-start justify-between">
            <CardTitle>新功能发布</CardTitle>
            <CardBadge color="blue">NEW</CardBadge>
          </div>
          <CardText>我们发布了全新的功能，包括性能优化、界面改进和新特性支持。</CardText>
          <div className="mt-3 flex gap-2">
            <CardBadge color="green" variant="soft">
              已上线
            </CardBadge>
            <CardBadge color="purple" variant="outline">
              v2.0
            </CardBadge>
          </div>
        </CardBody>
      </Card>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '带徽章的卡片，徽章用于标记状态、标签等信息。',
      },
    },
  },
}

/**
 * 不同阴影效果
 */
export const Shadows: Story = {
  render: () => (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
      {(['none', 'sm', 'md', 'lg', 'xl'] as const).map(shadow => (
        <Card key={shadow} shadow={shadow}>
          <CardBody>
            <p className="text-center font-medium capitalize">{shadow}</p>
          </CardBody>
        </Card>
      ))}
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '展示不同阴影效果的卡片：none、sm、md、lg、xl。',
      },
    },
  },
}

/**
 * 边框高亮卡片
 */
export const Bordered: Story = {
  render: () => (
    <div className="max-w-sm">
      <Card bordered>
        <CardBody>
          <CardTitle>边框高亮卡片</CardTitle>
          <CardText>悬停时边框颜色会变化，突出卡片的交互性。适用于可交互的卡片元素。</CardText>
        </CardBody>
      </Card>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '启用边框高亮的卡片，悬停时边框颜色变化。',
      },
    },
  },
}

/**
 * 禁用悬停效果
 */
export const NoHover: Story = {
  args: {
    hoverable: false,
    children: (
      <CardBody>
        <CardTitle>无悬停效果卡片</CardTitle>
        <CardText>这个卡片没有悬停效果，适合静态展示内容。</CardText>
      </CardBody>
    ),
  },
  decorators: [
    Story => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
}

/**
 * 卡片网格布局
 */
export const GridLayout: Story = {
  render: () => (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {[1, 2, 3, 4, 5, 6].map(i => (
        <Card key={i} clickable hoverable>
          <CardImage
            src={`https://picsum.photos/seed/${i}/400/200`}
            alt={`图片 ${i}`}
            height="sm"
          />
          <CardBody>
            <CardTitle size="md">卡片标题 {i}</CardTitle>
            <CardText>这是卡片 {i} 的描述内容，简要介绍卡片的主要信息。</CardText>
            <CardMeta>
              <span>作者 {i}</span>
              <span>•</span>
              <span>{i * 100} 阅读</span>
            </CardMeta>
          </CardBody>
        </Card>
      ))}
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '卡片网格布局，响应式展示多个卡片。',
      },
    },
  },
}

/**
 * 带操作按钮的卡片
 */
export const WithActions: Story = {
  render: () => (
    <div className="max-w-sm">
      <Card>
        <CardBody>
          <CardTitle>操作卡片</CardTitle>
          <CardText>这是带有操作按钮的卡片示例。底部区域可以放置各种操作按钮。</CardText>
          <CardActions align="right">
            <Button variant="ghost" size="sm">
              取消
            </Button>
            <Button size="sm">确认</Button>
          </CardActions>
        </CardBody>
      </Card>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '带操作按钮的卡片，底部按钮区域可灵活配置。',
      },
    },
  },
}

/**
 * 产品卡片示例
 */
export const ProductCard: Story = {
  render: () => (
    <div className="max-w-sm">
      <Card clickable>
        <div className="relative">
          <CardImage
            src="https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=600&q=80"
            alt="耳机"
            height="md"
            zoomOnHover
          />
          <div className="absolute top-2 right-2">
            <CardBadge color="red">限时 -30%</CardBadge>
          </div>
        </div>
        <CardBody>
          <div className="flex items-start justify-between">
            <div>
              <CardTitle size="md">无线降噪耳机</CardTitle>
              <CardText>高品质音效，40小时续航</CardText>
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[var(--color-primary)]">¥899</span>
            <span className="text-sm text-gray-400 line-through">¥1,299</span>
          </div>
          <CardMeta>
            <span>⭐ 4.8</span>
            <span>•</span>
            <span>已售 2.3k</span>
          </CardMeta>
          <CardActions align="center">
            <Button size="sm" fullWidth>
              加入购物车
            </Button>
          </CardActions>
        </CardBody>
      </Card>
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '完整的产品卡片示例，包含图片、徽章、价格、评分和购买按钮。',
      },
    },
  },
}

/**
 * 统计数据卡片
 */
export const StatsCard: Story = {
  render: () => (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
      {[
        { label: '总用户', value: '12,345', change: '+12.5%', up: true },
        { label: '今日订单', value: '1,234', change: '+8.2%', up: true },
        { label: '总收入', value: '¥98,765', change: '-2.1%', up: false },
        { label: '活跃用户', value: '8,924', change: '+15.3%', up: true },
      ].map(stat => (
        <Card key={stat.label}>
          <CardBody>
            <p className="text-sm text-gray-500">{stat.label}</p>
            <p className="mt-1 text-2xl font-bold">{stat.value}</p>
            <p className={`mt-1 text-sm ${stat.up ? 'text-green-600' : 'text-red-600'}`}>
              {stat.up ? '↑' : '↓'} {stat.change}
            </p>
          </CardBody>
        </Card>
      ))}
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story: '统计数据卡片，用于仪表板展示关键指标。',
      },
    },
  },
}
