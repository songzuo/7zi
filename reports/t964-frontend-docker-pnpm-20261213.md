# T964 — 修复 7zi-frontend/ Docker 构建断裂（npm 口径 → pnpm 口径）

- 任务：T964
- 范围：`7zi-frontend/Dockerfile*`、`7zi-frontend/package.json`（仅加 `packageManager`）、本报告
- 未触碰：根仓 `Dockerfile`/`docker-compose.yml`、根 `package.json`/`pnpm-lock.yaml`、`.github/workflows/**`、`src/**`、`server/**`、`docs/**`、`botmem/`、`vendor/`、`scripts/**`、`7zi-frontend/pnpm-lock.yaml`（未改）、`7zi-frontend/src/**`（未改）；未执行任何 `git add/commit/push/reset/clean/stash/revert`；未在工作区执行 `pnpm install`/`npm install`；未生成 `package-lock.json`。

## 结论

| 项 | 结论 |
|---|---|
| 断裂根因 | 四个前端 Dockerfile 全部 `COPY package.json package-lock.json* ./` + `npm ci`，但 `7zi-frontend/` 目录里只有 `pnpm-lock.yaml`、根本没有 `package-lock.json`，glob 无匹配即在 COPY 阶段失败 |
| 本轮交付 | 四个 `Dockerfile*` 统一改为 corepack + pnpm 10.32.1、`COPY pnpm-lock.yaml`、`pnpm install --frozen-lockfile`；`7zi-frontend/package.json` 新增 `packageManager` 字段（仅此一字段） |
| 与根仓口径一致性 | 与 T950 后根仓 `Dockerfile` 一致（corepack 启用 pnpm、锁文件本名、`--frozen-lockfile`） |
| 仍阻塞（须主人批准） | `7zi-frontend/pnpm-lock.yaml` 与 `package.json` 已脱节：锁文件缺 `prom-client`、zod 规格不一致，`--frozen-lockfile` 在 deps 阶段真实失败。同步锁文件需执行 `pnpm install --lockfile-only`，受铁律限制本轮未执行、未改锁文件，已在沙箱验证该命令可成功收敛（见“验证”） |
| 依赖分层（socket.io） | 前端 `package.json` 未声明 `socket.io`（服务端包），源码 `src/lib/socket.ts:9`、`src/features/websocket/lib/socket.ts:9` 静态 import 它；`socket.io-client` 已正确位于 `dependencies`。因属“未声明依赖”而非“误置于 devDependencies”，且移动/新增须同步锁文件，本轮按铁律未改 `package.json` 依赖区，仅登记（见“依赖分层登记”） |

## 现状核实（改前逐行）

改前 `7zi-frontend/` 下四个 Dockerfile 的包管理器/锁文件行：

| 文件:行 | 改前现状 | 问题 |
|---|---|---|
| `Dockerfile:10` | `COPY package.json package-lock.json* ./` | 根因行：`package-lock.json` 不存在，COPY 失败，构建断裂 |
| `Dockerfile:13-14` | `npm ci --only=production` + `npm cache clean --force` | npm 口径，与 pnpm 锁文件不匹配；且仅生产依赖，builder 再 `npm run build` 缺 typescript 等构建工具链 |
| `Dockerfile:39` | `npm run build` | npm 口径残留 |
| `Dockerfile:46` | `npm run build; \`（TURBOPACK 分支的 else 分支） | npm 口径残留（本轮改为 `pnpm run build`） |
| `Dockerfile.optimized:29,32-33` | `COPY package.json package-lock.json* ./`；`npm ci --legacy-peer-deps`；`npm cache clean --force` | 同上根因 + npm 口径 |
| `Dockerfile.optimized:57` | `npm prune --production` | npm 专有语义，pnpm 无对应安全等价；本轮删除（该步仅影响 builder 层体积，最终镜像只拷 standalone 产物，无功能影响） |
| `Dockerfile.production-optimized:34,37-38` | `COPY package.json package-lock.json* ./`；`npm ci --legacy-peer-deps`；`npm cache clean --force` | 同上根因 + npm 口径 |
| `Dockerfile.production.optimized:29,32-33,57` | 与 `Dockerfile.optimized` 逐字相同（两文件为重复副本） | 同上，须一并对齐 |
| `docker-compose.yml` / `docker-compose.prod.yml` / `docker-compose.prod.optimized.yml` | 无 npm/pnpm/锁文件相关行（仅 `dockerfile: Dockerfile`、镜像名、端口、健康检查） | 无需改动 |

补充核实（`grep` 全量，不含评论正文误报）：

- `7zi-frontend/package-lock.json`：不存在（`ls` 确认）。
- `7zi-frontend/package.json`：无 `packageManager` 字段；`engines.node = >=22.0.0`；既有 `pnpm.overrides` 字段保留（pnpm 10 读取，pnpm 12 不读，与根仓锁定口径一致）；`socket.io-client` 位于 `dependencies`（`^4.8.4`）；无 `socket.io` 声明。
- `7zi-frontend/pnpm-lock.yaml`：`lockfileVersion: '9.0'`（对应 pnpm 9/10）；含 `overrides:` 节，与 `package.json` 的 `pnpm.overrides` 一致。**但 importers 节已脱节**：`zod` 规格为 `^3.25.76`（清单为 `^4.6.7`），且 `prom-client` 仅在清单 `dependencies` 中、锁文件中无此条目（`grep prom-client` 无结果）。该脱节由更早的提交引入（08c2da7890 升级了 `7zi-frontend/package.json` 的 zod 但只更新了根锁文件；3df46fbd23 加入 prom-client 未同步前端锁文件），非本任务引入。
- `.dockerignore` 不排除 `pnpm-lock.yaml`/`.npmrc`（`node_modules`、`.next`、`.git` 等已排除，与锁文件无关）。

## 改前/改后逐行对照

`package.json`（仅加一个字段，未改任何版本号，未增删任何依赖）：

```diff
   "name": "7zi-frontend",
   "version": "1.14.4",
+  "packageManager": "pnpm@10.32.1",
   "private": true,
```

`packageManager` 版本依据：与根仓 `package.json` 的 `pnpm@10.32.1` 对齐；前端锁文件 `lockfileVersion: '9.0'` 对应 pnpm 9/10，10.32.1 在其区间内；本机/沙箱实测 pnpm 10.32.1 可解析该锁文件（见“验证”中沙箱输出）。

`Dockerfile`：

```diff
-COPY package.json package-lock.json* ./
+COPY package.json pnpm-lock.yaml ./
-RUN npm ci --only=production && \
-    npm cache clean --force
+# Corepack 启用 pnpm（版本由 package.json 的 packageManager 字段锁定：pnpm@10.32.1）
+RUN corepack enable && corepack prepare pnpm@10.32.1 --activate
+# Install dependencies（仅生产依赖，builder 阶段再全量安装）
+RUN pnpm install --frozen-lockfile --prod
```

builder 阶段新增（原文件 deps 只装生产依赖、builder 直接 `npm run build`，构建工具链不全）：

```diff
 COPY --from=deps /app/node_modules ./node_modules
+COPY package.json pnpm-lock.yaml .npmrc ./
+# 补全 devDependencies（构建需要 typescript/postcss 等工具链）
+RUN pnpm install --frozen-lockfile
 COPY . .
```

另：`npm run build` → `pnpm run build`（L46）。TURBOPACK 分支 `npx next build --turbo` 未动（npx 由 pnpm 提供同名 shim，属包管理器无关命令）。

`Dockerfile.optimized` 与 `Dockerfile.production.optimized`（两者逐字相同，同步同改）：

```diff
-COPY package.json package-lock.json* ./
+COPY package.json pnpm-lock.yaml .npmrc ./
+# Corepack 启用 pnpm（…）
+RUN corepack enable && corepack prepare pnpm@10.32.1 --activate
-RUN npm ci --legacy-peer-deps && \
-    npm cache clean --force
+RUN pnpm install --frozen-lockfile
...
-RUN npm prune --production && \
-    rm -rf .next/cache
+RUN rm -rf .next/cache
```

`Dockerfile.production-optimized`：`COPY package.json pnpm-lock.yaml .npmrc ./` + corepack 步骤 + `pnpm install --frozen-lockfile`（替换原 `npm ci --legacy-peer-deps` + `npm cache clean --force`）。

说明：
- `.npmrc` 一并 COPY：前端 `.npmrc` 含 `ignore-scripts=false`（原生模块构建需要，真机本地 `node_modules` 存在 `better_sqlite3.node`），且是既有安装口径的一部分；不 COPY 则容器内 pnpm 默认行为变化。显式列名（不写 `pnpm-lock.yaml*` 通配），便于静态自检逐条核名。
- 未新增 `pnpm-workspace.yaml`：前端是独立包（未被根 workspace 声明为成员），其 `pnpm.overrides` 位于 `package.json`，pnpm 10 会读取并与锁文件 `overrides:` 节一致；新增 workspace 文件超出本任务独占范围，未做。
- 未改基础镜像版本（仍 `node:20-alpine`/`node:20-slim`）：属最小化原则；`engines.node>=22.0.0` 与基础镜像的版本差登记于“未覆盖”。注：pnpm 默认不以 `engine-strict` 拒绝 engines，仅在安装时可能告警；但 Next 实际构建，建议后续单独将前端基础镜像升到 `node:22-*` 与根仓对齐（不在本轮改动内）。

## 依赖分层登记（socket.io）

- 核实结果：`7zi-frontend/package.json` **未声明** `socket.io`（服务端包），仅 `socket.io-client` 在 `dependencies`（分层正确）；`src/lib/socket.ts:9` 与 `src/features/websocket/lib/socket.ts:9` 静态 import `socket.io`，但经全仓 grep：`src/lib/socket.ts` 仅被其测试 `src/lib/__tests__/socket.test.ts` 引用，`features/websocket/lib/socket.ts` 无引用，且无任何 app 路由引用 `initializeSocketIO`。判定为**未声明的遗留依赖**，非“误放 devDependencies”。
- 处置：本轮**未改** `package.json` 依赖区。理由：任务仅授权“socket.io 从 devDependencies 移到 dependencies”一类改动，新增未声明依赖需同步锁文件（`pnpm install --lockfile-only`），须先获主人批准；且当前两处 import 均不在生产构建可达图中（Next 构建按可达模块编译，`lib/socket.ts` 不在图内；`next.config.ts` 亦 `ignoreBuildErrors: true`，见下条），暂不阻断构建。
- 待办（随锁文件同步一并处理）：向 `7zi-frontend/package.json` 的 `dependencies` 新增 `"socket.io": "^4.8.4"`（与根仓版本一致），再执行 `pnpm install --lockfile-only` 同步 `pnpm-lock.yaml`。登记期间若有人把这两文件接入构建图，须先补此声明。

## 验证方式与实际输出

铁律约束下未在工作区执行任何 install；验证分三层（静态自检 + 沙箱锁文件收敛证明 + 真实 Docker 构建到失败点）：

1. **静态自检（逐条核名）**：改后四个 Dockerfile 中每一处 `COPY` 的锁文件都真实存在于 `7zi-frontend/`：

   ```text
   $ ls -l package.json pnpm-lock.yaml .npmrc   （均存在）
   Dockerfile:10:COPY package.json pnpm-lock.yaml ./
   Dockerfile:27:COPY package.json pnpm-lock.yaml .npmrc ./
   Dockerfile.optimized:29:COPY package.json pnpm-lock.yaml .npmrc ./
   Dockerfile.production-optimized:34:COPY package.json pnpm-lock.yaml .npmrc ./
   Dockerfile.production.optimized:29:COPY package.json pnpm-lock.yaml .npmrc ./
   ```

   npm 口径残留扫描（`grep -nE 'npm |package-lock' Dockerfile*`）：仅剩注释中的 “npm cache clean…” 历史命令名已全部清除；现存命中为 `pnpm install` 行与 L46 已改的 `pnpm run build`（改后复扫无 `npm ci`/`npm prune`/`package-lock`）。

2. **沙箱锁文件收敛证明**：将 `package.json`/`pnpm-lock.yaml`/`.npmrc` 拷入 `/tmp/fe-lock` 后执行 `pnpm install --lockfile-only --ignore-scripts`（不下载依赖、不写 node_modules），14.5s 成功收敛（exit 0）。与仓内锁文件的 diff 共 174 行，核心为：新增 `prom-client@15.1.3`（含其依赖 `tdigest`、`bintrees`、`@opentelemetry/api@1.10.0`）与 zod `^3.25.76 → ^4.6.7`（含其在 next 同级 peer 中的 `@opentelemetry/api@1.10.0` 落点）。证明：**一旦主人批准执行 `pnpm install --lockfile-only`，锁文件可安全同步，随后 `--frozen-lockfile` 即可通过**。

3. **真实 Docker 构建（deps 阶段截断）**：在 `7zi-frontend/` 上下文执行 `docker build --target deps -t t964-frontend-deps-check .`（基础镜像 `node:20-alpine` 本地已有，未新拉镜像）。实际输出：COPY 与 corepack 步骤全部通过，最终在 `RUN pnpm install --frozen-lockfile --prod` 以第 1 号退出码停止，报错为 `ERR_PNPM_OUTDATED_LOCKFILE … prom-client@^15.1.3 … zod (lockfile: ^3.25.76, manifest: ^4.6.7)`。这证明断裂点已从 COPY 前移至安装步、包管理器口径已通；剩余失败与“锁文件脱节”这一既存问题一一对应，非本次改动引入。

4. **tsc 基线（未改源码，仅记录）**：改动前对 `7zi-frontend` 执行 `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit`，共 635 行错误（TS2339 633、TS2540 1、TS2353 1），集中于 `toBeInTheDocument` 等测试断言类型，0 条与 socket.io/lockfile 相关；属既存问题，本轮未触碰前端源码。

## 怪癖

- `Dockerfile.optimized` 与 `Dockerfile.production.optimized` 内容逐字相同（同一文件的双副本），本轮同步同改；后续建议只保留一份并删除另一份（超出本轮范围，仅登记）。
- 四个 Dockerfile 均使用 `node:20-alpine`/`node:20-slim`，而 `7zi-frontend/package.json` 的 `engines.node` 为 `>=22.0.0`（根仓已统一 node:22）。pnpm 默认不以此拒绝安装，但 Next 16 与若干原生模块（better-sqlite3/sharp）的预编译产物按 Node 大版本 ABI 区分；镜像里 builder/runner 同为 node:20 时二进制自洽。本轮未升基础镜像（最小改动），建议后续单独对齐到 `node:22-alpine`。
- pnpm 10 默认未批准的依赖构建脚本只告警不报错（`ERR_PNPM_IGNORED_BUILDS` 是 pnpm 12 行为）；前端 `package.json` 的 `pnpm` 字段只有 `overrides`、无 `onlyBuiltDependencies`，故 `better-sqlite3` 的原生构建在容器内会被跳过。沙箱实测：不批准时 `pnpm rebuild better-sqlite3`/`pnpm rebuild --pending` 均不产出 `build/Release/better_sqlite3.node`；在 `pnpm.onlyBuiltDependencies` 声明后才正常运行 `prebuild-install`。此项未在本轮修改（超出 `packageManager` 单字段授权），须随锁文件同步一并处理：向 `package.json` 的 `pnpm` 字段补 `"onlyBuiltDependencies": ["better-sqlite3", "@swc/core", "sharp"]`（或等价 workspace 配置）后再冻结。此为真实的运行时风险（better-sqlite3 被 `feedback-storage.ts`/`notification-storage.ts` 以 `serverExternalPackages` 方式在服务端直连加载），登记于“未覆盖”。
- 前端 CI（`7zi-frontend/.github/workflows/*`）仍为 `npm ci` + `hashFiles('package-lock.json')` 口径，与本轮 Dockerfile 改动不一致；该目录在禁改清单内，本轮未动，仅登记：CI 同样会因无 `package-lock.json` 而失败，需由后续任务统一到 pnpm。

## 未覆盖

- 锁文件脱节未修复（prom-client 缺失、zod 规格不符）：受铁律“不得执行 pnpm install”“禁止删除或重写 pnpm-lock.yaml”限制。主人批准后执行：`cd 7zi-frontend && pnpm install --lockfile-only`（沙箱已验证可收敛，diff 174 行）。执行后需复跑 `docker build --target deps` 确认 `--frozen-lockfile` 通过。
- 未跑全量 `vitest`（铁律禁止）；未跑完整 `next build`（完整构建须先同步锁文件且联网拉取全部依赖，成本与风险均超本轮）；Docker 校验仅到 deps 阶段失败点。
- 基础镜像 node 版本（20 vs engines≥22）、better-sqlite3 构建脚本批准、未声明的 `socket.io`、前端 CI 的 npm 口径：均已登记，未在本轮处理。

## 合规声明

- 改动文件仅限：`7zi-frontend/Dockerfile`、`7zi-frontend/Dockerfile.optimized`、`7zi-frontend/Dockerfile.production-optimized`、`7zi-frontend/Dockerfile.production.optimized`、`7zi-frontend/package.json`（仅新增 `packageManager` 一字段）、`reports/t964-frontend-docker-pnpm-20261213.md`（本报告）。`docker-compose*.yml` 经核实无包管理器/锁文件相关行，未改。
- 未删除/重写 `7zi-frontend/pnpm-lock.yaml`（仓内文件保持原样；沙箱副本仅在 `/tmp`）；未生成 `package-lock.json`；未在工作区执行 `pnpm install`/`npm install`；未改任何业务源码；未改任何依赖版本号；未执行任何 git 写操作。
- `package.json` 仅新增一字段 `packageManager: pnpm@10.32.1`，JSON 校验通过。
- 构建验证使用既有本地镜像 `node:20-alpine`，未额外拉取镜像。
