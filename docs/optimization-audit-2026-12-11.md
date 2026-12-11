# 代码优化审计报告（2026-12-11）

> 执行：开发工程师子代理。范围：只读审计 + 一个已落地优化。
> 约束遵守：未 force push / reset --hard / clean，未触碰 `.env*`，未提交（提交由主会话统一处理）。

## 审计基线

- 分支：`main`（审计开始时工作树干净，HEAD=`1d0d52e380` 起步区间）
- 结构：根目录为前端主仓（Next.js 16 / React 19 / TS5），`7zi-backend/` 为
  websocket / workflow-engine 子服务（含 `websocket-service`、`workflow-service` 子目录），
  `docs/` 为文档中心（索引 `docs/INDEX.md`）。

## 已落地优化：合并 7zi-backend 双 ESLint 配置

**文件**：`7zi-backend/eslint.config.js`（修改）；`7zi-backend/eslint.config.mjs`（删除）

### 问题（重复代码 + 配置失效）

1. 同目录并存两份 flat config：`eslint.config.js`（ESM 语法、`globals` 通配，
   2026 年由 `288c81561a` 修改）与 `eslint.config.mjs`（CommonJS 风格、手写 globals，
   停在 `ad41bb3d53`）。ESLint 9 按固定优先级只加载其中一份（`.js`），
   `.mjs` 从未生效，经 `--print-config` 验证确认。
2. 实际加载的 `.js` 把 `**/*.js` 设为 `sourceType:'module'`，但
   `websocket/`、`workflow-engine/` 共 22 个文件全为 CommonJS（`require`/`module.exports`，
   无 ESM 语法）。子服务配置注释已明确指出该坑并各自抽出 commonjs 配置，
   但叶子目录（websocket/、workflow-engine/）仍在误配之下 lint。

### 改法（低风险）

- `.js`/`.cjs` → `sourceType:'commonjs'` + `globals.node/jest`；新增 `.mjs` 专组保持 module。
- 合入 `.mjs` 独有规则 `no-empty: [warn,{allowEmptyCatch:true}]`（`js.configs.recommended`
  已含 `no-empty`，此处放宽空 catch 与既有写法兼容）；
  `.js` 原有 warn 规则（eqeqeq/prefer-const/no-var/no-unused-vars）全部保留。
- 删除未生效的 `eslint.config.mjs`。

### 验证

- `npx eslint websocket/ workflow-engine/` → exit 0（改前改后均 0，规则仅 warn 级；
  `--print-config` 确认 sourceType 已为 commonjs）。
- 本次改动已经主会话 worker 合并提交：`baa244da3b chore(7zi-backend): 合并双 ESLint 配置为按文件类型分组的单一配置`（已核对 diff 内容与预期一致）。

## 审计发现（未改，建议后续处理）

| # | 发现 | 风险/价值 | 建议 |
|---|------|----------|------|
| 1 | `7zi-backend/workflow-engine` 测试在当前环境失败 18 例（196/214 通过）：原因是测试需监听 **3002**，而本机 Grafana 容器占用 3002（`EADDRINUSE`），且测试跑完有 worker 未优雅退出警告 | 环境冲突，非本次改动引入；但 CI 若端口被占会假红 | 测试改用动态端口/固定空闲端口，并在 afterAll 中完整关闭 server |
| 2 | `src/lib/common.ts` 已有 `parseJSON` 安全解析工具，但散落多处手写 `JSON.parse`（`src/lib/audit/middleware.ts`、`src/lib/sse/*`、多个组件）未复用 | 低-中：重复代码且部分无兜底 | 逐处评估，外部输入优先走 `parseJSON` |
| 3 | `7zi-backend/package.json` 未声明 `globals` 依赖却被 `eslint.config.js` 与子服务配置 require（当前靠 node_modules 里传递在场） | 中：升级依赖时可能突然 lint 崩 | 在 devDependencies 显式声明 `globals` |
| 4 | 前端 `package.json` 的 `tsc --noEmit`（`type-check`）等脚本齐备；根目录脚本文件众多，本次未跑全仓 build（耗时大） | — | 后续按需跑 `npm run type-check` |

## 测试结果汇总

- `npx eslint websocket/ workflow-engine/`：✅ exit 0
- `npx jest websocket/`：✅ 10 suites / 128 tests 全过（12s）
- `npm test`（含 workflow-engine）：⚠️ 196/214 通过，18 例因 3002 端口被 Grafana 占用失败，与本次配置改动无关（改动不涉及运行时代码）

## 风险评级

- 本次落地改动：**低风险**。仅改 lint 配置文件，不动任何运行时代码；
  规则均为 warn 级，CI 门禁行为不变（仍 exit 0）；删除的是从未生效的副本。
- 唯一注意：若有外部脚本显式以 `--config eslint.config.mjs` 引用旧文件会报错——
  已在 CI/scripts/package.json 中检索，无此引用。
