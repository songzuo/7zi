# T-DISPATCH-5 后端测试健康巡检报告

- 日期：2026-12-13
- 工作区：`/root/.openclaw/workspace`（主仓 7zi，后端 `7zi-backend/`）
- 基线提交：`9c407d960f`
- 执行者：开发子代理 T-DISPATCH-5（仅记录，未修复业务代码，未 commit/push，未读取 `.env.secrets`）

## 1. 测试命令（7zi-backend/package.json）

```json
"test": "npm run test:websocket && npm run test:workflow",
"test:websocket": "jest websocket/",
"test:workflow": "jest workflow-engine/"
```

Jest 配置（package.json `jest.projects`，`coverageProvider: v8`，`testTimeout: 20000`）：

| Project | rootDir | testMatch / 范围 |
|---|---|---|
| `websocket` | `<rootDir>` | `websocket/__tests__/**/*.test.js` |
| `workflow-engine` | `<rootDir>/../workflow-engine/backend` | 默认（`backend/test/**`，未显式 testMatch） |
| `workflow-engine-local` | `<rootDir>/workflow-engine` | `workflow-engine/__tests__/**/*.test.js` |

依赖：jest ^29.7.0、`@jest/globals` ^27.5.1、supertest ^7.2.2；Node `>=22`。`node_modules/.bin/jest` 存在。

说明：本次未跑 `npm test` 全量（jest projects 含跨仓 `workflow-engine/backend` + integration 套件，易超时/重），按任务要求抽样运行小范围套件，全部 `--runInBand --ci` 并加 `timeout 120` 外层保护。

## 2. 抽样范围与结果汇总

与 permissions/auth/workflow 相关的优先样本（仓内 `grep -rli permission websocket/__tests__ workflow-engine/__tests__ ...` 无命中，故以 auth/JWT + workflow 基础/生命周期套件替代，并补 websocket handlers/room-manager/config 等小套件）：

| # | 命令（在 `7zi-backend/` 下） | Suites | Tests | 结果 |
|---|---|---|---|---|
| 1 | `npx jest websocket/__tests__/auth.test.js websocket/__tests__/jwt-secret.test.js --runInBand --ci` | 2 passed | 23 passed | ✅ PASS (5.897s) |
| 2 | `npx jest workflow-engine/__tests__/basic.test.js workflow-engine/__tests__/port.test.js --runInBand --ci` | 2 passed | 9 passed | ✅ PASS (2.534s) |
| 3 | `npx jest websocket/__tests__/config.test.js websocket/__tests__/production-guard.test.js websocket/__tests__/smoke.test.js --runInBand --ci` | 3 passed | 20 passed | ✅ PASS (20.334s) |
| 4 | `npx jest websocket/__tests__/room-manager.test.js websocket/__tests__/handlers.test.js --runInBand --ci` | 2 passed | 54 passed | ✅ PASS (20.287s) |
| 5 | `npx jest websocket/__tests__/error-branches-r197b.test.js workflow-engine/__tests__/server-lifecycle-r197b.test.js --runInBand --ci` | 2 passed | 25 passed | ✅ PASS (5.298s) |
| **合计** | 5 次运行 / 11 suites | **11 passed, 0 failed** | **131 passed, 0 failed** | ✅ |

各批次原始摘要（jest 输出）：

```text
#1 PASS websocket websocket/__tests__/auth.test.js
   PASS websocket websocket/__tests__/jwt-secret.test.js
   Test Suites: 2 passed, 2 total
   Tests:       23 passed, 23 total
   Time:        5.897 s

#2 PASS workflow-engine-local workflow-engine/__tests__/port.test.js
   PASS workflow-engine-local workflow-engine/__tests__/basic.test.js
   Test Suites: 2 passed, 2 total
   Tests:       9 passed, 9 total
   Time:        2.534 s

#3 PASS websocket websocket/__tests__/production-guard.test.js (14.828 s)
   PASS websocket websocket/__tests__/smoke.test.js
   PASS websocket websocket/__tests__/config.test.js
   Test Suites: 3 passed, 3 total
   Tests:       20 passed, 20 total
   Time:        20.334 s

#4 PASS websocket websocket/__tests__/handlers.test.js (13.467 s)
   PASS websocket websocket/__tests__/room-manager.test.js
   Test Suites: 2 passed, 2 total
   Tests:       54 passed, 54 total
   Time:        20.287 s

#5 PASS websocket websocket/__tests__/error-branches-r197b.test.js
   PASS workflow-engine-local workflow-engine/__tests__/server-lifecycle-r197b.test.js
   Test Suites: 2 passed, 2 total
   Tests:       25 passed, 25 total
   Time:        5.298 s
```

退出码：5 次运行均为 `EXIT:0`，无失败用例、无错误堆栈需记录。

## 3. 失败用例

**无。** 抽样范围内 0 失败（见上表）。无首个错误堆栈摘要（N/A）。

## 4. 未覆盖 / 风险提示（非失败，仅巡检记录）

- 未跑全量 `npm test`（`test:websocket && test:workflow`），以下套件本次未执行，建议后续单独在 CI/低峰期跑全量并留档：
  - `websocket/__tests__/server-entry.test.js`、`server-lib.test.js`、`server.integration.test.js`（integration 可能起真实端口/长连接）
  - Jest project `workflow-engine`（`../workflow-engine/backend/test/**`：`engine/WorkflowEngine.test.js`、`executors.test.js`、`resumeAndCheckpoint.test.js`、`api/server.test.js`、`api/aiAndUtils.test.js`、`api/r197b-validation-and-errors.test.js`、`websocket.test.js`）
  - `websocket-service/test/*`、`workflow-service/test/*`（独立子服务包，不在 `7zi-backend/package.json` 的 jest projects 内，本次未纳入）
- 权限（permissions）专项：所查测试目录内无文件名/内容命中 `permission` 的专用套件，权限逻辑目前主要由 auth/JWT 套件间接覆盖；如需专项巡检，建议新增/指定 permissions 测试文件后再跑。
- 耗时观察：`production-guard`（~15s）、`handlers`（~13s）为本批最慢套件，但仍在 `testTimeout: 20000` 内；全量连跑时需留意总时长与外层超时。
- 工作区状态：巡检前后 `git status --short` 仅 `?? docs/dispatch/`（含既有 `T-DISPATCH-8-security-sync-report.md` 及本报告），未修改业务代码。

## 5. 结论

抽样健康：**11 suites / 131 tests 全通过，0 失败**，auth/JWT 与 workflow 基础/生命周期链路在当前基线 `9c407d960f` 下可正常运行。全量测试未在本次执行，建议另行安排全量回归留档。
