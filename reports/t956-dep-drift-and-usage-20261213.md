# T956 依赖清单漂移与未使用依赖复核（2026-12-13，只读核查）

工作目录：`/root/.openclaw/workspace`（7zi 主仓 main 分支）。方法：只读检查清单、版本范围、Dockerfile/docker-compose/CI 证据链；用 `pnpm dlx depcheck`（因 root overrides 与 `ws` 声明冲突，`npx knip` 直接报 `EOVERRIDE`，退回 `pnpm dlx depcheck`）在「根 Next 应用」与「7zi-frontend/」两个入口复核，并以 `scripts/maintenance/dep-usage-scan.mjs` 自写静态引用扫描交叉验证（static/dynamic/require/types-only/字符串引用，扫描根 3006 文件、前端 983 文件）。本轮**未删任何依赖、未大改锁文件、未升级版本**；第 4 点「声明缺失」初判后倾向不直接动清单（理由见 §4），仅出计划待批准。

## 1. 未使用依赖候选逐项结论

### 1.1 根 Next 应用（根 package.json + src/）

| 候选包 | 声明 | 证据（文件:行） | 结论 |
|---|---|---|---|
| `hono` | deps `^4.13.24` | `grep` 全仓 `src/scripts/tests/*.config` 无 `from 'hono'` 真实 import（仅扫描脚本自身与字符串命中）；pnpm-lock 中它是 `@hono/node-server@2.1.11` 与 `@modelcontextprotocol/sdk` 的同级解析 | 🔴 **真未使用（候选）**：应用代码从不直接 import hono。但注意它同时是 MCP SDK / @hono/node-server 的运行时同级依赖，删前须先确认 MCP/hono 不再计划独立部署。建议保留至第 3 批决策（见 §3），不本轮删。 |
| `@hono/node-server` | deps `^2.1.11` | 无真实 import；与 hono 成对存在 | 🔴 **真未使用（候选，与 hono 同批）**：若 hono 不直接用，此包也无应用侧用途；同样牵连 MCP 部署形态，须谨慎。 |
| `@modelcontextprotocol/sdk` | deps `^1.32.2` | `src/lib/mcp/server.ts:10-11` `import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'`、`StdioServerTransport`；扫描脚本 static=1 | 🟢 **正在使用**：depcheck 曾漏检（subpath import），静态扫描确认。**不要删**。且它传递依赖 `express@5.2.1/hono`（见 §4），删它会牵连其传递链。 |
| `@react-three/drei` / `@react-three/fiber` | deps `^10.7.9` / `^9.8.2` | `src/components/knowledge-lattice/KnowledgeLatticeScene.tsx:4-5` static import（`Canvas/OrbitControls/Text/Line`）；另有 `KnowledgeLattice3D.test.tsx` 的 `vi.mock` | 🟢 **正在使用**。depcheck 的“无引用”属误报（它对新版 ESM 解析有限）。 |
| `@xyflow/react` | deps `^12.12.1` | `src/components/agent-dashboard/CollaborationGraph.tsx:29-30` `from '@xyflow/react'` + `import '@xyflow/react/dist/style.css'`；测试 `vi.mock` | 🟢 **正在使用**。注意 7zi-frontend 用的是老包 `reactflow@11`，勿混淆（见 §2）。 |
| `bull` | deps `^4.16.5` | 全仓 `src` 无 `from 'bull'`/require 真实命中（扫描脚本字符串命中=1 为注释/文档） | 🔴 **真未使用（候选）**：与 hono 同列“待确认后再删”组。当前代码的队列/缓存走 ioredis 自行封装（见下行），bull 无入口。 |
| `ioredis` | deps `^5.11.1` | `src/lib/redis/client.ts:7`、`src/lib/rate-limit/storage.ts:6`、`redis-adapter.ts:7`、`rate-limiting-gateway/storage/redis-adapter.ts:10` 共 4 处 static；2 处 dynamic | 🟢 **正在使用，且是唯一真 Redis 客户端**。 |
| `redis` | deps `^4.7.1` | 全仓无 `from 'redis'`/require（扫描命中 14 处全为字符串/变量名/注释，如 `Redis` 类型与键名） | 🔴 **真未使用（候选）**：项目实际用 ioredis，`redis` 包纯属多余。建议与 bull/hono 同批删除计划，但本轮只报告不删。 |
| `socket.io` | devDeps `^4.8.4` | `src/lib/websocket/server.ts` 等 14 处 static import（`Server`）、7 处 types-only、24 处字符串；运行时构建走 standalone | 🟢 **使用充足，但声明位置错误**：运行时服务端在用却声明在 `devDependencies`，靠根 Dockerfile `pnpm install --frozen-lockfile --prod` 先装 deps 再全量装 builder 的两段式侥幸存活；若改单装 prod 会缺包。**本轮不改声明（需与锁文件同步，见 §4）**，计划中列为 P0 修正。 |
| `socket.io-client` | deps `^4.8.4` | 11 处 static（客户端连接） | 🟢 **正在使用**。 |
| `jspdf` | deps `^4.2.1` | `src/lib/export/formats/pdf-exporter.ts:13` `import('jspdf')` 动态加载（R185-A 有意设计，避免进急加载 bundle）；`:8-9` 类型 `typeof import('jspdf')` | 🟢 **动态 import 使用中，depcheck 误报**。保留。 |
| `postcss`（depcheck 额外发现） | deps `^8.5.34` | 无源码 import，但 `next.config.*`/`postcss.config.*` 与 Tailwind 构建链需要；depcheck 不解析构建配置 | 🟡 **构建期使用，勿删**（误报）。 |
| devDeps 批量（depcheck） | — | `@babel/plugin-transform-modules-systemjs`、`@jest/globals`、`@rollup/plugin-terser`、`@tailwindcss/postcss`、`prettier-plugin-tailwindcss`、`fast-uri`、`ip-address` | 多为 **构建/配置插件或 pnpm overrides 占位**（根 `pnpm.overrides` 把 `fast-uri/ip-address` 钉在 devDeps 以满足 `$fast-uri` 引用）。depcheck 无法解析插件型依赖，**勿据此删除**，须人工核 `@next/bundle-analyzer`（`next.config` 条件开启）等配置引用。 |

**小结（根）**：背景里的粗筛候选 12 项中，经复核 **真未使用候选 5 项**：`hono`、`@hono/node-server`、`bull`、`redis`（+ 与之成对的 hono 生态）。`@modelcontextprotocol/sdk`、`@react-three/*`、`@xyflow/react`、`ioredis`、`socket.io(-client)`、`jspdf` 均有真实引用（depcheck 对其中 subpath/dynamic/类型引用有漏检）。另发现 **声明位置错误 1 项**（`socket.io` 运行时包在 devDeps）与 **构建插件类误报若干**，均不可直接删。

### 1.2 7zi-frontend/ 入口

该入口的清单与根不同（55 deps + 36 dev，含根没有的 `@tiptap/*`、`reactflow`、`i18next` 等，见 §2）。对同一批候选在 `7zi-frontend/src` 的复核：

| 候选包 | 前端声明 | 证据 | 结论 |
|---|---|---|---|
| `hono` / `@modelcontextprotocol/sdk` / `@xyflow/react` / `bull` / `jspdf` | 前端均**未声明** | 扫描 0 引用 | 前端本就不装这些包，谈不上“未使用”；根应用才是它们的归属。**不要把根的真未使用结论套到前端**。 |
| `@react-three/drei` / `@react-three/fiber` | 未声明 | src 内字符串命中=1（注释） | 前端无 3D 组件（根才有 KnowledgeLattice），结论：**前端无关**。 |
| `ioredis` | **未声明**，但 `src/features/rate-limit/lib/redis-storage.ts:7` `import Redis from 'ioredis'`，且被 `src/features/rate-limit/index.ts:12` 再导出 | static+1、dynamic+1 | 🟡 **代码在用但清单没写（潜在缺声明）**：前端 `node_modules` 无 ioredis，Docker 构建必挂。属“明确可安全修复的声明缺失”候选（见 §4）。 |
| `socket.io` | **未声明**，但 `src/lib/socket.ts:9`、`src/features/websocket/lib/socket.ts:9` 均 `import { Server } from 'socket.io'` | static 2、dynamic 1 | 🟡 同上，**真 import、未声明、运行时缺包**。 |
| `socket.io-client` | `^4.8.4` 已声明 | 4 static + 3 dynamic | 🟢 正在使用。 |
| `@tiptap/extension-*`×10、`exceljs`、`next-i18next`、`autoprefixer`、`undici`、`postcss`（depcheck 前端清单） | 前端已声明多项 | depcheck 判“未使用” | 经静态抽样：多个 `@tiptap/extension-*` 仅被 `@tiptap/starter-kit` 捆绑引用属间接使用；`exceljs` 前端确无直接 import（根才有导出链）；`postcss/autoprefixer` 走构建链。**需逐项人工确认，不可批量删**，本报告只登记为前端待复核项。 |

**小结（前端）**：hono 家族等根候选在前端根本不存在；前端真正的问题不是“未使用”，而是 **ioredis/socket.io 真用未声明**（§4）与 Docker npm 链断裂（§2）。

## 2. 清单漂移对照与现行权威

### 2.1 四份同名清单全量对照（漂移项）

> 全表 149 项在脚本输出中逐行列明（`scripts/maintenance/dep-drift-table.mjs`）；下表仅摘“版本漂移”代表与“仅某处有”的结构性分叉，完整表见 §6 附录文件清单说明。botmem 与根**逐字一致**（脚本校验 `root === botmem` 为真）。

| 包名（节选） | 根 | 7zi-frontend | botmem | vendor/szspd | 备注 |
|---|---|---|---|---|---|
| `next` | ^16.5.1 | ^16.4.2 | 同根 | ^16.2.4 | 版本漂移 |
| `react` / `react-dom` | ^19.3.1 | ^19.2.5 | 同根 | ^19.2.4 | 版本漂移 |
| `vitest` | ^4.1.12 | ^5.0.5 | 同根 | ^4.1.2 | 前端比根“更新”，方向不一致 |
| `eslint` | ^9.39.5 | 10.1.0 | 同根 | ^9 | 版本漂移 |
| `nodemailer` | ^10.6.4 | ^8.0.11 | 同根 | —（无） | 版本漂移 + vendor 缺 |
| `exceljs` | ^3.10.0 | ^4.4.0 | 同根 | ^3.4.0 | 版本漂移（大版本） |
| `@types/node` | ^25.9.12 | ^20.19.39 | 同根 | ^25.5.0 | 版本漂移 |
| `@vitejs/plugin-react` | ^6.3.1 | ^4.7.0 | 同根 | ^6.0.1 | 版本漂移 |
| `jsdom` | ^29.1.1 | ^24.1.3 | 同根 | ^29.0.1 | 版本漂移 |
| `hono` / `@hono/node-server` / `bull` / `redis` / `ioredis` / `jspdf` / `@react-three/*` / `@xyflow/react` / `@modelcontextprotocol/sdk` | 根有 | **前端无** | 同根 | vendor 有（老版本） | 根独有簇；见 §1.1 真未使用 5 项 |
| `@tiptap/core` 等 20+ | 根无 | **前端独有** | 无 | 无 | 前端独有簇（富文本） |
| `reactflow@11` vs `@xyflow/react@12` | 根用 @xyflow | 前端用 reactflow 老包 | — | vendor 用 @xyflow | 同功能不同包、不同大版本 |
| `i18next/next-i18next/react-i18next/idb/date-fns/prom-client/qrcode/web-push/undici` 等 | 根无 | 前端独有 | 无 | 无 | 前端独有 |
| `immer` | 根未声明 | 前端 `workflow-editor-store-v110.ts:14` `import type { Draft } from 'immer'`，但前端清单也**未声明 immer**（仅类型引用且运行时靠 zustand 传递） | — | — | 疑似缺声明-类型级；当前靠传递依赖存活（§4） |
| `weaviate-client` | — | `vector-store.ts:88-89` 仅注释代码（已注释掉的 require） | — | — | 非真实引用，忽略 |
| `@storybook/*`、`@chromatic-com/storybook`、`fake-indexeddb`、`jscpd`、`playwright` | 根无或版本异 | 前端为主 | — | — | 前端测试/故事栈与根不一致 |
| `@openclaw/message-queue`（独立子包） | — | — | — | `src/lib/message-queue/package.json` v1.10.0 与 vendor 副本重复 | 见 §2.3 |

统计：漂移/缺失 **146 / 149 项**（脚本口径：版本不一致或任一清单缺失）。这不是“约 30 项”的量级——背景报告的 30 项只统计了核心同名包版本差；真正分叉包括整簇独有依赖（hono 家族、tiptap 家族、i18next 家族）与 vendor 的 `express/pg/lodash/geist/geoip-lite/html2canvas` 等。

### 2.2 现行权威是哪一份：证据链

| 链路 | 证据 | 指向 |
|---|---|---|
| **CI**（`.github/workflows/ci.yml`） | 所有 job：`pnpm/action-setup` 带 `package_json_file: package.json`（仓库根）、`cache-dependency-path: pnpm-lock.yaml`（根，460KB）、`pnpm install --frozen-lockfile`；注释多处标 `T945-PNPM-SETUP` | ✅ **根 package.json + pnpm-lock.yaml** |
| **主部署 Dockerfile**（仓库根 `Dockerfile`） | 头注释自述“统一使用 pnpm（根 packageManager + pnpm-lock.yaml 为准；npm lock 已漂移损坏）”；`COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./`；`pnpm install --frozen-lockfile --prod` → `pnpm install --frozen-lockfile` → `pnpm run build` | ✅ **根清单 + pnpm-lock.yaml**，且明说 package-lock.json 已损坏 |
| **主 docker-compose**（根 `docker-compose.yml`） | `build: context: . dockerfile: Dockerfile`（根构建上下文） | ✅ 根 |
| **pnpm-workspace.yaml**（根） | 承载 pnpm12 的 overrides/allowBuilds；说明 pnpm12 不再读 `package.json` 的 pnpm 字段 | 根 workspace 是配置 SSOT 之一 |
| **7zi-frontend/Dockerfile** | `FROM node:20-alpine`、`COPY package.json package-lock.json* ./`、`npm ci --only=production` | ❌ **已失效**：前端目录**根本没有 package-lock.json**（只有 `pnpm-lock.yaml` 431KB），`npm ci` 在干净环境必然失败。这是前端 Docker 长期未跑通的真因。 |
| **7zi-frontend/docker-compose.yml** | `context: . dockerfile: Dockerfile`（前端目录内）→ 与上条绑定，同样失效 | ❌ |
| **根 package-lock.json**（689KB） | 与 `pnpm-lock.yaml`（460KB）并存；根 Dockerfile 注释明说 npm lock 已漂移损坏；CI/Docker 均不读它 | ⚠️ 残留双锁，仅 npm 本地可能误用，**删除动作需批准**（§3） |

**判定**：现行权威是 **根 `package.json`（name=7zi-frontend v1.14.4）+ 根 `pnpm-lock.yaml` + 根 `pnpm-workspace.yaml`**（CI 5 个 job 与主 Dockerfile/compose 全部走这一条）。`botmem/package.json` 是根清单的逐字副本（疑整仓拷贝的记忆快照），`vendor/szspd-ecommerce/package.json`（v1.14.1）与 `7zi-frontend/`（同名 v1.14.4 但内容差异巨大、Docker npm 链断裂）均**不是**现行权威。

`src/lib/message-queue/package.json`（`@openclaw/message-queue` v1.10.0）与 vendor 同路径副本重复且与根清单无依赖关系，属子包单独维护问题（见 §3 步骤）。

## 3. 依赖收敛方案（只出计划，不在本轮执行破坏性动作）

> 原则：先立 SSOT、再分批同升同测、锁文件只留一种；任何删清单/删锁/删大簇依赖都走**留档分支 + 主人批准**，不在本轮执行。

### 3.1 SSOT 归属

- **唯一前端清单**：仓库根 `package.json` + `pnpm-lock.yaml` + `pnpm-workspace.yaml`（现状已是 CI/Docker 事实标准，只需把“残留副本”正式降级处理）。
- **`7zi-frontend/` 定性**：独立历史前端副本（v1.14.4 同名但依赖生态完全不同、有 tiptap/i18next 独有栈、Docker 已断）。**二选一决策（需主人拍板）**：
  - 方案 A（推荐）：冻结为归档副本——目录顶加 `ARCHIVED.md` 说明“不再构建/不再单独发布”，Dockerfile 前缀改名留档，`.gitignore` 排除其 `node_modules/.next`；保留代码供回溯，但**不再维护其清单**。
  - 方案 B：若主人确认前端仍是独立产品线，则更换其 Dockerfile 改 pnpm（`COPY package.json pnpm-lock.yaml` + `pnpm install --frozen-lockfile`）、补齐 ioredis/socket.io 声明（§4）后独立维护、独立锁。**两者不可兼得**，否则漂移永久存在。
- **`botmem/package.json`**：根清单逐字副本。建议在留档分支中以“文件替换为存根 README（说明权威在根）”处理，**不直接删目录**（botmem 还有 commander/user-api 等子服务清单，各自独立，不受影响）。
- **`vendor/szspd-ecommerce/`**：vendor 树内的历史分叉（v1.14.1，含 express/pg/lodash）。建议明确 vendoring 策略：要么冻结只读（根加说明）、要么移出主仓。**不与根清单合并版本**（其依赖集与根不可并行）。
- **`src/lib/message-queue/`**：与 vendor 副本重复。建议留一删一（留根 `src/lib/`、vendor 侧存根），同样走留档分支。

### 3.2 锁文件取舍（保留 pnpm，package-lock.json 删除属破坏性 → 只出计划）

- **保留**：根 `pnpm-lock.yaml` + `pnpm-workspace.yaml`（CI 与 Dockerfile 已锁定）。
- **删除计划（需主人批准后另行执行，不在本轮做）**：
  1. 先在留档分支保存 `package-lock.json` 现值与生成方式说明；
  2. 删除根 `package-lock.json`（689KB）与 7zi-frontend 若重生的 npm 锁；
  3. 在 `README`/CI 说明中统一写死“只用 pnpm install --frozen-lockfile”，根 `.gitignore` 增加忽略 `package-lock.json` 的误生成（或反之用 `!package-lock.json` 显式禁止），防止本地 `npm install` 再生双锁；
  4. 若方案 B 启用前端独立线，前端同理只留其 `pnpm-lock.yaml`。
- 本轮**禁止**删根 `package-lock.json`（纪律明确），此处仅计划。

### 3.3 分批升级顺序（四组同升同测）

背景漂移集中在 `react/next/vitest/eslint` 四组，须**同批次、同一 CI 流水线全绿**才推进，避免再分叉：

| 批次 | 内容 | 门槛（全绿才进下一批） | 关联风险 |
|---|---|---|---|
| **第 0 批**（前置） | SSOT 拍板（§3.1 A/B）、前端 Docker 修复或归档、§4 缺声明补齐决策、双锁删除批准 | CI 主线 `pnpm install --frozen-lockfile` + 根 `pnpm run build` | 不碰版本号，只立规矩 |
| **第 1 批** | `react`+`react-dom`+`@types/react(-dom)`+`react-is` → 根现行 ^19.3.1（前端对齐目标版本待定，以根为准） | `pnpm run type-check`、`test:run` 分片、`build` | 前端若保留，同步其清单到同版本（或归档后跳过） |
| **第 2 批** | `next`+`eslint-config-next`+`@next/bundle-analyzer`（同大版本） | `lint`（`eslint src`）、`build`、`build:check` 包体积 | Next 16 Turbopack/webpack 双路都要冒烟 |
| **第 3 批** | `vitest`+`@vitest/coverage-v8`+`@vitejs/plugin-react`+`vite`+`jsdom`（测试栈五件套同升） | `test:run` 全分片、`test:coverage` | 前端 vitest 现为 ^5 高于根 ^4；统一到根线后覆盖率门槛复核 |
| **第 4 批** | `eslint`（9→10 需先在前端试点）+ `eslint-plugin-storybook/react-hooks` | `lint` 无新增 error、`format:check` | eslint10 flat config 变更面大，必须单独一 PR |
| **第 5 批** | 真未使用 5 项删除（`hono`、`@hono/node-server`、`bull`、`redis`）+ `socket.io` dev→deps 位置修正 + 缺声明补齐（§4） | 完整构建 + websocket/rate-limit/mcp 冒烟、`pnpm audit` | 删 hono 家族前先确认 MCP 独立部署形态；位置修正须同步锁文件（另行小 PR） |
| **第 6 批** | 其余次要漂移（`nodemailer/exceljs/@types/node/lucide-react/recharts/msw` 等版本对齐） | 分组提交、逐组 CI | `exceljs 3→4` 属大版本，单独评审 |

每批纪律：单独分支、单独 PR、`pnpm install --frozen-lockfile` 后 CI 全绿才合并；禁止跨批混改；锁文件 diff 与 `package.json` diff 同 PR 呈现，便于审查。

## 4. 声明缺失核查（明确可安全修复？结论：本轮不直接改清单）

脚本初筛出“已用未声明”候选，经逐一实证后情况如下：

| 位置 | 包 | 实证 | 安装现状 | 处置 |
|---|---|---|---|---|
| 根 | `express@5.2.1` | `src/lib/rate-limiting-gateway/middleware/express.ts:9` 与 `api/management.ts:9` 为 `import type { Request... } from 'express'`（仅类型）；`src/lib/debug/examples.ts:225` 有 `import express from 'express'`（值引用） | 根 `node_modules` 有 express 5.2.1，但根清单**未声明**；来源是 `@modelcontextprotocol/sdk` 的传递依赖（其 package.json 含 `express: ^5.2.1`），pnpm 扁平化后“碰巧可用” | ⚠️ **幽灵依赖（phantom dependency）**：代码直接用却没声明，全靠 MCP SDK 传递。类型引用影响小，但值引用文件（debug/examples）若被真实构建链命中会直接 `Cannot find module`。**修复安全，但须与锁文件同改并重跑 CI**——根 Dockerfile 用 `--frozen-lockfile`，只改 `package.json` 不更新 `pnpm-lock.yaml` 会 CI 直接失败；本轮纪律又禁止“大改锁文件”，二者冲突。**处置：登记为 P0 缺陷，建议第 5 批单独 PR 修复（`package.json` 加 `"express": "^5.2.1"` 与根 dev 侧 `@types/express ^5.0.6` 对齐，并 `pnpm install` 重生成锁中 express importer 条目后 CI 复核）。本轮不改，避免留下一个“改了声明却锁不同步”的半坏状态。** |
| 根 | `lodash`、`axios`、`@mui/material`、`@auth0/auth0-react` 等 | 仅在 `src/lib/ai/code/__tests__/*` 中被扫描提及（多为字符串样例/被测代码文本） | 未声明、未装 | 非真实依赖，**忽略**（测试夹具字符串误报）。 |
| 根 | `async_hooks`/`perf_hooks`/`vm`/`module` | Node 内置模块 | — | 非 npm 依赖，忽略。 |
| 7zi-frontend | `ioredis`、`socket.io` | 见 §1.2：`redis-storage.ts:7`、`socket.ts:9`×2 真 import 且未声明、未装 | 前端 `node_modules` 无此二包；前端 `pnpm-lock.yaml` 中 `socket.io` 出现 12 次（经其它包传递）、`ioredis` 0 次 | 🟡 **真缺声明**：前端 Docker 构建本已断（§2.2），即使修复 Docker，此二文件也会 `Cannot find module`。**处置：随 §3.1 前端 A/B 决策一并处理**——若归档则无需补；若独立维护则补声明+重装。**本轮不改前端清单**（改了也无法验证构建，且与前端归档决策未定冲突）。 |
| 7zi-frontend | `immer` | `workflow-editor-store-v110.ts:14` `import type { Draft } from 'immer'`（仅类型） | 前端清单未声明，`pnpm-lock.yaml` 中 immer 出现 47 次（传递） | 类型级幽灵依赖，**风险低**：只影响 `typecheck`；建议在前端独立维护时补 `@types` 或声明 immer，本轮登记。 |
| 7zi-frontend | `@storybook/react` | `src/components/ui/stories/*.stories.tsx` 命中 | 前端未声明该子包（有 `@storybook/nextjs-vite` 等） | Storybook 故事文件引用，属 dev 侧残留；随前端归档/独立决策处理，本轮登记。 |

**本轮是否执行第 4 点修复：否。** 理由：根 `express` 修复必须与 `pnpm-lock.yaml` 同步（`--frozen-lockfile` 门槛），单独改 `package.json` 会留坏状态，且任务纪律禁止大改锁文件；前端两项修复的价值完全系于 §3.1 A/B 拍板，先定去留再补声明更稳妥。按纪律“条件不满足时只报告不硬改”是合规选择——此三项已在上表登记为可执行修复项（包名、版本建议、落点文件全齐），待第 0/5 批批准后即可落地，不需要再重新取证。

## 5. 给主代理的执行锚点（可直接转任务）

1. **请主人拍板 §3.1 前端去留（A 归档 / B 独立维护）**：这决定 §4 前端缺声明修不修、前端 Docker 修不修。
2. **批复双锁删除计划（§3.2）**：批复后另起留档分支删根 `package-lock.json`，本轮未动。
3. **第 5 批删除清单（§1.1 真未使用 5 项 + socket.io 位置修正 + express 幽灵依赖声明）**：逐项已给证据文件行号，可直接拆 PR；`hono` 家族删除前需确认 MCP 部署形态（独立进程 vs 内嵌）。
4. **第 1–4 批四组同升同测（§3.3）**：按表顺序开分支，禁止跨批混提。

## 6. 产物与复现方式

- 本报告：`reports/t956-dep-drift-and-usage-20261213.md`
- 自写扫描脚本（只读，Node ≥18 即可）：`scripts/maintenance/dep-usage-scan.mjs`（两入口引用判定）、`scripts/maintenance/dep-drift-table.mjs`（四份清单全量对照 + 缺声明初筛）
- 复现：仓库根执行 `node scripts/maintenance/dep-usage-scan.mjs` 与 `node scripts/maintenance/dep-drift-table.mjs`；depcheck 基线：`pnpm dlx depcheck --skip-missing .`（根与 `7zi-frontend/` 分别执行；`npx knip` 因根 overrides 与 `ws` 声明冲突报 `EOVERRIDE` 不可用，故未用 knip）
- 本轮 git 动作范围：仅新增上述两个脚本 + 本报告（及无其它改动）；未执行任何删依赖、删锁、版本升级；未 push。

---

*注：版本数字均为任务执行时点（2026-12-13）各 `package.json` 原文；漂移全表 149 行以脚本当日输出为准，本报告 §2.1 为节选摘录。*
