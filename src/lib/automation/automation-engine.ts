/**
 * 自动化规则引擎 —— 根目录门面（re-export）
 *
 * 背景：根 `vitest.config.ts` 把 alias `'@'` 指向根 `src/`，所以
 * `@/lib/automation/automation-engine` 必须在根 `src/lib/automation/` 下存在。
 * 实现位于同目录 `automation-engine.impl.ts`（2026-12-13 T951 从
 * `7zi-frontend/src/lib/automation/automation-engine.ts` 迁入并改相对导入，
 * 使根镜像构建不再依赖 5.4G 子应用目录）。子应用那份实现保留不动，
 * 其自身构建仍自洽；两份实现后续需同步维护，以本根版为准。
 *
 * 注意：本文件内部一律使用相对路径导入，避免别名错位根源复发
 * （子应用 `utils` 与根 `utils` 不是同一模块）。
 */

export type {
  // 触发器 / 动作
  TriggerType,
  ActionType,
  RuleStatus,
  ScheduleType,
  KnownEventType,
  EventType,

  // 配置
  TriggerConfig,
  ActionConfig,
  AutomationRule,

  // 执行
  ExecutionContext,
  ExecutionResult,

  // 校验
  ValidationError,

  // 依赖注入
  AutomationEngineDependencies,
} from './automation-engine.impl'

export {
  AutomationEngine,
  RuleValidator,
  automationEngine,
} from './automation-engine.impl'
