# T879 性能与构建体积基线巡检报告

- **日期**：2026-12-11
- **范围**：只读巡检，未改代码、未 commit/push、未实跑完整 `next build`
- **结论可信度标注**：
  - 【实跑】= 本次真实执行的命令输出
  - 【产物实测】= 对现有 `.next` 产物（2026-10-21 构建，BUILD_ID `BRcYE_du1bIgL9dUcjXhV`）的实测，非当前代码状态
  - 【静态推断】= 基于 `package.json`/源码引用的推断，未经构建验证

## 0. 为什么未实跑 next build（【实跑】核查后决策）

1. 仓库有构建守卫 `scripts/build-guard.sh`（源于 2026-10-26 生产事故：并发 build 自相残杀 + 打满 8G 内存致整机用户态饿死）。本次执行 `precheck`：可用内存 4580MB（阈值 1200MB ✔）、磁盘可用 25%（阈值 12% ✔）、swap 已用 1509/4095MB、无构建进程——预检本身通过。
2. 但当前 `git status` 有多处未提交改动（`.env.example`、`.gitignore`、`7zi-frontend/package.json` 等，属其他 worker 在制品），此刻 build 产物无法代表任何已提交状态。
3. 现有 `.next` 是唯一基线产物（Oct-21），实跑 build 会覆盖它；且 8GB 机器跑 2545 文件的全量构建有内存风险（守卫默认超时 1800s）。
4. 结论：本报告所有 bundle 数字来自 **Oct-21 旧产物**，仅作基线参照；代码已持续演进（HEAD `eb4e0c1a17`，12-10），数字可能漂移。下次干净窗口应实跑 `npm run build:analyze:check` 刷新基线。

## 1. 已有工具盘点（避免重复造轮子）

| 工具 | 位置 | 用途 |
|------|------|------|
| `npm run dep:check` | package.json | madge 循环依赖（**有缺陷，见 §2**） |
| `npm run check:deps` | package.json | madge 全量（带 ts,tsx 扩展名，411 别名警告） |
| `npm run build:analyze` | package.json | `@next/bundle-analyzer`（ANALYZE=true） |
| `npm run build:check` | package.json | build + `scripts/check-bundle-size.mjs`（单 chunk ≤250KB、server entry ≤300KB） |
| `scripts/build-guard.sh` | scripts/ | 构建预检/互斥锁/现场报告 |
| `scripts/analyze-test-complexity.js` | scripts/ | 测试复杂度（`test-complexity-analysis.json`，769 个测试文件） |

## 2. 循环依赖清单【实跑】

### 2.1 脚本缺陷（最重要发现）

`npm run dep:check`（`madge --circular src/`）**只扫描了 2 个文件**就报“无循环依赖”，exit 0——因为 madge 默认扩展名不含 `.ts/.tsx`，本仓 src 2541 个 ts/tsx 文件几乎全被漏检。**该门禁目前形同虚设**，任何依赖此脚本的 CI/守卫结论都不可信。

### 2.2 正确口径的结果：5 个循环依赖

执行 `npm run check:deps`（`madge --warning --circular --extensions ts,tsx src/`，处理 2545 文件）：

| # | 循环链 | 模式 |
|---|--------|------|
| 1 | `components/workflow/WorkflowEditorEnhanced.tsx` > `components/workflow/index.ts` | barrel 反向引用实现 |
| 2 | `lib/export/queue/export-queue.ts` > `lib/export/service/export-service.ts` | queue ↔ service 互引 |
| 3 | `lib/monitoring/alert/deduplication.ts` > `lib/monitoring/alert/index.ts` | barrel 环 |
| 4 | `lib/monitoring/alert/index.ts` > `lib/monitoring/alert/rules.ts` | barrel 环 |
| 5 | `lib/performance/root-cause-analysis/IntelligentRCA.ts` > `lib/performance/root-cause-analysis/index.ts` | barrel 环 |

- 模式总结：**3/5 是 barrel（index.ts）re-export 与实现文件互引**；统一修复方向是“实现文件不 import 自家 barrel，barrel 只单向 re-export”。
- ⚠️ 下界警告：madge 跳过了 **411 个文件**（`@/` 路径别名无法解析，全为别名警告）。5 是**下界**，真实环数可能更多；建议给 madge 配 tsconfig paths 后复测。
- 修复 #2（export queue/service）超出 barrel 模式，需看调用方向把单边依赖去掉。
- 本报告仅列清单，不修复（只读任务）。

## 3. Bundle 基线数字【产物实测，Oct-21 构建】

执行现有 `node scripts/check-bundle-size.mjs` 于 Oct-21 `.next`：

| 指标 | 数值 | 阈值/参照 |
|------|------|----------|
| 客户端 chunks 总量 | 79 个，3.53 MB（未 gzip） | — |
| 最大 chunk | **1019.02 KB** `0kczzmm-a55_h.js` | 上限 250KB，超 **4.2×** ❌ |
| 第二大 chunk | **339.40 KB** `1id9_ixmanwbv.js` | 超 **1.39×** ❌ |
| 最大 CSS | 234 KB（`0tuw11q4h21-6.css`） | 临界内（250KB） |
| 中位 chunk | 14.45 KB | 健康 |
| 超限文件 | 2 个 | `check-bundle-size.mjs` 判定 ❌ Some bundles exceed |

交叉验证：`BUNDLE_ANALYSIS_20261020.md`（Oct-20 同代产物）记录 76 chunks / ~3.4MB / 最大 1020KB——与本次实测基本一致，基线可信但**已过期约 7 周**，需刷新。

`.next` 总体积 748MB，构成：cache 389MB、standalone 267MB、server 88MB、static 仅 4MB。客户端真实下发 JS 约 3.5MB（未 gzip，gzip 后约 1MB），其余绝大部分是构建缓存与 standalone 服务端追踪产物，不进浏览器。

### 3.1 最大 chunk 定性【产物实测 + 静态推断对账】

- `0kczzmm-a55_h.js` 1019KB：含 React scheduler 代码，字符串命中 `three`（2 次）、`react-three`（1 次）。结合 Oct-20 报告标注为 THREE.js、以及源码唯一消费点 `KnowledgeLatticeScene.tsx`（`@react-three/fiber` + `drei` + `three`），判定为 **three 全家桶 chunk**。该组件已在 `KnowledgeLattice3D.tsx:6` 用 `next/dynamic` 懒加载——所以它是“超限但不在首屏”的正确懒加载大块，不计性能事故，但 250KB 阈值对它应单独豁免或拆分（three-stdlib 29MB 混在内）。
- `1id9_ixmanwbv.js` 339KB：字符串命中 `recharts`（1 次）。recharts 有 13 个组件在使用，`optimizePackageImports: ['recharts']` 已配置（next.config.ts:151）。【静态推断】此 chunk 是 recharts 公共块。
- ⚠️ **纠正历史报告误判**：`BUNDLE_ANALYSIS_20261020.md` 称第二大块 325KB 是 “ECharts/zrender”，但当前 `package.json` 无 echarts 依赖、源码无 `from 'echarts'` 引用（【静态推断】，rg 实查无命中）。Oct-20 的 325KB 块在当前代码下已不成立，历史文档的 ECharts 优化建议（P1）应作废，勿据此开工。

### 3.2 standalone 膨胀（部署体积，非浏览器体积）【产物实测】

`.next/standalone/` 267MB，目录清单含 `7zi-frontend/`、`7zi-backend/`、`botmem/`、`vendor/` 子目录，像是把同仓多副本/兄弟项目整包追踪进去了，同时 `.env.production` 也出现在追踪根下。`next.config.ts:17` 只有 `output: 'standalone'`，未见 `outputFileTracingRoot` 收敛。部署体积与密钥泄漏面都要单独治理（本报告只标记，不动配置）。

## 4. 依赖体积与重复依赖

### 4.1 node_modules 构成【实测】

- 总量 3.6GB，其中 `.pnpm` 虚拟存储 1.7GB。
- 磁盘占用 Top（`.pnpm` 实测）：next 214MB、@next/swc 99MB、onnxruntime-node 93MB、jscpd 二进制 47MB、@xenova/transformers 45MB、lucide-react 44MB、three 38MB、hls.js 32MB、date-fns 31MB、three-stdlib 29MB、jspdf 29MB、@sentry/cli 21MB、exceljs 23MB×2 版本 等。
- 注：pnpm 硬链接下这些是磁盘占用上限口径，真实增量占用更小；且大部分是 dev/构建期依赖，不等于进 bundle。bundle 真正相关的是 §3。

### 4.2 重复依赖与可疑项【静态推断，rg 引证】

| 候选 | 证据 | 判定 |
|------|------|------|
| `lodash` + `lodash-es` 双装 | 源码业务代码 0 处真实 import（仅测试与漏洞字典字符串命中）；next.config.ts 已把 `lodash` alias 到 `lodash-es` | 运行时死重。【静态推断】可删 `lodash`，保留 `lodash-es`（alias 目标），需先验证构建 |
| `exceljs@3.10.0`（根）+ `exceljs@4.4.0`（7zi-frontend/ 子副本） | pnpm-lock.yaml 两版本并存；根仓源码用 `await import('exceljs')` 8 文件（API 导出/导入解析） | 同仓多副本各带一份，非根仓内重复打包；根仓只用 3.10.0。治理在多副本同步层，不在本仓 bundle |
| `three` + `@react-three/fiber` + `@react-three/drei`（含 three-stdlib 29MB） | 仅 `KnowledgeLatticeScene.tsx` 一处消费，已 dynamic 懒加载 | 体积大但隔离正确；禁止其他页面静态 import（守住懒加载边界） |
| `jspdf`（29MB）+ `html2canvas` | jspdf 仅 `lib/export/formats/pdf-exporter.ts:7` 一处；html2canvas 源码 0 真实 import（仅注释提及） | 【静态推断】html2canvas 可评估移除；jspdf 应保持在导出路径懒加载内（核实其引用方是否已 dynamic） |
| `recharts`（13 文件使用） | 已配 optimizePackageImports | 339KB 公共块在预期内；进一步优化靠按图表类型拆分，非删包 |
| `dompurify` + `isomorphic-dompurify` 双包 | 两者均在 dependencies | isomorphic-dompurify 已依赖 dompurify，后者多为传递依赖；包体小，低优先核查 |
| `socket.io-client`（16 文件用）+ devDep `socket.io` | 客户端/服务端分离合理 | 正常，不动 |
| `@sentry/nextjs` 10.78 | `.pnpm` 含 @sentry/cli 21MB + server-utils 20MB | 构建期上传 sourcemap 的 cli 不应进生产镜像（Dockerfile 层确认）；运行时包本身合理 |
| `bull` + `ioredis` + `redis` 三件套 | 均在 dependencies | 队列用 bull+ioredis、redis 客户端并行存在【静态推断】可核查 redis 是否仅被 ioredis 内部或个别脚本使用 |

说明：以上“可移除/可收敛”均为静态推断，本任务不执行任何安装/卸载；动手前必须在干净窗口实跑 build + 测试验证。

## 5. 现有产物其它问题

### 5.1 历史文档已过期/误判【静态推断】

- `BUNDLE_ANALYSIS_20261020.md` 的 ECharts 325KB 与 P1 建议：当前无 echarts 依赖，应作废（见 §3.1）。
- `docs/reports/BUNDLE_OPTIMIZATION_REPORT.md` 为 2026-03-29 文档，其中“切到 Webpack（Turbopack 不兼容）”等结论与当前两套脚本（turbo/webpack 并存）不一致，仅作历史存档，不宜再引用。
- `react19-detailed-analysis.json` / `react19-fix-plan-detailed.json` 为 3 月产物，与 React 19.3 当前口径脱节；如仍被引用应重新生成或标记过期。

### 5.2 测试基线【产物实测】

`test-complexity-analysis.json`（12-09 生成）：769 个测试文件分级，最高复杂度文件为 `src/lib/health-monitor/__tests__/health-monitor.test.ts`（2562 行、250 用例、complexity 525.62），次之为 enhanced-anomaly-detector-advanced（333.07）、VisualWorkflowOrchestrator（307.4）。测试体量大是全量 test:run 耗内存的原因之一，与生产 bundle 无关，但拖累 CI 时长。

## 6. 优化建议（按收益/风险排序）

| 优先级 | 建议 | 预计收益 | 风险 | 依据类型 |
|--------|------|----------|------|----------|
| P0 | 修复 `dep:check` 脚本：补 `--extensions ts,tsx`（或改用 check:deps 口径），并给 madge 配 tsconfig paths 消除 411 别名跳过；把 5 个已知环纳入逐个修复清单 | 门禁恢复有效，避免环继续扩散；成本低 | 低（只改脚本+逐个小步修环） | 【实跑】 |
| P0 | 在干净窗口实跑 `npm run build:analyze:check` 刷新基线（先 `bash scripts/build-guard.sh precheck`），替换 Oct-21 过期数字；对比新旧 chunk 列表 | 得到可信的当前基线，后续所有优化决策有据 | 低（需约 1800s 窗口+内存水位确认） | 【实跑】 |
| P1 | standalone 收敛：给 `outputFileTracingRoot` 设为项目根，排除同仓兄弟目录（7zi-frontend/、botmem/ 等）与 `.env.production` 进入部署产物；核查 Dockerfile 拷贝范围 | 部署镜像从 267MB 量级大幅下降；减少密钥进镜像面 | 中（需验证生产启动不受影响，建议先在测试机验证） | 【产物实测】+【静态推断】 |
| P1 | 移除 `lodash`（保留 `lodash-es` 与现有 alias 配置）；业务代码零真实引用，仅测试/字符串命中 | node_modules 与锁定文件瘦身；无运行时收益（已 alias） | 低（删后跑构建+测试验证） | 【静态推断】 |
| P1 | 评估移除 `html2canvas`（源码零真实 import）；核实 `jspdf` 仅在导出路径懒加载 | 潜在移除 1 个重包的锁定体积；首屏无变化 | 低-中（需确认无动态字符串引用） | 【静态推断】 |
| P2 | largest chunk 阈值治理：对 three 1019KB 这类已正确懒加载的大块在 check-bundle-size.mjs 中显式豁免/分组阈值（而非放宽全局上限）；对 recharts 339KB 块评估按页面再拆 | 守卫输出可读，避免“狼来了”掩盖真超限 | 低 | 【产物实测】 |
| P2 | 守住 three 懒加载边界：CI 或 lint 禁止 knowledge-lattice 之外静态 import `@react-three/*`/`three` | 防止 1MB 块被误拉进首屏 | 低 | 【静态推断】 |
| P3 | 清理历史误导文档（ECharts 报告、3 月 react19 分析、Webpack/Turbopack 旧结论）加“已过期”头注或移入 archive | 减少后续 agent/人按错误基线开工 | 极低 | 【静态推断】 |

## 7. 结论分级汇总

- **实跑得出**：dep:check 只扫 2 文件系脚本缺陷；check:deps 全量 5 环 + 411 别名跳过；build-guard precheck 本机当前通过（4580MB 可用）；git 工作区有他人未提交改动（故不实跑 build）。
- **产物实测（Oct-21）**：79 chunks/3.53MB、最大 1019KB 与次大 339KB 两处超 250KB 阈值、CSS 234KB、`.next` 748MB 构成、standalone 267MB 混入兄弟目录与 `.env.production`、node_modules 3.6GB 构成。
- **静态推断**：lodash 双包可删一份、html2canvas 疑似未用、jspdf 应核实懒加载、bull/ioredis/redis 三件套可核查、历史 ECharts 报告已过期、standalone 收敛（outputFileTracingRoot）可大幅瘦身部署镜像。以上均需在干净窗口实跑 build/测试验证后才可执行，本报告未做任何改动。

## 8. 附：本次实跑命令清单（可复现）

```bash
npm run dep:check            # 只扫 2 文件、误报无环（已实跑）
npm run check:deps           # 2545 文件、5 环、411 别名跳过（已实跑）
node scripts/check-bundle-size.mjs   # 对 Oct-21 .next：2 超限（已实跑）
bash scripts/build-guard.sh precheck .  # ✔ 通过，4580MB 可用（已实跑）
# 未执行：npm run build / build:analyze（理由见 §0）
```

*报告完。本任务为只读巡检：未修改源码、未安装/卸载依赖、未 commit/push；唯一写入为本报告文件。*
