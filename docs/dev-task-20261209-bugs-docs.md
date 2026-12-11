# Bug 扫描 + 文档核对报告（子代理C，只读）

- 日期：2026-12-09（Asia/Shanghai）
- 工作目录：`/root/.openclaw/workspace`
- 范围：只读 grep/抽查；未修改任何已有文件，未跑测试/构建，未执行 git 写操作。
- 方法说明：全仓含重复副本（`vendor/szspd-ecommerce/` 与根 `src/` 大量镜像、`7zi-frontend/` 与根同名应用、`botmem/`、`html/assets/*.js` 构建产物），总量会虚高。下文区分「全仓总量」与「主仓 `src/` 生产代码（排除 `*.test.*`/`__tests__`）」。
- 计数命令示例：`rg -n '<pattern>' -g '*.ts' -g '*.tsx' -g '*.js' -g '*.jsx' .`，排除 `node_modules/.next/.git`；空 catch 另用 `rg -n -U 'catch[^\{]*\{\s*\}'`。

## 0. 分级摘要

| 级别 | 事项 |
|---|---|
| P0 | 未发现可直接证实的 P0 代码缺陷。文档侧 `7zi-backend` 启动入口缺失（README 已自述）若被当可用命令执行会立刻失败——见 D-06，按 P0 文档误导计、代码本身 README 已注明。 |
| P1 | 生产路径空 catch 吞错：`src/app/api/multimodal/audio/route.ts` 9 处；`vendor/.../shop/orders/route.ts:206,256`、`internal/wholesale/route.ts:196`、`wholesale/auth/route.ts:19`、`shop/webhook/route.ts:137`（`.catch(()=>{})` 吞结算落库失败）；浮动 Promise 无 reject 处理：`src/lib/db/query-cache-layer.ts:681`、`src/lib/monitoring/use-performance.tsx:66`、`src/lib/websocket/collaboration-handlers.ts:139`（需逐个复核是否上层兜底）；文档死链 15 处（README 5 + docs/INDEX 10）+ `bin/start-*.sh` 路径作用域误导。 |
| P2 | TODO 生产代码多处未实现（搜索/导入/支付/邮件等，见 B-02）；`any` 生产代码极少但测试与 `probe` 热点高（全仓 3303 处/599 文件，主仓 src 生产仅约 2 处真实 `any`）；`@ts-expect-error` legacy 集中在 `src/lib/websocket/**`；`console.log` 生产 src 513 行；`throw new Error` 泛化 596 处（全仓）影响错误分类。 |

---

## 1. Bug 模式扫描（证据：文件:行号）

### B-01 空 catch / 静默吞错

全仓（`rg 'catch\s*(\([^)]*\))?\s*\{\s*\}'`，ts/tsx/js/jsx/mjs）：**45 文件 / 113 处**（含 `html/assets/index-*.js` 构建产物 15 处、`vendor/` 镜像，不计入风险）。

主仓 `src/` 合计 **16 处**，其中生产代码 10 处、其余在测试/mock：

生产代码（重点）：
- `src/app/api/multimodal/audio/route.ts:319,399,418,442,464,480,501,606,632` — 9 处 `catch (_err) {}`。抽查 315-320 行：外层已 `logger.error` 后内层再以空 catch 吞掉 logger 本身失败（尚可理解），399 行附近为音频校验失败后返回，空 catch 使校验异常无日志。【P1】
- `src/lib/mcp/streaming.ts:324` 附近注释自述「外层的 catch{} 又把它静默吞了 → 客户端永远收不到 close 事件」（该处本身需复核，非空 catch 本体）。【P1 复核】
- `workflow-engine/frontend/src/App.tsx:696` — `JSON.parse` 失败空 catch，输入框静默无效（有意容错但无提示）。【P2】
- `7zi-frontend/src/components/performance/SmartPrefetch.tsx:225` — `.catch(() => {})`。【P2】

vendor 镜像生产代码（若 vendor 为独立部署应用则同为 P1）：
- `vendor/szspd-ecommerce/src/app/api/shop/orders/route.ts:206`（auth 解析空 catch→落到 401）、`:256`（CJ 状态刷新空 catch→返回旧状态）
- `vendor/szspd-ecommerce/src/app/api/internal/wholesale/route.ts:196`、`.../wholesale/auth/route.ts:19`
- `vendor/szspd-ecommerce/src/app/api/shop/webhook/route.ts:137` — `updateSettlementLeg(...).catch(() => {})` 结算腿落库失败被吞【P1】
- `vendor/szspd-ecommerce/scripts/cj-catalog.mjs` 7 处、`cj-detail-warm.mjs` 4 处、`cj-sync.mjs` 3 处（脚本类）

合理空 catch（不计风险，仅统计）：大量 `.catch(() => ({}))` 解析响应体（如 `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts:25`）、测试清理 `fs.unlink(...).catch(()=>{})`、`e2e/v191-api-stress.spec.ts:243-244` 关闭 page/context。

### B-02 TODO / FIXME / BUG / HACK / XXX

- `TODO`：**57 文件 / 95 处**（全仓）。`FIXME`：0。`HACK`：0。`XXX`：4 处均为注释示例符（`vendor/.../cj/sync/route.ts:9`、`cj/detail/route.ts:2`、`cj/stock/route.ts:2`、`shop/orders/route.ts:187`），非缺陷标记。
- `BUG` 字面：20 处多为枚举/测试名（`FeedbackType.BUG`、`src/lib/auth/__tests__/middleware-rbac-coverage.test.ts:185` 的 `BUG-1 REGRESSION`、`tenant-middleware-coverage.test.ts:257` 的 `BUG-2 REGRESSION`），无未标记的已知 bug 列表。

主仓 `src/` 生产 TODO（排除测试）：
- `src/components/dashboard/AgentStatusPanel.tsx:397` 显示下拉菜单未实现
- `src/components/workflow/WorkflowEditorEnhanced.tsx:299` 配置对话框未实现、`:401` 模板导入未实现（且同文件 `:298,:402` 以 `console.log` 代替）
- `src/lib/auth/tenant/cross-tenant.ts:130` 发送邀请邮件未实现
- `src/lib/agents/core/index.ts:80` 通信模块 TODO 需要实现
- `src/lib/performance-optimization.ts:125` PurgeCSS 清理未做
- `src/lib/ai/code/fix-suggester.ts:244` cleanup 未移除监听、`:344` 无 break 防无限循环（字符串模板内，疑似建议代码生成文本）
- `src/lib/websocket/collaboration-handlers.ts:649` 仅优化项
- `src/lib/search/unified-search.ts:457` 为已修复说明（非待办）

副本 `7zi-frontend/` 生产 TODO 更集中（功能未接线）：`src/components/rooms/RoomDetail.tsx:84,114,145`、`RoomPanel.tsx:128,147,169`「Replace with actual API call」；`src/app/api/data/import/route.ts:74,120` 实际导入逻辑未实现；`src/app/api/search/route.ts:84,167` 执行搜索/搜索建议未实现；`src/app/api/feedback/route.ts:201` 中间件链类型不兼容；`src/lib/offline/sync-manager.ts:410` 实际 API 端点未定；`src/app/pricing/page.tsx:278`、`register/page.tsx:176` 后端集成未接。【P2，search/import 若已上线为 P1】

测试类 TODO：`tests/integration/monitoring/realtime-dashboard.test.ts:74,167,264` 自述 Socket.io 单例跨测试污染、指标/告警测试已坏（被 TODO 绕过）；`tests/api-integration/generated/test-stubs.ts:37,42,47,194,199` 生成桩未实现。【P2】

### B-03 `any` 滥用热点

- 全仓 `rg ':\s*any\b|as any\b|<any>|any\[\]'`（ts/tsx）：**599 文件 / 3303 处**，其中绝大多数在测试代码与 `vendor/` 镜像。
- 热点头文件（全仓）：`workflow-engine/v111/tests/memory-leak/memory-leak-fix.test.ts` 54、`7zi-frontend/e2e/websocket.spec.ts` 54、`tests/e2e/websocket-rooms.spec.ts` 44、`src/lib/monitoring/websocket-monitor.test.ts` 41、`src/lib/plugins/__tests__/builtin-plugins-t558.test.ts` 39、`src/components/__tests__/NetworkErrorBoundary.test.tsx` 33。
- 生产代码（主仓 `src/` 非测试）：真实 `any` 仅约 2 处——`src/lib/cache/distributed/RedisClusterClient.ts:505` `Promise<any>`；`src/lib/plugins/__probe__/probe.ts:6` `(s as any)`、`:24` `catch (e: any)`（探针目录）。其余命中为注释中单词 "any"（误报，如 `src/lib/permissions/rbac.ts:257`）。

结论：生产 `any` 不是主要风险；测试的 3303 处使类型回归保护打折。【P2】

附：抑制手段统计 `eslint-disable.*any|@ts-ignore|@ts-nocheck|@ts-expect-error`：**200 文件上限截断 / 384 处**（含测试；`rg -c` 在 200 文件处截断，为下限）。生产集中点：`src/lib/websocket/collab-doc-sync.ts:140,166,253,280`、`collab-types.ts:127-139`（7 处）、`server.ts:129-135`、`index.ts:94,133`、`collaboration-manager.ts:227,242`、`compression/*.ts` 多处，注释均为 "legacy type issue migrated from file-level @ts-nocheck"；`src/lib/plugins/PluginSDK.ts:196,198,239`。【P2，建议单列 websocket 类型治理】

### B-04 未处理 Promise（启发式，非类型检查器结论）

基数：全仓 `.then(` **148 文件 / 338 处**；`.catch(` 未逐一统计。多数 `import().then()` 为 React.lazy 工厂（合法，如 `src/components/LazyComponents.tsx:52-341` 共 17 处、`7zi-frontend/src/shared/components/DynamicIcon.tsx:9-15`），不计风险。`void fn()` 共 30 文件/64 处为显式标记浮动（多在测试/事件处理器）。

需复核的浮动链（无同链 `.catch`，且不在 `return/await` 上下文，抽查确认）：
- `src/lib/db/query-cache-layer.ts:681` — `this.cleanExpired().then(...)` 在定时器回调中，无 catch【P1】
- `src/lib/monitoring/use-performance.tsx:66` — `performanceCollector.init().then(() => setIsInitialized(true))` 无 catch【P1】
- `src/lib/websocket/collaboration-handlers.ts:139` — `collabManager.leaveCollaboration(...).then(...)` 无 catch【P1】
- `src/lib/offline/sync-manager.ts:472` `.then(status => ...)`、`src/lib/offline/useOfflineSync.ts:130,138` `.then(setCount)`、`src/lib/monitoring/performance-metrics.ts:195`、`src/lib/monitoring/web-vitals.ts:373` — 同模式待逐个确认为行尾是否另有 `.catch`【P2】

反例（已正确处理，不计）：`src/contexts/PermissionContext.tsx:178-189` 链尾有 `.catch` 置错；`src/workflows/nodes/ParallelNode.ts:434` 的 `p.then` 结果经 `Promise.all` + try/catch 消费。

注：本次未运行 `eslint --no-floating-promises`（typescript-eslint 规则），以上为 grep 启发式，需以 lint 规则复核后定级。

### B-05 其它模式（仅统计）

- `throw new Error(`：全仓触及 200 文件上限 / **596 处**（下限）。泛化抛错使上层无法按类型分流，`workflow-engine/v111/src/engine/executors/index.ts:18` 等为热点。【P2】
- `console.log(`：全仓 2329 处（大量在 `scripts/`）；主仓 `src/` 生产 513 行（如 `src/components/dashboard/QuickActions.tsx:129-190` 以 console.log 冒充点击处理，与 B-02 同源）。【P2】
- `console.error(`：439 处。【P2 观察】
- `process.exit(`：74 文件 / 161 处，多在 `scripts/` 与 CLI（`src/tools/agent-cli.ts` 12 处），库代码中未见异常集中。【P2 观察】

---

## 2. 文档核对（README.md / docs/INDEX.md vs package.json scripts 与路径）

核对对象：根 `package.json`（name=`7zi-frontend`, v1.14.2，scripts 共 49 个：dev/build/lint/type-check/format/test*/test:e2e*/test:v191*/benchmark/dep:check/check:deps 等）；子项目 `7zi-frontend/package.json`、`7zi-backend/package.json`（scripts: start/start:websocket/start:workflow/dev*/test/test:websocket/test:workflow/lint）。

### D-01 命令作用域：`storybook` / `build-storybook` —— 作用域已写清，OK
- `README.md:1300-1301`「`cd 7zi-frontend` 后 `npm run storybook`/`build-storybook`」；`:1383` 同样写 `cd 7zi-frontend && npm run storybook`。
- 根 `package.json` 无此两脚本（命中 MISSING root），但 `7zi-frontend/package.json` 有 `storybook`、`build-storybook`。**一致**，前提是读者在子目录执行。仅提示：两处命令用 `npm run` 而该子项目 README 自述须用 pnpm（见 D-04），命令本身可运行。

### D-02 命令作用域：`test:websocket` / `test:workflow` / `start:websocket` / `start:workflow`
- `README.md:1318-1319,1716,1719` 与 `:1864,1868`；上下文 `:1313-1322` 及 `:1855-1872` 均在 `cd 7zi-backend` 代码块内。根 scripts 无此四项，但 `7zi-backend/package.json` 四项齐全。**一致**。
- `docs/INDEX.md`：全文无 `npm run` 命令（`grep -n 'npm' docs/INDEX.md` 为空），无命令不一致。

### D-03 bin 脚本路径误导【P1 文档】
- `README.md:1862,1866,1870` 写 `./bin/start-all.sh`、`./bin/start-websocket.sh`、`./bin/start-workflow.sh`，上下文代码块标题为 `cd 7zi-backend`（:1855），实际文件在 `7zi-backend/bin/start-{all,websocket,workflow}.sh`（已确认存在）。若读者在仓库根执行 `./bin/...` 会失败（根目录无 `bin/`）。建议文档写明相对根为 `7zi-backend/bin/...`。

### D-04 包管理器表述矛盾【P2 文档】
- `README.md:48,65-66,79,117` 主仓用 `npm ci/install`；`:121,1299` 称 `7zi-frontend/` 必须用 pnpm 且「`npm install` 会与 pnpm 锁文件冲突」，但同块 `:1300-1304` 又给出 `npm run storybook/test/lint`（在子目录、无 install 步骤时不冲突）。表述可执行但易误读，建议注明子项目装依赖用 pnpm、跑容器内已装依赖时 npm run 亦可。

### D-05 README / INDEX 死链（共 15 处）【P1 文档】
本地 Markdown 链接存在性检查：README 本地链接 35 处（30 存在，5 缺失）；docs/INDEX 本地链接 156 处（146 存在，10 缺失）。缺失清单：

| 文档位置 | 缺失目标 |
|---|---|
| README.md:735,754 | `REACT_COMPILER_OPTIONAL_IMPLEMENTATION.md` |
| README.md:602 | `docs/A2A_PROTOCOL_V2.1.md` |
| README.md:592 | `docs/AGENT_REGISTRY.md` |
| README.md:618 | `docs/APM_INTEGRATION.md` |
| README.md:610 | `docs/V160_P0_IMPLEMENTATION_REPORT_20260331.md` |
| docs/INDEX.md:277 | `../SCRIPTS.md` |
| docs/INDEX.md:181 | `../TEST_ANALYSIS_REPORT.md` |
| docs/INDEX.md:182 | `../TEST_COVERAGE_REPORT.md` |
| docs/INDEX.md:232 | `../UI_IMPROVEMENT_PROPOSAL.md` |
| docs/INDEX.md:42 | `../V110_CODE_GENERATION_IMPLEMENTATION_REPORT.md` |
| docs/INDEX.md:45 | `../v120_ROADMAP.md` |
| docs/INDEX.md:127,337,382 | `./API-REFERENCE.md`（docs/ 下无此文件） |
| docs/INDEX.md:130 | `./API-COMPLETE-REFERENCE.md` |
| docs/INDEX.md:131 | `./API-DOCUMENTATION.md` |
| docs/INDEX.md:132 | `./API-MAIN.md` |

注：docs/ 下实际有 `API.md`、`API-ENDPOINTS.md`、`API_QUICK_REFERENCE.ts` 等近名文件，INDEX 的后四项疑似改名后未更新。

### D-06 `7zi-backend` 启动入口缺失【P0 文档误导 / 代码已知缺口】
- `7zi-backend/package.json` 的 `start:websocket`=`node websocket/websocket-server.js`、`start:workflow`=`node workflow-engine/server.js`，两文件在仓内**不存在**（已 `ls` 确认；实现文件在 `7zi-backend/websocket/lib/server.js` 等处）。
- README `:1324-1331` 已用 ⚠️ 注明此缺口并称「测试可正常跑通」——文档本身一致，但任何照 `npm start` 执行的操作会立即 `Cannot find module`。定级：文档已自述故非新的文档错误，建议保留警示直至入口补齐。

### D-07 抽查一致项（OK）
- `README.md` 所述根命令 `dev/dev:turbo/dev:webpack/format/format:check/check:deps/test:run/test:e2e/test:coverage/build:check` 在根 `package.json` 均存在。
- 后端 `test/test:websocket/test:workflow/lint` 在 `7zi-backend/package.json` 齐全（脚本内容见 D-06 的入口问题，与 scripts 名无关）。
- `README.md` 引用的 `node prisma/verify-t605.cjs`、`node scripts/check-i18n-keys.mjs`、`docs/BACKEND_TESTING_GUIDE.md`、`7zi-frontend/src/components/ui/README.md` 均存在。
- `docs/INDEX.md` 除 D-05 外链接抽查通过（含 `../CHANGELOG.md`、`../README.md`、146 个 docs 内文件）。

---

## 3. 建议（仅供后续任务，本报告未改代码）

1. 【P1】给 `src/app/api/multimodal/audio/route.ts` 9 处空 catch 至少加 `logger.warn`；vendor 的 `webhook/route.ts:137` 结算失败需落库/告警，禁止静默。
2. 【P1】对 B-04 三处浮动 Promise 补 `.catch` 或收进 try/catch；随后以 `@typescript-eslint/no-floating-promises` 全量复核替代 grep 启发式。
3. 【P1】修复 D-05 的 15 处死链（恢复文件或改指向现存文档，API 四项疑指向 `docs/API.md` 系），修正 D-03 的 `bin/` 路径作用域。
4. 【P2】`7zi-frontend/` 的 RoomDetail/RoomPanel/import/search 等 TODO 若已上线应接真实 API 或下线入口；`tests/integration/monitoring/realtime-dashboard.test.ts` 的坏测试需修单例污染而非长期 TODO 绕过。
5. 【P2】`src/lib/websocket/**` 的 `@ts-expect-error` legacy 集中区单独立项治理；测试代码的 `any` 热点文件（websocket-monitor、NetworkErrorBoundary 等）分批收敛。
