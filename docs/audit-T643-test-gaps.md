# T643 · 测试覆盖缺口只读扫描

- 日期：2026-12-09 ｜ 范围：`/root/.openclaw/workspace` 只读扫描，未改业务代码，未跑全量套件。
- 方法：文件计数 + 同目录 `__tests__` 存在性 + 测试内模块路径引用核验 + 高风险文件人工抽读（导出/权限/分页/错误展示优先）。
- 抽样实跑：`npx vitest run src/lib/__tests__/t633-pagination-caps.test.ts` → 1 file / 15 tests passed（7.26s）。仅证明该文件可跑，不代表全仓健康。

## 0. 避让范围（T639–T641 正在改，本单不列为补测对象）

| 批次 | 文件 | 状态依据 |
|---|---|---|
| T639 | `src/components/ErrorDisplay.tsx`、`src/app/[locale]/blog/error.tsx`、`src/app/[locale]/blog/[slug]/error.tsx`、`src/app/[locale]/tasks/error.tsx` + `src/components/__tests__/T639_ErrorDisplay.a11y.test.tsx` | `T639_ErrorDisplay组件层修复_报告.md` |
| T640 | `src/lib/permissions/repository.ts`（getAllPermissions 上限）、`src/lib/export/utils/filter-parser.ts`（paginate 上限）+ `src/lib/__tests__/t640-residual-caps.test.ts`（另有临时探针 `t640-probe.test.ts`，标 @ts-nocheck、注"跑完即删"，建议批次结束删除防误跑） | t640 测试文件头 |
| T641 | `src/proxy.ts`（x-locale 请求头注入）、`src/app/layout.tsx` 只读端 | `T641_html-lang请求头注入_报告.md` |
| T638（已验收，仍避让防冲突） | `src/app/api/export/jobs/route.ts`、`src/app/api/export/lib/task-repository.ts`、`src/app/api/tasks/route.ts` | T636–T638 报告 |

> 注：当前工作区 `git status` 有 462 项未提交改动（多 worker 在制品），本单未以"全部脏文件"作避让口径，否则扫描为空；仅按上述 T639–T641 点名文件避让，其余脏文件仅作风险信号、不在此展开。

## 1. 测试文件分布（总数 1409）

口径：文件名含 `.test.`/`.spec.` 且扩展 ts/tsx/js/jsx，排除 node_modules/.git/dist/coverage/.next/vendor。

| 区 | 文件数 | 占比 | 说明 |
|---|---:|---:|---|
| `src/`（主仓 Next 应用） | 885 | 62.8% | 其中 `src/test` 63、`src/lib/agents` 44、`src/lib/ai` 40、`src/lib/monitoring` 38、`src/lib/workflow` 31、`src/lib/db` 29、`src/lib/message-queue` 28 |
| `7zi-frontend/` | 277 | 19.7% | `src/components` 42、`src/app` 30、`src/lib/__tests__` 17、`src/lib/monitoring` 17；含 e2e spec 9 |
| `tests/`（仓根集成/单元） | 176 | 12.5% | `api-integration` 32、`lib` 29、`unit` 25 |
| 根 `e2e/` | 35 | 2.5% | Playwright |
| `7zi-backend/` | 18 | 1.3% | 后端子服务，量级最小、需单独核验运行方式 |
| 根 `__tests__/` | 2 | 0.1% | — |
| **合计** | **1409** | 100% | `.spec.`（Playwright）67，`.test.`（Vitest 等）1320，其余为 `.test.` 变体混计 |

非测试 ts/tsx 源文件 2101。按"同目录无 `__tests__` 且无同名测试"粗筛，无同目录测试的源文件 661（31%）——该口径会漏报父目录集中测试（如 `src/lib/export/__tests__/pdf-exporter.test.ts` 覆盖 `formats/pdf-exporter.ts`），下文 P0 均经引用核验后保留。

分布解读：
- 主仓 `src/lib` 覆盖密度高（agents/ai/db/workflow/message-queue 均 25+），`src/app/api` 长尾薄：多数路由靠上层集成测试间接覆盖、无同目录单测（见 §2 共 54 个 API 路由无同目录测试）。
- `7zi-frontend/src/app`（119 源文件）与 `src/components`（205 源文件）为全仓最大两块，但测试分别仅 30 / 42，同目录缺口 90 / 83，为体量最大空白带——但多为页面/展示组件，风险低于下文 P0 的服务端导出/权限面。
- `7zi-backend` 仅 18 个测试文件却有独立子服务（workflow-service 等），建议另行确认其测试是否纳入 CI 门禁（本单未跑）。

## 2. 高风险无测试模块（P0 优先，已避让 T639–T641）

### P0 — 导出下载 / 审计导出 / RBAC 越权 / 分页穿透（建议优先补）

| # | 模块 | 实测风险点（抽读证据） | 现有覆盖 |
|---|---|---|---|
| P0-1 | `src/app/api/export/jobs/[jobId]/download/route.ts`（85 行） | `path.join('/tmp/exports', \`${jobId}.xlsx\`)` 直拼未见 `../` 净化；未见文件归属（owner/tenant）校验，仅 `authMiddleware` 登录态；`Content-Disposition` 用 basename。jobId 含 `../` 时可越界读任意 `.xlsx` 路径拼接结果；他人 jobId 可下载他人文件 | 0：`export/jobs/[jobId]/download` 在 src 测试中 0 引用 |
| P0-2 | `src/app/api/audit/export/route.ts`（119 行） | 审计日志批量导出无鉴权调用（全文无 auth/401/403 命中）；`maxRecords` 默认 10000、上限仅判 `>100000` 才拒、无下限/NaN 守卫（`parseInt('abc')=NaN` 可穿透到下游） | 0 引用 |
| P0-3 | `src/app/api/audit/logs/route.ts`（79 行） | 查询无鉴权；`limit` 仅判 `>1000` 拒绝，`limit=abc→NaN`、`limit=-1`、巨大 offset 未守卫（与 T633/T638 已收口口径不一致） | 0 引用 |
| P0-4 | `src/app/api/export/sync/route.ts`（390 行）+ `async/route.ts`（229 行） | 配置仍为 `defaultPageSize:1000 / maxPageSize:100000`（sync:76-77、async:76-77），`pageSize>0` 才透传、无上限截断——与 T638 jobs 上限 1000 口径不一致，`pageSize=999999` 可直达导出；sync GET 的 page/pageSize 同理 | 部分：`sync-real-db.test.ts`（16 例）、`async-real-db.test.ts`（4 例）、`pagination-caps-route.test.ts`（7 例）覆盖 jobs 列表，未覆盖 sync/async 的 100000 上限与超限行为 |
| P0-5 | `src/app/api/rbac/users/[userId]/permissions/route.ts`（152 行）、`.../users/[userId]/roles/route.ts`（216 行）、`.../roles/[roleId]/permissions/route.ts`（279 行）、`src/app/api/rbac/system/route.ts` | 权限自查面：permissions 路由有"只能看自己、除非 ADMIN"的 403 分支（:32-44），roles 路由用 `withManagerOrAdmin`——均为越权高风险分支，但无同目录单测固化 | `rbac/users` 0 引用；`rbac/roles/[roleId]` 仅列表路由有 `roles/__tests__/route.test.ts`，子路由 permissions/roles 未覆盖 |
| P0-6 | `src/app/api/search/v2/route.ts`（158 行）、`search/history/route.ts`（137 行）、`search/autocomplete/route.ts` | v2：`limit/offset` 裸 `parseInt` 无上限/NaN/负数守卫直传检索引擎（:23-24、113-114）；history：`limit` 无上限，`slice(0,limit)` 负数时行为异常；autocomplete：`slice(0,limit)` + `hasMore: length>=limit`，limit=NaN 时永远 false 误导前端 | 三者 src 测试 0 引用（引擎层 `src/lib/search/__tests__` 有覆盖，路由参数层无） |
| P0-7 | `src/app/api/auth/audit-logs/route.ts`（171 行） | admin-only 审计查询+导出二合一：401（无 Bearer/verify 失败）/403（非 admin）/limit-offset/config 三分支集中一文件，无同目录测试；`exportFormat` 分支带 Content-Disposition 下载 | 0 引用（auth 主路由 `auth.routes.test.ts` 未含此文件） |
| P0-8 | `src/app/api/v1/tenants/{accept,transfer,invite,login,switch}` 中未覆盖项 | 跨租户转移（transfer 60 行）仅验空字段、未见同租户校验测试；accept 靠 token+Bearer 双验；invite/login/switch 已有 `__tests__/{invite,login,switch}.test.ts`，accept/transfer 缺 | accept/transfer 0 引用 |

### P1 — 服务层与错误展示（功能正确性/可观测性风险）

| # | 模块 | 风险点 | 现有覆盖 |
|---|---|---|---|
| P1-1 | `src/lib/export/service/export-service.ts`（565 行）、`queue/export-queue.ts`（503 行）、`progress/export-progress.ts`（651 行）、`templates/template-manager.ts`（546 行）、`queue/bull-stub.ts` | 导出核心服务/队列/进度/模板均无同目录测试、无测试引用——同步/异步导出路由的上游全部裸奔，P0-4 的 100000 上限最终经此生效 | 0（注：`formats/pdf-exporter.ts`、`html-exporter.ts` 有父级 `src/lib/export/__tests__/{pdf,html}-exporter.test.ts`，不列缺口） |
| P1-2 | `src/lib/import/parsers/excel-parser.ts`、`json-parser.ts` + `src/app/api/import/{route,preview,[taskId]}` | excel/json 解析器 0 引用（csv 有 `csv-parser.test.ts`+edge）；import 路由无鉴权调用检出、preview 的 `maxRows=parseInt(...)||10` 无上限，超大文件预览可放大内存（:29） | parsers 仅 csv/json 中的 csv 有测；路由层 0 |
| P1-3 | `src/components/errors/error-utils.ts`（83 行）、`ForbiddenPage.tsx`（109 行）、`UnauthorizedPage.tsx`（101 行）、`ErrorBoundaryFactory.tsx`/`error-boundary-factory.tsx`（双文件并存） | 错误分类 `analyzeErrorType`（network/not-found/unauthorized/forbidden/server/generic 映射）被 ErrorBoundary 全链路使用却 0 测试；403/401 页为纯展示但含 i18n 文案键，缺冒烟；两个 Factory 文件并存易 drift | 0 引用；注 `src/lib/error/core/error-factory.ts` 有 `error-factory.test.ts`，不与组件层混淆 |
| P1-4 | `src/app/global-error.tsx`（121 行）、`src/app/[locale]/error-enhanced.tsx`（190 行）、`src/app/[locale]/error.tsx` 及 contact/dashboard/portfolio/settings 的 `error.tsx` | 根级错误页（触发时连 layout 都可能挂）无测试；error-enhanced 为增强版错误展示，与 T639 的 ErrorDisplay 是平行链路、是否复用 role=alert 未被测试固化 | 0（`src/app/error.tsx` 同样无同目录测试） |
| P1-5 | `src/app/api/performance/alerts/route.ts`（361 行）、`performance/report/route.ts`（432 行） | alerts：`limit` 裸 parseInt + `slice(0,limit)` 无上限/负数守卫（:152,173）；report：bucketCount 已有 `Math.min(...,100)` 但时间范围参数无校验 | 0 同目录测试（metrics 的 prometheus/performance 鉴权已有 `metrics/__tests__/auth.test.ts`，不列） |
| P1-6 | `src/app/api/backup/route.ts`、`backup/[id]/route.ts`、`admin/security/blacklist/route.ts`、`admin/rate-limit/rules/[id]/route.ts`、`admin/rate-limit/statistics/route.ts` | 备份的创建/下载、黑名单增删、限流规则改删均为管理面写操作，无路由单测；blacklist 仅在 auth 单测中作夹具出现，非被测对象 | 0 路由级引用 |

### P2 — 展示层与长尾（补冒烟/边界即可）

| # | 模块群 | 说明 |
|---|---|---|
| P2-1 | `src/components/permissions/PermissionManagementDashboard.tsx`（765 行）、`admin/FeedbackManagementPanel.tsx` | 管理仪表盘纯前端，无测试；Dashboard 本身在 git 脏列表中（他人在制品），建议待其批次收口后再补 |
| P2-2 | `src/components/search/{GlobalSearch,SearchHistory,SearchResults}.tsx`、`ai-report/export/ReportExporter.tsx`（394 行） | 搜索前端与报表导出组件；ReportExporter 含导出逻辑但无测试，建议至少覆盖空数据/失败提示 |
| P2-3 | `src/components/{UserSettings/*,Collaboration/*,agent-dashboard/*,workflow/designer/*,multimodal/*,undo-redo/*}` 等 | 同目录无测试的展示组件群（约 60 文件）；以渲染冒烟 + 关键交互（开关/上传校验）为目标，不追求行覆盖 |
| P2-4 | `src/lib/workflow/executors/{agent,condition,end,start,wait,registry}-executor.ts`、`src/lib/collab/{client,server,core/crdt}` | 经核验：executors 由 `workflow/__tests__/executor*.test.ts`、`loop-executor.test.ts` 间接覆盖，collab 由 `collab/__tests__/{client,server,crdt,integration}.test.ts` 覆盖——**不列为缺口**，仅提示新增 executor 类型时同步加测 |
| P2-5 | `7zi-frontend/src/features/auth/lib/{permissions,auth,jwt}.ts`、`lib/permissions/{PermissionGate,usePermissions}.tsx`、`lib/auth/{api-auth,jwt,encrypted-storage}.ts` | 前端权限镜像实现：有 `lib/__tests__/permissions.test.ts`、`contexts/__tests__/PermissionContext.test.tsx` 间接覆盖，PermissionGate/usePermissions 组件层无直接测试；与主仓 RBAC 双实现易 drift，建议补 Gate 的放行/隐藏冒烟 |
| P2-6 | `src/lib/react-compiler/{dashboard,diagnostics,migration,performance}`、`src/lib/log-aggregator/parser/LogParser.ts`、`src/lib/websocket/{handlers/*,dashboard/*}`、`src/lib/plugins/builtin/plugins/{Auth,Webhook,Logging}Plugin.ts` | 工具链/看板/插件类，低线上风险；LogParser 与 websocket handlers 若进生产链路应升 P1 |

## 3. 建议补测清单（按优先级，可直接派单）

### P0（建议本批或紧随 T641 收口后派，预估 8 组 / 约 55 例）
1. `export download` 路由单测（`src/app/api/export/jobs/[jobId]/__tests__/download.test.ts`）：未登录 401（透传 authMiddleware）、缺 jobId 400、jobId=`../secret` 路径穿越被拒（期望：400/404 且不读 /tmp 外文件）、他人 jobId 不可下载（若当前实现无 owner 校验，此例先红→驱动加校验）、文件不存在 404、成功时 Content-Disposition 文件名不含路径。
2. `audit/export` + `audit/logs` 路由单测：未登录/非管理员按预期 401/403（若产品确认应公开读，需在测试中显式标注裁决）、`maxRecords=NaN/0/负数/100001` 边界（100000 恰上限通过、100001 拒）、logs 的 `limit=NaN/-1/1001`、`offset=-1`、sortBy 非法枚举回落默认、时间区间 start>end。
3. `export sync/async` 上限回归（沿 T638 口径）：`pageSize=1000` 通过、`1001` 截断或拒绝（与产品裁决一致）、`pageSize=999999` 不得直达、`page=NaN/Infinity/0/-1` 回落第 1 页；断言回读 SQL LIMIT 绑定参数（防假绿，沿 T638 做法）。
4. RBAC 子路由单测：`users/[userId]/permissions` 他人自查 403（已实现分支固化）、管理员查他人放行、无 token 401；`users/[userId]/roles` 非 manager/admin 403、`includePermissions=true` 仅 roles 非空时带 permissions；`roles/[roleId]/permissions` 非 admin 403、角色不存在 404、分配/移除权限后 GET 回读一致。
5. Search 路由参数层单测：v2/history/autocomplete 的 `limit=NaN/0/-1/999999` 一律收口到默认/上限（如 100）且断言实际返回条数 ≤ 上限；`offset` 负数回落 0；v2 过滤参数（status/priority 逗号拆分）不被误当 SQL 拼接。
6. `auth/audit-logs` 单测：无 Bearer 401、verify 失败 401、非 admin 403、admin 放行；limit/offset NaN 回落；`?export=` 分支 CSV/JSON 内容与 Content-Disposition 正确。
7. 租户 accept/transfer 单测：accept 无 token 400、无 Bearer 401、过期 token 拒绝；transfer 缺字段 400、同租户转移拒绝、跨租户成功后角色回读。
8. 附件下载通用：`jobs/[jobId]/route.ts`（146 行）状态查询的未登录 401 / 他人 jobId 404 与 download 对齐（防"能查不能下"侧信道枚举）。

### P1（紧随 P0，预估 6 组 / 约 35 例）
9. `lib/export/service` 导出服务单测：字段白名单（selectedFields 非法字段剔除/拒绝）、空结果导出不崩、格式 csv/json/xlsx 的 Content-Type；`queue/export-queue` 入队→完成→进度回调三段；`progress` 百分比单调不越界（0–100）；`template-manager` 未知模板名报错不回落任意文件。
10. Import 解析器与路由：excel-parser 空表/合并单元格/日期列、json-parser 非数组根/超大嵌套；preview 的 maxRows 上限（超限截断）与无文件 400；import 路由未登录预期行为（先以测试固化裁决）。
11. 错误展示链路：`error-utils.analyzeErrorType` 六类映射（含非 Error 抛出值：string/null/undefined）；`getErrorTitle` 默认标题回落；Forbidden/Unauthorized 两页渲染冒烟（文案键存在、无 role 冲突）；global-error 与 error-enhanced 渲染冒烟（含 reset 按钮 onClick 存在性）。
12. Performance alerts/report：alerts limit NaN/负数/超限收口断言；report 时间 start>end 的预期错误码。
13. Backup/blacklist/rate-limit 管理面：备份创建→列表→下载→删除闭环（临时目录假库）、blacklist 增删与命中判断、rate-limit 规则 `[id]` 不存在 404 与改规则回读。
14. A2A registry/queue 与 RCA 三路由（`a2a/registry{,/[id]}`、`a2a/queue`、`rca/{analyze,propagation,knowledge}`）：未登录预期、[id] 不存在 404、列表 limit 收口——此组若确认非生产启用可降 P2。

### P2（长尾冒烟，预估 5 组 / 约 20 例）
15. `PermissionManagementDashboard`、`ReportExporter`、`GlobalSearch` 渲染冒烟：空数据、加载态、接口失败错误提示三态。
16. `UserSettings/{ToggleSwitch,validation,AvatarUpload}`：validation 规则边界（空/超长/非法格式）、Toggle 键盘可达（aria-pressed/checked 已有先例）。
17. `7zi-frontend` PermissionGate/usePermissions：无权限隐藏、admin 放行、加载态不闪现内容。
18. `global-error` 生产构建冒烟（可选）：以页面级集成测试替代单测，验证根错误页不抛二次错误。
19. 清理项：删除或隔离 `src/lib/__tests__/t640-probe.test.ts` 临时探针，避免被全量套件误跑留噪声。

## 4. 范围外声明
- 未跑全量测试套件（仅抽跑 t633 一个文件）；未统计行覆盖率（需 coverage 全量跑，超出只读轻扫描范围）。
- "无同目录测试"为粗筛口径，P0/P1 条目均已用测试引用核验复核；展示组件长尾（P2-3）未逐一核验间接覆盖，派单前建议按文件再核。
- 未修改任何业务代码；本报告为新增文件 `docs/audit-T643-test-gaps.md`。
