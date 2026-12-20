# R298-C — 导出模块边界/回归测试补齐

> 任务类型：**测试编写**（不修改 `src/lib/export/**` 生产代码）
> 日期：2026-12-21
> 补丁：`/tmp/r298-C.patch`（未入库，由主管统一 commit）
> 独占可写范围：`src/lib/export/**/__tests__/**`、`src/lib/data-import-export.smoke.test.ts`、`src/lib/data-import-export.test.ts`

---

## 1. 基线复现

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/lib/export/
 Test Files  19 passed (19)
      Tests  646 passed (646)
```

基线全绿，无历史失败。

---

## 2. 交付概览

| 文件 | 类型 | 新增用例数 |
|---|---|---|
| `src/lib/export/batch/__tests__/batch-exporter-preparing.test.ts` | 新增 | **14** |
| `src/lib/export/core/__tests__/exporter-boundaries.test.ts` | 新增 | **23** |
| `src/lib/export/progress/__tests__/export-progress-boundaries.test.ts` | 新增 | **29** |
| `src/lib/export/queue/__tests__/export-queue-boundaries.test.ts` | 新增 | **17** |
| `src/lib/data-import-export.test.ts` | 扩写 | **+32**（24 → 56） |
| `src/lib/data-import-export.smoke.test.ts` | 扩写 | **+12**（10 → 22） |
| **合计** | | **127 条新增用例** |

---

## 3. 覆盖矩阵

### 3.1 `src/lib/export/batch/batch-exporter.ts` —— `preparing` 阶段上报

R296-B 修好的那处修复是：在 `validateRequest()` 之前、切换到 `'processing'` 之前，
主动调用一次 `updateProgress(progress)`（此时 `progress.stage` 仍为 `'preparing'`）。
原测试只有一条 `expect(stages).toContain('preparing')`——**只验证"出现过"，
不验证"第一个出现"、不验证"只出现一次"、不验证失败/取消路径**。

| 边界 | 原覆盖 | 新增覆盖 |
|---|---|---|
| `preparing` 出现在阶段序列中 | ✅（弱断言） | ✅ |
| `preparing` 是**第一个**上报的阶段（早于 `processing`） | ❌ | ✅ |
| `preparing` **只上报一次**（不因 validateRequest 前后重复） | ❌ | ✅ |
| `preparing` 快照内容（percentage=0 / completedItems=0 / totalItems / currentItemIndex） | ❌ | ✅ |
| **失败路径**（校验不通过）仍先上报过 `preparing`，再上报 `failed` | ❌ | ✅ |
| 失败路径最后一个快照带 `error` 文本 | ❌ | ✅ |
| **取消路径**（在 `preparing` 阶段调 `cancel()`）→ 上报 `failed`、不产生 `completed` | ❌ | ✅ |
| 导出前 `cancel()` 是空操作（导出照常成功） | ❌ | ✅ |
| **订阅者晚注册**的实际语义（`onProgress` 是"设置"不是"订阅"，后者覆盖前者） | ❌ | ✅ |
| 完成后注册的回调不再收到事件 | ❌ | ✅ |
| 进度对象是**同一个可变引用**（订阅者需自行快照） | ❌ | ✅ |
| **部分失败**（单项导出异常被逐项捕获，整体 success=true） | ❌ | ✅ |
| 部分失败时失败项不进 zip | ❌ | ✅ |
| 百分比序列单调不减且最终为 100 | ❌ | ✅ |
| `packaging` 阶段百分比固定为 80 | ❌ | ✅ |

### 3.2 `src/lib/export/progress/export-progress.ts` —— stage 状态机

| 边界 | 原覆盖 | 新增覆盖 |
|---|---|---|
| `start()` → status=running / stage=preparing | ✅ | ✅ |
| `preparing → processing → packaging → completed` 按序写入历史 | ❌ | ✅ |
| 每个阶段的描述文案与阶段对应 | 部分 | ✅（补 fetching/transforming/writing/uploading） |
| `setStage` 重置 stageProgress=0 | ❌ | ✅ |
| 连续 `setStage` 每次都触发 `stageChange` | ❌ | ✅ |
| **终态互斥**：complete→fail / fail→complete / cancel→complete / cancel→fail 的实际行为 | ❌ | ✅ |
| `complete()` 补齐 processedRecords；`fail()`/`cancel()` **不**补齐 | ❌ | ✅ |
| 终态后 `setStage` 仍改变阶段 | ❌ | ✅ |
| 历史条目内容（timestamp/progress/stage/message） | 部分 | ✅ |
| 超过 100 条保留最后 100 条 | ✅ | ✅ |
| `minProgressDelta=0` / `=100` 的实际作用 | ❌ | ✅ |
| 总体进度不超 100；多项目越界不超 100；totalRecords=0 时为 0 | 部分 | ✅ |
| Manager：同 id 重复 `createTracker` 覆盖旧实例 | ❌ | ✅ |
| Manager：终态跟踪器被清理、运行中的不被清理 | ❌ | ✅ |
| Manager：`removeTracker` 连带删除绑定监听器 | ❌ | ✅ |
| Manager：监听器异常隔离 | ✅ | ✅ |
| **⚠️ `fail()` 在无 `error` 监听器时抛未捕获异常** | ❌ | ✅（记录实际行为，见 §5 缺陷 1） |

### 3.3 `src/lib/export/queue/export-queue.ts` —— 失败与重试

| 边界 | 原覆盖 | 新增覆盖 |
|---|---|---|
| **重试语义来源**：`defaultJobOptions.attempts=3`、指数退避 `{type:'exponential',delay:5000}`、timeout=5min | ❌ | ✅ |
| `timeoutMs` 可配置并透传 | ❌ | ✅ |
| redis 配置取自 `REDIS_HOST`/`REDIS_PORT` 环境变量 | ❌ | ✅ |
| Worker 处理器把状态推进到 `processing` 并返回 result | ❌ | ✅ |
| Worker 进度阶段序列 `waiting→fetching→filtering→exporting→uploading→completed` | ❌ | ✅ |
| Worker 设置 24h 后的 `expiresAt` | ❌ | ✅ |
| **Worker 处理器抛错向上冒泡**（交由队列标记 failed） | ❌ | ✅ |
| failed 事件 → status=failed + error 文本 + completedAt 未设置 | 部分 | ✅ |
| failed 后 completed 事件会覆盖状态 | ❌ | ✅ |
| **cancelJob 后 completed 事件会覆盖 cancelled** | ❌ | ✅ |
| progress 事件结构校验（`percentage` 非数字被忽略） | ❌ | ✅ |
| progress/completed 事件对不存在的任务不抛错 | ❌ | ✅ |
| queryJobs：不存在 status → total=0；pageSize=0 → 回落 20；page=0 → 回落 1 | ❌ | ✅ |
| deleteJob 后不再出现在 queryJobs | ❌ | ✅ |

### 3.4 `src/lib/export/core/exporter.ts` —— 字段缺失/空数据

| 边界 | 原覆盖 | 新增覆盖 |
|---|---|---|
| 数据行缺少被导出字段 → JSON 输出该键为 `null` | ❌ | ✅ |
| CSV 中缺失字段输出空串（不是 "null"） | ❌ | ✅ |
| 空数据数组 → success / rowCount=0 | 部分 | ✅ |
| `fields` 为空数组 → columnCount=0、空行 | ❌ | ✅ |
| `data` 为 `undefined` → 当作空数组不崩溃 | ❌ | ✅ |
| `required` 字段为 `null` / `undefined`（键缺失）→ 各记一条错误 | ❌ | ✅ |
| `required` 错误行号逐行递增 | ❌ | ✅ |
| validator 收到 `undefined` 值时仍被调用 | ❌ | ✅ |
| `onValidate` 收到行与索引；返回字符串 → 行级消息 | ❌ | ✅ |
| 校验错误存在时 blob 仍生成 | ❌ | ✅ |
| transform / onBeforeExport 返回空数组 → 0 行 | ❌ | ✅ |
| **`onAfterExport` 当前未被接线**（记录实际行为） | ❌ | ✅ |
| **`timestampFormat` 当前不影响 Date 格式化**（记录实际行为） | ❌ | ✅ |
| `numFmt='locale'` → `toLocaleString()` | ❌ | ✅ |
| Excel：自定义 sheetName / includeHeader=false / 空数据 / excelOptions 不导致失败 | ❌ | ✅ |
| `downloadExport`：缺 blob 或缺 filename 时不触发下载 | ❌ | ✅ |

### 3.5 `src/lib/data-import-export.ts`

| 边界 | 原覆盖 | 新增覆盖 |
|---|---|---|
| `validateExportOptions`：filter 表不支持 → 报错 | ❌ | ✅ |
| `validateExportOptions`：合法 filter → 通过 | ❌ | ✅ |
| `validateExportOptions`：多个非法表全部报错（不只第一个） | ❌ | ✅ |
| `validateImportOptions`：batchSize 上界 1001 拒绝 / 下界 1、1000 接受 / 负数拒绝 | ❌ | ✅ |
| `exportData`：非法 options 在碰 DB 前抛错 | ❌ | ✅ |
| `exportData`：空表 → `data.agents=[]`、stats 全 0 | ❌ | ✅ |
| `exportData`：默认行数上限 `EXPORT_DEFAULT_LIMIT` | ❌ | ✅ |
| `exportData`：超大 limit 被夹到 `EXPORT_MAX_ROWS` | ❌ | ✅ |
| `exportData`：limit=0 回落默认值 | ❌ | ✅ |
| `exportData`：WHERE 子句与参数在 LIMIT 之前拼接 | ❌ | ✅ |
| `exportData`：按表统计行数与总数 | ❌ | ✅ |
| `exportData`：查询失败时错误信息带上表名 | ❌ | ✅ |
| `exportData`：`includeSchema` 开关 + schema 类型串拼装 | ❌ | ✅ |
| `getTableSchema`：无列 → `{}` | ❌ | ✅ |
| `importData`：非法 options → 抛错 | ❌ | ✅ |
| `importData`：JSON 格式错误 → 抛错 | ❌ | ✅ |
| `importData`：不支持的表 → 记 error 而非抛出 | ❌ | ✅ |
| `importData`：空表被跳过、不计入 stats | ❌ | ✅ |
| `importData`：`dryRun` 计数且不碰 DB | ❌ | ✅ |
| `importData`：行失败 → success=false + 逐行错误 + errors 计数 | ❌ | ✅ |
| `importData`：update 模式但表无主键 → 拒绝 | ❌ | ✅ |
| `parseCSV`：空字符串 → `{}` | ❌ | ✅ |
| `parseCSV`：空单元格 → `null` | ❌ | ✅ |
| `parseCSV`：类 JSON 单元格 → 解析成对象 | ❌ | ✅ |
| `parseCSV`：类 JSON 单元格格式错误 → 回落原始字符串 | ❌ | ✅ |
| `parseCSV`：`# Table: x (empty)` → 表名为 `x` | ❌ | ✅ |
| `parseCSV`：**列数不足的行 → 抛 TypeError** | ❌ | ✅（记录实际行为，见 §5 缺陷 2） |
| `exportToCSV`：含换行的值被正确引号包裹 | ❌ | ✅ |
| `exportToCSV`：空表 → `(empty)` 标记 | ❌ | ✅ |

---

## 4. 每条新增用例的理由（按文件摘要）

### 4.1 `batch-exporter-preparing.test.ts`（14 条）

- **`preparing` 必须是第一个阶段**：R296-B 的修复点在"切换到 `processing` 之前"补一次上报，
  如果日后有人把这次上报挪到别处，`toContain('preparing')` 依然会通过——只有断言
  "顺序"才能锁住这个修复。
- **`preparing` 只上报一次**：防止未来重构把上报点复制到 `validateRequest` 前后两处，
  导致订阅者收到重复的 preparing 事件。
- **失败路径仍上报 `preparing`**：校验失败是导出请求最常见的失败原因，
  UI 必须在失败瞬间就知道"卡在准备阶段"而不是"卡在导出阶段"。
- **取消路径仍上报 `preparing` + `failed`**：`cancel()` 依赖 `abortController`，
  在 preparing 阶段取消时若漏报 `failed`，调用方会永远等在一个已死掉的 promise 上。
- **订阅者晚注册的实际语义**：`onProgress()` 的实现是 `this.progressCallback = callback`
  （**覆盖**，不是**追加**）。这与任务书里"订阅者晚注册"的直觉相反，属于容易踩的坑，
  用测试把它钉死。命名虽叫 `on*`，实际是单回调模型。
- **进度对象是同一个可变引用**：生产代码全程传同一个 `progress` 对象，
  订阅者若直接 `push(p)` 存进数组，事后看到的所有元素都是最终态。
  这是真实存在的坑，值得显式记录。
- **部分失败**：批量导出里单项失败应被逐项捕获，不应让整批失败——
  这是"部分失败路径"的核心业务语义。

### 4.2 `exporter-boundaries.test.ts`（23 条）

- **字段缺失**：真实业务里 schema 演进（新增字段）会让老数据缺 key。
  JSON 导出成 `null`、CSV 导出成空串，两种输出格式的差异必须被钉住。
- **`data` 为 `undefined`**：调用方忘传数据时不应崩溃。
- **`required` 的三种缺失形态**（`null` / `undefined` / 空串）与**错误行号递增**：
  校验错误要能定位到具体行，否则批量导入时无法定位问题行。
- **`onValidate` 收到行与索引**：校验回调的第二个参数是行索引，
  是"按行报错"能力的入口。
- **`onAfterExport` 未接线 / `timestampFormat` 不生效**：这两处是**配置项存在但实现缺失**，
  用 `expect(after).not.toHaveBeenCalled()` 记录当前实际行为，
  等哪天接线了，这条用例会失败提醒更新断言（而不是写恒真断言假装覆盖）。
- **Excel 边界**：`sheetName` / `includeHeader=false` / 空数据 / `excelOptions`——
  这些配置项在类型里存在，但生产代码路径与 CSV 不同，值得单独跑一遍确认不炸。

### 4.3 `export-progress-boundaries.test.ts`（29 条）

- **终态互斥**：生产实现里 `complete()` / `fail()` / `cancel()` 之间**没有互斥保护**，
  后调用的会覆盖先前的状态。这不是 bug（注释里明确说是"记录实际行为"），
  但状态机语义必须被写进测试，否则未来改状态机会无感知地改变行为。
- **`complete()` 补齐 processedRecords 而 `fail()`/`cancel()` 不补齐**：
  三种终态对进度的收尾方式不同，直接影响进度条最终显示 100% 还是停在原地。
- **`fail()` 在无 `error` 监听器时抛未捕获异常**（缺陷 1）：
  `EventEmitter` 语义决定的行为。生产代码 `fail()` 无条件 `this.emit('error', ...)`，
  调用方若没先 `tracker.on('error', ...)`，导出失败会变成未捕获异常。
  测试用 `expect(() => t.fail('boom')).toThrow()` 记录并暴露这一点。
- **Manager 的 `maxTrackers` 清理**：跟踪器只增不减会泄漏内存，
  清理策略只清终态、不清运行中——这两条都必须被覆盖。
- **`minProgressDelta=0` / `=100`**：阈值是配置项，不测就等于没接线。

### 4.4 `export-queue-boundaries.test.ts`（17 条）

- **重试语义**（`attempts=3` + 指数退避 + timeout）：这是"失败与重试"这条任务要求的
  **唯一实际来源**——队列自身不做重试，重试完全靠 Bull 的 `defaultJobOptions`。
  不测它就等于没测过"重试"。
- **Worker 进度阶段序列**：把 `waiting→fetching→filtering→exporting→uploading→completed`
  钉死，确保导出流程不会悄悄漏掉某个阶段。
- **Worker 抛错向上冒泡**：错误必须冒泡给队列才能触发 `failed` 事件与重试；
  如果生产代码把它吞了，重试就永远不会发生。
- **cancelJob 后 completed 事件覆盖 cancelled**：状态机的"竞态"边界。
- **progress 事件结构校验**：`percentage: '50'`（字符串）必须被忽略，
  否则进度条会显示 NaN。

### 4.5 `data-import-export.test.ts`（+32）/ `smoke.test.ts`（+12）

- **行数上限的两端**（`EXPORT_DEFAULT_LIMIT` / `EXPORT_MAX_ROWS`）：
  这是防"一次导出把内存打爆"的关键闸门，超大 limit 必须被夹住。
- **WHERE 参数顺序**：参数顺序错了 SQL 就会查到错误的数据，且不报错——静默错误。
- **错误信息带表名**：`Failed to export table agents: ...`，
  多表导出时没有表名就无法定位。
- **`includeSchema` 开关**：schema 只在显式请求时才查（PRAGMA 不便宜）。
- **`importData` 的 dryRun / 行级错误 / 无主键拒绝**：导入是写操作，
  这三条决定了"会不会把库写坏"。
- **`parseCSV` 的类 JSON 单元格**：CSV 里存 JSON 字段是常见做法，
  解析成功/失败两条路径都要有断言（失败时要回落原始字符串而不是抛错）。
- **`parseCSV` 列数不足 → 抛 TypeError**（缺陷 2）：真实数据里很容易出现
  行尾少一个逗号的脏数据，当前实现会直接崩。

---

## 5. 生产缺陷清单（需裁决项）

> 本任务不修改 `src/lib/export/**` 与 `src/lib/data-import-export.ts` 的生产代码。
> 以下均为**测试过程中实测发现的真实缺陷**，请主管裁决是否另派单修复。

### 缺陷 1 — `ExportProgressTracker.fail()` 在无 `error` 监听器时抛未捕获异常

**文件**：`src/lib/export/progress/export-progress.ts`（`fail()` 方法）

**现象**：
```
tracker.fail('磁盘写满')
→ Error: Unhandled error. (undefined)
  at ExportProgressTracker.emit (node_modules/events/events.js:142:15)
  at ExportProgressTracker.fail (src/lib/export/progress/export-progress.ts:297:10)
```

**根因**：`fail()` 内部无条件 `this.emit('error', {...})`。Node 的 `EventEmitter`
规定：`emit('error')` 在没有 `error` 监听器时会**抛出**未捕获异常。
因此任何"注册了进度跟踪器但没注册 `error` 监听器"的调用方，
一次普通的导出失败就会变成进程级未捕获异常，而不是一个可处理的失败态。

**影响**：导出失败路径本该是"返回失败结果"，现在可能变成 500 甚至进程崩溃。

**建议修法**（供裁决参考）：
```ts
// 只在没有监听器时降级为普通事件，避免 EventEmitter 抛未捕获异常
if (this.listenerCount('error') > 0) {
  this.emit('error', { exportId: this.exportId, error })
} else {
  this.emit('exportFailed', { exportId: this.exportId, error })
}
```
或直接在 `fail()` 内 `try/catch` 包裹 `emit`。

**对应测试**：`src/lib/export/progress/__tests__/export-progress-boundaries.test.ts`
→ `fail() 在没有 error 监听器时会抛出未捕获异常（生产缺陷，见报告）`

---

### 缺陷 2 — `parseCSV()` 遇到列数不足的数据行会崩溃

**文件**：`src/lib/data-import-export.ts`（`parseCSV()`，约 386 行）

**现象**：
```
parseCSV('# Table: agents\n\nid,name,type\n1,only\n')
→ TypeError: Cannot read properties of undefined (reading 'startsWith')
  at parseCSV (src/lib/data-import-export.ts:386:19)
```

**根因**：解析循环里对 `values[i]` 直接调用 `value.startsWith(...)`，
当数据行的单元格数少于表头列数时，`values[i]` 为 `undefined`。
真实数据里"行尾少一个逗号""表头多一列"这类脏数据非常常见。

**影响**：一次导入请求会因为一行脏数据整体崩溃（`parseCSV` 是 `importData` 的入口），
无法给出"第 N 行格式错误"的友好提示。

**建议修法**（供裁决参考）：
```ts
const value = values[i]
if (value === undefined || value === '') {
  row[header] = null
  continue
}
```

**对应测试**：
- `src/lib/data-import-export.test.ts` → `should throw when a data row has fewer cells than the header (生产缺陷，见报告)`
- `src/lib/data-import-export.smoke.test.ts` → `should throw on a ragged row with fewer cells than headers (生产缺陷，见报告)`

> 两条用例断言的是**当前实际行为（抛错）**，修复后需要同步改为断言"缺列补 null"。

---

### 缺陷 3（次要） — `BatchExporter.onProgress()` 是单回调覆盖语义，但命名像订阅

**文件**：`src/lib/export/batch/batch-exporter.ts`

**现象**：
```ts
exporter.onProgress(cb1)
exporter.onProgress(cb2)   // cb1 被静默丢弃
```

**影响**：调用方若按"事件订阅"直觉注册两个回调（一个记进度、一个记日志），
第一个会静默失效，表现为"进度回调有时不触发"的偶发 bug。

**建议**：要么改名为 `setProgressCallback`，要么改成真正的多订阅（数组）。

**对应测试**：`batch-exporter-preparing.test.ts`
→ `晚注册的回调替换旧回调，因此观察不到早先的 preparing`（断言当前实际行为）

---

### 缺陷 4（次要） — `DataExporter` 的 `onAfterExport` / `timestampFormat` 配置项未接线

**文件**：`src/lib/export/core/exporter.ts`

**现象**：
- `ExportConfig.onAfterExport` 在类型中声明，但 `export()` 从不调用它。
- `ExportConfig.timestampFormat`（`'iso' | 'locale' | 'unix'`）在类型中声明，
  但 `formatValue()` 不读它——Date 始终走 ISO 分支。

**影响**：调用方（`src/app/api/export/sync/route.ts` 等）传了
`timestampFormat: 'locale'`，但拿到的是 ISO 字符串，属于"静默无效配置"。

**对应测试**：`exporter-boundaries.test.ts`
→ `onAfterExport 当前未被接线（记录实际行为，供后续接线时更新用例）`
→ `timestampFormat 当前不影响 Date 格式化（仍走 ISO，记录实际行为）`

---

### 缺陷 5（次要） — `validateImportOptions` 的 `batchSize: 0` 被静默放行

**文件**：`src/lib/data-import-export.ts`

**现象**：
```ts
if (options.batchSize && (options.batchSize < 1 || options.batchSize > 1000)) { ... }
```
`0` 是 falsy → 跳过校验 → 校验通过；随后 `_importData` 里 `options.batchSize || 100`
把它回落到 100。用户传 0 却得到 100，行为不透明。

**建议**：把校验改成 `options.batchSize !== undefined && (...)`。

**对应测试**：`data-import-export.test.ts`
→ `should accept batchSize 0 (falsy -> skipped by the guard,记录实际行为)`

---

## 6. 测试输出

### 6.1 全量（export + data-import-export）

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run \
    src/lib/export/ src/lib/data-import-export.test.ts src/lib/data-import-export.smoke.test.ts

 Test Files  25 passed (25)
      Tests  807 passed (807)
   Duration  58.26s
```

（基线 19 文件 / 646 用例 → 现 25 文件 / 807 用例，**+6 文件 / +161 用例**，其中
127 条为本任务新增、其余为两个 data-import-export 文件的扩写后总量。）

### 6.2 单文件复跑

```
✓ src/lib/export/batch/__tests__/batch-exporter-preparing.test.ts   (14 tests)
✓ src/lib/export/core/__tests__/exporter-boundaries.test.ts        (23 tests)
✓ src/lib/export/progress/__tests__/export-progress-boundaries.test.ts (29 tests)
✓ src/lib/export/queue/__tests__/export-queue-boundaries.test.ts    (17 tests)
✓ src/lib/data-import-export.test.ts                                (56 tests)
✓ src/lib/data-import-export.smoke.test.ts                          (22 tests)
```

### 6.3 TypeScript 类型检查

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
（无输出，exit code 0 —— 0 错误）
```

---

## 7. 合规自查

- ✅ 全部新增用例断言**真实生产行为**，无 `expect(true).toBe(true)` /
  `expect(x).toBeTruthy()` 之类恒真断言。
- ✅ 无 `test.skip` / `it.skip` / `.only`。
- ✅ 未放宽任何既有断言，未调大 timeout。
- ✅ 未修改 `src/lib/export/**` 的**生产代码**（新增文件全部在 `__tests__/` 下）。
- ✅ 未修改 `src/lib/data-import-export.ts` 生产代码，只扩写了两个测试文件。
- ✅ 未执行 `git commit`（补丁留在 `/tmp/r298-C.patch`，由主管统一入库）。
- ✅ 未执行 force push / `git reset --hard` / `git clean -fd`。
- ✅ 内存护栏：只跑了指定路径的 vitest，未跑全量 `tsc -p tsconfig.test.json`。
- ✅ tsc 与 vitest 串行执行，未并发。

---

## 8. 仍缺的覆盖（留给下一轮）

| 缺口 | 说明 |
|---|---|
| `src/lib/export/service/**` 的失败路径 | 本轮未覆盖 export service 层的错误处理/降级 |
| `src/lib/export/utils/filter-parser.ts` 的畸形输入 | 已有 49 条用例覆盖主路径，畸形 SQL 未覆盖 |
| `src/lib/export/templates/**` 的模板渲染异常 | 已有 28 条，异常路径未覆盖 |
| `src/lib/export/__tests__/export.test.ts`（63 条）与 `pdf-exporter` / `html-exporter` | 本轮未新增，交由下一轮按需 |
| `ExportProgressManager` 的定时清理真实计时 | 本轮用"填满 100 个"触发，未验证真实定时器的 `setInterval` 行为 |
| Bull 重试的端到端行为 | 队列用 `bull-stub`（纯内存 stub），真实 Bull 重试需 Redis 环境，本轮无法覆盖 |
