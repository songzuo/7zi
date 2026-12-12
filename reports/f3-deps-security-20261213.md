# F3 依赖安全与过期盘点（只读审计，正式结论版）

- 日期：2026-12-13
- 工作目录：`/root/.openclaw/workspace`
- 范围：根 `package.json`、`7zi-frontend/package.json`、`botmem/package.json`、`vendor/szspd-ecommerce/package.json`（四者 `name` 均为 `7zi-frontend`）
- 约束遵守：只读 `package.json` 与静态搜索；未执行 install / 卸载 / `audit --fix`；未输出任何凭据值。漏洞检查仅跑根包 `npm audit --omit=dev --json`（90s 超时，报告级）。

## 1. 四清单概览

| 清单 | 路径 | version | packageManager | 依赖数(dep+dev) |
|---|---|---|---|---|
| root | `package.json` | 1.14.4 | `pnpm@10.32.1` | 79 |
| 7zi-frontend | `7zi-frontend/package.json` | 1.14.4 | （无） | 91 |
| botmem | `botmem/package.json` | 1.14.4 | `pnpm@10.32.1` | 82 |
| vendor | `vendor/szspd-ecommerce/package.json` | 1.14.1 | （无） | 84 |

结论：四份同名清单并存，root 与 botmem 最接近（版本多一致）；`7zi-frontend/` 为另一套较旧/分叉清单（含独有 @tiptap/@storybook/i18next 等，91 个依赖）；vendor 最旧（1.14.1），多项落后一个大版本区间。

## 2. 版本漂移表（同名依赖版本范围不一致者，共 65 项）

> 仅列不一致项；一致项略。空缺表示该清单无此依赖。

| 依赖 | root | 7zi-frontend | botmem | vendor | 风险 |
|---|---|---|---|---|---|
| next | ^16.5.1 | ^16.4.2 | ^16.5.1 | ^16.2.4 | **高-框架** |
| react / react-dom | ^19.3.1 | ^19.2.5 | ^19.3.1 | ^19.2.4 | **高-框架** |
| @next/bundle-analyzer | ^16.5.1 | ^16.2.6 | ^16.5.1 | ^16.2.1 | 中-构建 |
| eslint-config-next | ^16.5.1 | — | ^16.5.1 | ^16.2.1 | 中 |
| eslint | ^9.39.5 | 10.1.0 | ^9.39.5 | ^9 | **高-构建大版本分叉** |
| typescript | ^5.9.3 | ^5.9.3 | ^5.9.3 | ^5 | 低（范围宽） |
| vite | ^8.4.2 | ^8.3.4 | ^8.4.2 | ^8.0.8 | 中-构建 |
| @vitejs/plugin-react | ^6.3.1 | ^4.7.0 | ^6.3.1 | ^6.0.1 | **高-大版本分叉(7zi-frontend)** |
| vitest / @vitest/coverage-v8 | ^4.1.12 | ^5.0.5 | ^4.1.12 | ^4.1.2 | **高-大版本分叉方向相反** |
| @jest/globals | ^27.5.1 | — | ^27.5.1 | ^30.3.0 | **高-大版本分叉(vendor)** |
| jsdom | ^29.1.1 | ^24.1.3 | ^29.1.1 | ^29.0.1 | 中-大版本(7zi-frontend) |
| @testing-library/react | ^16.3.3 | ^14.3.1 | ^16.3.3 | ^16.3.2 | 中 |
| @types/node | ^25.9.12 | ^20.19.39 | ^25.9.12 | ^25.5.0 | **高-类型/运行时基线分叉(7zi-frontend)** |
| @types/react / react-dom | ^19.3.3/^19.3.0 | ^19.2.14/^19.2.3 | 同root | ^19 | 低-中 |
| bull | ^4.16.5 | — | ^4.16.5 | ^1.1.3 | **高-大版本分叉(vendor，-3)** |
| nodemailer | ^10.6.4 | ^8.0.11 | ^10.6.4 | — | **高-大版本分叉(7zi-frontend)** |
| exceljs | ^3.10.0 | ^4.4.0 | ^3.10.0 | ^3.4.0 | **高-大版本分叉(7zi-frontend反超)** |
| @hono/node-server | ^2.1.11 | — | ^2.1.11 | ^1.19.14 | 中-大版本(vendor) |
| glob | >=14.0.6 | — | ^13.0.7 | ^13.0.6 | 中（root用下限式范围） |
| @tailwindcss/postcss | ^4.3.5 | ^4.2.2 | ^4.3.5 | ^4.2.2 | 低-中 |
| postcss | ^8.5.34 | ^8.5.31 | ^8.5.34 | ^8.5.28 | 低 |
| @playwright/test | ^1.65.2 | ^1.59.1 | ^1.65.2 | ^1.58.2 | 中-测试工具 |
| sharp | ^0.35.6 | — | ^0.35.6 | ^0.34.5 | 中-原生 |
| better-sqlite3 | ^12.11.1 | ^12.8.0 | ^12.11.1 | ^12.8.0 | 中-原生 |
| isomorphic-dompurify | ^3.19.0 | — | ^3.19.0 | ^3.6.0 | 中（滞后多） |
| @sentry/nextjs | ^10.78.0 | — | ^10.78.0 | ^10.44.0 | 中 |
| next-intl | ^4.17.0 | — | ^4.17.0 | ^4.9.1 | 中（vendor 滞后） |
| zod | ^4.6.7 | ^4.6.7 | ^4.6.7 | ^4.3.6 | 低-中 |
| @modelcontextprotocol/sdk | ^1.32.2 | — | ^1.32.2 | ^1.27.1 | 低 |
| hono | ^4.13.24 | — | ^4.13.24 | ^4.12.14 | 低 |
| 其余一致性漂移（patch/minor级） | 见附注 | | | | 低 |
| dompurify, fuse.js, handlebars, ioredis, jose, jszip, lru-cache, lucide-react, msw, react-is, recharts, socket.io(-client), supertest, tailwind-merge, uuid, web-vitals, yjs, zustand, @react-three/drei/fiber, @xyflow/react, @types/* 多项, eslint-plugin-storybook, js-yaml(root 4.3.3 固定 vs vendor ^4.3.2), babel-plugin-react-compiler(root/botmem/vendor 1.0.0 固定 vs 7zi-frontend ^1.0.0) | 均属 minor/patch 范围差异，vendor 与 7zi-frontend 普遍落后于 root/botmem | | | | 低 |

### 最高风险项（框架/构建工具类，优先处理）
1. **next / react / react-dom**：四清单跨 ^16.2.x–^16.5.x 与 19.2.x–19.3.x，vendor 与 7zi-frontend 落后；框架漂移直接影响构建与运行时行为一致性。
2. **大版本分叉**：eslint（9 vs 10.1.0 固定）、@vitejs/plugin-react（4.7 vs 6.3）、vitest（4 vs 5，方向相反）、@jest/globals（27 vs 30）、bull（1 vs 4）、nodemailer（8 vs 10）、exceljs（3 vs 4）、jsdom（24 vs 29）、@types/node（20 vs 25）。同一仓库不同副本跑不同大版本，测试/构建结果不可比。
3. **glob 范围风格不一致**：root `>=14.0.6`、botmem `^13.0.7`、vendor `^13.0.6`，易在不同包管理器下解析出不同主版本（另有 pnpm overrides 抬升至 >=14.0.6，见 §3）。

## 3. 双锁文件结论（根目录）

现状（均被 git 追踪）：
- `package-lock.json`：689K，2026-12-12 14:54，`lockfileVersion: 3`（npm）。
- `pnpm-lock.yaml`：460K，2026-12-13 01:08，`lockfileVersion: '9.0'`（pnpm），且时间更新、与当前 `package.json` 同步。
- 根 `package.json` 的 `packageManager`：**`pnpm@10.32.1`**；botmem 同为 `pnpm@10.32.1`；7zi-frontend 与 vendor 无该字段。
- 根目录另有 `.npmrc`（`enable-pre-post-scripts=true`）与 `pnpm-workspace.yaml`（含 overrides/allowBuilds，注释明确 pnpm 12 起不再读 package.json 的 pnpm 字段）。子目录另有独立锁：`7zi-frontend/pnpm-lock.yaml`、`botmem/package-lock.json`（与根的双锁问题叠加）。

结论与建议（唯一 lock 策略）：
- **以 pnpm 为唯一包管理器**：`packageManager: pnpm@10.32.1` 已声明，根 `pnpm-lock.yaml` 更新且 `pnpm-workspace.yaml` 承载 overrides，方向明确。
- 建议（待人工确认后执行，本审计不执行）：删除/停用根 `package-lock.json`（及 botmem 的 `package-lock.json` 若 botmem 归属 pnpm），CI/部署统一 `pnpm install --frozen-lockfile`；在子清单补齐 `packageManager` 或明确其为非独立构建副本、禁止单独 install。保留双锁只会让 npm 与 pnpm 解析结果分叉、审计口径不一致（本次 `npm audit` 即基于 npm 侧 lock/node_modules，与 pnpm 声明不一致——见 §4 标注）。

## 4. 已知漏洞迹象（只读审计）

- 范围：**仅根包**，`npm audit --omit=dev --json`，超时 90s，报告级，无 `--fix`。`node_modules` 已存在。
- 结果：共 1 项，**moderate ×1**（info/low/high/critical 均为 0）；依赖规模 prod 820 / dev 487 / total 1413。
  - `terser`（传递依赖，isDirect=false）：GHSA-6jpm-p5cq-9q44，CWE-540，CVSS 5.3，受影响范围 `>=5.0.0 <5.51.3`，当前节点 `node_modules/terser`（5.0.0–5.51.2），`fixAvailable: true`。影响为 sourcemap sourcesContent 泄漏，属构建产物信息泄漏，非直接运行时 RCE。
- 局限标注：(1) 此为 npm 口径（基于 `package-lock.json`/`node_modules`），与 §3 的 pnpm 唯一-lock 方向不一致，pnpm 侧实际解析树可能不同；(2) 未跑 `pnpm audit`、未覆盖 7zi-frontend/botmem/vendor 子包；(3) `pnpm-workspace.yaml` 已有 overrides 抬升多项安全下限（brace-expansion、flatted、ws、postcss、esbuild 等），npm audit 未计入该口径。后续应以 pnpm 为准重跑一次只读 `pnpm audit` 再定级。
- 未发现 critical/high，整体近况良好；主要风险不在已知 CVE，而在四清单漂移与双锁导致的口径漂移。

## 5. 未使用依赖粗筛（静态引用，粗筛迹象、需复核）

方法：对根 `package.json` 79 个依赖，在根 `src/` 内用递归全文搜索依赖名字符串（`rg -F`），无命中记为粗筛候选。共 **26 项**无 `src/` 命中。**以下仅为粗筛迹象，不作删除断言**——其中多为类型包（@types/*，由 TS 编译期引用）、构建/工具链插件（由配置而非 src 引用）、测试库（由测试目录引用），极可能误报。

| 依赖 | 版本(root) | 粗筛备注（需复核方向） |
|---|---|---|
| @types/react, @types/react-dom, @types/node系外 | ^19.3.3 / ^19.3.0 | 类型包，预期误报 |
| @types/better-sqlite3, @types/express, @types/nodemailer, @types/supertest | ^7.6.13/^5.0.6/^7.0.12/^7.2.1 | 类型包，预期误报 |
| @tailwindcss/postcss, postcss | ^4.3.5 / ^8.5.34 | 由 CSS/PostCSS 配置引用，预期误报 |
| @next/bundle-analyzer, babel-plugin-react-compiler, @babel/plugin-transform-modules-systemjs, @rollup/plugin-terser | ^16.5.1 / 1.0.0 / 7.29.4 / 1.0.0 | 构建配置引用，预期误报（需核 next.config / babel 配置） |
| @vitejs/plugin-react, eslint-config-next, eslint-plugin-storybook, prettier, prettier-plugin-tailwindcss | ^6.3.1 / ^16.5.1 / ^10.6.10 / ^3.8.1 / ^0.7.4 | 工具链配置引用，预期误报 |
| @testing-library/dom, supertest, @jest/globals | ^10.4.2 / ^7.3.2 / ^27.5.1 | 测试目录引用（不在 src/ 粗筛范围），预期误报 |
| **@ducanh2912/next-pwa** | ^10.2.9 | 需复核：若 next.config 未引用则可能是真冗余 |
| **@hono/node-server** | ^2.1.11 | 需复核：服务端入口可能在他处，需全仓搜索确认 |
| **jsonwebtoken** | ^9.0.3 | 需复核：可能与 jose 并存的旧实现残留 |
| **fast-uri, ip-address, react-is** | ^4.2.4 / ^10.7.7 / ^19.3.1 | 需复核：多为传递/对齐用途，可能仅为锁版本或 peer 对齐而显式声明 |

## 6. 建议处理顺序（不执行，供决策）

1. **先定唯一清单与唯一 lock**：确认 root 为权威清单，pnpm 为唯一包管理器；决定 7zi-frontend/ 与 vendor/ 两份同名清单的定位（归档只读副本 / 删除 / 明确禁止单独 install），并清理对应多余 lock 文件（根 package-lock.json、botmem/package-lock.json）。此步不解决，后续升级与审计口径永远不一致。
2. **对齐框架与构建大版本**：以 root 为基线统一 next/react/eslint/vite/vitest/@vitejs/plugin-react/@types/node 等大版本分叉项；vendor 作为最旧副本优先退役或整表同步，不做逐项打补丁。
3. **重跑 pnpm 口径审计**：在统一 lock 后跑只读 `pnpm audit` 复核 §4 的 terser 项与 overrides 覆盖情况，再决定是否升级；本次 npm 口径的 1 项 moderate 可暂列观察，不急于修复。
4. **复核粗筛清单**：按 §5 备注逐项查配置/测试/全仓引用，重点核 @ducanh2912/next-pwa、jsonwebtoken、@hono/node-server；类型包与工具链项默认保留。确认真冗余后再走删除流程（本审计未删除任何依赖）。
5. **防复发**：同名四清单问题根源是多副本同步，建议在同步规范中增加「清单/锁文件以 root 为唯一权威、子副本禁止独立 install」的检查项。

## 附：审计方法与边界
- 版本漂移：脚本读取四份 package.json 的 dependencies+devDependencies 比对范围字符串，未解析实际安装版本，未跑 install。
- 漏洞：仅 `npm audit --omit=dev --json`（根包，90s 超时，exit=1 因存在漏洞），未跑 pnpm audit，未覆盖子包。
- 未使用：仅根清单 × 根 `src/` 字符串粗筛（26/79 无命中），未查配置/测试/全仓引用，故全部标注为粗筛迹象、需复核。
- 全程只读，未修改任何源码、未安装/卸载包、未输出凭据。
