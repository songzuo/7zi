# R191-C 文档与配置一致性复测

- 日期：2026-12-12
- 分支：main（复测基线 HEAD `db5fdc4816`）
- 范围：`README.md`、`docs/INDEX.md`、`package.json`（根/子）、`.env.example`（根/子）、`.nvmrc`、`.github/workflows/`、端口常量
- 方法：`git show HEAD:<file>` 与磁盘实测对照（避免把并行子代理未提交改动误判为基线事实）；`node scripts/gen-docs-index.mjs --check`；脚本/端口/环境变量集合比对。

## 结论摘要

基线（HEAD）下文档与配置总体一致，未发现根 `package.json` 脚本缺失、端口写错、版本漂移等硬伤。
复测时工作区另有并行子代理未提交改动（`README.md`、`docs/INDEX.md`、`package.json`、`7zi-backend/workflow-service/.env.example` 等 11 文件 + 未跟踪文件），
其中已出现 2 处与本轮实测矛盾的改动，本轮**不回写、不覆盖**，仅登记（见 §2），留待其作者/主代理收口时核正。

## 1. 一致项（HEAD 基线，已核实）

| 项 | 核实方式 | 结果 |
|---|---|---|
| 版本号 | 根 `package.json` = `1.14.4`；README 徽章、INDEX、CHANGELOG 口径一致声明以其为唯一事实源 | ✅ 一致，未 bump |
| Node 版本 | `.nvmrc`=22；README 技术栈表/环境表写 22.x；CI 多数 `node-version: ${{ env.NODE_VERSION }}`、`preview.yml` 写死 `'22'` | ✅ 一致（口径双写方式不同，值同） |
| 根 scripts | README 中 `npm run X` 引用集合 vs 根 `package.json`（49 脚本）：表面缺失 6 个 | ✅ 均为已声明的子目录上下文，非缺失（见下） |
| `storybook`/`build-storybook` | `7zi-frontend/package.json` 确有两脚本，README:135/1603 处均在 `cd 7zi-frontend && pnpm run …` 上下文 | ✅ |
| `test:websocket`/`test:workflow`/`start:websocket`/`start:workflow` | `7zi-backend/package.json` 四脚本齐全；README 对应段落均注明「在 7zi-backend/ 目录内执行（根 package.json 无这些脚本）」 | ✅ |
| 服务端口 | WS `DEFAULT_PORT=3002`（`7zi-backend/websocket/lib/config.js`）、workflow 默认 3001（`src/index.js`）、两 Docker `EXPOSE`+healthcheck 同值、脚本启动 3010/3011；README 端口表与 `.env.example`（`PORT=3001/3002`）一致 | ✅ |
| 主站端口 | 根 dev/start 无端口参数，Next 默认 3000；README/NEXT_PUBLIC 示例均 `localhost:3000` | ✅ |
| `.env.example`（workflow-service） | HEAD 版含 `PORT/NODE_ENV/CORS_ORIGIN/MAX_PARALLEL_TASKS/CHECKPOINT_INTERVAL/DEFAULT_TIMEOUT`，与代码默认一致 | ✅（`SERVICE_API_KEY` 缺口见 §2-D3） |
| 文档索引 | `node scripts/gen-docs-index.mjs --check` 通过（自动区块与磁盘一致） | ✅ |
| 关键配置路径 | README 引用的 `playwright*.config.ts`、`vitest.config.*`、`eslint.config.mjs`、`next.config.ts` 及 `scripts/{gen-docs-index,check-bundle-size,strip-standalone-env,check-image-loading}.mjs` 均存在 | ✅ |

## 2. 不一致 / 待核清单

### D1 工作区未提交：workflows 计数 9 ↔ 10 自相矛盾（并行改动，非 HEAD）
- HEAD `README.md:2065`：「共 9 个 workflow 配置」——实测 `ls .github/workflows/*.yml | wc -l` = **9** ✅ 与 HEAD 一致。
- 工作区未提交改动把 README 改为「10 个」（自称 R190-C 复测），但 INDEX 同批未提交改动又登记「实测为 9 个，两者口径不一致」。
- 判定：以磁盘为准 = **9**。README 的「10」在当前工作区无依据，疑含未提交删除或计数时点差异。
- 处置：**本轮不改**（该文件有他人未提交改动，避免冲突）；建议主代理收口时把 README 回正为 9，或落实第 10 个文件后再改数字。

### D2 工作区未提交：`engines.node` >=18 → >=22（并行改动，非 HEAD）
- HEAD 根 `package.json` 为 `>=18.0.0`，工作区未提交改为 `>=22.0.0`；与 `.nvmrc=22`、README「Node 22.x」方向一致（属合理收紧），但尚未提交、且未见对子包 engines 的同步核查。
- 处置：不覆盖、不代提交；建议其作者提交时同步核查各子 `package.json` engines 与 CI `NODE_VERSION` 是否同口径。

### D3 `.env.example`（workflow-service）缺鉴权变量（HEAD 基线真实缺口）
- HEAD 版只有注释 `# API_KEY=your_api_key_here`（已注释、且变量名与代码 `SERVICE_API_KEY` 不一致）。
- 代码侧（已提交 `12537dd599` R189-B）：`SERVICE_API_KEY` 未设时生产 503、开发 401；`ALLOWED_ORIGIN` 为 `CORS_ORIGIN` 未设时的回退别名。
- 工作区未提交改动已把该示例补正（`SERVICE_API_KEY=` + `ALLOWED_ORIGIN=`）。
- 处置：登记为「已被并行改动修复，待其提交」；本轮不重复编辑同文件。

### D4 根 `.env.example` 环境变量覆盖面（建议项，未改）
- 代码 `process.env.*` 引用远多于根 `.env.example` 的 51 个键（例：`CORS_ORIGINS`、`CSRF_SECRET`、`AUDIT_LOG_*`、`EMAIL_*` 等均不在示例中）；示例另有 15 个键当前 `src/` 无直接引用（多为子系统/历史口径，如 Redis TLS 系列）。
- 判定：示例定位为「快速开始最小集」而非全量清单，README 快速开始亦以可选内存降级口径描述 Redis，故不构成硬不一致；但长期看建议在示例头部声明「非全量清单，完整变量见代码/`docs`」以免误解。
- 处置：仅建议，未改（低价值且易与并行改动冲突）。

### D5 `DATABASE_URL` 与 `DATABASE_PATH` 注释口径（建议项，未改）
- 根 `.env.example`：`DATABASE_URL="file:./dev.db"`（相对 Prisma 目录）与 `DATABASE_PATH=/tmp/7zi-database.sqlite` 并存，注释称「与 DATABASE_URL 的 file: 目标保持一致」，但两者实际指向不同路径。
- 处置：仅登记；该项涉及运行时实际选路，需读 Prisma/better-sqlite3 加载代码确认后再改，超出本轮低风险文档修复范围。

## 3. 本轮修复

- **无直接代码/配置修改**。理由：本轮可修复项（D1/D2/D3）全部落在并行子代理未提交改动的文件上，直接编辑将与在制品冲突，违反「未提交改动不丢弃/不覆盖」铁律；其余项（D4/D5）为建议级，需进一步核查后另行处理。
- 唯一产出：本报告 `docs/reports/R191-C-docs-config.md`。

## 4. 给主代理的收口建议

1. 收口并行改动时核正 D1：workflows 计数以 `ls .github/workflows/*.yml | wc -l` 当时实测为准（本轮 = 9）。
2. D2 提交时补查子包 engines 一致性。
3. D3 随 workflow-service 改动一并提交即可，无需二次修复。
4. D5 另派小任务读加载代码确认 `DATABASE_PATH` 是否真被运行时使用，再决定删注释、改注释或改示例值。
