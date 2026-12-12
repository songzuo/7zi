/**
 * 自动化规则引擎 —— 根目录门面（re-export）
 *
 * 背景：根 `vitest.config.ts` 把 alias `'@'` 指向根 `src/`，所以
 * `@/lib/automation/automation-engine` 必须在根 `src/lib/automation/` 下存在。
 * 真正的实现位于 `7zi-frontend/src/lib/automation/automation-engine.ts`，
 * 这里只做转发（含全部类型导出），不复制实现。
 *
 * 注意：本文件内部一律使用**相对路径**，避免再次踩 alias 坑
 * （根 `src/lib/utils.ts` 并不导出 `generateSecureId`）。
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
} from '../../../7zi-frontend/src/lib/automation/automation-engine'

export {
  AutomationEngine,
  RuleValidator,
  automationEngine,
} from '../../../7zi-frontend/src/lib/automation/automation-engine'
