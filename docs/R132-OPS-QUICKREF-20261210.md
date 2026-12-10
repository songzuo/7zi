# R132 运维速查（2026-12-10）

> 与 `DEV_TASKS_20261210_0629_R132_DOCS.md` 配套；事实以代码/配置实测为准（根 `package.json` v1.14.2）。

## 服务与端口

| 服务 | 端口 | 启动 |
|---|---|---|
| 7zi-frontend（主应用） | 3000 | `npm run dev` / Docker / PM2 |
| WebSocket（后端） | 3002（npm 直启）/ 3010（bin 注入 `WS_PORT`） | `cd 7zi-backend && npm run start:websocket` 或 `./bin/start-websocket.sh` |
| Workflow Engine（后端） | 3001（npm 直启）/ 3011（bin 注入 `WF_PORT`） | `cd 7zi-backend && npm run start:workflow` 或 `./bin/start-workflow.sh` |
| Redis（可选） | 6379 | 见 `.env.example` Redis 段；未配走内存缓存 |
| Prometheus / Grafana / Alertmanager | 9090 等（monitoring compose） | `cd monitoring && docker compose up -d prometheus grafana alertmanager` |

优先级：`PORT` > `WS_PORT`/`WF_PORT`。仓库根目录**无** `bin/`，脚本在 `7zi-backend/bin/`。

## 必备环境变量（生产）

| 变量 | 说明 |
|---|---|
| `JWT_SECRET` | ≥64 字符；未设时生产环境直接退出 |
| `DATABASE_URL` | Prisma 侧，如 `file:./dev.db` |
| `DATABASE_PATH` | better-sqlite3 运行时路径 |
| `METRICS_TOKEN` | 未配 → `/api/metrics/prometheus` 返回 401（fail-closed）；Prometheus 用 `Authorization: Bearer <token>` 抓取 |
| `REDIS_*` | 可选；不配走内存限流/缓存 |
| `SMTP_*` / `EMAIL_*` | 邮件告警可选，模板见 `.env.example` 补录段（R132 提案 2.1） |

> `.env.example` 实测仅 42 个变量，代码引用约 250 个——其余以代码/配置层为准，**不要**假设模板即全集。

## 常用命令

```bash
# 主应用
npm run dev                 # 开发（3000）
npm run build && npm run start   # 生产构建 + 启动
npm run test:run            # vitest
npm run type-check          # tsc --noEmit

# 后端双服务（须先 cd 7zi-backend；bin 方式会加载 .env）
./bin/start-all.sh          # WS 3010 + WF 3011
npm start                   # 同上但直启 3002/3001，不加载 .env

# Docker（根目录）
docker compose build && docker compose up -d

# PM2（注意：配置文件为 ecosystem.config.production.js，内含仓库占位需先改正）
pm2 start ecosystem.config.production.js --env production
pm2 logs 7zi-frontend && pm2 restart all
```

## 健康检查与监控

- 应用健康：`curl http://localhost:3000/api/health`（compose 无此端点时以 200 判断为准）。
- 指标：`curl -H "Authorization: Bearer $METRICS_TOKEN" http://localhost:3000/api/metrics/prometheus`
- Prometheus 目标：`7zi-frontend:3000`（需与前端同 Docker network）。
- 告警目标列表：`curl "http://localhost:9090/api/v1/targets?state=active"`

## 已知文档坑（R132 已立案）

1. 版本号三处不一：package.json 1.14.2 / README 标 v1.14.4 / INDEX 标 v1.14.3。
2. `.env.example` 缺 `METRICS_TOKEN`、`PORT/WS_PORT/WF_PORT`、SMTP/EMAIL 组（补录片段见提案 2.1）。
3. `docs/INDEX.md` 有死链至少 7 条，文末「文档维护/相关链接」重复两份且日期过期。
4. `ecosystem.config.production.js` 的 deploy 仓库仍是 `your-repo` 占位、`post-deploy` 指向不存在的 `ecosystem.config.js`——用 PM2 部署前必须先改。
5. Storybook 命令（`:6006`）在 `7zi-frontend/` 子项目（pnpm），根仓无此 script。

## 同步铁律速记（见 AGENTS.md）

- 只允许快进同步：`git fetch && git merge --ff-only`；禁止 force push / 删分支 / `reset --hard` / `clean -fd`。
- `.env.production` 服务器侧已 `skip-worktree`，只改本地、不提交。
- 权威源为 GitHub `songzuo/7zi`，推送走服务器。
