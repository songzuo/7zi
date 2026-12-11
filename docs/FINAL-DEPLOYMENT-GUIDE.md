# 7zi Platform 最终部署指南

> 状态：**已按仓库现行文件与既有实测记录整理；三个 compose 契约文件已落盘（T612，与 `docs/DEPLOYMENT-GUIDE-v2.md` 一致），但生产蓝绿 CI 回退路径（`deploy-zero-downtime.sh` / 根 `docker-compose.prod.yml`）仍缺失、未经 staging/测试机完整演练前禁止直接对生产执行。**
> 版本依据：`package.json`（`7zi-frontend` v1.14.2）、根目录 `Dockerfile`、根目录 `docker-compose.yml`、`deploy.sh`、`.github/workflows/ci.yml`，以及 `T81_DEPLOY_READINESS.md`、`T90_DEPLOY_HEALTHCHECK_FIX.md`、`T135_DEPLOY_READINESS.md`、`T196_DEPLOY_READINESS_20261027.md` 的实测结论。
> 环境变量细则：见 [ENVIRONMENT-VARIABLES.md](./ENVIRONMENT-VARIABLES.md) 与仓库根目录模板（下文 §6）。

---

## 目录

1. [结论先行](#1-结论先行)
2. [系统与拓扑](#2-系统与拓扑)
3. [部署前门禁](#3-部署前门禁)
4. [本地与单实例 Docker 部署](#4-本地与单实例-docker-部署)
5. [生产发布路径](#5-生产发布路径)
6. [环境变量](#6-环境变量)
7. [健康检查与验收](#7-健康检查与验收)
8. [回滚](#8-回滚)
9. [备份与清理](#9-备份与清理)
10. [故障排查](#10-故障排查)
11. [发布记录](#11-发布记录)
12. [附录：已核实事实与待补齐项](#附录已核实事实与待补齐项)

---

## 1. 结论先行

部署前只认三件事：**现网由谁承接流量、脚本究竟会改哪台机器、回滚对象是否真的存在**。三者有一项不清楚，就停止发布。

| 事项 | 当前结论 |
| --- | --- |
| 本仓库应用 | Next.js 16（`next ^16.5.1`），生产构建输出 standalone，镜像入口为 `node server.js`，容器内端口 `3000`。 |
| 现网 `7zi.com` | 既有实测显示：宿主机 nginx 的 `/etc/nginx/sites-enabled/7zi.com` 将 `/api/health` 反代到 `127.0.0.1:3001` 的裸 node/next-server；**不是**本仓库 `deploy.sh` 假定的 Docker 蓝绿槽位。发布前必须重新只读核验，不得沿用旧结论直接动生产。 |
| 根目录单实例 Compose | `docker-compose.yml` 是当前仓库可直接校验的单实例拓扑：服务 `7zi-frontend` + `7zi-nginx`。它不提供蓝绿槽位，也不写 `nginx/conf.d/upstream.conf`。 |
| `deploy.sh` 蓝绿路径 | 脚本按蓝绿模型编写；production 指向的 `docker-compose.zero-downtime.yml`、dev 对应的 `docker-compose.dev.yml`、staging 对应的 `docker-compose.staging.yml` 均已在仓库根目录落盘（T612，契约与 `docs/DEPLOYMENT-GUIDE-v2.md` 一致）。**在 staging/测试机完整演练（构建→启动→健康检查→快速回滚）前，仍禁止把 `./deploy.sh deploy` 直接当作生产发布命令。** |
| GitHub Actions | `deploy-staging`、`deploy-production` 均为 `workflow_dispatch` 手动触发。脚本在目标机执行 `git pull origin main`，优先查找 `deploy-zero-downtime.sh`，不存在时回退到根目录 `docker-compose.prod.yml`——**这两个回退文件仍不存在**（根目录三个 compose 契约文件已落盘不改变此回退缺口）。因此 workflow 当前回退路径没有可直接成功的生产落点，必须先修脚本或补文件。 |
| PM2 配置 | `ecosystem.config.production.js` 是另一条历史路径：应用名 `7zi-frontend`、目录 `/var/www/7zi`、端口 `3000`、cluster 模式。仓库模板中的 `repo` 仍是占位值 `git@github.com:your-repo/7zi-frontend.git`，**不得未经核对直接执行 `pm2 deploy`**。 |
| 健康检查权威探针 | 应用内：`GET /api/health`（基础）、`GET /api/health/live`、`GET /api/health/ready`、`GET /api/health/detailed`（需 Bearer）。发布判定优先用容器内 `/api/health` + 切换后的公开 `/api/health`，不要用根路径 `/` 近似代替。 |

> **发布总原则**：先在测试环境完整跑通“构建 → 启动 → 健康检查 → 回滚”闭环，再申请生产窗口。生产变更必须保留：commit SHA、镜像/备份标识、环境文件备份、操作者、开始/结束时间、健康检查原文输出。

---

## 2. 系统与拓扑

### 2.1 应用形态

| 项 | 值 | 依据 |
| --- | --- | --- |
| 应用名 / 版本 | `7zi-frontend` / `1.14.2` | `package.json` |
| Node.js | `>=18.0.0`；Docker 镜像使用 Node 22 Alpine | `package.json` engines、`Dockerfile` |
| Next.js | `^16.5.1`，`output: 'standalone'` | `package.json`、`next.config.ts` |
| 构建命令 | `npm run build`（`NODE_ENV=production next build`） | `package.json` |
| 容器入口 | `node server.js`（standalone 产物） | `Dockerfile` CMD |
| 容器内端口 | `3000`，`HOSTNAME=0.0.0.0` | `Dockerfile` |
| 容器用户 | 非 root：`nextjs`（uid/gid 1001） | `Dockerfile` |
| 数据目录 | `/app/data`（镜像内已创建并授权） | `Dockerfile` |

### 2.2 必须区分的三种拓扑

三种拓扑的端口、目录和回滚命令完全不同。执行任何命令前，先用 §3 的只读核验确认目标机器属于哪一种。

#### A. 当前线上实测拓扑（宿主机 nginx + 裸 node）

- 入口：宿主机 nginx（systemd 管理）80/443。
- `/api/health` 后端：`proxy_pass http://127.0.0.1:3001`（既有实测为裸 node 进程 `/data/web/marriage/server.ts`，不是本仓库容器）。
- 特征：本机 `3001` 在其他机器上可能被 Grafana 等服务占用，**端口语义按机器而异，不可跨机器套用**。
- 结论：本仓库的构建产物要进入这条链路，必须先由负责人确认“发布哪个目录、由哪个进程管理器承接、健康检查打哪个端口”，并在测试机演练；不能直接用蓝绿脚本覆盖现网。

#### B. 根目录单实例 Docker Compose（当前仓库可校验）

文件：`docker-compose.yml`

| 服务 | 镜像/构建 | 容器名 | 端口 | 说明 |
| --- | --- | --- | --- | --- |
| `7zi-frontend` | 本地构建 `7zi-frontend:latest` | `7zi-frontend` | `${PORT:-3000}:3000` | 应用本体，无蓝绿槽位 |
| `nginx` | `nginx:alpine` | `7zi-nginx` | `80:80`、`443:443` | 使用 `nginx/nginx.conf`，upstream 固定为 `7zi-frontend:3000` |

注意：根目录 compose 的应用 healthcheck 目前探测 `http://localhost:3000/`；而镜像 healthcheck 探测 `/api/health`。验收时以 §7 为准，不要把根路径 200 当成接口就绪。

#### C. 历史 PM2 拓扑（仅作备选路径，需先改对配置）

文件：`ecosystem.config.production.js`

- 进程名：`7zi-frontend`；`cwd: /var/www/7zi`；`npm start`；cluster、`instances: max`；`max_memory_restart: 500M`。
- 生产环境：`NODE_ENV=production`、`PORT=3000`、`HOSTNAME=0.0.0.0`。
- 风险：模板 `deploy.repo` 是占位仓库，且 `post-deploy` 仍写 `pm2 reload ecosystem.config.js`（与本文件名不一致）。启用前必须改：仓库地址、目标目录、实际 ecosystem 文件名、日志目录权限，并先在测试机用 `pm2 describe` 与真实进程对齐。

### 2.3 蓝绿目标拓扑（脚本的预期模型，compose 已落盘、待演练）

`deploy.sh` 与 `nginx/conf.d/upstream.conf`、`nginx/nginx-zero-downtime.conf` 描述的目标模型是：

```text
                    ┌─ 7zi-frontend-blue:3000   (active 或 standby)
nginx (frontend_backend upstream)
                    └─ 7zi-frontend-green:3000  (standby 或 active)
```

- upstream 名：`frontend_backend`；配置文件：`nginx/conf.d/upstream.conf`（蓝绿模式下挂载到 nginx 的 `/etc/nginx/conf.d/upstream.conf`）。
- 切换方式：改写 upstream 指向新槽位 → `nginx -t` → reload → 公开健康检查通过后，再停旧槽位。
- **当前状态**：根目录已有 `docker-compose.zero-downtime.yml`（定义 `7zi-frontend-blue` / `7zi-frontend-green`（green 带 profile）/ `7zi-nginx`，T612 落盘）。在 staging/测试机完整演练（构建→启动→健康检查→快速回滚）前，本模型仍只能作为目标设计，不能宣称“零停机已可用”。演练与剩余缺口见 §5.3。

---

## 3. 部署前门禁

以下检查全部通过，才允许进入构建/发布。任何一项失败，先修复或升级给负责人，不得带病发布。

### 3.1 本地只读核验

```bash
# 1) 工作树与目标 commit（生产发布须固定到明确 SHA，禁止发布游离的未提交改动）
git status --short
git log -1 --oneline
git rev-parse HEAD

# 2) 部署入口文件是否齐全（三个 compose 契约文件应齐全；CI 回退文件缺失即走对应替代路径，不得假装蓝绿可用）
ls -l Dockerfile docker-compose.yml deploy.sh .github/workflows/ci.yml
test -f docker-compose.zero-downtime.yml && test -f docker-compose.dev.yml && test -f docker-compose.staging.yml && echo 'three compose contracts: EXISTS' || echo 'three compose contracts: MISSING (check T612 files)'
test -f deploy-zero-downtime.sh && echo 'deploy-zero-downtime.sh: EXISTS' || echo 'deploy-zero-downtime.sh: MISSING (CI fallback path also needs docker-compose.prod.yml)'

# 3) 环境模板键名清单（只看键名，不打印密钥值）
for f in .env.example .env.production.example .env.docker.example; do
  echo "[$f]"
  grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$f" | cut -d= -f1
done

# 4) 脚本语法与帮助（只读，不触发部署）
bash -n deploy.sh && echo 'deploy.sh syntax OK'
./deploy.sh 2>&1 | head -40 || true
```

### 3.2 目标机只读核验（先认拓扑，再谈发布）

```bash
# 在操作者本机执行；不要在未确认拓扑时执行任何 up/pull/restart
ssh <user>@<host> '
  echo "--- hostname/uptime ---"; hostname; uptime
  echo "--- disk/mem ---"; df -h /; free -h
  echo "--- containers ---"; docker ps --format "{{.Names}}\t{{.Status}}\t{{.Ports}}" | grep -E "7zi|nginx" || true
  echo "--- pm2 ---"; pm2 list 2>/dev/null || true
  echo "--- listeners ---"; ss -ltnp | grep -E ":(80|443|3000|3001|3003|3004)\b" || true
  echo "--- deploy dir ---"; ls -l /opt/7zi-frontend 2>/dev/null | head -30 || true; ls -l /opt/7zi-frontend/docker-compose*.yml 2>/dev/null || true
  echo "--- upstream ---"; cat /opt/7zi-frontend/nginx/conf.d/upstream.conf 2>/dev/null || true
  echo "--- git ---"; git -C /opt/7zi-frontend log --oneline -1 2>/dev/null || true; git -C /opt/7zi-frontend status --short 2>/dev/null | head -20 || true
'
```

核验重点（任一命中，按对应路径处理）：

- 有 `7zi-frontend-blue/green` 容器 → 蓝绿目标模型（§5.2），回滚走槽位切换（§8.1）。
- 只有 `7zi-frontend` + `7zi-nginx` 容器 → 单实例 compose（§4），回滚走“恢复上一镜像/备份后重建”（§8.3），不称零停机。
- 无 7zi 容器、nginx 反代到宿主机端口（如 3001）→ 现网拓扑 A（§2.2），必须由负责人确认发布落点后另行编制该拓扑的发布/回滚演练，**不要**用 `deploy.sh` 的蓝绿命令直接覆盖。
- 目标目录有大量未提交改动 → 先备份 patch 并确认归属（见 §9），禁止用 `rsync --delete` 或 `git pull` 直接抹除。

### 3.3 密钥与权限门禁

- 操作脚本默认通过环境变量注入密码：`deploy.sh` 使用 `SSH_PASSWORD`；CI 使用 SSH 私钥 secret。值不得写进文档、命令回显或 Git。
- 生产密钥只存目标机环境文件或密钥管理系统；文档中的示例值一律为占位符。
- 执行 `deploy.sh` 前确认本机有 `bash`、`ssh`、`rsync`、`sshpass`（脚本前置检查会查），服务器有 Docker 与可用的 compose 命令（脚本使用 `docker-compose` 旧命令名，新机器须确认该命令存在或做别名/改脚本）。
- `deploy.sh` 中 `validate_environment()` 对生产只告警 `NEXT_PUBLIC_GA_ID`、`NEXT_PUBLIC_UMAMI_ID` 是否存在，**不校验 `JWT_SECRET` 等关键密钥**。发布人必须按 §6 人工逐项核对，脚本“通过”不等于配置完整。

---

## 4. 本地与单实例 Docker 部署

本节是当前仓库可直接复现的路径，适用于本地联调、测试机和单实例部署。它不是蓝绿零停机：重建/重启期间会有短暂不可用窗口。

### 4.1 本地开发

```bash
cp .env.example .env.local   # 按 §6 填本机值；.env.local 不入 Git
npm install                  # 或 pnpm install（团队约定以 lockfile 为准）
npm run dev                  # http://localhost:3000
```

质量门禁（发布前至少跑与改动相关的项；全量口径见 CI）：

```bash
npm run lint
npm run type-check
npm run build
```

### 4.2 单实例 Docker Compose

```bash
# 1) 准备环境文件（示例：docker 模板；生产值只放目标机，见 §6）
cp .env.docker.example .env
# 编辑 .env：JWT_SECRET、DATABASE_PATH、统计与邮件等按需填写

# 2) 校验 compose 解析结果（不启动）
docker compose config

# 3) 构建并启动
docker compose build
docker compose up -d

# 4) 状态与日志
docker compose ps
docker compose logs -f 7zi-frontend
docker compose logs -f nginx

# 5) 健康检查（权威口径见 §7）
curl -fsS http://127.0.0.1:${PORT:-3000}/api/health || true
curl -fsS http://127.0.0.1/api/health || true   # 经 nginx 时；本机直连以容器端口映射为准
```

停止与清理（注意区分“停服务”和“删数据”）：

```bash
docker compose down        # 停容器，不删默认卷数据（如有）
# 谨慎：docker compose down -v 会删卷；仅在确认数据可弃/已备份时使用
```

### 4.3 本地构建后直接跑 standalone（调试）

```bash
npm run build
npm run start               # next start（非 standalone 直跑口径）
# standalone 产物为 .next/standalone + server.js，主要用于镜像；本地调试优先用上文脚本
```

---

## 5. 生产发布路径

### 5.1 发布决策树

```text
目标机已按 §3.2 核验拓扑？
├─ 否 → 停。先只读核验，确认目录/进程/端口/入口配置。
├─ 是，且为单实例 compose（拓扑 B） → §4.2 + §8.3 回滚；接受短暂窗口。
├─ 是，且蓝绿 compose 已落盘并完成 staging/测试机演练（拓扑 C 目标模型） → §5.2 deploy.sh 蓝绿流程。
├─ 是，且为现网拓扑 A（宿主机 nginx + 裸 node/PM2） → 由负责人确认落点目录与进程后，
│    按该机既有发布方式执行（git pull / 构建 / pm2 reload 或 restart），
│    并用 §7 的公开健康检查验收；本指南不提供未经确认的覆盖命令。
└─ PM2 路径（拓扑 C 备选） → 先把 ecosystem.config.production.js 改对（§2.2C），再走 §5.4。
```

### 5.2 `deploy.sh` 蓝绿流程（前置条件满足后才可用）

脚本：`deploy.sh`（版本 3.0），默认 `ENVIRONMENT=production`，目标 `root@7zi.com`，部署目录 `/opt/7zi-frontend`，备份目录 `/opt/backups/7zi-frontend`。脚本还会自动备份旧备份并仅保留最近 3 个版本目录（见 §9）。

> ⚠️ **硬前置**：production 模式调用根目录 `docker-compose.zero-downtime.yml`（已落盘，T612）。在 staging/测试机完整演练完成前不要对生产执行下面的 `deploy` 命令；演练未做时强行执行仍可能在构建/切流失败后触发槽位回滚逻辑，放大排查成本。

标准命令（前置条件已满足时）：

```bash
# 注入 SSH 密码（从密钥管理/环境读取，禁止写死在脚本或文档）
export SSH_PASSWORD='***'

# 发布前检查（连接、Docker、环境文件告警）
./deploy.sh check

# 零停机蓝绿部署（默认 production）
./deploy.sh deploy

# 常用运维命令
./deploy.sh status
./deploy.sh health
./deploy.sh backups
./deploy.sh history
./deploy.sh logs                 # 当前 7zi-frontend 容器，最近 100 行并跟随
./deploy.sh logs 7zi-nginx 200   # 指定容器与行数
```

脚本内部顺序（便于对照日志排错）：

1. `check_prerequisites`：查本机 `sshpass`/`rsync`、SSH 连通性、服务器 Docker。
2. `validate_environment`：只告警缺失键（不阻断），见 §3.3。
3. `sync_code`：`rsync -avz --delete` 同步到 `/opt/7zi-frontend`，排除 `.git`、`node_modules`、`.next`、`coverage`、`*.log` 及 `.env.local/.env.development/.env.staging/.env.production`（**注意 `--delete`：会删除目标目录中本地不存在的文件，执行前必须确认目标目录没有需要保留的未跟踪文件**）。
4. `create_backup`：在服务器备份当前 `.next`、对应环境文件、`7zi-frontend` 镜像 tar 与 `backup-info.json`。
5. 确定槽位：blue 在跑则新版进 green，否则进 blue。
6. 用 `docker-compose build <槽位> --no-cache` 构建、`up -d` 启动新槽位（green 走 `--profile green`）。
7. `health_check`：容器内 `/api/health` 为硬判定，公开入口先告警（切流前新槽位未必在 upstream）。
8. 切流：改写 `nginx/conf.d/upstream.conf` 指向新槽位，`docker exec 7zi-nginx nginx -s reload`。
9. 停旧槽位 → 清理旧备份（保留 3 个）→ 公开 `https://7zi.com/api/health` 复核 → 记录 `deploy-history.json`。

> 说明：`sync_code` 在备份之前执行，全量同步后目录已是新代码；“备份”是服务器上旧 `.next`/环境文件/镜像的快照，不等价于 Git 回退。需要代码级回退时，用 §8.2 的版本备份恢复，并单独处理数据库迁移（见 §8.4）。

### 5.3 蓝绿文件核对与剩余演练（解除阻塞的最小工作）

三个 compose 契约文件已落盘（T612）；在任何人宣称“蓝绿可用”之前，至少核对契约并完成演练：

1. 核对根目录 `docker-compose.zero-downtime.yml` 与 `deploy.sh` 的预期对齐（已落盘，契约要点如下，改动须同步核对）：
   - 服务名必须与脚本一致：`7zi-frontend-blue`、`7zi-frontend-green`（green 带 `profiles: [green]`，与脚本 `--profile green` 对应）。
   - 必须包含 `7zi-nginx` 服务（容器名与脚本 `docker exec 7zi-nginx` 一致），并挂载蓝绿 nginx 配置（`nginx/nginx-zero-downtime.conf` + `conf.d/upstream.conf`），upstream 为 `frontend_backend`。
   - 两槽位镜像内端口均为 `3000`；宿主机不要同时映射冲突端口（蓝绿靠 compose 网络内 DNS 切换，不靠宿主机端口轮换）。
   - 环境变量通过 `env_file` 指向目标机 `.env.production`，不要把密钥写进 compose。
2. 同步策略二选一并写死，禁止混用：
   - 服务器 `git pull`：目标目录必须是干净 Git 工作树（无未提交改动，或已先备份 patch 并确认）；或
   - 本机 `rsync`：接受 `--delete` 语义，目标机残留文件以本地仓库为准。
3. 在测试机完整演练：`./deploy.sh deploy` → 公开健康检查 → `./deploy.sh rollback-quick` → 再次健康检查，四步留日志。
4. 同步修正 `.github/workflows/ci.yml` 的回退路径：要么确保 `deploy-zero-downtime.sh` 为真实文件并与 `deploy.sh` 职责不重复，要么把回退的 `docker-compose.prod.yml` 改为真实存在的文件（根目录 compose 或新蓝绿 compose），避免 CI 在文件缺失时“假成功在前、失败在后”。

环境选择说明：`deploy.sh` 的 `ENVIRONMENT=dev|staging` 分别指向已落盘的 `docker-compose.dev.yml` / `docker-compose.staging.yml` 与 `.env.development` / `.env.staging`。完成测试机演练前，不要用 `ENVIRONMENT=staging ./deploy.sh deploy` 代替正式演练记录。

### 5.4 PM2 路径（备选，不默认推荐）

仅当目标机已确认由 PM2 承接流量时使用，且先修正 `ecosystem.config.production.js`：

1. `cwd` 改为目标机实际应用目录；`PORT/HOSTNAME` 与现网监听一致（历史配置为 3000，须用 `ss -ltnp` 核实）。
2. `deploy.repo` 改为真实仓库；`post-deploy` 改为实际执行的文件名与命令；日志目录 `/var/log/7zi-frontend` 存在且可写。
3. 先 `pm2 describe 7zi-frontend` 与 `ss -ltnp` 对照，再发布：

```bash
# 目标机已有进程、只更新代码的情形（示例；目录/进程名以核实结果为准）
cd <app-dir>
git pull --ff-only
npm ci --omit=dev   # 或按该机既有约定；构建产物要求见该机现状
pm2 reload 7zi-frontend --update-env
pm2 list
curl -fsS http://127.0.0.1:<actual-port>/api/health
```

回滚：`git reset --hard <上一可用 SHA>` 后重复构建与 reload，并做公开健康检查；已执行数据库迁移时先按 §8.4 判断，不得盲目回退。

---

## 6. 环境变量

### 6.1 模板文件与真值文件

| 文件 | 用途 | 是否入 Git |
| --- | --- | --- |
| `.env.example` | 开发/通用键模板（仓库根） | 是（仅模板） |
| `.env.production.example` | 生产最小模板（统计、邮件、基础运行项） | 是（仅模板） |
| `.env.docker.example` | Docker 模板（含数据库路径、安全、监控、OAuth 占位） | 是（仅模板） |
| `.env.local` | 本地开发覆盖 | 否 |
| `.env.production` | 生产真值（每台机一份） | **否** |
| `.env.development` / `.env.staging` | `deploy.sh` 按 `ENVIRONMENT` 选择的环境文件 | **否** |

规则：

- 只提交模板，绝不提交真值文件。`docs/ENVIRONMENT-VARIABLES.md` 中的示例同样只是占位符。
- `NEXT_PUBLIC_` 前缀变量会在构建时注入浏览器端：**服务启动后再改这类变量无效，必须重新构建镜像**。改完后按 §4/§5 重新构建，再验收。
- 私钥类变量（`*_SECRET`、`*_KEY`、`*_TOKEN`、`*_PASSWORD`）不得使用模板占位值上线；生产值在目标机生成/注入，并限制文件权限。
- 代码实际读取的键远多于模板（`src` 中约 170+ 个 `process.env.*` 键，模板不全）。模板未列的键默认视为“可选/按功能启用”，只有下表“上线必查”项才阻断发布；记录类键（如审计、查询缓存、邮件扩展）未配置时，发布日志须注明“依赖默认行为”。

### 6.2 上线必查（阻断项）

| 变量 | 适用模板 | 要求 | 备注 |
| --- | --- | --- | --- |
| `NODE_ENV` | production / docker | `production` | 非 production 时部分安全兜底会放宽，禁止误用。 |
| `PORT` | production / docker | 与目标拓扑一致（镜像内 3000；单实例 compose 用 `${PORT:-3000}` 映射） | 宿主机 nginx 拓扑需与 `proxy_pass` 端口一致。 |
| `HOSTNAME` | production / docker | `0.0.0.0` | — |
| `JWT_SECRET` | docker / 通用 | 生产唯一随机长密钥；模板占位值必须替换 | 生产未设置可能直接退出（见 `.env.example` 注释）。 |
| `CSRF_SECRET` | docker | 生产随机值 | 代码另有 `CSRF_SECRET_KEY` 读取项，二者须按该环境实际代码路径确认（见 §6.4）。 |
| `DATABASE_URL` | 通用 | Prisma 运行时连接（如 `file:./dev.db`） | 迁移/种子脚本用；与 `DATABASE_PATH` 保持一致。 |
| `DATABASE_PATH` | 通用 / docker | better-sqlite3 路径；Docker 示例 `/app/data/7zi.db` | 容器部署时必须落在持久卷/挂载目录，禁止只放临时层。 |
| `NEXT_PUBLIC_GA_ID` | production | `deploy.sh` 会告警检查；不填则不启用 GA | 告警未清零时记录原因。 |
| `NEXT_PUBLIC_UMAMI_ID` / `NEXT_PUBLIC_UMAMI_URL` | production | `deploy.sh` 告警检查；URL 默认 `https://analytics.umami.is` | 自建 Umami 时改 URL。 |
| `NEXT_PUBLIC_PLAUSIBLE_ID` | production | 可选（域名） | — |
| `NEXT_PUBLIC_BAIDU_ID` | production | 可选 | — |
| `RESEND_API_KEY` | production / docker | 邮件功能启用时必填 | 联系表单依赖邮件链路时不得留空。 |
| `CONTACT_EMAIL` | production / docker | 接收地址，默认示例 `business@7zi.studio` | — |
| `FROM_EMAIL` | production / docker | 已验证域名发件人，示例 `noreply@7zi.studio` | 开发可用 `onboarding@resend.dev`，生产禁止。 |
| `METRICS_TOKEN` | 根目录 compose | Prometheus 指标端点鉴权；须与 `monitoring/prometheus/secrets/metrics_token` 同值 | 未设监控时记录为空的风险。 |
| `SSH_PASSWORD`（仅操作机） | `deploy.sh` | 从密钥源注入，禁止回显/落盘到仓库 | CI 用 SSH 私钥 secrets，不用此变量发生产。 |

其他按功能启用（未启用则留空，但发布单注明）：

- **统计/监控**：`NEXT_PUBLIC_SENTRY_DSN`、`SENTRY_AUTH_TOKEN`、`SENTRY_DSN`、采样率三项（`SENTRY_TRACES_SAMPLE_RATE`、`SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE`、`SENTRY_REPLAYS_SESSION_SAMPLE_RATE`）、`NEXT_PUBLIC_SENTRY_ENVIRONMENT`、`NEXT_PUBLIC_SENTRY_RELEASE`、`NEXT_PUBLIC_SENTRY_DEBUG`。
- **Redis/限流**：`REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD`、`REDIS_DB`、`REDIS_TLS` 与 TLS 文件三项、`REDIS_MAX_RETRIES`、`REDIS_RETRY_DELAY_MS`、`REDIS_ENABLE_READY_CHECK`、`REDIS_URL`、`REDIS_CLUSTER_URL`、`REDIS_CLUSTER_NODES`；`RATE_LIMIT_REDIS_ENABLED` / `RATE_LIMIT_AUTH_MAX` / `RATE_LIMIT_TASKS_MAX` / `RATE_LIMIT_GENERAL_MAX` / `RATE_LIMIT_WINDOW_MS` 及代码扩展项（`ENABLE_REDIS_RATE_LIMIT`、`RATE_LIMIT_BY`、`RATE_LIMIT_MAX_REQUESTS`、`RATE_LIMIT_FAIL_OPEN`、`RATE_LIMIT_CACHE_TTL`、`RATE_LIMIT_DB_DIR`、`RATE_LIMIT_DB_PATH`、`RATE_LIMIT_KEY_PREFIX`）。
- **React Compiler**：`ENABLE_REACT_COMPILER`、`NEXT_PUBLIC_REACT_COMPILER_ENABLED`、`REACT_COMPILER_MODE`、`REACT_COMPILER_EXCLUDE_PATTERNS`（模板默认关闭，变更须单独回归）。
- **告警**：`SLACK_WEBHOOK_URL` 及全套 `SLACK_*`、`ALERT_EMAIL_RECIPIENTS`、`DINGTALK_*`、`FEISHU_*`、`TELEGRAM_*`、`EMAIL_*`、`SMS_*`、`WEBHOOK_*`。未接任一渠道时在发布单写明监控盲区。
- **AI 供应商**：`MINIMAX_API_KEY`、`VOLCENGINE_API_KEY`/`VOLCENGINE_REGION`、`SILICONFLOW_API_KEY`、`DASHSCOPE_API_KEY`（含 `BAILIAN_*` 别名）、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GOOGLE_API_KEY`、`DEEPSEEK_API_KEY`、`ZHIPU_API_KEY`，扩展：`DEFAULT_MODEL_ID`、`MULTIMODAL_PREFERRED_PROVIDER`、`ENABLE_FALLBACK`、`MAX_CONCURRENT_REQUESTS`、`DAILY_BUDGET_LIMIT`、`ENABLE_COST_OPTIMIZATION`。只配实际启用的供应商。
- **公开站点类**：`NEXT_PUBLIC_APP_URL`、`NEXT_PUBLIC_SITE_URL`、`NEXT_PUBLIC_API_URL`、`NEXT_PUBLIC_APP_VERSION`、`APP_VERSION`、`NEXT_PUBLIC_GITHUB_OWNER`、`NEXT_PUBLIC_GITHUB_REPO`、`NEXT_PUBLIC_EMAILJS_*`（三项）、`NEXT_PUBLIC_REALTIME_WS_URL` / `NEXT_PUBLIC_WEBSOCKET_URL` / `NEXT_PUBLIC_WS_URL`（按实际启用其一并核对代码）、`NEXT_PUBLIC_WEB_VITALS_API_URL`、`GITHUB_TOKEN`（服务端，禁止加公开前缀）。
- **安全/跨域**：`JWT_ISSUER`、`ENCRYPTION_MASTER_KEY`、`AGENT_ENCRYPTION_SECRET`、`AUDIT_LOG_SIGNING_KEY`、`SIGNATURE_SECRET`、`REVALIDATION_SECRET`、`ALLOWED_ORIGINS`、`CORS_ORIGINS`、`CORS_ALLOWED_ORIGINS`、`TRUST_PROXY_IDENTITY_HEADERS`、`ENABLE_HSTS`、`CSP_NONCE`。生产开启对应功能时逐项核对代码默认值。
- **审计/缓存/导出**：`AUDIT_LOG_*` 全套、`AUTO_INIT_CACHE`、`ENABLE_CACHE`、`QUERY_CACHE_WARMUP_*`（五项）、`BACKUP_DIR`、`EXPORT_DIR`、`FEEDBACK_UPLOAD_DIR`、`FEEDBACK_MAX_FILE_SIZE`、`RATE_LIMIT_DB_*`（注意目录须可写且持久）。
- **分页/房间等业务默认**：`DEFAULT_PAGE_SIZE`、`MAX_PAGE_SIZE`、`DEFAULT_STRATEGY`、`MAX_PARTICIPANTS_PER_ROOM`；**调试类**：`MCP_DEBUG`、`REACT_COMPILER_DEV`、`REACT_COMPILER_VERBOSE`、`ENABLE_DB_PERFORMANCE_LOGGING`（生产保持关闭，除非专项排障）。

### 6.3 生产最小模板（新建 `.env.production` 时的底线）

以 `.env.production.example` 为底，合并 Docker 模板中已启用的功能键；只填占位/示例之外的值：

```bash
NODE_ENV=production
PORT=3000
HOSTNAME=0.0.0.0

DATABASE_URL=file:./dev.db
DATABASE_PATH=/app/data/7zi.db   # Docker 持久目录口径；裸机口径按实际落盘路径改

JWT_SECRET=<生产随机长密钥，禁止用模板值>
CSRF_SECRET=<生产随机值>

NEXT_PUBLIC_GA_ID=<按需>
NEXT_PUBLIC_UMAMI_ID=<按需>
NEXT_PUBLIC_UMAMI_URL=https://analytics.umami.is
NEXT_PUBLIC_PLAUSIBLE_ID=<按需>
NEXT_PUBLIC_BAIDU_ID=<按需>

RESEND_API_KEY=<邮件启用时必填>
CONTACT_EMAIL=business@7zi.studio
FROM_EMAIL=noreply@7zi.studio

METRICS_TOKEN=<与 Prometheus secret 同值>
# 按实际启用补充 §6.2 其余项；未启用项不写或留空并在发布单注明
```

### 6.4 校验命令（只验键名存在与形态，不打印值）

```bash
# 目标机上执行（键是否存在）
for k in NODE_ENV PORT HOSTNAME JWT_SECRET DATABASE_PATH RESEND_API_KEY FROM_EMAIL; do
  grep -q "^${k}=" .env.production && echo "OK  $k" || echo "MISS $k"
done

# 模板占位未替换的快速筛查（命中即阻断生产发布）
grep -nE 'your-|change-this|G-XXXXXXXXXX|re_your|re_xxx' .env.production || echo 'no obvious placeholders'
```

注意：代码中单名 `KEY`、`SECRET`、`PASSWORD`、`API_KEY` 等通用键是其他模块的局部读取项，**不要**为了“补齐键名”把它们塞进生产环境文件；以模块文档为准。本指南的必查表只收录会影响启动、鉴权、数据落盘或脚本门禁的项。

---

## 7. 健康检查与验收

### 7.1 探针矩阵

| 探针 | 路径 | 鉴权 | 用途 |
| --- | --- | --- | --- |
| 基础健康 | `GET /api/health` | 公开 | 进程存活 + 内存水位；`unhealthy` 返回 503。**发布主判定。** |
| 存活 | `GET /api/health/live` | 公开 | 进程是否还活着（重启判定）。 |
| 就绪 | `GET /api/health/ready` | 公开 | 依赖是否就绪（接流判定）。 |
| 详细 | `GET /api/health/detailed` | Bearer | 依赖明细；未授权 401 属正常，禁止拿它当公开探针。 |
| 数据库 | `GET /api/database/health` | 按路由中间件 | 数据库健康/迁移/性能；涉及 DB 变更时必查。 |

`deploy.sh health` 的判定顺序：容器 running → 容器内 `127.0.0.1:3000/api/health` → 公开入口（`http://127.0.0.1/api/health`、`https://7zi.com/api/health`）。发版时以容器内 200 为“新槽位可用”的权威信号；切流后必须再以公开 200 为最终验收。公开探测走 `7zi.com` 时必须带浏览器 UA（脚本已内置 `HEALTH_BROWSER_UA`），默认 curl UA 可能被 WAF 拦截。

### 7.2 验收清单（全部留输出）

```bash
# 1) 容器/进程状态
./deploy.sh status            # 蓝绿路径
# 或单实例：docker compose ps
# 或 PM2：pm2 list

# 2) 容器内健康（单实例 compose 示例；蓝绿把 <c> 换为新槽位容器）
curl -fsS http://127.0.0.1:${PORT:-3000}/api/health

# 3) 公开入口健康（带浏览器 UA；切流后必查）
curl -fsS -A 'Mozilla/5.0' https://7zi.com/api/health

# 4) 就绪/存活抽查（正式判定前先确认该环境探针行为与代码一致）
curl -fsS -A 'Mozilla/5.0' https://7zi.com/api/health/ready

# 5) 日志抽查（无持续性 ERROR / 重启风暴）
./deploy.sh logs 7zi-nginx 50
```

失败处置顺序：先看容器是否 running 且不重启风暴 → 看应用日志首个异常栈 → 看健康响应体（503 优先查内存水位/依赖）→ 看 nginx upstream 是否指向预期槽位 → 仍失败则按 §8 回滚，不要反复重启“碰运气”。

---

## 8. 回滚

回滚优先级：**槽位切换（最快）→ 版本备份恢复 → 代码级回退**。选哪种取决于当前拓扑（§3.2 的核验结果），不得对单实例/现网拓扑套蓝绿命令。

### 8.1 蓝绿槽位快速回滚（仅当蓝绿已落地）

```bash
./deploy.sh rollback-quick
./deploy.sh health
curl -fsS -A 'Mozilla/5.0' https://7zi.com/api/health
./deploy.sh logs 7zi-nginx 100
```

行为：检测当前活跃槽位，启动另一槽位 → 改 `nginx/conf.d/upstream.conf` → reload → **strict** 健康检查（容器内 + 公开入口都必须 200）→ 记录 `rolled_back`。旧槽位在脚本的槽位回滚路径中会被停止；人工执行后务必确认只有预期槽位承接流量。

### 8.2 版本备份回滚（`deploy.sh rollback <version>`）

```bash
./deploy.sh backups
./deploy.sh rollback vYYYYMMDD-HHMMSS
./deploy.sh health
```

行为：停当前 compose 服务 → 从 `/opt/backups/7zi-frontend/<version>` 恢复 `.next` 与环境文件 → `--no-cache` 重建并启动 → 健康检查 → 记录历史。注意：这是**重建耗时路径**，窗口比槽位切换长；脚本自动保留最近 3 个备份（`cleanup_old_backups`，按 `v*` 目录），需要的版本超出保留期前，先人工转存备份目录。

### 8.3 单实例 Compose 回滚（拓扑 B）

```bash
# 1) 用上一镜像版本重建（先给镜像打保留标签，发布时勿覆盖唯一可回滚 tag）
docker tag 7zi-frontend:latest 7zi-frontend:pre-deploy-$(date +%Y%m%d-%H%M%S) || true
# 2) 恢复上一版本代码/镜像后重建启动（示例：git 布局才可用 checkout；rsync 布局用备份目录回拷）
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:${PORT:-3000}/api/health
curl -fsS -A 'Mozilla/5.0' https://7zi.com/api/health
```

有备份目录时：停服务 → 恢复备份的 `.next` 与环境文件到发布目录 → 重建启动 → §7 验收。涉及数据库写入的版本，先按 §8.4 判断再动。

### 8.4 数据与迁移红线

- 代码回滚**不自动回滚数据库**。先确认该版本是否包含迁移/结构变更：无迁移可直接回滚；含迁移须先按迁移工具的 downgrade/还原方案或备份恢复数据库，再回滚代码。
- 回滚前备份当前数据库文件/卷与环境文件；与代码备份放在同一时间戳目录。
- 回滚后再次执行 `/api/database/health`（见 §7.1）与关键业务冒烟，再宣布恢复。

### 8.5 回滚触发与宣布

出现任一信号立即停止新版放量并回滚：公开 `/api/health` 非 200 或 5xx 持续、容器反复重启、就绪探针不通过、关键接口报错率突增。回滚完成须同时满足：槽位/版本已切换、容器内健康 200、公开健康 200、日志无新增持续异常、`deploy-history.json`（蓝绿）或发布记录（其他拓扑）已登记。

---

## 9. 备份与清理

- `deploy.sh` 每次部署在服务器 `/opt/backups/7zi-frontend/<version>/` 留：旧 `.next`、环境文件、`7zi-frontend` 镜像 tar、`backup-info.json`；历史写入 `deploy-history.json`。
- 服务器目录存在未提交/Git 外改动时，发布前额外落盘：`git -C /opt/7zi-frontend diff > /opt/backups/7zi-frontend/pre-deploy-$(date +%Y%m%d-%H%M%S).patch`，并记录归属；不要直接 `rsync --delete` 或 `git pull` 覆盖。
- 保留策略：脚本自动只留最近 3 个 `v*` 备份。合规/事故复盘需要更长保留时，人工转存并注明到期日。
- 清理命令 `./deploy.sh cleanup` 会执行 `docker image/container/volume/builder prune` 且再清旧备份。**`volume prune` 可能删除未被容器引用的数据卷，生产执行前必须先列卷并确认无重要数据。**
- CI 的生产 job 会另建 `/opt/backups/7zi-frontend-<ts>`（`.next` 快照）并保留最近 5 个；与 `deploy.sh` 的备份目录并存时，以发布单记录的那个路径为准。

---

## 10. 故障排查

| 现象 | 首查 | 处置 |
| --- | --- | --- |
| `docker-compose.zero-downtime.yml: no such file` | 目标机未同步到 T612 落盘版本，或 §5.3 契约/演练未做 | 停止蓝绿发布；先按 §5.3 核对目标机文件存在性再决定，或改走单实例/现网路径。 |
| 新槽位容器内健康失败 | `docker logs <new-slot> --tail=200`、环境文件是否被 rsync 排除导致用错环境 | 不切流；修配置/重建后重试。 |
| 容器内 200、公开 403/5xx | nginx upstream 指向、reload 是否成功、WAF/UA、证书 | `nginx -t` 后 reload；用浏览器 UA 复测；核对 `upstream.conf`。 |
| 公开健康间歇失败 | 上游是否双槽位同时承接、旧槽位是否刚被停 | 确认只有一槽位在 upstream；查 nginx error log。 |
| 构建时 OOM/被杀 | 目标机内存与 swap；构建峰值 | 测试机/CI 构建后推镜像，禁止在小内存源站 `--no-cache` 全量构建。 |
| `git pull` 冲突/覆盖风险 | 目标目录 `git status` | 先备份 patch（§9），确认后在干净工作树发布。 |
| 重启风暴 | `/api/health` 水位、依赖（DB/Redis）日志 | 先停放量并回滚；不要只调大重启次数掩盖根因。 |
| PM2 进程名/端口对不上 | `pm2 describe`、`ss -ltnp` 与 ecosystem 对照 | 改对配置再 reload；禁止对错误进程用 `--update-env`。 |

---

## 11. 发布记录

每次发布在 PR/工单中登记（复制模板）：

```text
发布人 / 窗口：
目标拓扑：单实例 compose / 蓝绿 / 现网宿主机 / PM2
Commit SHA / 镜像 tag：
环境文件：.env.production（键核验时间：§6.4 输出）
备份位置：代码/镜像 + 数据库（如涉及）
健康检查：容器内 ___ / 公开 ___
回滚预案：槽位 __ / 版本 __（已演练：是/否）
结果：成功 / 已回滚（原因：）
后续：观察时长、遗留问题
```

---

## 附录：已核实事实与待补齐项

已核实（本指南成文时）：

- 根目录 `docker-compose.yml`、`Dockerfile`、`deploy.sh`、`.github/workflows/ci.yml`、`ecosystem.config.production.js` 均存在且可读；`deploy.sh` 语法校验通过（`bash -n`）。
- 根目录 `docker-compose.zero-downtime.yml`、`docker-compose.dev.yml`、`docker-compose.staging.yml` 已存在（T612 落盘，与 `docs/DEPLOYMENT-GUIDE-v2.md` 一致）；仍缺失的是 CI 回退文件 `docker-compose.prod.yml`（根）与 `deploy-zero-downtime.sh`。因此 `deploy.sh` 的 dev/staging/production compose 选择已具备文件前置（仍须演练），CI 的回退落点仍无法直接成功，须按 §5.3 修正。
- `nginx/conf.d/upstream.conf`、蓝绿 nginx 配置与根目录单实例 nginx 配置并存，upstream 定义不同（`frontend_backend` vs `frontend`），挂载错配置会直接切错流量，发布前必须核对目标机实际挂载文件。
- 现网拓扑以既有实测记录为准（宿主机 nginx → `127.0.0.1:3001` 裸 node），与仓库蓝绿脚本不同构；成文时未重新登录生产机核验，发布前必须重跑 §3.2。

待补齐（按优先级）：

1. 完整演练蓝绿发布+快速回滚（§5.3）；演练前不得宣称零停机可用。
2. 修正 CI 回退路径与 `.github/workflows/ci.yml` 中对目标目录/脚本的假设；确认健康检查端口。
3. 修正 `ecosystem.config.production.js` 模板占位（仓库地址、文件名、目录）或明确弃用该路径。
4. 为模板未覆盖的代码键补模板或在本指南外另建“功能键登记表”；启用新功能时同步登记。

相关文档：[DEPLOYMENT-GUIDE.md](./DEPLOYMENT-GUIDE.md)（早期完整指南，部分内容已被本文更新）、[ENVIRONMENT-VARIABLES.md](./ENVIRONMENT-VARIABLES.md)、[OPERATIONS_MANUAL.md](./OPERATIONS_MANUAL.md)。
