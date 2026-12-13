# T-DISPATCH-19：文档一致性巡检报告（只读，未改文件）

> 派发：巡检-文档一致性；时间：2026-12-13；工作区：`/root/.openclaw/workspace`。
> 本报告为问题登记，不执行文档迁移、删除或权威文件替换。

## 总体结论

核心入口链接健康，但根目录散落文档与多副本/子项目索引存在漂移风险。

- `README.md`（2447 行）：Markdown 相对链接 62/62 有效，0 断裂。
- `docs/INDEX.md`（1212 行）：Markdown 相对链接 243/243 有效，0 断裂。
- `docs/*.md` 共 314 篇，全部被 INDEX 按文件名提及；`scripts/gen-docs-index.mjs` 存在。
- 巡检时 `git status` 干净。

## P0 — 多副本同步相关

1. **同步规范原件缺失于服务器副本**：`AGENTS.md:3`、`docs/DEV-TASKS-2026-12-10.md:162`、`botmem/AGENTS.md`、`vendor/szspd-ecommerce/AGENTS.md` 均要求先读 `E:/hong/plcworks/docs/同步规范-多副本.md`；服务器上无 `docs/同步规范-多副本.md`，新 worker 在服务器 clone 后无法自包含读到铁律。建议将该文件拷入 `docs/` 并改相对引用，或在 README/AGENTS 内嵌摘要+校验和。**本轮未找到原件，未新建替代规范。**
2. **四副本 + 双仓同步面未在 README 结构图中完整体现**：AGENTS.md 已声明本机 `E:/hong/7zi`、服务器 `/root/7zi-project` 与当前副本 `/root/.openclaw/workspace`、网络盘 `\\Desktop-qdak65n\g\v\_7zi_local`、GitHub `songzuo/7zi`（权威源）。另有 `botmem/` 子模块（独立仓 `songzuo/botmem`），INDEX 已标注“勿改、须在其自身仓提交”，但 README 仓库树未列 `botmem/`。当前 `origin`/`7zi`/`ssh` 三个远程别名指向同一 GitHub 仓，易误推；同步只允许 `fetch + merge --ff-only`、禁止 force push 等铁律仅在 AGENTS.md，README 部署/同步章节应加指针。`.env.production` 未被 git 追踪、无 skip-worktree 标记是已知风险，换副本同步前须复核。

## P1 — 明显漂移 / 重复副本

3. **根目录文档严重散落**：504 篇 `*.md`，其中 476 篇既不在 README 也不在 INDEX。建议按 INDEX 规则批量迁入 `docs/reports/` 或 `archive/reports-*`，根目录仅保留当前有效文档；迁移前用 `git mv` 保历史。**本轮未迁移。**
4. **双份 `API.md` 权威性矛盾**：根 `API.md`（188KB，2026-10-29）与 `docs/API.md`（142KB，2026-12-13 更新，但文首自称“归档副本｜快照时间 2026-04-30，现行版以根 API.md 为准”）。建议二选一：删除 `docs/API.md` 改重定向，或在文首更新快照日期并注明差异来源。**本轮未删改。**
5. **子项目文档索引过期且未登记**：`7zi-frontend/docs/INDEX.md`（v1.3.0，2026-03-28）与主仓 `docs/INDEX.md` 并存，README/INDEX 均未提及。建议在主 INDEX 子项目表补指针，或标注其已过期。**本轮仅登记。**
6. **README 仓库结构树不完整**：实际顶层约 50 个目录，INDEX「顶层目录登记表」仍缺 `exports/`、`archive/`、`backups/`、`commander/`、`server/`、`state/`、`mem9/`、`xunshi-inspector/`、`logs/`、`promotion/`、`project-log/`、`reports/`、`tools/`、`test/` 等。建议补全，或显式声明豁免口径（仅列源码目录，运行时/产物目录不入索引）。**本轮未改结构树。**

## P2 — 已正确处理 / 仅需注意

7. README 中 8 条不存在路径是刻意的历史订正（约 L279–282），已加注说明，后续巡检勿再报为断裂。
8. `docs/archive/` 不存在是已声明事实；与根目录真实存在的 `archive/` 易混淆，建议在 INDEX 加一句区分说明，无需建空目录。
9. 子项目副本混淆风险已有警示：README 已注明根 `src/lib/` 为主仓、`7zi-frontend/src/lib/` 为子项目副本；`7zi-backend/` 并存 `package-lock.json` 与 `pnpm-lock.yaml` 的说明与实际一致。

## 处置优先级

| 级别 | 事项 |
|---|---|
| P0 | 同步规范文件入库（消除 Windows 绝对路径依赖，需取得原件） |
| P0 | README 补多副本同步指针与 `botmem` 子模块说明 |
| P1 | 根目录 476 篇散落文档归档计划 |
| P1 | 澄清双份 `API.md` 权威性；登记/标注 `7zi-frontend/docs/INDEX.md` |
| P1 | 补全或声明豁免 README 结构树未列目录 |
| P2 | 区分 `archive/` 与 `docs/archive/`；保留历史路径注脚 |
