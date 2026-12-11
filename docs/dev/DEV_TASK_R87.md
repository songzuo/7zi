# DEV_TASK_R87 — 2026-11-06 20:13 开发任务记录（根树 SSOT）

> **轮次**：R87
> **任务书**：`DEV_TASKS_20261106_2013_R87.md`（仓库根目录）
> **调度器 cron**：`de175e7e`
> **本轮 worker**：T495 / T496 / T497
> **文档维护**：T497（docs-sync）
> **工作目录（唯一施工根）**：`/root/.openclaw/workspace`（根树 `src/**`，`package.json` v1.14.2）

---

## 1. 主管实跑基线（R87 根树 SSOT）

| 项 | 值 |
|---|---|
| 工作目录 | `/root/.openclaw/workspace`（根树 `src/**`） |
| 命令 | `npx vitest run src/lib src/app src/test` |
| 时间 | 2026-11-06 20:13 ~ 20:30（~17 分钟） |
| **total** | **15293** |
| **pass** | **15262** |
| **fail** | **18** |
| **pending** | **13** |

> 口径说明：以上数字为**主管实跑快照**，不是文档作者推测值。引用时必须带轮次（R87）与时间，
> 不得当作「实时基线」直接复用。统计口径与取数方法见
> [`docs/TESTING_COMMANDS.md`](../TESTING_COMMANDS.md) §7。

### 1.1 失败分布（根树实跑）

| 文件 | fail |
|---|---|
| `src/lib/websocket/__tests__/integration.test.ts` | 9 |
| `src/lib/websocket/__tests__/collaboration.test.ts` | 5 |
| `src/lib/websocket/__tests__/server.test.ts` | 3 |
| `src/lib/monitoring/__tests__/enhanced-anomaly-detector.test.ts` | 1 |
| **合计** | **18** |

---

## 2. 两棵树的 SSOT 结论（⚠️ 本轮最重要的规则变更）

仓库里同时存在两套前端源码：

| 树 | 路径 | `package.json` version | 是否进 CI 门禁 |
|---|---|---|---|
| **根树（SSOT）** | `/root/.openclaw/workspace/src/**` | **v1.14.2** | ✅ 是（`vitest.config.ts` root = `__dirname`，include = `src/**`、`app/**`、`tests/**`） |
| 影子树（历史副本） | `/root/.openclaw/workspace/7zi-frontend/src/**` | v1.14.1 | ❌ 否（自成闭环，不进根级构建 / 单测 / CI 门禁） |

**结论**：本轮起，所有 worker 一律在**根树 `/root/.openclaw/workspace/src`** 施工；
**禁止**在 `7zi-frontend/` 下改动任何文件。影子树上的成果**不会**进入 CI 发布物。

依据：
- 仓库既有结论 `T101_FRONTEND_TREE_SSOT.md`（根 `src/` 是唯一发布树）
- T494 的实测结论（见仓库根目录 `T494_报告.md`）

补充事实（2026-11-06 T497 实测）：

- 根树测试文件数（`src` + `app` + `tests` 下 `*.test.*` / `*.spec.*`）：**844**
- 影子树测试文件数（`7zi-frontend/src` + `7zi-frontend/tests`）：**262**
- 影子树 `package.json` 的 `name` 与根树同名（都是 `7zi-frontend`），极易误认，需用路径区分

---

## 3. R86 教训（T489~T493 改在影子树）

- **现象**：R86 轮次中，T489~T493 有 worker 把成果提交在影子树 `7zi-frontend/src/**`。
- **后果一**：成果**不进 CI**——根级 `vitest.config.ts` 只收集根树 `src/**` / `app/**` / `tests/**`，
  影子树自成闭环，CI 门禁看不到任何影子树改动。
- **后果二**：**基线不可比**——影子树有 13 条失败（audio / webhook / socket / storage / i18n / search / services，
  T493 未交付），这些失败不在根树基线里，跨树比较「失败数」没有意义。
- **本轮规则**：所有 worker 只在根树施工；影子树里的 13 条失败**本轮不处理**，
  登记待「影子树清理」专项（见 §6 全局遗留）。

---

## 4. 本轮三个 worker 的目标与结果

| worker | 类型 | 独占可写路径 | 目标 | 结果 |
|---|---|---|---|---|
| **T495-websocket-core** | Bug 修复 | `src/lib/websocket/**` | 17 fail（integration 9 + collaboration 5 + server 3）→ 0 | 见 `T495_报告.md`（仓库根目录）；本轮 T497 收工时该报告已落盘 |
| **T496-monitoring-anomaly** | Bug 修复 + 测试编写 | `src/lib/monitoring/**` | 1 fail（`enhanced-anomaly-detector` min severity 过滤）→ 0；另补当前零覆盖模块的测试 | 见 `T496_报告.md`（仓库根目录） |
| **T497-docs-sync** | 文档更新 | `docs/**`（不含 `docs/api/**`） | 同步 R87 状态 + 维护索引 + 修正 `docs/` 过期描述 | 本文档 + 索引维护 + 过期描述修正，见 `T497_报告.md` |

> 结果位说明：T495 / T496 的具体修复数与「修复后失败数」以各自 worker 的报告
> `T495_报告.md` / `T496_报告.md` 为准（**权威来源在 worker 报告，不在本文档**）。
> 本文档在 worker 报告落盘前不做推测式填写。

### 4.1 T495 失败清单（摘自任务书，根树实跑）

`src/lib/websocket/__tests__/collaboration.test.ts`（5 条，OT 变换语义）：

1. `should compose two operations` → `expected 10 to be +0`
2. `should compose operations with proper position adjustment` → `expected 5 to be 2`
3. `should handle two users editing same document` → 期望 `'Hello beautiful amazing world'`，实际 `'Hello beautiful worl amazingd'`
4. `should handle three users editing concurrently` → 期望 `'AXY ZBC'`，实际 `'AXBYCZ'`
5. `should handle conflicting deletions` → 期望 `''`，实际 `' '`

`src/lib/websocket/__tests__/integration.test.ts`（9 条，广播未送达 / OT 未应用）：

6. `should broadcast cursor updates to other users` → `expected 0 to be greater than 0`
7. `should handle cursor with selection` → 同上
8. `should broadcast selection updates to other users` → 同上
9. `should apply operations correctly` → 期望 `'Helloworld'`，实际 `'Hello'`
10. `should broadcast document operations to all users` → `expected 0 to be greater than 0`
11. `should maintain document revision numbers` → `expected +0 to be 5`
12. `should broadcast typing status` → `expected 0 to be greater than 0`
13. `should handle multiple users editing simultaneously` → `expected 0 to be greater than 0`
14. `should handle users joining and leaving rooms` → `expected false to be true`

`src/lib/websocket/__tests__/server.test.ts`（3 条）：

15. `should create server successfully` → `TypeError: () => ({ on: vi.fn(), to: ... })`（socket.io `Server` mock 形状不对）
16. `should return zero stats when no server exists` → 期望对象比实际少 1 个字段
17. `should transform insert and retain operations` → `expected 11 to be 10`

### 4.2 T496 失败清单（摘自任务书，根树实跑）

`src/lib/monitoring/__tests__/enhanced-anomaly-detector.test.ts`（1 条）：

- `should filter by min severity` → `AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times`
  → 按 `minSeverity` 过滤后，低严重度告警仍被发送（过滤发生在发送之后）。
  → 判定：这是**行为缺陷**，应改实现，不改断言。

第二目标：为 `src/lib/monitoring/` 下当前**零测试覆盖**的模块补测试（每文件 ≥8 条用例、
必须真实引用生产实现、禁止改 `vitest.config.ts`）。

---

## 5. 本轮之后，`docs/` 侧同步更新的口径

- 所有「测试全绿 / 覆盖率 X%」类描述，已在 `docs/` 内按**实测口径**改写或标注为历史快照。
- 所有把 `7zi-frontend/` 当作源码根的路径描述，已改写为根树 `/root/.openclaw/workspace/src`。
- 所有跑不通的废弃脚本（如 `npm run test:unit`、`pnpm test:watch`）已标注**实际可用命令**。

详见 `T497_报告.md` §4「修正的过期描述（逐条）」。

---

## 6. 全局遗留（登记，本轮不处理）

1. 工作区大量 `git status` M 在制品 —— worker 不得 commit / reset，主管收工后统一收口。
2. 影子树 `7zi-frontend/src/**` 里 T493 未交付的 13 条失败（audio / webhook / socket / storage / i18n / search / services）
   —— 影子树不进 CI，本轮不处理，登记待「影子树清理」专项。
3. minimax 通道 429 Token Plan 上限仍全挂（历史 R81–R85 多因此交白卷），**本轮全部走 coze 通道**。
4. 调度盲区第九次确认：cron 请求者 `subagents list` 返回 total 0，只能靠 transcript mtime + 内容判断真实在跑的 worker。

---

## 7. 关联文档

| 文档 | 用途 |
|---|---|
| [`docs/DEV_TASK_INDEX.md`](../DEV_TASK_INDEX.md) | 最近 15 轮开发任务总索引（本文档已挂入） |
| [`docs/TESTING_COMMANDS.md`](../TESTING_COMMANDS.md) | 全仓测试命令唯一权威出处（含统计口径） |
| [`docs/TESTING.md`](../TESTING.md) | 测试体系总览 |
| [`docs/TEST_STRATEGY.md`](../TEST_STRATEGY.md) | 测试策略 |
| 仓库根 `DEV_TASKS_20261106_2013_R87.md` | 本轮任务书原文 |
| 仓库根 `T101_FRONTEND_TREE_SSOT.md` | 双前端树 SSOT 收敛说明（T101 调查结论） |
