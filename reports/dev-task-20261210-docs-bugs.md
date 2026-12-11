# 文档更新建议 / 勘误报告 — dev-task-20261210 (子代理C, 只读扫描)

> 范围: `README.md` (2065行), `API.md` (根,188KB), `docs/`, `CONTRIBUTING.md`, `CHANGELOG.md`, 与实际目录/`package.json`/`.github/workflows`/脚本核对。未修改任何原文件, 未做 git 操作。
> 方法: 相对链接存在性检查、版本/端口/命令 grep、`find src/app/api -name route.ts` 计数、TODO 代码扫描。

## 摘要 (按优先级)

| # | 级别 | 问题 | 证据 |
|---|---|---|---|
| D1 | P0 | API.md 声称同步验证但严重过期: 版本/端点数与代码不符 | `API.md:7-9` vs 实际111路由 |
| D2 | P0 | 安全占位鉴权仍在文档中明示未修, 若已部署为真漏洞 | `API.md:7679`附近表 |
| D3 | P1 | 版本三处不一致: package 1.14.2 / README徽章+正文1.14.4 / API.md v1.14.0 | 见下 |
| D4 | P1 | 死链多处 (README/API/CHANGELOG/CONTRIBUTING) | 见下表 |
| D5 | P1 | README 1300行 `npm run storybook` 根目录无此脚本 (仅7zi-frontend有) | `README.md:1300-1301` vs root package.json |
| D6 | P2 | LICENSE 缺失但 README badge/CONTRIBUTING 声称 MIT | `ls LICENSE*` 无; `README.md:5`, `CONTRIBUTING.md:1412` |
| D7 | P2 | TODO与文档计数矛盾 (旧文档称4个, 当前代码52处TODO) + 生产功能未接线清单 | 见 §Bug线索 |
| D8 | P3 | 历史章节自相矛盾风险: README:37-39 自述文末历史口径可能不一致; 端口表基本正确但需防漂移 | `README.md:42`附近, `README.md:1880-1886` 已核对正确 |

## P0 D1 — API.md 过期 (最优先)

- 证据: `API.md:7` `Last Updated: 2026-10-21`, `API.md:8` `Version: v1.14.0`, `API.md:9`声称 `49 REST route files under src/app/api/`, 且称"已与代码同步验证"。
- 实际: `find src/app/api -name route.ts | wc -l` = **111** (`src/app/api/a2a/...` 等, 含 auth/audit/backup/rbac/rca/reports/search/vitals/websocket/workflow...); `package.json: version=1.14.2`; README端点总数又称170+ (`README.md:1940`) — 三口径互不一致。
- 建议: 以脚本自动生成端点清单 (遍历 `src/app/api/**/route.ts` 提取方法) 刷新 API.md 头部计数/版本/日期, 或删除"已同步验证"断言改为"手工维护, 以代码为准"; CI 加 `scripts/sync-api-docs.ts` 已存在于 `scripts/` — 核对它是否真被CI调用, 未调用则接入定时/发版检查。

## P0 D2 — 占位鉴权 (文档已自曝, 非文档bug而是安全bug线索)

- 证据: `API.md:7679` "源码中仍带 `// TODO: Implement proper JWT verification`", 表中 `/api/admin/rate-limit/rules/[id]`, `/statistics`, `/api/admin/security/blacklist` 为"任意非空token即放行, userId硬编码'admin'"。
- 实际路由存在: `src/app/api/admin/rate-limit/rules/[id]/route.ts`, `.../statistics/route.ts`, `src/app/api/admin/security/blacklist/route.ts`。
- 建议: **先核代码再改文档**: 若已修复则更新API.md该表状态; 若未修复, 按安全事件处理 (P0代码修复), 文档只留风险提示。另 `API.md:7604` webhook验签已生效但无HTTP路由 (`find src/app/api -ipath "*webhook*"`无命中, API.md自述) — 需确认线上接入层, 否则文档应标注"无端点"避免误调用。

## P1 D3 — 版本漂移

- `package.json` = `1.14.2`; `README.md:6` badge `version-1.14.4`, `README.md:139,141,945` v1.14.4; `README.md:1940`底部又 `版本: v1.14.2`, `README.md:2063` `v1.14.2 Released`; `API.md:8` `v1.14.0`。
- 建议: 发版脚本统一从package.json注入README badge与API头 (已有 `scripts/check-version.sh`/`scripts/version-utils.sh`, 核对是否覆盖md), 并在CI `version-check.yml` 增加md一致性断言。

## P1 D4 — 死链 (相对链接目标不存在)

| 文件:行 | 目标 |
|---|---|
| `README.md:592` | `docs/AGENT_REGISTRY.md` |
| `README.md:602` | `docs/A2A_PROTOCOL_V2.1.md` |
| `README.md:610` | `docs/V160_P0_IMPLEMENTATION_REPORT_20260331.md` |
| `README.md:618` | `docs/APM_INTEGRATION.md` |
| `README.md:735,754` | `REACT_COMPILER_OPTIONAL_IMPLEMENTATION.md` |
| `API.md:5903` | `./WEBSOCKET_V1.4.0_IMPLEMENTATION_REPORT.md` |
| `CHANGELOG.md:3249,3290,3291,3313,3340,3368` | 同上 AGENT_REGISTRY/A2A_V2.1/BUILD_PERFORMANCE 等 |
| `CHANGELOG.md:2664` | `/root/.openclaw/workspace/V110_...md` 绝对本地路径 (应改相对/删除) |
| `CONTRIBUTING.md:815` | `./ERROR_HANDLING_AUDIT.md`; `CONTRIBUTING.md:1412` `../LICENSE` (文件不存在, 且相对层级疑错) |

注: `README.md:22-34` 顶部导航 (docs/INDEX, DEPLOYMENT-GUIDE, ci-cd, openapi.yaml, monitoring/, prisma/, DEVELOPER_GUIDE...) 经查**均存在**, 该段可信。
建议: 批量修复=恢复文件或删链接改纯文本"(见git历史)"; 加markdown-link-check CI (仅查相对链接)。

## P1 D5 — 过期命令

- `README.md:1300-1301` 根目录 `npm run storybook / build-storybook`: 根 `package.json` 无此scripts (已核), 仅 `7zi-frontend/package.json` 有 `storybook/build-storybook`; 而 `README.md:1383` 又正确写 `cd 7zi-frontend && npm run storybook` — 同文矛盾。
- 建议: 1300行上下文改注子项目路径.
- 已核正确勿动: 端口 `localhost:3000` (`README.md:106`, `.env.production.example:41 PORT=3000`, `docker-compose.yml:21,25`, CI多处3000), WS 3002/WF 3001兜底 (`7zi-backend/websocket/lib/config.js:10`, `7zi-backend/workflow-service/src/index.js:35`, `workflow-engine/backend/server.js:17`), 与 `README.md:1880-1886` 表一致; `npm ci` 口径与 `.github/workflows/ci.yml` 一致。

## P2 D6 — LICENSE

`README.md:5` MIT badge + `CONTRIBUTING.md:1412` 声称MIT, 但仓库根无 `LICENSE*`。建议补LICENSE文件或改badge为"未声明"—需主人确认授权口径, 不可臆测。

## P2 D7 — Bug线索 (TODO扫描, 代码口径)

实测 `grep -rn '\bTODO\b' src 7zi-frontend/src --include='*.ts*' | wc -l` = **52**。旧文档 `docs/TECH-DEBT-ASSESSMENT.md:16,74` 称"仅4个TODO"、`docs/TODO-REFACTORING.md:74` 同 — 已过期, 建议标注历史或更新计数来源日期。

生产功能未接线 (优先级建议):
- **较高**: `src/lib/agents/core/index.ts:80` 通信模块TODO需要实现; `src/lib/auth/tenant/cross-tenant.ts:130` 发送邀请邮件TODO; `src/lib/websocket/collaboration-handlers.ts:656` 只清理问题(影响会话泄漏)。
- **7zi-frontend副本集中**: `src/app/api/data/import/route.ts:74,120` 导入未实现, `src/app/api/search/route.ts:84,167` 搜索/建议未实现, `src/components/rooms/RoomDetail.tsx:84,114,145`+`RoomPanel.tsx:128,147,169` "Replace with actual API call", `src/lib/offline/sync-manager.ts:410`, `src/app/pricing/page.tsx:278`/`register/page.tsx:176` 后端集成未接, `src/app/api/feedback/route.ts:201` 中间件链类型不兼容, `src/components/WorkflowVersionHistoryPage.tsx:88` 硬编码 `user@example.com //TODO:Get from auth` (审计错误风险), `src/lib/performance/alerting/channels.ts:35,113,159,169,223,264` 邮件/webhook/toast/声音/Telegram全TODO。
- 误报勿删: `src/lib/search/unified-search.ts:457`历史说明; `src/lib/ai/code/fix-suggester.ts:244,344,584` 生成代码模板内TODO。
- 建议: 上述若对应路由已上线(P1)需接真API或下线入口; 每条转issue加负责人, 禁批量删TODO。

## P3 D8 — 其他

- `README.md:179` "50+ TODO/FIXME遗留" 与实测52处TODO (+FIXME约0) 大体相符, 但表述应区分生产/测试/模板。
- `docs/DEPLOYMENT-GUIDE.md:671,690` 引用 `/opt/scripts/backup-7zi.sh` 为示例自创脚本 (`scripts/backup-db.sh` 才是仓库脚本), 易误以为现成文件; 建议注"需自建"或改引 `scripts/backup-db.sh`。
- 根目录md文件数百份 (ARCH/API_*_REPORT等历史报告平铺根目录), 建议在 docs/INDEX.md 标"历史归档"分区, 避免新手误读过期口径; 本次未逐份审历史报告。

## 已核对一致 (无需改)

- 顶部快速开始: Node22 (`.nvmrc=22`), npm ci主仓/pnpm仅7zi-frontend/Jest仅7zi-backend (`README.md:48-69` vs workflows/package.json 一致), `npm run dev/dev:turbo/dev:webpack/type-check/lint/test:run` 根scripts均存在。
- `scripts/translate-i18n.py`, `scripts/fix-ja-i18n.py`, `scripts/check-bundle-size.mjs`, `scripts/check-i18n-keys.mjs` (`README.md:50,800,1374,1387`) 均存在。
- 端口分配表 (`README.md:1880-1886`) 与代码常量一致。

## 建议修复顺序

1. (人工确认后) D2代码核查 → D1 API.md头部计数/版本自动刷新 → D3版本注入。
2. D4死链批量修 + link-check CI; D5 storybook路径; D6 LICENSE确认。
3. D7 TODO建账 (issue化), 旧计数文档加历史标注。
