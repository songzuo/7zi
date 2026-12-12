# C2 部署与配置一致性复核（2026-12-13）

> 范围：只读检查 `/root/.openclaw/workspace`。遵守 AGENTS.md：`.env.production` 未被 git 跟踪、未输出任何密钥/密码明文（仅变量名）。

## 1. 存在性与端口一致性

| 文件 | 存在 | 端口/关键描述 | 一致性 |
|---|---|---|---|
| `Dockerfile`（根） | ✅ | `ENV PORT=3000`、`EXPOSE 3000`、healthcheck `localhost:3000/api/health` | 与根 compose 容器内 3000 一致 |
| `docker-compose.yml` | ✅ | app `${PORT:-3000}:3000`（宿主默认3000→容器3000）；nginx `80:80`/`443:443` | ✅（宿主直达3000仅此默认拓扑） |
| `docker-compose.dev.yml` | ✅ | 同上 app `${PORT:-3000}:3000`、nginx 80/443 | ✅ |
| `docker-compose.staging.yml` | ✅ | blue/green 仅 `expose:3000`（不映射宿主）、nginx 80/443 | ✅ 与零停机模型一致（非对外3000） |
| `docker-compose.zero-downtime.yml` | ✅ | blue/green 仅 `expose:3000`、nginx 80/443；注释明确源站3000非对外入口 | ✅ 与 `deploy.sh` 蓝绿逻辑一致 |
| `7zi-frontend/Dockerfile`(+optimized/production 变体) | ✅ | 子项目独立构建（`7zi-frontend/docker-compose*.yml`: `3000:3000`, PORT=3000） | ✅ 内部3000一致；与根compose并存属双轨，需注意选用哪套 |
| `nginx/nginx.conf` | ✅ | `upstream frontend { server 7zi-frontend:3000 }`，listen 80/443，`proxy_pass http://frontend` | ✅ 与 `docker-compose.yml` 服务名/端口一致 |
| `nginx/nginx-zero-downtime.conf` + `nginx/conf.d/upstream.conf` | ✅ | `include conf.d/upstream.conf`；upstream `frontend_backend` → `7zi-frontend-blue:3000`（green 注释切换行）；listen 80/443 | ✅ 与 zero-downtime compose、deploy.sh 改写逻辑一致 |
| `7zi-nginx.conf`（根） | ✅ | listen 80/443，`proxy_pass http://7zi-frontend:3000`，server_name 7zi.com/www | ⚠️ 与 `nginx/nginx.conf` 为两份并存生产配置，证书路径不同（见§3）；容器名 `7zi-frontend` 与根compose一致、与零停机槽位名不一致 |
| `deploy.sh` | ✅ | 按环境选 dev/staging/zero-downtime compose；蓝绿改写 `upstream frontend_backend{ server 7zi-frontend-<slot>:3000 }`+`docker exec 7zi-nginx reload`；健康检查容器内3000 | ✅ 主链路一致；宿主机非容器模式备注 `proxy_pass 127.0.0.1:3001`（见§3风险） |
| `docker-deploy.sh` | ✅ | 末尾提示 `http://localhost:3000` | ⚠️ 若走 nginx 拓扑应为 80/443 入口，3000直达仅在默认compose成立 |
| `deploy-quick.sh` | ✅ | `ssh curl http://localhost:3000/` 探活 | ⚠️ 同上：零停机/生产源站3000不映射会误判（deploy.sh已注明实测000） |
| `monitoring/docker-compose.yml` | ✅ | Prometheus `127.0.0.1:9090`、Alertmanager `127.0.0.1:9093`、Grafana（文件内定义）；注释称加入应用网络解析 `7zi-frontend:3000` | ✅ 端口与README `cd monitoring && docker compose up -d prometheus grafana alertmanager` 对应（仅绑127.0.0.1，对外不可达属预期） |
| `deploy/`、`deploy-scripts/`、k8s/helm、scheduler 等 | ✅ 大量存在 | 模板/备选流水线 | 非本次主部署链路，未逐一核端口；勿与根compose混用 |

**核心口径一致（结论）**：容器内3000（Dockerfile/compose/upstream/healthcheck 四方一致）→ nginx 80/443 对外，为当前唯一自洽主链路。staging/zero-downtime 不映射宿主3000的设计与 deploy.sh 注释互证。

## 2. 环境变量（仅变量名）

- `.env.production`：存在、权限 600、**未被 git 跟踪**（`git ls-files` 无、`.gitignore:39 .env.*` 命中）。变量名：`NODE_ENV, PORT, HOSTNAME, NEXT_PUBLIC_PLAUSIBLE_ID, NEXT_PUBLIC_GITHUB_OWNER, NEXT_PUBLIC_GITHUB_REPO`（6个；值未读取/未输出）。
  - ⚠️ 与 `.env.example` 差集大：缺少 `DATABASE_URL/DATABASE_PATH/JWT_SECRET/METRICS_TOKEN/REDIS_*`/各类 API Key 等生产必需项的*声明*（可能由宿主机/容器 env_file 另行注入，本次只读未验证运行时注入）。若直接以此文件起生产容器，鉴权/DB/监控token 会缺失——建议核对实际注入源（compose `env_file`/宿主环境）后再下结论。
- `.env.example` 变量名（部分）：`DATABASE_URL, DATABASE_PATH, REDIS_HOST/PORT/PASSWORD/DB, JWT_SECRET, METRICS_TOKEN, RESEND_API_KEY, CONTACT_EMAIL, FROM_EMAIL, MINIMAX_API_KEY, VOLCENGINE_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, SLACK_WEBHOOK_URL …` —— 与 README 快速开始列举变量名基本对应 ✅。
- 模板文件存在：`.env.example/.env.production.example/.env.docker.example/.env.sentry.example` 均已跟踪；`.env.secrets/.env.test` 未跟踪（gitignore 排除）✅ 符合 AGENTS.md 铁律4。

## 3. 发现的不一致 / 风险

1. **双份 nginx 生产配置并存**：`7zi-nginx.conf`（根，直连 `7zi-frontend:3000`，证书 `/etc/ssl/standby-7zi-originca/…`）vs `nginx/nginx.conf`（upstream `frontend`→`7zi-frontend:3000`，证书 `/etc/nginx/ssl/…`）vs `nginx-zero-downtime`（upstream `frontend_backend`→槽位）。三者 server_name/80/443 一致，但上游名与证书路径不同，部署时误选文件会导致 reload 失败或证书不对。建议明确唯一权威并在 deploy.sh 中锁定。
2. **3001 语义过载**：`deploy.sh` 注释称非容器模式生产反代 `127.0.0.1:3001`；同时 `7zi-backend` Workflow 默认3001、WebSocket 默认（代码常量3002 / 脚本3010）、README 快速开始称后端 `npm start` 拉起 `WS(3002)+Workflow(3001)`，而实际 `7zi-backend/bin/start-*.sh` 默认 `WS_PORT=3010/WF_PORT=3011`（README §后端表已自注双口径）。即“3001”在不同子项目含义不同，排障时须带服务名，勿仅看端口。
3. **旧脚本探活口径过期**：`docker-deploy.sh`/`deploy-quick.sh` 以宿主 `localhost:3000` 为入口，与生产/nginx拓扑（仅80/443）不符，可能在零停机部署后误报失败。建议改为经 nginx 的 `/api/health` 或容器内 exec 探活（deploy.sh 已是正确做法）。
4. **根目录无 `docker-compose.prod.yml`**：README 已自注（L880/1608/L1863 均指向 `7zi-frontend/docker-compose.prod.yml` 或根 `docker-compose.yml`），属已声明的双轨事实，非文档错误；但 `docker compose up -d --build`（快速开始）默认走根 compose，其宿主3000映射在生产与 zero-downtime 拓扑下不一致，生产勿直接套用该条。
5. **`.env.production` 变量稀疏**（见§2）：与生产模板差距大，需人工确认运行时注入链，否则有缺密钥静默降级风险（如鉴权/限流走默认/内存）。

## 4. README 快速开始 ↔ 实际文件对应

| README 命令/声称 | 实际核验 | 结果 |
|---|---|---|
| `.nvmrc`=22、Node22/npm10+/pnpm仅子项目 | `.nvmrc` 内容 `22` ✅ | ✅ |
| 根用 `npm ci`（勿pnpm）、子项目 `7zi-frontend` 用 pnpm | 根 `package-lock.json`+`pnpm-lock.yaml` 双锁并存（已声明）；`7zi-frontend/pnpm-lock.yaml` 存在；其 package.json 有 storybook/test/lint ✅ | ✅ |
| `npm run dev / dev:turbo / dev:webpack`、`build/start`、`type-check/lint/test:run` | 根 `package.json` scripts 全部存在（已逐一核） | ✅ |
| `http://localhost:3000`（dev/build start） | 根 scripts + Dockerfile PORT=3000 ✅（容器/直跑口径） | ✅ |
| `docker compose up -d --build` 及 `-f docker-compose.staging.yml` 示例 | 两文件存在，服务/端口如§1 | ✅（生产拓扑注意§3.4） |
| `node scripts/gen-docs-index.mjs --check/--write` | 文件存在 | ✅ |
| `7zi-frontend: pnpm run storybook #6006` | script 存在；6006 为 Storybook 默认，未在本次文件内另核端口配置 | ✅ scripts对应 |
| `7zi-backend: npm ci && npm test; npm start 拉起 WS(3002)+Workflow(3001)` | `npm test/start` scripts 存在 ✅；端口默认值与 bin 脚本 3010/3011 不符（README后文已自注） | ⚠️ 见§3.2 |
| `cp .env.example .env.local` 及列举变量 | `.env.example` 存在且含列举变量名 ✅ | ✅ |
| 文档链接 `docs/DEPLOYMENT-GUIDE.md, docs/DEPLOYMENT.md, monitoring/README.md`、`cd monitoring && docker compose up -d prometheus grafana alertmanager` | 三文件及 `monitoring/docker-compose.yml`（三服务）存在 | ✅ |

## 5. 结论

主部署链路（Dockerfile 3000 → compose → nginx 80/443 → deploy.sh 蓝绿 upstream 改写）口径一致，README 快速开始命令与实际文件/scripts 基本对应。主要待办：①统一 nginx 权威配置、②修正旧脚本3000探活与后端3001/3010口径说明、③确认 `.env.production` 之外的生产变量注入源。本次仅只读复核，未改动任何配置、未输出密钥值。
