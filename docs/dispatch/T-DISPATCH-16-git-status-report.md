# T-DISPATCH-16：工作区状态与同步合规巡检报告（只读）

> 派发：T-DISPATCH-16；巡检时间：2026-12-13 18:43（Asia/Shanghai）；工作区：`/root/.openclaw/workspace`。仅只读命令，未执行 commit/push/force/reset/clean，未输出密钥。

## 1. Git 状态

- 分支 `main`（tracking `origin/main`），`git status --short` = **0**，工作区干净。
- 与 `origin/main`：**0 ahead / 0 behind**。
- 与 `7zi/main`：11 ahead / 0 behind —— `7zi` 远程引用疑似长期未 fetch（与 origin 同 URL 但 ref 不一致），后续同步以 `origin` 为准或先对齐两 remote，避免误判「未推送」重复操作。
- 本地分支含 main、release/2026.03.20、backup-before-rewrite、backup-r199-20261213、cleanup/dead-code-2026-03-22、server-local-archive-20261208 及大量 dependabot/*；`git branch -a` 共 63 条。Remote：`origin`/`7zi`/`ssh` 均指向 `songzuo/7zi`，另有 `botmem` → `songzuo/botmem`。

巡检时最近提交：

```text
044deb8c36 docs(T-DISPATCH-12): 补记 botmem 历史 .env 远端可达确证
90eb6e11a2 docs: 订正索引未跟踪计数（DISPATCH-9 已入库）
f58341ea96 docs(T-DISPATCH-9): 归档工作区只读巡检报告
1f2ba3147a docs: 订正索引未跟踪计数（DISPATCH-12 已入库）
c3ff383df7 docs(T-DISPATCH-12): 归档 .env 卫生巡检报告
```

## 2. AGENTS.md 铁律核验项

| 项 | 结果 |
|---|---|
| `.env.production` 排除 | ✅ 命中 `.gitignore:39:.env.*`，未被追踪；无 skip-worktree（符合第 4 条描述：仅靠 .gitignore） |
| `.env.secrets` 排除 | ✅ `.gitignore:54:.env.secrets` 及 `:231:*secret*` 双重命中；未追踪 |
| `.env.test`（磁盘存在） | ✅ 同被 `:39` 忽略，`git status --ignored` 显示 `!!` |
| 已跟踪 env 文件 | 仅 `*.example` 模板（13 个），无真实密钥文件入库 ✅ |
| skip-worktree 全仓 | 仅 `memory/claw-mesh-state.json` 为 `S` |

磁盘文件：`.env.production`（0600，1600B）、`.env.secrets`（0600，152B）、`.env.test` 均存在且被正确忽略。

## 3. 风险提示

1. **浅克隆**：`git rev-parse --is-shallow-repository` = true。按 AGENTS.md 已知坑，此副本用 `git bundle create` 的 bundle 不可直接 clone（缺父提交），同步须走 `fetch && merge --ff-only` 或直连服务器 `--depth 1` 克隆。
2. **远程引用不一致**：`7zi/main` 陈旧（领先 11 系未 fetch 所致，并非未推送）；以 `origin/main` 对齐为准。
3. **多 remote 同 URL**：`origin`/`7zi`/`ssh` 三者同仓；自动巡检 worker 持续产生提交属正常（铁律第 5 条），切勿用旧快照反向覆盖。
4. **铁律遵守**：本次仅只读，无违规操作。

## 4. 结论

工作区干净且与权威远端对齐，env 文件治理符合铁律预期，风险低。两项提示（浅克隆 bundle 不可用、`7zi` 远程引用陈旧）为操作口径注意事项，不需立即处理。
