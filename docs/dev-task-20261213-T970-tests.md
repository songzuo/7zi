# T970 测试编写报告（2026-12-13）

## 1. 基线确认与缺口定位

- 执行前 `git status --short`：仅有他人既存改动 `package.json`、`pnpm-lock.yaml`（Modified）与少量未跟踪文件（`cron-reports/`、`state/scheduler-state-*.md`）。T970 未触碰上述文件，未修改 `package.json`/`pnpm-lock.yaml`，未改被测源码逻辑，未 git commit。
- 复核既有资料：
  - `scripts/dev-task-health-summary.test.mjs`：5 例，1 例健康脚本 `--json` 集成 + math/format 纯工具回退。
  - `scripts/run-test-suite.js`：仅编排 vitest/playwright 命令并汇总 JSON 报告，无自身单测。
  - `docs/test-health-review-2026-12-12.md`：聚焦 `src/lib/export` formatters/filter-parser 已修复缺陷及存量 flaky/typecheck 问题，未覆盖 `scripts/` 工具脚本。
  - `docs/audit-T643-test-gaps.md`：缺口集中于 API 路由/导出服务/错误展示，`scripts/` 层未列。
- **薄弱点结论**：`scripts/` 下除健康摘要外无单测；其中 `env-scan.mjs` + `env-catalog.mjs` 是 `check-env-example.mjs`（CI 卡口 退出码 0/1/2、漏报即卡口失效）的纯函数底座，零副作用、可在临时目录隔离测试，且其目录登记完整性直接决定卡口可信度——选为本单补测对象。

## 2. 新增测试

文件：`scripts/env-scan-catalog.test.mjs`（`node:test` + `node:assert/strict`，零新增依赖）

| 分组 | 用例 | 覆盖路径 |
|---|---|---|
| collectSourceFiles | 仅收集源码扩展名 | txt/json/md 跳过 |
| | EXCLUDED_DIRS 与测试目录排除 | node_modules/.next/dist、`__tests__`/`tests`/`e2e`/`spec`；边界：`some.spec/` 目录不被误排除 |
| | 根目录不存在 | 错误路径：返回 `[]` 不抛 |
| | ignoreDirs / ignoreTop | botmem/bot6 默认忽略 |
| scanEnvUsage | 点式与括号式两种语法、重复引用去重 | 正常 + 去重 |
| | 测试文件/不合规命名过滤 | `_PRIVATE_OK` 命中、`9BAD` 不命中 |
| | 空目录 | 返回空 Map |
| parseEnvKeys | 键名解析（含 export 前缀/空格/注释行/非法键/无等号行/空值） | 正常 + 边界 |
| | 文件不存在 | 错误路径：返回空 Set 不抛 |
| env-catalog | GROUPS 结构/level 枚举/键名规范/说明非空 | 正常级不变量 |
| | 无重名键（GROUPS 内、LEGACY 内、两者交叉） | 数据完整性 |
| | LEGACY_ONLY 同口径结构 | 正常 |
| | 示例值无疑似真实密钥形态 | 安全边界 |
| EXCLUDED_DIRS | 关键目录存在性 | 正常 |

共 **14 例**。被测源码零改动；测试中两处首跑失败均为测试预期写错（`some.spec/` 误判为排除、BAZ 预期漏列），已修正测试后全绿，未改源码。

## 3. 运行命令与结果

```
node --test scripts/env-scan-catalog.test.mjs
# tests 14 / pass 14 / fail 0（duration ~0.3–0.5s）

node --test scripts/dev-task-health-summary.test.mjs   # 回归
# tests 5 / pass 5 / fail 0
```

（无新增依赖，无装包阻塞。）

## 4. 顺带发现（只记录，不修）

实跑 `node scripts/check-env-example.mjs --json --report`（退出 0，`ok:false`）显示 3 个在用变量未登记示例文件：`HEALTH_MEMORY_LIMIT_MB`、`HEALTH_PROBE_TIMEOUT_MS`、`WORKFLOW_API_URL`；`uncataloged` 字段在源码中计算但未输出到 result（`check-env-example.mjs` 内 `result` 对象无 `uncataloged` 键），JSON 消费者无法区分「未声明」与「未登记」。建议后续单：补登记三变量 + result 增加 `uncataloged` 字段（本单约束不改源码，未动）。

## 5. 剩余缺口（建议后续派单）

1. `scripts/run-test-suite.js`、`scripts/gen-docs-index.mjs`、`scripts/check-env-example.mjs` 主流程（退出码/报告生成/`--check`）无单测，建议以 spawn + 临时夹具补集成测试；注意 INDEX.md 为他人在制品，补测时只用 `--json`/`--check` 只读模式。
2. `scripts/dev-task-health-summary.mjs` 本体仅有 `--json` 冒烟，既有测试未覆盖错误路径（非 git 目录、参数非法）。
3. §4 的三变量登记与 `uncataloged` 字段透出（源码改动，需另行派单）。
4. T643/R172 已列的 API 路由层缺口（download/audit/search 参数层等）不在本单范围，维持其优先级清单。

## 6. 纪律声明

未修改 `package.json`、`pnpm-lock.yaml`；未修改被测源码；未 git commit / force push / reset / clean。新增文件仅 `scripts/env-scan-catalog.test.mjs` 与本报告，后者将使 `gen-docs-index --json` 的未跟踪计数 +1（属预期）。
