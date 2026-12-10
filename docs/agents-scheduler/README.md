# Agents-Scheduler 域文档（`src/lib/agents/scheduler/**` + `src/lib/agents/core/**`）

> **文档状态**：由 T319 子代理基于源码实测生成（2026-11-01）。
> 源码范围：`src/lib/agents/scheduler/`（core / models / config / dashboard / stores + `__tests__/`）、`src/lib/agents/core/`（auth / repository / wallet / middleware / types）。
> **标注约定**：✅ **当前实现事实** = 从源码读出、可直接依赖；⚠️ **待确认** = 与 T317（backup+agents/scheduler/core 域修复）相关的待回填点。

---

## 1. 模块定位与职责

本域包含**两个相邻但独立**的子系统：

### 1.1 `src/lib/agents/scheduler/**` — 智能体任务调度器

负责把任务（Task）分派给合适的智能体（Agent），并通过学习反馈不断优化分派策略。

| 子目录 | 职责 |
|---|---|
| `core/scheduler.ts` | `AgentScheduler` 主类：注册任务、自动调度批次、手动指派、生命周期管理、指标 |
| `core/matching.ts` | `TaskMatcher`：候选智能体筛选 + 四维打分（capability / load / performance / response） |
| `core/ranking.ts` | `TaskRanker`：任务优先级排序、就绪任务/逾期任务识别 |
| `core/load-balancer.ts` | `LoadBalancer`：负载计算、容量判定、负载均衡分配、扩缩容建议 |
| `core/adaptive-learner.ts` | `AdaptiveLearner`：从调度结果学习，动态调整权重 |
| `core/task-priority-analyzer.ts` | `TaskPriorityAnalyzer`：按标题/描述/标签推断任务优先级 |
| `models/agent-capability.ts` | `AgentCapability` 模型 + `AGENT_CAPABILITIES_CONFIG` + `initializeAgents()` |
| `models/task-model.ts` | `Task` 模型、`TaskQueue` 队列、`PRIORITY_WEIGHTS`、`createTask()` |
| `models/schedule-decision.ts` | `ScheduleDecision`、`SchedulingMetrics`、`ScheduleHistory`、`createScheduleDecision()` |
| `config/environment.ts` | dev / testing / production 三套环境配置 |
| `config/agent-capabilities.json`、`config/scheduling-rules.json` | 静态配置 |
| `stores/scheduler-store.ts` | Zustand store（UI 状态） |
| `dashboard/Dashboard.tsx`、`dashboard/AgentStatusPanel.tsx` | UI 组件 |

### 1.2 `src/lib/agents/core/**` — 智能体身份与数据访问

| 文件 | 职责 |
|---|---|
| `auth-service.ts` | API Key 生成/哈希/校验、注册、认证、JWT 签发/校验/刷新、权限判定 |
| `repository.ts` | Agent 表 CRUD + 数据访问日志 |
| `repository-optimized-v2.ts` | 同上的优化版（少 N+1 查询） |
| `wallet-repository.ts` / `wallet-repository-optimized-v2.ts` | 智能体钱包：建钱包、余额、充值、提现、转账、流水、统计 |
| `middleware.ts` | Next.js 中间件：`withAgentAuth` / `withPermissions` / `withAnyPermission` |
| `types.ts` | 全部领域类型与枚举 |

**消费方**：
- `src/app/[locale]/scheduler/SchedulerClient.tsx` → `Dashboard`
- `src/app/[locale]/agent-dashboard/page.tsx` → `useSchedulerStore`
- `src/components/dashboard/{AgentStatusPanel,TaskQueueView,ManualOverride}.tsx` → `useSchedulerStore`
- `src/tools/agent-cli.ts` → `AgentScheduler` + `createTask` + `AgentCapability`
- `src/app/api/auth/token/route.ts` → `authenticateAgent`
- `src/app/api/auth/verify/route.ts` → `verifyAgentToken`

---

## 2. 公开 API 签名表（实测）

### 2.1 `src/lib/agents/scheduler/index.ts` — 域统一出口

| 导出 | 来源 |
|---|---|
| `Scheduler` | `export { AgentScheduler as Scheduler } from './core/scheduler'`（**别名**，原名仍是 `AgentScheduler`） |
| `TaskMatcher` | `./core/matching` |
| `TaskRanker` | `./core/ranking` |
| `LoadBalancer` | `./core/load-balancer` |
| `AgentCapability`、`IAgentCapability`（类型别名） | `./models/agent-capability` |
| `initializeAgents` | `./models/agent-capability` |
| `Task`、`TaskQueue`（类型） | `./models/task-model` |
| `SchedulerTaskQueue`、`createTask` | `./models/task-model` |
| `SchedulerTaskPriority`（类型别名） | `./models/task-model` |
| `PRIORITY_WEIGHTS` | `./models/task-model` |
| `ScheduleDecision`、`ScheduleHistory`（类型） | `./models/schedule-decision` |
| `createScheduleDecision` | `./models/schedule-decision` |
| `Dashboard` | `./dashboard/Dashboard` |
| `AgentStatusPanel` | `./dashboard/AgentStatusPanel` |
| `useSchedulerStore` | `./stores/scheduler-store` |
| `export * from './config/environment'` | 环境配置全套 |

> ⚠️ 注意：`index.ts` **未导出** `AdaptiveLearner`、`TaskPriorityAnalyzer`、`AgentScheduler` 原名（只导出了别名 `Scheduler`）。

### 2.2 `core/scheduler.ts` — `AgentScheduler`

构造：`constructor(config?: Partial<SchedulerConfig>)`。

| 方法 | 签名 |
|---|---|
| `initialize` | `(): void` |
| `shutdown` | `(): void` |
| `addTask` | `(task: Task): void` |
| `addTasks` | `(tasks: Task[]): void` |
| `getTask` | `(taskId: string): Task \| undefined` |
| `scheduleTask` | `async (taskId: string): Promise<ScheduleDecision \| null>` |
| `scheduleNextBatch` | `async (): Promise<SchedulingResult>` |
| `manualAssign` | `(taskId: string, agentId: string, userId: string): ScheduleDecision \| null` |
| `startTask` | `(taskId: string): void` |
| `completeTask` | `(taskId: string): void` |
| `failTask` | `(taskId: string, error: string): void` |
| `reassignTask` | `async (taskId: string): Promise<ScheduleDecision \| null>` |
| `setAgentAvailability` | `(agentId: string, available: boolean): void` |
| `getAgents` | `(): Map<string, AgentCapability>` |
| `getAgent` | `(agentId: string): AgentCapability \| undefined` |
| `getAllTasks` | `(): Task[]` |
| `getPendingTasks` | `(): Task[]` |
| `getTasksByStatus` | `(status: Task['status']): Task[]` |
| `getTaskStats` | `(): {...}` |
| `getScheduleHistory` | `(): ScheduleHistory` |
| `getRecentDecisions` | `(count: number = 10): ScheduleDecision[]` |
| `getMetrics` | `(): {...}` |
| `getLoadStats` | `(): {...}` |
| `getScalingSuggestion` | `(): {...}` |
| `clearTasks` | `(): void` |
| `reset` | `(): void` |
| `updateConfig` | `(config: Partial<SchedulerConfig>): void` |
| `getLearningSummary` | `(): ReturnType<AdaptiveLearner['getSummary']>` |
| `getWeightAdjustments` | `(): ReturnType<AdaptiveLearner['getWeightAdjustments']>` |
| `applyWeightAdjustments` | `(): void` |
| `getLearner` | `(): AdaptiveLearner` |
| `export` | `(): string` |

**`SchedulerConfig`**（`scheduler.ts:24`）：`{ autoSchedule: boolean; allowManualOverride: boolean; maxBatchSize: number; schedulingInterval: number; loadBalance: LoadBalanceConfig; scoringWeights?: { capability?; load?; performance?; response? }; learning?: LearningConfig; enableLearning?: boolean }`

**`DEFAULT_CONFIG`**（`scheduler.ts:58`）：`autoSchedule: true`、`allowManualOverride: true`、`maxBatchSize: 10`、`schedulingInterval: 30000`（30s）、`loadBalance: { maxLoadThreshold: 90, busyThreshold: 70, preferLowLoad: true, considerSpecialization: true }`、`enableLearning: true`。

**`SchedulingResult`**（`scheduler.ts:75`）：`{ success: boolean; scheduled: ScheduleDecision[]; failed: Array<{ taskId: string; reason: string }>; stats: { totalPending: number; totalScheduled: number; totalFailed: number } }`

### 2.3 `core/matching.ts` — `TaskMatcher`

| 方法 | 签名 |
|---|---|
| `findCandidates` | `(task: Task, agents: Map<string, AgentCapability>): AgentCapability[]` |
| `canHandleTask` | `(agent: AgentCapability, task: Task): boolean` |
| `calculateCapabilityScore` | `(agent: AgentCapability, task: Task): number` |
| `calculateLoadScore` | `(agent: AgentCapability, task: Task): number` |
| `calculatePerformanceScore` | `(agent: AgentCapability): number` |
| `calculateResponseScore` | `(agent: AgentCapability): number` |
| `calculateMatchScore` | `(agent, task, weights?) => { total; capability; load; performance; response }` |
| `rankCandidates` | `(...)` → `MatchResult[]` |
| `getTopCandidates` | `(candidates: MatchResult[], count: number): MatchResult[]` |
| `getAlternativeCandidates` | `(candidates: MatchResult[], count: number = 3): string[]` |
| `findBestCandidate` | `(...)` → `MatchResult \| null` |
| `isNoAgentAvailable` | `(task: Task, agents: Map<string, AgentCapability>): boolean` |

`MatchResult`（`matching.ts:13`）：`{ agent: AgentCapability; score: number; details: {...} }`。

### 2.4 `core/ranking.ts` — `TaskRanker`

`constructor()`、`setCurrentTime(time: number)`、`rankTasks(tasks: Task[]): RankedTask[]`、`getTopTasks(tasks, count): Task[]`、`getReadyTasks(tasks): Task[]`、`getTasksByPriority(tasks, priority): Task[]`、`getOverdueTasks(tasks): Task[]`、`getTasksDueWithin(tasks, windowMs): Task[]`、`sortByDeadline`、`sortByPriority`、`sortByCreationTime`、`groupByPriority(tasks): Map<TaskPriority, Task[]>`、`getTaskStats(tasks)`。
`RankedTask`（`ranking.ts:11`）：`{ task: Task; score: number; rank: number; reasons: string[] }`。

### 2.5 `core/load-balancer.ts` — `LoadBalancer`

`constructor(config?: Partial<LoadBalanceConfig>)`、`updateConfig`、`getConfig`、`calculateNewLoad(agent, task): number`、`isAgentAtCapacity(agent, task): boolean`、`isAgentBusy(agent): boolean`、`getAvailableAgents(agents, task): AgentCapability[]`、`getLeastLoadedAgent(agents): AgentCapability | null`、`getLeastLoadedAgents(agents, count)`、`balanceLoad(...)`、`redistributeTasks(...)`、`updateAgentLoad(agents, agentId, loadDelta): void`、`recordTaskCompletion(agentId, success): void`、`getAgentPerformance(agentId)`、`getAgentsByAvailability(agents)`、`getLoadStats(agents)`、`isSystemOverloaded(agents): boolean`、`suggestScaling(agents)`、`reset(): void`。

`LoadBalanceConfig`（`load-balancer.ts:12`）：`{ maxLoadThreshold: number; busyThreshold: number; preferLowLoad: boolean; considerSpecialization: boolean }`。
`LoadBalanceResult`（`load-balancer.ts:29`）。

### 2.6 `core/adaptive-learner.ts` — `AdaptiveLearner`

`constructor(config?: Partial<LearningConfig>)`、`recordDecision(decision: ScheduleDecision, success: boolean, completionTime: number): void`、`getWeightAdjustments(agents): WeightAdjustment[]`、`getOptimizedWeights(...)`、`getAgentMetrics(agentId): AgentLearningMetrics | undefined`、`getAllMetrics(): Map<string, AgentLearningMetrics>`、`getSummary()`、`applyWeightAdjustments(adjustments): void`、`getCachedWeight(agentId, taskType): number | undefined`、`clear(): void`、`exportData(): string`、`updateConfig(config): void`、`getConfig(): LearningConfig`。

类型：`AgentLearningMetrics`（`:13`）、`WeightAdjustment`（`:69`）、`LearningConfig`（`:92`）。

### 2.7 `core/task-priority-analyzer.ts`

| 导出 | 签名 |
|---|---|
| `TaskPriorityAnalyzer`（`:113`） | `analyzeTask(task: TaskData): PrioritySuggestion`、`analyzeTasks(tasks: TaskData[]): PrioritySuggestion[]`、`setRules(rules)`、`getRules()` |
| `createPriorityAnalyzer`（`:316`） | `(): TaskPriorityAnalyzer` |
| `analyzeTaskPriority`（`:326`） | `(task: TaskData, referenceDate?: Date): PrioritySuggestion` |
| `analyzeTasksPriority`（`:337`） | `(tasks: TaskData[], referenceDate?: Date): PrioritySuggestion[]` |
| `DEFAULT_PRIORITY_RULES`（`:80`） | `PriorityRulesConfig` 常量 |
| 类型 | `TaskCategory`（`'BUG'\|'FEATURE'\|'REFACTOR'\|'DOCS'\|'TEST'\|'OTHER'`）、`PriorityLevel`（`'urgent'\|'high'\|'medium'\|'low'`）、`TaskData`（`:26`）、`PrioritySuggestion`（`:46`）、`PriorityRulesConfig`（`:60`） |

### 2.8 `models/task-model.ts`

| 导出 | 签名 |
|---|---|
| `Task`（`:21`） | 接口：`{ id; type: TaskType; title; description?; priority: TaskPriority; status: TaskStatus; assignedAgentId?; createdAt; updatedAt?; scheduledAt?; deadline?; estimatedDuration?; actualDuration?; dependencies?: string[]; tags?: string[]; metadata?; retryCount?; error? }` |
| `TaskStatus`（`:13`） | 联合类型 |
| `TaskPriority`（`:11`） | `'low' \| 'medium' \| 'high' \| 'urgent'` |
| `TaskType`（`:9`） | 从 `agent-capability` 重导出 |
| `PRIORITY_WEIGHTS`（`:77`） | `Record<TaskPriority, number>` |
| `TaskQueue`（`:87`） | 类：`addTask`、`getTask`、`updateTaskStatus(id, status, agentId?)`、`getPendingTasks`、`getAgentTasks(agentId)`、`getTasksByStatus`、`areDependenciesSatisfied(task)`、`getReadyTasks`、`getOverdueTasks`、`getUrgentTasks`、`getAllTasks`、`getStats()`、`clear()` |
| `createTask`（`:272`） | `(params: Partial<Task> & Pick<Task, 'id' \| 'type' \| 'title'>): Task` |

### 2.9 `models/agent-capability.ts`

| 导出 | 签名 |
|---|---|
| `AgentProvider`（`:6`） | `'minimax' \| 'bailian' \| 'volcengine' \| 'self-claude'` |
| `TaskType`（`:8`） | 任务类型联合（代码 / 文本 / 视觉 / 音频 / 多模态等） |
| `AgentCapability`（`:41`） | 接口：`{ id; name; provider; types: TaskType[]; maxConcurrent; currentLoad; capabilities: AgentCapabilities; status; performance; responseTime; costPerTask; totalTasks; successTasks; failedTasks; lastActiveAt? }` |
| `AgentCapabilities`（`:21`） | 能力维度接口 |
| `AGENT_CAPABILITIES_CONFIG`（`:77`） | `Record<AgentProvider, ...>` 静态配置 |
| `createAgentCapability`（`:312`） | `(params) => AgentCapability` |
| `initializeAgents`（`:326`） | `(): Map<string, AgentCapability>` |

### 2.10 `models/schedule-decision.ts`

| 导出 | 签名 |
|---|---|
| `ScheduleDecision`（`:11`） | 接口：`{ taskId; assignedAgent; confidence; reasoning; alternativeAgents; estimatedCompletion; decisionTime; scores: { capability; load; performance; response; total } }` |
| `SchedulingMetrics`（`:52`） | 接口 |
| `ScheduleHistory`（`:86`） | 类：`addDecision`、`getDecision(taskId)`、`getAllDecisions()`、`getAgentDecisions(agentId)`、`getDecisionsInRange(startTime, endTime)`、`getRecentDecisions(count = 10)`、`getMetrics(): SchedulingMetrics`、`recordCompletion(taskId, success, completionTime)`、`clear()`、`getAccuracy(): number`、`getTopAgents(count = 5)`、`export(): string`、`import(json): void` |
| `createScheduleDecision`（`:294`） | `(params: {...}) => ScheduleDecision` |

### 2.11 `config/environment.ts`

| 导出 | 签名 |
|---|---|
| `Environment` | `'development' \| 'testing' \| 'production'` |
| `SchedulerEnvironmentConfig` | 接口（见 §4） |
| `developmentConfig`（`:55`） | 常量 |
| `testingConfig`（`:83`） | 常量 |
| `productionConfig`（`:111`） | 常量 |
| `getEnvironmentConfig`（`:141`） | `(env?: Environment): SchedulerEnvironmentConfig`（默认取 `process.env.NODE_ENV`，未知环境 **warn 并回退 development**） |
| `validateEnvironment`（`:160`） | `(): { valid: boolean; missing: string[] }`（必填 `DATABASE_URL`；production 额外要求 `REDIS_URL`、`CORS_ORIGINS`） |

### 2.12 `stores/scheduler-store.ts`（Zustand）

`useSchedulerStore`（`:72`）为主 store；选择器（纯函数）：

| 选择器 | 签名 |
|---|---|
| `selectScheduler` | `(state: SchedulerState) => state.scheduler` |
| `selectAgents` / `selectTasks` / `selectPendingTasks` / `selectRecentDecisions` | 对应切片 |
| `selectSelectedTask` | `(state) => state.selectedTask` |
| `selectSelectedAgent` | `(state) => state.selectedAgent` |
| `selectStats` / `selectIsLoading` / `selectError` | 对应切片 |
| `selectAgentAvailability` | `(state) => {...}` |
| `selectTaskByStatus` | `(status: TaskStatus) => (state) => Task[]`（高阶函数） |
| `selectTasksByAgent` | `(agentId: string) => (state) => Task[]` |
| `selectUrgentTasks` / `selectOverdueTasks` | `(state) => Task[]` |
| `selectAgentUtilization` | `(state) => {...}` |

### 2.13 `src/lib/agents/core/index.ts` — core 统一出口

**认证**（`auth-service.ts`）：
`generateApiKey(): string`、`hashApiKey(apiKey: string): string`、`validateApiKeyFormat(apiKey: string): boolean`、`registerAgent(request: AgentRegisterRequest): Promise<{ agent: Agent; plainApiKey: string }>`、`authenticateAgent(request: AgentAuthRequest): Promise<{ agent: Agent; token: AgentToken } | null>`、`generateAgentToken(agent: Agent): Promise<AgentToken>`、`verifyAgentToken(token: string): Promise<AgentPayload | null>`、`refreshAgentToken(refreshToken: string): Promise<AgentToken | null>`、`hasPermission(permissions: string[], required: string): boolean`、`hasAnyPermission(permissions: string[], required: string[]): boolean`、`hasAllPermissions(permissions: string[], required: string[]): boolean`。

**仓储**（`repository.ts`，同时导出 `*V2` 别名来自 `repository-optimized-v2.ts`）：
`initializeAgentTables`、`createAgent`、`getAgentById`、`getAllAgents`、`updateAgent`、`updateAgentStatus`、`deleteAgent`、`updateAgentLastActive`、`validateAgentApiKey`、`mapRowToAgent`、`getAgentDataAccessLog`、`logDataAccess`。

**钱包**（`wallet-repository.ts` + `*V2`）：
`initializeWalletTables`、`createWallet`、`getWalletByAgentId`、`getWalletBalance`、`deposit`、`withdraw`、`transfer`、`getTransactions`、`getWalletStats`。

**中间件**（`middleware.ts`）：
`withAgentAuth(request, handler): Promise<NextResponse>`、`withPermissions(...requiredPermissions: string[])`、`withAnyPermission(...requiredPermissions: string[])`、类型 `AgentContext`。

**类型**（`types.ts`，`export *`）：枚举 `AgentStatus`、`AgentType`、`AgentRole`、`AgentProvider`、`TransactionType`、`WalletStatus`、`TransactionStatus`、`DataType`、`DataAction`、`WalletOperation`；接口 `Agent`、`AgentMetadata`、`AgentToken`、`AgentAuthRequest`、`AgentRegisterRequest`、`AgentAuthResponse`、`TokenRefreshRequest`、`AgentDataAccess`、`AgentDataRequest`、`ApiAgentToken`、`CreateAgentRequest`、`UpdateAgentRequest`、`WalletOperationRequest`、`AgentWallet`、`WalletTransaction`、`AgentApiResponse<T>`、`ApiResponse<T>`、`PaginationRequest`、`PaginatedResponse<T>`。

---

## 3. 数据流 / 调用关系

```
   任务产生                     ┌──────────── 调度主链路 ────────────┐
   createTask(params)  ────────▶ TaskQueue / AgentScheduler.addTask
        │                                │
        │                                ▼
        │                    AgentScheduler.scheduleTask(taskId)
        │                                │
        │                    ┌───────────┴────────────┐
        │                    ▼                        ▼
        │              TaskMatcher.findCandidates   LoadBalancer
        │              (canHandleTask + 4维打分)   (isAgentAtCapacity/AvailableAgents)
        │                    │                        │
        │                    ▼                        ▼
        │              rankCandidates ──▶ findBestCandidate
        │                    │
        │                    ▼
        │            ScheduleDecision（记录 assignedAgent / confidence / reasoning / alternativeAgents）
        │                    │
        │                    ├──▶ AdaptiveLearner.recordDecision(decision, success, completionTime)
        │                    │         └──▶ getWeightAdjustments → applyWeightAdjustments → 更新 scoringWeights
        │                    │
        │                    ├──▶ TaskRanker（就绪/逾期/紧急任务识别）
        │                    │
        │                    ▼
        │            startTask → completeTask / failTask
        │                    │
        │                    ├──▶ ScheduleHistory.recordCompletion
        │                    └──▶ LoadBalancer.recordTaskCompletion
        ▼
   Zustand store（useSchedulerStore）──▶ Dashboard / AgentStatusPanel / TaskQueueView / ManualOverride
```

```
   手动覆盖：ManualOverride UI ──▶ AgentScheduler.manualAssign(taskId, agentId, userId)
                                        （受 SchedulerConfig.allowManualOverride 控制）

   自动调度：AgentScheduler.initialize() 启动定时循环（schedulingInterval，默认 30s）
             └─▶ scheduleNextBatch()：最多处理 maxBatchSize（默认 10）个待调度任务
```

```
   身份链路：
   registerAgent(request) ─▶ generateApiKey() ─▶ hashApiKey() ─▶ createAgent() + createWallet()
                          └─▶ 返回 { agent, plainApiKey }（明文仅此一次）

   请求链路：
   HTTP ─▶ withAgentAuth(req, handler)
         ├─ 缺 Authorization/Bearer → 401 UNAUTHORIZED
         ├─ verifyAgentToken 失败    → 401 INVALID_TOKEN
         ├─ withPermissions 不足     → 403 FORBIDDEN
         └─ 通过 → AgentContext { agentId, role, permissions, requestId }
```

---

## 4. 配置项与常量

### 4.1 `SchedulerConfig`（`core/scheduler.ts:24` + `DEFAULT_CONFIG:58`）

| 字段 | 默认值 | 说明 |
|---|---|---|
| `autoSchedule` | `true` | 是否自动调度 |
| `allowManualOverride` | `true` | 是否允许人工指派 |
| `maxBatchSize` | `10` | 单批最大调度任务数 |
| `schedulingInterval` | `30000` ms | 调度循环间隔 |
| `loadBalance.maxLoadThreshold` | `90` | 负载上限（超过视为满载） |
| `loadBalance.busyThreshold` | `70` | 繁忙阈值 |
| `loadBalance.preferLowLoad` | `true` | 优先低负载 |
| `loadBalance.considerSpecialization` | `true` | 考虑专长匹配 |
| `scoringWeights` | 可选 `{ capability, load, performance, response }` | 打分权重 |
| `learning` | 可选 `LearningConfig` | 学习配置 |
| `enableLearning` | `true` | 是否启用自适应学习 |

### 4.2 环境配置（`config/environment.ts`）

| 字段 | development | testing | production |
|---|---|---|---|
| `debug` | `true` | `true` | `false` |
| `scheduleInterval` | `60000` | `10000` | `30000` |
| `maxConcurrency` | `2` | `3` | `5` |
| `taskTimeout` | `1800000`（30min） | `600000`（10min） | `3600000`（1h） |
| `database.url` | `process.env.DATABASE_URL \|\| postgresql://localhost:5432/agent_scheduler_dev` | `…agent_scheduler_test` | `…agent_scheduler_prod` |
| `database.poolSize` | `5` | `3` | `20` |
| `redis.enabled` | `false` | `false` | `true` |
| `redis.prefix` | `scheduler:dev:` | `scheduler:test:` | `scheduler:prod:` |
| `api.port` | `3001` | `3002` | `process.env.PORT \|\| 3000` |
| `api.corsOrigins` | `['http://localhost:3000','http://localhost:5173']` | `['*']` | `process.env.CORS_ORIGINS?.split(',') \|\| ['https://7zi.com']` |
| `api.rateLimit` | `1000` | `5000` | `100` |
| `monitoring.enabled` | `true` | `false` | `true` |
| `monitoring.metricsPort` | — | — | `9090` |
| `monitoring.logLevel` | `debug` | `info` | `info` |

### 4.3 其它常量

| 常量 | 值 | 位置 |
|---|---|---|
| `PRIORITY_WEIGHTS` | `{ low: 1, medium: 2, high: 3, urgent: 4 }` | `models/task-model.ts:77` |
| `AGENT_CAPABILITIES_CONFIG` | 按 provider 索引的静态能力表 | `models/agent-capability.ts:77` |
| `DEFAULT_PRIORITY_RULES` | 优先级推断规则 | `core/task-priority-analyzer.ts:80` |
| JWT token 有效期 | `3600` 秒（1 小时） | `core/auth-service.ts:148` |
| `validateEnvironment` 必填 | `DATABASE_URL`；production 另需 `REDIS_URL`、`CORS_ORIGINS` | `config/environment.ts:160` |

---

## 5. 环境变量

| 变量 | 读取位置 | 默认值 | 说明 |
|---|---|---|---|
| `JWT_SECRET` | `core/auth-service.ts:35` | 无（**必填**） | JWT 签名密钥 |
| `AGENT_ENCRYPTION_SECRET` | `core/auth-service.ts:35` | 无 | `JWT_SECRET` 的**备选** |
| `NODE_ENV` | `config/environment.ts:141` | `development` | 决定使用哪套环境配置 |
| `DATABASE_URL` | `config/environment.ts:65,91,116` | `postgresql://localhost:5432/agent_scheduler_{dev,test,prod}` | 调度器数据库连接串 |
| `REDIS_URL` | `config/environment.ts:124` | `redis://localhost:6379` | 生产 Redis |
| `PORT` | `config/environment.ts:126` | `3000` | 生产 API 端口 |
| `CORS_ORIGINS` | `config/environment.ts:127` | `https://7zi.com` | 逗号分隔的允许来源 |
| `DATABASE_PATH` | `src/lib/db/connection.ts:55` | `/tmp/7zi-database.sqlite` | **core 域实际使用的** SQLite 路径（与上面的 PostgreSQL 配置不一致，见 §11 A-3） |

> ⚠️ **`JWT_SECRET` 缺失会抛异常**：`getJwtSecret()` 在两个密钥都缺失时 `throw new Error('JWT_SECRET or AGENT_ENCRYPTION_SECRET environment variable is required')`。此异常发生在 `generateAgentToken` / `verifyAgentToken` 内，会冒泡到 `withAgentAuth` 的 try/catch → 500 INTERNAL_ERROR。

---

## 6. 错误码与异常语义

### 6.1 core 域中间件错误码（`core/middleware.ts`）

| 错误码 | HTTP | 触发条件 | 消息 |
|---|---|---|---|
| `UNAUTHORIZED` | 401 | 缺少 `Authorization` 头或不以 `Bearer ` 开头 | `Missing authorization header` |
| `INVALID_TOKEN` | 401 | `verifyAgentToken` 返回 null（签名错/过期） | `Invalid or expired token` |
| `FORBIDDEN` | 403 | `withPermissions` 权限不全 | `Insufficient permissions` |
| `INTERNAL_ERROR` | 500 | 捕获到任意异常 | `error.message` 或 `Internal server error` |

错误响应体为 `AgentApiResponse`（`{ success: false; error?: { code; message; details? }; requestId }`）。

### 6.2 core 域返回值式失败

| 场景 | 返回 |
|---|---|
| `authenticateAgent` API Key 不存在 / 状态为 INACTIVE / OFFLINE | `null` |
| `registerAgent` | 成功返回 `{ agent, plainApiKey }`（明文 API Key **仅此一次**） |
| `validateApiKeyFormat` | `boolean`（格式检查） |
| `verifyAgentToken` | 有效返回 payload，否则 `null` |
| `refreshAgentToken` | 有效返回新 `AgentToken`，否则 `null` |
| `hasPermission` / `hasAnyPermission` / `hasAllPermissions` | `boolean` |

### 6.3 scheduler 域异常

✅ scheduler 域**基本不抛异常**，用返回值表达失败：

| 场景 | 返回 |
|---|---|
| `scheduleTask` 找不到任务 / 无可用智能体 | `null` |
| `manualAssign` 任务不存在 / 智能体不存在 / 未开启 `allowManualOverride` | `null` |
| `reassignTask` 无法重新指派 | `null` |
| `getTask` / `getAgent` | `undefined` |
| `getLeastLoadedAgent` 无可用 | `null` |
| `findBestCandidate` 无候选 | `null` |
| `isNoAgentAvailable` | `boolean` |
| `getEnvironmentConfig` 未知环境 | `console.warn` + 回退 `developmentConfig` |

**唯一显式抛出**：`core/auth-service.ts:38` 的 `JWT_SECRET` 缺失（见 §5）。

---

## 7. 测试覆盖现状与运行方式

✅ **测试文件与用例数（实测 `it(`/`test(` 计数）**

| 测试文件 | 用例数 | 覆盖对象 |
|---|---|---|
| `src/lib/agents/scheduler/core/__tests__/learning-storage.test.ts` | 26 | `AdaptiveLearner` 学习记录存储/查询 |
| `src/lib/agents/scheduler/core/__tests__/agent-scoring.test.ts` | 24 | 打分逻辑 |
| `src/lib/agents/scheduler/core/__tests__/adaptive-learner-metrics.test.ts` | 21 | 学习指标 |
| `src/lib/agents/scheduler/core/__tests__/adaptive-learner.test.ts` | 20 | `AdaptiveLearner` |
| `src/lib/agents/scheduler/core/__tests__/integration.test.ts` | 16 | 调度集成 |
| **小计（scheduler）** | **107** | |
| `src/lib/agents/__tests__/MultiAgentOrchestrator.test.ts` | 59 | 多智能体编排（**不在 scheduler 目录**） |
| `src/lib/__tests__/lib-imports.test.ts` | — | 验证 `agents/scheduler/index` 与 `agents/core/index` 的导出可用 |
| `src/lib/db/__tests__/optimization.test.ts` | — | 验证 `repository-optimized-v2` / `wallet-repository-optimized-v2` |
| `src/app/api/auth/token/__tests__/route.test.ts`、`src/app/api/auth/verify/__tests__/route.test.ts` | — | auth API（mock `auth-service`） |

**未覆盖**（实测无对应测试文件）：
- `src/lib/agents/core/auth-service.ts` — ❌ 无直接单测（仅 API 层 mock 测试）
- `src/lib/agents/core/middleware.ts` — ❌ 无单测
- `src/lib/agents/core/repository.ts` / `wallet-repository.ts` — ❌ 无直接单测
- `src/lib/agents/scheduler/core/task-priority-analyzer.ts` — ❌ 无单测
- `src/lib/agents/scheduler/core/ranking.ts` — ❌ 无单测
- `src/lib/agents/scheduler/core/load-balancer.ts` — ❌ 无单测
- `src/lib/agents/scheduler/core/matching.ts` — ❌ 无直接单测（间接被 `agent-scoring.test.ts` 覆盖）
- `src/lib/agents/scheduler/stores/scheduler-store.ts` — ❌ 无单测

**运行方式（仓库根目录执行）**：

```bash
# 只跑 scheduler 域
npx vitest run src/lib/agents/scheduler

# core 域（含导出可用性验证）
npx vitest run src/lib/agents src/lib/__tests__/lib-imports.test.ts

# auth API 集成
npx vitest run src/app/api/auth

# 覆盖率
npx vitest run --coverage src/lib/agents
```

> ⚠️ **待确认 #AS-1**：上表为 T319 快照时刻静态计数，非实跑通过率。T317 正在修 agents/scheduler/core 域失败用例，完成后需回填。

---

## 8. 常见问题（FAQ）

**Q1：`Scheduler` 和 `AgentScheduler` 是什么关系？**
✅ 同一个类。`src/lib/agents/scheduler/index.ts` 做了 `export { AgentScheduler as Scheduler }`。直接 import 时用 `AgentScheduler` 更清晰；`src/tools/agent-cli.ts` 用的是原名。

**Q2：`AgentScheduler` 会自动跑吗？**
✅ `initialize()` 会启动定时循环（间隔 `schedulingInterval`，默认 30s），循环调用 `scheduleNextBatch()`。需要手动调 `shutdown()` 停止，否则测试中定时器不释放。

**Q3：调度分数是怎么算的？**
✅ `TaskMatcher.calculateMatchScore` 综合四维：`capability`（能力匹配）、`load`（当前负载）、`performance`（历史成功率）、`response`（响应时间）。总权重可在 `SchedulerConfig.scoringWeights` 覆盖；`AdaptiveLearner` 会根据历史结果动态调整权重。

**Q4：为什么 `getEnvironmentConfig` 说不通就回退 development？**
✅ 实测 `NODE_ENV` 为 `development` / `testing` / `production` 之外的值时，`console.warn('Unknown environment: …, falling back to development')` 并返回 `developmentConfig`。⚠️ 注意 `NODE_ENV=prod`（非 `production`）也会被误判。

**Q5：环境配置里的 PostgreSQL 和实际用的 SQLite 是一回事吗？**
✅ **不是**。`config/environment.ts` 的 `database.url` 指向 PostgreSQL，但 `core/repository.ts` 实际用的是 `getDatabaseAsync()`（SQLite，`DATABASE_PATH`）。这套 env 配置**基本是摆设**。见 §11 A-3。

**Q6：`registerAgent` 返回的 `plainApiKey` 之后还能拿到吗？**
✅ **不能**。数据库只存 `hashApiKey(apiKey)` 后的哈希；明文仅在注册时返回一次。丢失只能重新生成。

**Q7：`authenticateAgent` 为什么有时返回 null？**
✅ 三种情况：API Key 不存在、状态为 `INACTIVE`、状态为 `OFFLINE`。查询 SQL 限定 `status IN (ACTIVE, BUSY, INACTIVE, OFFLINE)`，再在代码里排除后两种。

**Q8：`withPermissions` 和 `withAnyPermission` 区别？**
✅ `withPermissions` 要求**全部**权限都具备（`every`）；`withAnyPermission` 要求**任一**权限具备。两者都是包装 `withAgentAuth` 的高阶函数。

**Q9：`TaskQueue` 和 `AgentScheduler` 的任务池是同一份吗？**
✅ 不是。`AgentScheduler` 内部自己维护任务集合；`TaskQueue` 是独立的数据结构类（`models/task-model.ts`），通过 `export { TaskQueue as SchedulerTaskQueue }` 暴露。实际使用中 `AgentScheduler.addTask` 是主入口。

**Q10：学习数据会持久化吗？**
✅ 不会。`AdaptiveLearner` 与 `ScheduleHistory` 都是内存结构。`AdaptiveLearner.exportData()` / `ScheduleHistory.export()` / `import(json)` 提供手动搬运。

---

## 9. 相关源文件路径索引

```
src/lib/agents/scheduler/index.ts                     # 域统一出口
src/lib/agents/scheduler/core/scheduler.ts            # AgentScheduler
src/lib/agents/scheduler/core/matching.ts             # TaskMatcher
src/lib/agents/scheduler/core/ranking.ts              # TaskRanker
src/lib/agents/scheduler/core/load-balancer.ts        # LoadBalancer
src/lib/agents/scheduler/core/adaptive-learner.ts     # AdaptiveLearner
src/lib/agents/scheduler/core/task-priority-analyzer.ts
src/lib/agents/scheduler/models/task-model.ts         # Task / TaskQueue / PRIORITY_WEIGHTS
src/lib/agents/scheduler/models/agent-capability.ts   # AgentCapability / initializeAgents
src/lib/agents/scheduler/models/schedule-decision.ts  # ScheduleDecision / ScheduleHistory
src/lib/agents/scheduler/config/environment.ts         # 环境配置
src/lib/agents/scheduler/config/agent-capabilities.json
src/lib/agents/scheduler/config/scheduling-rules.json
src/lib/agents/scheduler/stores/scheduler-store.ts     # Zustand
src/lib/agents/scheduler/dashboard/{Dashboard,AgentStatusPanel}.tsx
src/lib/agents/scheduler/core/__tests__/               # 5 个测试文件
src/lib/agents/scheduler/README.md                     # 源码目录内文档（历史）

src/lib/agents/core/index.ts                           # core 统一出口
src/lib/agents/core/auth-service.ts                    # 认证/JWT/权限
src/lib/agents/core/middleware.ts                      # Next 中间件
src/lib/agents/core/repository.ts                      # Agent 仓储
src/lib/agents/core/repository-optimized-v2.ts
src/lib/agents/core/wallet-repository.ts
src/lib/agents/core/wallet-repository-optimized-v2.ts
src/lib/agents/core/types.ts                           # 领域类型与枚举
src/lib/agents/index.ts                                # 旧入口（已 @deprecated，指向 core）

src/tools/agent-cli.ts                                 # CLI 消费方
src/app/[locale]/scheduler/SchedulerClient.tsx
src/app/[locale]/agent-dashboard/page.tsx
src/components/dashboard/{AgentStatusPanel,TaskQueueView,ManualOverride}.tsx
src/app/api/auth/token/route.ts
src/app/api/auth/verify/route.ts
```

**已有相关文档（历史，可能过期）**：
- `docs/api/agent-scheduler.md` — A2A 智能体调度 API 文档（2026-03-29）
- `docs/developer/AGENT_SCHEDULER_GUIDE.md` — 调度器开发指南
- `docs/lib/agent-scheduler/dashboard/` — Dashboard 相关文档目录
- `src/lib/agents/scheduler/README.md` — 源码目录内 README（不在 docs/ 下，历史）

---

## 10. ⚠️ 待确认（T317 修复后需回填）

| # | 待确认点 | 说明 |
|---|---|---|
| AS-1 | **用例数与通过率** | §7 为静态计数；T317 完成后回填实跑数字。 |
| AS-2 | **core 域是否有行为变更** | T317 任务书含 "core" 域；`auth-service.ts` / `middleware.ts` / `repository.ts` 若有修改，§2.13 与 §6.1 需回填。 |
| AS-3 | **是否补 core 单测** | `auth-service` / `middleware` / `repository` / `wallet-repository` 目前无直接单测，是否由 T317 补齐需确认。 |
| AS-4 | **`task-priority-analyzer` / `ranking` / `load-balancer` / `matching` 覆盖** | 这四个文件均无直接单测，T317 是否补测需确认。 |
| AS-5 | **环境配置与实际存储不一致** | `config/environment.ts` 描述 PostgreSQL/Redis，实际用 SQLite。T317 是否统一需确认；若统一，§4.2/§5 需重写。 |
| AS-6 | **`JWT_SECRET` 缺失的降级策略** | 当前直接抛错 → 500。T317 是否改为明确 401 需确认。 |
| AS-7 | **`index.ts` 导出不完整** | `AdaptiveLearner`、`TaskPriorityAnalyzer`、`AgentScheduler` 原名均未导出。T317 是否补导出需确认。 |
| AS-8 | **`stores/scheduler-store.ts` 是否纳入** | 该文件是 UI 状态层，T317 范围未明确。 |

---

## 11. 需源码修复清单（发现但未改动）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| A-1 | `core/auth-service.ts:34` | `getJwtSecret()` 缺失密钥时抛裸 Error，最终表现为 500 INTERNAL_ERROR 而非 401 | 抛出带错误码的异常或由中间件捕获转 401/503 |
| A-2 | `config/environment.ts:141` | `NODE_ENV` 非 `development/testing/production`（如 `prod`/`staging`）会静默回退 dev 配置 | 增加 `staging`，或至少 warn 列表化 |
| A-3 | `config/environment.ts` vs `core/repository.ts` | 环境配置声明 PostgreSQL + Redis，实际代码走 SQLite（`getDatabaseAsync`） | 统一为一种存储，或明确标注该配置为「预留」 |
| A-4 | `core/scheduler.ts:114` `initialize()` | 启动定时器但无返回值/`shutdown` 幂等保护，多实例/测试易泄漏句柄 | 加幂等标志与 `unref()` |
| A-5 | `models/schedule-decision.ts` / `core/adaptive-learner.ts` | 学习数据全内存，重启即丢 | 落 SQLite 或接受为「会话内优化」并文档化 |
| A-6 | `core/middleware.ts` | `verifyAgentToken` 返回 `null` 时无法区分「过期」与「签名错」 | 返回具体原因 |
| A-7 | `core/auth-service.ts:296` `hasPermission` | 权限判定为纯字符串包含，未区分通配符/层级 | 明确权限模型 |
| A-8 | `core/repository.ts` / `repository-optimized-v2.ts` | 两份近乎重复的仓储实现（core 内导出 `*V2` 别名） | 合并为一份 |
| A-9 | `src/lib/agents/index.ts:119` | 旧入口标 `@deprecated` 但仍有 `@/lib/agents` 的 import 存在 | 全量迁移到 `@/lib/agents/core` |

> 以上均未改动源码，交由 T317 或主管处理。
