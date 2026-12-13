# T-DISPATCH-6 前端类型与 lint 抽样巡检报告

- 时间：2026-12-13 17:36–17:48 CST（Asia/Shanghai）
- 工作区：`/root/.openclaw/workspace`
- 性质：只读抽样巡检，未修复任何代码，未 `git commit/push/reset`，未跑全量构建，未读取 `.env.secrets`
- 前端版本：Next `16.5.1`（根副本）、React 19、TypeScript 5.9.3、ESLint 实际 bin 9.39.5（pnpm hoisted）、Vitest 4.1.12

## 1. 命令清单（核实对象，含双副本差异）

本工作区存在两份前端副本，这是本次巡检最重要的结构发现：

| | 根副本（权威/主副本） | `7zi-frontend/` 子副本 |
|---|---|---|
| 位置 | `/root/.openclaw/workspace` 本身，`package.json` 的 `name` 即为 `7zi-frontend@1.14.4` | `/root/.openclaw/workspace/7zi-frontend`，另有独立 `package.json`（同名同版本） |
| 跟踪源码 | `git ls-files src` = 2836 文件 | `git ls-files 7zi-frontend/src` = 1022 文件（`7zi-frontend` 共 1341 文件） |
| Next | 16.5.1 | 16.4.2（其 `package.json` 声明 `^16.4.2`） |
| type-check | `type-check` = `tsc --noEmit`；另有 `typecheck` 别名、`type-check:test` = `tsc --noEmit -p tsconfig.test.json` | 只有 `typecheck` = `tsc --noEmit`，**无 `type-check:test`、无 `tsconfig.test.json`** |
| lint | `eslint src`（flat config `eslint.config.mjs`，顶层已显式 ignore `7zi-frontend/html/**`、`7zi-frontend/.next/**`、`**/.next/**` 等嵌套产物） | `eslint . --ext ...`（旧式 CLI 参数风格；其 `.bin/eslint` 经 pnpm 实际指向根 hoisted 的 ESLint 9.39.5，与其声明的 `eslint@10.1.0` 不符） |
| test | `test` = `NODE_OPTIONS=--max-old-space-size=4096 vitest`（watch），`test:run` = 同上 `vitest run`，另有 `test:coverage`、`test:e2e*`（playwright） | `test` = `vitest run`，另有 `test:coverage`、`test:e2e*` |

判定：**2026-12-13 当天的新增提交（T985/T988/T987/T1726/lib 重构）全部落在根副本 `src/`**，子副本 `7zi-frontend/src/` 为较旧的并存副本（`diff -rq src 7zi-frontend/src` 显示大量内容差异与仅单边存在目录，如根副本独有 `[locale]/about`、`portfolio`、`tasks` 等整目录，仅子副本有 `[locale]/login` 等）。本报告的抽样命令在根副本执行；子副本仅做 `tsc --noEmit` 对照（见 §2.1）。

最近提交时点（`git log`）：HEAD = `9c407d960f`（2026-12-13 17:19，docs(T-DISPATCH-4)）；此前 `010f8f49a9` T985 收口、`46b02a03b7` T988 permissions roles、`1e6b5a6d6e` T987 webhook/nav/mobile、`98aef201bb` T1726 头像测试、`f463c90eca` lib 重构。巡检开始时工作区干净（`git status` 无改动）；`git diff 9c407d960f..HEAD` 在前端相关路径上为空，即 DISPATCH-4 基线之后没有任何前端代码变更。

## 2. 抽样运行结果

### 2.1 类型检查

| 命令 | 范围 | 退出码 | 结果 |
|---|---|---|---|
| `NODE_OPTIONS=--max-old-space-size=6144 ./node_modules/.bin/tsc --noEmit`（根副本） | 根 `tsconfig.json`：`src/**/*.ts(x)` + `.next/types` + `src/vitest.d.ts`，排除 `**/__tests__/**`、`*.test.*`、`src/test` | **0** | **0 个 TS 错误**（日志 0 行，与 DISPATCH-4 §3 一致） |
| 同上（`7zi-frontend/` 子副本） | 子副本 `tsconfig.json` | **0** | **0 个 TS 错误** |
| `type-check:test`（`tsc -p tsconfig.test.json`，覆盖测试文件的类型面） | 根副本 | — | **本轮未重跑**：见 §3 说明（基线后零代码变更 + 默认 heap 易 OOM）；直接引用 DISPATCH-4 §7 基线日志 `/tmp/t-next-type-check-test-6g.txt` 做分桶 |

结论：**源码类型面双副本均为绿**，与基线（DISPATCH-4 §3）完全一致，无新增源码类型错误。

### 2.2 Lint 抽样

| 命令（根副本） | 退出码 | 结果 |
|---|---|---|
| `eslint src/lib/date.ts src/lib/number-i18n.ts src/lib/timing.ts src/lib/url-query-params.ts src/vitest.d.ts`（f463c90eca lib 重构文件 + T984 vitest.d.ts 豁免文件） | **0** | 零问题、无输出 |
| `eslint` 5 个最近测试文件（T985 executors-branches、T988 roles 三件套、T1726 avatar） | 0 | 每文件仅 1 条 `File ignored because of a matching ignore pattern` warning —— 配置顶层 ignores 明确排除 `**/*.test.*`、`__tests__/**`，属预期行为，非问题 |
| `eslint` 子副本路径样本（`7zi-frontend/src/...` 的 T985/T987 同名文件） | 2（预检拦截） | 报错 `No files matching the pattern ...`：确认该批新增文件**不在子副本中**，只存在于根副本 `src/`，进一步佐证根副本为现行权威副本 |

注：未跑全量 `pnpm run lint`（`eslint src`），按任务“抽样、不要跑超长全量”的约束执行。

### 2.3 最近新增测试套件（vitest 抽样）

命令：`NODE_OPTIONS=--max-old-space-size=4096 ./node_modules/.bin/vitest run <5 files> --reporter=verbose`

| 套件 | 归属提交 | 用例 |
|---|---|---|
| `src/lib/workflow/executors/__tests__/T985-executors-branches.test.ts` | 010f8f49a9 (T985) | 含 AgentNodeExecutor/Registry 分支用例，全部 ✓ |
| `src/app/api/v2/permissions/roles/__tests__/roles-route.test.ts` | 46b02a03b7 (T988) | 全部 ✓ |
| `src/app/api/v2/permissions/roles/[roleId]/__tests__/role-id-route.test.ts` | 46b02a03b7 (T988) | GET/PUT/DELETE 全路径（404/401/403/500 等）全部 ✓ |
| `src/app/api/v2/permissions/roles/[roleId]/permissions/__tests__/role-permissions-route.test.ts` | 46b02a03b7 (T988) | 全部 ✓ |
| `src/lib/storage/__tests__/T1726-avatar.test.ts` | 98aef201bb (T1726) | 类型/大小校验 + 真实临时目录 save/delete 全部 ✓ |

**汇总：5 个文件、140 个用例全部通过，退出码 0，Duration 17.21s**（transform 7.55s / setup 11.81s / tests 1.85s）。未跑全量 `vitest run` 与 e2e。

## 3. 存量基线 vs 新增错误（Top 10 错误文件）

基线来源：DISPATCH-4 §7（同日 17:19 收口）以 `NODE_OPTIONS=--max-old-space-size=6144` 跑 `type-check:test`，日志 `/tmp/t-next-type-check-test-6g.txt`（1090 行）。本轮**未重跑** `type-check:test` 的理由：(1) 基线提交 `9c407d960f` 之后 `git diff` 在 `src`、`7zi-frontend/src` 及全部 tsconfig/package.json/eslint 配置上均为**空**，代码与配置零变更，重跑结果必然与基线一致；(2) 该命令在默认 heap（约 2.4 GiB）下 OOM（退出码 134），当前机器仅 7.8 GiB 内存（可用约 3.1 GiB），重跑需 6 GiB heap + swap，风险与收益不对等；(3) 本轮已用源码面 `tsc`（退出 0）+ 上述 140 用例运行结果交叉确认。

基线分桶（596 个 TS 错误 / 153 个测试文件；Top 错误码：TS2345 136、TS2322 54、TS2493 43、TS2339 36、TS2349 32、TS2532 29、TS18048 28、TS2739 23、TS7006 21、TS18046 21）与本批相关性筛选：

- 按 `T985|T988|T987|permissions/roles|executors-branches|T1726` 过滤基线日志，**命中仅 1 条**：
  - `src/lib/storage/__tests__/T1726-avatar.test.ts(153,27): error TS2345` —— 故意传入 `"image/svg+xml"` 测拒绝路径而触发的参数类型不匹配。该断言运行时行为正确（套件 140/140 通过），属测试写法与严格类型面的存量张力，**不是运行错误**，但应登记为本批新增的唯一类型面瑕疵（低优先；下次改该文件时可用 `as never`/宽化签名消解）。
- **新增错误（本批引入的运行时/源码类型错误）：0**。DISPATCH-4 §7 声明的“关键字筛选命中 0”与本轮复核一致（唯一例外即上述 T1726 第 153 行，DISPATCH-4 筛选词当时未含 T1726 关键字）。
- 其余 595 条全部落在与本批无关的既有测试文件，属**存量基线**。

### Top 10 错误文件（存量基线，源自 type-check:test 日志分桶）

| # | 错误数 | 文件 |
|---|---|---|
| 1 | 22 | `src/lib/mcp/__tests__/mcp-registry-coverage.test.ts` |
| 2 | 19 | `src/lib/rate-limiting-gateway/__tests__/memory-adapter.test.ts` |
| 3 | 18 | `src/lib/middleware/__tests__/T834-api-error-logging.test.ts` |
| 3 | 18 | `src/lib/db/query-builder/__tests__/query-executor-cache.test.ts` |
| 5 | 17 | `src/lib/keyboard-shortcuts/t654-keyboard-shortcuts.test.ts` |
| 5 | 17 | `src/lib/health-monitor/__tests__/t681-health-a.test.ts` |
| 5 | 17 | `src/components/Collaboration/RemoteCursor/__tests__/T926-remote-cursor.test.tsx` |
| 8 | 15 | `src/lib/auth/__tests__/middleware-rbac-coverage.test.ts` |
| 9 | 14 | `src/lib/export/utils/__tests__/field-helpers.test.ts` |
| 10 | 13 | `src/lib/monitoring/__tests__/T814-memory-optimizer.test.ts` |
| 10 | 13 | `src/components/__tests__/T773ErrorBoundaryWrapper.test.tsx` |

（TS2345 参数不匹配为最大宗，源于 mock 类型与被测签名不一致的系统性问题。）

## 4. 结论与建议（仅记录，未修复）

1. **源码类型面健康**：根副本与子副本 `tsc --noEmit` 均退出 0、0 错误，与同日 DISPATCH-4 基线一致。
2. **Lint 抽样健康**：最近 lib 重构 4 文件 + `vitest.d.ts` 零问题；测试文件按配置 ignore，属预期。
3. **最近测试全绿**：T985/T988/T1726 五套共 140 用例全部通过。
4. **新增错误 = 0**（唯一类型面瑕疵：T1726 测试第 153 行 TS2345，运行时无害，登记待随下次改动清理）。
5. **双副本是主要结构风险**：`7zi-frontend/` 子副本（1022 跟踪源码）明显落后于根副本（2836），且其 `package.json`/`eslint`/tsconfig 已与根副本脱节（如缺少 `type-check:test`，声明的 ESLint 10.1.0 与实际 hoisted 9.39.5 不符）。建议另立任务明确子副本归属（是否废弃/归档），避免后续巡检误跑子副本得出过期结论 —— 本任务首次抽样即因此得到一组无效的路径错误，已纠正。
6. **存量基线 596 条测试类型错误维持**：不处理，仅作门禁参照；若将来纳入 CI，须先按 DISPATCH-4 §7 建议给 `type-check:test` 脚本加 `--max-old-space-size=6144`（当前脚本未带，8 GiB 机器上默认 OOM 退出 134）。
7. 本报告只记录巡检事实，未改代码、未提交（`docs/dispatch/` 仍为未跟踪状态，留待主代理决定收口方式）。
