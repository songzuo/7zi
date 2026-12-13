# T998 — query 枚举/排序参数只读审计（2026-12-13）

> 任务单：`docs/dev-task-20261213-R205-T996-999.md` T998 节
> 范围：`src/app/api/**/route.ts`（129 个 route 文件）中枚举/排序类 query 参数
> 性质：只读审计，未修改任何 `src/**` 文件；未读取/输出任何 `.env.*` 明文
> 方法：全量 `searchParams.get` / `params.get`（别名）/ `new URL(request.url)` 盘点 + 逐端点下游追踪（lib 落点、SQL/内存过滤、header 拼接）

---

## 1. 盘点范围与口径

### 1.1 覆盖面
- 全部 129 个 `src/app/api/**/route.ts` 均已扫描 query 参数读取点（`searchParams.get('…')`、`params.get('…')`、`request.nextUrl.searchParams.get`、`new URL(request.url).searchParams` 三种写法均覆盖；无双引号 `get("…")`、无 `searchParams.getAll`、无变量名动态 `.get(name)` 读取）。
- 枚举/排序类口径：参数名命中 `sort/order/direction/status/state/type/category/cat/filter/severity/priority/role/mode/format/export/view/period/range/granularity/group/target/engine/action/event/result/available/include*/stats` 等语义，或 `as '…' | …` / `as SomeEnum` 强转、或值最终进入 `ORDER BY`/过滤比较/header 拼接者。自由文本（`q/search/userId/taskId/owner/repo/token/path/tag/secret/tags/service/capability/skill/route/name` 等）不列主表，仅在误报节说明。
- 布尔型参数（`=== 'true'` / `!== 'false'`）语义自洽（非法值只会落为假/真），不算枚举无校验，归入误报节。

### 1.2 排除名单（按任务单，只附注不展开）
T985/T986/T988/T993 已处理数值参数文件：`search/`、`workflow/`、`performance/`、`analytics/metrics`、`export/jobs`、`export/sync`、`feedback`、`ratings`、`tasks`、`vitals`、`web-vitals`、`rate-limit`、`import/preview`、`multimodal/image`。
- 本报告主表（§3）**只列名单外新发现**；名单内顺带发现的枚举问题集中在 §5 附注（每文件一行），不计入主表数量。
- 注：`multimodal/image`、`import/preview` 两文件无 query 参数读取（仅 body/formData），§5 已注明。

### 1.3 风险分级口径
| 等级 | 含义 |
|---|---|
| **P0** | 非法值可造成注入/响应头污染/越权语义变化，或静默改变安全相关查询范围 |
| **P1** | 非法值进入 SQL 条件值、权限判定入参或导出入口，当前靠参数化/下游兜底才未爆，但语义错误且可被探测 |
| **P2** | 非法值仅导致空结果/默认分支/静默忽略，功能与可观测性问题，无安全直接影响 |
| 已校验 ✓ | 有白名单（常量数组 `includes` / `Set.has` / Zod `z.enum` / 严格相等分支）且非法值有确定回落；列入对照节防重复劳动 |

---

## 2. 结论速览

- **名单外新发现（问题项）：11 项**（按参数计；按「文件×参数」展开见 §3 表，含同文件多参数合并行）。其中 **P0×2、P1×5、P2×4**。
- 名单外已正确校验（对照，5 处）：`audit/logs` 的 `sortBy/sortOrder`、`audit/export` 的 `format`、`metrics/performance` 的 `category`、`github/issues` 的 `state/sort/direction`、`status` 的 `format`（后两者为 Zod schema）、`admin/*` 三端点（Zod）、`rbac/permissions` 的 `groupBy`（严格相等分支，见 §4）。
- 最高风险：① `auth/audit-logs` 的 `export`（`L113`）未校验即进入响应 `Content-Disposition: filename="audit-logs.${exportFormat}"` 与 `Content-Type`，含 `"`/CRLF 的值可污染响应头（且该端点为管理员审计导出）；② `auth/audit-logs` 的 `result/eventTypes/severity`（L96-98, L116-123）以 `as` 强转直接进 SQL `IN (…) / = ?` 条件值——参数化挡住了注入，但非法值静默变为「查不到/查错范围」，管理员审计查询语义被悄悄改变。
- 普遍病灶：`as EnumType | undefined/null` 强转（零运行时校验）共 **9 处读取点**分布在 6 个文件（名单外），是需要守卫脚本（T999）的核心规则。

---

## 3. 逐项盘点表（名单外新发现，按风险高→低）

> 列说明：校验现状 = 代码实际做法；流向 = 非法值最终到达处（lib/SQL/header/过滤）；建议 = 最小修复形态（常量数组 + includes 回落，或 Zod enum 400）。行号为参数读取行。

| # | 文件:行号 | 参数 | 校验现状 | 非法值流向 | 风险 | 建议校验方式 |
|---|---|---|---|---|---|---|
| 1 | `src/app/api/auth/audit-logs/route.ts:113` | `export` | **无校验**，`as 'json'\|'csv'\|null` 强转（`exportFormat=== 'json'` 才走 JSON，其余一切真值都走 CSV 分支，L141-143） | 任意真值 → `Content-Disposition: filename="audit-logs.${exportFormat}"`（L144）与 `Content-Type` 拼接；`"`/CRLF 可污染响应头；内容亦非 json/csv 却以 csv 返回 | **P0** | 白名单 `['json','csv']`，非法 → 400（与 `audit/export` L47 同口径）；或回落忽略 `export` 参数走普通查询并记 warn |
| 2 | `src/app/api/auth/audit-logs/route.ts:96-98,116-123` | `eventTypes`（逗号枚举）、`severity`（逗号枚举）、`result` | **无校验**，`split(',').map(e=>e.trim() as AuditEventType/AuditSeverity)`；`result` 为 `as 'success'\|'failure'\|null` 强转（L98） | 全部进 `queryAuditLogs` → SQL `event_type IN (?,…)` / `severity IN (?,…)` / `result = ?`（`src/lib/auth/audit-logger.ts:229-242`，占位符参数化，无拼接注入）；非法值 = 静默空结果/错范围，管理员审计查询被误导 | **P1** | 常量数组过滤：`EVENT_TYPES.split(',').filter(includes)`，全非法 → 400 或忽略并 warn；`result` 仅 `success/failure`，非法 → 400。枚举源：`AuditEventType`（26 值）、`AuditSeverity`（info/warning/error/critical） |
| 3 | `src/app/api/auth/permissions/route.ts:81-82` | `resource`、`action` | **无校验**，`as PermissionResource\|null` / `as PermissionAction\|null` 强转（仅判「两值皆有」L84） | 直入 `checkPermission({resource,action})`（`src/lib/auth/enhanced-permissions.ts`，`resource: PermissionResource\|string`）；通配逻辑 `p.resource===params.resource && p.action==='*'` 等（L508-513）：传入 `resource='*'`/`action='*'` 虽不等价于 grant 通配，但会以越界枚举探测自身权限面，且 `allowed=false` 与「真无权」不可区分（审计信号丢失）；回显原始 `resource/action` 入 JSON（L97-98） | **P1** | 双白名单：`Object.values(PermissionResource)`（12 值）、`Object.values(PermissionAction)`（7 值）；任一非法 → 400；**显式拒绝 `'*'`**（防通配探针） |
| 4 | `src/app/api/audit/logs/route.ts:52,55`；`src/app/api/audit/export/route.ts:93,96` | `action`、`status`（两端点各一份） | **无校验**，`as AuditAction\|undefined` / `as AuditStatus\|undefined` 强转，同文件 `sortBy/sortOrder` 却已白名单（L45-46,60-62），口径不一致 | `action` → 内存存储等值过滤 `log.action===options.action`（`src/lib/audit/storage/memory-storage.ts:64-66`）；`status` → `log.status===options.status`（L76-78）；非法值 = 静默空集（导出端点则导出空文件）；`export` 端点有管理员鉴权兜底，故未升 P0 | **P1** | 与本文件 `sortBy` 同形态：常量数组 `AUDIT_ACTIONS=['CREATE',…,'ADMIN']`、`AUDIT_STATUSES=['success','failure']` + `includes`，非法 → 忽略该过滤 + warn（或 400，与现有 sort 回落风格保持一致选「回落」） |
| 5 | `src/app/api/a2a/queue/route.ts:137`（DELETE 处理器） | `priority` | **无路由层校验**，`as TaskPriority` 强转（L157）；`isValidPriority` 仅在 lib 层（`src/lib/a2a/message-queue.ts:158-160` 返回 `[]`） | 非法 priority → `getMessagesByPriority` 返回 `[]` → 响应 `Removed 0 messages with priority <任意串>`（L164-165），原样回显用户输入；且与「合法但无消息」不可区分；该 DELETE 带 `withA2AAuth` 但无逐 agent 权限细分（queue 全局操作） | **P1** | 路由层先 `isValidPriority(priority)` 复用（`src/lib/a2a/types.ts:254` 已有，值域 low/normal/high/critical），非法 → 400；禁止回显未校验原值 |
| 6 | `src/app/api/a2a/registry/route.ts:38` | `status` | **无校验**（裸 `===` 过滤 L58-60）；同文件 `capability/skill` 为自由文本过滤不动 | 非法 status → `agents.filter(a=>a.status===status)` 恒空（合法值域仅 `online/offline/busy`，见 `src/lib/a2a/agent-registry.ts:159,272-274`）；`available==='true'` 独立通道（L39）可绕过 status 语义，组合查询结果自相矛盾且无提示 | **P2** | 白名单 `['online','offline','busy']`，非法 → 400 或忽略+warn（二选一，与 §3-#4 同文件族口径统一） |
| 7 | `src/app/api/reports/templates/route.ts:27-28` | `type`、`language` | **无校验**，裸过滤：`t.type===type`（L34-36）、`t.supportedLanguages.includes(language as ReportLanguage)`（L40） | 非法 type/language → 静默空列表；合法值域已知：`ReportTemplateType` 7 值、`ReportLanguage` 4 值（`src/lib/ai/reports/types.ts:12-41`）；当前纯内存过滤无注入面 | **P2** | `Object.values(ReportTemplateType)` / `Object.values(ReportLanguage)` 白名单，非法 → 400（列表型端点宜 400 而非空集，避免前端误判「无模板」） |
| 8 | `src/app/api/rbac/permissions/route.ts:20` | `groupBy` | **半校验**：仅 `==='resource'` / `==='action'` 两分支（L27,43），其余（含非法值）静默不分组，无 warn/400 | 非法值 → 返回平铺数组，与「未传参」响应无差别；合法值域仅注释提及（L20 注释 `// 'resource' or 'action'`） | **P2** | 保持严格相等分支可接受，但补：非空且不在 `['resource','action']` → 400，使误用可观测 |
| 9 | `src/app/api/sentry-test/route.ts:18` | `type` | **半校验**：`type==='error'` 走异常分支，其余一切值走 message 分支（L28,53-75）；端点默认关（`ENABLE_SENTRY_TEST==='true'` 才开，L13） | 非法 type（如 `type=errror`）静默发 message 事件而非报错，测试信号失真；无用户输入回显/拼接 | **P2** | 白名单 `['error','message']`，非法 → 400（默认关时此项可延后） |
| 10 | `src/app/api/audit/logs/route.ts:56-57`；`src/app/api/audit/export/route.ts:61-69` | 注：`startTime/endTime` 属时间参数非枚举，但顺带确认 | `logs` 端点：`new Date(...)` 未判 `Invalid Date`；`export` 端点已判（L64-69） | `logs` 端点传 `startTime=abc` → `Invalid Date` 进内存过滤 `log.timestamp >= Invalid Date` 恒 false → 静默空集 | **P2**（附带） | `logs` 端点补 `isNaN(getTime())` → 400，与 `export` 端点对齐；不计入枚举主计数，仅附带提出 |
| 11 | `src/app/api/a2a/queue/route.ts:137` 附带面 | `agentId` 与物理删除语义 | 非枚举，但与 #5 同处理器需一并看 | `DELETE ?priority=<非法>` 返回 200「Removed 0」掩盖无效删除（L155-168）；`agentId` 分支为逐条删（L143-149） | **P2**（附带） | 随 #5 一并修：非法 priority 400 后，此附带面自然消除；`agentId` 分支保留 |

**主表计数**：枚举问题项 9 项（#1–#9）+ 附带 2 项（#10、#11）。任务单「最多 30 项」未超限，无截断。

---

## 4. 已正确校验的对照项（名单外，防重复劳动）

| 端点 | 参数 | 校验形态 | 非法值行为 |
|---|---|---|---|
| `src/app/api/audit/logs/route.ts:45-46,60-62` | `sortBy`、`sortOrder` | 常量数组 `SORTABLE_FIELDS`/`SORT_ORDERS` + `includes` | 回落默认 `timestamp`/`desc` ✓（本文件范式，建议 §3-#4 照抄） |
| `src/app/api/audit/export/route.ts:47` | `format` | `['json','csv'].includes(format)` | 400 ✓（建议 `auth/audit-logs` 的 `export` 照抄，见 §3-#1） |
| `src/app/api/metrics/performance/route.ts:64,81-82` | `category` | `Set(['all','api','ratelimit','system'])` + `has` | 回落 `'all'` ✓ |
| `src/app/api/github/issues/route.ts:67,74` | `state`、`sort`、`direction` | Zod `githubIssuesQuerySchema`（`z.enum`，`src/lib/api/validation.ts:159-168`） | 400 ✓；且下游 `encodeURIComponent(owner/repo)` 纵深防御（L113） |
| `src/app/api/github/commits/route.ts:59` | （无枚举参数；`sha/path/since/until` 为自由字段） | Zod schema | 400 ✓ |
| `src/app/api/status/route.ts:89,96` | `format` | Zod `statusQuerySchema`（`z.enum(['json','compact'])`） | 400 ✓ |
| `src/app/api/admin/security/blacklist/route.ts:30-34` | `type` | Zod `z.enum(['ip','user-id','api-key','email'])` | 400 ✓（注：校验后未用于过滤，`findAll` 只传分页 L82，属未用参数问题，不在本单） |
| `src/app/api/admin/rate-limit/statistics/route.ts:26-30` | `timeRange` | Zod `z.enum(['1h','24h','7d','30d'])` | 400 ✓ |
| `src/app/api/admin/rate-limit/rules/route.ts:37-44` | `algorithm`、`keyType` | Zod `z.enum` | 400 ✓ |
| `src/app/api/rbac/roles/route.ts:24` 等 3 处 | `includeCount`、`includePermissions` | `=== 'true'` 布尔严格比较 | 非法值恒 false ✓ |
| `src/lib/auth/repository-optimized.ts:104-109`（非路由，经 lib 消费方调用） | `sortBy`、`sortOrder` → SQL `ORDER BY ${sortBy} ${sortOrder}` | 运行时白名单 `allowedSortFields` + `asc/desc` 三元 | 回落 `created_at/desc` ✓（SQL 拼接点唯一已守正例，供 §6 台账参考） |

> 关键正面例：`feedback/ratings` 的 `sort_by` 已白名单后拼入 `ORDER BY ${filters.sort_by} ${filters.sort_order!.toUpperCase()}`（名单内，§5）——证明「白名单在路由层、拼接在下游」是本仓已确立的安全范式，§3-#2/#4 应向其对齐（条件值必须参数化、排序字段只能来自白名单常量）。

---

## 5. 名单内附注（T985/T986/T988/T993，按任务单每文件一行，不计主表）

| 文件 | 枚举参数现状（一行附注） |
|---|---|
| `src/app/api/search/route.ts` | `target`(L31)/`sort`/`engine`/`types/targets` 无路由层校验：`target` as 强转进 `UnifiedSearchService.search`（`src/lib/search/unified-search.ts` 内对未知 target 的处理以源码为准）；`sort` 经 `parseSortOption`（`src/lib/search/sort-filter.ts:448`）有 default 回落 relevance，相对安全；`engine` 仅 `==='elasticsearch'` 分支 |
| `src/app/api/search/v2/route.ts` | `sort`(L61)/`engine`/`types` 无校验直传 `UnifiedSearchService`；`target`(L54) 仅 `all` 分支判定；布尔项 `highlights/fuzzy` 为 `!=='false'` 自洽 |
| `src/app/api/search/autocomplete/route.ts` | `target`(L21) `|| 'all'` 后直入 `AdvancedSearchService.getAutocompleteSuggestions`，非法值静默无结果 |
| `src/app/api/search/history/route.ts` | `target`(L28) as 强转进 `getByTarget/getPopular/getTrending`，非法值静默空列表 |
| `src/app/api/workflow/[id]/executions/route.ts` | `status/triggerType/orderBy/order`(L31-46) 均无校验：`orderBy` 透传 `ExecutionTracker.getExecutions`（`src/lib/workflow/monitoring/ExecutionTracker.ts:175` 默认仅为 TS 默认值，内存 `a[orderBy]` 索引，非法字段 → `undefined` 比较恒 0 静默不排序）；`status` 值域见 `WorkflowExecutionStatus` 枚举 |
| `src/app/api/workflow/[id]/history/route.ts` | `operation`(L48) 无校验直入 `queryHistory` 过滤；`success` 为 `==='true'` 三元自洽 |
| `src/app/api/workflow/route.ts` | `status`(L91)/`sortBy`(L92)/`sortDirection`(L97) 无校验透传 store，非法值静默空集/不排序 |
| `src/app/api/workflow/[id]/run/route.ts` | `triggerType`(L150) 无校验，`as 'manual'\|'api'\|'webhook'` 强转进执行记录（合法值域 manual/api/scheduled/webhook） |
| `src/app/api/performance/alerts/route.ts` | **`severity`(L158)/`metric`(L159) 已正确校验**：`['critical','high','medium','low'].includes`、`['cpu','memory','response-time','error-rate',…].includes`，非法 → 忽略+info 日志 ✓（`action` POST 分支 L277 非法 → 400 ✓）；此为名单内范例，无需处理 |
| `src/app/api/performance/metrics/route.ts` | `rating`(L296) 经 `isValidRating` 校验 ✓；`metric`(L295)/`route`(L294) 为自由键 |
| `src/app/api/performance/report/route.ts` | `period`(L388) 无校验：`switch(period)` 未命中 → `default 24h`（L445-446），非法值静默按 24h 出报表 |
| `src/app/api/analytics/metrics/route.ts` | `timeRange`(L468) `as TimeRange` 强转无校验（week/month/quarter/year/custom 值域），非法值下游行为未在本单追踪 |
| `src/app/api/export/jobs/route.ts` | `status`(L44) 已处理遗留：`ALLOWED_STATUSES` 常量 + 非法值记 `ignoredParams`（L46-50）✓ |
| `src/app/api/export/sync/route.ts` | `format`(L232) 已校验：`['csv','json','xlsx']` 不含 → 400（L247-253）✓ |
| `src/app/api/feedback/route.ts` | `sort_by/sort_order` 已白名单 ✓（L60-66，下游 SQL 拼接安全）；**`type/status/priority`(L86-88) 仍为 `as` 强转无校验**直入过滤条件，与同文件 sort 口径不一致，建议 T993 后续单补 |
| `src/app/api/ratings/route.ts` | `sort_by/sort_order` 已白名单 ✓（L84-90）；**`status`(L116) / `target_type`(L110) 仍为 `as`/裸传无校验**入 SQL 条件 |
| `src/app/api/tasks/route.ts` | `sortBy`(L456) 经 `sortFieldMap` 映射（`keyof typeof sortFieldMap`，未命中 → `undefined` 拼接风险需复核 L408-410）、`status/priority`(L451-452) `as` 强转无校验入 SQL 条件 |
| `src/app/api/vitals/route.ts`、`src/app/api/web-vitals/route.ts`、`src/app/api/rate-limit/route.ts` | `route/name`（vitals L137-138、web-vitals L276）为自由过滤字段非枚举；`rate-limit` 的 `pattern`（L122）自由字段；无枚举项 |
| `src/app/api/import/preview/route.ts`、`src/app/api/multimodal/image/route.ts` | 无 query 参数读取（仅 body/formData），本单无发现 |

---

## 6. 汇总三档

### 6.1 立即处理（P0/P1，7 项参数）
| 项 | 端点·参数 | 一句话理由 |
|---|---|---|
| §3-#1 | `auth/audit-logs` · `export` | 未校验值拼入 `Content-Disposition` 文件名 → 响应头污染面（管理员端点） |
| §3-#2 | `auth/audit-logs` · `eventTypes/severity/result` | 审计查询三过滤全无校验，非法值静默改变管理员眼中的审计范围 |
| §3-#3 | `auth/permissions` · `resource/action` | 权限自检入参无白名单且不拒 `'*'`，越界枚举探测 + 审计信号丢失 |
| §3-#4 | `audit/logs`+`audit/export` · `action/status` | 同文件 sort 已白名单、此二参数独缺，口径分裂 |
| §3-#5 | `a2a/queue` DELETE · `priority` | 删除语义入参无校验（lib 兜底返回空）+ 回显原值 |

### 6.2 可延后（P2，4 项 + 附带 2 项）
`a2a/registry` 的 `status`、`reports/templates` 的 `type/language`、`rbac/permissions` 的 `groupBy`、`sentry-test` 的 `type`；附带 `audit/logs` 的 `Invalid Date`、`a2a/queue` 删除 200 掩盖面（随 #5 修复自然消除）。

### 6.3 误报/非问题（勿立单）
- **布尔参数一族**：`available/includePermissions/includeCount/includeTrend/includeBottlenecks/stats/highlights/fuzzy/history/caseSensitive/showAcknowledged/clearAcknowledged/ compress/timestamps…` 均为 `=== 'true'` / `!=='false'` 严格比较，非法值确定性落入真/假分支，无枚举语义，不立单。
- **自由文本过滤**：`capability/skill`（a2a registry）、`service/tags/q`（rca/knowledge）、`route/name/pattern`、各 `userId/agentId/taskId/owner/repo/token/path/tag/secret` —— 值域本就开放或已由 Zod/严格 schema 兜底（`issues` 的 `resolveOwnerRepo` 经 `ownerRepoSchema.safeParse`，`src/lib/api/issues-write.ts:81-99`），不作枚举校验要求；仅提醒：自由字段若将来进日志拼接需另行转义（超出本单）。
- **`rca/propagation` 的 `symptoms`**（L114-142）：`JSON.parse` 失败 → `[]` 回落示例数据，`type` 未命中枚举仅影响分析分类，无注入/越权面，不立单（POST body 分支同理，L82-94）。
- **`admin/security/blacklist` 的 `type`**：已 Zod 校验（§4），其「校验后未用」是功能缺口非枚举风险，不在本单计数。

---

## 7. 可直接拆单建议（T1000+，按优先级）

| 建议单号 | 主题 | 范围（文件:参数） | 验收要点 |
|---|---|---|---|
| **T1000** | `auth/audit-logs` 枚举三件套（P0+P1） | `src/app/api/auth/audit-logs/route.ts`：`export`(L113)、`eventTypes/severity`(L116-123)、`result`(L98) | `export` 仅 json/csv 否则 400 且文件名只由白名单常量拼；逗号枚举逐项过滤全非法 → 400；回归：合法审计查询/导出不变，`export=json%22%0d%0a` 类探针被拒 |
| **T1001** | `auth/permissions` 资源/动作白名单 | `src/app/api/auth/permissions/route.ts:81-82` | `Object.values(PermissionResource/Action)` 双白名单 + 显式拒 `'*'`；非法 → 400；`allowed` 语义不变 |
| **T1002** | `audit/*` action/status 对齐 sort 范式 | `src/app/api/audit/logs/route.ts:52,55`、`src/app/api/audit/export/route.ts:93,96`；附带 `logs` 的 Invalid Date（L56-57） | 两常量数组 + `includes`，与同文件 sortBy 回落风格一致；日期非法 → 400 |
| **T1003** | `a2a` 两端点枚举 | `src/app/api/a2a/queue/route.ts:137`（复用 `isValidPriority`）、`src/app/api/a2a/registry/route.ts:38`（status 三值域） | queue 非法 priority → 400 且不回显原值；registry status 非法 → 400/忽略（与 T1002 口径统一） |
| **T1004** | 低优先菜单（可合并一单） | `reports/templates` 的 `type/language`、`rbac/permissions` 的 `groupBy`、`sentry-test` 的 `type` | 各自白名单/400；无安全回归要求，纯可观测性 |
| **T1005**（名单内顺延，待 T993 收尾后） | 名单内 `as` 强转补校验 | `feedback` 的 `type/status/priority`、`ratings` 的 `status/target_type`、`tasks` 的 `status/priority`、`analytics/metrics` 的 `timeRange`、`search/*` 的 `target/engine/types`、`workflow/*` 的 `status/search/orderBy/operation/triggerType`、`performance/report` 的 `period` | 逐端点常量数组/Zod，与已处理 sort 范式对齐；`tasks` 另复核 `sortFieldMap` 未命中分支（§5） |

> 拆单原则：T1000 单独先行（唯一 P0）；T1001/T1002 可并行；T1003/T1004 可合并为一单「低危枚举收尾」；T1005 依赖 T999 守卫规则定型后批量推进，避免逐文件重复造轮子。

---

## 8. 守卫脚本规则命名建议（交 T999）

按本仓已有脚本风格（`scripts/guards/audit-route-guards.mjs`、`scripts/guards/no-numeric-parse.mjs`、`scripts/guards/run-all.sh`），建议新增 `scripts/guards/no-unvalidated-enum-query.mjs`，规则 ID 命名：

| 规则 ID | 检什么 | 命中处置 |
|---|---|---|
| `ENUM-Q01 cast-as-enum` | `searchParams.get('X') as SomeEnum…` / `as 'a'\|'b'` 强转且同文件无 `includes/has/z.enum` 守卫 | warn（存量 9 处读取点先摸底，见下） |
| `ENUM-Q02 split-enum-cast` | `split(',').map(… as Enum)` 逗号枚举逐项强转无过滤 | warn→error |
| `ENUM-Q03 header-interp` | 未校验变量拼入 `Content-Disposition`/`Content-Type`/`filename=` | **error**（P0，本单 §3-#1） |
| `ENUM-Q04 echo-raw` | 未校验 query 值原样回显进响应 message/字段（`priority` 回显、permissions 回显） | warn |
| `ENUM-Q05 sort-sql-concat` | `ORDER BY ${…}` 拼接，变量非「路由层白名单常量」来源 | **error**（正例台账：`repository-optimized.ts:104-109`、`feedback/ratings` sort 已守；见 §4/§5） |
| `ENUM-Q06 valid-cases`（反向登记） | 已有 `includes`/`Set.has`/`z.enum` 的端点登记豁免名录（如 `audit/logs sortBy`、`metrics category`、`performance/alerts severity`） | pass（防误报、保正面例） |

存量摸底基数（名单外，`as` 强转读取点 9 处）：`auth/audit-logs` L98/L113/L117/L122、`auth/permissions` L81/L82、`audit/logs` L52/L55、`audit/export` L93/L96、`a2a/queue` L157（cast 站点）。脚本上线时建议先以 warn 跑全库（含名单内 §5 文件）生成台账，再逐单转 error。

---

## 9. 遗留项与未尽事项

1. **未追踪的下游**：`search/*` 的 `UnifiedSearchService` 对未知 `target/engine` 的内部处理、`analytics/metrics` 的 `timeRange` 非法值下游、`workflow` store 对未知 `sortBy/sortDirection` 的处理，本单按任务单排除名单仅附注未展开（→ T1005 时逐一追踪源码落点）。
2. **未覆盖面**：body/query 之外的枚举入口（formData 如 `multimodal/audio` 的 `timestamps/speakerDiarization` 为布尔自洽；POST body 的 `type` 如 `rca/propagation` L82-94 已确认无注入面）不在本单范围，如需同等审计另立单。
3. **`admin/security/blacklist` 的 `type` 校验后未用**（功能缺口，非安全）：过滤未生效，建议在 T1004 中顺带确认是否预期行为。
4. **口径待拍板**：非法枚举统一「400」还是「回落默认/忽略+warn」——本仓存量两种风格并存（Zod 端点 400、audit sort 回落）。建议 T999/T1000 定调：敏感端点（audit/permissions/导出）400，列表过滤端点回落+warn，避免前端大面积报错。
5. 本报告行号以审计时工作区源码为准（2026-12-13）；后续 T985-T993 批次合并后行号可能漂移，拆单时请以参数名+端点路径为准重新定位。

---

## 10. 附：盘点证据索引（复核入口）

- 全量读取点：`rg -n "searchParams\.get\(|params\.get\(" src/app/api --glob 'route.ts'`
- 间接读取：`new URL(request.url).searchParams` / `request.nextUrl.searchParams`（无 `getAll`、无双引号、无变量名动态读）
- 下游落点：`src/lib/auth/audit-logger.ts:229-242`（SQL IN/= 参数化）、`src/lib/audit/storage/memory-storage.ts:64-78,105-107`（内存等值过滤/排序索引）、`src/lib/auth/enhanced-permissions.ts:497-514`（通配判定）、`src/lib/a2a/message-queue.ts:157-162` + `src/lib/a2a/types.ts:254-255`（`isValidPriority`）、`src/lib/a2a/agent-registry.ts:159,272-274`（status 值域）、`src/lib/ai/reports/types.ts:12-46`（模板值域）
- 已守正例：`src/app/api/performance/alerts/route.ts:158-159`、`src/lib/auth/repository-optimized.ts:102-109`、`src/app/api/feedback/route.ts:60-66`
