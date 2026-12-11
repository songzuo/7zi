/**
 * @fileoverview 7zi UI 组件库类型定义
 * 
 * 统一导出所有 UI 组件的类型定义，便于在其他地方引用和使用。
 * 
 * 任务标签: T604-frontend-component-library
 */

export type {
  // Button 相关类型
  ButtonProps,
  IconButtonProps,
  ButtonGroupProps,
} from './Button'

export type {
  // Input 相关类型
  InputProps,
  TextareaProps,
} from './Input'

export type {
  // Modal 相关类型
  ModalProps,
} from './Modal'

export type {
  // Card 相关类型
  CardProps,
  CardHeaderProps,
  CardBodyProps,
  CardContentProps,
  CardFooterProps,
  CardImageProps,
  CardTitleProps,
  CardTextProps,
  CardDescriptionProps,
  CardMetaProps,
  CardActionsProps,
  CardOverlayProps,
  CardBadgeProps,
} from './Card'

// 重新导出默认组件以便快速引用
export { Button, IconButton, ButtonGroup } from './Button'
export { Input, Textarea } from './Input'
export { Modal } from './Modal'
export {
  Card,
  CardHeader,
  CardBody,
  CardBodyMain,
  CardContent,
  CardFooter,
  CardImage,
  CardTitle,
  CardText,
  CardDescription,
  CardMeta,
  CardActions,
  CardOverlay,
  CardBadge,
} from './Card'
