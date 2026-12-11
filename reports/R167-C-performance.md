# R167-C 性能与构建审计（只读）

- 日期：2026-12-11 12:10–12:25（Asia/Shanghai）
- 工作目录：`/root/.openclaw/workspace`（根 `package.json`，应用名 `7zi-frontend@1.14.4`）
- 环境：Node v22.22.1 / npm 10.9.4 / Next.js v16.5.1 / Vitest 4.1.12 / Playwright 1.65.2
- 主机：4 核，内存 7.8Gi（可用约 3.9Gi），磁盘 `/` 145G 已用 77%；审计时 load average 6.5（偏高，有并行 worker 在跑）
- 方法：只读检查脚本定义与配置；实测命令均设 `timeout`，全量过慢项以抽样代替并标注；未改任何源码（`.next` 为既有产物，未触发新构建以避免与并行 worker 冲突）
- HEAD：`38f0c79a8e chore: 同步任务状态记录`

## 结论速览

| 项 | 脚本 | 配置/依赖 | 实测结果 | 判定 |
|---|---|---|---|---|
| lint | `npm run lint`（`eslint`） | `eslint.config.mjs`（flat，上限 Next 16 core-web-vitals+TS，react-hooks v7 规则已降级 warn）存在 | **240s 超时无输出**（exit 124，RSS ~1.0GB，CPU 121%）；抽样 2 文件 4.7s 通过、无诊断 | ⚠️ 全量不可在合理时间内完成，CI lint job 风险高 |
| type-check | `npm run type-check`（`tsc --noEmit`） | `tsconfig.json` 存在，`incremental:true`，`skipLibCheck:true` | **180s 超时无输出**（exit 124）；抽样单文件 9.0s 通过 | ⚠️ 全量超时，增量缓存 `tsconfig.tsbuildinfo` 1.9MB 已存在仍慢 |
| format:check | `prettier --check "**/*.{ts,tsx,js,jsx,json,css}"` | `.prettierrc` 存在 | 抽样失败：`src/lib/utils.ts` 格式不合规（exit 1） | 🔴 存量格式未统一，CI format job 必红 |
| test:run（单测） | `vitest run`，`NODE_OPTIONS=--max-old-space-size=4096` | `vitest.config.mts`（forks 池，maxForks≤8，覆盖率阈值 lines/functions/statements 50、branches 40） | 抽样 `src/types/__tests__/common.test.ts`：**16/16 通过，3.72s** | ✅ 抽样健康；全量未跑（1266 个测试文件量级，需分片，见下） |
| test（watch 变体） | `vitest` | 同上 | 未跑（交互模式） | — |
| test:api | `cd tests/api-integration && npx vitest run` | 目录存在（含 a2a-* 等测试文件） | 未实跑（需服务/环境） | ⚠️ 未验证 |
| test:e2e | `playwright test` | `playwright.config.ts` 等 4 套配置存在；浏览器已装（chromium-1255） | `--list` 成功：**1468 tests / 35 files**；未实跑全量 | ✅ 可收集；全量耗时/通过率未验证 |
| build | `NODE_ENV=production next build` | `next.config.ts` 存在；`.next/` 既有产物（592M，2026-12-11 08:59） | 未触发新构建（只读+避免冲突）；`check-bundle-size.mjs` 对既有产物判定失败（见性能节） | ⚠️ 本轮未验证构建可复现 |
| build:check | `npm run build && node scripts/check-bundle-size.mjs` | 脚本存在 | 静态检查产物：**2 个 chunk 超限** | 🔴 门禁当前会失败 |
| check:deps | `madge --warning --circular --extensions ts,tsx src/` | madge 8.0.0 已装 | **exit 1：5 处循环依赖，415 文件被跳过（未解析 @ 别名）**，59.6s | 🔴 循环依赖存量 + 别名解析不完整 |
| benchmark | `npx tsx performance-benchmark.ts` | 文件存在，为 v1.9.0 时期手写框架 | 未实跑 | ⚠️ 陈旧，未与 CI 性能审计（Lighthouse）打通 |

## 失败/异常项明细

### 1. 🔴 `npm run lint` 全量 240s 超时（exit 124）
- `eslint` 无参数全量扫描根目录；配置 `ignores` 已排除 `**/.next/**`、嵌套子项目、`tests/**`、`e2e/**`、`scripts/**` 及测试文件，但根 `src/`+`app/`（实际为 `src/`，2564 个 ts/tsx 文件、36M）仍需数分钟。
- 抽样 `npx eslint src/lib/utils.ts src/lib/monitoring/prometheus.ts` 4.7s 无输出即通过 → 工具链本身可用，问题是全量规模与主机负载（load 6.5/4 核）。
- CI 影响：`.github/workflows/ci.yml` 的「代码检查」job 直接 `npm run lint`，无分片/无缓存；本地 240s 都跑不完，CI 超时设置若更短将恒红。且新规则已降级为 warn，所以瓶颈纯粹是速度而非报错量。
- 建议（仅建议，未改代码）：给 lint 加 `--cache`、限定 `eslint src/` 显式路径、或在 CI 用分片并行；同时观察 `eslint --debug`/timing 定位最慢规则。

### 2. 🔴 `npm run type-check` 全量 180s 超时（exit 124）
- `tsc --noEmit` 无任何增量提前退出；`tsconfig.tsbuildinfo` 已有 1.9MB，说明此前跑通过，但本次 180s 内未结束（主机负载高亦为因素）。
- 抽样单文件 `npx tsc --noEmit --skipLibCheck src/lib/utils.ts` 9.0s 通过 → 类型环境可用。
- CI 的「类型检查」job 同样整仓 `tsc --noEmit`，风险与 lint 相同。
- 建议：CI 依赖缓存 `tsconfig.tsbuildinfo`、考虑 `tsc -b` 工程引用拆分、或先确认无负载时全量真实耗时再定门禁超时。

### 3. 🔴 `format:check` 抽样即失败
- `npx prettier --check src/lib/utils.ts` → `[warn] src/lib/utils.ts`，exit 1。核心工具文件都不合规，整仓 `format:check`（CI 有此 job）大概率大面积失败。
- `.prettierignore` 存在但未覆盖到该文件。建议：统一跑一次 `format` 并单独提交，或把门禁降级为增量检查（仅改动文件）。

### 4. 🔴 Bundle 超限（既有构建产物，2026-12-11 08:59）
`node scripts/check-bundle-size.mjs`（上限：浏览器 chunk 250KB、entrypoint 300KB）退出失败：
- `static/chunks/29eaeb4dpcsup.js`：**1015.74 KB**（上限 244.14 KB，超 4.2 倍）
- `static/chunks/35rdd584lji9q.js`：**377.56 KB**（超 1.5 倍）
- 其余 chunk 均在限内；`.next/static` 总计仅约 4.0M，但单 chunk 过大说明有巨型依赖被打进同一 chunk（疑似 three/recharts/exceljs/jspdf 等重型库未懒加载拆分，具体归属需 `build:analyze` 确认，本轮未跑）。
- 注意：脚本退出码经管道易被掩盖（本次直接运行确认输出 `❌ Some bundles exceed size limits!`），`build:check` 门禁当前必红。

### 5. 🔴 `check:deps` 检出 5 处循环依赖，且 415 文件未解析
59.6s，exit 1。循环：
1. `components/workflow/WorkflowEditorEnhanced.tsx > components/workflow/index.ts`
2. `lib/export/queue/export-queue.ts > lib/export/service/export-service.ts`
3. `lib/monitoring/alert/deduplication.ts > lib/monitoring/alert/index.ts`
4. `lib/monitoring/alert/index.ts > lib/monitoring/alert/rules.ts`
5. `lib/performance/root-cause-analysis/IntelligentRCA.ts > lib/performance/root-cause-analysis/index.ts`
模式高度一致：实现文件 ↔ 同目录 `index.ts` barrel 互引（2/3/4/5 为 `index` 转发后再被实现引用）。治法通常是实现文件不从 barrel 导入、改直引同级模块。
同时 `Processed 2568 files (415 warnings)` 且大量 `@/...` 别名被列为 Skipped → madge 未配置 `@` 别名/路径映射，结论仅覆盖相对导入部分，存在漏检。
`dep:warn`（`|| true`）与 `prebuild:check-deps`（`|| echo`）都吞失败，等于无门禁；只有 `check:deps` 是硬失败，但 CI 未见调用。

### 6. ⚠️ 构建可复现性未验证
- `.next/` 存在完整产物（`build-manifest.json` 08:59、`static/AYpeFfg85jagOVGUaWrFV/`），但无 `.next/BUILD_ID`（Next 16 Turbopack 产物布局与旧版不同，非异常信号）。
- 本轮按「只读」约束未执行 `npm run build`（会覆盖 `.next/` 且与并行 worker 冲突）。构建脚本本身定义正常（`next build`），`next --version` 正常。
- `build:turbo` / `build:webpack` / `build:analyze*` 变体均存在，未逐一实测。

### 7. ⚠️ 测试规模与分片现状
- 单测文件：`src/` 内 1266 个 `.test/.spec` 文件量级（含嵌套），`tests/` 下 164 个，与 `vitest.config.mts` 的 include（`src/**`、`app/**`、`tests/**`）匹配；`app/` 目录当前不存在（通配落空，无害）。
- CI 已按 shard 1/4~4/4 分片运行 `test:run`，且配置注释记录了历史上 fake-IDB 挂死顶穿 20 分钟的根因与修复（去掉 retry、删伪 `fileTimeout`）。抽样 16 例 3.72s，单文件健康。
- E2E：`playwright test --list` 收集 1468 tests/35 files 无错误；浏览器二进制已装。但 `playwright-report/index.html` 在审计期间被并行 worker 更新（mtime 12:22），全量 E2E 本轮未跑，通过率未验证。
- `test:api`（`tests/api-integration`）依赖后端服务，未实跑，标记未验证。

### 8. ⚠️ 性能常量与脚本陈旧项
- `performance-benchmark.ts` 为 v1.9.0 时期手写微基准框架，与当前 Lighthouse CI（`.github/workflows/performance-audit.yml` + `lighthouserc.json` + `scripts/performance-audit.mjs` 均存在）并行存在、互不打通；建议明确以 Lighthouse 为准，benchmark 脚本或退役或标注弃用。
- Vitest 覆盖率阈值 50/50/40/50 已配置在 `vitest.config.mts`，但 `test:coverage` 全量未跑，实际覆盖率未验证。
- 主机本身：4 核/7.8G 内存同时承担多 worker，`node_modules` 3.6G、`.next` 592M；本轮所有全量命令的超时结论都受负载（load≈6.5）放大，空载下耗时应显著低于本报告数字——建议在低负载窗口复测 lint/type-check 全量再定性。

## 已验证可用（✓）
- ESLint / tsc / Prettier / Vitest / Playwright / madge / check-bundle-size 工具链均已安装且可执行（`node_modules/.bin` 齐全）。
- 单文件 lint 4.7s、单文件 tsc 9.0s、单测文件 16/16 通过（3.72s）、Playwright 测试收集 1468 例无误。
- CI 流水线齐备：lint、format:check、type-check、单测分片、build、E2E 多浏览器、Docker、Lighthouse 性能审计独立 workflow。

## 建议优先级（不属本次执行范围）
1. P0：拆分 1MB 的 `29eaeb4dpcsup.js` chunk（先 `build:analyze` 定位依赖），恢复 `build:check` 门禁。
2. P0：修复 5 处 barrel 循环依赖，并给 madge 配置 `@` 别名，消除 415 文件漏检。
3. P1：全仓 Prettier 格式化一次性对齐（单独提交），或将 `format:check` 改为仅检改动文件。
4. P1：lint/type-check 加缓存与显式路径范围，CI job 设合理超时并在低负载复测基线。
5. P2：退役或更新 `performance-benchmark.ts`，统一到 Lighthouse CI；补跑 `test:coverage` 记录真实覆盖率与阈值差距。

## 未验证清单（明示）
- `npm run build` 及 turbo/webpack/analyze 变体全量构建（只读约束，未执行）
- vitest 全量单测、test:api、test:coverage、E2E 全量执行与通过率
- 全量 lint / type-check 的空载真实耗时与问题总数（本轮均在 load≈6.5 下超时）
