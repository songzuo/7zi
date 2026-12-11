# T646 export sync/async 上限对齐报告

任务：在主仓 `/root/.openclaw/workspace` 对齐 export sync/async 的遗留大上限口径（`maxPageSize:100000` 无截断，与已收口的 1000 口径不一致）。

前置纪律执行：
- 开工先 `git diff HEAD > /tmp/t646-backup-pre.patch`（64092 行，在制品已备份）。
- 未碰 `jobs/[jobId]/download` 相关文件（其改动为工作区既有/并行 T644，非本任务；`git status` 显示 ` M src/app/api/export/jobs/[jobId]/download/route.ts` 与未跟踪 `__tests__/`，本任务未改）。
- 未动 audit 域独立 100000、备份模块、`.env.*`；未 commit/push/reset/clean；未跑全仓 `tsc --noEmit`；串行 edit（未并行改同一文件）。

## 1. 改前 100000 全量清单（export 域）

| # | 位置 | 原值 | 性质 | 调用链 / 实际影响 |
|---|------|------|------|-------------------|
| 1 | `src/app/api/export/sync/route.ts:59`（改前）`const MAX_EXPORT_ROWS = 100000` | 100000 | **保留项**（单次导出总行数兜底） | POST sync 中 `rows.length > MAX_EXPORT_ROWS` 截断（改后 323/328 行）。不是单页 pageSize；`fetchTasks` 已截断单页 ≤1000，故该兜底恒不触发，属防呆硬上限。 |
| 2 | `src/app/api/export/sync/route.ts:77`（改前）`maxPageSize: 100000` | 100000 | **sync 路由配置（本次收口）** | `new ExportService({defaultPageSize:1000, maxPageSize:100000})`；实际取数走 `fetchTasks`（已上限 1000），该配置此前仅声明。 |
| 3 | `src/app/api/export/async/route.ts:77`（改前）`maxPageSize: 100000` | 100000 | **async 路由配置（本次收口）** | 同上：`new ExportService({defaultPageSize:1000, maxPageSize:100000, enableQueue:true})`；提交任务时先 `fetchTasks` 取行再 `submitExportJob`，上限实际由仓储层决定。 |
| 4 | `src/lib/export/service/export-service.ts:157`（改前）`DEFAULT_CONFIG.maxPageSize: 100000` | 100000 | **服务层默认配置（本次收口）** | `ExportService` 默认配置；`jobs/route.ts` 与 `jobs/[jobId]/route.ts` 的构造未显式传 `maxPageSize`，走此默认。 |
| 5 | `src/app/api/export/lib/task-repository.ts:388,415` | 注释提及 100000 | 历史注释（非代码） | T633 已将 `fetchTasks` 上限收口 `FETCH_TASKS_MAX_PAGE_SIZE=1000`（392 行），并补 NaN/非有限守卫（T638）。保留注释。 |
| 6 | `src/lib/export/utils/filter-parser.ts:222` | 注释提及 100000 | 历史注释（非代码） | T640 已收口其 `paginate` 上限 100000→1000。保留注释（工作区既有改动，本任务未动该文件）。 |
| 7 | 测试中 `pageSize=100000` 用例 | — | 断言旧口径被截断（正确，无需改断言） | `pagination-caps.test.ts` / `pagination-caps-route.test.ts` 均断言截断到 1000，改前改后行为一致，本任务未改这些既有测试。 |

调用链核查（关键发现）：改前 `ExportService.fetchData()` 的分页分支为
`const pageSize = pagination?.pageSize || this.config.defaultPageSize`，
**`config.maxPageSize` 声明后从未被使用**——即路由/默认配置里的 100000 是「声明式口径漂移」，真实单页上限一直由仓储层 `fetchTasks` 的 1000 决定。全仓 `dataProviderPaginated` 无调用方（grep 仅命中定义处），sync/async 均走 `dataProvider: async () => rows`（已分页行）。

不在本次范围（按任务要求未动）：
- audit 域独立 100000：`src/lib/audit-log/analytics-service.ts`（多处 `pageSize: 100000`）、`src/lib/audit-log/export-service.ts:47`、`src/app/api/audit/export/route.ts:90-92`（`maxRecords > 100000` 校验）——独立域，保持原样。
- 备份模块：未触碰。

## 2. 保留项与理由

1. **`sync` 的 `MAX_EXPORT_ROWS = 100000` 保留**（`src/app/api/export/sync/route.ts:64`）：它是单次导出总行数兜底，不是单页 pageSize。当前经 `fetchTasks` 单页恒 ≤1000 故恒不触发；保留意义为将来上层若改走不分页数据源时，仍有一道防超大/无限导出的硬上限。已在代码注释中写明该区分（61-63 行）。
2. **历史注释保留**：task-repository / filter-parser 中对 100000 的提及是变更史说明，非生效值。
3. **`defaultPageSize: 1000` 语义保留**：sync/async 路由的服务默认页大小本就是 1000（与本次上限同值），改为引用常量后值不变；仓储层 `fetchTasks` 缺省仍为 100（默认分页行为不变）。

全量依赖截断风险：未发现「必须一次取回 >1000 行」的真实全量依赖。sync GET、sync POST、async POST 均经 `fetchTasks`，改前实际就已被 1000 截断（T633/T638 已收口并有测试）；本次只是消除声明层漂移并让服务层分页分支真正执行上限，不改变端到端取数行数。因此不涉及「强行截断全量」的情形，无需停工保留。

## 3. 改动文件 / 行号（仅 3 个源文件 + 2 个新增测试文件）

### 3.1 `src/lib/export/service/export-service.ts`
- 新增同层常量并导出（158-159 行）：
  ```ts
  export const EXPORT_DEFAULT_PAGE_SIZE = 1000
  export const EXPORT_MAX_PAGE_SIZE = 1000
  ```
  理由：`lib` 层不可反向依赖 `app/api/export/lib/task-repository` 的 `FETCH_TASKS_MAX_PAGE_SIZE`（分层倒置），故在服务同层定义同值常量供上层复用，注释注明与 `FETCH_TASKS_MAX_PAGE_SIZE=1000`、`EXPORT_MAX_ROWS=1000`、`FilterParser` 上限 1000 同族。
- `DEFAULT_CONFIG`（165-166 行）：`defaultPageSize` / `maxPageSize` 改引用上述常量（原硬编码 1000 / 100000）。
- `fetchData()` 分页分支（约 428-448 行）：由直接透传 `pagination?.pageSize || default` 改为实际执行上限，并补齐守卫（该分支此前无守卫）：
  - `page`：非有限（NaN/±Infinity）或 ≤0 回落 1，小数向下取整；
  - `pageSize`：非有限回落配置默认值（配置本身亦做有限/≥1 规整，缺失时回落 `EXPORT_DEFAULT_PAGE_SIZE`），再截断到 `[1, maxPageSize]`（`config.maxPageSize` 非有限时回落 `EXPORT_MAX_PAGE_SIZE`）。
  - 与仓储层 T638 守卫同口径；缺省（无 pagination）仍走默认 1000，行为不变。

### 3.2 `src/app/api/export/sync/route.ts`
- import 增加 `FETCH_TASKS_MAX_PAGE_SIZE`（15 行）。
- `MAX_EXPORT_ROWS` 上方加保留理由注释（58-64 行），值不变。
- `getExportService()`（83-84 行）：`defaultPageSize` / `maxPageSize` 由 `1000 / 100000` 改为 `FETCH_TASKS_MAX_PAGE_SIZE`（复用仓储层既有常量，不新造魔数）。

### 3.3 `src/app/api/export/async/route.ts`
- import 增加 `FETCH_TASKS_MAX_PAGE_SIZE`（15 行）。
- `getExportService()`（79-80 行）：`defaultPageSize` / `maxPageSize` 同步改为 `FETCH_TASKS_MAX_PAGE_SIZE`。

### 3.4 新增回归测试（2 文件，13 个用例）
- `src/lib/export/service/__tests__/export-service-pagination-caps.test.ts`（8 用例）：常量口径、缺省走默认 1000、100000/1001 截断到 1000、合法小 pageSize 透传、显式小 maxPageSize 从其配置、NaN/Infinity/≤0 守卫。走真实 `ExportService.export()`，仅以 spy 记录 `dataProviderPaginated` 的 `(page, pageSize)`。
- `src/app/api/export/__tests__/pagination-caps-sync-async.test.ts`（5 用例）：真实内存库端到端——sync GET `pageSize=100000`→1000 行；async POST `pageSize=100000`→`rowCount=1000`、小 pageSize=3→3 行、缺省→100 行；并断言两路由源码无 `maxPageSize: 100000` 魔数且引用 `FETCH_TASKS_MAX_PAGE_SIZE`（防再漂移）。

既有测试断言：无断言旧 100000 全量行为的用例需要修改（既有 T638 用例均断言截断到 1000），故未改动任何既有测试断言。

## 4. NaN / 非有限值守卫核查结论
- 仓储层 `fetchTasks`：T638 已在位（pageSize 非有限回落默认 100、page 非有限回落第 1 页）——未重复改。
- `FilterParser.paginate`：T640 已在位（非有限回落默认 20、上限 1000）——未重复改（工作区既有改动）。
- `jobs/route.ts` GET 分页：T638 已在位——未改。
- 缺失点（本次补）：`ExportService.fetchData()` 分页分支。sync/async 路由层对 query/body 的 `>0 才透传` 清洗保持不变；服务层新守卫兜住直接调用 `ExportService` 且传 NaN/Infinity 分页的路径。

## 5. 验证（改前 / 改后）

改前基线（6 文件：pagination-caps、pagination-caps-route、route、task-repository、sync-real-db、async-real-db）：
- Test Files 6 passed，Tests **63 passed**。

改后新增测试单独跑（2 文件）：Tests **13 passed**。

改后聚焦全量复跑（export 域 + 服务层 + lib export 两套）：先含 `filter-parser.test.ts` 时 11 文件 **248 passed / 4 failed**；失败 4 个全在 `src/lib/export/utils/__tests__/filter-parser.test.ts` 的 `applyFilters` 组合（AND/OR）用例——该文件及 `applyFilters` 实现本任务未触碰（其 `paginate` 上限收口为工作区既有 T640 在制品），失败与本次三文件改动无调用关系，属既有在制品问题（见下「遗留观察」）。剔除该文件后复跑：

- 命令：`npx vitest run src/app/api/export/__tests__/ src/lib/export/service/__tests__/export-service-pagination-caps.test.ts src/lib/export/__tests__/export.test.ts src/lib/export/__tests__/export-edge-cases.test.ts`
- 结果：Test Files **10 passed**，Tests **203 passed**（改前基线 63 + 新增 13 + lib export 既有 127）。

`git diff --check`（三触碰文件）：干净（exit 0）。

剩余 100000 扫描（export 域非测试代码）：仅剩 `MAX_EXPORT_ROWS`（保留项）与各处历史注释，无生效的单页上限魔数。

## 6. 遗留观察（非本任务范围，未动）
`src/lib/export/utils/__tests__/filter-parser.test.ts` 有 4 个 `applyFilters` 组合用例当前失败（OR/AND 求值顺序相关）。该文件与实现均非本任务触碰范围（实现侧为工作区既有 T640 在制品），未在本任务内修复，建议由对应任务处理。
