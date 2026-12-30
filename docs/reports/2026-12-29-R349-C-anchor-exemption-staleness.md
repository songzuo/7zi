# R349-C：锚点豁免腐化检测 + AUTO_EXEMPT_FILES 清理

- **任务**：R349-C（见 `DEV_TASKS_20261229_0613_R349.md`）
- **范围**：`scripts/**`（`scripts/lib/guard-stale.mjs`、`scripts/check-numeric-parse.mjs`、`scripts/check-numeric-parse.test.mjs`、新增 `scripts/guard-stale.test.mjs`）
- **日期**：2026-12-29
- **状态**：✅ 完成（验收全绿）

---

## 0. 一句话结论

1. 仓内「清单型人工白名单」盘点出 **6 处**，其中**真正会静默腐化**的有 **3 类**（路径型豁免、锚点型豁免、编排登记型），逐处判定见 §2。
2. 给 `check-numeric-parse.mjs` 的 `ALLOWLIST`（逐项锚点豁免）实现了**锚点失配检测**，复用 `scripts/lib/guard-stale.mjs` 新增的 `detectStaleAnchors()`，**未另起炉灶**。
3. 新增 `--check-anchor-stale` 供 CI 使用；**默认行为只报告、不判红**（与 R348-A 的 `--check-stale` 口径一致）。
4. `AUTO_EXEMPT_FILES` **11 条 → 0 条**（逐条人工裁定，删除后 violations 仍为 0，无需修任何业务代码）；**剩余腐化数 0**。
5. 新增 **31** 个测试用例（12 个 guard-stale 独立单测 + 19 个 R349-C 用例），红→绿已验证。
6. **零新增依赖**；未改 `package.json` / lockfile；未执行任何 `git commit/add/reset/clean`。

---

## 1. 改动了哪些文件

| 文件 | 改动 | 说明 |
|---|---|---|
| `scripts/lib/guard-stale.mjs` | 修改 | 新增 `detectStaleAnchors()`、`STALE_REASON.ANCHOR_MISSING` / `ANCHOR_UNUSED` 及中文说明；`formatStaleLines()` 支持打印 anchor 原文。**既有导出全部保持不变**（只增不改）。 |
| `scripts/check-numeric-parse.mjs` | 修改 | 新增 `detectStaleAllowlistAnchors()`、`autoExemptFromEnv()` / `AUTO_EXEMPT_ENV`；`computeExitCode()` 扩展 `checkAnchorStale`；`parseArgs()` 新增 `--check-anchor-stale`；`runCheck()` 返回 `staleAnchors` / `activeAnchors`；JSON 与人类可读输出新增锚点腐化段落；`AUTO_EXEMPT_FILES` **11 → 0 条**。 |
| `scripts/check-numeric-parse.test.mjs` | 修改 | 新增 19 个 R349-C 用例；改造 5 个依赖旧 `AUTO_EXEMPT_FILES`（11 条）的既有用例，改为通过环境变量注入验证机制仍有效；把「11 条全部腐化」用例改为「已清空为 0 条」。 |
| `scripts/guard-stale.test.mjs` | **新增** | `scripts/lib/guard-stale.mjs` 的独立 `node:test` 单测（12 例）。放在 `scripts/` 根下以便被 `scripts/ci/run-script-tests.cjs` 的**实测分层**发现（该脚本只扫 `scripts/*.test.mjs` 与 `scripts/ci/*.test.cjs`；**不用通配符**）。 |
| `docs/reports/2026-12-29-R349-C-anchor-exemption-staleness.md` | **新增** | 本报告。 |

> 未触碰：`7zi-backend/**`、`workflow-engine/**`、`.github/**`、`CHANGELOG.md`、`README.md`、`package.json`、lockfile。

---

## 2. 清单型人工白名单盘点（≥3 处，逐处判定）

判腐化与否，统一用三个问题：

- **Q1**：清单条目失效后，守卫会不会**变红**（= 有人会立刻发现）？
- **Q2**：失效后是**约束力被稀释**（静默）还是**误伤**（突然报错）？
- **Q3**：仓内是否已有机器可判的**腐化检测**？

| # | 清单 | 位置 | 失效模式 | 会不会腐化 | 腐化后表现 | 现有检测 |
|---|---|---|---|---|---|---|
| 1 | `ALLOWLIST`（逐项**锚点**豁免） | `scripts/check-numeric-parse.mjs` | 锚点文本被改 / 代码改了锚点没同步 | **会**（高危） | **双向**：<br>① 锚点消失 → 豁免**静默失效**（约束被稀释，无人察觉）<br>② 代码写法改了锚点没同步 → 本该豁免的命中变未豁免 → **误伤**（守卫突然红，且原因不明） | ❌ 无（**R349-C 补齐**） |
| 2 | `AUTO_EXEMPT_FILES`（整条**路径**豁免） | `scripts/check-numeric-parse.mjs` | 文件迁走 / 重命名 / 违规被修掉 | **会** | **静默失效**（条目还在，但文件里已无违规 → 守卫判红能力被悄悄削弱） | ✅ R348-A `detectStaleAutoExemptions` + `--check-stale` |
| 3 | `env-catalog` 的 `LEGACY_ONLY`（21 条编排登记） | `scripts/env-catalog.mjs` | 编排层不再引用，但登记项还在 | **会** | **静默失效**（示例文件里继续生成一个已无人消费的变量 → 噪音累积，且 `.env.example` 与真实需求脱节） | ⚠️ **部分**：`check-env-example.mjs` 只报「未被源码直接引用」（信息级），**不区分**「被编排消费」与「已无人消费」；且 `LEGACY_ONLY` 无「是否已腐化」判定 |
| 4 | `env-catalog` 的 `GROUPS`（325 条登记） | `scripts/env-catalog.mjs` | 源码变量改名 / 删除，登记项还在 | **会** | **误伤**（`check-env-example.mjs` 会报「未登记」→ 但方向相反：这是**漏登记**红；**多登记**只出信息，不红） | ⚠️ **单向**：`uncataloged`（漏登记）会红；`unused`（多登记）只出 `ℹ` 信息，**不判红** → 多登记方向**静默** |
| 5 | API 契约测试基线（`.github/api-test-coverage-baseline.txt`） | `scripts/audit-api-test-coverage.mjs` | 路由已被测试覆盖 / 路由已不存在 | **会** | **静默失效**（基线里躺着已不需要豁免的路由 → 覆盖率口径失真） | ✅ 已内置：区分 `now-covered` / `route-missing` 两类过期条目并告警（**当前 0 条过期，基线已空**） |
| 6 | i18n 缺失基线（`.github/i18n-missing-baseline.json`，147 条） | `scripts/check-i18n-keys.mjs` | key 已补齐 / 组件已删 | **会** | **静默失效**（基线里躺着已不再缺失的 key → 新增缺失的判定被历史债淹没） | ✅ 已内置：`stale` 计算并提示「可以 `--update` 缩基线」（**当前 108 条已不再缺失**，待人工 `--update`） |
| 7 | `FILES`（9 条手工声明） vs 自动发现（26 文件） | `scripts/check-image-loading.mjs` | 文件改名 / 被自动发现覆盖 | **会**（但已降级） | **静默失效**（`FILES` 已降级为「附加清单」，与自动发现并集去重 → 不再是唯一事实源） | ✅ R348-A `detectListDrift` + `formatDriftLines`（**仅信息，不判红**） |

### 盘点小结

- **会腐化且腐化后完全静默（无任何机器信号）**：`env-catalog` 的 `LEGACY_ONLY`（#3）与多登记方向（#4 的 `unused`）—— 这两处**目前是仓内白名单腐化的最后盲区**。
- **会腐化且腐化后误伤**：锚点型豁免（#1）—— R349-C 已补上检测。
- **会腐化且腐化后静默，但已有检测**：路径型豁免（#2）、API 基线（#5）、i18n 基线（#6）、`FILES` 漂移（#7）。
- **共同规律**：**凡是「豁免」类清单，腐化的默认方向都是「约束力被稀释」（静默）**，而不是「守卫变红」。这正是 R348-A / R349-C 存在的意义 —— 把静默腐化变成机器可见。

---

## 3. 锚点失配检测实现（复用 `scripts/lib/guard-stale.mjs`）

### 3.1 共享库新增（`scripts/lib/guard-stale.mjs`）

新增导出：

```js
export const STALE_REASON = {
  ...既有三种...,
  ANCHOR_MISSING: 'anchor-missing',   // 锚点文本在目标文件里找不到
  ANCHOR_UNUSED: 'anchor-unused',     // 锚点还在，但已无任何命中行使用它
};

export function detectStaleAnchors(entries) { /* 逐条判定，返回 {stale, active} */ }
```

判定顺序（先到先得，与既有 `detectStaleExemptions` 口径一致，保证每条只归因一个原因）：

1. `file-missing` —— 目标文件已不存在；
2. `not-scanned` —— 文件还在，但已不在守卫扫描范围内（搬家/改名）；
3. `anchor-missing` —— 文件还在，但**锚点文本在整份文件里都找不到**；
4. `anchor-unused` —— 锚点文本还在（可能只残留在注释/字符串里），但**没有任何真实命中行包含它**。

`formatStaleLines()` 同步增强：锚点型条目会把**锚点原文**打出来（否则人工无法定位要改哪一处）。

> **既有导出零破坏**：`detectStaleExemptions` / `detectListDrift` / `formatStaleLines` / `formatDriftLines` / `STALE_REASON` 的既有语义与签名全部保持；`STALE_REASON` 只做**追加**。

### 3.2 调用方实现（`scripts/check-numeric-parse.mjs`）

```js
export function detectStaleAllowlistAnchors(root, overrides = {}) { ... }
```

关键设计：**`anchorHits` 的口径与 `isAllowed()` 完全一致**（命中行的 `excerpt` 是否包含锚点），
保证「检测到的失配」与「实际豁免是否生效」是**同一事实**，不会出现两套口径互相打架。

### 3.3 为什么不把「锚点文本找不到」和「锚点无命中」合并成一个原因？

两者后果不同、处置动作也不同：

| 原因 | 现象 | 处置 |
|---|---|---|
| `anchor-missing` | 代码改了，锚点表达式被重写 | 找到新写法 → **更新锚点**（豁免仍然成立） |
| `anchor-unused` | 锚点文本还在（注释里），但已无命中行用它 | 违规可能已被修掉 → **删除整条豁免**；或锚点写错了 → 修正锚点 |

合成一个原因会让处置建议二义化，失去可操作性。

### 3.4 当前的 5 条 ALLOWLIST 实测

全部锚点**真实生效**（每条至少被一条真实命中行使用），因此 `--check-anchor-stale` 当前 exit 0：

| 文件 | 锚点 | 锚点性质 |
|---|---|---|
| `src/app/api/health/route.ts` | `Number.parseInt(trimmed, 10)` | env 变量（`HEALTH_MEMORY_LIMIT_MB`），已 `/^\d+$/` 锚定 |
| `src/app/api/github/issues/route.ts` | `parseInt(rateLimitReset)` | 上游 GitHub 响应头 `x-ratelimit-reset` |
| `src/app/api/github/commits/route.ts` | `parseInt(rateLimitReset)` | 同上 |
| `7zi-frontend/src/app/api/email/route.ts` | `Number.parseInt(portRaw, 10)` | env 变量（`SMTP_PORT`），非法需回落 587 |
| `7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts` | `parseInt(parts[parts.length - 1], 10)` | 语义化版本号 patch 段 |

---

## 4. 向后兼容与 CI 开关

| 命令 | 行为 | 退出码 | 当前实测 |
|---|---|---|---|
| `node scripts/check-numeric-parse.mjs` | 人类可读分组输出；腐化**只报告** | 0（无未豁免命中） | **0** ✅ |
| `--json` / `--check` | JSON 输出；腐化**只报告** | 0 | **0** ✅ |
| `--check-stale` | 路径型腐化判红 | 0（当前 0 条腐化） | **0** ✅ |
| `--check-anchor-stale`（**新增**） | 锚点型腐化判红 | 0（当前 0 条腐化） | **0** ✅ |
| `--prune-stale` | 只打印建议删除清单，**绝不落盘** | 0 | **0** ✅ |

- **默认口径（不带任何新参数）只报告、不判红**，与 R348-A 的 `--check-stale` 口径完全一致。
- **两个开关正交**：`--check-stale` 只管路径型腐化，`--check-anchor-stale` 只管锚点型腐化，互不干扰（已由单测断言）。
- **绝不自动删除任何豁免条目**：
  - `detectStaleAllowlistAnchors()` 是纯函数，只读文件；
  - `--prune-stale` 只打印、**不写任何文件**（单测断言源码字节级不变 + 仓库无落盘文件）；
  - 本次 11 条 `AUTO_EXEMPT_FILES` 的删除是**人工逐条裁定**的结果（见 §5），**不是脚本自动删的**。

---

## 5. `AUTO_EXEMPT_FILES` 清理（11 条逐条人工裁定）

### 5.1 裁定方法

对 11 条**逐条**执行三步验证（脚本化、可复现）：

1. **文件是否还在** → 11/11 都在；
2. **文件是否还在扫描范围内** → 11/11 都在（故腐化原因统一是 `no-hits`，不是 `file-missing` / `not-scanned`）；
3. **文件里真实代码行上的裸 `parseInt(` / `parseFloat(` 命中数** → 11/11 **一律为 0**；
4. **「删掉这一条豁免 → 重跑 → violations 是否仍为 0」** → 11/11 均为 **0**（即删除不需要先修任何业务代码）。

另加人工阅读确认：11 个文件都**已改走** `src/lib/api/pagination.ts` 的 helper
（`parseBoundedIntParam` / `parseIntParamStrict` / `parseFloatParamStrict`），属于 T988/T993 迁移的**真实完成态**，
不是「为了删豁免而把代码改坏」。

### 5.2 逐条裁定结果

| # | 文件 | 存在 | 在扫描范围 | 真实裸解析命中 | 已用 helper | 删该条后 violations | 裁定 |
|---|---|---|---|---|---|---|---|
| 1 | `src/app/api/analytics/metrics/route.ts` | ✅ | ✅ | 0 | `parseIntParamStrict` | 0 | **删除** |
| 2 | `src/app/api/feedback/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 3 | `src/app/api/ratings/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 4 | `src/app/api/tasks/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 5 | `src/app/api/export/jobs/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 6 | `src/app/api/vitals/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 7 | `src/app/api/rate-limit/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 8 | `src/app/api/web-vitals/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 9 | `src/app/api/export/sync/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 10 | `src/app/api/import/preview/route.ts` | ✅ | ✅ | 0 | `parseBoundedIntParam` | 0 | **删除** |
| 11 | `src/app/api/multimodal/image/route.ts` | ✅ | ✅ | 0 | `parseIntParamStrict` / `parseFloatParamStrict` | 0 | **删除** |

### 5.3 清理前后对比

| 指标 | 清理前 | 清理后 |
|---|---|---|
| `AUTO_EXEMPT_FILES` 条目数 | **11** | **0** |
| 路径型腐化数（`--check-stale`） | **11** | **0** ✅ |
| 锚点型腐化数（`--check-anchor-stale`） | 0 | **0** ✅ |
| 未豁免违规数（`--check`） | 0 | **0** ✅ |
| 需修的业务代码 | — | **0 处**（11 条均无需先修代码） |

### 5.4 清理后机制仍可用（防「清理把功能一起删掉」）

删除 11 条后，路径型豁免机制本身仍然完整可用，并且**可被单测覆盖**：

- **纯函数层**：`runCheck(root, { autoExemptFiles: [...] })` 注入；
- **CLI 层**：新增环境变量 `NUMERIC_PARSE_AUTO_EXEMPT_FILES`（换行 / 逗号分隔），
  允许**在不改源码**的前提下临时追加豁免（也给了自动化测试一条可操作路径）。

> 说明：环境变量是**辅助通道**，正式登记新豁免仍以改源码 `AUTO_EXEMPT_FILES` 为准。

### 5.5 清理后的正确做法（写进源码注释）

今后某文件若再次出现真实的客户端入参裸解析：

1. **优先修代码** —— 走 `src/lib/api/pagination.ts` 的 helper；
2. 实在无法迁移（例如解析 env / 上游协议字段）→ 走 **`ALLOWLIST` 逐项锚点豁免**（附具体理由）；
3. 只有「整个文件都不适用扫描」才登记进 `AUTO_EXEMPT_FILES`（整条路径型）。

---

## 6. 测试

### 6.1 新增测试文件 `scripts/guard-stale.test.mjs`（12 例）

覆盖 `scripts/lib/guard-stale.mjs` 的**每一个导出**：

- `STALE_REASON` / `STALE_REASON_TEXT`：常量齐全 + 每个原因都有中文说明；
- `detectStaleExemptions`：三种原因互斥归因、缺省字段语义、空输入不抛错；
- `detectListDrift`：双向漂移、空清单、缺省参数；
- `detectStaleAnchors`（R349-C 新增）：`anchor-missing` / `anchor-unused` / 优先级 / 空输入；
- `formatStaleLines`：空清单计数、锚点原文必须出现；
- `formatDriftLines`：双向漂移 + 「仅信息」标注。

### 6.2 `scripts/check-numeric-parse.test.mjs` 新增 19 例（R349-C）

- `parseArgs`：`--check-anchor-stale` 解析正确且**默认关闭**；
- `detectStaleAllowlistAnchors`：`anchor-missing` / `anchor-unused` / 锚点真实生效 / 文件缺失；
- `computeExitCode`：默认不判红、显式开关才判红、**两个开关正交**；
- CLI：默认（无参数 / `--check` / `--json`）不因锚点腐化判红；`--check-anchor-stale` 判红；与 `--check-stale` 正交；
- **绝不自动删除**：检测前后源码字节级不变 + 仓库无落盘清单文件；
- `autoExemptFromEnv`：环境变量注入解析；
- 真实仓库：当前 `ALLOWLIST` 5 条锚点全部真实生效；`--check-anchor-stale` exit 0。

### 6.3 既有用例改造（5 例）

原先 5 个用例依赖「源码里存在 11 条 `AUTO_EXEMPT_FILES`」。清理后改为**通过环境变量注入**验证**机制本身**仍然有效
（既保住覆盖，又不把用例绑死在一个已被人工清空的清单上）：

| 用例 | 改造后 |
|---|---|
| `runCheck: T988 已处理文件自动豁免` | → `路径型自动豁免机制仍可用`（注入一条，且反向断言「不注入时同文件必须报出」） |
| `runCheck: 两棵树同名文件不互相豁免` | 注入 `src/app/api/tasks/route.ts` → 根树豁免、前端树仍报出 |
| `CLI 默认（--check）与无参数退出码均为 0` | 注入一条**腐化**豁免 → 默认仍 exit 0 |
| `CLI --check-stale —— 存在腐化豁免则非 0` | 注入一条**腐化**豁免 → 非 0 |
| `CLI --check-stale —— 无腐化豁免时 exit 0` | 注入两条**有真实命中**的豁免 → 0 |
| `CLI --prune-stale —— 只打印不落盘` | 注入一条腐化豁免 → 只打印 + 源码不变 + 无落盘文件 |

> 另新增：`R349-C 真实仓库: AUTO_EXEMPT_FILES 已清空（11 → 0 条），且无残留腐化条目`。

### 6.4 红→绿验证

新用例在旧实现下**确实红**：

```
# RED：临时还原 scripts/lib/guard-stale.mjs 到 R348-A 版本
$ node --test scripts/check-numeric-parse.test.mjs
not ok 1 - scripts/check-numeric-parse.test.mjs
# pass 0
# fail 1

$ node --test scripts/guard-stale.test.mjs
not ok 1 - scripts/guard-stale.test.mjs
# pass 0
# fail 1

# GREEN：恢复 R349-C 实现
$ node --test scripts/check-numeric-parse.test.mjs
# tests 57   # pass 57   # fail 0
$ node --test scripts/guard-stale.test.mjs
# tests 12   # pass 12   # fail 0
```

### 6.5 测试文件清单（显式，不使用通配符）

`scripts/ci/run-script-tests.cjs` 采用**磁盘实测分层**（不写死通配符），本轮新增的 `scripts/guard-stale.test.mjs`
由 `discover()` 自动纳入 `node:test` 层：

- `scripts/guard-stale.test.mjs` ← **本轮新增**
- `scripts/check-numeric-parse.test.mjs` ← 本轮修改

---

## 7. 验收结果

| 验收项 | 命令 | 期望 | 实测 |
|---|---|---|---|
| 脚本单测层 | `node scripts/ci/run-script-tests.cjs` | `# fail 0` | **✅ `# tests 533 / # pass 533 / # fail 0`**（exit 0） |
| 常规检查 | `node scripts/check-numeric-parse.mjs --check` | exit 0 | **✅ exit 0** |
| 腐化检查 | `node scripts/check-numeric-parse.mjs --check-stale` | exit 0 | **✅ exit 0** |
| 锚点腐化检查（新增） | `node scripts/check-numeric-parse.mjs --check-anchor-stale` | exit 0 | **✅ exit 0** |
| 默认行为 | `node scripts/check-numeric-parse.mjs` | exit 0 | **✅ exit 0** |
| 依赖 | — | 零新增依赖 | **✅** 未改 `package.json` / lockfile |
| Git | — | 禁止 commit/add/reset/clean | **✅** 只做了文件编辑（`git stash push/pop` 仅用于红→绿验证，未提交） |

---

## 8. 遗留问题（不在本轮范围，建议后续任务处理）

1. **`env-catalog` 的 `LEGACY_ONLY`（21 条）没有腐化检测** —— 这是盘点中发现的**最后一块白名单腐化盲区**。
   实测：`EMAIL_ALERTING_ENABLED` 已在源码中被直接引用，说明「编排层不再消费、但登记项还在」的情形真实存在。
   建议：给 `check-env-example.mjs` 加一条「登记项是否仍被编排层引用」的检测（**只报告，不自动删**）。
2. **`env-catalog` 多登记方向只出 `ℹ` 信息、不判红** —— `GROUPS` 里若有条目已无人消费，同样静默。
3. **i18n 基线有 108 条「已不再缺失」的过期条目** —— 已有检测（`--update` 提示），但基线尚未收缩，属人工动作。
4. **`scripts/check-image-loading.mjs` 的 `FILES` 漂移只出信息、不判红** —— 与 R349-C 的默认口径一致（保持向后兼容），
   若要 CI 卡口需另开显式开关（本次未做，避免影响既有 CI 行为）。
5. **`--check-anchor-stale` 尚未接入 CI workflow** —— 本轮**未改 `.github/**`**（禁改范围）。
   建议下一轮在 `.github/workflows/ci.yml` 的脚本单测/质量门禁 job 里追加：
   `node scripts/check-numeric-parse.mjs --check-anchor-stale`（当前已 exit 0，可直接接入）。
6. **`ALLOWLIST` 目前仍在源码里** —— R347-C 报告曾建议「拆到独立配置文件」，本轮**维持不拆**：
   拆分会改变路径基准，锚点路径一旦漂移反而更容易误伤；当前 5 条规模极小，留在同文件内更安全。
