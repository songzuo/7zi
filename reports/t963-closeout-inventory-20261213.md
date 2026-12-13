# T963 收口归口清单 — 未提交改动全量盘点（2026-12-13）

> **执行时间**：2026-12-13 11:08–11:25（Asia/Shanghai）
> **执行时 HEAD**：`adb3a1a141`（`feat(T953): CI 门禁软化台账——结构化登记 38 处 continue-on-error 并加守护校验`）
> **分支**：`main`（未 commit，未 push）
> **执行者**：T963（开发子代理，**只读核查 + 补报告**）
> **本轮自身新增**：`T957_报告.md`、`T958_报告.md`、本文件 `reports/t963-closeout-inventory-20261213.md`
> **铁律遵守**：本轮**未执行**任何 `git add` / `commit` / `push` / `reset` / `clean` / `stash` / `revert`；**未修改**任何源码 / 测试 / 配置文件。

---

## 〇、给主管的三句话

1. **可以立刻安全提交的**：`T957`（6 个测试文件，172 例绿）、`T958`（route.ts + 33 例绿）、`T959`（4 个文档，索引自检通过）、`T962`（依赖探测，38 例绿）—— 共 4 组，纯增量，不触碰任何共享文件。
2. **必须等 T960 修完再提交的**：`T952` 告警系统 —— 现有 **22 例红**（17 + 3 + 2，分布在 3 个文件），红的是**既有测试文件**不是新文件，且**错误在源码侧**（`alerter.ts:580` 抛错逻辑），修源码会动到已被其他路依赖的接口。
3. **有 11 个文件不属于任何开发路**，是 cron 巡检产物（8 个）+ 调度器状态快照（3 个）—— 这批**建议不入库**，但**归档/删除需要主人批准**（见 §四）。另有 `DEV_TASKS_20261213_1014_R179.md`（任务书）与 `reports/t956-...` 需单独处理，详见 §三组 6/组 8。

---

## 一、完整未提交改动表（43 项，逐条核对 `git status --porcelain -uall`）

> 快照时间 **11:25:33**。工作区在核查期间有并发 worker 写入（T962 于 11:21 落盘其报告），故本表以 11:25 的最新快照为准。早期 11:19 快照为 40 行，差额 2 项含 `reports/t962-health-dependency-probe-20261213.md`（T962 报告，11:21 落盘），本表已补列（#43）。

### 1.1 已修改（M）—— 11 项

| # | 文件 | 归属任务号 | 状态 | 建议处置 |
|---|---|---|---|---|
| 1 | `docs/API.md` | **T959** | 🟢 绿 | ✅ **可提交**（纯文档 + 1 条本地链接修复，已验证目标存在） |
| 2 | `docs/CHANGELOG.md` | **T959** | 🟢 绿 | ✅ **可提交** |
| 3 | `docs/DEPLOYMENT.md` | **T959** | 🟢 绿 | ✅ **可提交** |
| 4 | `docs/INDEX.md` | **T959** | 🟢 绿 | ✅ **可提交**（`node scripts/gen-docs-index.mjs --check` 实跑通过：`✓ docs/INDEX.md 自动区块与磁盘现状一致`） |
| 5 | `src/app/api/health/route.ts` | **T958** | 🟢 绿 | ✅ **可提交**（+84/-13；33 例新测 + 13 例既有 `route.test.ts` 全绿） |
| 6 | `src/lib/monitoring/health.ts` | **T962** | 🟢 绿 | ⚠️ **需确认归属后提交** —— 11:19 时新出现于工作区，diff 含 `checkDependencies` 依赖维度接入；38 例新测全绿 |
| 7 | `src/lib/monitoring/index.ts` | **T962** | 🟢 绿 | ⚠️ 同上 |
| 8 | `src/lib/performance/alerting/alerter.ts` | **T952** | 🔴 **红（待 T960 修）** | ❌ **暂不可提交** —— 源码变更引入 `Alert level undefined is below minimum level warning` 抛错 |
| 9 | `src/lib/performance/alerting/channels/index.ts` | **T952** | 🔴 红（依赖 #8） | ❌ 暂不可提交 |
| 10 | `src/lib/performance/alerting/index.ts` | **T952** | 🔴 红（依赖 #8） | ❌ 暂不可提交 |
| 11 | `tests/integration/alert-system-edge-cases.test.ts` | **T952** | 🔴 **红（待 T960 修）** | ❌ 暂不可提交 —— 该文件被改了 import 路径（`7zi-frontend/...` → `src/...`）与字段名（`value`→`currentValue`、`severity`→`level`），**改的是既有测试**，与新源码不同步 |

### 1.2 未跟踪（??）—— 32 项

| # | 文件 | 归属任务号 | 状态 | 建议处置 |
|---|---|---|---|---|
| 12 | `T957_报告.md` | **T963**（本轮） | 🟢 绿 | ✅ **可提交** |
| 13 | `T958_报告.md` | **T963**（本轮） | 🟢 绿 | ✅ **可提交** |
| 14 | `T959_报告.md` | **T959** | 🟢 绿 | ✅ **可提交**（已存在，本轮只复核未重写） |
| 15 | `tests/server/T957-auth.test.ts` | **T957** | 🟢 绿 | ✅ **可提交**（28 例） |
| 16 | `tests/server/T957-config.test.ts` | **T957** | 🟢 绿 | ✅ **可提交**（24 例） |
| 17 | `tests/server/T957-handlers.test.ts` | **T957** | 🟢 绿 | ✅ **可提交**（45 例） |
| 18 | `tests/server/T957-helpers.ts` | **T957** | 🟢 绿 | ✅ **可提交**（共享工具，`Module._load` CJS 钩子） |
| 19 | `tests/server/T957-jwt-secret.test.ts` | **T957** | 🟢 绿 | ✅ **可提交**（17 例） |
| 20 | `tests/server/T957-room-manager.test.ts` | **T957** | 🟢 绿 | ✅ **可提交**（33 例） |
| 21 | `tests/server/T957-server.test.ts` | **T957** | 🟢 绿 | ✅ **可提交**（25 例） |
| 22 | `src/app/api/health/__tests__/T958-health-metrics.test.ts` | **T958** | 🟢 绿 | ✅ **可提交**（33 例） |
| 23 | `src/app/api/health/detailed/__tests__/T962-dependency-probe.test.ts` | **T962** | 🟢 绿 | ⚠️ 需确认归属后提交（38 例全绿） |
| 24 | `src/lib/monitoring/dependency-health.ts` | **T962** | 🟢 绿 | ⚠️ 需确认归属后提交（**11:11 才落盘的新文件**，11:16 后 tsc 归零） |
| 25 | `src/lib/performance/alerting/channels/telegram.ts` | **T952** | 🟡 **零测试** | ❌ 暂不可提交 —— 新增 232 行，**无任何测试文件** |
| 26 | `src/lib/performance/alerting/channels/webhook.ts` | **T952** | 🟡 **零测试** | ❌ 暂不可提交 —— 新增 159 行，**无任何测试文件** |
| 27 | `scripts/maintenance/dep-drift-table.mjs` | **T956** | 🟢 只读脚本 | ⚠️ 建议随 T956 报告一起提交（`reports/t956-...` 尚未提交） |
| 28 | `scripts/maintenance/dep-usage-scan.mjs` | **T956** | 🟢 只读脚本 | ⚠️ 同上 |
| 29 | `reports/t956-dep-drift-and-usage-20261213.md` | **T956** | 🟢 报告 | ⚠️ 同上 |
| 30 | `DEV_TASKS_20261213_1014_R179.md` | **任务书** | 🟢 | ⚠️ 单独提交或归档 —— 属主管派单文件，不属任何开发路成果 |
| 31 | `cron-reports/build-report.md` | cron 巡检 | 🟢 | ⚠️ **需主人批准**（是否入库，见 §四） |
| 32 | `cron-reports/dependency-audit.md` | cron 巡检 | 🟢 | ⚠️ **需主人批准** |
| 33 | `cron-reports/eslint-output.txt` | cron 巡检 | 🟢 | ⚠️ **需主人批准** |
| 34 | `cron-reports/i18n-report.md` | cron 巡检 | 🟢 | ⚠️ **需主人批准** |
| 35 | `cron-reports/lint-report.md` | cron 巡检 | 🟢 | ⚠️ **需主人批准** |
| 36 | `cron-reports/prettier-output.txt`（193 KB） | cron 巡检 | 🟢 | ⚠️ **需主人批准**（大文件，噪声高） |
| 37 | `cron-reports/prettier-src-output.txt`（85 KB） | cron 巡检 | 🟢 | ⚠️ **需主人批准** |
| 38 | `cron-reports/tsc-output.txt`（50 B，空） | cron 巡检 | 🟢 | ⚠️ **需主人批准**（内容为空，建议不入库） |
| 39 | `state/scheduler-state-20261213-0604.md` | 调度器 | 🟢 | ⚠️ **需主人批准**（运行状态快照） |
| 40 | `state/scheduler-state-20261213-1004.md` | 调度器 | 🟢 | ⚠️ **需主人批准** |
| 41 | `state/scheduler-state-20261213-1104.md` | 调度器 | 🟢 | ⚠️ **需主人批准** |
| 42 | `reports/t963-closeout-inventory-20261213.md` | **T963**（本轮） | 🟢 | ✅ 可提交 |
| 43 | `reports/t962-health-dependency-probe-20261213.md` | **T962** | 🟢 绿 | ⚠️ 需确认归属后提交（11:21 落盘，38 例全绿） |

> 计数说明：`git status --porcelain -uall` 在 11:25:33 输出 **42 行**（11 M + 31 ??）；上表 #1–#42 与之对应，#43 为同批并发落盘的 T962 报告（表内单独标注）。早期 11:19 快照为 40 行，差额含 T962 报告于 11:21 落盘。**以 `git status` 实际输出为准，主管提交前请再跑一次 `git status --porcelain -uall` 核对。**

### 1.3 `git diff --stat` 核对（11:19:22）

```
 docs/API.md                                       |  12 +-
 docs/CHANGELOG.md                                 |  10 +-
 docs/DEPLOYMENT.md                                |  10 +-
 docs/INDEX.md                                     |  10 +-
 src/app/api/health/route.ts                       |  84 ++++++-
 src/lib/monitoring/health.ts                      |  46 +++++-
 src/lib/monitoring/index.ts                       |  13 ++
 src/lib/performance/alerting/alerter.ts           | 266 +++++++++++++++++++++-
 src/lib/performance/alerting/channels/index.ts   |   9 +
 src/lib/performance/alerting/index.ts             |   6 +
 tests/integration/alert-system-edge-cases.test.ts |  34 +--
 11 files changed, 464 insertions(+), 36 deletions(-)
```

**已跟踪文件 11 个 = 上表 1.1 的 11 项，一一对应，无遗漏。**

---

## 二、测试现状表（全部为 T963 实跑，非转述）

| 套件 | 命令 | Test Files | Tests | passed | failed | 判定 |
|---|---|---|---|---|---|---|
| **T957** `tests/server/` | `npx vitest run tests/server/` | **6** | **172** | **172** | **0** | 🟢 全绿（跑 2 遍，两遍均 172/172） |
| **T958** `src/app/api/health/__tests__/T958-health-metrics.test.ts` | `npx vitest run src/app/api/health/__tests__/T958-health-metrics.test.ts` | **1** | **33** | **33** | **0** | 🟢 全绿 |
| **T958 回归** 既有 `route.test.ts` | `npx vitest run src/app/api/health/__tests__/route.test.ts` | **1** | **13** | **13** | **0** | 🟢 未回归 |
| **T952** `tests/integration/alert-system-edge-cases.test.ts` | `npx vitest run tests/integration/alert-system-edge-cases.test.ts` | **1** | **50** | **33** | **17** | 🔴 **红** |
| **T952** `src/lib/performance/alerting/alerter.test.ts` | `npx vitest run src/lib/performance/alerting/alerter.test.ts` | **1** | **58** | **55** | **3** | 🔴 **红** |
| **T952** `src/lib/performance/alerting/channels/email.test.ts` | `npx vitest run src/lib/performance/alerting/channels/email.test.ts` | **1** | **10** | **8** | **2** | 🔴 **红** |
| **T962** `src/app/api/health/detailed/__tests__/T962-dependency-probe.test.ts` | `npx vitest run ...` | **1** | **38** | **38** | **0** | 🟢 全绿 |

### 2.1 汇总

| 口径 | 数字 |
|---|---|
| T957 + T958 两套件合计 | **7 files / 205 tests 全绿** ← 此前主管提到的「205 例全绿」即此数（172 + 33），**单 T957 实为 172 例**，非 205 |
| 告警系统（T952）红例合计 | **22 例红**（17 + 3 + 2），分 3 个文件 —— 与调度器状态快照「22 例红」吻合 ✅ |
| 告警系统绿例 | **96 例**（33 + 55 + 8） |
| T952 新增通道测试 | **0**（`channels/{webhook,telegram}.test.ts` **不存在**） |
| `tsc --noEmit`（`NODE_OPTIONS=--max-old-space-size=4096`） | **0 error**（11:16 后实跑，`grep -c "error TS"` = 0） |

### 2.2 告警套件的 22 条红灯清单（T960 修复时请直接用）

**A. `tests/integration/alert-system-edge-cases.test.ts` — 17 failed / 33 passed**

典型错误：`Error: Alert level undefined is below minimum level warning` @ `src/lib/performance/alerting/alerter.ts:580`

| # | 失败用例 |
|---|---|
| 1 | Rule State Edge Cases → should handle rules with zero cooldown |
| 2 | Complex Trigger Scenarios → should handle cascading thresholds correctly |
| 3 | Concurrent Alert Handling → should handle race condition in suppression check |
| 4 | Concurrent Alert Handling → should handle concurrent send operations on same metric |
| 5 | Null/Undefined Values → should handle undefined context |
| 6 | Null/Undefined Values → should handle null context |
| 7 | Null/Undefined Values → should handle empty context object |
| 8 | Special Number Values → should handle very small decimal values |
| 9 | String Edge Cases → should handle empty string in message |
| 10 | String Edge Cases → should handle very long message |
| 11 | String Edge Cases → should handle special characters in metric name |
| 12 | Context Edge Cases → should handle deeply nested context |
| 13 | Context Edge Cases → should handle context with circular reference safely |
| 14 | Context Edge Cases → should handle context with special values |
| 15 | Suppression Edge Cases → should handle suppression with empty deduplicateBy array |
| 16 | Aggregation Edge Cases → should handle aggregation with zero window |
| 17 | Aggregation Edge Cases → should handle multiple aggregations correctly |

**B. `src/lib/performance/alerting/alerter.test.ts` — 3 failed / 55 passed**

| # | 失败用例 | 错误 |
|---|---|---|
| 18 | PerformanceAlerter → should allow alerts after suppression window expires | `expected 'suppressed' to be 'active'` |
| 19 | Edge Cases → should update existing alert occurrence count | `expected 1 to be 2` |
| 20 | Edge Cases → should update existing alert values | `expected 1 to be 2` |

**C. `src/lib/performance/alerting/channels/email.test.ts` — 2 failed / 8 passed**

| # | 失败用例 | 错误 |
|---|---|---|
| 21 | EmailChannel send → should handle send errors | `TypeError: Cannot set properties of undefined (setting 'mailer')` |
| 22 | EmailChannel test → should handle test failures | `TypeError: Cannot set properties of undefined (setting 'mailer')` |

**根因诊断（供 T960，仅定位不修复）**：B 组 3 条红灯高度指向新源码的抑制窗口口径变更——`PerformanceAlerter` 构造时 `suppressionConfig.windowMs` 初始化为 `DEFAULT_ALERTING_CONFIG.suppressionWindow`（300000），且仅当传入 `config.suppression` 时才覆盖；测试以 `suppressionWindow: 100`（`alerter.test.ts:174`）/`suppressionWindow: 0`（:573/:692/:734）构造，`shouldSuppress` 优先取 `suppressionConfig.windowMs`（300000>0），导致 150ms 后仍被抑制（`expected 'suppressed' to be 'active'`），且重复告警在抑制分支提前返回、`occurrenceCount` 未递增（`expected 1 to be 2`）。`updateConfig` 同样仅在 `'suppression' in config` 时同步，未把旧字段 `suppressionWindow` 同步进 `suppressionConfig.windowMs`。这属于源码侧兼容回归，T960 应在源码修复口径同步（或明确废弃旧字段并同步改测试），不要只改断言迎合。

---

## 三、提交建议分组

> 每组一个 commit，**不 push**（按铁律）。分组按「文件范围互不重叠 + 状态一致」划分，确保任何一个 commit 落地后仓库都是可运行的绿态。

### 组 1 —— T957：`server/` 实时服务零测试补齐 ✅ 可提交

**文件**（8 个，全为新增，零风险）：
```
tests/server/T957-auth.test.ts
tests/server/T957-config.test.ts
tests/server/T957-handlers.test.ts
tests/server/T957-helpers.ts
tests/server/T957-jwt-secret.test.ts
tests/server/T957-room-manager.test.ts
tests/server/T957-server.test.ts
T957_报告.md
```

**commit message 草案**：
```
test(T957): 补齐 server/ 实时服务零测试——六模块 172 例全绿

为 server/lib/{config,jwt-secret,room-manager,auth,handlers,server}.js
补齐单元测试，六个模块从 0 覆盖到 100%，共 172 例全绿（定向跑两遍）。
覆盖正常路径与边界（空参、超长输入、非法 token、并发加入、
房间清理计时器、心跳超时），只 mock 外部世界（jsonwebtoken /
socket.io / crypto），不真起监听端口、不发真实网络请求。

怪癖如实锁定未改：模块加载期常量捕获、allowDemoMode 严格等于 true、
room:join/doc:open 缺参不校验、applyOperation 对 null 不抛错等 18 条。

产出 T957_报告.md（结论表 / 明细 / 怪癖 / 未覆盖 / 合规声明）。
未改 server/lib/*.js 任何一行。
```

### 组 2 —— T958：健康检查口径修正 ✅ 可提交

**文件**（3 个）：
```
src/app/api/health/route.ts
src/app/api/health/__tests__/T958-health-metrics.test.ts
T958_报告.md
```

**commit message 草案**：
```
fix(T958): 修正健康检查口径——内存上限可配置、版本号不再造假

内存上限由硬编码 512MB 改为读 HEALTH_MEMORY_LIMIT_MB（正整数校验，
非法/缺省回退 512，0 表示不判定上限），消除容器实际 limit 无关时的误报。

版本号优先级改为 APP_VERSION → npm_package_version → package.json
version → 'unknown'，移除与实际 1.14.4 不符的假版本号 '1.0.6'。

新增 T958-health-metrics.test.ts 33 例（env 解析边界 / 版本优先级 /
warning 阈值边界 / 缓存 TTL / HEAD 无 body / 错误路径 503），
既有 route.test.ts 13 例复跑无回归。未新增 DB/Redis 探测。

产出 T958_报告.md（含改前改后行为对照表）。
```

### 组 3 —— T959：双轨文档横幅 ✅ 可提交

**文件**（5 个，全为文档，零风险）：
```
docs/DEPLOYMENT.md
docs/CHANGELOG.md
docs/API.md
docs/INDEX.md
T959_报告.md
```

**commit message 草案**：
```
docs(T959): docs/ 三份副本加统一归档横幅并同步索引标注

DEPLOYMENT / CHANGELOG / API 三份 docs/ 副本顶部加同一模板横幅，
指明根目录为现行版、本副本为归档留存、快照时间与应以哪份为准；
docs/INDEX.md 四处条目同步加「归档副本」标注并补快照时间。
顺带修复 docs/API.md 一条失效本地链接（指向 archive/reports-2026-10/，
已验证目标存在）。gen-docs-index.mjs --check 通过，本地链接 0 失效。
```

### 组 4 —— T962：依赖探测（DB/Redis）⚠️ 需先确认归属

**文件**（5 个）：
```
src/lib/monitoring/dependency-health.ts
src/lib/monitoring/health.ts
src/lib/monitoring/index.ts
src/app/api/health/detailed/__tests__/T962-dependency-probe.test.ts
reports/t962-health-dependency-probe-20261213.md
```

**commit message 草案**：
```
feat(T962): 健康检查接入 DB/Redis 依赖维度探测

新增 dependency-health.ts 探测数据库与 Redis 依赖状态，
detailedHealthCheck 顶层 status 在依赖 down 时降级为 error，
未配置（not_configured）只记 degraded 不污染顶层判定，
探测自身异常时降级为未配置不拖垮健康检查。
新增 T962-dependency-probe.test.ts 38 例全绿。报告见 reports/t962-health-dependency-probe-20261213.md（依据 reports/e3-observability-20261213.md §2/缺口 L3）。
```

> ⚠️ **提交前请主管确认**：这组文件于 11:11–11:21 并发落盘；其自有报告 `reports/t962-health-dependency-probe-20261213.md` 说明依据为 `reports/e3-observability-20261213.md` §2/缺口 L3，归属已可自证，但它不在 R179 任务书（`DEV_TASKS_20261213_1014_R179.md`）范围内。**建议主管确认后与组 1–3 一并收口提交。**

### 组 5 —— T952：告警系统 🔴 暂缓，等 T960

**文件**（5 个）：
```
src/lib/performance/alerting/alerter.ts
src/lib/performance/alerting/channels/index.ts
src/lib/performance/alerting/index.ts
src/lib/performance/alerting/channels/telegram.ts
src/lib/performance/alerting/channels/webhook.ts
tests/integration/alert-system-edge-cases.test.ts
```

**处置**：**不提交**。等 T960 修完 22 条红灯、且 `channels/{webhook,telegram}.test.ts` 补齐后再走组 5。commit message 草案留待 T960 交付时定。

### 组 6 —— T956：依赖漂移审计（只读脚本 + 报告）⚠️ 建议提交

**文件**（3 个）：
```
scripts/maintenance/dep-drift-table.mjs
scripts/maintenance/dep-usage-scan.mjs
reports/t956-dep-drift-and-usage-20261213.md
```

**commit message 草案**：
```
chore(T956): 新增依赖漂移对照与未使用依赖静态扫描脚本

dep-drift-table.mjs 输出根/前端/botmem/vendor 四份清单漂移对照；
dep-usage-scan.mjs 扫描静态/动态/require/类型引用区分依赖真实使用情况。
均为只读脚本，不删依赖、不改锁文件。报告登记 5 项真未使用候选
（hono、@hono/node-server、bull、redis 等）与 1 项声明位置错误（socket.io），
均留待批准后处置。
```

### 组 7 —— 巡检产物与状态快照 ⚠️ 需主人批准后再决定入库与否

**文件**（11 个）：
```
cron-reports/build-report.md
cron-reports/dependency-audit.md
cron-reports/eslint-output.txt
cron-reports/i18n-report.md
cron-reports/lint-report.md
cron-reports/prettier-output.txt
cron-reports/prettier-src-output.txt
cron-reports/tsc-output.txt
state/scheduler-state-20261213-0604.md
state/scheduler-state-20261213-1004.md
state/scheduler-state-20261213-1104.md
```

**建议**：**不入库**（移到 `reports/` 下另存、或直接 `.gitignore`）。理由：这些是机器巡检产物与调度器内部状态，对协作价值低，且 `prettier-output.txt` 单文件 193 KB 会永久留在 git 历史里。**是否删除/归档需主人批准**（本轮未做任何处置）。

### 组 8 —— 任务书与本轮归口报告 ✅ 可提交（低优先级）

**文件**（4 个）：
```
DEV_TASKS_20261213_1014_R179.md
reports/t963-closeout-inventory-20261213.md
```
（`T957_报告.md` / `T958_报告.md` 已分别在组 1 / 组 2）

**commit message 草案**：
```
docs(T963): 归档 R179 任务书并补齐 T957/T958 收口报告与归口清单

DEV_TASKS_20261213_1014_R179.md 为 R179 派单原文；
t963-closeout-inventory 盘点工作区全部未提交改动、测试现状、
提交分组与风险表，为主管收口提供依据。
```

---

## 四、风险与阻塞表

| # | 风险项 | 涉及文件 | 级别 | 需要谁批准 | 说明 |
|---|---|---|---|---|---|
| R1 | **告警系统 22 例红** | `alerter.ts` + 3 个测试文件 | 🔴 高 | —（T960 修） | 提交会让 CI 红。典型错 `alerter.ts:580` 抛 `Alert level undefined is below minimum level warning` |
| R2 | **`alerter.test.ts`（3 红）与 `email.test.ts`（2 红）为已跟踪且工作区未改动的既有测试** | `src/lib/performance/alerting/alerter.test.ts`、`channels/email.test.ts` | 🔴 高 | —（T960 修） | `git status` 未列出这两个文件，即打开的工作区版本与 HEAD 一致；但 `alerter.ts` 有未提交改动，故 3 条 alerter 红灯可能是新源码引入（含 §2.2 根因诊断），2 条 email 红灯（`nodemailer.default.createTransport()` mock 形态）则与本次 `alerter.ts` diff 无直接关系，属既有脆弱点。**T960 修复时应先对 HEAD 基线复跑确认归因，不要把全部 22 红都归给 T952 新改动。** |
| R3 | **新增通道零测试** | `channels/telegram.ts`(232 行)、`channels/webhook.ts`(159 行) | 🟡 中 | —（T960 补测） | 共 391 行新代码，`channels/{webhook,telegram}.test.ts` 不存在 |
| R4 | **`tests/integration/alert-system-edge-cases.test.ts` 被改了 import 路径** | 同上 | 🟡 中 | —（T960 核对） | diff 把 `../7zi-frontend/src/lib/performance-monitoring/alerting/*` 改为 `../../src/lib/performance/alerting/*`，并改了字段名 `value`→`currentValue`、`severity`→`level`。**改的是既有测试的断言**，需 T960 确认新字段名是最终契约 |
| R5 | **T962 不在 R179 任务书范围** | 组 4 的 5 个文件 | 🟡 中 | **主管确认** | 11:11–11:21 并发落盘；其自有报告称依据 e3 可观测性缺口 L3，归属可自证，但不属 R179 A/B/C 三路。建议确认后单独成组提交 |
| R6 | **批量归档/删除巡检产物** | `cron-reports/**`（8 个）、`state/*`（3 个） | 🟡 中 | **主人批准** | 涉及删除或移动 11 个文件。本轮**未做任何处置** |
| R7 | **`prettier-output.txt` 193 KB 入库** | `cron-reports/prettier-output.txt` | 🟡 中 | **主人批准** | git 历史不可逆，建议不入库 |
| R8 | **删依赖 / 改锁文件** | `package.json`、`pnpm-lock.yaml` | 🟡 中 | **主人批准** | T956 报告列出 5 项真未使用候选（`hono`、`@hono/node-server`、`bull`、`redis` 等）+ 1 项声明位置错误（`socket.io` 在 devDeps）。**本轮工作区未出现 `package.json` / 锁文件改动**，即 T956 未动手删 —— 保持现状即安全 |
| R9 | **删 `node_modules` / 批量归档 md** | — | 🟢 低 | **主人批准** | 本轮工作区**未出现**此类改动，无风险 |
| R10 | **并发 worker 同时写工作区** | `src/lib/monitoring/**`、`src/app/api/health/detailed/**` | 🟡 中 | **主管注意** | 核查期间（11:11）`dependency-health.ts` 落盘且处于半写状态，导致一次 `tsc` 假失败（5 条语法错误），11:16 后归零。**提交前建议暂停其它 worker 或统一静默窗口** |
| R11 | **`docs/API.md` 链接修复指向 `archive/reports-2026-10/`** | `docs/API.md` | 🟢 低 | — | 已验证目标文件存在（`archive/reports-2026-10/REACT_COMPILER_OPTIONAL_IMPLEMENTATION.md`），相对 `docs/API.md` 可解析 ✅ |
| R12 | **T958 版本优先级被调换** | `src/app/api/health/route.ts` | 🟢 低 | —（知情即可） | 改前 `npm_package_version` 优先，改后 `APP_VERSION` 优先。同时设了两个 env 的部署，探针显示版本会变。**这是任务书明确要求**，但属行为变更 |
| R13 | **T958 未覆盖 `detailed/route.ts`** | `src/app/api/health/detailed/route.ts` | 🟢 低 | — | 该文件仍用旧的 `NEXT_PUBLIC_SENTRY_RELEASE ?? 'unknown'` 版本口径，与 T958 修好的根 route **口径不一致**。任务书未要求改它。建议另立项 |
| R14 | **T958 既有测试 `T846-health.test.ts` / `contract-R155.test.ts` 未跑** | `src/app/api/health/__tests__/` | 🟢 低 | **主管** | 任务书只要求复跑 `route.test.ts`（已跑，13 绿）。这两个既有测试也断言健康检查行为，**收口时建议补跑**再提交组 2 |
| R15 | **T957「超限房间」要求无法满足** | `server/lib/room-manager.js` | 🟢 低 | —（知情即可） | 源码**无任何房间人数上限**概念，任务书该项在不改源文件的前提下无法编写。已用「100 人并发加入」覆盖并发维度。**非漏测，是功能不存在** |
| R16 | **T957 任务书点名的「createRequire 坑」实际不存在** | — | 🟢 低 | —（知情即可） | 实测 `import x from '.../config.js'` **能**取到 `module.exports`（Vite CJS 互操作同时给具名导出 + default）。真正拦路的是「`vi.mock` 拦不住 CJS 内部 `require`」，已用 `Module._load` 钩子解决。详见 `T957_报告.md` §三 |

---

## 五、本轮（T963）自身合规声明

1. **未执行任何 git 写操作**：全程未运行 `git add` / `commit` / `push` / `reset` / `clean` / `stash` / `revert` / `checkout` / `restore` / `worktree`。只运行 `git status` / `git diff` / `git show` / `git log` / `git ls-files` / `git check-ignore` / `git rev-parse`（只读）。
2. **未修改任何源码 / 测试 / 配置文件**：本轮唯一写操作 = 新增 3 个报告文件（`T957_报告.md`、`T958_报告.md`、`reports/t963-closeout-inventory-20261213.md`）。
3. **未触碰 T952 负责的文件**：`src/lib/performance/alerting/**` 与 `tests/integration/alert-system-edge-cases.test.ts` 本轮**只读**（`git diff` + 跑测试），**一行未改**，红灯原样保留给 T960。
4. **未跑全量 vitest**：只跑了 8 个定向命令（T957 套件 ×2、T958 套件、既有 `route.test.ts`、告警 edge-cases、alerter.test.ts、email.test.ts、T962 套件），全部为单文件/单目录定向。
5. **未跑全量 tsc 的替代品**：跑了 `npx tsc --noEmit`（带 `NODE_OPTIONS=--max-old-space-size=4096`，符合任务书第 5 条），结果 0 error。
6. **CJS 探针在仓库外**：CJS 互操作验证探针跑在 `/tmp/t963probe/`（独立 config + 符号链接借用 `node_modules`），**未在仓库内留下任何探针文件**，收尾已删除临时链接需求（未删仓库任何文件）。
7. **所有数字均实跑**：本清单所有 Test Files / Tests / passed / failed 数、`tsc` 错误数、文件行数、diffstat，均为 T963 本人于 2026-12-13 11:08–11:25 在 `/root/.openclaw/workspace` 实测所得，**未复制任何他人报告的数字**。
8. **并发状态如实记录**：核查期间检测到 T962 worker 于 11:11 写入工作区；本清单已在 §一 R5 / §四 R10 标注，未将其计入本轮成果。

---

## 附录 A · 快照后并发落盘（11:26 复核增补）

本清单主体快照时间 11:25:33（42 行 = 11 M + 31 ??）。11:26 复核时工作区变为 **47 行**，新增 5 个已修改文件（均为未暂存状态，`git status` 第二列 `M`）：

| 文件 | diffstat | 归属推测 | 处置建议 |
|---|---|---|---|
| `7zi-frontend/Dockerfile` | 17 +- | 并发 worker（疑似 T962 后续或新派单） | ⚠️ 提交前由主管确认归属；勿与组 1–3 混提 |
| `7zi-frontend/Dockerfile.optimized` | 11 +- | 同上 | ⚠️ 同上 |
| `7zi-frontend/Dockerfile.production-optimized` | 8 +- | 同上 | ⚠️ 同上 |
| `7zi-frontend/Dockerfile.production.optimized` | 11 +- | 同上 | ⚠️ 同上 |
| `7zi-frontend/package.json` | 1 + | 同上（疑似加一行依赖声明） | ⚠️ 需与锁文件一致性一并核对后再提 |

**结论不变**：组 1（T957）/组 2（T958）/组 3（T959）仍可零风险先行提交；组 5（T952）仍须等 T960；新增 5 文件单独立组、确认归属后再提。此事再次印证 R10（并发写入）——**建议主管在收口提交时设置短暂静默窗口，先跑 `git status --porcelain -uall` 以提交瞬间为准。**
