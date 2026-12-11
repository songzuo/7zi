# T673 导出 API 测试覆盖审计报告

- 任务：T673-export-audit
- 日期：2026-12-09
- 范围：`src/app/api/export/`（`sync/async/jobs/download/lib/task-repository`）
- 约束遵守：仅审计与运行测试，未改业务代码、未 commit、未改 `.env*`。
- 关联下层（仅作证据引用，不在本次改动范围）：`src/lib/export/service/export-service.ts`、`src/lib/export/queue/export-queue.ts`

## 1. 运行结果（实测）

命令：`npx vitest run src/app/api/export`（`NODE_OPTIONS=--max-old-space-size=4096`）

```
Test Files  8 passed (8)
Tests       87 passed (87)
Duration    ~19s（覆盖率复跑 21.2s）
```

覆盖率（同批用例加 `--coverage --coverage.include='src/app/api/export/**'`，vitest 4.1.12 / v8）：

| 文件 | Stmts | Branch | Funcs | Lines | 说明 |
|---|---|---|---|---|---|
| `sync/route.ts` | 75.96% | 73.03% | 90% | 78.78% | GET/POST 主路径有覆盖 |
| `async/route.ts` | 65.95% | 62.5% | 71.42% | 71.42% | 未覆盖约 203、222-226 等失败分支 |
| `jobs/route.ts` | **0%** | 0% | 0% | 0% | **完全无测试**（22-77 行全未覆盖） |
| `jobs/[jobId]/route.ts` | **0%** | 0% | 0% | 0% | **完全无测试**（22-141 行全未覆盖） |
| `jobs/[jobId]/download/route.ts` | 87.23% | 81.08% | 100% | 88.63% | 未覆盖 50、65、89、147-151 |
| `lib/task-repository.ts` | 75.38% | 75% | 100% | 73.98% | 未覆盖约 290、300、307-317 等 |
| `__tests__/helpers/fake-task-db.ts` | 33.33% | 36.95% | 28% | 33.33% | 测试夹具本身低覆盖（不计业务风险） |
| 汇总（export 目录） | 61.77% | 58.85% | 58.06% | 62.1% | 被 jobs 两文件 0% 拉低 |

注：覆盖率中 `route.test.ts` 实际测的是 `@/app/api/data/export/route`（`/api/data/export`），
**不是** `src/app/api/export/` 下任何路由，计入 87 个通过用例但对本次范围无覆盖贡献，易误读。

## 2. 现有测试清单（8 文件 / 87 用例，全绿）

| 文件 | 用例数 | 覆盖内容 |
|---|---|---|
| `__tests__/route.test.ts` | 4 | ⚠️ 测 `/api/data/export`，与本目录无关（错位文件） |
| `__tests__/sync-real-db.test.ts` | 14 | sync GET/POST 真实 DB、过滤（status/like/in/isNull）、priority 自定义排序、createdAt 倒序、分页、降级空导出（200 不 500）、非法 JSON 400、缺必填 400 |
| `__tests__/async-real-db.test.ts` | 4 | async 提交读真实行数、过滤在提交时生效、DB 异常 degraded 仍 200、缺必填 400 |
| `__tests__/pagination-caps.test.ts` | 16 | `fetchTasks` 分页边界：默认 100/上限 1000、NaN/Infinity/page≤0 回落、越界空页、小数取整 |
| `__tests__/pagination-caps-route.test.ts` | 6 | sync GET 路由层分页上限与非法参数回落 |
| `__tests__/pagination-caps-sync-async.test.ts` | 5 | sync/async 路由不再用 100000 魔数、统一引用 `FETCH_TASKS_MAX_PAGE_SIZE`、小 pageSize 生效 |
| `__tests__/task-repository.test.ts` | 19 | `normalizeFieldName`、`TASK_COLUMN_MAP`、`buildWhereClause`（eq/ne/notIn/like 转义/in 小写化/isNull/未知字段）、`buildOrderByClause`（priority 自定义序/NULL 最后）、`rowToTaskEntity` |
| `jobs/[jobId]/download/__tests__/route.test.ts` | 19 | T644 路径穿越：合法下载 200、不存在 404、`../` 不可达哨兵、symlink 越界不可达、各类编码/尾缀载荷（真实 fs，未 mock） |

做得好的部分（应保留）：download 用真实 fs + 哨兵文件/symlink 验证而非 mock，防假绿；
sync/async 用真实 SQLite（`fake-task-db`）验证 SQL 层过滤/排序/分页真实生效；
分页上限有 T633/T638/T646 三轮回归。

## 3. 未覆盖分支（按文件）

### 3.1 `jobs/route.ts`（GET 列表）— 0% 覆盖，整文件无测试
- 未测：status 白名单过滤（合法五态 / 非法值回落 undefined）、page/pageSize 上限 1000 与 NaN 回落、
  `queryJobs` 成功返回结构、抛错 500。
- 风险：T638 在此文件加的分页收口无任何回归保护；status 参数处理改坏不会被发现。

### 3.2 `jobs/[jobId]/route.ts`（GET 状态 / DELETE 取消）— 0% 覆盖，整文件无测试
- 未测：无 jobId 400、任务不存在 404、状态返回字段（`resultUrl` 仅 completed 时暴露）、
  `cancelJob` 成功/失败、`deleteJob` 兜底删除、两条路径都失败 404、抛错 500。

### 3.3 `sync/route.ts`
- 已测主干。未覆盖（结合覆盖率未覆盖行与用例 grep）：`export()` 返回 `success=false` 的 500 分支、
  GET 的 `fields` 参数与非法 format 回落 csv、POST 的 invalid filters/sort 计数头
  （`invalid-filters:n`/`invalid-sort:n`）、`MAX_EXPORT_ROWS` 截断分支（当前因 fetchTasks 上限 1000 恒不触发，代码注释自认）、
  `X-Export-Degraded`/`X-Export-Reason` 头断言不完整。
- 过滤操作符端到端缺口：测试中仅出现 `notIn` 1 处字符串；`gt/gte/lt/lte/between/startsWith/endsWith/notLike/isNotNull`
  在 `__tests__` 中无端到端用例（repository 层单测亦只覆盖 eq/ne/notIn/like/in/isNull 子集）。
  即 `buildWhereClause` 约半数操作符分支无测试，NULL 三值逻辑（ne/notIn/notLike 含 NULL 行）只测了 ne/notIn。

### 3.4 `async/route.ts`
- 未覆盖：非法 JSON 400（sync 测了、async 没测）、非法 format 400、`submitExportJob` 返回 `success=false` 的 500、
  `selectedFields` 白名单过滤、`callbackUrl` 透传。
- 提交路径只测到“返回 jobId + rowCount”，任务后续真实执行无人验证（见 §4）。

### 3.5 `lib/task-repository.ts`
- 未覆盖：`between/in/notIn` 参数异常（空数组/长度≠2 → ignored）、未知 operator → ignored、
  value 为 null/undefined → ignored、`escapeLike` 对 `\` 的转义、排序 desc 方向、表不存在自建重试成功路径
  （sync-real-db 有“返回空结果不 500”，但未断言重试后 rows 正确）、非表不存在异常 → degraded 的 `reason` 内容。

### 3.6 `download/route.ts`
- 已测穿越防护（强）。未覆盖：空 jobId 400（89 行附近）、`resolveExportFilePath` 返回 null 的纵深分支（50/65 行）、
  `fs.readFile/stat` 二次异常 → 500（147-151）、非 xlsx 扩展名的 mime 分支（现强制 `.xlsx` 后缀，csv/json 分支实际不可达，属死代码或待清理）。

## 4. 异步任务缺口（重点）

### 4.1 【P0】异步 Worker 是模拟实现，提交的任务从不真实执行
`src/lib/export/queue/export-queue.ts` 的 `processExportJob`（注释自认“技术债务：当前使用模拟的导出流程”）：
- 用 5 个 `setTimeout(1000)` 假装 fetching→filtering→exporting→uploading→completed；
- 结果硬编码 `size: 1024*1024`、`filename` 由请求拼装，**从不调用 exporter、不读 `exportJob.request.dataConfig.dataProvider`、不写任何文件**；
- `downloadUrl` 写的是 `/api/exports/${id}/download`（注意是 `exports` 复数，与真实路由 `/api/export/jobs/[jobId]/download` 不一致）。
后果：`POST /api/export/async` 测出的“成功”是假象——任务会在内存/Bull 里变 completed，
但 `/tmp/exports/<jobId>.xlsx` 永远不会产生，用户走 download 必 404。现有 4 个 async 用例全部 mock 掉队列/只测提交瞬间，未测端到端完成→下载链路，所以绿灯掩盖了功能缺失。

### 4.2 【P1】失败/重试语义未在路由层验证
- 队列层（`export-queue.ts`）有 `attempts: 3`、指数退避 5s、`failed` 事件写 `exportJob.error`，且有单测
  （`src/lib/export/queue/__tests__/t650-export-queue.test.ts`，本次运行范围外，未跑）覆盖 failed 事件状态流转——属下层已测。
- 但路由层无任何用例：任务失败后 `GET /jobs/[jobId]` 应返回 `status=failed`（且错误信息是否透出？见 4.4）、
  `submitExportJob` 本身失败时 async 路由 500 分支、队列初始化失败（Redis 不可用）时提交的实际行为，均未测。

### 4.3 【P1】超时只有配置、无强制执行点（async）与无测试
- `exportTimeoutMs: 5min` 只作为 Bull `defaultJobOptions.timeout` 传下去（`export-queue.ts:121`）；
  Bull 老版 `timeout` 实际由 job 级选项控制，默认队列选项未必生效，且 `processExportJob` 的模拟流程 5 秒必完成，超时路径永远走不到。
- 同步路径 `ExportService.export()` 根本没有 `Promise.race`/AbortController 超时包裹，`exportTimeoutMs` 在同步导出中不生效；
  routes 层也未对 `fetchTasks`/导出设置任何 deadline。无任何超时用例。
- `callbackUrl`：async 路由接收并透传到 `ExportRequest`（async/route.ts:195），但全仓搜索显示
  **没有任何消费方**（export-service / export-queue 均不发送回调）——是静默失效的契约，测试也未覆盖。

### 4.4 【P2】失败信息不透出
`jobs/[jobId]/route.ts` 的 GET 响应只有 `status/message/progress/resultUrl/expiresAt`，队列里存的 `exportJob.error`
（如失败原因）没有透出字段（`message` 是静态文案），失败后前端/调用方无法得知原因。无测试、无契约。

### 4.5 【P2】进度是假数据
Worker 每步 `processed = (i+1)*(total/5)`，而 `total` 提交时恒为 0（job 创建时 `progress.total=0` 从未赋值），
进度百分比 20/40/…/100 纯属走步。`GET /jobs/[jobId]` 的 progress 字段不可信，无测试约束。

## 5. 下载鉴权缺口（重点）

### 5.1 【P0】只有“登录态”校验，没有归属（owner）校验 — 水平越权（IDOR）
- 五个路由（sync GET/POST、async POST、jobs GET、jobs/[jobId] GET/DELETE、download GET）
  全部只调 `authMiddleware(request)` 并检查 `status===200`，**丢弃其返回的 userId**（middleware 明明在 200 响应里带了 `userId`，见 `src/middleware/auth.middleware.ts:63`）。
- `ExportJob` / `submitExportJob` 不记录提交者（`ExportRequest.userId` 字段存在但 async 路由从不填）；
  `queryJobs({userId})` 支持按人过滤，但 `jobs/route.ts` 从不传 userId → **任意登录用户可列出全部用户的导出任务**；
  `getJobStatus(jobId)` / `cancelJob` / `deleteJob`（DELETE 还会真删别人的任务）/ download 均无归属判断。
- jobId 是 `export_<毫秒时间戳>_<base36 随机段>`，随机段 `substring(7)` 后长度不定（约 5-7 位 base36，熵低），
  且时间戳毫秒可枚举范围 → IDOR 不是理论风险，是可穷举的。
- download 测试的 mock 直接返 `{userId:'user-1'}` 200，从未测“他人任务 → 403/404”，
  这个缺口在测试里完全不可见。

### 5.2 【P1】鉴权失败路径零覆盖
所有 export 测试都把 `authMiddleware` mock 成恒 200；拒绝分支（401/403 透传）五路由均无用例。
`route.test.ts` 里唯一一条“鉴权检查”测的是隔壁 `/api/data/export`，且断言 `[200,401,403]` 任一通过，属于无效断言。
middleware 本身若回归（例如不再校验），本目录测试不会变红。

### 5.3 【P1】删除/取消无归属、全员可删（见 5.1）
`DELETE /jobs/[jobId]` 先 cancel 再 delete 兜底，幂等删除语义下层已测，但路由层零覆盖且无授权 —— 任意登录用户可取消/删除他人正在跑或已完成的导出（含删文件记录）。

### 5.4 【P2】下载与任务状态脱钩
download 只看 `/tmp/exports/<jobId>.xlsx` 是否存在，不查任务状态/过期时间：
任务 failed/cancelled/已过期但文件残留时仍可下载；任务 completed 但文件未生成（当前模拟实现的常态）时 404 而状态接口却报 completed，契约不一致。无交叉测试。

### 5.5 已做对的（保留）
download 的 jobId 严格正则 `^export_\d+_[0-9a-z]+$` + 危险字符拦截 + `path.resolve`/`realpath` 双重目录逃逸校验 + symlink 校验，
和真实 fs 哨兵测试，这部分是本目录最强的测试，应作为鉴权修复（5.1）时的回归基线。

## 6. 建议优先级（仅报告，未改代码）

| 优先级 | 事项 |
|---|---|
| P0 | 异步 Worker 接真实导出（或先修 `downloadUrl` 路径与文件落盘），补 async 端到端 提交→completed→download 用例；在此之前现有 async 绿灯不代表功能可用 |
| P0 | 下载/状态/取消/列表加 owner 校验：提交时记录 userId（authMiddleware 返回值填入 `ExportRequest.userId`），`queryJobs` 传 userId，download 前校验任务归属；补跨用户 403/404 用例 |
| P1 | 补 `jobs/route.ts` 与 `jobs/[jobId]/route.ts` 路由测试（当前 0%）：分页、status 过滤、404、cancel/delete、500 |
| P1 | 补鉴权拒绝用例：mock authMiddleware 返 401 时五路由均透传拒绝 |
| P1 | 删除或实现 `callbackUrl`（当前静默失效）；超时策略在 service/queue 落一处真实强制（AbortController/Promise.race）并补超时/失败用例 |
| P2 | 操作符矩阵补测 gt/gte/lt/lte/between/startsWith/endsWith/notLike/isNotNull 及 NULL 三值语义；失败原因透出 `error` 字段 |
| P2 | 清理错位文件 `__tests__/route.test.ts`（测隔壁路由，易误读覆盖率）；download 的 csv/json mime 死分支 |

## 7. 复跑命令

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/export
# 覆盖率：
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/export --coverage --coverage.include='src/app/api/export/**'
```

下层队列单测（不在本次运行范围，§4.2 引用自其用例清单，未实跑）：
`src/lib/export/queue/__tests__/t650-export-queue.test.ts`。
