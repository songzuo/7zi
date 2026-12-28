# R335-A 修复报告：`check-env-example` 门禁红灯

- 日期：2026-12-27
- 任务书：`DEV_TASKS_20261227_0013_R335.md`「## 1. R335-A」
- 执行者：R335-A（子代理）

---

## 1. 改动摘要

| 文件 | 改动 |
| --- | --- |
| `scripts/env-catalog.mjs` | 在 `GROUPS` 中**新增一个分组**「本地开发工具（本地 CLI 专用）」，内含 1 条新条目 `TODO_STATE_FILE`（level = `dev`） |
| `.env.example` | 由生成器重新生成，新增 `TODO_STATE_FILE=` 块（4 行说明 + 1 行赋值） |
| `.env.production.example` | **无改动**（`dev` 级变量不进入生产示例文件；`git status` 显示该文件未被修改） |

未触碰：`scripts/check-env-example.mjs`、`scripts/check-env-example.test.mjs`、`scripts/env-scan.mjs`、
`scripts/generate-env-examples.mjs`、`scripts/todo.js`、`src/**`、`7zi-frontend/**`、`docs/**`（除本报告）、
`docs/INDEX.md`、`CHANGELOG.md`，以及任何真实值文件（`.env` / `.env.production` / `.env.secrets` / `.env.test`，
仅被脚本以「存在性检查」方式提及，内容未被读取）。

未执行任何 git 写操作（无 add / commit / push / reset / checkout / restore / clean / stash）。

## 2. `scripts/todo.js` 中 `TODO_STATE_FILE` 的用途（确认）

`scripts/todo.js:24`：

```js
const STATE_FILE =
  process.env.TODO_STATE_FILE || path.join(__dirname, 'todo-state.json');
```

脚本头部注释说明：待办数据以内存数组为主，JSON 快照文件仅用于进程启动时重建内存态，
从而让**多次独立 CLI 调用之间共享状态**；`TODO_STATE_FILE` 用于覆盖快照文件位置。
因此它属于「本地 CLI 专用」变量，生产服务不读取 → level `dev` 正确。

## 3. `scripts/env-catalog.mjs` 新增条目的最终文本

插入位置：紧跟「应用运行时与基础配置」分组之后、「数据库」分组之前（语义上独立成组）。

```js
  {
    title: '本地开发工具（本地 CLI 专用）',
    note: '仅本地命令行工具使用；生产服务不读取，故不收录进 .env.production.example。',
    entries: [
      ['TODO_STATE_FILE', 'scripts/todo.js 的本地待办快照文件路径（用于跨进程共享状态），默认 scripts/todo-state.json', 'dev', ''],
    ],
  },
```

- 示例值为空串 `''`，**不含任何真实路径**（说明文字中的 `scripts/todo-state.json` 是脚本里的默认值占位，非本机真实路径）。
- `grep -c "TODO_STATE_FILE" scripts/env-catalog.mjs` → **1**（≥ 1，满足验收项 5）。

## 4. `.env.example` / `.env.production.example` 完整 diff

`git diff .env.example .env.production.example` 实际输出（**唯一**一处改动，全部为 TODO_STATE_FILE 相关）：

```diff
diff --git a/.env.example b/.env.example
index feb8e47dc4..71768f3e13 100644
--- a/.env.example
+++ b/.env.example
@@ -90,6 +90,15 @@ CI=
 # [仅开发/测试] GITHUB_ACTIONS
 GITHUB_ACTIONS=
 
+# ============================================================================
+# 本地开发工具（本地 CLI 专用）
+# 仅本地命令行工具使用；生产服务不读取，故不收录进 .env.production.example。
+# ============================================================================
+
+# scripts/todo.js 的本地待办快照文件路径（用于跨进程共享状态），默认 scripts/todo-state.json
+# [仅开发/测试] TODO_STATE_FILE
+TODO_STATE_FILE=
+
 # ============================================================================
 # 数据库
 # DATABASE_URL（Prisma/调度器）与 DATABASE_PATH（better-sqlite3）指向不同文件，属预期行为。
```

核对结论：
- `.env.example`：**纯新增** 9 行（1 空行 + 分组头 3 行 + 空行 + 说明 2 行 + 赋值 1 行 + 空行），**无任何既有变量被删改或重排**。
- `.env.production.example`：**diff 为空**（`git status --porcelain` 未列出该文件），符合 `dev` 级不进生产示例的预期。
  `grep -c "TODO_STATE_FILE" .env.production.example` → **0**。

## 5. 验收命令实测结果

| # | 命令 | 期望 | 实际 exit code | 关键输出 |
| --- | --- | --- | --- | --- |
| 0（改动前基线） | `node scripts/check-env-example.mjs` | 1（红灯） | **1** | `✖ .env.example 缺少 1 个变量: TODO_STATE_FILE` / `✖ .env.production.example 缺少 1 个变量` / `⚠ 有 1 个源码变量尚未登记到 env-catalog` |
| 0（改动前基线） | `node --test scripts/check-env-example.test.mjs` | 全绿 | **0** | `# tests 6 / # pass 6 / # fail 0` |
| 1 | `node scripts/check-env-example.mjs` | 0 | **0** | `扫描源码中的环境变量: 293` / `.env.example 声明: 315，缺失: 0` / `.env.production.example 声明: 284，缺失: 0` / `✔ 检查通过。` |
| 2 | `node --test scripts/check-env-example.test.mjs` | 全绿，用例数不减 | **0** | `# tests 6 / # pass 6 / # fail 0 / # skipped 0`（与改动前一致，**6 → 6，未减少**） |
| 3 | `git diff .env.example .env.production.example` | 只含 TODO_STATE_FILE 新增 | — | 见第 4 节完整 diff；`.env.production.example` 无 diff |
| 4 | `node scripts/generate-env-examples.mjs --check` | 0 | **0** | 无输出即表示生成物与磁盘一致 |
| 5 | `grep -c "TODO_STATE_FILE" scripts/env-catalog.mjs` | ≥ 1 | — | **1** |
| — | `node scripts/generate-env-examples.mjs`（写盘） | 0 | **0** | `✔ 已生成 .env.example（315 个变量）` / `✔ 已生成 .env.production.example（284 个变量）` |

门禁判定逻辑未被修改：无白名单、无删除检查项、无放宽条件。
`check-env-example.mjs` 依然要求 `dev` 级变量出现在 `.env.example`（且 `.env.production.example` 缺失时按 level 豁免，
这是脚本**原有**逻辑，本次未触碰）。

## 6. 遇到的意外 / 需要留意的地方

1. **生成器自检输出的 `⚠ .env.production.example 仍缺失: …` 是一段既有噪音，不是本次引入的。**
   `scripts/generate-env-examples.mjs` 的写盘模式自检会对**所有 `dev` 级**变量报「生产示例仍缺失」，
   共 31 个（`WS_ALLOW_DEMO, ANALYZE, CI, BASE_URL, VERBOSE, NEXT_PHASE, SKIP_DB_INIT, npm_package_version,
   ENABLE_DB_PERFORMANCE_LOGGING, GITHUB_ACTIONS, E2E_BASE_URL, PERF_AUDIT_URL, TODO_STATE_FILE, CAELARA_KEY,
   OEN_INGEST_TOKEN, X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET, NO_COLOR,
   GUAIKEI_API_TOKEN, SCHEDULER_TEST_PORT, MCP_DEBUG, CORS_DEV_ORIGINS, BENCHMARK_URL, WARM_BUDGET_MS,
   WARM_LIMIT, ZI_TOKEN, PWD, API_TOKEN, WORKFLOW_API_URL`）。这是该脚本**原有的**行为（改动前后同样打印这 31 个中的 30 个 +
   新的 `TODO_STATE_FILE`），**不影响退出码**（仍为 0），也不影响门禁 `check-env-example.mjs`（它对 `dev` 级有正确豁免）。
   本任务书禁止改 `generate-env-examples.mjs`，故未处理；如需消除该噪音，应另开任务（例如给自检加上 level 过滤）。
2. **`.env.example` 变量总数 314 → 315**（新增 1 个），`.env.production.example` 保持 284 不变 —— 与 `dev` 级设计一致。
3. 仓库内存在其它 worker 的未提交改动（`git status` 可见 `.github/workflows/backend-ci.yml`、`CHANGELOG.md`、
   `docs/INDEX.md`、`scripts/*.mjs` 等）。本次**未使用任何 git 写操作**，未触碰这些文件。
4. `scripts/check-env-example.mjs` 报告「本地存在真实值文件（.env.production, .env.secrets, .env.test）」——
   这是脚本的**存在性提示**（用于确认 `.gitignore` 覆盖），脚本本身不读取其内容；本次也未读取。

## 7. 结论

R335-A 已完成：门禁由 exit 1 转为 **exit 0（✔ 检查通过）**，全部 5 条验收项均通过，
测试用例数保持 6/6 全绿，示例文件 diff 仅含 `TODO_STATE_FILE` 相关新增，无任何既有变量被删改。
