# T-DISPATCH-15：测试覆盖面只读盘点报告

> 派发：T-DISPATCH-15；盘点时间：2026-12-13；方式：`find` + 读取配置与 `package.json`，未运行测试套件，未修改文件。真实覆盖率数字需_run test:coverage_，本轮未跑。

## 1. 测试文件数量

| 口径 | 数量 |
|---|---:|
| 全仓原始（含嵌套子项目 node_modules 副本） | 3957 |
| 排除根 node_modules/.git/.next 并剔除嵌套 node_modules | 2509 |
| 再排除 vendor/（530）与 xunshi-inspector/（主仓口径） | **1979** |

主仓口径分布：`src/` 1404（lib 848、app 216、components 208、test 69、hooks 24）、`7zi-frontend/` 294、`tests/` 187（api-integration 32、lib 30、unit 29 等）、根 `e2e/` 35、`7zi-backend/` 21、`botmem/` 19、`workflow-engine/` 9。

E2E 分布：根 `e2e/` 35、`tests/e2e/` 10、`7zi-frontend/e2e/` 9、`src/test/e2e/` 4。

## 2. 框架与配置

- **Vitest 4.1.12（主力）**：主配置 `vitest.config.mts`（jsdom、globals、setupFiles、forks 池 ≤8 worker、单 worker 2048MB、testTimeout 60s、retry 0），include `src/**, app/**, tests/**`，显式排除 `**/e2e/**`、`tests/mobile/**`、`src/test/e2e/**`（配置内注释记录 R192 时误收 Playwright spec 的教训）。另有 optimized/integration/api-integration/前端副本四份变体配置，`tsconfig.test.json` 供 `type-check:test`。
- **Playwright ^1.65.2**：四份碎片配置（主、tests、mobile、v191 含 stress 项目），html/list/json/junit reporters、失败截图+视频。脚本 `test:e2e*` / `test:v191*`。
- **Testing Library** 组件测试栈；**Jest 仅子项目**（xunshi-inspector、workflow-engine、7zi-backend），主仓不走 Jest。
- **CI**：`ci.yml` 分片跑 `test:run --shard`，E2E 按浏览器矩阵。
- `vendor/szspd-ecommerce/` 自带 530 个测试，不计入主仓覆盖，但统计时易虚高。

## 3. 覆盖密度（按文件数粗估）

主仓 `src` 密度高：lib 818 源码/848 测试、app 200/216、components 231/208；`src/app/api` 336 文件含 196 测试。

相对薄弱：`7zi-frontend/src`——app 123/34（0.28）、components 206/48（0.23）、features 65/13（0.20）、lib 255/129（0.51）。前端副本 layers 明显单薄，与 DISPATCH-6 的「双前端副本结构风险」结论一致。

## 4. 明确缺测模块（API 路由级）

`src/app/api` 共 129 个 `route.ts`，其中 **36 个无同目录测试文件**，集中在：

- 权限/审计：`v2/permissions/**`、`admin/rate-limit/**` 部分、`audit/logs/[id]`、`auth/audit-logs`；
- 认证边角：**`auth/me`、`auth/refresh`**（核心鉴权无 sibling 测试，风险最高）；
- 导入导出：`export/async`、`export/jobs/**`、`export/sync`、`import/[taskId]`、`import/preview`；
- 问题/RCA/报告：`issues/[number]/**`、`rca/analyze|knowledge|propagation`、`reports/custom|generate|templates`；
- 其他：`a2a/queue`、`a2a/registry/**`、`monitoring/realtime`、`search/autocomplete|history|v2`、`user/avatar`。

注：sibling 缺失 ≠ 完全裸测（部分如 a2a/queue、registry 由 `tests/api-integration/` 覆盖），补测前应先按集成层复核一遍。

## 5. 结构性观察

1. **配置碎片化**：Vitest 4 份 + Playwright 4 份，E2E 目录 4 处，新用例易放错层被误收/漏收。
2. **口径污染**：vendor 530 + 前端副本 294 与主仓平行，统计覆盖率须先分开。
3. **历史教训已固化**：Vitest/Playwright 互斥、retry 关闭、worker 内存帽均已写入配置；主要缺口在「副本仓偏薄 + 36 个 API 路由」，而非框架选型。

## 6. 未做项

真实覆盖率数字、前端副本与主仓用例重复度比对，均未在本轮执行。建议优先补 `auth/me`、`auth/refresh` 与权限/审计路由的测试（或先确认集成层已覆盖），再跑一次 `test:coverage` 登记真实数字。
