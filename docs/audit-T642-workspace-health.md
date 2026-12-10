# T642 工作区只读健康审计报告

- **任务**: T642（只读审计，不修改业务代码，避免与 T639/T640/T641 冲突）
- **时间**: 2026-12-09T14:28:21+08:00 (Asia/Shanghai)
- **工作区**: `/root/.openclaw/workspace`
- **执行约束遵守**: 未执行 `git reset/commit/push`，未改 `.env*`，未跑重型构建（仅 `ls/cat` 静态核查 `package.json` scripts），未读取 `.env.production` 等敏感文件内容（仅 `wc -c` 看体积）。

## 1. 分支与 HEAD

| 项 | 值 |
|---|---|
| 当前分支 | `main` |
| HEAD | `ea8396636f70ff7db01ed38ae003cf95c643a894` |
| HEAD 提交 | `2026-12-09 10:06:15 +0800  AI 主管  docs: 发布最终部署指南（含回滚与环境变量）` |
| origin/main | `ea8396636f`（与 HEAD 一致） |
| ahead/behind (`origin/main...HEAD`) | `0 / 0`（本地无未推提交，远端无未拉提交） |
| Remotes | `origin` / `7zi` / `ssh` 均指向 `github.com/songzuo/7zi.git`；`botmem` → `github.com/songzuo/botmem.git` |

最近 10 条提交（`git log --oneline -10`）：

```
ea8396636f (HEAD -> main, origin/main) docs: 发布最终部署指南（含回滚与环境变量）
95180c4d9e docs: 更新记忆文件
f06616de2a docs(heartbeat): 同步共享巡检清单至 canonical 61 章版本
932ee584a4 Merge GitHub openclaw line (50 commits: ...) into unified main - 2026-11-20
e0961ef147 Add 'vendor/szspd-ecommerce/' from commit '45273c7f...'
ca6298de76 fix(deploy): 迁移 pnpm 12 配置到 pnpm-workspace.yaml，修复 install 失败与 overrides 失效
150eba983d fix(deploy): 新增部署期依赖幂等安装脚本，修复 pnpm 严格结构下顶层依赖缺失
f8e0c0e8cf fix(deploy): 主仓补 .gitattributes，shell 脚本统一 LF 存储与检出
3fc3b4e9cd feat(deploy): 新增构建守卫，防止 next build 打满内存与并发自伤
b7e4e93f17 feat(deploy): 主仓新增 plcworks 一键部署入口
```

本地分支另有：`backup-before-rewrite`、`cleanup/dead-code-2026-03-22`、`release/2026.03.20`、`server-local-archive-20261208`、`temp-fix-secret` 及一批 `dependabot/*`。其中 `temp-fix-secret` 命名敏感，建议主管确认用途（本次只读，未展开）。

## 2. Dirty 状态总览（核心风险）

`git status --porcelain` 共 **463 行**：

| 类别 | 数量 | 说明 |
|---|---:|---|
| 未跟踪 `??` | 282 | 新增文件/目录尚未 `git add` |
| 已修改未暂存 ` M` | 180 | 工作区改动未提交 |
| 已暂存重命名 `R` | 1 | `src/lib/middleware/__tests__/api-examples.test.ts -> src/lib/middleware/examples/api-route-examples.ts`（0 insertions/deletions，纯改名已暂存） |
| **合计 dirty** | **463** | `git diff --stat HEAD`：181 files changed, 20688 insertions(+), 27830 deletions(-) |

> 注：`git diff HEAD` 不含未跟踪文件，故 181 ≈ 180 modified + 1 renamed。`state/tasks.json` 单文件贡献了 -22238 行量级删减，`test-complexity-analysis.json` +8192 行，属大体积状态文件变动，提交前需人工复核是否为预期。

未跟踪文件按顶层目录分布（`git status --porcelain | grep '^??'` 统计）：

- `src/` 216、`docs/` 12、`7zi-frontend/` 12、`monitoring/` 3、`prisma/` 1、`memory/` 1，根目录含大量 `DEV_TASKS_*.md`、`SCHEDULER_STATE_*.md`、`T600_/T611_/T612_/T615_/T616_/T618_/T631~T641_*报告.md`，以及 `docker-compose.dev.yml` / `docker-compose.staging.yml` / `docker-compose.zero-downtime.yml`、`bot6/`、`claw-mesh-deploy/`、`.github/workflows/security.yml` 等。
- 子模块 `botmem` 显示为已修改（` M botmem`），`git submodule status` 前缀 `-` 表示未初始化（`-4f5aaefa... botmem`）——需注意该目录本地有内容但子模块指针未对齐。

未提交改动 = 其他 worker 在制品（见 AGENTS.md 铁律3）：本次 T642 **未丢弃、未回滚**任何改动，仅记录。

## 3. 敏感文件误入 git —— P0 风险项

### 3.1 仍被 git 跟踪的真实 env 文件（高风险）

`git ls-files | grep -E '(^|/)\.env'` 结果中，以下 **非 example** 文件已被跟踪：

| 文件 | 跟踪状态 (`git ls-files -v`) | 本地体积 | 本地权限 |
|---|---|---:|---|
| `.env.production` | `S` (skip-worktree) | 1600 B | 600 |
| `.env.test` | `S` (skip-worktree) | 913 B | 600 |
| `7zi-frontend/.env.production` | `S` (skip-worktree) | 4742 B | —（未单独列出） |

- `S` = `skip-worktree` 已启用：服务器本地改动不会被 pull 覆盖、也不会默认进入新提交（符合 AGENTS.md 铁律4）。这是已有的保护措施。
- **但 `S` 不等于未入仓**：这三个文件在 index 中有 blob（`.env.production` `b1a73303...`、`.env.test` `1339de25...`、`7zi-frontend/.env.production` `210a2199...`），且 `git log --all -- .env.production 7zi-frontend/.env.production` 显示至少 4 个历史提交触碰过：
  ```
  559c9eecf2 docs: 更新工作区文件
  671639a62e docs: 更新工作区文件
  6a951c6eb9 chore: 大规模代码清理和文档归档
  e47cb7c2a5 清理嵌套 app 目录，准备部署
  ```
  若历史上曾 push 到 `github.com/songzuo/7zi`，远端 blob 仍可被检出。**建议（需主管批准后另行执行，本次不做）**：轮换其中所有密钥/密码 → `git rm --cached` 将其移出跟踪 → 评估是否需要 history rewrite / 远端清理 → 确保只保留本地。
- `.gitignore` 现已做对：`.env.*` 全忽略 + `!.env.example` / `!.env.*.example` / `!.env.docker.example` 白名单（第30-44行），且 `git check-ignore` 确认 `.env.secrets`（`.gitignore:42`）、`.env.local`（`.gitignore:37` 的 `.env.*`）均被忽略；`.env.secrets` 未被跟踪，本地权限 600。本次未读取其内容。
- 跟踪中的安全文件（正常）：`.env.example`、`.env.docker.example`、`.env.production.example`、`.env.sentry.example`、`7zi-frontend/.env.example`、`7zi-frontend/.env.pwa.example`、`deploy/.env.example` 等各 `*.example` 模板，以及 `7zi-backend/*/.env.example`、`workflow-engine/*/.env.example`。
- 当前 dirty 中 `.env.example` 为 ` M`（已修改未提交），提交前需复核 diff 是否引入真实值（本次只读未审 diff 内容）。

### 3.2 其他敏感面

- `monitoring/prometheus/secrets/` 为未跟踪目录，内仅有 `metrics_token.example`（173 B）；真实 `metrics_token` 已在 `.gitignore:44` 忽略，未发现真实 token 入仓。低风险。
- 未跟踪清单中未发现 `*.pem` / `*.key` / `credential*` / 其他 `.env*` 真实文件（按 porcelain 路径名扫描）。低风险。
- 风险提示：`temp-fix-secret` 分支存在，如曾存放秘密需单独审计（不在本次范围，未展开）。

## 4. package.json scripts 可用性（仅静态核查，未跑构建）

| 文件 | name | version | scripts 数 | deps/devDeps | node_modules |
|---|---|---|---:|---:|---|
| `package.json`（根） | `7zi-frontend` | 1.14.2 | 47 | 48 / 32 | 存在 |
| `7zi-frontend/package.json` | `7zi-frontend` | 1.14.1 | 21 | 55 / 35 | 存在 |

根 `package.json` scripts 覆盖：`dev` / `dev:turbo` / `dev:webpack`、`build*`（含 `build:check`、`build:analyze*`）、`start`、`lint` / `lint:fix`、`type-check`、`format*`、`test*`（vitest / api-integration / playwright e2e / v191）、`benchmark*`、`dep:check*` / `check:deps` 等 47 条；引用的脚本文件经 `ls` 核查均存在（`scripts/check-bundle-size.mjs`、`scripts/generate-test-report.js`、`performance-benchmark.ts`、`playwright.v191.config.ts`、`playwright.tests.config.ts`）。

`7zi-frontend/package.json` scripts 21 条，含 `dev`（turbopack）、`build*`、`lint` / `lint:strict`、`typecheck`、`test*`、`storybook` / `build-storybook` 等。

风险/注意点：

1. **双 lockfile 并存**：根目录同时有 `pnpm-lock.yaml`（627190 B，Oct 29 日期戳但当前为 ` M` 大改：9963 行变动）与 `package-lock.json`（675580 B）。双管理器并存易导致依赖漂移，建议明确单一包管理器（仓库已有 pnpm 迁移提交 `ca6298de76`，倾向 pnpm）并清理另一 lockfile（需主管决策，本次不删）。
2. **同名双包版本不一致**：根与 `7zi-frontend/` 同为 `name=7zi-frontend` 但版本 1.14.2 vs 1.14.1、scripts 集不一致（根更全），`build:turbopack` 在子包中与 `build` 实际命令相同（均无 `--turbopack` 差异），易误用。建议后续统一或在 README 标明权威入口。
3. **未运行时验证**：按任务要求未跑 `build/test/lint`，以上仅为“scripts 定义存在 + 引用文件存在 + node_modules 存在”的静态可用性，不代表构建一定通过；且 root `package.json`（71 行 diff）与 `7zi-frontend/package.json`（1 行）当前均为 dirty 状态，提交后需复跑 install/build 验证。

## 5. 风险汇总（供主管决策）

| 级别 | 项 | 建议动作（均待批准，本次未执行） |
|---|---|---|
| **P0** | `.env.production` / `.env.test` / `7zi-frontend/.env.production` 已入 git 跟踪且有历史提交（虽 `skip-worktree`） | 轮换其中密钥 → `git rm --cached` 移出跟踪 → 评估远端历史清理；新克隆只留 `*.example` |
| **P1** | 工作区 463 项 dirty 未提交（180 改 + 282 未跟踪 + 1 暂存改名），含大文件 `state/tasks.json` 等与他人在制品 | 先备份 `git diff HEAD > patch`，逐文件分批提交/留档分支，禁止 `reset --hard`/`clean -fd`（AGENTS.md 铁律） |
| **P1** | `pnpm-lock.yaml` 与 `package-lock.json` 并存 + 双 `7zi-frontend` 包版本/scripts 分叉 | 定单一包管理器，清除冗余 lockfile，统一权威 `package.json` 入口 |
| **P2** | `botmem` 子模块状态不一致（` M` + 未初始化 `-`）；`temp-fix-secret` 分支待确认；`.env.example` 已修改待复核 | 主管确认 botmem 同步策略、temp 分支归档、`.env.example` diff 无真实值后提交 |
| P2 | 未跟踪中大量 `DEV_TASKS_*` / `SCHEDULER_STATE_*` / `T6xx_*报告.md` 根目录堆积 | 归档至 `docs/` 或提交，避免根目录污染 |

## 6. 结论

- 分支 `main`，HEAD `ea8396636f70ff7db01ed38ae003cf95c643a894`，与 `origin/main` 同步（0/0）。
- Dirty 文件数 **463**（180 修改未暂存 + 282 未跟踪 + 1 已暂存重命名）。
- 最大风险：真实 `.env.production`/`.env.test` 历史入仓（现靠 `skip-worktree` + `.gitignore` 防新增，但存量 blob 仍在）；其次工作区大面积未提交与在制品冲突风险、双 lockfile/双包分叉。
- 本次仅只读审计 + 新增本报告至 `docs/audit-T642-workspace-health.md`，未改业务代码、未动 `.env*`、未执行任何写 git 操作。
