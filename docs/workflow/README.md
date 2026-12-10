# Workflow 域文档（`src/lib/workflow/**`）

> **文档状态**：由 T319 子代理基于源码实测生成（2026-11-01）。
> 源码范围：`src/lib/workflow/`（含 `executors/`、`monitoring/` 两个子目录）、`src/types/workflow.ts`。
> **标注约定**：✅ **当前实现事实** = 从源码读出、可直接依赖；⚠️ **待确认** = 与 T316（workflow 域修复）相关的待回填点。

---

## 1. 模块定位与职责

Workflow 域是 7zi 的可视化工作流引擎，负责「定义 → 触发 → 执行 → 监控 → 版本/审计」的完整闭环。

| 子域 | 文件 | 职责 |
|---|---|---|
| **引擎** | `engine.ts` | 原始 `WorkflowEngine`（线性图执行 + 统计） |
| **执行器（4 套并存）** | `executor.ts`（`EnhancedWorkflowExecutor`）、`WorkflowExecutor.ts`（`WorkflowExecutor`）、`executor-optimized.ts`（`OptimizedWorkflowExecutor`）、`executor-batch.ts`（`BatchWorkflowExecutor`） | 节点执行、实例管理、批处理与增量更新 |
| **编排器** | `VisualWorkflowOrchestrator.ts` | 可视化画布编排：节点注册、事件监听、暂停/恢复、节点状态追踪 |
| **节点执行器** | `executors/registry.ts` + `start/end/agent/condition/parallel/wait/human-input/loop` | 每种 `NodeType` 的具体执行逻辑，通过 `NodeExecutorRegistry` 注册 |
| **触发器** | `triggers.ts` | `TriggerManager`（extends `EventEmitter`），支持 schedule / event / webhook / cron 四类 |
| **调度器** | `scheduler.ts` | `WorkflowScheduler`：工作流注册、触发器增删启停、任务队列与并发控制 |
| **DSL** | `dsl.ts` | `WorkflowDSLParser`：JSON/YAML 工作流 DSL 解析与校验 |
| **版本控制** | `version-service.ts` | `WorkflowVersionService`：版本快照、diff、对比、回滚、版本设置 |
| **历史/审计** | `history.ts` | `WorkflowHistoryService`：操作审计写入、查询、CSV/JSON 导出、清理 |
| **监控** | `monitoring/`（`index.ts`、`ExecutionTracker`、`StepRecorder`、`MetricsCollector`、`AlertManager`、`RealtimeService`、`types.ts`） | 执行追踪、步骤录制、指标聚合、告警、实时推送 |

**消费方**：`src/app/api/workflow/**`（含 `versions/`、`history/`、`executions/`）、`src/app/api/workflow/history/export/route.ts`、`src/components/workflow/**`、`src/lib/ai/code/task-parser-integration.ts`。

---

## 2. 公开 API 签名表（实测）

### 2.1 统一出口 `src/lib/workflow/index.ts`

✅ 这是 workflow 域的推荐 import 入口，一次性 re-export 下列全部符号。

### 2.2 引擎与执行器

| 导出 | 位置 | 签名 / 说明 |
|---|---|---|
| `WorkflowEngine` / `workflowEngine` | `engine.ts` | 类 / 单例。方法：`registerWorkflow(workflow)`、`getWorkflow(workflowId)`、`validateWorkflow(workflow): { valid: boolean; errors: string[] }`、`createInstance(workflowId, inputs?)`、`getInstance(id)`、`getAllInstances(workflowId?)`、`cancelInstance(id)`、`getStatistics(workflowId)` |
| `EnhancedWorkflowExecutor` / `enhancedWorkflowExecutor` | `executor.ts:19,585` | 类 / 单例。方法：`registerWorkflow`、`getWorkflow`、`validateWorkflow`、`createInstance(workflowId, inputs?)`、`executeInstance(instanceId): Promise<WorkflowInstance>`、`getInstance`、`getAllInstances`、`cancelInstance`、`getStatistics`、`clearInstances` |
| `WorkflowExecutor` / `workflowExecutor` | `WorkflowExecutor.ts:60,592` | 类 / 单例（与 `EnhancedWorkflowExecutor` **同名方法、近似实现**）。额外内部函数 `toNodeExecutionResult(nodeId, executionResult, startTime, input?)`（未导出） |
| `OptimizedWorkflowExecutor` / `optimizedWorkflowExecutor` | `executor-optimized.ts:63,783` | 类 / 单例，构造 `constructor(cacheSize = 1000)`。除同名方法外额外：`getPerformanceMetrics(): PerformanceMetrics`、`resetPerformanceMetrics()`、`clearCache()`、`getCacheStats()` |
| `BatchWorkflowExecutor` / `batchWorkflowExecutor` | `executor-batch.ts:69,331` | 类 / 单例（依赖 `optimizedWorkflowExecutor`）。`executeBatch(request: BatchExecutionRequest): Promise<BatchExecutionResult>`、`addStateChangeListener`、`removeStateChangeListener`、`recordIncrementalUpdate`、`getIncrementalUpdates`、`applyIncrementalUpdates`、`clearIncrementalUpdates`、`getBatchStatistics` |
| `BatchExecutionRequest` / `BatchExecutionResult` / `IncrementalStateUpdate` / `StateChangeEvent` | `executor-batch.ts:17,31,47,57` | 类型 |

### 2.3 可视化编排器 `VisualWorkflowOrchestrator.ts`

| 导出 | 签名 |
|---|---|
| `VisualWorkflowOrchestrator` / `visualWorkflowOrchestrator` | 类 / 单例，构造 `constructor(config: OrchestratorConfig = {})` |
| `registerExecutor` | `registerExecutor(type: NodeType, handler: NodeExecutorHandler): void` |
| `addEventListener` / `removeEventListener` | `(listener: EventListener): void` |
| `createInstance` | `createInstance(workflow: WorkflowDefinition, inputs: Record<string, unknown> = {}): WorkflowInstance` |
| `validateWorkflow` | `validateWorkflow(workflow: WorkflowDefinition): { valid: boolean; errors: string[] }` |
| `execute` | `execute(workflow: WorkflowDefinition, inputs: Record<string, unknown> = {}): Promise<WorkflowInstance>` |
| `getInstance` / `getNodeState` / `getAllInstances` | `(instanceId) => WorkflowInstance \| undefined` / `(instanceId, nodeId) => OrchestratorNodeState \| undefined` / `(): WorkflowInstance[]` |
| `cancel` / `pause` / `resume` | `(instanceId: string): void` |
| `getStatistics` | `(workflowId: string)` → 统计对象 |
| 类型导出 | `OrchestratorNodeState`、`OrchestratorExecutionResult`、`NodeExecutorHandler`、`ExecutionContext`、`WorkflowExecutionEvent`、`EventListener`、`OrchestratorConfig`、`NodeStateMap` |

### 2.4 节点执行器 `executors/`

| 导出 | 位置 | 说明 |
|---|---|---|
| `NodeExecutorRegistry` | `registry.ts:17` | `register(executor)`、`get(nodeType): NodeExecutor \| undefined`、`has(nodeType): boolean`，另有 `getAll()`/`getSupportedTypes()` 等 |
| `nodeExecutorRegistry` | `registry.ts` | 全局单例（构造时注册全部内置执行器） |
| `HumanInputNodeExecutor` / `humanInputNodeExecutor` | `human-input-executor.ts:32,421` | 人工输入节点；类型 `HumanInputConfig` |
| `LoopNodeExecutor` / `loopNodeExecutor` | `loop-executor.ts` | 循环节点；类型 `LoopConfig`、`LoopType`（`'while' \| 'doWhile' \| 'for' \| 'foreach'`）、`LoopIterationResult`、`LoopExecutionResult` |
| 内置执行器（未在 index.ts 单独导出，经 registry 使用） | `start-executor.ts`、`end-executor.ts`、`agent-executor.ts`、`condition-executor.ts`、`parallel-executor.ts`、`wait-executor.ts` | 对应 `NodeType.START/END/AGENT/CONDITION/PARALLEL/WAIT` |

### 2.5 触发器 `triggers.ts`

| 导出 | 签名 / 说明 |
|---|---|
| `TriggerManager` / `triggerManager` | 类（extends `EventEmitter`）/ 单例。`registerTrigger(trigger: TriggerDefinition): Promise<void>`、`unregisterTrigger(triggerId): Promise<void>`、`startTrigger`、`stopTrigger`、`getTrigger`、`getAllTriggers`、`getActiveTriggers`、`hasTrigger`、`getTriggersByType`、`getTriggersByWorkflow`、`setTriggerCallback(triggerId, callback)`、`getTriggerStats` |
| `TriggerType` | 枚举（schedule / event / webhook / cron 等） |
| `TriggerStatus` | 枚举（`ACTIVE` / `INACTIVE` / 等） |
| `TriggerEventType` | 枚举 |
| 类型 | `TriggerDefinition`、`TriggerEventPayload`、`TriggerCallback`、`ITrigger`、`ScheduleTriggerConfig`、`EventTriggerConfig`、`WebhookTriggerConfig`、`CronTriggerConfig` |

### 2.6 调度器 `scheduler.ts`

| 导出 | 签名 |
|---|---|
| `WorkflowScheduler` / `workflowScheduler` | 类 / 单例，构造 `constructor(config?: Partial<SchedulerConfig>)` |
| `registerWorkflow` / `unregisterWorkflow` | `(workflow: WorkflowDefinition): void` / `(workflowId: string): void` |
| `addTrigger` / `removeTrigger` | `(trigger: TriggerDefinition): Promise<void>` / `(triggerId: string): Promise<void>` |
| `startTrigger` / `stopTrigger` | `(triggerId: string): Promise<void>` |
| `triggerWorkflow` | `triggerWorkflow(workflowId: string, triggerId: string, data?: unknown): Promise<void>` |
| `getTask` / `getAllTasks` | `(taskId): ScheduleTask \| undefined` / `(filters?): ScheduleTask[]` |
| `cancelTask` | `(taskId: string): Promise<void>` |
| `getStatistics` / `getWorkflowStatistics` | `(): {...}` / `(workflowId: string): {...}` |
| `stop` | `(): Promise<void>` |
| `cleanupCompletedTasks` | `(olderThan: number = 3600000): void` |
| `ScheduleTaskStatus` | 枚举：`PENDING/RUNNING/COMPLETED/FAILED/CANCELLED` |
| `ScheduleTask` / `SchedulerConfig` | 类型。`SchedulerConfig = { maxConcurrentTasks?; taskQueueSize?; taskTimeout?; retryPolicy?: { maxRetries; backoff: 'fixed' \| 'exponential'; interval } }` |

### 2.7 DSL `dsl.ts`

| 导出 | 签名 |
|---|---|
| `WorkflowDSLParser` / `workflowDSLParser` | 类 / 单例。`parse(content: string, format: DSLFormat = DSLFormat.JSON): ParseResult`、`parseFile(filePath: string): ParseResult` |
| `DSLFormat` | 枚举：`JSON = 'json'`、`YAML = 'yaml'` |
| `WorkflowDSL` / `ParseResult` | 类型。`ParseResult = { success: boolean; workflow?: WorkflowDefinition; errors: string[]; warnings: string[] }` |
| `createExampleWorkflowDSL` | 生成示例 DSL |

### 2.8 版本控制 `version-service.ts`

| 导出 | 签名 |
|---|---|
| `WorkflowVersionService` / `workflowVersionService` | 类 / 单例 |
| `createVersion` | `(workflow: WorkflowDefinition, options?: { changeSummary?; changeType?: 'create' \| 'update' \| 'rollback' \| 'restore'; createdBy?; parentVersionId? }): Promise<WorkflowVersion>` |
| `getVersions` | `(workflowId, options?: { limit?; offset? }): Promise<{ versions: WorkflowVersion[]; total: number }>`（默认 limit 50） |
| `getVersion` | `(versionId: string): Promise<WorkflowVersion \| null>` |
| `getLatestVersion` | `(workflowId: string): Promise<WorkflowVersion \| null>` |
| `compareVersions` | `(fromVersionId: string, toVersionId: string): Promise<VersionDiff>`（命中 `workflow_version_diffs` 缓存直接返回） |
| `rollbackToVersion` | `(workflowId: string, versionId: string, options?: { createdBy? }): Promise<WorkflowVersion>` |
| `cleanupOldVersions` | `(workflowId: string): Promise<number>` |
| `getVersionSettings` / `updateVersionSettings` | `(workflowId): Promise<VersionSettings>` / `(workflowId, settings: Partial<Omit<VersionSettings,'workflowId'>>): Promise<VersionSettings>` |
| `deleteAllVersions` | `(workflowId: string): Promise<void>` |
| 类型 | `WorkflowVersion`、`VersionDiff`、`VersionSettings` |

### 2.9 历史 / 审计 `history.ts`

| 导出 | 签名 |
|---|---|
| `WorkflowHistoryService` / `workflowHistoryService` | 类 / 单例 |
| `recordOperation` | `(entry: Omit<WorkflowHistoryEntry,'id'\|'timestamp'>): Promise<WorkflowHistoryEntry>` |
| `recordBatchOperations` | `(entries: Array<Omit<WorkflowHistoryEntry,'id'\|'timestamp'>>): Promise<WorkflowHistoryEntry[]>`（事务，失败 ROLLBACK 并 rethrow） |
| `queryHistory` | `(filter: HistoryQueryFilter = {}, options?: { limit?; offset?; orderBy?: 'timestamp' \| 'duration' }): Promise<HistoryQueryResult>` |
| `getWorkflowHistory` / `getUserHistory` / `getOperationHistory` / `getHistoryByTimeRange` | 均为 `(..., options?: { limit?; offset? }): Promise<HistoryQueryResult>` |
| `exportToCSV` | `(filter: HistoryQueryFilter = {}): Promise<...>` |
| `exportToJSON` | `(filter = {}): Promise<{ json: string; filename: string; recordCount: number }>`（内部 limit 10000） |
| `getWorkflowAuditStats` | `(workflowId: string): Promise<{...}>` |
| `cleanupOldHistory` | `(retentionDays: number): Promise<number>` |
| `deleteWorkflowHistory` | `(workflowId: string): Promise<number>` |
| `OperationType` | 联合类型（create/update/delete/execute/rollback/... 等） |
| `WorkflowHistoryEntry` / `HistoryQueryFilter` / `HistoryQueryResult` | 类型 |

### 2.10 监控 `monitoring/`

| 导出 | 位置 | 说明 |
|---|---|---|
| `WorkflowMonitoring` / `workflowMonitoring` | `monitoring/index.ts:33,537` | 统一门面；`MonitoringConfig` 类型 |
| `ExecutionTracker` / `executionTracker` | `monitoring/ExecutionTracker.ts:18,384` | 执行追踪 |
| `StepRecorder` / `stepRecorder` | `monitoring/StepRecorder.ts:16,364` | 步骤录制 |
| `MetricsCollector` / `metricsCollector` | `monitoring/MetricsCollector.ts:19,374` | 指标聚合，构造 `new MetricsCollector(executionTracker, stepRecorder)` |
| `AlertManager` / `alertManager` | `monitoring/AlertManager.ts:18,518` | 告警管理 |
| `RealtimeService` / `realtimeService` | `monitoring/RealtimeService.ts:24,254` | 实时推送 |
| 类型 / 枚举 | `monitoring/types.ts` | `WorkflowExecutionStatus`、`AlertLevel`、`AlertType`、`WorkflowExecution`、`NodeExecution`、`NodeExecutionMetrics`、`ExecutionMetrics`、`NodeMetricsSummary`、`AlertConfig`、`Alert`、`ExecutionSummary`、`ExecutionQueryParams`、`ExecutionEvent` |

### 2.11 公共类型 `src/lib/workflow/types.ts` 与 `src/types/workflow.ts`

| 导出 | 说明 |
|---|---|
| `ExecutionContext`、`LogEntry`、`ExecutionError`、`ExecutionMetrics`、`ExecutionResult`、`NodeExecutor`（接口） | `src/lib/workflow/types.ts` |
| `createExecutionContext` | `(initialData?: Record<string, unknown>, config?: Record<string, unknown>): ExecutionContext` |
| `addLog` | `(context: ExecutionContext, level: LogEntry['level'], message: string): void` |
| `calculateDuration` | `(startTime: string \| Date, endTime: string \| Date): number` |
| `NodeType`、`NodeStatus`、`EdgeType`、`WorkflowStatus`、`InstanceStatus`（枚举） | `src/types/workflow.ts:9,122,134,144,154` |
| `WorkflowNode`、`WorkflowEdge`、`WorkflowDefinition`、`WorkflowInstance`、`NodeExecutionResult`、`WorkflowHistory`、`WorkflowStatistics`、`FormField`、`FormSchema`、`LoopConfig`、`SubWorkflowConfig`、`AdvancedCondition`、`ParallelConfig`、`AIAgentConfig` | `src/types/workflow.ts` |

---

## 3. 数据流 / 调用关系

```
                     ┌───────────────── 定义层 ─────────────────┐
                     │ JSON/YAML DSL ──▶ WorkflowDSLParser.parse  │
                     │                    └─▶ WorkflowDefinition  │
                     └──────────────────────┬──────────────────────┘
                                            ▼
   ┌─────────────── 执行层（4 套并存，职责不同）────────────────┐
   │ EnhancedWorkflowExecutor  ← WorkflowScheduler 依赖它      │
   │ WorkflowExecutor                                            │
   │ OptimizedWorkflowExecutor ← BatchWorkflowExecutor 依赖它   │
   │ VisualWorkflowOrchestrator（编排器，画布场景）             │
   └───────────────────────┬──────────────────────────────────┘
                           ▼
              NodeExecutorRegistry（按 NodeType 路由）
        start / end / agent / condition / parallel / wait / human-input / loop
                           │
                           ▼
                  WorkflowInstance（内存 Map）
                           │
        ┌──────────────────┼──────────────────┐
        ▼                  ▼                  ▼
  monitoring/         version-service      history.ts
  Tracker/Recorder    （快照/diff/回滚）    （审计/导出）
  Metrics/Alert/
  Realtime
```

**触发链路**：`TriggerManager`（cron/schedule/event/webhook）→ 事件回调 → `WorkflowScheduler.triggerWorkflow(workflowId, triggerId, data)` → 创建 `ScheduleTask` 排队 → 调 `enhancedWorkflowExecutor.executeInstance()` → 完成/失败后写 `workflow_history`。

**版本链路**：工作流更新 → `createVersion()` 写 `workflow_versions` → `compareVersions()` 生成/复用 `workflow_version_diffs` → `rollbackToVersion()` 生成新的 rollback 版本快照。

**审计链路**：`recordOperation()` → 表 `workflow_history`（字段含 `operation/success/error_code/error_message/duration/related_version_id/related_instance_id/related_node_id`）→ `queryHistory()` → `exportToCSV()` / `exportToJSON()`。

---

## 4. 配置项与常量

| 项 | 值 | 位置 |
|---|---|---|
| `SchedulerConfig.maxConcurrentTasks` | 由构造入参决定（`Partial<SchedulerConfig>`） | `scheduler.ts:78` |
| `SchedulerConfig.taskQueueSize` | 同上 | `scheduler.ts:57` |
| `SchedulerConfig.taskTimeout` | 同上（毫秒） | `scheduler.ts:58` |
| `SchedulerConfig.retryPolicy` | `{ maxRetries, backoff: 'fixed' \| 'exponential', interval }` | `scheduler.ts:59` |
| `cleanupCompletedTasks(olderThan = 3600000)` | 默认清理 1 小时前已完成任务 | `scheduler.ts:480` |
| `OptimizedWorkflowExecutor` 缓存 | `constructor(cacheSize = 1000)` | `executor-optimized.ts:79` |
| `WorkflowVersionService` 默认 limit | `options.limit \|\| 50` | `version-service.ts:170` |
| `exportToJSON` 内部 limit | `10000` | `history.ts:387` |
| `batchWorkflowExecutor` 默认 baseExecutor | `optimizedWorkflowExecutor` | `executor-batch.ts:331` |
| `WorkflowDSLParser` 默认格式 | `DSLFormat.JSON` | `dsl.ts:96` |

---

## 5. 环境变量

✅ **workflow 域自身不直接读取环境变量。** 间接依赖：

| 变量 | 读取位置 | 说明 |
|---|---|---|
| `DATABASE_PATH` | `src/lib/db/connection.ts:55` | `version-service.ts` / `history.ts` 通过 `getDatabaseAsync()` 使用该 SQLite 库 |
| `NODE_ENV` | `src/lib/db/connection.ts:60,73` | `test` 环境用内存库 |

---

## 6. 错误码与异常语义

### 6.1 库层：抛出 `Error` 的场景（实测枚举）

✅ workflow 域**不使用自定义错误类**，统一 `throw new Error(msg)`。实测消息：

**工作流/实例相关**
- `工作流不存在: ${workflowId}` / `工作流不存在: ${instance.workflowId}`
- `实例不存在: ${instanceId}` / `实例状态错误: ${instance.status}`
- `节点不存在: ${nodeId}` / `未找到开始节点` / `No start node found`
- `Workflow validation failed: ${errors}` / `工作流验证失败: ${errors}`
- `没有找到节点类型 ${node.type} 的执行器` / `No executor found for node type: ${node.type}`
- `startResult is undefined` / `endResult is undefined`

**调度器**
- `任务不存在: ${taskId}` / `任务队列已满`
- `触发器不存在: ${triggerId}` / `不支持的触发器类型: ${trigger.type}`
- `触发器验证失败: ${errors}` / `触发器未运行`

**Webhook**
- `Webhook 签名缺失: 未在请求头中找到签名` / `Webhook 签名格式不正确` / `Webhook 签名验证失败`

**版本服务**
- `Version not found` / `Version does not belong to this workflow`

**DSL**
- `不支持的格式: ${format}` / `不支持的文件扩展名: ${ext}`

**条件表达式**
- `字段为空` / `字段格式错误: ${field}` / `字段没有命中任何取值: ${field}`
- `无效的取值: ${trimmed}` / `无效的步进值: ${trimmed}` / `步进值必须为正数: ${trimmed}`
- `无效的范围: ${trimmed}` / `取值超出范围 [${min}, ${max}]: ${trimmed}`
- `条件表达式执行错误: ${msg}`

**人工输入**
- `未找到待处理的人工输入任务: ${taskKey}` / `IP 不在白名单中`

### 6.2 不抛错的返回式失败

| 场景 | 返回 |
|---|---|
| DSL 解析失败 | `ParseResult = { success: false, errors: string[], warnings: string[] }`（不抛） |
| 触发器校验失败 | `registerTrigger` **抛** `触发器验证失败: ...`；内部 `validateTrigger` 返回 `{ valid, errors }` |
| `version-service.getVersion` | 版本不存在返回 `null`（不抛） |
| `version-service.getLatestVersion` | 无版本返回 `null` |
| `compareVersions` | 命中缓存返回缓存 diff；否则计算 |
| `rollbackToVersion` | 版本不存在 / 归属不符 **抛** `Error` |
| `history.recordBatchOperations` | 事务失败 → ROLLBACK 后 rethrow |

### 6.3 API 层错误码

统一使用 `src/lib/api/error-handler.ts` + `ErrorType`（`src/lib/api/error-types.ts:12`）：
`VALIDATION_ERROR`、`NOT_FOUND`、`UNAUTHORIZED`、`FORBIDDEN`、`RATE_LIMIT_EXCEEDED`、`INTERNAL_ERROR`、`BAD_REQUEST`、`SERVICE_UNAVAILABLE`、`REGISTRATION_FAILED`、`WEAK_PASSWORD`、`MISSING_TOKEN`、`CONFLICT`。
非 development 环境 `error.message` 被替换为 `'An error occurred'`。

---

## 7. 测试覆盖现状与运行方式

✅ **测试文件与用例数（实测 `it(`/`test(` 计数）**

| 测试文件 | 用例数 |
|---|---|
| `src/lib/workflow/__tests__/VisualWorkflowOrchestrator.test.ts` | 102 |
| `src/lib/workflow/__tests__/visual-orchestrator.test.ts` | 52 |
| `src/lib/workflow/__tests__/visual-orchestrator.core.test.ts` | 45 |
| `src/lib/workflow/__tests__/TaskParser.test.ts` | 42 |
| `src/lib/workflow/__tests__/executor.test.ts` | 34 |
| `src/lib/workflow/__tests__/loop-executor.test.ts` | 32 |
| `src/lib/workflow/__tests__/executor-edge-cases.test.ts` | 29 |
| `src/lib/workflow/__tests__/workflow-state-machine-edge-cases.test.ts` | 29 |
| `src/lib/workflow/__tests__/version-service.test.ts` | 23 |
| `src/lib/workflow/__tests__/history.test.ts` | 22 |
| `src/lib/workflow/__tests__/orchestrator-edge-cases.test.ts` | 20 |
| `src/lib/workflow/__tests__/task-creation.integration.test.ts` | 19 |
| `src/lib/workflow/__tests__/cron-trigger.test.ts` | 18 |
| `src/lib/workflow/__tests__/scheduler.test.ts` | 18 |
| `src/lib/workflow/__tests__/workflow-execution.integration.test.ts` | 16 |
| `src/lib/workflow/__tests__/human-input-executor.test.ts` | 15 |
| `src/lib/workflow/__tests__/workflow-validation.test.ts` | 15 |
| `src/lib/workflow/__tests__/dsl.test.ts` | 14 |
| `src/lib/workflow/__tests__/incremental-zscore.test.ts` | 11 |
| `src/lib/workflow/__tests__/bug-verification.test.ts` | 10 |
| `src/lib/workflow/__tests__/performance-benchmark.test.ts` | 10 |
| **小计** | **512** |

**运行方式（仓库根目录执行）**：

```bash
# 只跑 workflow 域
npx vitest run src/lib/workflow

# 单文件
npx vitest run src/lib/workflow/__tests__/loop-executor.test.ts

# 覆盖率
npx vitest run --coverage src/lib/workflow

# API 集成测试
npx vitest run src/app/api/workflow
```

> ⚠️ **待确认 #W-1**：上表为 T319 快照时刻（2026-11-01）的静态用例计数，**非实跑通过率**。T316 正在修 workflow 域失败用例（任务书重点：`loop-executor` / `orchestrator-edge-cases` / `scheduler` / `version-service` / `executor-extended`），完成后需回填实跑数字。

---

## 8. 常见问题（FAQ）

**Q1：`executor.ts` 和 `WorkflowExecutor.ts` 有什么区别？能用哪个？**
✅ 两个文件实现高度相似但**不是同一份代码**：`executor.ts` 是 `EnhancedWorkflowExecutor`（头部注释「增强的工作流执行器」），`WorkflowExecutor.ts` 是 `WorkflowExecutor`（「真实工作流执行器」，多一个内部 `toNodeExecutionResult` 转换器）。方法签名几乎一致。`src/lib/workflow/index.ts` 只导出 `WorkflowExecutor`；而 `WorkflowScheduler` 依赖的是 `enhancedWorkflowExecutor`（`scheduler.ts:7`）。⚠️ 见 #W-2。

**Q2：`WorkflowEngine` / `EnhancedWorkflowExecutor` / `VisualWorkflowOrchestrator` 该用哪个？**
✅ 三者定位不同：
- `WorkflowEngine`：最早期实现，图遍历 + 统计；
- `EnhancedWorkflowExecutor` / `WorkflowExecutor`：走 `NodeExecutorRegistry` 的标准节点执行；
- `VisualWorkflowOrchestrator`：给可视化画布用，支持节点级事件、暂停/恢复、节点状态查询、动态注册执行器。
新接入建议走 `index.ts` 的 `WorkflowExecutor` + `VisualWorkflowOrchestrator`。

**Q3：工作流实例存在哪里？会持久化吗？**
✅ 实例存在各执行器类的**内存 `Map`**（`private instances: Map<string, WorkflowInstance>`），**不持久化**，进程重启即丢。只有版本（`workflow_versions`）和审计（`workflow_history`）落 SQLite。

**Q4：触发器怎么配 cron？**
✅ `TriggerManager` 的 `CronTriggerConfig`；测试文件 `src/lib/workflow/__tests__/cron-trigger.test.ts`（18 例）覆盖。`WorkflowScheduler.addTrigger(trigger)` 会同时在 `TriggerManager` 与 `WorkflowScheduler` 内部登记。

**Q5：`compareVersions` 会重复计算吗？**
✅ 不会。`workflow_version_diffs` 表按 `(from_version_id, to_version_id)` 缓存，命中直接返回缓存 diff。

**Q6：`rollbackToVersion` 会删除旧版本吗？**
✅ 不会。回滚会**新建**一个 `changeType: 'rollback'` 的新版本快照，旧版本保留。清理靠 `cleanupOldVersions(workflowId)`（按 `VersionSettings.maxVersions` 与 `retentionDays`）。

**Q7：怎么查某次执行的审计记录？**
✅ `workflowHistoryService.getWorkflowHistory(workflowId)` / `getOperationHistory(operation)` / `getHistoryByTimeRange(start, end)`；导出用 `exportToCSV` / `exportToJSON`。

**Q8：`NodeExecutorRegistry` 支持哪些节点类型？**
✅ 构造时自动注册 start / end / agent / condition / parallel / wait / human-input / loop 八个执行器。`get(nodeType)` 返回 `NodeExecutor | undefined`；`has(nodeType)` 判断可用性。⚠️ `NodeType` 枚举里若新增类型但没写执行器，运行时会抛 `没有找到节点类型 X 的执行器`。

---

## 9. 相关源文件路径索引

```
src/types/workflow.ts                        # NodeType / WorkflowDefinition / WorkflowInstance 等
src/lib/workflow/index.ts                    # 域统一出口（推荐 import 源）
src/lib/workflow/types.ts                    # ExecutionContext / NodeExecutor / createExecutionContext
src/lib/workflow/engine.ts                   # WorkflowEngine
src/lib/workflow/executor.ts                 # EnhancedWorkflowExecutor
src/lib/workflow/WorkflowExecutor.ts         # WorkflowExecutor
src/lib/workflow/executor-optimized.ts      # OptimizedWorkflowExecutor
src/lib/workflow/executor-batch.ts          # BatchWorkflowExecutor
src/lib/workflow/VisualWorkflowOrchestrator.ts
src/lib/workflow/executors/registry.ts       # NodeExecutorRegistry
src/lib/workflow/executors/{start,end,agent,condition,parallel,wait,human-input,loop}-executor.ts
src/lib/workflow/triggers.ts                 # TriggerManager
src/lib/workflow/scheduler.ts                # WorkflowScheduler
src/lib/workflow/dsl.ts                      # WorkflowDSLParser
src/lib/workflow/version-service.ts          # WorkflowVersionService
src/lib/workflow/history.ts                  # WorkflowHistoryService
src/lib/workflow/monitoring/index.ts         # WorkflowMonitoring
src/lib/workflow/monitoring/{ExecutionTracker,StepRecorder,MetricsCollector,AlertManager,RealtimeService,types}.ts
src/lib/workflow/monitoring/__tests__/
src/lib/workflow/__tests__/                  # 22 个测试文件
src/lib/workflow/examples.ts
src/app/api/workflow/                        # API 路由
src/components/workflow/                     # UI
```

**已有相关文档（历史，可能过期）**：`src/lib/workflow/README.md`（源码目录内，非 docs/）、`docs/INDEX.md` 中「工作流引擎」条目。

---

## 10. ⚠️ 待确认（T316 修复后需回填）

| # | 待确认点 | 说明 |
|---|---|---|
| W-1 | **用例数与通过率** | §7 为静态计数；T316 完成后需回填实跑数字与新增边界用例数。 |
| W-2 | **`executor.ts` 与 `WorkflowExecutor.ts` 双实现** | 两份近乎重复的执行器，是否合并/删除其一由 T316 或主管决定；合并后 §2.2 需重写。 |
| W-3 | **`loop-executor` / `orchestrator-edge-cases` / `scheduler` / `version-service` / `executor-extended`** | T316 任务书指定的重点文件，其行为变化需回填对应章节。 |
| W-4 | **异常语义是否统一** | 当前全用裸 `Error` + 中文字符串。若 T316 引入统一错误类/错误码，需回填 §6。 |
| W-5 | **`nodeExecutorRegistry` 全局单例** | 单例状态是否跨测试泄漏，需 T316 确认；如引入 reset 需补 API 表。 |
| W-6 | **`executor-extended.test.ts` 不在 `__tests__/` 目录** | `src/lib/workflow/extests/`? 实际路径需确认：实测该文件位于 `src/lib/workflow/__tests__/executor-extended.test.ts`（25 例）。 |
| W-7 | **调度器与执行器的耦合** | `WorkflowScheduler` 硬编码依赖 `enhancedWorkflowExecutor` 单例，若 T316 改为注入式，需回填 §2.6 与 §3。 |

---

## 11. 需源码修复清单（发现但未改动）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| WF-1 | `src/lib/workflow/executor.ts` 与 `src/lib/workflow/WorkflowExecutor.ts` | 近乎重复的两份执行器实现，行为已出现漂移（如 `toNodeExecutionResult` 仅一份有） | 合并为一份，另一份改为 re-export |
| WF-2 | `src/lib/workflow/WorkflowExecutor.ts:23-60` | `toNodeExecutionResult` 为模块内私有函数但逻辑与 `EnhancedWorkflowExecutor` 不同源 | 提取到 `executor.ts` 共享 |
| WF-3 | `src/lib/workflow/*` 全域 | 异常全部是裸 `Error` + 中文字符串，无错误码，调用方无法分支处理 | 引入 `WorkflowError`（带 `code`） |
| WF-4 | `src/lib/workflow/scheduler.ts:7` | 直接依赖 `enhancedWorkflowExecutor` 模块单例，不可注入 / 不可测 | 构造函数注入 |
| WF-5 | `src/lib/workflow/history.ts` | `exportToJSON` 硬编码 limit 10000 且静默截断，调用方无感知 | 增加 `truncated` 标志 |

> 以上均未改动源码，交由 T316 或主管处理。
