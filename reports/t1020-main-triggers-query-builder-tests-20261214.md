# T1020 报告 — 主仓 `src/lib/workflow/triggers.ts` + `src/lib/db/query-builder.ts` 零直测补齐

- 任务单：`docs/dev-task-20261214-R208-T1020-1023.md`（R208 / T1020 路）
- 执行时间：2026-12-14 01:05 ~ 01:28 (Asia/Shanghai)
- 仓库：`/root/.openclaw/workspace`（主仓 `main`）
- 性质：**仅新增测试文件**，未改任何生产文件、未改任何他人既有测试、未执行任何 git 写操作（未 add/commit/push/reset/clean/stash）

---

## 一、新增 / 修改文件清单

| 类型 | 路径 | 说明 |
|---|---|---|
| 新增 | `src/lib/workflow/__tests__/t1020-triggers.test.ts` | 51 个用例，覆盖 `src/lib/workflow/triggers.ts` |
| 新增 | `src/lib/db/__tests__/t1020-query-builder.test.ts` | 67 个用例，覆盖 `src/lib/db/query-builder.ts` |
| 新增 | `reports/t1020-main-triggers-query-builder-tests-20261214.md` | 本报告 |

**没有修改任何生产文件**（`src/lib/workflow/triggers.ts`、`src/lib/db/query-builder.ts` 原样未动），**没有修改任何他人既有测试**。
本路执行期间仓库中出现的 `src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts`、`src/lib/performance/alerting/__tests__/t1020-alerter.test.ts` 属 T1021 路在制品，本路未读取、未修改、未运行（运行目录限定在 `src/lib/workflow/__tests__` 与 `src/lib/db/__tests__/t1020-query-builder.test.ts`）。

---

## 二、被测面与用例分布

### 2.1 `src/lib/workflow/triggers.ts`（51 用例）

| 分组 | 覆盖点 |
|---|---|
| 常量导出 | `WEBHOOK_SIGNATURE_HEADERS` / `WEBHOOK_TIMESTAMP_HEADERS` / `WEBHOOK_SIGNATURE_MAX_AGE_SECONDS`（=300）/ 单例 `triggerManager` |
| 注册与校验 | id/workflowId/name 空值报错、三类专属配置缺失报错、schedule `interval<=0` 报错、`trigger:registered` 事件、**同 id 重复注册覆盖**、ACTIVE 注册即启动、非 ACTIVE 注册不启动 |
| 启停与状态流转 | `startTrigger` 未注册报错、`stopTrigger` 未运行静默返回、`stopTrigger` 置 PAUSED、`pauseTrigger` 未运行报错、pause/resume 状态往返、**从未启动过 resume 等价于 start**、resume 未注册报错、`unregisterTrigger` 幂等、`stopAll` |
| 过滤与统计 | `getAllTriggers` 的 workflowId/type/status 组合过滤、`getWorkflowTriggers`、`getTriggerStats` 未知 id 返回 null、事件触发器无 `nextTriggerAt` |
| 手动触发与计数 | 默认回调计数 +1、`trigger:activated` 负载 = `executionConfig.inputs` 与 payload 合并（payload 覆盖 config）、**自定义回调时计数只加一次（不重复累加）**、未注册报错、**自定义回调异常向上冒泡且不累加 `errorCount`** |
| 定时触发器（fake timers） | 周期回调与负载字段、暂停后定时器存活但不回调、恢复后继续、`getNextTriggerTime` 运行/暂停/停止三态、停止后定时器清除 |
| 事件触发器与防抖 | 无 debounce 立即回调并透传事件数据、**debounce 连续触发只回调一次且最后一次事件覆盖前面的**、停止后事件不再触发 |
| Webhook 触发器 | 未启动抛错、签名正确时回调负载、**带时间戳时签名串为 `timestamp.body`**、**时间戳超出 300s 按重放拒绝**、`rawBody` 优先于 body、`sha256=` 前缀 + 大小写不敏感、三个候选头名、签名缺失 / 非 hex / 长度不等 / 值错误四类失败、IP 白名单命中与未命中、**请求未带 ip 时跳过白名单校验**、暂停后抛错 |
| Cron 触发器 | 合法表达式算出下次运行时间、字段数≠5 告警且不排程、非法步进值、取值超范围、**非法时区回退本地时间并告警**、暂停/恢复的 `getNextTriggerTime`、命中时按计划回调 |

### 2.2 `src/lib/db/query-builder.ts`（67 用例）

| 分组 | 覆盖点 |
|---|---|
| 基础构建 | `SELECT * FROM t`、select 列拼接、distinct true/false、`buildQuery` 快捷函数 |
| 条件拼装与参数绑定 | 多条件 AND 连接与参数顺序、`whereMany`、`whereIf`（只排除 undefined/null/空串，**0 与 false 仍会追加**）、`whereOptional` 带/不带前缀、**值以参数绑定不进 SQL 文本（注入防护）**、**标识符（表名/列名）不转义直插 SQL** |
| 排序与分页 | orderBy 默认 ASC / DESC、`paginate` 用 `LIMIT ?` 绑定、**offset=0 不输出 OFFSET**、**limit=0 时整个分页子句被跳过**、分页参数排在 WHERE 参数之后 |
| JOIN / GROUP BY / HAVING / 子查询 | 带别名与不带别名的 JOIN、leftJoin/innerJoin 快捷方法、多 JOIN 空格连接、GROUP BY + HAVING 参数绑定、**子查询(QueryBuilder) 替换 FROM 且其参数排在 WHERE 参数之后**、子查询字符串 SQL 与其 params、多个子查询逗号拼接 |
| 索引提示与索引建议 | `withIndexHint` 位置、`removeIndexHint`、单列 WHERE→单列索引(90)、多列→复合索引(85)、带表前缀列归到对应表、JOIN 建议(95)、**ORDER BY 单独出现时无建议**、ORDER BY + WHERE 只产出 WHERE 建议、带表前缀的 GROUP BY 被丢弃、`getRecommendedIndexHint` 的 null / 单列 / 复合三种返回 |
| 构建缓存与 reset | build 结果缓存、返回 params 是副本、追加条件后缓存失效、`reset` 保留 from/select 并清索引提示、`getConfig` 浅拷贝 |
| execute 与缓存统计 | execute 走 prepare+all 并透传参数、启用缓存后二次 execute 不再 prepare、**缓存键只按值类型而非值本身区分**、**缓存过期后重查库但预编译语句被复用（prepare 仍只调一次）**、`clearGlobalCache` 复位统计、`getCacheStats` 暴露两级缓存大小、**未启用结果缓存时全局结果缓存保持为空** |
| 快捷函数 | `buildWhereQuery` 过滤/排序/分页、缺省排序 DESC、无 filters 无 WHERE、字段前缀；`executeQuery` 同逻辑并返回行 |
| 批量操作 | `batchInsert` SQL 与逐行执行、空数组直接返回零结果不 prepare、单行失败只记该行索引、prepare 失败全部行计失败；`batchUpdate` 排除条件列且 SET 值在前 WHERE 值在后、条件列覆盖全部列时返回空结果；`batchDelete` SQL 与绑定值、空数组 |
| 方言差异 | 占位符固定 `?`、分页为 `LIMIT ?/OFFSET ?`（非 MySQL `LIMIT n,m`）、索引提示原样透传 MySQL 专属语法 |

**测试替身**：全部用测试文件内自建的假 db（`prepare` 为 `vi.fn`，返回 `{all, run}`），未引入 better-sqlite3、不依赖磁盘数据库；`src/lib/db/query-builder.ts` 是纯函数模块，无模块级 mock 需求。`src/lib/workflow/triggers.ts` 只依赖 `events` 与 `crypto`，无外部 mock。

---

## 三、怪癖摘要（契约以真实实现为准，以下均为**现状断言**，未改生产代码）

### 3.1 `triggers.ts`

1. **`stopTrigger` 把状态置为 `PAUSED` 而非 `DISABLED`** —— `TriggerStatus.DISABLED` 在本模块内从未被写入。
2. **停止未运行的触发器静默返回**（`stopTrigger` 对未注册/未启动 id 既不抛错也不发事件）。
3. **暂停未运行的触发器抛错**（`触发器未运行: <id>`），与 `stopTrigger` 的宽容形成不对称。
4. **`resumeTrigger` 对「注册后从未启动过」的触发器等价于 `startTrigger`**，会同时发出 `trigger:started` 与 `trigger:resumed` 两个事件。
5. **重复注册同一 id 会静默覆盖旧定义**（Map.set 语义），旧触发器实例不会被显式停止 —— 但由于 `startTrigger` 内部发现 `activeTriggers` 已有同 id 会先 `stopTrigger`，旧实例会被停掉。
6. **`manualTrigger` 的计数规则分叉**：用默认回调时计数由 `defaultCallback` 自增；用自定义回调时由 `manualTrigger` 补一次。两条路径都只加 1，不会重复累加。
7. **自定义回调抛出的异常不被吞没**，直接向上冒泡；且 `metadata.errorCount` **不会**自增（本模块没有任何 `errorCount` 自增路径）。
8. **`trigger:activated` 的 payload 合并规则**：payload 覆盖 `executionConfig.inputs`（`{...inputs, ...payload}`）。
9. **事件触发器防抖是「后到覆盖先到」**（每次 `triggerEvent` 清掉上一个定时器），且只有最后一次事件数据生效；`debounce` 为 0/falsy 时不走防抖分支，立即回调。
10. **`EventTrigger` 类未导出**，只能通过 `TriggerManager` 内部 `activeTriggers` Map 触达 —— 测试用 `as unknown as { activeTriggers: Map<string, ITrigger> }` 读取（不改生产代码、不加 `any`）。
11. **Webhook 签名校验**：
    - 签名头名大小写不敏感，支持 `x-signature` / `x-webhook-signature` / `x-hub-signature-256`；兼容 `sha256=` 前缀，且比较前统一小写。
    - **携带时间戳时签名串变为 `${timestamp}.${rawBody}`**（不带头则签 `rawBody` 本身）—— 这是防重放的关键，两种模式签名不同。
    - 时间戳窗口 **±300 秒**（用绝对值，未来时间戳同样受限）。
    - 签名串以 `rawBody`（string/Buffer）优先，否则 `body` 为 string 直接用，否则 `JSON.stringify(body)`，`null/undefined` body 视为空串。
    - 失败分三类错误信息：缺失 / 格式非 hex / 长度或值不匹配（后两者统一 `Webhook 签名验证失败`）。
12. **IP 白名单在请求未带 `ip` 时被跳过**（不报错即放行）。
13. **Cron 表达式**：字段数必须恰好 5（分 时 日 月 周）；起点是「当前时刻 + 1 分钟」；日与周同时被限定时取**并集**；`7` 与 `0` 都表示周日；非法表达式/非法时区一律 `console.warn` 并**回退为「不排程」或本地时间**，不抛错；未来 4 年内无匹配时返回 null 并告警。
14. **`getNextTriggerTime` 在暂停时返回 `null`**；`TriggerManager.getTriggerStats` 因此在暂停时 `nextTriggerAt` 为 `undefined`。
15. **`ScheduleTrigger` 的 `nextTriggerAt` 只在 start 时算一次**（= start + interval），不会随时间滚动更新。
16. **`TriggerManager` 继承 `EventEmitter`**，事件名：`trigger:registered` / `trigger:unregistered` / `trigger:started` / `trigger:stopped` / `trigger:paused` / `trigger:resumed` / `trigger:manual` / `trigger:activated`。`trigger:manual` 的负载是 `{ triggerId, payload }`，`trigger:activated` 的负载是 `{ triggerId, workflowId, timestamp, payload }`。

### 3.2 `query-builder.ts`

1. **SQL 拼接里存在多余空格** —— 模板里各子句之间是字面空格，缺失的子句留空，所以形如
   `SELECT * FROM agents  WHERE status = ?   ORDER BY created_at DESC LIMIT ?`
   （`FROM` 后 2 空格、WHERE 后 3 空格）。测试用 `toContain` 而非全等断言，避免锁死空格但仍覆盖结构。
2. **子查询参数顺序与 SQL 文本占位符顺序不一致** —— 子查询的 params 被追加在 **WHERE 参数之后**，但 SQL 里子查询占位符在最前。这是**潜在的真实缺陷**（绑定顺序错位），本报告如实记录，未改生产代码。
3. **`whereIf` 只排除 `undefined`/`null`/空串**，`0` 与 `false` 仍会生成条件。
4. **`paginate(0, …)` 整个分页子句被跳过**（`limit` 用 truthy 判断），且 `offset=0` 时不输出 `OFFSET` 子句。
5. **标识符不转义**：表名、列名、`from`、排序字段全部直接拼进 SQL 文本；只有**值**走参数绑定。
6. **全局结果缓存的 key 只按值的 `typeof` 区分，不含值本身** —— `status='active'` 与 `status='inactive'` 缓存键相同，会互相命中（**潜在串数据缺陷**）。
7. **预编译语句缓存按 SQL 文本全局单例缓存，与 `db` 实例无关** —— 换 db 也会复用旧语句；结果缓存过期后重查库时 `prepare` 不会被再次调用。
8. **未启用结果缓存时 `execute` 不写全局缓存**（`_globalCache.size` 保持 0），但 `_cacheMisses` 仍会自增 —— 所以 `getCacheStats()` 的 `misses` 计数与缓存是否启用无关。
9. **`suggestIndexes` 的列名解析要求列名后紧跟比较运算符**（正则 `(\w+(?:\.\w+)?)\s*[=<>!]`）—— 因此 **`ORDER BY` 列永远解析失败，单独 ORDER BY 时产出 0 条建议**（优先级 75 的分支实际不可达）。
10. **`GROUP BY` 中带表前缀的列会被整条丢弃**（`filter(col => !col.includes('.'))`），带前缀时不产生建议。
11. **JOIN 建议用别名或表名（去掉括号子查询部分）匹配 `on` 里的列**，只收 `别名.列` 形式的列。
12. **建议优先级**：JOIN 95 > WHERE 单列 90 > WHERE 复合 85 > ORDER BY 75 > GROUP BY 70。
13. **`reset()` 保留 `from` 与 `select`，清空 conditions/sort/pagination/joins/groupBy/having/distinct/subqueries，并清除索引提示**。
14. **`build()` 的缓存返回 params 的副本**（外部改动不影响内部），但 `getConfig()` 是浅拷贝且 `conditions` 数组是新数组。
15. **批量操作**：`batchInsert` 列名取自**第一行** `Object.keys`；`batchUpdate` 排除条件列，SET 值在前 WHERE 值在后；若条件列覆盖了全部列则直接返回空结果（不 prepare）；`prepare` 抛错时整批计为失败（`failedIndices` 为全部索引）。
16. **方言**：无方言抽象，占位符固定 `?`，分页固定 `LIMIT ? / OFFSET ?`（SQLite/Postgres 风格，**不是 MySQL 的 `LIMIT n,m`**）；索引提示原样透传（`FORCE INDEX` 这类 MySQL 专属语法被直接拼进去）。
17. **`QueryBuilder.getCacheStats()` 的 `hitRate` 在缓存为空时返回 0**（分母为 0 的保护）。

---

## 四、实跑命令与真实输出

### 4.1 定向测试（任务单指定命令）

```
$ cd /root/.openclaw/workspace && npx vitest run src/lib/workflow/__tests__ src/lib/db/__tests__/t1020-query-builder.test.ts
```

真实输出（尾部，exit code 0）：

```
 ✓ src/lib/workflow/__tests__/t1020-triggers.test.ts (51 tests) 372ms
 ✓ src/lib/db/__tests__/t1020-query-builder.test.ts (67 tests) 104ms

 Test Files  31 passed (31)
      Tests  892 passed (892)
   Start at  01:26:38
   Duration  71.18s (transform 6.79s, setup 21.81s, import 6.60s, tests 99.63s, environment 66.52s)
```

（31 个文件 = `src/lib/workflow/__tests__` 下 30 个既有/新增文件 + `src/lib/db/__tests__/t1020-query-builder.test.ts`；其中本路新增 51 + 67 = 118 个用例，其余为该目录下的既有文件，本路未修改。）

### 4.2 类型检查（仅本路两个文件）

```
$ cd /root/.openclaw/workspace && NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p tsconfig.test.json 2>&1 | grep -E "t1020-triggers|t1020-query"
GREP-DONE
```

无输出 → 本路两个文件**无 TypeScript 报错**。

（说明：仓库全量 `tsconfig.test.json` 检查中，T1021 路的 `src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts` 与 `src/lib/performance/alerting/__tests__/t1020-alerter.test.ts` 各有 1 个类型报错，属他路在制品，本路未触碰。）

### 4.3 单文件快速回归（开发期自检，同样真实输出）

```
$ cd /root/.openclaw/workspace && npx vitest run src/lib/workflow/__tests__/t1020-triggers.test.ts
 ✓ src/lib/workflow/__tests__/t1020-triggers.test.ts (51 tests) 205ms
 Test Files  1 passed (1)
      Tests  51 passed (51)

$ cd /root/.openclaw/workspace && npx vitest run src/lib/db/__tests__/t1020-query-builder.test.ts
 ✓ src/lib/db/__tests__/t1020-query-builder.test.ts (67 tests) 225ms
 Test Files  1 passed (1)
      Tests  67 passed (67)
```

---

## 五、纪律自查

| 项 | 状态 |
|---|---|
| 只新增测试文件（2 个 + 本报告） | ✅ |
| 改生产文件 | ❌ 未改（`git status` 仅显示两个新测试文件为 untracked） |
| 改他人既有测试 | ❌ 未改 |
| git add / commit / push / reset / clean / stash | ❌ 均未执行 |
| 新增 `any` / `@ts-ignore` / `@ts-expect-error` | ❌ 无（类型收窄用 `as unknown as {...}` 与 `vi.fn<TriggerCallback>`，非 `any`） |
| `sleep` | ❌ 未使用；时间相关一律 `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync()` |
| 全量 vitest | ❌ 未跑；只跑任务单指定目录 + 本路文件 |
| 跑 `scripts/gen-docs-index.mjs` / 手改 `docs/INDEX.md` | ❌ 未跑未改 |
| 触碰 T1008/T1012/T1013/T1017-T1019/T1021 在制品 | ❌ 未触碰 |

---

## 六、待决项（交主管拍板，本路未擅自改动）

1. **`query-builder` 子查询参数顺序错位**（怪癖 3.2-2）：子查询 params 追加在 WHERE 参数之后，与 SQL 中占位符出现顺序不一致 → 绑定错位，**是真实缺陷**。修复需改生产代码，超出本单「只加测试」范围，建议派单修复。
2. **全局结果缓存 key 不含值本身**（怪癖 3.2-6）：不同值的查询会互相命中缓存 → **潜在串数据**。建议修复时把值的实际内容纳入 key（至少对 string/number 生效）。
3. **`PreparedStatementCache` 不区分 db 实例**（怪癖 3.2-7）：按 SQL 文本全局缓存，跨 db 复用语句。建议在 key 中加入 db 身份。
4. **`suggestIndexes` 的 ORDER BY 分支不可达**（怪癖 3.2-9）：列名解析正则要求后接比较运算符，`ORDER BY created_at` 解析不出列，优先级 75 的建议永远不产出。建议单独修正解析逻辑。
5. **GROUP BY 带表前缀时被整条丢弃**（怪癖 3.2-10）：建议按前缀拆表名后再生成建议。
6. **`triggers.ts` 中 `errorCount` 从不自增**（怪癖 3.1-7）：异常路径不更新错误计数，`getTriggerStats().errorCount` 恒为 0。建议补上或在报告中确认为「预留字段」。
7. **`TriggerStatus.DISABLED` 从未被写入**（怪癖 3.1-1）：建议确认是否需要 `disableTrigger` 语义，或删除该枚举值。
8. **`EventTrigger` / `ScheduleTrigger` 类未导出**（怪癖 3.1-10）：外部无法直接构造这两个实现类，只能经 `TriggerManager`。若需单测便利可考虑导出（属生产改动，本单未做）。
9. **SQL 拼接的多余空格**（怪癖 3.2-1）：不影响执行，但使 SQL 文本难以全等断言、也让预编译语句缓存 key 含有无意义差异。若要清理需改生产代码。
