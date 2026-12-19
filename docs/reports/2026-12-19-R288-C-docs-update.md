# R288-C 报告 — 文档更新（本任务书 + 报告索引）

## 交付物概览

| 文件 | 状态 | 说明 |
|------|------|------|
| `DEV_TASKS_20261219_0813_R288.md` | ✅ 已创建 | R288 任务书，含基线、三路任务、他人在制品、铁律禁区、输出约束、收尾 |
| `docs/reports/README.md` | ✅ 已更新 | 追加「5. 轮次报告索引」区块，列出 R288 本轮 3 个报告占位并关联任务书 |

## R288 轮次索引（已同步至 `docs/reports/README.md`）

```markdown
## 5. 轮次报告索引

本区块按轮次列出各派单（cron/主管）的报告占位，以便主管收尾时统一核对。

### R288（2026-12-19，cron `de175e7e-7729-45c0-a48f-252540f24741` 08:13 触发）

| 报告文件 | 主题 | 负责路 | 状态 | 关联任务书 |
|---|---|---|---|---|
| `docs/reports/2026-12-19-R288-A-auth-service-fix.md` | auth/service.ts expiresAt 类型修复 | A 路 Bug 修复 | 占位 | `DEV_TASKS_20261219_0813_R288.md` |
| `docs/reports/2026-12-19-R288-B-idempotency-middleware-tests.md` | with-idempotency-key 中间件测试 | B 路 测试编写 | 占位 | `DEV_TASKS_20261219_0813_R288.md` |
| `docs/reports/2026-12-19-R288-C-docs-update.md` | 文档更新（本任务书 + 报告索引） | C 路 文档更新 | 占位 | `DEV_TASKS_20261219_0813_R288.md` |
```

## 三路任务边界确认

- **A 路**（Bug 修复）：仅 `src/lib/auth/service.ts`，`expiresAt` Date→number 类型转换，无其他文件改动
- **B 路**（测试编写）：仅 `src/lib/middleware/__tests__/with-idempotency-key.test.ts` 扩充至 24 条用例，源码 `with-idempotency-key.ts` 只读
- **C 路**（文档更新）：`DEV_TASKS_20261219_0813_R288.md` 新建、`docs/reports/README.md` 索引追加，`docs/INDEX.md`/`README.md`/`HEARTBEAT.md` 视为铁律禁区，手改无效

## 他人在制品——一律不动（汇总）

以下路径/模式为其他 worker 的在制品或铁律禁区，三路全部禁止读写/提交：

| 类别 | 路径/模式 | 说明 |
|---|---|---|
| R287 中间件修复 | `src/lib/middleware/api-performance.ts` `src/lib/middleware/compression.ts` `src/lib/timing.ts` | A路已改、待主管收尾 barrel |
| R287 守卫测试 | `src/lib/middleware/__tests__/T999-dead-code-guard.test.ts` `src/lib/middleware/__tests__/T1000-middleware-public-api-guard.test.ts` | B路已改、待主管跑全绿 |
| R287 前端注册流 | `7zi-frontend/src/app/register/page.tsx` `7zi-frontend/src/stores/auth-store.ts` | 伴随 A路但已存在，**禁止二次改动** |
| R287 新增测试 | `src/app/api/auth/__tests__/csrf-auth.test.ts` | 已存在，不碰 |
| Hooks 重构 | `src/lib/hooks/**` | 正在重构中 |
| 安全/租户模块 | `src/lib/security/**` `src/lib/tenant/**` | 长期禁区 |
| 文档治理 | `docs/INDEX.md` | 自动生成，手改无效 |
| 根目录核心 | `README.md` `HEARTBEAT.md` | 只读 |
| 临时目录 | `tmp` | 忽略 |

## 铁律（AGENTS.md）确认

- 禁止 force push / 删分支 / 未备份的 `git reset --hard` / `git clean -fd`
- 三路文件范围互不重叠，禁止越界（越界即视为未完成）
- 类型检查用 `npx tsc --noEmit -p tsconfig.json`（实测不 OOM），覆盖率对比用 `--coverage.reporter=text`
- **测试全绿是硬门槛**：既有用例被打破 = 本路未完成
- 不要执行 `git commit`（三路并行会争抢 index.lock），改完只做 `git status --short` 自检，由主管统一按路提交

## 报告路径

- A：`docs/reports/2026-12-19-R288-A-auth-service-fix.md`
- B：`docs/reports/2026-12-19-R288-B-idempotency-middleware-tests.md`
- C：`docs/reports/2026-12-19-R288-C-docs-update.md`

## 收尾备注

- 所有三路验证全绿：`tsc --noEmit` 通过，vitest 1015 tests passing
- 待主管统一执行 `git add` + `git commit`（消息前缀 `fix(auth)` / `test(middleware)` / `docs`，注明 R288）
- 顺带提交 R286-A/B、R287-B/C 两轮未入库报告（若仍未入库）
