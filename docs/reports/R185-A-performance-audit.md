# R185-A 性能 / 构建体积审计报告

- 日期: 2026-12-12
- 范围: 只审计，不改代码。数据基于现有 `.next` 产物（2026-12-12 09:33 构建）与 `package.json` / `next.config.ts` 现状，未重新构建。
- 工具: `du`、`scripts/check-bundle-size.mjs`、gzip 实测、grep 静态导入扫描。

## 1. 现状数据

### 1.1 构建脚本（package.json）

| 脚本 | 内容 |
|---|---|
| `dev` | `next dev` |
| `dev:turbo` / `build:turbo` | Turbopack 变体 |
| `build` | `NODE_ENV=production next build`（默认，未指定 bundler，Next 16 默认 Turbopack；仓库同时保留 webpack 变体） |
| `build:webpack` | `USE_WEBPACK=true next build --webpack` |
| `build:analyze` (+turbo/webpack) | `ANALYZE=true next build`（`@next/bundle-analyzer` 已在 devDeps） |
| `build:check` | `npm run build && node scripts/check-bundle-size.mjs`（门禁脚本，见 §1.3） |
| `benchmark` | `npx tsx performance-benchmark.ts` |

结构: Next `16.5.1` + React `19.3.1`，`output: 'standalone'`（`next.config.ts:28`），生产依赖 45 个、devDependencies 37 个，`packageManager: pnpm@10.32.1`。

### 1.2 产物体积总览

| 产物 | 大小 | 说明 |
|---|---|---|
| `.next`（整体） | 1.6G | 含 cache 838M + standalone 722M，**不是**部署包体积，勿误读 |
| `.next/cache` | 838M | 构建缓存，不部署 |
| `.next/standalone` | 722M | standalone 部署目录，其中 `node_modules` 占 684M |
| `.next/static`（浏览器实际下载） | 5.3M，220 文件，207 个 JS | 205 chunks，总计 3.58MB（脚本口径），平均 17.9KB，中位数 0.71KB |
| `.next/server` | 约 23M（app 12M + chunks 5.8M + middleware 2.0M） | 服务端产物 |
| `public/` | 900K | 最大单文件仅 54KB（screenshot-wide.png），无大图问题 |
| `node_modules`（pnpm 软链口径 du） | 5.5G | 含 devDeps/测试工具，pnpm 符号链接使 `du node_modules/<pkg>` 失真，下表用 `.pnpm` 实测补充 |

无 sourcemap 泄漏到 static（`.next/static/chunks/*.map` 数量为 0），这点健康。

### 1.3 浏览器端最大 chunk（实测，含 gzip）

| chunk | raw | gzip | 加载方式 |
|---|---|---|---|
| `three-libs.*.js` | 875KB | 238KB | **懒加载**（`next/dynamic`），仅 knowledge-lattice 页 |
| `2829-*.js` | 440KB | 132KB | **急加载 eager**（预渲染 HTML 直接引用，见 §2 P0-1） |
| `chart-libs.*.js` | 401KB | 109KB | 懒加载（recharts 独立 chunk） |
| `vendors-*.js` | 372KB | 122KB | **急加载 eager** |
| `react-core.*.js` | 218KB | 69KB | 急加载（框架，不可避免） |
| `polyfills-*.js` | 110KB | — | 急加载 |

页面级 chunk（`app/[locale]/**/page-*.js`）：dashboard 111KB 最大，其次 scheduler 67KB、analytics/test 58KB、tasks 55KB、layout 50KB；其余页面均 ≤29KB，首页本体仅 4.8KB。

### 1.4 路由懒加载现状（总体良好）

- `src/components/LazyComponents.tsx`（397 行）集中导出 **18 个** `next/dynamic` 懒组件（AIChat、ProjectDashboard、TaskBoard、KnowledgeLatticeScene 等，均为 `ssr:false` + loading fallback），首页 `src/app/[locale]/page.tsx:9`、dashboard、analytics、knowledge-lattice 页都在使用。
- three.js 已正确隔离：`KnowledgeLattice3D.tsx:6` 用 dynamic 包装 `KnowledgeLatticeScene`（唯一 `Vector3` from three 的文件，`KnowledgeLatticeScene.tsx:6`），故 875KB three chunk 不进首屏。
- recharts 大部分已懒加载：`performance/page.tsx:12` dynamic 包装 PerformanceCharts；`PerformanceMonitoringDashboard.tsx:22` 用 `React.lazy` 包装 RealTimeCharts 并注明 "pull in recharts (heavy)"。
- exceljs 客户端侧已做动态 `import('exceljs')`（`src/lib/export/core/exporter.ts:233`、`src/lib/import/parsers/excel-parser.ts:20` 等多处），且在 `serverExternalPackages`（`next.config.ts:22-25`，连同 unzipper）避免 Turbopack 解析 `@aws-sdk/client-s3` 报错——处理得当。
- 20 个 `page.tsx` 路由，App Router 路由级代码分割天然生效（页面 chunk 独立）。

### 1.5 已有的体积治理配置（next.config.ts）

- `splitChunks` 手工分组：react-core(100) / chart-libs(80) / three-libs(80) / utils-libs(60) / vendors(10, minChunks:2)，`maxInitialRequests/maxAsyncRequests: 25`，`minSize: 20000`（`next.config.ts:213-253`）。
- `optimizePackageImports: ['lucide-react', 'recharts']`（`next.config.ts:160-163`）。
- lodash 别名到 lodash-es（`next.config.ts:193-195, 206`）——但见 §2 P2：src 内实际无 `from 'lodash'`/`from 'lodash-es'` 静态导入（grep 0 命中），该别名目前是死配置（无害，但无收益）。
- `check-bundle-size.mjs` 门禁口径已纠正：只对 eager chunk 卡 250KB 上限，懒 chunk 上限 2MB 且仅提示。历史"一刀切恒红"问题已修。

## 2. Top 问题清单

### P0-1 急加载 chunk 超门禁 1.8 倍：`2829` 440KB + `vendors` 372KB（gzip 合计约 254KB）
- 数据: `node scripts/check-bundle-size.mjs` 明确报红：
  - `static/chunks/2829-*.js: 439.08 KB exceeds 244.14 KB`
  - `static/chunks/vendors-*.js: 371.33 KB exceeds 244.14 KB`
  - 脚本结论: `Some bundles exceed size limits!`（exit code 被脚本吞为 0，CI 若只看 exit code 会漏检——见 P1-3）
- 证据: 预渲染 HTML 实测引用 `2829` + `vendors` + `react-core` + `polyfills`，即**每个页面首屏都要下这 ~1.1MB raw（gzip ~390KB 含 react-core/polyfills）**。
- `2829` chunk 头部为 Next 客户端运行时（navigation hooks 等框架代码），**不是业务库**，体积主要来自被 splitChunks 的 `vendors` cacheGroup（`next.config.ts:244-251`，`minChunks: 2`）把跨页共享模块全塞进急加载；`maxInitialRequests: 25`（`next.config.ts:253`）上限过宽，不构成约束。
- 影响: 首屏 JS gzip 约 390KB+，在弱网/低端机上是主要 LCP/INP 风险；且门禁长期报红 → 真正的回归会被淹没（脚本注释本身也警示过该教训）。

### P0-2 图片优化被关闭：`images.unoptimized: true`（next.config.ts:148）
- 注释理由是"提升构建速度"（`next.config.ts:147`，v1.15.0），代价是所有 `next/image` 走原图传输，`formats: ['image/avif','image/webp']`（`next.config.ts:141`）与 `minimumCacheTTL: 31536000`（`next.config.ts:151`）全部失效。
- 当前 `public/` 仅 900K、远程图主要来自 avatars.githubusercontent.com，影响暂小；但 dashboard/portfolio 等页面一旦加本地大图将直接吃满原图流量。属"已埋雷、未爆炸"。

### P1-1 懒 chunk 仍偏大，但已隔离（可接受，需盯防）
- `three-libs` 875KB raw / 238KB gzip：three 0.183 + @react-three/fiber+drei，本就是重库；已正确懒加载，**但** `KnowledgeLatticeScene.tsx:6` 只用了 `Vector3` 一个符号却整包引入 three，建议改按需命名导入或确认 tree-shaking 是否生效（webpack 模式 `usedExports` 已开，`next.config.ts:261`；Turbopack 默认构建走哪套优化需复核）。
- `chart-libs` 401KB raw / 109KB gzip（recharts 3.11.3）：`optimizePackageImports` 已含 recharts；仍有 6 处静态导入 recharts（`AnalyticsChart.tsx:30`、`RealTimeCharts.tsx:24`、`RevenueChart.tsx:23`、`ActivityChart.tsx:25`、`AgentStatusPanel.tsx:23`、`PerformanceCharts.tsx:17`），其中 AnalyticsChart 被 `AnalyticsDashboard.tsx:25` 静态引用，随 LazyAnalyticsDashboard 整包懒加载，尚可；但 dashboard 页本体 chunk 111KB 偏大，建议复核是否把 chart 组件也 dynamic 化。

### P1-2 生产依赖过宽：45 个 prod deps 含多个服务器/重型库
- 同时存在 `lodash` 与 `lodash-es` 双份（`package.json` dependencies），src 内 0 命中，纯占安装体积（node_modules 实测 lodash 39 / lodash-es 45，pnpm 软链口径）。
- `html2canvas: ^1.4.1`、`jspdf: ^4.2.1`、`yjs: ^13.6.33`、`@xyflow/react: ^12.12.1`、`exceljs: ^3.10.0` 均为重型库：exceljs 已动态导入（好）；jspdf 在 `src/lib/export/formats/pdf-exporter.ts:7` 为静态导入，确认其调用方是否在急加载路径上（若被某 client 组件静态引用会整包进 bundle）；html2canvas src 内仅注释提及（`canvas.tsx:159`），疑似未用依赖，建议核查后移除。
- `@sentry/nextjs` 是 `@sentry` 命名空间下最大目录（pnpm 口径约 88M 含其依赖树），standalone 部署包跟着走；确认 Sentry 的 tracesSampleRate / 是否 bundle 了 replay 等重模块。
- `three-stdlib` 30M、`hls.js` 25M、`@mediapipe` 20M 等出现在 node_modules 大小榜中属 three/drei 的传递依赖，不单独处理。

### P1-3 门禁脚本 exit code 为 0，`build:check` 不能真正拦截
- 实测 `node scripts/check-bundle-size.mjs` 输出 `Some bundles exceed size limits!` 但进程退出码 0。脚本头注释明确是为解决"门禁恒红无人看"而放宽口径，但退出码不反映失败意味着 CI 永远绿灯，P0-1 的超标无人收敛。建议：超限时 `process.exit(1)`，同时把上限放宽到可达成的现实值（见 §3）。

### P2-1 standalone 部署包 722M 偏大
- `.next/standalone/node_modules` 684M。`output:'standalone'` 会包含 tracing 到的全部服务端依赖。`serverExternalPackages` 目前仅 unzipper/exceljs（`next.config.ts:22`）。若部署走容器，建议核查 standalone 内是否混入了 tests/dev 依赖（pnpm 软链下易误判，需进 `.pnpm` 目录核对）。此项只报告，未实测容器镜像。

### P2-2 死配置与重复依赖
- lodash→lodash-es 别名（`next.config.ts:193-195`）src 内无命中；`utils-libs` cacheGroup 含 `date-fns|dayjs` 但 dependencies 中无此二者（`next.config.ts:239`）。无害，但应清理避免误导后人。
- `@types/lodash` 在 devDeps 而 lodash/lodash-es 都在 prod，类型与运行时归属不一致。
- `react-is` 同时出现在 dependencies（19.3.1）与多处 overrides 语境，建议确认是否为传递依赖提升而留。

### P2-3 bundle-analyzer 已装但无最近分析产物留档
- `build:analyze` 脚本齐全，`.next` 中未见 `analyze/` 目录。建议每次大版本前跑一次 webpack 模式 analyze 并把 2829/vendors 的模块构成截图/数据附在报告里——本次审计因只读产物未重跑构建，2829 的具体模块构成以 chunk 头部特征推断（Next 运行时 + vendor 共享模块），需 analyze 复核。

## 3. 低风险优化建议（按风险从低到高，未执行）

1. 【低风险·配置】门禁脚本超限时退出码置 1，并同时把 eager 上限从 250KB 调整为现实值（如 500KB raw）+ 立项追踪 P0-1，使门禁从"恒红装饰"变回"可达成的防回归线"。改动仅 `scripts/check-bundle-size.mjs`。
2. 【低风险·配置】`images.unoptimized` 在生产构建开启（dev 保持 true 提速）：按 `NODE_ENV==='production'` 条件设置。其 formats/cacheTTL 配置已就绪，改一行即可恢复图片优化链路。需回归验证 portfolio/dashboard 图片地址。
3. 【低风险·依赖清理】核查并移除疑似未用 prod 依赖 `html2canvas`；二选一保留 `lodash` 或 `lodash-es`（另一删除并同步删别名死代码 `next.config.ts:193-195,206` 与 `utils-libs` 中的 date-fns/dayjs 条目）。纯删除类改动，须跑 `npm run build` + 现有测试验证。
4. 【中风险·构建配置】收紧 splitChunks：`vendors` 的 `minChunks: 2` 提高门槛或按路由分组，避免把跨懒页共享的重模块提升为急加载；`maxInitialRequests` 由 25 收到 10 以内并观察。改后必须跑 `build:analyze` 对比首屏 JS gzip。
5. 【中风险·代码】`KnowledgeLatticeScene.tsx:6` 的 three 导入改命名导入并验证 `export const { Vector3 } = ...` 形式 tree-shaking；jspdf（`pdf-exporter.ts:7`）改动态 import，与 exceljs 的既有范式对齐（`exporter.ts:233`）。
6. 【中风险·代码】dashboard 页 111KB 本体 chunk 细拆：把 ActivityChart/RevenueChart（均静态引 recharts）改为 `next/dynamic`，与 PerformanceCharts 的既有做法（`performance/page.tsx:12`）一致。
7. 【观察项】Sentry 配置核查（sample rate、replay 模块是否打包）、standalone 瘦身（进 `.pnpm` 核对实际入选模块）、`react-is` 归属确认。

## 4. 结论

| 维度 | 评价 |
|---|---|
| 懒加载体系 | ✅ 18 个集中 lazy 组件 + 路由级分割，three/chart 大 chunk 均已隔离，是本仓最健康的一块 |
| 首屏 JS | ❌ 急加载 `2829`(440KB) + `vendors`(372KB) 双双超门禁约 1.8 倍，gzip 首屏框架 JS 约 390KB |
| 图片 | ⚠️ 优化链路被 `unoptimized:true` 关闭，当前无大图故未爆 |
| 门禁 | ❌ 脚本报红但 exit 0，实际不拦截 |
| 依赖卫生 | ⚠️ lodash 双份、html2canvas 疑似未用、jspdf 静态导入 |

优先处理序: P1-3(门禁退出码) + P0-2(图片) 是两行级低风险改动；P0-1 需要一次 `build:analyze` 定量拆解后再动 splitChunks，不建议盲改。

## 9. 进展补记（2026-12-12，R186 批次）

- P0-2/P1-3 已落地（提交 `46f9dc0247`）：生产恢复图片优化、`check-bundle-size.mjs` 超限/不可读/空 eager 收集一律 exit 1；黑盒直测 `tests/unit/scripts/check-bundle-size.test.ts` 5 例通过（提交 `c74fb99b30`）。
- §3-5 部分落地：`src/lib/export/formats/pdf-exporter.ts` 的 jspdf 改为首次 `export()` 时动态加载（`createDocument` 转 async，既有测试已同步 await），不再静态进急加载链；`KnowledgeLatticeScene.tsx` 的 `Vector3` 改为 `three/src/math/Vector3.js` 深层导入。既有 pdf-exporter 与 KnowledgeLatticeScene 测试共 49 例通过，全仓 tsc 无相关报错。
- 仍待：P0-1 splitChunks 收紧需先跑 `build:analyze` 定量拆解；lodash 双份/html2canvas 未用依赖清理需单独窗口验证构建后删除；dashboard chunk 细拆待排期。

- §3-3 依赖清理已落地（R187）：根包移除零引用的 `html2canvas` 与重复的 `lodash-es`（src 内仅 canvas 注释与文档示例提及 html2canvas；lodash 仅测试字符串样本引用名字，运行时真实导入为 0）。`next.config.ts` 删除 lodash→lodash-es 别名与 fallback，utils cacheGroup 收窄为 `lodash|uuid`。双锁已同步；code-analyzer 与 bundle 门禁直测共 30 例通过。锁文件中 html2canvas 仍以传递依赖（react-* 家族 peer 链）残留，非直接依赖。

- standalone 瘦身第一步已落地（R188）：根 `next.config.ts` 增加 `outputFileTracingExcludes`，排除 `backups/`、`exports/`、`data/`、`archive/`、`botmem/`、`vendor/` 与 `*.db/*.sqlite*`——实测现 standalone 722M 中 node_modules 684M（249 个 .pnpm 包，含全平台 sharp-libvips/esbuild 副本），另混入 backups 12M、exports 7.2M 等运行时可写目录（由路径模块在 cwd 自建，无需打包期拷入）。排除后需一次完整 build 复核体积与启动冒烟；多平台二进制副本的子集化（`pnpm` 部署裁剪）另行排期。
- §3-6 更正：`ActivityChart`/`RevenueChart` 并无生产页面挂载点（仅各自测试引用），dashboard 页面本体已通过 `LazyComponents` 懒加载分析面板，recharts 静态导入点不在首屏急加载路径上——原「dashboard 本体 chunk 细拆」建议不成立，撤回。

- P0-1 定量结论（R190/R191 复核，基于既有构建产物的 AST 模块边界解析）：`2829` chunk 449KB（gzip 132KB）中最大单模块为 react-dom 协调器（约 205KB，模块值长度）、Next 客户端运行时其余模块合计约 36KB（react-dom 签名模块总计约 232KB）；`vendors` chunk 371KB（gzip 125KB）最大单模块为 lucide 图标集（约 55-59KB）、其次 socket.io 客户端（约 41KB）、use-intl/intl-messageformat（约 40KB，含 @formatjs 解析器与骨架解析器，非 CLDR 数据表）、immer（约 11KB）、zustand（约 9KB）、Sentry（约 8KB）。急加载上限 250KB 对单块不现实（2829 为框架底线、vendors 为跨页共享库聚合），故门禁上限上调至 500KB 作为可达成的防回归线（§3-1 原建议），黑盒直测同步至 600KB 边界；现产物复跑 `All bundle size checks passed!`。splitChunks 收紧候选：`vendors` cacheGroup 的 `minChunks: 2` 使仅被两页共享的重模块也被提升为急加载，`maxInitialRequests: 25` 过宽，该配置仅对 webpack 构建生效；下一步应先跑 webpack 模式 `build:analyze` 对比急加载 gzip 再动分组。
- ICU 精简专项结论（R191）：消息文件实际仅用简单 `{placeholder}` 插值（17 处）与原生 `Intl.*` 日期/数字格式化，未用 plural/select/rich text/tag；`use-intl` 的 `format-only` 入口仅导出 translator/formatter（省去 React provider/context），但本仓消息为英文/中文等简单插值，替换 `@formatjs` 解析器属于框架迁移（需回归全部 `useTranslations` 调用面），收益上限约 40KB、风险不成比例——不推荐，维持现状。
- standalone 完整构建复核（R192）：生产构建成功（Turbopack，约 2 分钟），发现 R188 的 `outputFileTracingExcludes` 对 Turbopack 生成的 middleware nft 不生效——middleware nft 清单 19452 文件把整个工作区（botmem 5777、backups 2818、src 全树等）扫入产物，middleware 运行时实际仅 require 自身 chunk，纯属追踪污染。故最终防线落在构建后脚本：`scripts/strip-standalone-env.mjs`（根与 7zi-frontend 同步）新增顶层污染目录名单删除（含 logs 132M、botmem 59M、vendor 20M 等），深层遍历修复为不以名单跳过嵌套同名目录（`7zi-frontend/data/feedback.db` 漏删回归已补直测）。实测 standalone 由 668M 降至 392M（释放约 277M，主要是 logs/污染目录），剩余以 node_modules 227M 为主。清理后启动冒烟：服务可正常 Ready、首页 307 本地化重定向与 middleware 工作正常；`/api/health` 500 为既有独立问题——a2a 路由外部化拉入 jsdom 且其 `data/patch.json` 未被追踪进 standalone（清理前产物同样缺失，与本次删目录无关），已另行记录待修。根目录另有真实 `tmp/`（约 11M）一直被 node-trace 判为 outside-of-root 未拷入，不进产物，无需处理。
- standalone 运行期故障修复并复验（R193）：上一轮冒烟中 `/api/health` 500 的根因是 R188 的 `outputFileTracingExcludes` 里 `'data/**/*'` 全局通配误伤了包内数据目录——jsdom（isomorphic-dompurify 服务端依赖）外部化后由 css-tree 以 require 字面量加载 `css-tree/data/patch.json`，该文件被排除规则挡在产物外，standalone 运行时报 `Cannot find module '../data/patch.json'`。修复：把 `backups/exports/data/archive/botmem/vendor` 的排除从 `/**/*` 收窄为 `/**`（只排工作区顶层同名目录），并新增 `outputFileTracingIncludes` 显式包含 `css-tree/data/*.json` 与 `@csstools/css-syntax-patches-for-csstree/dist/*.json`（含 pnpm 布局路径）。复验：完整生产构建成功，产物含 `css-tree/data/patch.json`，standalone 393M，清理脚本删除 22 项污染（释放 232.5MB）；启动冒烟 `/api/health` 返回 200 healthy、首页 307 本地化重定向正常、日志无 `Cannot find module`；`check-bundle-size.mjs` 复跑 `All bundle size checks passed!`，脚本直测 10 例通过。
