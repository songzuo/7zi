# 项目可运行性 / 测试脚本发现报告（2026-12-13）

- **工作目录**：`/root/.openclaw/workspace`
- **检查时间**：2026-12-13 03:40–03:47 (Asia/Shanghai)
- **约束遵守**：未修改任何业务源码；未做任何 git 写操作（仅 `git status --short` 只读）；所有检查均为只读型，发现类/单文件冒烟，带 `timeout` 控制；检查后无残留 vitest/eslint/jest 进程。
- **环境**：node v22.22.1 / npm 10.9.4 / pnpm 10.32.1 / python 3.12.3 / 磁盘 145G（已用 79%，可用 31G）/ 内存可用约 4.1G

> ⚠️ 运行前快照：执行检查前 `git status --short` 为 **干净（0 行）**；运行后仅新增 3 个并行子代理的报告文件（`reports/docs-integrity-20261213.md`、`reports/git-health-20261213.md`、`reports/security-audit-20261213.md`），无源码改动。

---

## 1) 构建清单清单（package.json / pyproject / 其他）

> 排除 `node_modules/`、`.git/`、`.next/`（构建产物）后，去重扫描。`.next/standalone/*` 为构建拷贝，非独立包。

### 根仓（权威主包）
| 文件 | name / version | 关键脚本（lint/test/build） |
|---|---|---|
| `package.json` | `7zi-frontend` v1.14.4, `packageManager: pnpm@10.32.1`, engines node>=22 | **build**: `next build && node scripts/strip-standalone-env.mjs`（含 `build:turbo/build:webpack/build:analyze*` 变体，`build:check`=build+check-bundle-size）；**lint**: `eslint src`（`lint:fix` 带 --fix，未跑）；**type-check/typecheck**: `tsc --noEmit`（`type-check:test` 用 tsconfig.test.json，未跑完整）；**test**: `vitest`（watch）/ `test:run` `vitest run` / `test:coverage`；**test:api***（tests/api-integration 下 vitest）；**test:e2e***（playwright，含 `e2e:new`→playwright.tests.config.ts、`v191`→playwright.v191.config.ts）；`test:all` = test:run + test:e2e；另有 `benchmark`（tsx performance-benchmark.ts）、`dep:check/check:deps`（madge 循环依赖）、`format/format:check`（prettier） |
| `pnpm-workspace.yaml`、`pnpm-lock.yaml`、`package-lock.json`、`turbo.json` | — | 根仓同时存在 pnpm/npm 双 lockfile + turbo 配置，`packageManager` 指向 pnpm |
| `tsconfig.json` / `tsconfig.test.json` / `tsconfig.tests.json` / `tsconfig.strict.json` | — | 主 + 测试 + 严格四套 tsconfig |
| `vitest.config.mts`（+ `.integration/.optimized` 变体）、`eslint.config.mjs`、`playwright.config.ts`（+ mobile/tests/v191 变体）、`next.config.ts`、`postcss.config.mjs`、`lighthouserc.json` | — | 测试/构建工具配置齐全 |
| `Dockerfile`、`docker-compose.yml`（+ dev/staging/zero-downtime）、`ecosystem.config.production.js`、`vercel.json` | — | 多部署形态并存 |

### 子包（各自独立 package.json）
| 路径 | name | lint | test | build/start |
|---|---|---|---|---|
| `7zi-backend/package.json` | 7zi-backend 1.14.1 | `eslint websocket/ workflow-engine/` | `test` = jest websocket + jest workflow-engine | `start` concurrently websocket+workflow |
| `7zi-backend/websocket-service/package.json` | websocket-service 1.0.0 | `eslint src/` | `node test/run.js` | `node src/index.js`（docker build/run 脚本齐全）|
| `7zi-backend/workflow-service/package.json` | workflow-service 1.0.0 | `eslint src/` | `node test/run.js` | `node src/index.js` |
| `7zi-frontend/package.json` | 7zi-frontend 1.14.4 | `eslint . --ext .ts,.tsx,.js,.jsx`（+ `lint:strict` --max-warnings 0）| `vitest run`（+watch/coverage/ci junit）、playwright e2e | `next build`（turbopack/webpack/analyze 变体）、storybook |
| `botmem/package.json` | 7zi-frontend 1.14.4（根包副本）| `eslint` | 同根仓（vitest/playwright 全套）| 同根仓 build 变体 |
| `botmem/bot6/user-api/package.json` | user-management-api 1.0.0 | — | `jest`（+watch/coverage）| `node server.js` |
| `botmem/commander/package.json` | commander 1.0.0 | — | `jest`（+watch/coverage）| — |
| `botmem/xunshi-inspector/package.json` | xunshi-inspector 1.0.0 | — | `jest`; health-check 系列脚本 | — |
| `monitoring/health-service/package.json` | 7zi-health-service 1.0.0 | — | — | `node health-service.js` |
| `src/lib/message-queue/package.json` | @openclaw/message-queue 1.10.0 | `eslint src/**/*.ts` | `jest`（+coverage）| `build: tsc` |
| `websocket-manager/package.json` | websocket-connection-manager 1.0.0 | `eslint src/**/*.ts` | `jest`（+watch/coverage）| `build: tsc` |
| `workflow-engine/backend/package.json` | workflow-engine 1.10.0 | `eslint --config src/eslint.config.mjs src/` | `jest` | `node server.js` |
| `workflow-engine/frontend/package.json` | workflow-engine-frontend 1.10.0 | `eslint . --ext ts,tsx --max-warnings 0` | — | `dev: vite` / `build: tsc && vite build` |
| `workflow-engine/v111/package.json` | openclaw-workflow-engine 1.11.0 | `eslint src/**/*.ts` | `jest`（+coverage）| `build: tsc` |
| `vendor/szspd-ecommerce/package.json` | 7zi-frontend 1.14.1（根包副本）| 同根仓 | 同根仓 vitest/playwright | 同根仓 build |
| `skills/shipin-zimu-tiqu/package.json` | shipin-zimu-tiqu 1.1.1 | —（无 scripts）| — | — |

### Python 清单
| 文件 | 内容 |
|---|---|
| `skills/academic-figures/mcp/pyproject.toml` | academic-figures-mcp 1.3.1，setuptools，deps: matplotlib/numpy/scipy/pymupdf/fastmcp，entry `academic-figures-mcp` |
| `skills/academic-figures/requirements.txt` | matplotlib/numpy/scipy/pymupdf/openpyxl |
| `skills/aesthete-agent/mcp/pyproject.toml` | aesthete-agent-mcp 0.19.0，hatchling，deps: fastmcp>=2.0 |

- 未发现 `Cargo.toml` / `go.mod` / `pom.xml` / `Makefile` / `Pipfile` 等其他构建清单。
- 本机 `pip list` 未见 matplotlib/fastmcp/numpy → 上述 Python MCP 包依赖**未安装**（本次未跑 Python 测试，属预期：需 uv/pip 安装后才可运行）。

### 测试资产规模（根仓，排除 node_modules/.next）
- `*.test.*` / `*.spec.*` 文件共 **2457** 个（全仓，含子目录副本）；`tests/`+`e2e/`+`__tests__/`+`test/` 下 **231** 个。
- Playwright 发现：**1468 tests in 35 files**（含 Mobile Chrome / visual-regression 项目）。
- Jest（7zi-backend）：`--listTests` 共 **21** 个测试文件（websocket + workflow-engine）。

---

## 2) 已运行的安全只读检查（带超时，均未改源码）

| # | 命令 | 超时 | 结果 | 说明 |
|---|---|---|---|---|
| 1 | `./node_modules/.bin/vitest list --run`（根仓全量发现）| 90s | **超时未完成（exit 124）** | 全量发现需对 2457 个测试文件做模块图-transform，在 8G 内存/31G 可用磁盘下 90s 不够；过程中仅输出 `vi.mock` 未置顶的告警（TaskBoard/MemberCard 测试），无错误。**未执行任何测试用例**。 |
| 2 | `./node_modules/.bin/playwright test --list` | 60s | ✅ **通过（exit 0）** | 1468 tests / 35 files 列举成功，配置加载正常（未启动浏览器/服务器）。 |
| 3 | `./node_modules/.bin/vitest run src/types/__tests__/common.test.ts`（单文件冒烟）| 120s | ✅ **通过（exit 0）** | 1 file / 16 tests 全过，耗时 6.08s（setup 1.74s）。注：Vitest 4 已无 `--reporter=basic`，首次尝试因此失败（reporter 加载错误，非源码问题），改默认 reporter 后正常。 |
| 4 | `./node_modules/.bin/eslint src/lib/common.ts`（单普通源码文件）| 60s | ✅ **通过（exit 0）** | 无输出=无告警。另测 2 个测试文件均被 eslint 配置 ignore（提示 warning，非错误），说明 lint 范围默认排除测试文件。 |
| 5 | `./node_modules/.bin/tsc --noEmit --incremental false`（根 tsconfig 全量）| 180s | ❌ **失败（exit 2），恰好 1 个错误** | `src/lib/utils/object.ts(29,55): error TS2345: Argument of type 'Partial<T>[keyof T] & Record<string, unknown>' is not assignable to parameter of type 'Partial<T[keyof T] & Record<string, unknown>>'.` 其余文件类型干净。`--incremental false` 保证不写 tsbuildinfo 缓存以外的副作用。 |
| 6 | `7zi-backend: ./node_modules/.bin/jest --listTests` | 60–90s | ✅ **通过（exit 0）** | 成功列出 21 个测试文件（websocket __tests__ + workflow-engine __tests__，含仓库外 workflow-engine/backend 的 3 个）。仅发现，未运行用例。未跑真实 jest 套件：其用例可能需端口/DB（socket server 等），不在“最安全只读”范围。 |

### 未运行项及原因
- **`npm run build` / `next build`**：会写 `.next/` 产物并执行 `scripts/strip-standalone-env.mjs`（改写 standalone env），属构建写操作；且耗时/内存风险高，本次按“最安全”原则跳过。仓库已有 `.next/` 与 `.next/standalone/` 构建产物（Dec 12–13 生成），说明构建链路此前可跑通。
- **全量 `vitest run` / `test:coverage` / `test:e2e`（真实执行）**：规模 2457 文件、全量发现已超时；e2e 需起 dev server + 浏览器。仅做发现 + 单文件冒烟。
- **`lint:fix` / `format`（--write）**：会改源码，禁止；只跑了只读 `eslint`。
- **Python 包测试**：依赖未安装（matplotlib/fastmcp 不在 pip 列表），且非根仓主链路，跳过并注明。
- **7zi-frontend 子包测试**：与根包高度重复（同为 7zi-frontend 1.14.4 副本），根仓冒烟已覆盖同类链路，未重复运行。

---

## 3) 结论（可运行性判断）

1. **主链路可运行**：根仓 node_modules 就绪（vitest 4.1.12 / eslint 9.39.5 / tsc 5.9.3 / playwright 1.65.2 / next 均存在），单文件 vitest 冒烟 16/16 通过、playwright 配置可发现 1468 个 e2e 用例、eslint 只读干净、jest 后端发现正常。
2. **唯一类型错误**：`src/lib/utils/object.ts:29,55 TS2345`（1 处）。这是全量 `type-check` 当前的唯一阻断；修此一处后 `tsc --noEmit` 应可通过（未改源码，仅定位）。
3. **全量测试发现过重**：`vitest list` 90s 未完成（2457 文件）。全量 `test:run` 在本机需更长超时 + 分片/按目录跑；建议 CI 用分片策略。`vi.mock` 非顶层告警（TaskBoard/MemberCard）为未来不兼容风险，非当前阻断。
4. **版本提示**：根 package.json 已无 `--reporter=basic` 兼容（Vitest 4），若有脚本/CI 引用该 reporter 需更新为默认或 `verbose`。

*报告人：开发子代理 C（可运行性/测试脚本发现）· 2026-12-13*
