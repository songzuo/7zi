# T1727 文档一致性核查与修正（2026-12-13）

> 范围：根目录 `README.md`、`docs/INDEX.md` 与实际仓库结构、`package.json` 脚本的一致性。
> 方法：脚本清点（根/前端/后端 `package.json` scripts、依赖版本、目录与文件存在性）、Markdown 本地链接扫描（62 / 243 条）、`node scripts/gen-docs-index.mjs --check`。
> 铁律遵守：未提交 git（无 commit/push）；未修改 `AGENTS.md`、`src/app/api/v2/permissions/**`、`src/app/globals.css` 及任何未跟踪 `__tests__` / T985/T988 文件；仅做低风险文档修正，未重写整篇、未删除大段内容（文末重复页脚残片除外，见下）。

## 1. 核查项清单

| # | 核查项 | 文件/位置 | 方法 | 结论 |
|---|--------|-----------|------|------|
| 1 | 版本口径 `1.14.4` | README 徽章/版本历史、INDEX 头、根 `package.json` `version` | 三方比对 | ✅ 一致（根 `1.14.4`，`packageManager pnpm@10.32.1`，engines `>=22.0.0`） |
| 2 | Node / pnpm / 锁文件 | README 环境要求、锁文件小节 | `.nvmrc`、根目录锁文件、三处 `package.json` | ✅ 一致（`.nvmrc=22`；根仅 `pnpm-lock.yaml`，无根 `package-lock.json`；前端/后端各有 `pnpm-lock.yaml`，后端另有历史 `package-lock.json` 与 README 表述一致） |
| 3 | 根脚本命令真实存在 | README 常用命令表、快速开始、复现命令 | 提取 `pnpm run`/`npm run` 引用与根 scripts 求交 | ✅ 全部存在（见 §1.1）；无虚假命令 |
| 4 | 子项目脚本上下文 | README `7zi-frontend/` / `7zi-backend/` 小节 | 比对前端/后端 `package.json` scripts | ✅ 一致（`storybook`/`build-storybook` 仅前端、`test:websocket`/`start:websocket` 等仅后端，README 均注明子目录上下文） |
| 5 | 本地 Markdown 链接 | README、INDEX 全部相对链接 | 路径存在性扫描（剥锚点/标题） | ✅ 零失效（README 62 条、INDEX 243 条本地链接均存在） |
| 6 | 文档导航目标文件 | README 文档导航表 16 项 | 逐项 `exists` | ✅ 全部存在（`ARCHITECTURE_QUICK_REF.md`、`docs/DEPLOYMENT*.md`、`docs/ci-cd.md`、`docs/api/openapi.yaml`、`monitoring/README.md`、`prisma/README.md`、`docs/QUALITY-GATES.md` 等） |
| 7 | 仓库结构目录 | README 结构树、`src/`/`tests/`/`e2e/`/`prisma/`/`monitoring/`/`scripts/` | `exists` | ✅ 全部存在 |
| 8 | 后端入口与启动脚本 | README 后端服务小节 | 文件存在性 | ✅ `websocket-server.js`、`workflow-engine/server.js`、`bin/start-*.sh` 均在仓 |
| 9 | Prisma 文件与迁移 | README `prisma/` 小节 | 文件/目录存在性 | ✅ `schema.prisma`/`seed.ts`/`seed.sql`/`verify-t605.cjs` 及迁移目录均在；「未安装 prisma」表述与依赖现状一致（根/前端依赖无 `prisma`/`@prisma/client`） |
| 10 | Docker / 部署文件 | README 部署章节 | 文件存在性 | ✅ `Dockerfile`、`docker-compose.yml`、`.dev/.staging/.zero-downtime`、`7zi-frontend/docker-compose.prod.yml`、`monitoring/docker-compose.yml`、`deploy.sh`、`ecosystem.config.production.js`、`vercel.json` 均在 |
| 11 | 监控文件 | README 监控接入 | 文件存在性 | ✅ Prometheus 配置、规则文件与三块 Grafana 看板均在 |
| 12 | 脚本文件引用 | README 验证/维护命令 | 文件存在性 | ✅ `gen-docs-index.mjs`、`check-bundle-size.mjs`、`check-i18n-keys.mjs`、`translate-i18n.py`、`fix-ja-i18n.py`、`strip-standalone-env.mjs`、`check-image-loading.mjs`、`performance-benchmark.ts` 均在 |
| 13 | 技术栈版本（前端/测试） | README 技术栈表 vs 根/前端依赖 | 逐包比对 | ✅ 一致（Next `^16.5.1`、React `^19.3.1`、TS `^5.9.3`、Vitest 主仓 `^4.1.12`/前端 `^5.0.5`、Playwright `^1.65.2`、Storybook `^10.6.2`、prom-client `^15.1.3` 等与声明相符） |
| 14 | 技术栈版本（后端 Bull/Redis） | README 后端技术表 | 依赖比对 + 源码核查 | ❌ 不一致 → 已修正（见 §2 第 3 项） |
| 15 | v1.12.2 已删路径注记 | README v1.12.2 小节「已删除/合并」清单 | 存在性反查 | ✅ 8 个已删路径均不存在，与注记一致；清单内现存路径（`advanced-search.ts`、`automation-engine.ts` 等）均在 |
| 16 | 工作流数 9 | README 后端 CI 小节、INDEX R186–R195 小节 | `ls .github/workflows/*.yml` | ✅ 实测 9 个 `.yml`，与文档一致 |
| 17 | API 端点数 `170+` | README API 小节 | 路由文件 + handler 导出计数 | ⚠️ 口径未注明 → 待确认（见 §3 第 2 项；根 `route.ts` 129 文件、导出 handler 约 221、前端路由 58 文件） |
| 18 | INDEX 自动区块漂移 | `node scripts/gen-docs-index.mjs --check` | 实跑 | ⚠️ 漂移（exit 1）→ 本轮未回写（见 §3 第 3 项，涉他方未跟踪文件，避开） |
| 19 | INDEX 手工计数/审查日期 | INDEX 第 441 行「1046 篇」、文末「最后审查」 | 与自动区块统计比对 | ❌ 过期 → 已修正（见 §2 第 5–6 项） |
| 20 | README 文末页脚 | README 尾部 | 尾部逐行核查 | ❌ 重复残片 → 已修正（见 §2 第 4 项） |
| 21 | 核查日期注记 | README 快速开始/技术栈两处「2026-12 核对」 | 日期精度 | ⚠️ 已补精确日期（见 §2 第 1–2 项） |
| 22 | 根 scripts 未登入常用命令表 | 根 `package.json` 54 个 scripts vs README 表 | 集合差集 | ℹ️ 不刊登 ≠ 不一致（README 以 `:ui/:debug/:report` 变体概括，确有原文）；仅 `ci:gate:*`、`prebuild:check-deps`、`typecheck` 别名等未单列，不判为失效，见 §3 第 4 项 |

### 1.1 根脚本核对明细（README 引用 ∩ 根 scripts）

README 中引用的根脚本（27 个）全部在根 `package.json` 中存在：
`benchmark`、`build`、`build:analyze`、`build:check`、`check:deps`、`dep:check`、
`dep:check:graph`、`dev`、`dev:turbo`、`dev:webpack`、`format`、`format:check`、
`lint`、`lint:fix`、`start`、`test`、`test:all`、`test:api`、`test:coverage`、
`test:e2e`、`test:e2e:new`、`test:e2e:ui`、`test:run`、`test:v191`、
`type-check`、`type-check:test`（另 `test:e2e:new`/`test:v191` 的 `:ui/:debug/:report`、
`:workflow/:task/:stress` 变体与 `build:analyze` 的 `:turbo/:webpack/:check` 变体
均在根 scripts 中存在，README 以概括写法提及）。

仅子项目存在、README 已正确标注子目录上下文的脚本：
前端 `storybook`/`build-storybook`；后端 `test:websocket`/`test:workflow`/`start:websocket`/`start:workflow`。

## 2. 已修正项（6 处，全部低风险，已验 diff）

| # | 文件 | 修正要点 | 依据 |
|---|------|----------|------|
| 1 | `README.md` 快速开始引言 | 「2026-12 核对」→「2026-12-13 核对，T1727」 | 本轮核查日期落盘 |
| 2 | `README.md` 技术栈引言 | 「2026-12 核对」→「2026-12-13 核对，T1727」 | 同上 |
| 3 | `README.md` 后端技术表 Bull/Redis 两行 | Bull `^4.16.5` → 「未安装依赖（仅 `bull-stub.ts` 存根）」；Redis `^4.7.1` → 「无 `redis` 依赖，仅 ioredis `^5.11.1`」 | 根/前端/后端/双服务四处 `package.json` 均无 `bull`、`redis` 依赖；队列仅 `src/lib/export/queue/bull-stub.ts` 存根；Redis 客户端为 `ioredis`（`src/lib/redis/client.ts`） |
| 4 | `README.md` 文末 | 删除第二份重复页脚残片（无链接前缀的 `tar on GitHub]...` 起共 9 行重复署名块），保留首个完整页脚 | 尾部逐行核查：第一份页脚完整闭合 `</div>` 后紧跟截断残片，与 2026-12-12 巡检「已删重复页脚」记录矛盾，判定为回潮/残片；仅删重复块，不动正文 |
| 5 | `docs/INDEX.md` 第 441 行手工计数 | 「1046 篇」→「1050 篇（2026-12-13 核对，T1727）」 | 自动区块统计为 1050；1046 已过期 4 篇 |
| 6 | `docs/INDEX.md` 文末文档维护 | 「最后审查：2026-12-12」→「2026-12-13（T1727 文档一致性核查）」 | 本轮核查落盘；头部「最后更新/审查日期」已是 2026-12-13，无需动 |

> 注：`docs/INDEX.md` 自动区块（1048→1050 那次刷新）系并行 worker 提交 `0e12f97e13`（15:45 巡检）所致，非本轮所改；本轮对自动区块零改动（`git diff` 已确认仅上述 2 行手工修正）。

## 3. 待确认项（4 项，未臆测、未改）

1. **API 端点总数口径（`170+`）**：README 两处称「170+ 端点」。实测根项目 `src/app/api/**/route.ts` 129 个文件、导出 HTTP handler 约 221 个，另有前端 58 个路由文件。`170+` 究竟按「路由文件数」「handler 数」还是「含前端合计」口径无法从文档反推——数字本身两种口径下都不算错，但口径未注明易误读。建议主人裁定口径后由文档维护者一次性注明（例：「根项目 129 个路由文件 / 约 221 个 handler」），本轮不改数字。
2. **README 脚本表未单列项**：根 `package.json` 的 `ci:gate:gen`、`ci:gate:check`、`prebuild:check-deps`、`test:e2e:chromium`、`typecheck`（`type-check` 别名）未在常用命令表单列。不判失效（命令真实存在、README 已部分以变体概括），是否补列由维护者定夺，本轮不动表格结构。
3. **INDEX 自动区块漂移（`--check` exit 1）**：自动区块记「2 个未跟踪」，当前磁盘仅剩 1 个未跟踪文档文件（`docs/reports/T988-permissions-roles-api-tests-20261213.md`，属避开范围的他方在制品）；另执行 `--write` 会把该在制品的计数变化写进共享 INDEX，并使后续 `--check` 结果随其跟踪状态反复漂移。本轮已试跑回写后**还原**（`cp` 备份回滚），最终未改自动区块。建议：待 T988 入库（或其跟踪状态确定）后，由主代理统一跑一次 `--write` 收口，本轮只登记不回写。
4. **后端子服务版本未在 README 登记**：`7zi-backend/package.json` 为 `1.14.1`（根/前端为 `1.14.4`），README 未提及该子项目版本——不构成不一致（README 版本口径唯一事实源为根 `package.json`，已声明），仅登记供知悉，是否在 README 补一句子项目版本说明由维护者定夺。

## 4. 未改动确认

- `AGENTS.md`：零改动（`git diff --stat` 不含该文件；工作区中其改动为他方在制品）。
- 代码/脚本/配置：零改动；仅 `README.md`、`docs/INDEX.md` 两份文档手工行 + 本报告新建。
- 历史版本章节（v1.3.0–v1.14.3 快照叙述）：按 README 自述「以快速开始节为准」口径未回写，如各轮次数据快照保留原样。
- 未执行 commit / push / reset / clean / force push。
