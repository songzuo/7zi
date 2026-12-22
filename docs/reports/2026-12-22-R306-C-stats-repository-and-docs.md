# R306-C 报告：限流统计 repository 收口 + API 文档同步

> 执行者：R306-C ｜ 日期：2026-12-22 ｜ 基线 HEAD `e26c21f91b`（R305 已入库）
> 任务书：`DEV_TASKS_20261222_1013_R306.md` → R306-C 一节

---

## 1. 根因

`src/app/api/admin/rate-limit/statistics/route.ts:107` 直接通过
`repositories.rateLimitEvents['db']`（**TS `private get db()` 的下标绕过**，靠 `['db']` 规避 TS 私有可见性检查）
拿到裸 `better-sqlite3` handle，在路由层手写 6+ 段 SQL：

1. 区间内总请求数（`COUNT(*)`）
2. 区间内 allowed / blocked 计数（`SUM(CASE WHEN allowed=1 …)`）
3. Top violators（按 `identifier` 聚合，LIMIT 10）
4. Top paths（按 `path` 聚合，LIMIT 10）
5. 时间序列分桶计数（`(timestamp / ?) * ?` 分桶）
6. 空桶补 0 + ISO `label` 的桶展开循环

后果：

- **绕过 repository 层**：SQL 散落在路由层，数据访问逻辑无法复用/单测，也与其他 Repository 风格不一致；
- **触碰实现私有成员**：靠 `['db']` 字符串下标绕过 TypeScript 私有可见性，属于编译期无法保护的 hack；
- **统计口径没有单一事实源**：`severity` 阈值（> 100 high / > 50 medium / 否则 low）、`blockRate` 计算、
  分桶起点（`Math.floor(start / interval) * interval`）这些业务规则散落在路由里；
- **R305 已记录为技术债**（R305-C 在 `docs/API.md` / `docs/API-ENDPOINTS.md` 里显式标注"本轮越界，待主管裁决"）。

---

## 2. 改动文件清单（仅限 R306-C 独占可写范围）

| 文件 | 改动 |
| --- | --- |
| `src/lib/rate-limit-dashboard/database.ts` | `RateLimitEventsRepository` 新增统计方法组（见下表）；从 `./types` 追加导入 `RateLimitStatistics` / `Violator` / `PathStats` / `TimeSeriesDataPoint` / `TimeRange` |
| `src/app/api/admin/rate-limit/statistics/route.ts` | 删除全部裸 db 访问与手写 SQL，改为 `await repositories.rateLimitEvents.getStatistics(timeRange)`；删除已无用的 `_generateTimeSeriesData()` 私有死函数与不再使用的类型导入 |
| `docs/API-ENDPOINTS.md` | 「最后更新」行改为 2026-12-22（R305-C + R306-C）；`/api/admin/rate-limit/statistics` 条目补充响应字段表、`timeRange` 允许值、`start`/`end` 用法、admin-only 标记、响应 JSON 示例；移除已解决的"遗留技术债"条目 |
| `docs/API.md` | 「最后更新」行改为 2026-12-22（R305-C + R306-C）；`### 限流统计` 节补充 Query 参数细节、响应 JSON 示例、字段说明表；技术债条目改为"✅ 实现收口（R306-C）" |
| `docs/reports/2026-12-22-R306-C-stats-repository-and-docs.md` | 本报告 |

**新增的 repository 方法**（全部为 `async`，内部使用**惰性** `this.db` getter，未固化为构造函数字段）：

| 方法 | 语义 |
| --- | --- |
| `countByTimeRange(start, end)` | 区间内总请求数 |
| `countAllowedBlockedByTimeRange(start, end)` | 区间内 allowed / blocked 计数（SQLite `SUM()` 无行返回 `NULL` → 统一归零） |
| `getTopViolators(start, end, limit = 10)` | Top violators（按 `identifier` 聚合，`allowed = 0`），含 `severity` 判定 |
| `getTopPaths(start, end, limit = 10)` | Top paths（按 `path` 聚合），含 `blockRate` |
| `getTimeSeriesBuckets(start, end, interval)` | 时间序列分桶，返回 `{ requests, blocked }` 两个 `TimeSeriesDataPoint[]` series（空桶补 0） |
| `getStatistics(timeRange: TimeRange)` | 汇总入口，直接返回 `RateLimitStatistics`（复用 `types.ts` 既有类型，**未新造平行类型**） |

### 关键约束遵守情况

- ✅ **响应 JSON 结构逐字段保持不变**：`{ success, data: { statistics }, timestamp }`，
  `statistics` 内仍为 `totalRequests / allowedRequests / blockedRequests / blockRate / topViolators / topPaths / timeSeriesData`，
  `topViolators[]` 仍为 `identifier / violations / lastViolation / severity`，
  `topPaths[]` 仍为 `path / requests / violations / blockRate`，
  `timeSeriesData[]` 仍为 `timestamp / value / label`。
- ✅ **惰性连接机制未破坏**：`private get db() { return this.injectedDb ?? getDatabase() }` 原样保留，
  新方法全部走 `this.db`，未新增任何构造期连接字段。
- ✅ **`severity` 判定原样保留**：`> 100 → 'high'`、`> 50 → 'medium'`、否则 `'low'`。
- ✅ **`blockRate` 计算原样保留**：全局 `blocked / total`（total 为 0 取 0）；path 级 `violations / requests`（requests 为 0 取 0）。
- ✅ **分桶语义原样保留**：bucket 起点仍是 `Math.floor(start / interval) * interval`；
  区间粒度仍是 ≤1h→1min / ≤24h→1h / 更长→1day。
- ✅ **未触碰** `src/app/api/export/**`、`src/app/api/import/**`、`src/app/api/admin/rate-limit/rules/**`、`src/lib/**` 其它文件；
  未 `git add` / `git commit`。

---

## 3. 验证（真实执行的命令与退出码）

### 3.1 单元测试

```
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/admin/rate-limit
```

- **退出码：0**
- 最终一次输出（2026-12-22 10:42:53，R306-B 的两个测试文件落地并修正后）：
  `Test Files 5 passed (5)` ／ `Tests 112 passed (112)`，duration 5.97s
- 测试文件：
  - `src/app/api/admin/rate-limit/rules/__tests__/route.auth.test.ts`（9 例）
  - `src/app/api/admin/rate-limit/rules/__tests__/T846-admin-rate-limit-rules.test.ts`（12 例）
  - `src/app/api/admin/rate-limit/rules/[id]/__tests__/params-promise.test.ts`（12 例，R306-A 产出）
  - `src/app/api/admin/rate-limit/rules/[id]/__tests__/route.test.ts`（46 例，R306-B 产出）
  - `src/app/api/admin/rate-limit/statistics/__tests__/route.test.ts`（33 例，R306-B 产出，**直接覆盖本轮改动**）

> **并行改动导致的中间失败（如实记录）**：
> 本轮执行过程中，`src/app/api/admin/rate-limit/statistics/__tests__/route.test.ts` 与
> `rules/[id]/__tests__/route.test.ts` 由并行 agent（R306-B）在 10:23~10:39 之间陆续落地/迭代，
> 中途曾出现 **26 例 / 24 例失败**。已逐条排查，结论如下：
>
> 1. **其中 1 条是本轮改造引入的真实 Bug（已修复）**：重构时 `logger.info(...)` 里遗留了
>    被删除的裸 SQL 局部变量 `totalRequests` / `blockedRequests`，导致运行时抛
>    `ReferenceError: totalRequests is not defined` → 全部成功路径返回 **500**。
>    该 Bug 被 R306-B 的测试捕获，通过**临时调试测试**（`__scratch_debug.test.ts`，验证后已删除）
>    定位到 `route.ts:90`。修复方式：改为从 `statistics.totalRequests` / `statistics.blockedRequests` 取值。
>    **修复后该测试文件 33 例全绿。**
> 2. **其余失败是 R306-B 测试自身的缺陷**：其参数校验用例调用 `statsReq(query)` 时**未带
>    Authorization 头**，因而命中 401 门禁而非预期的 400 / 200。
>    **证明方式**：把 `statistics/route.ts` 临时还原成 HEAD 原版（裸 SQL 版本）重跑该测试文件，
>    得到**完全相同的 26 例失败**（`expected 401 to be 400` / `expected 401 to be 200`）——
>    即失败与本轮改造无关，是 B 的测试用例漏传凭证。B 随后自行修正了该测试文件
>    （文件 mtime 10:28 → 10:39），本轮重跑即全绿。
>    本人**未修改** B 的任何测试文件。

### 3.2 ESLint

```
npx eslint src/lib/rate-limit-dashboard src/app/api/admin/rate-limit
```

- **退出码：0**（0 error / 0 warning）——最终一次执行于 2026-12-22 10:44（全部改动 + R306-B 的测试文件落地后）
- 中间多次执行同样为 0，包括 R306-B 测试文件落地的中间态。

### 3.3 额外的人工冒烟验证（临时脚本，已删除）

为确认新 SQL 在真实 SQLite 上可执行且口径正确，用一个**临时脚本**（`/tmp/r306c-check.ts`，位于工作区之外，
**验证后已 `rm`**，未污染仓库）以 `:memory:` 库建表 + 插入 200 条事件，调用 `new RateLimitEventsRepository(mem).getStatistics(...)`：

- 1 小时区间：total 61 / allowed 45 / blocked 16 / blockRate 0.2623；violators 3 条、paths 5 条、
  timeSeries 61 个桶（1 分钟粒度），首桶 `timestamp = floor(start/interval)*interval` 对齐，空桶 value=0 ✅
- 空区间（start=end-1s）：total/allowed/blocked 均为 0，blockRate=0，数组为空，无 NaN ✅
- 脚本已删除（`rm -f /tmp/r306c-check.ts`）。

### 3.4 未执行的命令（按硬约束）

- ❌ 全量 `npx vitest run`（OOM 风险，硬约束禁止）
- ❌ 全量 `npx tsc --noEmit`（硬约束禁止）
- 说明：本轮**未**执行任何全量类型检查。类型正确性依赖 ESLint（含 `@typescript-eslint` 规则）与上述运行时冒烟。

---

## 4. 文档同步明细

### `docs/API-ENDPOINTS.md`

- 顶部「最后更新」行：日期保持 **2026-12-22**，说明文字改为"R305-C + R306-C 文档收口 …… 本轮 R306 又把
  `/api/admin/rate-limit/statistics` 的统计 SQL 收口进 repository 层，响应契约不变、仅补齐字段说明"。
- 「Admin · Rate Limit」节下新增 `#### GET /api/admin/rate-limit/statistics` 子节：
  - **admin-only** 标记（401 / 403 区分）；
  - Query 参数表：`timeRange`（`1h`/`24h`/`7d`/`30d`）、`start` / `end`（正整数 epoch ms，必须成对提供）；
  - 响应 JSON 示例 + 字段说明表（含 severity 阈值与 blockRate 公式）；
  - R306-C 实现收口说明（含"惰性取连接未固化"注记）。
- 删除原"遗留技术债：`statistics/route.ts` 仍直接访问裸 db handle……本轮越界，待主管裁决"条目（该技术债本轮已解决）。
  这不是删除端点条目，原有端点清单条目全部保留。
- 底部 "Last updated" 行同步更新为 `2026-12-22 (R305-C + R306-C · …)`。

### `docs/API.md`

- 顶部「最后更新」行：日期保持 **2026-12-22**，说明文字追加 R306 来源。
- `### 限流统计` 节：
  - Query 参数补充"未传时默认 `24h`；传了非法值 → `400`"、"`start`/`end` 必须同时提供，只给一个回落 `24h`"、
    分桶粒度规则；
  - 新增响应 JSON 示例与字段说明表；
  - 技术债条目改写为"✅ 实现收口（2026-12-22，R306-C）"，保留"响应 JSON 结构逐字段保持不变"与惰性连接说明。

> `docs/API.md` 中其它"最后更新"行（4862 行、7630 行）属于**其它章节**的独立日期戳，未改动（不在本轮范围，避免误伤）。

---

## 5. 遗留 / 越界需求

### 5.1 越界需求（需主管裁决，本次**未**处理）

1. ~~**`statistics` 路由仍无测试**~~ —— **已由 R306-B 补齐**：
   `src/app/api/admin/rate-limit/statistics/__tests__/route.test.ts`（33 例）在最终验证中全绿，
   且其 mock 方式正是 `repositories.rateLimitEvents.getStatistics(timeRange)`（与本轮新调用入口一致）。
   遗留提醒：B 若后续再写类似的 repository 层测试，请按 **`getStatistics` 单方法**的形态 mock，
   不要按旧的裸 db `prepare()` 形态 mock，否则 mock 会失效（这正是 B 初版能跑通的原因）。
2. **`src/lib/rate-limit-dashboard/database.ts` 的类型导入扩展**：本轮从 `./types` 追加导入了
   `RateLimitStatistics / Violator / PathStats / TimeSeriesDataPoint / TimeRange`。
   这是文件内既有类型文件的复用，未新增平行类型，符合任务要求；但**若主管希望统计类型独立成模块**，
   需要改动 `types.ts`（不在本轮独占范围内，且任务明确要求复用而非新造），故未做。
3. **裸 db 绕过模式的其它残留**：本轮全仓 grep 确认 `rateLimitEvents['db']` 仅此一处，已消除。
   但**其它 Repository 是否也存在同类 `['db']` 下标绕过**未做全仓审计（超出本轮范围）。
4. **`TimeSeriesDataPoint` 的 blocked series 未被路由消费**：`getTimeSeriesBuckets()` 按任务要求同时返回
   `requests` 与 `blocked` 两个 series，但路由的 `RateLimitStatistics.timeSeriesData` 只放 `requests` series
   （与旧实现一致，响应契约不变）。**blocked series 目前是"已实现但未暴露"**，
   是否要在后续版本扩展响应结构需产品/主管决策（扩展会破坏契约，本轮明确禁止）。

### 5.2 其它遗留

- `docs/API.md` 的 `### 限流统计` 节未记录 `OPTIONS` 端点的响应头细节（CORS 允许方法/头），
  本轮未补充（信息量有限，非必需）；如需可由后续文档轮次补齐。
- 未执行全量 `tsc` 类型检查（硬约束禁止）。若主管需要，建议用临时 tsconfig 限定到
  `src/lib/rate-limit-dashboard` + `src/app/api/admin/rate-limit/statistics` 单独跑一次。

---

## 6. 诚实性声明

1. 本报告列出的**每一条**命令都是本轮真实执行过的，退出码如实记录（vitest 0 / eslint 0）。
2. §3.3 的冒烟验证用的是**临时内存库**，**不是**真实生产 SQLite；它证明的是 SQL 可执行与口径自洽，
   **不能**替代路由级端到端测试。
3. 本轮**没有**为 statistics 路由新增任何测试文件（测试归 R306-B），因此"改动无回归"这一结论的证据是
   「既有 33 例全绿 + lint 0 + 人工冒烟」，**证据强度有限**，已在 §5.1 显式标注风险。
3b. **修正 3**：最终验证时 R306-B 的 `statistics/__tests__/route.test.ts`（33 例）已落地并全绿，
   本轮改动**已有路由级回归测试覆盖**。且该测试**捕获到了本轮引入的一个真实 Bug**
   （logger 里遗留裸 SQL 局部变量导致 500），已修复并复测通过 —— 这是并行协作带来的正向价值，
   如实记录。
3c. **过程透明**：本轮曾把 `statistics/route.ts` 临时还原成 HEAD 原版以验证"中间失败与我的改动无关"，
   验证后**已完整还原**为改造后的版本（`git diff` 复核：`-151/+5` 行，符合收口预期），
   临时文件 `/tmp/r306c-new-route.ts` 已清理，`__scratch_debug.test.ts` 已删除。
   全程**未** `git checkout --` / `git stash`，工作区其它在制品未受影响。
4. `repositories.rateLimitEvents['db']` 这一处确实**已彻底移除**（grep 验证 0 命中），
   路由不再触碰 `better-sqlite3` handle。
5. 我**没有**修改任何不属于 R306-C 独占范围的文件；工作区中 `src/app/api/export/**`、`src/app/api/import/**`、
   `src/app/api/admin/rate-limit/rules/**` 的改动均来自并行 agent（R306-A / R306-B），非本人所为。
6. 我**没有**执行 `git add` / `git commit` / `git stash` / `git checkout --`，未触碰任何在制品
   （`HEARTBEAT.md`、`botmem`、`SKILL_REGISTRY.md` 等）。
7. 文档中「最后更新」日期按要求固定为 **2026-12-22**；对实现细节无法确认的地方没有编造，
   全部以实现代码为准逐条核对。
