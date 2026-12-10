# 7zi 平台部署指南（v2 · 权威操作手册）

> **定位**：本文件是 7zi 平台的**部署操作手册**。
> **纪律**：只写命令与配置项的**名称**，不写任何密钥、口令、token 值 —— 需要值时从服务器本地文件或 GitHub Secrets 页面读取。
> **依据**：内容全部对照仓库内真实文件写成，主要来源：
> 根 `deploy.sh`、`.github/workflows/ci.yml`、`.github/workflows/security.yml`、`docs/ci-cd.md`、
> `docker-compose.yml`、`docker-compose.zero-downtime.yml`、`docker-compose.staging.yml`、`docker-compose.dev.yml`、`7zi-frontend/docker-compose.prod.yml`、`nginx/nginx.conf`、
> `monitoring/`、`prisma/`、`src/lib/db/migrations.ts`。
>
> **与既有文档的关系**：`docs/DEPLOYMENT-GUIDE.md`（2026-03 的通用指南）与根目录 `DEPLOYMENT_GUIDE.md` 均为既有文档，**未做任何改动**。
> 本文件是面向「当前仓库真实状态」的部署操作手册，两者并存。
>
> **生成日期**：2026-12-09 ｜ 任务编号 T603

---

## 目录

1. [前置条件](#1-前置条件)
2. [首次部署全流程](#2-首次部署全流程)
3. [日常发布流程](#3-日常发布流程)
4. [回滚](#4-回滚)
5. [常见故障排查](#5-常见故障排查)
6. [容器编排说明](#6-容器编排说明)
7. [监控与告警接入](#7-监控与告警接入)
8. [已知限制与前置条件](#8-已知限制与前置条件)
9. [相关文档索引](#9-相关文档索引)

---

## 1. 前置条件

### 1.1 目标机与路径（取自 `deploy.sh` 顶部常量）

| 项 | 值 | 出处 |
|---|---|---|
| 项目名 | `7zi-frontend` | `deploy.sh` `PROJECT_NAME` |
| 部署主机 / IP | `7zi.com` / `198.44.179.155` | `SERVER_HOST` / `SERVER_IP` |
| 登录用户 | `root` | `SERVER_USER` |
| 部署目录 | `/opt/7zi-frontend` | `DEPLOY_PATH` |
| 备份目录 | `/opt/backups/7zi-frontend` | `BACKUP_PATH` |
| 部署历史 | `/opt/backups/7zi-frontend/deploy-history.json` | `HISTORY_FILE` |
| 部署环境变量 | `ENVIRONMENT`（dev / staging / production，默认 production） | `deploy.sh` |

### 1.2 资源规格

依据 `docker-compose.yml` 的 `deploy.resources` 与 `Dockerfile` 的 standalone 构建：

- **CPU / 内存**：前端容器限制 `cpus: '1'`、`memory: 512M`（reservations `0.25` / `128M`）；
  `7zi-frontend/docker-compose.prod.yml` 限制 `memory: 512M`。
  → 宿主机建议 **≥ 2 vCPU / 4 GB RAM**；若 Prometheus / Grafana 同机部署则 **≥ 8 GB**。
- **磁盘**：`.next` 构建产物 + 镜像层 + 备份（保留 3 份）需 **≥ 20 GB 可用**。
  `scripts/disk-monitor.sh` 在使用率 > 75% 时告警，`scripts/cleanup-disk.sh` 用于清理。
- **端口**：容器内应用固定 `3000`（`Dockerfile` `ENV PORT=3000` / `EXPOSE 3000`）；
  对外入口是 nginx 的 `80/443`（`nginx/nginx.conf`）。
  ⚠️ **生产源站的 3000 不是对外服务端口**，详见 §2.8。

### 1.3 域名与证书

| 项 | 值 / 位置 |
|---|---|
| 生产域名 | `https://7zi.com`（GitHub Environment `production` 的 URL） |
| Staging 域名 | `https://staging.7zi.com`（Environment `staging` 的 URL） |
| 证书路径（容器内） | `/etc/nginx/ssl/fullchain.pem`、`/etc/nginx/ssl/privkey.pem`（`nginx/nginx.conf`） |
| 证书挂载 | `./nginx/ssl:/etc/nginx/ssl:ro`（根 `docker-compose.yml` 的 nginx 服务） |
| 静态站现状 | 线上 7zi.com 由 nginx 静态站承担（见 `ci.yml` 的 `deploy-staging` 注释），**不跑本 Next 应用** |

> `nginx/ssl/` 不在仓库中（证书不入库）。首次部署前需在服务器上放置真实证书文件。
> 证书签发/续期另见 `docs/SSL_RENEWAL*` 与 `docs/cloudflare-setup.md`。

### 1.4 依赖版本

| 组件 | 版本 | 依据 |
|---|---|---|
| Node.js | `22` | `.nvmrc` = `22`；`ci.yml` `env.NODE_VERSION: '22'` |
| 包管理器 | **npm 为准** | `ci.yml` 用 `npm ci --prefer-offline` + `actions/setup-node` `cache: 'npm'` |
| Docker / Compose | 宿主机需有 `docker` 与 `docker-compose` | `deploy.sh` `check_prerequisites` 检查 `docker --version` |
| Prisma | **尚未安装** | `prisma/README.md`：首次使用需 `npm i -D prisma && npm i @prisma/client` |

> ⚠️ **双锁并存**：根目录同时存在 `package-lock.json` 与 `pnpm-lock.yaml`（`docs/ci-cd.md` §6 已列为待办）。
> CI 以 npm 为准；`scripts/install-deps.sh` 走 pnpm 路径并做顶层可解析性校验。**两者行为不一致的风险尚未消除**，见 §8。

### 1.5 需要的 GitHub Secrets（仅名称）

来源：`docs/ci-cd.md` §3 与 `.github/SECRETS.md`。

| Secret 名称 | 用途 | 被谁引用 |
|---|---|---|
| `SSH_PRIVATE_KEY` | 部署机 SSH 私钥（写入 `~/.ssh/deploy_key`，`chmod 600`） | `ci.yml` `deploy-staging` / `deploy-production` |
| `PRODUCTION_HOST` | 生产部署目标主机 | `ci.yml` `deploy-production` |
| `STAGING_HOST` | 预发布部署目标主机 | `ci.yml` `deploy-staging` |
| `DEPLOY_USER` | 部署登录用户 | `ci.yml` 两个部署 job |
| `GITHUB_TOKEN` | 平台自动注入（Release / gitleaks） | `ci.yml`、`security.yml` |
| `SNYK_TOKEN` | 可选：启用 Snyk 深度审计 | `security-scan-daily.yml` |
| `VERCEL_TOKEN` / `SLACK_WEBHOOK_URL` | 可选：对应工作流启用时 | 其他工作流 |

### 1.6 需要的服务器端环境变量（仅名称）

**A. `deploy.sh` 校验的变量**（`validate_environment()`，在服务器端 `$DEPLOY_PATH/<env 文件>` 内 grep，缺失只告警不中止）：

| 环境 | 必需变量 |
|---|---|
| dev | `ENVIRONMENT`、`SERVER_HOST`、`NEXT_PUBLIC_GA_ID` |
| staging | `ENVIRONMENT`、`SERVER_HOST`、`NEXT_PUBLIC_GA_ID` |
| production | `ENVIRONMENT`、`SERVER_HOST`、`NEXT_PUBLIC_GA_ID`、`NEXT_PUBLIC_UMAMI_ID` |

`deploy.sh` 自身读取的本地变量：`ENVIRONMENT`、`SSH_PASSWORD`（回退 `SERVER_PASS`）、
`HEALTH_INTERNAL_PORT`（默认 `3000`）、
`HEALTH_PUBLIC_URLS`（默认 `http://127.0.0.1/api/health https://7zi.com/api/health`）、
`HEALTH_BROWSER_UA`（默认 Chrome UA）。

**B. 应用运行时变量**（名称取自 `.env.example` / `.env.docker.example` / compose 文件）：

- 基础：`NODE_ENV`、`PORT`、`HOSTNAME`
- 统计：`NEXT_PUBLIC_GA_ID`、`NEXT_PUBLIC_UMAMI_ID`、`NEXT_PUBLIC_UMAMI_URL`、`NEXT_PUBLIC_PLAUSIBLE_ID`、`NEXT_PUBLIC_BAIDU_ID`
- 数据库：`DATABASE_URL`（Prisma，如 `file:./dev.db`）、`DATABASE_PATH`（better-sqlite3 运行时）
- 缓存 / 限流：`REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD`、`REDIS_TLS`、`REDIS_DB`、`RATE_LIMIT_*`
- 鉴权 / CSRF：`JWT_SECRET`、`CSRF_SECRET`
- 邮件：`RESEND_API_KEY`、`CONTACT_EMAIL`、`FROM_EMAIL`
- 监控：`METRICS_TOKEN`（见 §7.1）、`SENTRY_AUTH_TOKEN`、`NEXT_PUBLIC_SENTRY_DSN`
- 第三方 AI（可选）：`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`DEEPSEEK_API_KEY`、`SILICONFLOW_API_KEY`、`VOLCENGINE_API_KEY`、`ZHIPU_API_KEY`、`MINIMAX_API_KEY`、`DASHSCOPE_API_KEY`、`GOOGLE_API_KEY`
- OAuth（可选）：`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`、`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
- 告警（可选）：`SLACK_WEBHOOK_URL`、`SLACK_CHANNEL`、`SLACK_ALERTING_ENABLED`、`SLACK_ALERT_MIN_LEVEL`

> `.env.secrets` 与 `.env.production` **不进 Git**，保留在服务器本地（已 `git update-index --skip-worktree`），只改本地文件、不提交。

---

## 2. 首次部署全流程

> 固定顺序：拉代码 → 安装依赖 → 构建 → 配置环境 → 数据库迁移 → 启动 / 容器编排 → nginx 与证书 → 冒烟验证。

### 2.1 拉代码

CI 侧（`ci.yml` `deploy-staging` / `deploy-production` 的 SSH 块内）：

```bash
cd /opt/7zi-frontend
git pull origin main
```

手工同步（`deploy.sh` 用 rsync，`--delete` 且排除敏感与构建目录）：

```bash
rsync -avz --delete \
  --exclude '.git' --exclude 'node_modules' --exclude '.next' --exclude 'coverage' \
  --exclude '*.log' --exclude '.env.local' --exclude '.env.development' \
  --exclude '.env.staging' --exclude '.env.production' \
  -e "sshpass -p '$SERVER_PASS' ssh -o StrictHostKeyChecking=no" \
  ./ root@7zi.com:/opt/7zi-frontend/
```

> 仓库铁律（`AGENTS.md`）：**只允许快进合并** `git fetch && git merge --ff-only`；
> 禁止 force push / 删分支 / 未备份的 `git reset --hard` / `git clean -fd`。

### 2.2 安装依赖

CI 侧（`ci.yml` `setup` / `build` job）：`npm ci --prefer-offline`（缓存未命中时执行）。
手工侧用幂等安装脚本：

```bash
bash scripts/install-deps.sh /opt/7zi-frontend
```

退出码：`0` 依赖就绪 ｜ `1` 安装失败 ｜ `2` 校验失败（有包无法顶层解析）。

### 2.3 构建

```bash
npm run build          # = NODE_ENV=production next build
```

CI 侧 `build` job 额外设 `NEXT_TELEMETRY_DISABLED=1`、`NODE_ENV=production`，
并上传 `.next/standalone`、`.next/static`、`public` 三个 artifact（保留 1 天）。

容器内构建（`deploy.sh` 蓝绿槽位步骤）：

```bash
cd /opt/7zi-frontend
docker-compose -f <compose 文件> build 7zi-frontend-<槽位> --no-cache
```

### 2.4 配置环境

1. 从 `.env.example` / `.env.docker.example` / `.env.production.example` 取变量**名称**清单。
2. 在服务器上准备 `$DEPLOY_PATH/.env.production`（production）、`.env.staging`、`.env.development`
   —— 文件名由 `deploy.sh` 的 `get_env_file()` 决定。
3. 校验：`ENVIRONMENT=production ./deploy.sh check`（走 `check_prerequisites` + `validate_environment`）。
4. 写入 `METRICS_TOKEN`（见 §7.1）—— **上线前必须完成，缺失时生产 `/api/metrics` 直接 401**。

### 2.5 数据库迁移

仓库提供两条路径，按需选择。

**路径 A：运行时迁移器（better-sqlite3 / SQLite）** —— `src/lib/db/migrations.ts`

- `migrate()`：按序执行未应用的迁移（含 **v8** `v192_users_orders_payments`，即 T605 的 users / orders / payment_records 三表 + 27 索引 + FK + CHECK 约束）。
- 失败时自动调用该迁移的 `down()` 回退并抛复合错误。
- `rollback(targetVersion)`：回退到指定版本（T605 三表运行时回滚为 `rollback(7)`）。
- `getCurrentVersion()`：读取 `migrations` 表的 `version`。
- 触发方式：应用启动时自动执行。

**路径 B：Prisma 迁移（需先安装 Prisma）**

```bash
npx prisma migrate deploy     # 应用迁移
npx prisma db seed            # 种子（幂等）
node prisma/verify-t605.cjs   # 20 项端到端校验（up→seed→约束→down→再up）
```

手工回滚（Prisma 无原生 down）：

```bash
sqlite3 dev.db < prisma/migrations/20261209000000_init_users_orders_payments/down.sql
```

> **前置依赖**：`tenants` / `plans` 表与默认租户行来自 `src/lib/db/migrations/001_multi_tenant.sql`，**空库必须先跑它**。
> 生产库备份见 `scripts/backup-db.sh`（`DB_PATH=/opt/7zi/data/db.sqlite` → 备份至 `/opt/7zi/backups`）。

### 2.6 启动 / 容器编排

手工启动（`deploy.sh` 蓝绿步骤）：

```bash
# green 槽位（带 profile）
docker-compose -f <compose 文件> --profile green up -d 7zi-frontend-green
# blue 槽位
docker-compose -f <compose 文件> up -d 7zi-frontend-blue
```

或用根 compose（开发/测试形态，含 nginx）：

```bash
docker compose up -d --build
```

> ✅ **compose 契约文件已落盘**：`deploy.sh` 的 `get_compose_file()` 期望
> `docker-compose.dev.yml` / `docker-compose.staging.yml` / `docker-compose.zero-downtime.yml`，
> **三者均在仓库根目录存在**（T612 落盘，与本文档一致；仓库内另有根 `docker-compose.yml`、
> `7zi-frontend/docker-compose.yml`、`7zi-frontend/docker-compose.prod.yml`、
> `7zi-frontend/docker-compose.prod.optimized.yml`）。
> 文件前置已满足，但 **`./deploy.sh deploy` 在 staging/测试机完整演练前仍不得原样对生产执行** —— 见 §8 与 §5.1。

### 2.7 nginx 配置与证书

1. 证书就位：容器内 `/etc/nginx/ssl/fullchain.pem`、`/etc/nginx/ssl/privkey.pem`，
   由 `./nginx/ssl:/etc/nginx/ssl:ro` 挂载。
2. 上游切换（`deploy.sh` 蓝绿切换核心动作）：

```bash
cd /opt/7zi-frontend
cat > nginx/conf.d/upstream.conf << 'UPSTREAM'
upstream frontend_backend {
    server 7zi-frontend-<槽位>:3000;
    keepalive 32;
}
UPSTREAM
docker exec 7zi-nginx nginx -s reload
```

3. 仓库内 upstream 模板：`nginx/conf.d/upstream.conf`（默认 blue，green 为注释态）。
   nginx 主配置：`nginx/nginx.conf`（静态资源、安全头、缓存策略、日志格式）。

### 2.8 冒烟验证

**三层判定**（`deploy.sh` `health_check()` 的真实设计，勿简化）：

| 层 | 判据 | 说明 |
|---|---|---|
| 1 | 容器处于 running | `docker ps --filter 'name=<容器>' --filter 'status=running'` |
| 2 | **容器内自检（权威）** | 容器内请求 `http://127.0.0.1:3000/api/health` |
| 3 | 公开入口 | `http://127.0.0.1/api/health` 与 `https://7zi.com/api/health` |

关键要点（`deploy.sh` 注释中的实测记录）：

- 应用在容器内监听 **3000**，但生产源站直接 curl `127.0.0.1:3000` 会连接被拒
  —— **3000 不是宿主机对外端口**，公开入口是 nginx(80/443)。
- Cloudflare / WAF 会拦截默认 curl UA（首页 403），**健康检查必须带浏览器 UA**（`HEALTH_BROWSER_UA`）。
- 蓝绿切换前新槽位尚未挂到 upstream，公开入口默认**只告警**；传 `"strict"` 才作为硬失败（用于流量已切换后的回滚校验）。

手工冒烟命令：

```bash
# 容器内（权威）
docker exec <容器ID> node -e "require('http').get('http://127.0.0.1:3000/api/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

# 公开入口（带浏览器 UA）
curl -s -o /dev/null -w '%{http_code}\n' -L --max-time 15 -A "$HEALTH_BROWSER_UA" -H 'Host: 7zi.com' https://7zi.com/api/health
```

或直接用仓库脚本：

```bash
./deploy.sh health          # = health_check "<当前 7zi-frontend 容器>" strict
```

---

## 3. 日常发布流程

### 3.1 CI 触发条件（`.github/workflows/ci.yml`）

| 事件 | 条件 |
|---|---|
| `push` | 分支 `main` / `develop`；`paths-ignore` 排除 `**.md`、`docs/**`、`.github/ISSUE_TEMPLATE/**`（纯文档改动不触发） |
| `pull_request` | 目标分支 `main` / `develop` |
| `workflow_dispatch` | 手动；inputs：`skip_tests`、`run_e2e`、`environment`（staging/production）、`deploy_strategy`（blue-green/rolling） |

并发：`group: ${{ github.workflow }}-${{ github.ref }}`，`cancel-in-progress: true`（同分支新提交自动取消旧运行）。

> ⚠️ input 名里**不能有连字符**：GitHub 表达式会把 `inputs.skip-tests` 解析成减法，静默变假值。文件里原有三处踩过这个坑，已修正为 `skip_tests` / `run_e2e` / `deploy_strategy`。

### 3.2 各 job 门禁语义

| Job | 条件 | 门禁语义 |
|---|---|---|
| `setup` | — | 缓存 `node_modules` + `~/.npm`，未命中时 `npm ci --prefer-offline` |
| `security` | 仅 push 或手动 | `npm audit --audit-level=moderate`（**只报告**） |
| `lint` | — | `npm run lint`，**报告项**（`continue-on-error: true`；既有积压见 `.github/KNOWN-TEST-FAILURES.md`） |
| `typecheck` | — | `npm run type-check` → **硬门** |
| `test-unit` | `skip_tests != true` | 4 分片并行 vitest；**报告项** |
| `build` | — | `next build` → **硬门**（与 typecheck 构成当前的两个硬门） |
| `docker` | — | 构建镜像并推送 |
| `pre-deploy` | 仅 `main` | 部署前检查（无生产环境部署权限） |
| `deploy-staging` | staging 环境 | SSH 部署到预发布 |
| `deploy-production` | production 环境 | SSH 部署到生产（需 environment 审批） |
| `summary` | — | 汇总各 job 结果 |

> 硬门现状：**只有 `typecheck` 与 `build`**。lint 与单测是报告项，不阻断合并（历史积压原因，见 `.github/KNOWN-TEST-FAILURES.md`）。

### 3.3 发布步骤（人工视角）

1. **提交**：`git fetch && git merge --ff-only`（禁止 force push / 删分支）。
2. **触发 CI**：push 到 `main`，或 `workflow_dispatch` 手选 environment 与 deploy_strategy。
3. **看门禁**：`typecheck` 与 `build` 必须绿；`lint` / `test-unit` 即使红也要人工判断是否本次引入。
4. **预发布**：CI 自动部署 staging → 在 staging 域名做冒烟验证（§2.8 三层判定）。
5. **生产**：`deploy-production` 需 GitHub Environment 审批 → 部署 → 冒烟验证 → 观察监控面板（§7）。
6. **留痕**：部署历史写入 `/opt/backups/7zi-frontend/deploy-history.json`；`./deploy.sh history` 可查。

### 3.4 部署前后检查清单

**部署前**
- [ ] `./deploy.sh check` 通过（依赖 + 环境变量）
- [ ] 数据库已备份（`scripts/backup-db.sh`）
- [ ] `METRICS_TOKEN` 已双写（secrets 文件 + 前端 `.env.production`）
- [ ] 目标 compose 文件存在（三个契约文件见 §8 说明；部署前仍须 `test -f` 复核目标机已同步到 T612 版本）

**部署后**
- [ ] `./deploy.sh health`（strict）通过
- [ ] 容器内 `/api/health` 返回 200
- [ ] 公开入口带浏览器 UA 返回 200
- [ ] Prometheus target 状态为 up（见 §7）
- [ ] Grafana 面板有数据、无 5xx 尖峰

---

## 4. 回滚

### 4.1 自动回滚

`deploy.sh` 的蓝绿部署在健康检查失败时会触发回退：切回上一个可用槽位并恢复 upstream 配置。
回滚校验使用 `health_check "<容器>" strict` —— 公开入口不可达时**作为硬失败**（非 strict 模式下只告警）。

### 4.2 手动回滚命令

```bash
# 回滚到指定历史版本（deploy.sh 的 rollback_to_version）
./deploy.sh rollback <version>

# 快速回滚到上一个可用备份（deploy.sh 的 quick_rollback）
./deploy.sh rollback-quick

# 可用备份列表
./deploy.sh backups

# 部署历史
./deploy.sh history
```

### 4.3 数据库回滚

迁移失败时运行时迁移器会**自动调用该迁移的 `down()`** 并抛错。手工回滚：

```bash
# SQLite 运行时迁移器
# rollback(targetVersion)：T605 三表回滚到 v7
sqlite3 /opt/7zi/data/db.sqlite < prisma/migrations/20261209000000_init_users_orders_payments/down.sql
```

> Prisma 无原生 down 迁移，用 `prisma/migrations/*/down.sql` 手工执行。
> **回滚数据库前务必先备份**（`scripts/backup-db.sh`）。

### 4.4 回滚后验证

```bash
./deploy.sh health
./deploy.sh status
```

---

## 5. 常见故障排查

### 5.1 `./deploy.sh deploy` 报找不到 compose 文件

**现象**：`get_compose_file()` 返回的 `docker-compose.{dev,staging,zero-downtime}.yml` 在目标机上不存在（仓库根目录三者已由 T612 落盘）。

**原因**：目标机未同步到含三个契约文件的版本（或在错误目录执行）。

**处置**：先核对目标机文件（§3只读核验）；缺失则同步 T612 落盘版本后再试。**不要**直接改 `deploy.sh` 的分支逻辑，除非走正式评审。

### 5.2 健康检查返回 000 / 连接被拒

**原因**：应用在容器内监听 3000，但宿主机上 curl `127.0.0.1:3000` 连不上 —— 3000 不是对外端口。

**处置**：改用容器内自检（权威）+ 公开入口（带浏览器 UA），见 §2.8。

### 5.3 公开入口返回 403

**原因**：Cloudflare / WAF 拦截默认 curl User-Agent。

**处置**：加 `-A "$HEALTH_BROWSER_UA"`（默认 Chrome UA）。

### 5.4 构建失败 / 类型错误

```bash
npm ci --prefer-offline
npm run type-check
npm run build
```

类型错误阻断 CI（硬门）；`next build` 失败同样阻断。

### 5.5 数据库迁移失败

- 运行时迁移器会自动执行 `down()` 回退并抛复合错误 —— **先看错误里的迁移版本号**。
- 空库报错找不到 `tenants` / `plans` → 先跑 `src/lib/db/migrations/001_multi_tenant.sql`。
- `prisma: command not found` → prisma 未安装：`npm i -D prisma && npm i @prisma/client`。

### 5.6 磁盘不足

```bash
df -h
bash scripts/disk-monitor.sh      # 使用率 > 75% 告警
bash scripts/cleanup-disk.sh      # 清理
./deploy.sh cleanup                # 清理部署侧产物
```

### 5.7 容器起不来 / 反复重启

```bash
./deploy.sh logs <服务名> 100
./deploy.sh status
docker ps -a --filter 'name=7zi-frontend'
```

### 5.8 监控没有数据

见 §7.3。

---

## 6. 容器编排说明

### 6.1 根 `docker-compose.yml`

仓库里有**两套编排**，职责不同，不要混用：

**A. 根 `docker-compose.yml`** —— 应用与网关

| 服务 | 职责 | 关键点 |
|---|---|---|
| `7zi-frontend` | Next.js 应用 | `deploy.resources`：`cpus: '1'`、`memory: 512M`；端口 3000 |
| `nginx` | 反向代理 + 静态资源 | 监听 80/443；挂载 `./nginx/ssl:/etc/nginx/ssl:ro`；上游指向 `nginx/conf.d/upstream.conf` |

**B. `monitoring/docker-compose.yml`** —— 可观测性栈

| 服务 | 职责 |
|---|---|
| `prometheus` | 指标抓取（15s 间隔，Bearer `credentials_file`） |
| `grafana` | 看板（provisioning 自动加载 `monitoring/grafana/dashboards/`） |
| `alertmanager` | 告警路由 |
| `loki` / `promtail` | 日志聚合与采集 |
| `node-exporter` / `cadvisor` | 主机与容器指标 |
| `pushgateway` | 手工推送指标 |
| `health-service` | 健康检查服务 |

### 6.2 蓝绿槽位

`deploy.sh` 用 `blue` / `green` 两个槽位 + upstream 切换实现零停机：

1. 新版本构建到空闲槽位；
2. 容器内健康检查通过；
3. 改写 `nginx/conf.d/upstream.conf` 指向新槽位；
4. `docker exec 7zi-nginx nginx -s reload`；
5. 观察；异常则切回旧槽位。

### 6.3 数据卷

数据库与备份路径见 §2.5（`/opt/7zi/data/db.sqlite` → `/opt/7zi/backups`）。
**容器重建前务必确认卷已挂载**，否则 SQLite 数据会丢。

### 6.4 依赖顺序

`7zi-frontend` → `nginx`（依赖 upstream）→ `prometheus` → `grafana`。
Redis 为可选依赖：无 `REDIS_URL` 时 `src/lib/redis/client.ts` 返回 undefined 并降级为内存缓存。

---

## 7. 监控与告警接入

### 7.1 指标端点

- 端点：`GET /api/metrics`（路由位于 **`7zi-frontend/src/app/api/metrics/route.ts`**）
- 实现：`7zi-frontend/src/lib/monitoring/prometheus-server.ts`（prom-client 注册表，`globalThis` 单例防 HMR 重复注册）
- 鉴权：`Authorization: Bearer <METRICS_TOKEN>`；**生产未配置 token 时 fail-closed 返回 401**
- 指标：`http_requests_total{method,path,status}`、`http_request_duration_seconds`（histogram）、进程内存 / CPU
- 采集链路：Edge 代理 `7zi-frontend/src/proxy.ts` 计时埋点 → `metrics-bridge.ts` 环形缓冲 → 路由 drain；路径归一化（UUID→`:id`，长度 ≤ 64）防基数爆炸

### 7.2 抓取与告警规则（均在 `monitoring/` 目录树下）

| 文件 | 内容 |
|---|---|
| `monitoring/prometheus/prometheus.yml` | 抓取配置，含 `7zi-frontend` job（15s 间隔，Bearer `credentials_file`） |
| `monitoring/prometheus/rules/frontend_api_rules.yml` | **15 条规则** —— 5xx 错误率（>10% critical / >5% warning）、P95 延迟（>3s / >1s）、P99、Auth / AI 路由专属、QPS、端点不可达、进程内存 / CPU |
| `monitoring/prometheus/rules/alert_rules.yml` | 既有告警规则 |
| `monitoring/prometheus/rules/health_check_rules.yml` | 健康检查相关规则 |
| `monitoring/prometheus/secrets/metrics_token.example` | token 文件格式示例（真实文件不入库） |
| `monitoring/grafana/dashboards/7zi-api-dashboard.json` | 15 个面板（错误率 / P95 / QPS / 分位曲线 / 按路由拆分 / 进程资源） |
| `monitoring/grafana/provisioning/dashboards/dashboards.yml` | Grafana 自动加载配置 |
| `monitoring/docker-compose.yml` | Prometheus / Grafana / Alertmanager 编排 |

### 7.3 上线前必做

1. 生成 `METRICS_TOKEN`（高强度随机串）；
2. **双写**：`secrets 文件` + 前端 `.env.production`；
3. compose 中挂载 token 文件（已 gitignore）；
4. 重启容器；
5. 验证：Prometheus Targets 页面 `7zi-frontend` 为 **up**；Grafana 面板有数据。

> 若 `/api/metrics` 返回 401：先查 token 是否双写成功，再查 Prometheus 的 `credentials_file` 路径是否挂载正确。

### 7.4 缓存监控

`docs/performance/caching-design.md` 定义了缓存层指标与告警阈值（命中率 0.8、TTL 抖动 ±10%）——
**阈值为经验值，上线后需按真实基线回调**。

---

## 8. 已知限制与前置条件

| # | 问题 | 影响 | 建议 |
|---|---|---|---|
| 1 | 三个 compose 契约文件已落盘（T612），但生产蓝绿未经 staging/测试机完整演练；CI 回退文件 `deploy-zero-downtime.sh` / 根 `docker-compose.prod.yml` 仍缺失 | **不得宣称零停机可用；`./deploy.sh deploy` 演练前不得对生产执行**，CI 回退路径仍无法直接成功 | 先完成演练（§5.1/§5.3），CI 回退按 `docs/FINAL-DEPLOYMENT-GUIDE.md` §5.3 修正 |
| 2 | 仓库仍跟踪 `.env.production`（根 + `7zi-frontend/`） | 密钥有泄露风险 | `git rm --cached` + 确认服务器本地文件在位 —— **需单独授权** |
| 3 | `package-lock.json` 与 `pnpm-lock.yaml` 双锁并存 | CI（npm）与本地脚本（pnpm）行为可能不一致 | 择一锁定，另一个移出仓库 |
| 4 | prisma 未安装 | `prisma/` 相关命令不可用 | 首次使用时安装；空库先跑 `001_multi_tenant.sql` |
| 5 | 部署当前需人工确认 | `ci.yml` 注释说明线上为 nginx 静态站、staging 目录为旧快照 | 恢复自动部署的前置条件见 `docs/ci-cd.md` |
| 6 | lint 与单测在 CI 中只报告不阻断 | 质量门禁偏弱 | 清理积压后改为硬门（见 `.github/KNOWN-TEST-FAILURES.md`） |
| 7 | 部分既有测试断言存在语义冲突待裁决 | 若干域的 failed≠0 | 需评审后统一修订断言 |
| 8 | `METRICS_TOKEN` 未双写前监控不可用 | Prometheus target 会 down | 上线前执行 §7.3 |

---

## 9. 相关文档索引

| 文档 | 内容 |
|---|---|
| `deploy.sh` | 部署脚本本体（蓝绿、备份、健康检查、回滚） |
| `.github/workflows/ci.yml` | CI/CD 主流水线（v7） |
| `.github/workflows/security.yml` | 安全门禁（敏感文件守卫 / npm audit / gitleaks） |
| `docs/ci-cd.md` | 门禁语义、Secrets 清单、自动/手动回滚流程 |
| `.github/KNOWN-TEST-FAILURES.md` | 已知测试失败清单（lint/单测为何只报告） |
| `monitoring/README.md` | 监控体系说明（含 T606 章节） |
| `monitoring/prometheus/prometheus.yml` | 抓取配置（7zi-frontend job） |
| `monitoring/prometheus/rules/frontend_api_rules.yml` | 前端 API 告警规则（15 条） |
| `monitoring/grafana/dashboards/7zi-api-dashboard.json` | API 监控看板（15 面板） |
| `docs/performance/caching-design.md` | 缓存层设计与监控指标 |
| `docs/api/openapi.yaml` | API 规范（19 条路径 / 24 个操作） |
| `docs/api/README.md` | API 接入说明与错误码 |
| `prisma/README.md` | Prisma 使用说明（迁移 / 种子 / 验证脚本） |
| `AGENTS.md` | 仓库铁律（多副本同步、只允许快进） |
| `docs/DEPLOYMENT-GUIDE.md` | 2026-03 通用部署指南（既有文档，未改动） |
| 根 `DEPLOYMENT_GUIDE.md` | 根目录部署指南（既有文档，未改动） |

---

> **最后核对**：本指南引用的脚本路径、配置文件、命令均来自仓库内真实文件；
> 标注为「需在真实环境验证」的步骤（首次部署全流程、健康检查三层判定、监控接入）**未在真实服务器上执行过**。
