# T1725 代码优化审计报告（2026-12-13）

> 任务：只读分析 + 安全小优化。未提交 git（无 commit/push）。
> 审计日期：2026-12-13（Asia/Shanghai）

## 1. 审计范围

开始时 `git status --short` 确认在制品/禁区（全程未触碰）：

- `M AGENTS.md`、`M src/app/globals.css`
- `M src/app/api/v2/permissions/**`（含 `roles/[roleId]/route.ts` 与其测试）
- 未跟踪 `__tests__` 目录多处（前端组件、permissions roles、workflow executors 等）

审计模块（`git diff` 均为空、`src/lib/` 下非 permissions/workflow executors 的孤立小模块）：

| 文件 | 行数 | 说明 |
|---|---:|---|
| `src/lib/date.ts` | 92 | 时间格式化，被 5 个生产组件 + 测试引用 |
| `src/lib/number-i18n.ts` | 120 | 数字/货币/百分比 locale 格式化 |
| `src/lib/url-query-params.ts` | 219 | URL 查询串安全解析/构建（纯函数） |
| `src/lib/timing.ts` | 617 | User Timing API 工具 + Hooks |
| `src/lib/common.ts` | 83 | 共享小工具（`getTimeThreshold`/`parseJSON`/`formatDuration`） |
| `src/lib/utils/format.ts` | 70 | 无-locale 基础格式化（对照组，已有 R170-A 注释说明不合并） |

另只读扫了 `scripts/*.mjs`（含 1801 行的 `generate-openapi-paths.mjs`），未修改脚本。

方法：导出符号生产引用计数（排除自身文件与测试）、eslint、tsc、相关 vitest 套件、长函数粗测（`function` 起止行）。

## 2. 发现的问题（按严重度排序）

### P1（行为/一致性风险，建议单独立项，本次不改）

1. **`formatTimeAgo` 阈值两套测试互相矛盾（既有不一致，非本次引入）**
   - `src/lib/date.test.ts` + `date-boundaries.test.ts` 锁定：`<120` 分钟显示分钟、`≤24` 小时显示小时、`≤7` 天显示天（如 60 分钟前→`60分钟前`、24 小时前→`24小时前`）。
   - `src/test/lib/date.test.ts` / `src/test/lib/date.boundary.test.ts` 期望：1 小时前→`1小时前`、1 天前→`1天前`。
   - 两者不可能同时为真。已用 `git stash push -- <本次4文件>` 回退后复跑证实：回退状态同样 6 个用例失败（85 passed / 6 failed），与本次改动无关。
   - 建议：产品侧定版阈值后统一测试，或把 `src/test/lib/*` 标记为 legacy 并删除/隔离。**本次未改 `formatTimeAgo` 实现。**

2. **同名不同参的格式化函数族并存（已有注释、历史有意保留）**
   - `formatFileSize`：`@/lib/number-i18n`（`bytes, locale`，走 Intl） vs `@/lib/utils/format`（`bytes, decimals`，自实现） vs `batch-exporter` 类私有方法 vs `log-aggregator/helpers`。
   - `formatNumber`：`number-i18n`（Intl） vs `utils/format`（分隔符字符串） vs `log-aggregator/helpers`（单参）。
   - `formatDuration`：`common.ts`（μs/ms/s/min，含 `0μs` 边界） vs `timing.ts`（`0ms`、固定小数位）——输出不完全等价。
   - `formatCurrency`：`number-i18n` vs `src/i18n/hooks.ts`（参数序还相反：`(amount, locale, currency)`）。
   - 风险：新代码 import 错版本导致行为漂移。既有 R170-A 注释已声明「不合并，先补现状锁定测试再迁移」，本次遵此不合并，仅记录。

3. **生产未引用但被测试/文档引用的模块（疑似死代码，删前需确认）**
   - `src/lib/number-i18n.ts` 全部 5 个导出：生产代码 0 处从 `@/lib/number-i18n` 导入（计数命中的都是同名异实现）；仅 `src/lib/utils-core.test.ts` 引用。
   - `src/lib/url-query-params.ts`（`parseQueryParams`/`buildQueryParams` 及常量）：生产 0 引用，仅 `src/lib/__tests__/url-query-params.test.ts` 引用。
   - `src/lib/common.ts:formatDuration`：生产 0 引用（`getTimeThreshold` 有 2 处、`parseJSON` 有 1 处真实生产引用）。
   - `date.ts` 的 `formatDateTime`/`isToday`/`isYesterday`：生产仅经 `src/lib/utils/index.ts` 再导出，无直接生产调用（测试大量引用）。
   - 建议：先确认是否有仓外/前端子仓（`7zi-frontend/`）或动态引用，再决定删除、降级为内部使用或补真实调用点。**本次不删。**

### P2（可维护性，低风险但动面较大，本次不改）

4. **`src/lib/timing.ts` 617 行单文件混杂**：Mark/Measure 包装、Observer、5 个 React Hooks、HOF、`createTimedFetch`、格式化与默认导出对象。本次仅在 `withTiming` 内做局部去重，未做拆文件（拆分会影响大量 import 路径，超出零风险范围）。
   - 附带发现（记录不改）：`getMarks(_name?)`/`getMeasures(_name?)` 参数未使用（`_` 前缀，属有意 API 占位）；`observePerformance` 与 `createPerformanceObserver` 逻辑高度重复；`usePerformanceMark` 中 `startTimeRef` 只写不读。

5. **`scripts/generate-openapi-paths.mjs` 1801 行**：疑似无 `function` 级切分（粗测未检出 ≥35 行具名函数，推测为顶层脚本式写法）。重构需补冒烟测试后再动，本次只读、未改。

6. **重复的「ms→人类可读」逻辑**：`common.formatDuration`、`timing.formatDuration`、`timing.formatTime(μs)` 三份阈值表，不一致（见 P1-2）。统一需先锁定测试。

### P3（本次已做的零风险优化，见第 3 节）

7. 重复代码：`withTiming` 四处相同的 `performanceMark(end)+performanceMeasure(...)` 收尾；`parseQueryParams` 三处相同的长度上限校验（string/URL/URLSearchParams 分支）。
8. 每次调用重建：`number-i18n` 两个函数内的单位/后缀数组字面量；`url-query-params` 内的正则字面量 `/\+/g`、控制字符类、`scheme://` 模式——均改为模块级常量。
9. 无谓分配：`date.ts` 每次 `isToday/isYesterday` 做两次 `toDateString()` 字符串化 + 一次冗余 `new Date(today)` 拷贝；改为本地年月日字段比较。

## 3. 已做的修改（diff 摘要）

范围：4 个孤立文件，44 insertions / 37 deletions。修改前均确认 `git diff -- <file>` 为空；未触碰禁区文件（`AGENTS.md`、`src/app/api/v2/permissions/**`、`src/app/globals.css`、既有 `__tests__` 目录）。完整 diff 可用 `git diff -- src/lib/date.ts src/lib/number-i18n.ts src/lib/timing.ts src/lib/url-query-params.ts` 查看。

1. **`src/lib/date.ts`**
   - `getCachedDate` → 重命名 `getLocalDateDaysAgo`（内部函数，名字与「缓存」不符），并去掉 `nowMs` 中间变量与 `new Date(today)` 冗余拷贝；`setDate` 的 DST/月末进位语义不变。
   - 新增模块内 `isSameLocalDay(a, b)`（年/月/日字段比较）；`isToday`/`isYesterday` 改为调用它，省去两次本地化字符串分配。等价性：与 `toDateString()` 比较在所有时区/无效日期下结论一致（无效日期字段为 NaN，比较为 false，与 `Invalid Date` 字符串相等比较……见备注）。
2. **`src/lib/number-i18n.ts`**
   - 新增模块常量 `FILE_SIZE_UNITS` / `NUMBER_SHORT_SUFFIXES`（`as const`），`formatFileSize` / `formatNumberShort` 改用常量，行为逐字不变。未动任何公开签名与 R170-A 注释。
3. **`src/lib/url-query-params.ts`**
   - 正则常量外提：`PLUS_RE`、`CONTROL_CHARS_RE`（全局）、`ABSOLUTE_URL_RE`（非全局）。全局正则只经 `String.replace` 使用（规范要求 replace 每次从 0 开始并重置 `lastIndex`，且代码中无回调，故无重入风险）；非全局正则经 `.test()` 使用，`lastIndex` 恒为 0 安全。
   - `parseQueryParams` 三处相同的 `maxInputLength` 校验收为局部 `assertInputLength` 闭包；错误类型/文案不变。
4. **`src/lib/timing.ts`**
   - `withTiming` 内抽局部 `finish()`，替换 Promise 成功/失败、同步成功、同步抛错四处收尾，调用顺序（先 endMark 后 measure）与“失败也要记录”的语义不变。

备注（`isToday` 无效日期）：旧实现 `new Date('not-a-date').toDateString()` 为固定字符串 `"Invalid Date"`，新实现字段为 `NaN`，`NaN === x` 为 false，结论仍是 false（`isToday` 正常日期时两侧均非 Invalid，不存在旧实现“两个无效日期互等为 true”的场景，因为 `today` 恒为有效日期）。`date-boundaries.test.ts` 对无效日期的锁定用例（不抛、返回 string）针对 `formatDate/formatDateTime`，不受影响且已通过。

## 4. 验证结果

| 检查 | 结果 |
|---|---|
| `npx tsc --noEmit --skipLibCheck`（全仓） | ✅ exit 0（改前、改后各跑一次） |
| `npx eslint`（4 个改动文件） | ✅ 无输出（exit 0） |
| 相关 vitest：`date.test`、`date-boundaries.test`、`utils-core.test`、`__tests__/url-query-params.test`、`timing.test`、`__tests__/timing.test` | ✅ 6 文件 / 252 用例全通过 |
| `src/test/lib/date.test.ts` + `date.boundary.test.ts` | ⚠️ 6 failed / 85 passed（`formatTimeAgo` 阈值预期与 `date.test.ts` 锁定值矛盾） |
| discriminator：pathspec stash 回退本次 4 文件后复跑上行两文件 | 同样 6 failed → **确认既有失败，与本次改动无关**，stash 已 `pop` 恢复 |

## 5. 未做建议清单（按优先级）

1. （P1）产品确认 `formatTimeAgo` 阈值（60 分钟/24 小时显示分钟/小时还是进位），统一 `src/lib/date*.test.ts` 与 `src/test/lib/date*.test.ts`，删一留一。
2. （P1）确认 `number-i18n` / `url-query-params` / `common.formatDuration` 是否仓外仍在用；不用则删除连带测试，或补真实调用点避免“有测试无生产”的假覆盖。
3. （P1）同名函数族（`formatFileSize`/`formatNumber`/`formatDuration`/`formatCurrency`）加现状锁定测试后，再分批迁移到单一实现（R170-A 已有计划，勿一次全改）。
4. （P2）`timing.ts` 拆分：`timing-mark.ts` / `timing-observer.ts` / `timing-hooks.ts` / `timing-format.ts`，合并 `observePerformance` 与 `createPerformanceObserver`，清理 `getMarks(_name)` 未用参数与 `startTimeRef` 死状态——需先跑现有 timing 两套测试基线。
5. （P2）`generate-openapi-paths.mjs`（1801 行）拆模块前先补端到端冒烟（输入/输出快照），再逐段搬移。
6. （P3，后续顺手项）`date.ts` 的 `formatDateTime` 每次调用新建 options 对象，可外提常量；`url-query-params` 的 `emit` 等局部闭包已足够，不必再动。

## 6. 结论

本次仅做 4 个文件的纯结构/常量外提类零风险优化（无公开 API 签名变化），tsc/eslint 与直接相关 252 个用例全绿；发现的阈值测试矛盾、同名异实现、疑似死代码等均已记录为待单独立项事项，未擅自扩大改动面。所有改动留在工作区未暂存、未提交，等主管审阅后决定是否入库。
