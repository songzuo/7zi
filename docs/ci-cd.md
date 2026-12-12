# 7zi CI/CD 说明（配合 `.github/workflows/`）

> 本文档是 T609 的产物。它描述**现有**流水线的真实行为（以仓库内的 YAML 为准），
> 并标明新增的 `security.yml` 门禁与适配点。不要把本文档当作隐藏的部署开关：
> 改行为请改 YAML，并同步更新本文档。

## 1. 流水线全景

| 文件 | 名称 | 触发 | 用途 | 判红策略 |
|------|------|------|------|----------|
| `.github/workflows/ci.yml` | CI/CD Pipeline | push（main/develop，忽略纯文档改动）、PR、手动 workflow_dispatch | 主流水线：安装依赖 → lint / 类型检查 / 单元测试（4 分片）→ 构建 → Docker → 预部署检查 → staging/production 部署（见 §3） | 硬门：**类型检查 + 构建**；lint / 单测 / E2E 为报告项（见 §2） |
| `.github/workflows/security.yml` | Security Gate（本任务新增） | push/PR（仅依赖清单或本文件变更）、手动 | 敏感文件守卫 + npm audit + gitleaks 密钥扫描 | 守卫、gitleaks 命中为硬失败意图；npm audit 当前只报告（见 §4） |
| `.github/workflows/security-scan-daily.yml` | Security Scan | 每日 cron（UTC 02:00）、手动 | 每日全面体检：依赖漏洞、密钥（TruffleHog --only-verified）、代码扫描 | 只报告不判红（避免每日失败邮件），除非手动时开 `fail_on_issues` |
| 其他（`tests.yml`、`performance-audit.yml`、`backend-ci.yml`、`v191-e2e-tests.yml` 等） | — | 见各自文件 | 历史测试/审计工作流 | 不在本文档范围内，勿与主流水线混改 |

### 包管理器与构建命令（现状核查结果）

- 根目录 `package.json`（`name: 7zi-frontend`）+ `package-lock.json`；同时存在 `pnpm-lock.yaml`。
  **流水线以 npm 为准**（`npm ci --prefer-offline`，`actions/setup-node` 的 `cache: npm`），与双锁并存的现状一致；pnpm 锁文件视为遗留，新增依赖后请同步清理，避免 CI 与本地不一致。
- Node 版本：`.nvmrc` = `22`，工作流 `env.NODE_VERSION: '22'`。
- 关键脚本（根目录）：`lint` = `eslint`、`type-check` = `tsc --noEmit`、`test:run` = `vitest run`、`build` = `next build`。
- 子项目：`7zi-frontend/`（Next.js，有 `pnpm-lock.yaml`）、`7zi-backend/`（Node + Jest，有独立 `package-lock.json`）。
  主流水线只构建根应用；子项目如需纳管，在 `ci.yml` 增加对应 job（不要横扫全仓 `npm ci`）。

## 2. 触发条件与门禁语义（`ci.yml`）

### 触发

- **push** 到 `main` / `develop`：纯 Markdown / `docs/**` 改动不触发（`paths-ignore`）。
- **pull_request** 到 `main` / `develop`。
- **workflow_dispatch**（手动）：可填 `skip_tests`（跳过单测，不推荐）、`run_e2e`（默认 false，当前必红，见 `.github/KNOWN-TEST-FAILURES.md`）、`environment`（staging/production）、`deploy_strategy`（blue-green/rolling）。
  - 注意：input 名禁止连字符（`inputs.skip-tests` 会被表达式解析成减法，是老坑）。

### 并发、缓存、超时

- 并发组：`github.workflow + ref`，同分支新提交自动取消旧运行（`cancel-in-progress: true`）。
- 缓存：`node_modules` + `~/.npm`（键含 `package-lock.json` 哈希）；构建额外缓存 `.next/cache`（Next.js Turbo）。
- 超时：每 job 均设 `timeout-minutes`（5–25 分钟不等；单测 4 分片各 25 分钟，防止历史上 10 分钟撞顶被杀）。
- 权限：`contents: read`、`deployments/packages/actions/pull-requests: write`（最小必要）。

### Lint / Test / Build 顺序与当前非阻断项

`setup → (lint ∥ typecheck ∥ test-unit ∥ build ∥ security)`；`build` 只依赖 `setup`（必跑），
`docker → pre-deploy → deploy-staging → deploy-production`（条件见 §3）。

⚠️ **当前报告项（非阻断）与历史债**，删掉 `continue-on-error` 前必须先看 `.github/KNOWN-TEST-FAILURES.md`：

1. ESLint：全仓既有积压（实测 410 errors / 1375 warnings），`lint` job 只记录结果到 Step Summary；
   另有 `format:check` 同为报告项，及 i18n key 审计（**只拦新增**缺失 key，补丁基线见 `.github/i18n-missing-baseline.json`，有真实事故背景：`Navigation.tsx` 的 `MISSING_MESSAGE` 导致整页白屏）。
2. 单元测试（4 分片）：约 15 项/分片既有断言失败，只报告；硬门是 `typecheck` + `build`，`summary` job 明确只以两者定成败。

## 3. 部署（仅 main，当前为手动确认）

### 触发与环境

| Job | 条件 | 说明 |
|-----|------|------|
| `pre-deploy` | `push` 到 `main`（`refs/heads/main`） | 下载构建产物、校验 `.next/standalone`、`.next/static`、`public`、生成部署清单 artifact。 |
| `deploy-staging` | 手动 `workflow_dispatch` | 当前**故意不**自动触发：注释记录了三条原因（目标目录 `/opt/7zi-frontend` 为旧快照且有未提交改动、`git pull` 必冲突；线上 7zi.com 并非跑此 Next 应用；`docker-compose up --build` 误触发有副作用）。恢复自动部署前先确认目录、脚本与健康检查端口。 |
| `deploy-production` | `main` + 手动 + `environment == production` | GitHub Environment `production`（URL `https://7zi.com`）。流程：部署前备份当前 `.next` 到 `/opt/backups/7zi-frontend-<时间戳>`（保留最近 5 份）→ `git pull` → `deploy-zero-downtime.sh`（缺失时回落 `docker-compose.prod.yml`）→ 健康检查（10 次重试）→ 成功后清理旧备份并打 release tag / 创建 GitHub Release。 |

> 按仓库铁律（`AGENTS.md`）：禁止 force push；本机/服务器同步走快进合并。
> **回滚也不要 force push**（见 §5）。

### 所需 Secrets（仅名称，不含值）

在仓库 **Settings → Secrets and variables → Actions**（及需要的 Environment）中配置：

| Secret 名称 | 用途 | 被谁引用 |
|-------------|------|----------|
| `SSH_PRIVATE_KEY` | 部署机 SSH 私钥（非口令） | `ci.yml` deploy-staging / deploy-production（写入 `~/.ssh/deploy_key`，chmod 600） |
| `PRODUCTION_HOST` | 生产部署目标主机 | `ci.yml` production |
| `STAGING_HOST` | 预发布部署目标主机 | `ci.yml` staging |
| `DEPLOY_USER` | 部署登录用户 | `ci.yml` 两部署 job |
| `GITHUB_TOKEN` | 平台自动注入，无需手填 | `ci.yml` release、`security.yml` gitleaks |
| `SNYK_TOKEN` | 可选：启用 Snyk 深度审计时才需要 | `.github/workflows/security-scan-daily.yml` |
| `VERCEL_TOKEN` / `SLACK_WEBHOOK_URL` | 可选：对应工作流启用时才需要 | 其他工作流 |

纪律：

- `.env.secrets` 与 `.env.production` **不进 Git**（已由 `.gitignore` 排除，`security.yml` 的守卫 job 若发现被跟踪会硬失败）。它们保留在服务器本地（已 `skip-worktree`），只改本地文件、不提交。
- 任何文档、日志、Issue 里都**不要**粘贴 Secret 的值；轮换密钥走 Secrets 页面，不是改仓库文件。

## 4. 安全流水线（`security.yml`，本任务新增）

路径过滤：依赖清单、源码、env 与凭据类路径（`**/.env*`、`**/*.pem`、`**/*.key`、`**/id_rsa*`、`**/id_ed25519*`）或本文件变更时在 push/PR 触发；手动 `workflow_dispatch` 可全量复跑。

1. **Sensitive-file guard**：`git ls-files` 检查（只看路径，不读内容）——`.env.secrets*` 或 `.env.production` 被跟踪均**硬失败**（2026-12-12 存量已清零并收紧；此前 `.env.production` 仅告警）。并提示 `.gitignore` 是否覆盖。
2. **Dependency audit（当前只报告）**：`npm audit --json --audit-level=<级别>`，完整 JSON 存 artifact `npm-audit`（14 天）。与 `ci.yml` 内嵌 audit 保持一致（`|| true`）。**收紧标准**：当 `npm audit --audit-level=high` 输出为 0 时，去掉该 job 的 `continue-on-error: true`，即可升级为硬门。
3. **Secret scan（gitleaks，增量硬门）**：只扫本次 diff，已用掩码报告位置；`GITHUB_TOKEN` 为平台自动注入，不需要额外 Secret。2026-12-12 已去掉 `continue-on-error`，命中即判红。每日全量仍由 `security-scan-daily.yml` 的 TruffleHog（`--only-verified`）承担。命中密钥时**先轮换、再清除历史**，不要把命中内容复制到 Issue/评论。

与既有审计的关系：`ci.yml` 的 `security` job 在 push 时跑 `npm audit --audit-level=moderate || true`；`security.yml` 负责 PR 门禁与可下载报告；每日扫描负责趋势。不要把三者合并成一条「全红全绿」的流水线——历史教训是那样会把既有债变成每日失败邮件。

## 5. 回滚流程

### 自动回滚（部署内建）

`deploy-production` 在健康检查 10 次重试全部失败后自动执行：停容器 → 从 `$BACKUP_DIR/.next` 恢复备份的 `.next` → 重启 → job 以失败退出（便于在 Actions 里看到红色并据此跟进）。

### 手动回滚（优先）

1. 在服务器上找回最近一次成功部署的备份：`/opt/backups/7zi-frontend-*`（流水线保留最近 5 份）。
2. 恢复该备份的 `.next` 到部署目录，重启服务（`docker-compose.prod.yml down/up` 或 `deploy-zero-downtime.sh`，以服务器现状为准）。
3. 健康检查：`curl -sf https://7zi.com/` 多次重试通过后再对外宣布恢复。
4. 若备份缺失或损坏，回退到上一个已知良好的 commit：`git fetch && git merge --ff-only <good-sha>` 后重新走部署（只允许快进；禁止 `git reset --hard` / force push）。

### 代码层回滚（revert，不重写历史）

- 用 `git revert <bad-sha>` 新建回滚提交，走普通 PR / push 触发 CI，再按 §3 手动部署。
- 若事故由单个坏 job 引起且尚未部署，直接取消该次 workflow run（并发取消已开启，发新提交也会取消旧运行）。

## 6. 适配点 / 后续改造清单

- [ ] `pnpm-lock.yaml` 与 `package-lock.json` 双锁并存，选择单一包管理器后在 README 与本文件同步更新。
- [ ] `7zi-frontend/`、`7zi-backend/` 是否独立纳管 CI；若纳管，给各子项目加独立 job，不要把根流水线改成全仓扫描。
- [ ] 清零 lint / 单测基线（见 `.github/KNOWN-TEST-FAILURES.md`）后，逐项去掉对应 job 的 `continue-on-error: true`，并把 `security.yml` 的 npm audit 升级为硬门。
- [ ] 恢复 staging 自动部署前，确认 `/opt/7zi-frontend` 目录状态、`deploy-zero-downtime.sh` 是否存在、健康检查端口。
- [ ] 新增任何 Secret 时，只在本文件补「名称 + 用途」，禁止写值。

## 7. 验证方式

```bash
# YAML 语法自检（本地）
python3 -c "import yaml,glob; [yaml.safe_load(open(f)) for f in glob.glob('.github/workflows/*.yml')]; print('YAML OK')"
# 密钥文件未被跟踪
git ls-files | grep -E '\.env\.secrets|\.env\.production$' || echo "clean"

# 在 GitHub 上：Actions 页手动 Run workflow → Security Gate（audit_level 选 informational 先冒烟）
```

相关注释与历史事故记录在各 YAML 文件头与 `.github/KNOWN-TEST-FAILURES.md`，读 YAML 顶部注释再改动。
