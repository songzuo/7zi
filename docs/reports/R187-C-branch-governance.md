# R187-C — 分支治理与陈旧 dependabot 提案（**只提案，不执行删除**）

- 时间：2026-12-12（Asia/Shanghai）
- 工作区：`/root/.openclaw/workspace`，分支 `main`，审计基线 HEAD `02f668585d24d6038ff367a09efb75b5425012f5`
- 方法：**只读采集**。全程仅使用 `git branch / log / merge-base / rev-list / diff --stat / ls-tree / for-each-ref` 等只读命令。
- **本轮未删除任何分支、未 force push、未 `reset --hard` / `git clean -fd`、未 push。** 一切处置仅为「供主管人工执行的命令清单」。
- 敏感信息处理：**未读取、未输出任何 `.env*` 文件内容原文**；对 `temp-fix-secret` 的 env 文件仅做「赋值项数量 / 值长度 / 字符形态」的结构化统计，不打印值。
- 全表见同目录附录：`docs/reports/R187-C-branch-governance-appendix.md`（46 条 dependabot 引用 + 6 条其他本地分支逐条明细）。

---

## 1. 事实基线

| 项目 | 结果 |
|---|---|
| 本地分支总数 | **31**（`main` + 30 个） |
| 本地 `dependabot/*` 分支 | **24** |
| 远端 `dependabot/*` 引用 | **22**（`origin/` 11 + `7zi/` 11，同一 GitHub 仓库的两组引用） |
| `dependabot/*` 引用合计 | **46**（与 R185-B §1 记录一致） |
| 已合入 `main` 的本地分支 | **2**：`release/2026.03.20`、`server-local-archive-20261211` |
| 未合入 `main` 的本地分支 | **28**（24 dependabot + `temp-fix-secret` + `backup-before-rewrite` + `cleanup/dead-code-2026-03-22` + `server-local-archive-20261208`） |
| `.git` 体积 | 717 MB（`git count-objects -vH` 另报 88.54 MiB 可回收垃圾包） |
| 现有 tag | 1 个（`v1.14.0`）——**无任何分支级留档 tag** |
| `main` vs `origin/main` | `5 0`（本地领先 5 个提交，远端无新提交） |
| stash | 0 |

---

## 2. 治理总表（摘要）

| # | 分支 | 最后提交日期 | 已并入 main | 相对 main 的独有改动摘要 | 建议动作 |
|---|---|---|---|---|---|
| 1 | `release/2026.03.20` | 2026-03-21 | **是** | 无（fully merged） | **删除**（可安全） |
| 2 | `server-local-archive-20261211` | 2026-12-11 | **是** | 无（fully merged） | **删除**（可安全） |
| 3 | `backup-before-rewrite` | 2026-03-13 | 否 | ahead 84 / behind 1354；6273 files，+1,399,207/−9,405（`src/` 5002、`user-api/` 948、`_app_backup/` 59） | **需人工审阅**（巨量历史快照，无等价物，严禁盲删） |
| 4 | `cleanup/dead-code-2026-03-22` | 2026-03-22 | 否 | ahead 2 / behind 1213；79 files，+7,854/−3,803（死代码清理 + auth 测试环境/TS 联合类型修复） | **需人工审阅** → 建议打 tag 后删除 |
| 5 | `server-local-archive-20261208` | 2026-12-08 | 否 | ahead 11 / behind 404；29 files，+2,383/−25（本地记忆/工作区文件留档） | **保留**（AGENTS.md §2 留档分支，不删） |
| 6 | `temp-fix-secret` | 2026-04-02 | 否 | ahead 39 / behind 1112；2773 files，+595,372/−279,502 | **需人工审阅**（见 §4） |
| 7–30 | 24 × `dependabot/*` | 2026-03-21 ~ 2026-04-22 | **全部否** | 均为单提交依赖升级提案（lockfile 为主） | **建议删除 24 个**（内容已被 main 超越或已失效）；其中 3 个（docker-base / actions-core / dev-tools-d9507c95a5）需主管先确认升级意图（见 §3.2） |

> 全表逐条明细（含每个 dependabot 分支的精确 diff 文件清单与行数）见附录文件。

---

## 3. dependabot 分支专章（24 本地 + 22 远端引用）

### 3.1 关键事实

- **24 个本地 dependabot 分支没有一个被 `main` 包含**（`git merge-base --is-ancestor <b> main` 全部返回 NO）。因此从 git 拓扑上说，它们**不是**「已合并」分支，删除属于「丢弃未合并提案」，而非「清理已合并残留」。
- 每个本地分支恰好 **ahead 1 / behind 887~1235**，即每个分支只贡献 1 个未合并提交，且已落后 main 数百至上千个提交。
- 分支间**互相无内容独占**：所有分支的差异集中在 `package.json` / `package-lock.json` / `pnpm-lock.yaml` / `.github/workflows/*.yml` / `Dockerfile*`，无源码逻辑改动。
- 远端 22 条引用中，`origin/dependabot/github_actions/actions/download-artifact-8`、`actions/upload-artifact-7`、`npm_and_yarn/opentelemetry/sdk-trace-base-2.6.1` 的 ahead 计数异常（111 / 111 / 297），说明这三条远端分支与本地同名分支**指向不同提交**，远端是更新过的版本（本地仍停在 2026-04 的旧提交）。

### 3.2 逐类内容价值判定

**A 类 — 纯 lockfile / 已被 main 超越（21 个，建议删除）**

（占 24 个本地 dependabot 分支的 21 个；余下 3 个为 docker-base、actions-core、dev-tools-d9507c95a5，列为需人工复核）

- npm 类（17 个：`dev-tools-4a2bcddb0b`/`dev-tools-d9507c95a5` + `csstools/css-syntax-patches-for-csstree`、`lucide-react`、`msw`、`nextjs-*`×4、`opentelemetry/sdk-trace-base`、`pretty-format`、`react-core`、`swc/core`×2、`types/socket.io`、`typescript-eslint`×2）：
  逐项比对 `package.json`，main 当前版本**已高于或等于**提案版本，例：
  - `next`：提案 `^16.2.1` → main `^16.5.1`（**提案更旧**）
  - `lucide-react`：提案 `^1.7.0` → main `^1.89.0`（**更旧**）
  - `msw`：提案 `^2.12.14` → main `^2.15.0`（**更旧**）
  - `react/react-dom`：提案 `^19.2.5` → main `^19.3.1`（**更旧**）
  - `@next/bundle-analyzer`：提案 `^16.2.2/16.2.4` → main `^16.5.1`（**更旧**）
  - `@opentelemetry/sdk-trace-base`、`pretty-format`、`@csstools/css-syntax-patches-for-csstree`、`@types/socket.io`、`typescript-eslint`、`@swc/core`：**main 已不再声明这些依赖**（已从 `package.json` 移除），提案内容完全失效。
  - `eslint`（`dev-tools-4a2bcddb0b` 提案 `^9→^10`）与 `typescript`（`dev-tools-d9507c95a5` 提案 `^5→^6`）：属大版本跳跃，main 仍在 `eslint ^9.39.5` / `typescript ^5.9.3`，**内容有价值但基线已漂移数百提交，建议关闭旧 PR、在升级窗口让 dependabot 重开**，故计入 §3.2 B 类的「需人工复核」三项之一。
  → 结论：**零内容价值**，锁文件差异纯属历史噪音，删除不影响 main 任何行为。

**B 类 — GitHub Actions 版本升级（6 个，其中 5 个属 A 类可删、actions-core 需人工审阅）**

| 分支 | 提案 | main 现状 | 判定 |
|---|---|---|---|
| `github_actions/actions/download-artifact-8` | `actions/download-artifact@v4 → v8` | 仍 `@v4` | main **未采纳**该升级，价值真实但已陈旧 8 个月 |
| `github_actions/actions/upload-artifact-7` | `actions/upload-artifact@v4 → v7` | 仍 `@v4` | 同上 |
| `github_actions/codecov/codecov-action-5` | `codecov/codecov-action@v4 → v5` | 仍 `@v4` | 同上，单行改动 |
| `github_actions/github/codeql-action-4` | `codeql-action/upload-sarif@v3 → v4` | 仍 `@v3` | 同上，单行改动 |
| `github_actions/actions-docker-6534b7915f` | docker 官方 action v5/v3/v5/v3 → v7/v4/v6/v4 | v5/v3/v5/v3 | 价值真实，涉及 CI 镜像构建链 |
| `github_actions/actions-core-ebf2442a58` | `checkout@v4→v6`、`cache@v4→v5`、`setup-node@v4→v6` | v4/v4/v4 | **跨大版本**，需人工确认 |

→ 处置建议：**不合并旧提案**（基线已漂移数百提交，直接合会引入冲突与陈旧上下文）；正确做法是**让 dependabot 重新开 PR**（先删旧分支，或在 GitHub 端直接 close 旧 PR）。本地这 6 条可随分支删除；`actions-core-ebf2442a58` 因含大版本跳跃，标记为**需人工审阅**（先在 GitHub 重开、由 CI 验证后再定）。

**C 类 — Docker 基础镜像（1 个，需人工审阅）**

- `dependabot/docker/docker-base-cddebfc9ff`：8 个 `Dockerfile*`，`FROM node:22-alpine` → `node:25-alpine` / `node:25-bookworm-slim` / `node:25-slim`。
- main 当前口径为 **`node:22-alpine`**（LTS）。提案目标是 **Node 25（当前版本，非 LTS）**。
- → **不建议采纳**：Node 25 非 LTS，与生产基线不符；且 Dockerfile 集合在 main 上已重整（main 现有 Dockerfile 结构与分支时期不同）。建议：标记**需人工审阅**，关闭该 PR，改由维护者显式规划 Node LTS 升级窗口。

### 3.3 远端 22 条 dependabot 引用

远端引用本身由 GitHub 托管，删除本地引用（`git branch -dr`）**不会**删除 GitHub 上的分支；真正的远端清理须在 GitHub 端或 `git push <remote> --delete <branch>` 执行（属主管人工动作）。本报告不代为执行。

---

## 4. `temp-fix-secret` 特别审阅

> **本节不贴任何密钥/凭据原文**，只描述文件路径与性质。

### 4.1 拓扑与规模

| 项 | 值 |
|---|---|
| HEAD | `88b6929125` `feat: v1.8.0 Visual Workflow Orchestrator core implementation`（2026-04-02 14:45:50 +0200） |
| merge-base with `main` | `9dc2c79501`（2026-03-30 `docs: 更新记忆文件`） |
| ahead / behind | **39 / 1112** |
| 相对 merge-base 的 diff | **2773 files changed, +595,372 / −279,502** |
| 顶层分布 | `src/` 1367、`7zi-frontend/` 586、`docs/` 198、`tests/` 142、`e2e/` 47、`memory/` 35、`scripts/` 29 |
| 版本 | branch `package.json` version = **1.7.0**；main = **1.14.4** |

### 4.2 内容价值判断

**结论：作为代码来源，已被 main 大幅超越；但仍有两类不可丢弃的残余价值，必须人工处理。**

1. **v1.8.0 功能线未并入 main（39 个提交主体）**，代表性提交（经 `merge-base --is-ancestor` 验证 **均不在 main**）：
   - `88b6929125` feat: v1.8.0 Visual Workflow Orchestrator core implementation
   - `1fdc9dc31f` feat(v1.8.0): add AI Chat Task Creation Interface
   - `070624c4d9` feat(dashboard): add MonitoringCharts component with dark mode support（main 中**无同名文件**）
   - `577213c361` fix(tracing): 修复 TS 类型错误并迁移到 Sentry v10 API
   - `815de2af68` fix: resolve TypeScript errors in time-prediction-v160.test.ts
   - `ded516af29` fix(websocket-store): resolve race conditions and test failures
   - 另有 `940e888a96 备份：清理前状态`、`89a8330839 backup: before deleting duplicate -optimized files` 等备份性提交

   **判断**：main 版本号已是 1.14.4，且 main 树中已存在 `src/lib/workflow/VisualWorkflowOrchestrator.ts`、`src/lib/workflow/__tests__/*`、`7zi-frontend/src/lib/workflow/VisualWorkflowOrchestrator.ts`、`7zi-frontend/tests/integration/workflow-orchestrator.test.ts` 等**功能等价物**（main 的实现更完整：多出 `orchestrator-edge-cases`、`visual-orchestrator.core` 等测试）。因此 **v1.8.0 代码本身不构成「main 缺失的功能」**——除非后续人工比对发现某个具体子特性未回灌（建议按 §5.3 逐条抽查 `MonitoringCharts`、Sentry v10 迁移、AI Chat Task 创建三条线）。
   → **内容价值：低（代码），但非零（需抽查）。**

2. **敏感资产残留（必须处置，与代码价值无关）**：
   | 路径 | 在 main | 在 temp-fix-secret | 性质 |
   |---|---|---|---|
   | `.env.production` | **无（未追踪，正确）** | **有（被 git 追踪）** | 生产环境变量文件被提交进历史 |
   | `.env.test` | 无 | 有（被追踪） | 测试环境变量文件 |
   | `.env.example` | 有 | 有（内容较 main 少 110 行） | 模板，无害 |
   | `7zi-frontend/fix-jwt-secret.patch` | 无 | 有（132 行） | JWT 密钥相关补丁（历史遗留文件） |
   | `7zi-frontend/jwt-secret.test.ts` | 有 | 有（与 main 差异 +87/−81） | 测试文件 |
   | `docs/reports/JWT_SECRET_FIX_REPORT.md` | 有（位置 `docs/reports/`） | 无（位于仓库根） | 报告文档，已在 main 落地 |

   对 `.env.production` 的**结构化统计**（仅数量与长度，不含值）：共 7 个赋值项；其中 4 个值长度 ≥ 8 字符，但形态检查显示这 4 项全部属于**非机密类**（站点 URL / GitHub owner/repo 名 / Plausible site id / NODE_ENV / PORT / HOSTNAME），**未发现长随机串或 base64 形态的密钥**。`.env.test` 20 个赋值项、11 个非平凡值，以测试桩为主；`.env.example` 20 项中仅 1 项非平凡。
   → **判断**：本分支**没有发现真实凭据被提交**，但它**破坏了 `.env.production` 不入库的铁律**（AGENTS.md 铁律 4）。这类文件一旦进入历史就等于永久留档，删除分支并不能从历史中抹除对象，因此**处置重点不是删分支，而是审查该历史对象是否需要重写**（重写历史属高危操作，本报告不建议，也不在授权范围内）。

### 4.3 `temp-fix-secret` 建议动作

**需人工审阅 → 建议顺序**：
1. 先按 §5.3 抽查 3 条具体子特性是否已回灌 main；
2. 打留档 tag（保留可恢复性，**不删分支**）；
3. 敏感文件（`.env.production`、`.env.test`）**不重新引入工作区**，仅在私有 bundle 中保留；
4. 是否删除分支由主管决定——若确认无价值，删分支 + 打 tag 双保险；**不建议**在本轮做历史重写。

---

## 5. 其他已合并/未清理分支核对（顺带项）

### 5.1 `release/2026.03.20`
- HEAD `release/2026.03.20` 于 2026-03-21，`merge-base --is-ancestor` → **YES**（fully merged，ahead 0 / behind 1232）。
- **建议：删除**（可安全，先打 tag）。

### 5.2 `server-local-archive-20261211`
- 2026-12-11，`merge-base --is-ancestor` → **YES**（fully merged，ahead 0 / behind 251）。
- **建议：删除**（可安全，先打 tag）。注意：`server-local-archive-20261208` 仍 ahead 11，**保留**。

### 5.3 `server-local-archive-20261208`
- 2026-12-08，ahead 11 / behind 404，29 files，+2,383/−25（记忆/工作区文档）。
- **建议：保留**（AGENTS.md 铁律 2 的留档分支，是「本地独有内容不丢」的载体）。

### 5.4 `backup-before-rewrite`
- 2026-03-13，ahead 84 / behind 1354，6273 files、+1,399,207/−9,405；含 `user-api/`(948)、`_app_backup/`(59)、`src/mcp/node_modules/`（第三方依赖被误提交）等。
- 目录树中未见 `.env` 实体（仅 `docs/GITEA_SECRETS_GUIDE.md`、`scripts/configure-gitea-secrets.sh` 等**指南/脚本**，非凭据本身）。
- **建议：需人工审阅 → 强烈建议先打 tag + bundle 备份后再考虑删除**。这是「历史重写前备份」性质的分支，删除前需确认其中是否还留有任何未回灌的独有内容。

### 5.5 `cleanup/dead-code-2026-03-22`
- 2026-03-22，ahead 2（`533077b5f8 chore: clean up dead code and unused components`、`d78a1d1e30 fix: auth test environment and TypeScript union type issues`）/ behind 1213，79 files、+7,854/−3,803。
- 与 `temp-fix-secret` **互相不包含**（两者是不同祖先链上的平行分支）。
- **建议：需人工审阅 → 打 tag 后可删除**。理由：其主题（死代码清理、auth 测试环境、TS 联合类型）在 main 上已有对应演进，且落后 1213 个提交，直接合并风险高；tag 保留可随时 checkout 单个提交 cherry-pick。

---

## 6. 处置命令清单（**供主管人工执行；本代理未执行任何一条**）

> ⚠️ 铁律提醒：**删分支是 AGENTS.md 铁律禁止项**。以下命令仅在主管明确批准后，于人工终端执行。

### 步骤 0 — 前置备份（必做，先于任何删除）

```bash
cd /root/.openclaw/workspace

# 0.1 确认工作树干净、无他人未提交在制品
git status --porcelain=v1 | tee /tmp/r187c-status-before.txt
git stash list

# 0.2 全量 bundle 备份（含所有分支与 tag）—— 放在工作区之外的磁盘
mkdir -p /root/git-backups
git bundle create /root/git-backups/7zi-pre-branch-cleanup-$(date +%Y%m%d-%H%M).bundle --all
git bundle verify /root/git-backups/7zi-pre-branch-cleanup-*.bundle | tail -3

# 0.3 对每个待删分支打「只读可恢复」留档 tag（推荐，成本极低）
for b in <把 §6.2 的分支列表粘进来>; do
  git tag -a "archive/$(echo "$b" | tr '/' '-' | cut -c1-60)" "$b" \
    -m "R187-C 归档：删除本地分支前留档 ($(date +%F))"
done
git tag -l 'archive/*' | wc -l
```

> **强烈建议**：先只做步骤 0（备份 + tag），隔一个工作日确认无误后再执行 §6.2/§6.3 的删除。tag 是「可逆删除」——删了分支仍可用 `git checkout tags/archive/xxx` 恢复。

### 步骤 1 — 零风险：删除**已完全合入**的分支（2 个）

```bash
git branch -d release/2026.03.20              # -d（非 -D）会在未合并时自动拒绝，安全
git branch -d server-local-archive-20261211
```

### 步骤 2 — 零风险：删除**被 main 超越**的 dependabot 本地分支（21 个）

```bash
# 逐条执行，每条后人工确认输出为 "Deleted branch ... (was <sha>)"
git branch -D dependabot/npm_and_yarn/csstools/css-syntax-patches-for-csstree-1.1.2
git branch -D dependabot/npm_and_yarn/dev-tools-4a2bcddb0b
git branch -D dependabot/npm_and_yarn/lucide-react-1.7.0
git branch -D dependabot/npm_and_yarn/msw-2.12.14
git branch -D dependabot/npm_and_yarn/nextjs-0f8313140b
git branch -D dependabot/npm_and_yarn/nextjs-5a7daeb66e
git branch -D dependabot/npm_and_yarn/nextjs-c17686c997
git branch -D dependabot/npm_and_yarn/nextjs-ffa1af777e
git branch -D dependabot/npm_and_yarn/opentelemetry/sdk-trace-base-2.6.1
git branch -D dependabot/npm_and_yarn/pretty-format-27.5.1
git branch -D dependabot/npm_and_yarn/react-core-4ec730f73f
git branch -D dependabot/npm_and_yarn/swc/core-1.15.24
git branch -D dependabot/npm_and_yarn/swc/core-1.15.30
git branch -D dependabot/npm_and_yarn/types/socket.io-3.0.2
git branch -D dependabot/npm_and_yarn/typescript-eslint-8.57.2
git branch -D dependabot/npm_and_yarn/typescript-eslint-8.58.0
git branch -D dependabot/github_actions/actions/download-artifact-8
git branch -D dependabot/github_actions/actions/upload-artifact-7
git branch -D dependabot/github_actions/codecov/codecov-action-5
git branch -D dependabot/github_actions/github/codeql-action-4
git branch -D dependabot/github_actions/actions-docker-6534b7915f
git branch -D dependabot/npm_and_yarn/dev-tools-d9507c95a5   # 见下方注意
```

> **注意**：`dev-tools-d9507c95a5` 提议 `eslint ^9→^10` 与 `typescript ^5→^6`（两个大版本）。main 仍为 `eslint ^9.39.5` / `typescript ^5.9.3`。若主管希望未来推进这两个大版本，**不要合并此旧分支**（基线已漂移 958 个提交），而应在升级窗口让 dependabot 重新开 PR。因此本报告仍将其归入「可删除」，但**建议先在 GitHub 端记录下升级意图**。

### 步骤 3 — 需人工审阅后才可执行（5 个）

```bash
# 3.1 Docker node:25（非 LTS，勿采纳其内容，但分支可删）
git branch -D dependabot/docker/docker-base-cddebfc9ff

# 3.2 actions 大版本跳跃（含 checkout@v6 / setup-node@v6）——先重开 PR
git branch -D dependabot/github_actions/actions-core-ebf2442a58

# 3.3 cleanup 分支（先打 tag，见步骤 0.3）
git branch -D cleanup/dead-code-2026-03-22

# 3.4 temp-fix-secret —— 仅在完成 §4.3 抽查并打 tag 后
git branch -D temp-fix-secret

# 3.5 backup-before-rewrite —— 仅在 bundle+tag 双备份确认后
git branch -D backup-before-rewrite
```

### 步骤 4 — 远端引用与 GitHub 分支（主管单独决定）

```bash
# 4.1 只删本地远端引用（不触碰 GitHub，零风险）
git fetch --prune origin 7zi
git branch -dr origin/dependabot/...    # 逐条，见附录

# 4.2 删除 GitHub 上的 dependabot 分支（会关掉对应 PR；需主确认）
git push origin --delete dependabot/npm_and_yarn/nextjs-0f8313140b
# 注意：origin 与 7zi 指向同一 GitHub 仓库，删其一即可
```

### 步骤 5 — 验证与收尾

```bash
git branch -a | wc -l            # 期望：31 → 约 8~10
git fsck --no-progress            # 期望：无 dangling 异常告警
git count-objects -vH             # 可选：git gc --prune=now 前先确认 bundle 完好
```

### 步骤 6 — 失败回滚

| 情形 | 回滚命令 |
|---|---|
| 误删了仍需要的分支 | `git branch <name> archive/<name-slug>`（由步骤 0.3 的 tag 重建，指向同一提交） |
| 误删且未打 tag | `git reflog --date=iso | head -50` 找 sha → `git branch <name> <sha>` |
| tag 也不可用的极端情况 | `git clone /root/git-backups/7zi-pre-branch-cleanup-*.bundle recovered`（bundle 内含 `--all` 全部分支） |
| 误删远端 GitHub 分支 | GitHub 端从已合并 PR 的 "Revert PR" 或从 bundle/push-refs 恢复：`git push <remote> <sha>:refs/heads/<branch>` |
| 误 push（不适用，本轮不 push） | 一律用 `git push --force-with-lease` 之前先 `git fetch` 核对；铁律禁止 force push |

> **保底原则**：任何一步失败即**停止**，不继续后续步骤；先 `git reflog` 恢复，再决定是否重试。

---

## 7. 未执行事项声明

- ❌ 未删除任何本地分支
- ❌ 未删除任何远端引用或 GitHub 分支
- ❌ 未 force push / 未 `reset --hard` / 未 `git clean -fd`
- ❌ 未读取或输出任何 `.env*` 文件内容原文
- ❌ 未 push（本报告提交后仅本地提交）

---

## 8. 统计汇总

| 分类 | 数量 |
|---|---|
| 审计的本地分支 | **31**（含 `main`） |
| 审计的 dependabot 引用 | **46**（本地 24 + `origin/` 11 + `7zi/` 11） |
| **A. 拓扑上可安全删除**（已并入 main，删了不丢任何提交） | **2**（`release/2026.03.20`、`server-local-archive-20261211`） |
| **B. 建议删除**（内容已被 main 超越 / 提案已失效） | **24**（全部为 dependabot 本地分支；其中 3 个须先记录升级意图：docker-base、actions-core、dev-tools-d9507c95a5） |
| **C. 需人工审阅**（含 main 未有的内容，删除即丢弃） | **3**（`temp-fix-secret`、`backup-before-rewrite`、`cleanup/dead-code-2026-03-22`）+ 3 个 dependabot 升级意图复核项（docker-base / actions-core / dev-tools-d9507c95a5，已计入 B 类 24 内） |
| **D. 建议保留** | **2**（`main`、`server-local-archive-20261208`） |
| 合计 | 2 + 24 + 3 + 2 = **31** ✔ |

> 远端侧：22 条 dependabot 远端引用中，`origin/` 与 `7zi/` 指向同一 GitHub 仓库；其中 3 条（download-artifact-8、upload-artifact-7、sdk-trace-base-2.6.1）远端版本比本地同名分支更新，清理时以远端为准。另有 `origin/wabi/fix-7zi-e2e-startup`（ahead 7，未并入）需人工审阅。 |
