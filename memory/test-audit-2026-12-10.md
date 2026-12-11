# 测试覆盖与可运行性盘点（2026-12-10，只读）

工作目录 `/root/.openclaw/workspace`。方法：`git ls-files` 统计 tracked 测试文件（避 node_modules/.next 膨胀）、读 package.json / vitest/playwright/jest 配置 / `.github/workflows/*` / `.github/KNOWN-TEST-FAILURES.md`、本地快速跑 1 个单测。未跑全量，未改代码。

## 1. 测试体系（三套并存 + 重复副本）

| 层 | 框架/入口 | 配置 | 规模（tracked） |
|---|---|---|---|
| 根单测/集成 | Vitest 4.1.12 jsdom, forks, `tests/setup.ts`, 阈值 lines/functions/statements 50、branches 40 | 根 `package.json`（与 `7zi-frontend/package.json` 内容不同、双份）+ 根 `vitest.config.ts`（另有 `vitest.config.integration/optimized.ts`） | 见下 1146 个非 vendor 的 `*.test/spec.*` |
| 前端子仓 | Vitest（`7zi-frontend/vitest.config.ts`, setup `src/test/setup.ts`, exclude tests/e2e, retry:1, timeout 12s）+ Playwright | `7zi-frontend/package.json`: `test/test:run/test:coverage/test:api/test:e2e* + test:v191*`；根另有 `playwright.config.ts`(testDir ./e2e)、`playwright.mobile/tests/v191.config.ts` 多套 | `7zi-frontend/src|tests|e2e` 约 271 个 |
| 后端 | Jest 29.7（`7zi-backend/package.json`）: `test = test:websocket (jest websocket/) && test:workflow (jest workflow-engine/)`，仅 workflow-engine 有 `jest.config.js`，websocket 无显式 config | `@jest/globals 27` 与 jest 29 混用、`supertest` 已装 | websocket 10 + websocket-service 3 + workflow-engine 2 + workflow-service 2 ≈17 |
| Python | 无 | 无 pyproject/pytest.ini/setup.cfg，`test_*.py` = **0** | 0 |

计数口径（`git ls-files | grep -E '\.(test|spec)\.(ts|tsx|js|jsx)$'`）：**1672** 个，其中 `vendor/szspd-ecommerce` 526 个（第三方/vendor，非本仓质量信号，应排除于覆盖率分母并核查为何 tracked），**非 vendor 1146 个**。大头：根 `src/lib` 383、`7zi-frontend/src` 229、`src/app` 110、`src/test` 63、`src/components` 50，`tests/api-integration` 32、`tests/unit` 25、根 `tests/e2e` 10、前端 `e2e` 9。E2E `*.spec` 约 87 条（含 visual-regression 快照 png 误计入 grep 扩展名？实际 spec 约 20+，含 snapshots）。

本地已装依赖：根与 `7zi-frontend` 均有 `node_modules/.bin/vitest|playwright`，`7zi-backend/node_modules/.bin/jest` 存在，可直接跑，无需 install。

## 2. 测试命令清单

- 根/前端 Vitest：`npm run test`（watch）、`test:run`（`NODE_OPTIONS=--max-old-space-size=4096 vitest run`，CI 用 `--shard=N/4`）、`test:coverage`（`@vitest/coverage-v8`，text/json/html/lcov）、`test:api`（切到 `tests/api-integration` 再 vitest）。
- Playwright：`test:e2e`（默认 `playwright.config.ts`）、`test:e2e:new`（`playwright.tests.config.ts`, testDir tests/e2e）、`test:v191*`（`playwright.v191.config.ts`, 含 workflow/task/stress project）、mobile（`playwright.mobile.config.ts`）。
- 后端 Jest：`cd 7zi-backend && npm test` / `npx jest --coverage`（CI backend-ci.yml 对 websocket 与 workflow-engine 分别跑）。
- 静态门禁：`lint`（eslint）、`type-check`（tsc --noEmit）、`dep:check`（madge 循环依赖）、`format:check`。

## 3. CI 现状（`.github/workflows/` 9 个 workflow）

- `ci.yml`（主，push/PR main+develop，Node 22）：setup→security(audit, 非阻断)→lint(ESLint+format 均 `continue-on-error:true`，仅 i18n key 审计阻断新增缺失)→typecheck(阻断)→**test-unit 4 分片（`continue-on-error:true` 非阻断）**→build(仅依赖 setup，必跑)→部署。E2E 默认 skip（注释明示「当前必定失败」）。
- `tests.yml`：与 ci.yml 重复的单元 4 分片 + E2E 矩阵，单元与 E2E 均 `continue-on-error:true`。与 ci.yml 双跑同批用例、浪费 runner 且结论互相掩盖。
- `backend-ci.yml`：多 job 分别在 7zi-backend / workflow-engine / websocket 等目录跑 `npm ci + lint + npx jest --coverage / npm test`（未见 continue-on-error，相对更硬，但多子仓各自 ci）。
- `v191-e2e-tests.yml`：unit coverage + playwright v191 + stress，关键 step 均 `continue-on-error:true`；文件自注套件依赖「应用能开」而 CI 里曾有 GET /zh 500。
- `performance-audit.yml`（Lighthouse CI）、`security.yml`/`security-scan-daily.yml`（audit/secrets/docker build，多步 continue-on-error）、`preview.yml`（仅 type-check+build，无测试）、`version-check.yml`（与测试无关）。

## 4. 快速可运行性验证（实测，2026-12-10 22:13）

```
cd /root/.openclaw/workspace
npx vitest run src/lib/__tests__/utils-format.test.ts
→ ✓ 1 passed file, 24 passed tests, Duration 3.96s, EXIT:0
```
注意：`--reporter=basic` 在 Vitest 4 已 invalid 会 Startup Error，别用；默认 reporter 正常。配置有 Vite 原生加载 ESM-in-CJS 警告（非阻断）。未跑全量（CI 历史单分片 3–10min、全量 4 分片约 15–25min，且 KNOWN-TEST-FAILURES 记录既有失败）；未跑 Playwright（需 build+起服务，tests.yml 注明 webServer 等 120s 且应用曾 500）。

## 5. 缺口与风险（按优先级）

1. **CI 全线非阻断 ≈ 无门禁**：ci.yml/tests.yml 单测、lint、format、E2E、安全扫描大量 `continue-on-error:true`，`main` 无分支保护（KNOWN-TEST-FAILURES 第四节）。红了半年被当噪音——已有断言清单（shard1/2/4 约 28 条：`expected 200 to be 400/404/500` 一族 API 错误分支返回 200、JSON-RPC 错误码 -32700 vs -32600、auth 文案、mock 未提升 `Cannot access mockLogger`、`vi.mocked().mockImplementationOnce is not a function`等），修完该清单才能删 continue-on-error，建议先归堆修「API 统一返回 200」一族（一次修一片）。
2. **双份配置/双跑**：根与 `7zi-frontend/` 各有一套 package.json/vitest/playwright 且内容已漂移（diff 非空），ci.yml 与 tests.yml 重复跑同批 vitest。定一个权威副本（建议根，AGENTS.md 以根为工作副本），另一处改为转发/删除，避免「本地绿 CI 用的另一套」。
3. **vendor 污染分母**：526 个 vendor 测试 tracked，若被默认 include 扫入会稀释覆盖率、拖慢分片；vitest include 仅限 `src/**,tests/**`（根）基本隔离，但盘点/统计须显式排除 vendor。
4. **覆盖率阈值仅根配置有（50/40）且 CI 单测非阻断**，frontend 配置无 thresholds、backend jest --coverage 无门槛；从未在本次盘点实测全量覆盖率（需 `npm run test:coverage` 全量，约 15min+，建议单独窗口跑并留 artifact——ci.yml 仅 shard1 上传 coverage-unit）。
5. **E2E 脆弱**：多套 playwright config（default/tests/mobile/v191）testDir 互相重叠（./e2e 与 ./tests/e2e），CI 注明 GET /zh 曾稳定 500 致必失败而被 skip/非阻断；visual-regression 快照在 linux chromium，跨平台易 flaky。需要先以一个 smoke spec（首页开、登录流）恢复为阻断冒烟，再逐步扩。
6. **后端测试薄**：Jest 仅 17 个文件、无统一 jest config（websocket 靠默认）、jest 27 globals 与 29 运行时混装；websocket-service/workflow-service 覆盖未知。建议补 config + 收集 `--coverage` 基线。
7. **无 Python 测试**（0 个 test_*.py、无 pytest 配置）：仓内若有 .py 工具脚本即零覆盖，需另行盘点脚本清单再决定是否引入 pytest。
8. **历史两类挂死已修但需回归守护**：`draft-storage.test.ts` fake IDB 不回调（700s）、`keyboard-shortcuts.test.ts` Map.forEach 同步死循环（生产 bug，已修，59 passed）——建议给 vitest 加 per-file 超时硬顶（如 `--testTimeout` 已有 60s 根/12s 前端，注意根 `fileTimeout` 是无效选项已删）并在 CI 判据中保留「conclusion≠cancelled」检查。
9. **mock 掩盖真 bug 的案例**：Navigation.test 硬编码 mock useTranslations 使 i18n 缺 key 十月未被发现，已加 `scripts/check-i18n-keys.mjs` 门（仅拦新增，基线 161 条既有缺失）——该模式（全 mock 掉被测契约）需在其它组件测试中审计。
10. 未验证项：`npm run type-check`、Playwright 实跑、后端 Jest 实跑、覆盖率实测均未在本次只读盘点执行（避免长跑），结论以 CI 配置与 KNOWN-TEST-FAILURES 为准。

## 6. 建议下一步（不改代码，仅路线）

1) 定权威测试根并关停重复 workflow（tests.yml 或并入 ci.yml）；2) 按 KNOWN-TEST-FAILURES 第二节归堆清零 ~28 条断言后，逐项删 continue-on-error（先单测、后 E2E smoke）；3) 单独窗口跑一次 `test:coverage` 与后端 `npx jest --coverage` 建立基线；4) 给 main 加分支保护（要求 CI 绿才可合并）；5) 决定 vendor（submodule/忽略）与 Python 脚本是否纳入测试。
