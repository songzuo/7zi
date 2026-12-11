# 依赖与安全巡检 — 2026-12-10（只读）

工作目录: `/root/.openclaw/workspace`  
范围: `package.json` / lock 文件 / Python 清单 / `.env*` 文件名与权限 / `.npmrc` / Dockerfile 基础镜像与安装方式 / `.gitignore`。  
未执行: 改代码、`git` 写操作、`npm/pnpm audit/fix/update`（联网审计与修复需另行授权）。未打印任何密钥内容；`.env*` 仅记录文件名、权限与是否被忽略/追踪。

## 结论摘要（风险点）

1. **双锁并存且漂移（高）**：根目录同时有 `package-lock.json`（2026-10-29, 675580 B, lockfileVersion 3）与 `pnpm-lock.yaml`（2026-12-09, 627190 B, lockfileVersion 9.0），且根 `Dockerfile:23,42` 用 `npm ci --legacy-peer-deps`，而 `pnpm-workspace.yaml` 又按 pnpm 12 维护 overrides/allowBuilds。同一依赖在 npm/pnpm 下可能解析出不同版本，CI/部署不可复现。`7zi-frontend/` 另有独立 `pnpm-lock.yaml`（2026-10-23）。无 `yarn.lock`（良好）。
2. **重复清单/多副本漂移（高）**：共 21 个 `package.json`（排除 `node_modules/.next`）。根、`botmem/`（`botmem` 在 `.gitignore` 且为子模块路径）、`vendor/szspd-ecommerce/` 三份均为 `name=7zi-frontend` v1.14.1/v1.14.2 的近似副本，版本已分叉；另有 5 个后端服务各自独立 lock。`botmem/package-lock.json` 与根 `package-lock.json` 同大小同时间戳（2026-12-10 08:40），疑似镜像拷贝而非独立解析。
3. **`.env` 权限不一致（高）**：真实 env 文件中 `7zi-backend/.env`、`7zi-frontend/.env`、`botmem/moltbook-gateway/.env`、`botmem/monitoring/.env`、`.next/standalone/.env.production` 为 `644`（同机其他用户可读）；`.env.production`、`.env.secrets`、`.env.test`、`7zi-frontend/.env.production` 为 `600`（良好）。`.next/standalone/.env.production` 表明生产 env 已被打进 standalone 构建产物，需确认该目录从不外发/归档。
4. **`.env` 未被 git 追踪（良好，但需警惕）**：`git ls-files` 中无真实 `.env`（仅 `*.example`）。`.gitignore:32-49` 覆盖 `.env`、`.env.*`（放行 `!.env.example` / `!.env.*.example` / `!.env.docker.example`）、`.env.secrets*`、`credentials*.json`、`.npmrc`、私钥类。注意：`git check-ignore` 对 `botmem/` 子模块内路径报错（`Pathspec ... is in submodule 'botmem'`），子模块仓的 gitignore 需单独核查，本次未深入。
5. **大量 pnpm overrides 掩盖上游漏洞面（中）**：根与 `7zi-frontend/package.json` 的 `pnpm.overrides` 高达数十条（`brace-expansion`、`protobufjs`、`ws`、`sharp`、`nodemailer`、`fast-uri` 等反复出现多版本区间）。这说明已在靠 override 压制传递依赖漏洞，但也意味着真实依赖树未升级；override 列表本身在根/`7zi-frontend`/`vendor` 三处不一致，易漏改。另注意 overrides 只对 pnpm 生效，`npm ci` 路径（根 Dockerfile）不吃这套规则。
6. **版本分叉清单（中）**：同一包在不同清单中范围不一致，举例（非全量）：
   - `next`: root/botmem `^16.5.1` vs frontend `^16.4.2` vs vendor `^16.2.4`
   - `zod`: root `^4.6.7` vs frontend `^3.25.76`（大版本分叉）vs vendor `^4.3.6`
   - `nodemailer`: root `^10.6.4` vs frontend `^8.0.11`
   - `exceljs`: root `^3.10.0`（实际数字上落后于 frontend `^4.4.0`，需确认是否为有意降级）
   - `bull`: root `^4.16.5` vs vendor `^1.1.3`（v1 老线，风险较高）
   - `express`: backend/workflow `^4.18.2`（4.18 线偏旧，4.22 已有兄弟清单在用）vs vendor `^5.2.1`
   - `uuid`: root/frontend `^14.x` vs backend `^11.1.1` vs workflow-v111 `^9.0.1`
   - `ws`: backend `^8.14.0` vs vendor `^7.5.13`（7.x 老线）；`@jest/globals` 多处 `^27.5.1` 与 vendor/workflow 的 `^30.3.0` 并存
   - `jsdom`: frontend `^24.1.3` 为 dev 依赖，明显落后于 root `^29.1.1`
7. **老旧/已停滞依赖集中在次级服务（中）**：`workflow-engine/frontend`（react 18、`vite ^4.4.5`、`axios ^1.5.0`、`reactflow ^11`）、`workflow-engine/v111`（lock 停留在 2026-04-04，`express ^4.18.2`、`uuid ^9`、`eslint ^8.56`）、`botmem/bot6/projects/*`（`bcryptjs ^2.4.3`、`express ^4.18.2`、`helmet ^7.1.0`、`ssh2 ^1.15.0`）、`monitoring/health-service`（`axios ^1.6.2`，且 Dockerfile 用 `node:18-alpine` + `npm install` 而非 `npm ci`）。这些若未对外暴露可降级，但不应与主站共用长期凭据。
8. **Node 版本三轨（中）**：`.nvmrc=22`，根 Dockerfile 用 `node:22-alpine`，但多数子项目 `engines.node>=18`、前端 `>=20`、`websocket-manager>=16`，Dockerfile 镜像混用 `node:18-alpine`（health-service）、`node:20-alpine/slim`（多数）、`node:22-alpine`（根/scheduler）。`deploy-scripts/Dockerfile.templates:128` 还有 `alpine:latest`，`nginx:alpine`、`golang:1.21-alpine`（builder 偏旧）均未钉 digest。
9. **危险配置（中）**：
   - `7zi-frontend/.npmrc`: `ignore-scripts=false` + `legacy-peer-deps=true`（允许安装脚本执行、掩盖 peer 冲突，供应链风险）；根 `.npmrc`: `enable-pre-post-scripts=true`。
   - `vendor/szspd-ecommerce/.npmrc`: `audit=false`（关闭 npm audit 提示）。
   - CORS `Access-Control-Allow-Origin: *` 出现在生产路径：根 `src/lib/middleware/cors.ts:147`、`src/lib/message-queue/api/rest-api.ts:89`、`7zi-frontend/src/features/mcp/api/rpc/route.ts:249`（及其 vendor 副本、测试）。若这些接口带凭据/鉴权，需收紧到白名单（本次只读未验证是否 `credentials` 共存）。
   - 未发现 `rejectUnauthorized:false`、`strictSSL=false`、`NODE_TLS_REJECT_UNAUTHORIZED=0`、`curl | sh` 类脚本安装模式（在已扫范围内）。
10. **Python 依赖无清单（低/信息）**：仓库内有多个 `.py` 脚本（`scripts/`、`tools/`），但未找到 `requirements*.txt` / `pyproject.toml` / `Pipfile`，依赖靠环境预装，无法锁定与审计（`deploy-scripts/Dockerfile.templates` 模板中出现的 `pip install -r requirements.txt` 在本仓并无对应文件）。

## 清单盘点

### package.json（21 个，排除 node_modules/.next）
根 `package.json`、 `7zi-frontend/`、`7zi-backend/`、`7zi-backend/websocket-service/`、`7zi-backend/workflow-service/`、`workflow-engine/backend|frontend|v111/`、`websocket-manager/`、`monitoring/health-service/`、`src/lib/message-queue/`，以及副本/归档性质的 `botmem/`（含其 5 个子项目与 skills 镜像）、`vendor/szspd-ecommerce/`（含其 `src/lib/message-queue` 副本）。

### Lock 文件
根 `package-lock.json` + `pnpm-lock.yaml` 双锁；`7zi-frontend/pnpm-lock.yaml`；`7zi-backend/{,websocket-service,workflow-service}/package-lock.json`；`workflow-engine/{backend,v111}/package-lock.json`；`botmem/package-lock.json`、`botmem/xunshi-inspector/package-lock.json`。无 yarn.lock。lock 时间戳跨度 2026-04-04（workflow-v111）至 2026-12-10（botmem），主线 lock 已偏旧两月余（frontend pnpm-lock 停在 10-23，根 npm lock 停在 10-29，pnpm lock 12-09 最新）。

### .env 文件（仅文件名/权限/忽略状态，未读内容）
存在真实文件：`.env.production`(600)、`.env.secrets`(600)、`.env.test`(600)、`7zi-backend/.env`(644)、`7zi-frontend/.env`(644)、`7zi-frontend/.env.production`(600)、`.next/standalone/.env.production`(644)、`botmem/moltbook-gateway/.env`(644)、`botmem/monitoring/.env`(644)。git 未追踪任何真实 `.env`；`.example` 系列文件正常入库。`AGENTS.md` 铁律称 `.env.production` 已 `skip-worktree` 不跟上游走（本次只读未用 `git status` 验证该状态）。

## 建议（待授权后执行，本次不做）
1. 定版唯一包管理器（建议 pnpm，与 `pnpm-workspace.yaml` 对齐），删除/归档另一份 lock 与副本清单；给 `packageManager` 字段钉版本。
2. 用授权的维护窗口跑 `pnpm audit` / `npm audit` 输出报告，再逐项升级 `express/bull/ws/uuid/jsdom/zod/nodemailer/exceljs` 等分叉包，收敛 overrides 到真实升级。
3. `chmod 600` 所有真实 `.env*`，并核查 `.next/standalone` 产物不外发；子模块 `botmem` 另查其 gitignore。
4. 收紧 CORS `*` 的生产路径；`.npmrc` 关闭 `ignore-scripts=false` 语义回默认、逐步去掉 `legacy-peer-deps`、恢复 `audit`。
5. Dockerfile 基础镜像统一到同一 Node 大版本并钉 digest；构建期改 `npm ci`/`pnpm install --frozen-lockfile` 并去掉 `--legacy-peer-deps`。
6. 为 Python 脚本补 `requirements.txt` 并锁定版本。
