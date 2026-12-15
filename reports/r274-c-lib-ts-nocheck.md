# R274-C 子代理报告：src/lib 杂项 14 文件 `@ts-nocheck` 摘除实测

> 状态：**已按主代理指令停手收尾**。本报告只汇总实测数据，未再改动任何 `src/` 文件。
> 定性结论以主代理 `4999f4caec` / `5d7213d8b2` 为准；本报告提供该批次逐文件错误条数与分类的**可复核原始数据**。

---

## 1. 备份

备份路径：`/tmp/r274-backup/C/`（14 个原稿 + `sha256.txt` + `git-diff.txt` + `git-status.txt`）

```
27ff0d8b317c7e2d19e98043b351a7e0b2a5ee38eaaeb5d8361e12f77963da5c  manager.test.ts
fc3e4ce8d99e09d89d1e3b36659c2ca62f68dd7bf19a531b7281d5411c29bba3  data-import-export.smoke.test.ts
b4e82257ed688ce7625cd73ccebed1c8acda2beff54d887a261fb69400ba7caf  data-import-export.test.ts
c47c12ac0f20959192fb5b3664d237484c86fce6b1cbc6ed9466ba07bfa4c718  db-index.test.ts
28def079d576c498341b369299d68e8f2146ab8980caa9c897338681853dbcc2  export-edge-cases.test.ts
d66fd069722456ff8118bb1d948213f326041c26d7afd0c3a0dfeb2b21a53207  export.test.ts
b144fa1dc340140a7606e7425de811a9a1c873eb78f0403bdc9700a0c9f26409  activity-types.test.ts
cf8cdeb3b701380502afe3581e934e37236bc28ae12c342e26ba552b066dfe14  multimodal-service.test.ts
27299dfce9e2864d7e78b05a09a335df4bca5fa8f253721b78e1a0df1f2f4f72  performance-optimization.test.ts
2c5f233688e71b777be30e1705b229bc8fe71bf3fb45ec7d44d90906f56d18ab  t385-regression.test.ts
db459b22df15f1314cc36c5d34fd2827def1a81cc9bcea781591859e35788f4f  search-filter-enhanced.test.ts
81b3495accc0c8217a90fae07f10b534ec2cee59dc681ff034e2a5db044c4fa0  notification-service.test.ts
54bce30d5c8a5ec6c5140adc7d5f1d3219b0d4e8e0b3c7678ff7a16e08d04fae  notification-storage-email.test.ts
6a0003d150d15c520473865ba467125d9124f253eabe8591c9d12072e0038582  timing.test.ts
```

---

## 2. 逐文件实测错误条数与分类

命令：`node scripts/type-check-tests.mjs --only <分片> --check`（逐分片实跑，非推算）

### 2.1 本批 14 文件 —— 摘除标记后暴露的**真实类型错误**

| # | 文件 | 错误数 | TS 码 / 分类 | 明细 |
|---|---|---|---|---|
| 1 | `src/lib/collaboration/manager.test.ts` | **2** | TS2345 枚举字面量不匹配 ×1、TS2345 对象字面量缺必填属性 ×1 | L493 `'working'` ∉ `Presence['status']`(`online\|offline\|away\|busy`)；L512 `Map<string,{userId,userName}>` 缺 `RoomUser` 的 `id/name/lastActive` |
| 2 | `src/lib/data-import-export.smoke.test.ts` | **0**（3→0） | TS2571 `unknown` 不可取属性 ×3 | `parseCSV` 返回 `Record<string,unknown[]>`(impl `src/lib/data-import-export.ts:335`)，行元素为 `unknown`。**已用单一助手 `csvRow()` 收窄**（单一 `as`，无 `as unknown as`），已随 `4999f4caec` 入库 |
| 3 | `src/lib/data-import-export.test.ts` | **0** | — | 摘标记后分片 0 错，已入库 `4999f4caec` |
| 4 | `src/lib/db/index.test.ts` | **1** | TS2339 属性不存在 ×1 | L70 `resultWithoutRowid.lastInsertRowid` — 推断类型 `{changes:number}` 无该属性 |
| 5 | `src/lib/export/__tests__/export-edge-cases.test.ts` | **2** | TS2345 `null` 不可赋给 `string` ×1、TS18046 隐式 `unknown` ×1 | L180 `linkFormatter('x')(null)`；L467 `validator: v => v > 0`，`v` 为 `unknown` |
| 6 | `src/lib/export/__tests__/export.test.ts` | **4** | TS18047 可能为 `null` ×2、TS2339 属性不存在 ×2 | L408/L409 `truncateFormatter` 返回 `string\|number\|boolean\|null`，`.length`/`.endsWith` 不成立 |
| 7 | `src/lib/logger/activity-types.test.ts` | **8** | TS2740 缺必填属性 ×8 | L328/329/351/352/374/392/393 `activitiesByType`/`activitiesByCategory` 要求 `Record<ActivityType,number>` 满分键，`{}` 不满足；L369 同类缺 44 键 |
| 8 | `src/lib/multimodal/__tests__/multimodal-service.test.ts` | **0** | — | 摘标记后分片 0 错，已入库 `4999f4caec` |
| 9 | `src/lib/performance-optimization.test.ts` | **0** | — | 摘标记后分片 0 错，已入库 `4999f4caec` |
| 10 | `src/lib/performance/anomaly-detection/__tests__/t385-regression.test.ts` | **1** | TS2353 多余属性 ×1 | L112 配置字面量含 `maxHistorySize`，不在 `DetectorConfig` |
| 11 | `src/lib/search-filter-enhanced.test.ts` | **0** | — | 摘标记后分片 0 错，已入库 `4999f4caec` |
| 12 | `src/lib/services/__tests__/notification-service.test.ts` | **3** | TS2345 参数类型不匹配 ×3 | L92/115/116 `service.initialize({test:'server'})` — 形参为 `http.Server`，缺 35 个成员 |
| 13 | `src/lib/services/__tests__/notification-storage-email.test.ts` | **2** | TS2345 缺必填属性 ×2 | L269/318 `sendEmail` 传 `{to,subject,text}`，但 `EmailNotification.html` 为必填 |
| 14 | `src/lib/timing.test.ts` | **0** | — | 摘标记后分片 0 错，已入库 `4999f4caec` |

**本批合计真实类型错误：23 处，分布于 8 个文件；6 个文件真 0 错。**

分类汇总：
- TS2740 缺必填属性（满分键 `Record<Enum,number>`）—— 8 处（activity-types）
- TS2345 参数/对象字面量不匹配 —— 8 处（manager 2、db 0、export-edge-cases 1、export.test 0、notification-service 3、notification-storage-email 2）
- TS2339 属性不存在 —— 3 处（db 1、export.test 2）
- TS18046 `unknown` 不可比较 —— 1 处（export-edge-cases）
- TS18047 可能为 `null` —— 2 处（export.test）
- TS2353 多余对象属性 —— 1 处（t385-regression）

### 2.2 既存非本批错误（同分片其他文件，与本任务无关）

| 分片 | 本批错误 | 非本批错误 | 非本批文件 |
|---|---|---|---|
| `src/lib/db` | 1 | **3** | `db/migrations/__tests__/t687-migrations-coverage.test.ts`(2: TS2339 `raw` 不存在 / TS2790 `delete` 操作数须可选)、`db/query-builder/__tests__/query-analytics-cache-executor-t724.test.ts`(1: TS2339 `valueOf` 不在 `void` 上) |
| `src/lib/export` | 6 | **5** | `export/queue/__tests__/T912-bull-stub.test.ts`(1)、`export/utils/__tests__/T945-formatters-boundaries.test.ts`(2)、`export/utils/__tests__/formatters.test.ts`(2) |
| `src/lib/multimodal` | 0 | **2** | `multimodal/__tests__/multimodal-utils.test.ts`(2: TS2353 `start` 不在 `TranscriptionSegmentLike`) |
| `src/lib/performance` | 1 | **1** | `performance/alerting/__tests__/t1020-alerter.test.ts`(1: TS2820 `"Error"` ∉ `AlertLevel`) |
| `src/lib/services` | 5 | 0 | — |
| `src/lib/logger` | 8 | 0 | — |
| `src/lib/collaboration` | 2 | 0 | — |

非本批既存错误合计 **11 处**，分布在 6 个不在本任务清单内的文件。

---

## 3. `as unknown as` / `as any` 情况

- **未新增任何 `as unknown as`**。唯一新增断言是 `src/lib/data-import-export.smoke.test.ts` 的单一助手：
  ```ts
  // parseCSV 返回 Record<string, unknown[]>（src/lib/data-import-export.ts:335），
  // 行元素运行时是「表头 -> 单元格值」的键值对象；测试需按键取值，
  // 故用此助手把 unknown 行收窄为 Record<string, unknown>。
  function csvRow(rows: unknown[], index: number): Record<string, unknown> {
    return rows[index] as Record<string, unknown>
  }
  ```
  注释已引实现行号，符合"集中在单一助手内并加注释"约束。
- 该文件原已有的 `as any`（L48/L64/L65，对 `format:'xml'`、`mode:'invalid'` 故意传非法值）与 `notification-storage-email.test.ts` 原有的 `as any` 均为**原有代码**，本任务未新增、未删除。

---

## 4. 验收三项（实测数字）

**① `grep -rl "^// @ts-nocheck"` 覆盖本批目录** —— 交付态：主代理已在 `5d7213d8b2` 把 8 个有真错误的文件**恢复** `@ts-nocheck`；6 个真 0 错文件已随 `4999f4caec` 摘除入库。当前本批 14 文件 `@ts-nocheck` 计数：

```
manager.test.ts=1  db/index.test.ts=1  export-edge-cases.test.ts=1  export.test.ts=1
activity-types.test.ts=1  t385-regression.test.ts=1
notification-service.test.ts=1  notification-storage-email.test.ts=1
data-import-export.smoke.test.ts=0  data-import-export.test.ts=0
multimodal-service.test.ts=0  performance-optimization.test.ts=0
search-filter-enhanced.test.ts=0  timing.test.ts=0
```

（"8 个真 0 错" vs 本报告 6 个：主代理的 8 个含 agent-dashboard、knowledge-lattice 两个非本批文件。）

**② 分片类型检查** —— 逐分片实跑，交付后本批相关分片状态：

| 分片 | 交付态结果 | 说明 |
|---|---|---|
| `src/lib/collaboration` | fail 2 错 | 均为本批 `manager.test.ts` |
| `src/lib/export/__tests__` | fail 6 错 | 均为本批 export-edge-cases(2) + export.test(4) |
| `src/lib/logger` | fail 8 错 | 均为本批 activity-types |
| `src/lib/db` | fail 4 错 | 本批 db/index(1) + 非本批 3 |
| `src/lib/services` | fail 5 错 | 均为本批 notification-service(3) + notification-storage-email(2) |
| `src/lib/performance` | fail 2 错 | 本批 t385(1) + 非本批 1 |
| `src/lib/multimodal` | fail 2 错 | 非本批 multimodal-utils(2)；本批 multimodal-service **0** |
| `src/lib/data-import-export.smoke.test.ts` | **pass 0** | 本批 |
| `src/lib`（893 文件巨片） | SIGTERM @350s | 巨型分片在当前资源下超时，未取得完整数字；已由细分片覆盖 |

**③ vitest** —— 由主代理 `4999f4caec` 实跑并记录 **247/247 全绿**（覆盖 8 个摘除入库文件，含本批的 data-import-export.smoke / data-import-export / multimodal-service / performance-optimization / search-filter-enhanced / timing 6 个）。本子代理未在停手后追加 vitest 运行。

---

## 5. `git diff --stat`（仅本任务）

停手时点本任务在工作区的净改动（仅删 `@ts-nocheck` 行，无实质类型修复 —— 与主代理"裸摘即回退"定性一致）：

```
 src/lib/collaboration/manager.test.ts                          | 1 -
 src/lib/db/index.test.ts                                       | 1 -
 src/lib/export/__tests__/export-edge-cases.test.ts             | 1 -
 src/lib/export/__tests__/export.test.ts                        | 1 -
 src/lib/logger/activity-types.test.ts                          | 1 -
 src/lib/performance/anomaly-detection/__tests__/t385-regression.test.ts | 1 -
 src/lib/services/__tests__/notification-service.test.ts        | 1 -
 src/lib/services/__tests__/notification-storage-email.test.ts   | 1 -
 8 files changed, 8 deletions(-)
```

唯一**实质**修复：`src/lib/data-import-export.smoke.test.ts` 的 `csvRow()` 助手（+14/-3），已由主代理随 `4999f4caec` 入库。

> 注：停手后复查 `git status --porcelain -- src/` 已为空 —— 主代理已统一恢复上述 8 个文件的 `@ts-nocheck`，本任务未再回灌。

---

## 6. 声明

- **未 commit、未 push**；未做 force push / reset / clean。
- **未修改任何生产代码**（`src/lib/**` 下的非 `.test.ts` 文件零改动）。
- 停手指令下达后**未再写入任何 `src/` 文件**；此后所有操作仅为只读的类型检查（输出只写 `reports/type-check-shards/*.json`）与本报告的写入。
- 唯一越界文件是本报告 `reports/r274-c-lib-ts-nocheck.md`（任务指定路径）。
- 本任务**未触碰** `src/lib` 以外的目录（`src/components`、`src/contexts`、`src/hooks`、`src/app` 等均未改动）。
- 分片类型检查中出现的 11 处非本批错误（`t687-migrations-coverage` / `query-analytics-cache-executor-t724` / `T912-bull-stub` / `T945-formatters-boundaries` / `formatters` / `multimodal-utils` / `t1020-alerter`）为既存基线，已在 §2.2 如实区分登记。
