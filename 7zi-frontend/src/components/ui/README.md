# 7zi UI 组件库

统一的 React UI 组件库，基于 TypeScript + Tailwind CSS 构建。

任务标签: `T604-frontend-component-library`

## 组件列表

### 核心组件

| 组件 | 文件 | 描述 |
|------|------|------|
| Button | `Button.tsx` | 按钮组件，支持多变体、多尺寸、加载状态、涟漪效果 |
| Input | `Input.tsx` | 输入框组件，支持验证状态、前后缀图标、密码切换 |
| Modal | `Modal.tsx` | 模态框组件，支持多尺寸、ESC关闭、焦点管理 |
| Card | `Card.tsx` | 卡片组件，包含头部、主体、底部、图片、徽章等子组件 |

### 子组件

#### Button 系列
- `Button` - 主按钮组件
- `IconButton` - 图标按钮
- `ButtonGroup` - 按钮组

#### Input 系列
- `Input` - 单行输入框
- `Textarea` - 多行文本域

#### Card 系列
- `Card` - 卡片容器
- `CardHeader` - 卡片头部
- `CardBody` / `CardContent` - 卡片主体
- `CardFooter` - 卡片底部
- `CardTitle` - 标题
- `CardText` / `CardDescription` - 描述文本
- `CardImage` - 图片
- `CardBadge` - 徽章
- `CardActions` - 操作按钮区
- `CardMeta` - 元信息
- `CardOverlay` - 覆盖层

## 使用方法

### 导入组件

```tsx
import { Button, Input, Modal, Card } from '@/components/ui'

// 或从类型文件导入
import type { ButtonProps, InputProps, ModalProps, CardProps } from '@/components/ui/types'
```

### Button 示例

```tsx
<Button variant="primary" size="md" onClick={handleClick}>
  点击我
</Button>

<Button variant="danger" loading>
  加载中...
</Button>

<ButtonGroup orientation="horizontal">
  <Button variant="outline">左</Button>
  <Button variant="outline">右</Button>
</ButtonGroup>
```

### Input 示例

```tsx
<Input
  label="用户名"
  placeholder="请输入用户名"
  error={error}
  helperText="用户名长度 3-20 个字符"
/>

<Input
  label="密码"
  type="password"
  placeholder="请输入密码"
/>
```

### Modal 示例

```tsx
const [isOpen, setIsOpen] = useState(false)

<Modal
  isOpen={isOpen}
  onClose={() => setIsOpen(false)}
  title="确认操作"
  footer={
    <>
      <Button variant="ghost" onClick={() => setIsOpen(false)}>取消</Button>
      <Button onClick={handleConfirm}>确认</Button>
    </>
  }
>
  <p>你确定要执行此操作吗？</p>
</Modal>
```

### Card 示例

```tsx
<Card clickable onClick={handleClick}>
  <CardHeader>
    <CardTitle>卡片标题</CardTitle>
  </CardHeader>
  <CardBody>
    <CardText>卡片内容描述...</CardText>
  </CardBody>
  <CardFooter>
    <Button size="sm">查看详情</Button>
  </CardFooter>
</Card>
```

## 类型定义

所有组件的 Props 类型都已导出，可通过以下方式导入：

```tsx
import type { ButtonProps, InputProps, ModalProps, CardProps } from '@/components/ui'
```

类型定义文件位于 `types.ts`，统一导出了所有核心组件的类型。

## Storybook

组件文档使用 Storybook 管理：

```bash
# 启动开发服务器
npm run storybook

# 构建静态站点
npm run build-storybook
```

Stories 文件位于：
- `stories/Button.stories.tsx`
- `stories/Input.stories.tsx`
- `stories/Modal.stories.tsx`
- `stories/Card.stories.tsx`

每个 Story 包含：
- 组件 API 文档（通过 JSDoc 和 argTypes）
- 多个使用示例
- 交互式 Controls面板
- 暗色模式支持

## 设计系统

组件库基于设计系统构建：
- 设计令牌：`src/styles/tokens.css`
- Tailwind 配置：`tailwind.config.js`
- 支持亮色/暗色主题切换

## 技术栈

- React 19
- TypeScript 5
- Tailwind CSS 4
- Storybook 10

## 开发规范

### 新增组件流程

1. 在 `src/components/ui/` 创建组件文件
2. 定义并导出 Props 接口
3. 在 `types.ts` 中添加类型导出
4. 在 `index.ts` 中添加组件导出
5. 创建对应的 Storybook Stories

### 组件要求

- 使用 TypeScript 严格类型
- 支持 `forwardRef` 转发 ref
- 使用 `React.memo` 优化性能（适用时）
- 包含完整的 JSDoc 注释
- 支持暗色模式
- 响应式设计
