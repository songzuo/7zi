# T-DISPATCH-8 仓库安全与同步合规巡检报告

- 巡检时间：2026-12-13 17:39–17:41 (Asia/Shanghai)
- 工作区：`/root/.openclaw/workspace`
- 性质：全部只读（仅 `git fetch` 更新 remote 引用；未 commit/push/pull/merge/reset）
- 敏感信息纪律：未读取、复制或输出任何密钥/密码明文；仅报告文件名、存在性与权限位。

## 结论（TL;DR）

| 项 | 结果 |
|---|---|
| 当前分支 / 上游 | `main` → `origin/main` |
| HEAD vs `origin/main` | 同一提交 `9c407d960f docs(T-DISPATCH-4): 记录 type-check:test 存量基线` |
| Ahead / Behind | **0 / 0**（`git rev-list --left-right --count HEAD...origin/main` = `0 0`，`git status -sb` = `## main...origin/main`，无 ahead/behind 标注） |
| 工作树状态 | 巡检时 `git status --porcelain=v1 -uall` 为空（干净，无已修改/未跟踪文件） |
| `.env.secrets` / `.env.production` 追踪状态 | **未被 git 追踪**（`git ls-files --error-unmatch` 均失败），且均被 `.gitignore` 命中 |
| Fetch | `git fetch origin` 成功（exit 0）；`git fetch --all --prune` 部分失败（exit 1，`ssh` remote 公钥被拒，见风险 R1） |

## 1. Git 状态（未跟踪 / 已修改）

- 巡检开始（17:39）与 fetch 后复查两次：`git status --porcelain=v1 -uall` 均为空 → 无已修改、无暂存、无未跟踪文件。
- `docs/dispatch/` 目录在巡检时不存在（`ls: cannot access 'docs/dispatch/'`）→ 尚无其他子代理报告落地，无法混淆来源。
- 本报告写入后，预期工作树仅新增一个未跟踪文件：`docs/dispatch/T-DISPATCH-8-security-sync-report.md`（本任务产物）。若主代理后续复查时看到其他 `docs/dispatch/*` 文件，应为并发子代理各自产物，需逐个判断后再统一提交（符合 AGENTS.md 铁律 3），本巡检不代为提交。

## 2. `.gitignore` 覆盖与敏感文件追踪

### 2.1 `.gitignore` 命中（`git check-ignore -v`）

| 文件 | 命中规则 | 说明 |
|---|---|---|
| `.env.secrets` | `.gitignore:231:*secret*` | 另有显式行 54 `.env.secrets`、55 `.env.secrets.*`，231 为最后命中规则 |
| `.env.production` | `.gitignore:39:.env.*` | 行 38 注释「Real (non-example) env files must never be tracked」，40–42 例外放行 `*.example` 模板 |
| `.env` | `.gitignore:44:*.env` | 另有行 32 `.env` |
| `.env.local` | `.gitignore:39:.env.*` | 另有 33–37 的 `*.local` 系列规则 |

相关 `.gitignore` 规则节选（行号）：32 `.env`；33–37 `*.local` 系列；39 `.env.*`（40–42 例外 `!.env.example` 等）；44 `*.env`（45 例外 `!*.env.example`）；49–52 `botmem/**/.env[. *]`（嵌套真实 env 防绕过，2026-12-12 审计补充）；54–55 `.env.secrets[. *]`；178–179 `*.pem`/`*.key`；229–231 `**/secrets/` 与 `*secret*`（232 例外一个测试文件 `tests/**/T957-jwt-secret.test.ts`）；237 `.envrc`；241 `*-key.pem`；266 `*.keystore`。

评估：覆盖完整，与 AGENTS.md 铁律 4（`.env.production` 不跟上游走、靠 `.gitignore`、无 skip-worktree）及 TOOLS.md（`.env.secrets` 应被 `.gitignore` 排除）一致。

### 2.2 追踪状态（`git ls-files`，仅文件名）

- 精确检查：`.env.secrets` NOT_TRACKED、`.env.production` NOT_TRACKED、`.env` NOT_TRACKED。
- 按敏感模式（`.env*` / `*.pem` / `*.key` / `id_rsa` / `id_ed25519`）检索已追踪文件：仅命中 `*.example` 模板文件，无真实 env / 证书 / 私钥：
  `.env.docker.example`、`.env.example`、`.env.production.example`、`.env.sentry.example`、`7zi-backend/.env.example`、`7zi-backend/websocket-service/.env.example`、`7zi-backend/workflow-service/.env.example`、`7zi-frontend/.env.example`、`7zi-frontend/.env.pwa.example`、`deploy/.env.example`、`deploy/scheduler/.env.example`、`workflow-engine/backend/.env.example`、`workflow-engine/v111/.env.example`。
- skip-worktree 检查（`git ls-files -v` 小写标记 + `.env` 过滤）：`NO_SKIP_WORKTREE_ENV` → 与 AGENTS.md 描述一致（本副本靠 `.gitignore` 而非 skip-worktree 保护 `.env.production`）。若未来某副本变为已追踪，须先 `git update-index --skip-worktree` 再同步。

### 2.3 本地存在性（仅元数据，未读内容）

- `.env.production`：存在，`-rw-------`（0600），1600 字节，2026-04-02。
- `.env.secrets`：存在，`-rw-------`（0600），152 字节，2025-10-19。
- `.env`：不存在。
- 权限 0600，符合预期；本报告不含任何值内容。

## 3. Remote、分支与 Ahead/Behind

### 3.1 Remotes（`git remote -v`）

| Remote | URL | Fetch 结果 |
|---|---|---|
| `origin` | `https://github.com/songzuo/7zi.git` | ✅ 成功（单独 `git fetch origin` exit 0） |
| `7zi` | `https://github.com/songzuo/7zi.git`（与 origin 同 URL） | ✅ 成功，`main -> 7zi/main` 更新至 `9c407d960f`，另见新分支引用 `server-local-archive-20261213` |
| `botmem` | `https://github.com/songzuo/botmem.git` | ✅ 成功，`main` 引用由 `45169582c5` 更新至 `368bfe2808`（独立仓，与本仓分支无关） |
| `ssh` | `git@github.com:songzuo/7zi.git` | ❌ 失败：`Permission denied (publickey)` / `Could not read from remote repository` |

### 3.2 分支与同步位置

- 当前分支：`main`，上游 `origin/main`（`git rev-parse --abbrev-ref --symbolic-full-name '@{u}'`）。
- `git branch -vv` 显示 `* main 9c407d960f [origin/main] docs(T-DISPATCH-4): 记录 type-check:test 存量基线`。
- Ahead/Behind：`0 0`，`git status -sb` 输出 `## main...origin/main`（无 `[ahead N]` / `[behind N]`）→ 本地与上游完全对齐，无需（也未做）merge/pull。后续同步仍须遵守 ff-only。
- 本地分支含多个留档/备份分支（`server-local-archive-20261208/11/13`、`backup-*` 等），符合 AGENTS.md 的留档惯例；本巡检未删改任何分支。

### 3.3 Fetch 失败记录

- `git fetch --all --prune`（60s 超时内完成）整体 exit=1：原因仅为 `ssh` remote 公钥被拒；`7zi`、`botmem`、`origin` 均已更新引用。复测 `git fetch origin` exit=0，确认上游对齐结论可靠。

## 4. 风险项与建议（按优先级）

- **R1（中）`ssh` remote 不可用**：`git@github.com:songzuo/7zi.git` 公钥被拒。若自动巡检/同步 worker 使用 `fetch --all` 并将失败视为整体失败，可能误报或中断；若使用该 remote 判断 ahead/behind，会得到过期结论。建议：要么为 `ssh` remote 配置可用部署密钥，要么删除该 remote、统一走 HTTPS 的 `origin`/`7zi`（二者 URL 相同，保留一个即可以减少混淆）。本巡检未做任何更改。
- **R2（低）`origin` 与 `7zi` 同 URL 双 remote**：功能无害，但 fetch 输出重复、`7zi/main` 与 `origin/main` 双引用易混淆对齐基准。建议文档/脚本中明确以 `origin/main` 为准（当前分支上游即为此）。
- **R3（低）分支命名提醒**：本地存在名为 `temp-fix-secret` 的分支（`88b6929125`）。本巡检未审其内容；建议主代理在该分支被推送前单独审计其提交是否仅含代码/文档、不含真实密钥（仅查文件名与提交信息，不要外泄值）。
- **R4（信息）`*secret*` 宽泛规则 + 例外**：`.gitignore:231 *secret*` 覆盖面广（保护到位），232 的测试文件例外需确保该测试确无真实密钥（本次仅见文件名，未读内容）。
- **R5（信息）并发写入窗口**：其他子代理可能随后向 `docs/dispatch/` 写入报告。主代理提交时应逐个核对未跟踪文件（AGENTS.md 铁律 3），勿用 `git add -A` 一把梭而混入他人在制品；本报告路径见下。
- 合规确认：未发现违反 AGENTS.md 铁律的迹象——无 force push/删分支操作痕迹（本地分支齐全）、同步位置为完全对齐、`.env.production`/`.env.secrets` 均未追踪且被忽略、模板 `*.example` 正常入库。

## 5. 操作记录（可复现）

```bash
git branch --show-current
git status -sb
git status --porcelain=v1 -uall
git remote -v
git rev-parse --abbrev-ref --symbolic-full-name '@{u}'
git fetch --all --prune   # 部分失败见 R1；随后 git fetch origin 复测成功
git rev-list --left-right --count HEAD...origin/main   # 0 0
git ls-files | grep -E '(^|/)(\.env|\.env\.production|\.env\.secrets|\.env\.local|.*\.pem|.*\.key|id_rsa|id_ed25519)'
git ls-files --error-unmatch .env.secrets .env.production .env   # 均 NOT_TRACKED
git check-ignore -v .env.secrets .env.production .env .env.local
git ls-files -v | grep -E '^[a-z]' | grep -E '\.env'   # 无 skip-worktree 的 env 文件
```

未执行：commit / push / pull / merge / reset / clean / 分支增删；未读取任何 `.env*` 文件内容。

## 6. 报告路径

`docs/dispatch/T-DISPATCH-8-security-sync-report.md`（本文件；写入后为未跟踪文件，待主代理与其他子代理报告一并判断提交）。
