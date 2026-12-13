# T-DISPATCH-4 主仓健康巡检报告（2026-12-13）

- 工作区：`/root/.openclaw/workspace`
- 性质：只读巡检。未编辑 `src/app/globals.css`、`AGENTS.md` 及任何业务代码；未执行 `git reset/clean/stash/commit/push`，未 `npm/pnpm install`，未改锁文件。
- Next 版本：`16.5.1`（`node_modules/next/package.json`）；Tailwind：`4.3.3`（`tailwindcss/package.json`），PostCSS 插件 `@tailwindcss/postcss`（`postcss.config.mjs` 在用，无 `tailwind.config.*`）。
- 巡检依据：`node_modules/next/dist/docs/app/getting-started/css.md`（Next 16 globals/Tailwind 接入指南）+ 本仓 `postcss.config.mjs`、`tsconfig.json` 实况。

## 1. globals.css diff 审查（`git diff -- src/app/globals.css`，+13/-0）

改动内容（纯增量，位于文件头部）：

```css
@import 'tailwindcss';
/* T986: ...说明文档片段 dark:bg-[var(--color-blue-900/30)] 污染自动检测导致 dev 500... */
@source not "../../docs";
@source not "../../reports";
@source not "../../memory";
@source not "../../archive";

@import './animations.css';
```

结论：**方向正确、低风险、建议保留提交**，但覆盖范围需补一处（见 §1.3）。

### 1.1 语法与 Tailwind v4 约定

- `@source not "<path>";` 是 Tailwind v4 官方指令，用于从自动源码检测（auto content detection）中排除路径；与 `@import 'tailwindcss';` 并用、无 `tailwind.config` 的 v4/PostCSS 集成相符。
- 相对路径 `../../docs` 等：`globals.css` 位于 `src/app/`，`../../` 解析到仓库根，目标为根下 `docs/reports/memory/archive`。写法正确（注意：`@source` 路径相对 CSS 文件位置，不是相对仓库根；此处 `../../` 不能省略）。
- Next 16 指南（`getting-started/css.md`）与本仓现行接法一致：根布局 import 全局 CSS、webpack/PostCSS 路径用 `@tailwindcss/postcss`。本次 diff 未改变该接法，不涉及 Next 16 破坏性变更。

### 1.2 根因核实（真实存在）

仓库 Markdown 中确有无效任意值片段会被自动检测抓取并生成非法 CSS `var(--color-blue-900/30)`（含 `/` 的 `Delim` 导致 PostCSS 解析失败）：

- `docs/UI_CONSISTENCY_OPTIMIZATION_v150.md:761`、`docs/PWA_ISSUES_20260408.md`
- `memory/2026-04-02-regression-issues.md:95`
- `archive/reports*/...`、`reports/archive/...` 多份历史报告

且 `docs/memory/archive/reports` 均未被 `.gitignore` 忽略、均被 git 跟踪，Tailwind v4 自动检测默认会扫描仓库根下未被忽略的文本文件 —— 注释里描述的污染链成立。**在“被忽略”前提下自动检测本就跳过，不存在该问题；正因为这些目录被跟踪，才必须显式 `@source not`。** 注释表述与事实一致。

### 1.3 风险与缺口（非阻塞）

1. **覆盖缺口：`botmem/` 未被排除（中风险）**。`botmem` 里同样有多份含该片段的文档（`botmem/docs/reports/...`、`botmem/memory/...`、`botmem/bot*/memory/...` 共 ≥10 处）。`botmem` 在 `.gitignore:131` 有条目但 `git check-ignore` 结果为未忽略、且 `git ls-files botmem` 有跟踪记录（嵌套/子模块情形）。若自动检测顺着工作树扫描到 `botmem/*.md`，当前四行排除救不了。建议补：`@source not "../../botmem";`（与根 `.gitignore:131 botmem` 意图一致）。
2. **根目录零散状态文件（低风险）**。仓库根有多份 `*.md` 及未跟踪报告（如本次巡检前 `git status` 中的 `T985_报告.md`）。目前未发现根 `*.md` 含该坏片段，所以暂未触发；但新增报告落在根目录又写示例类名即可复发。更稳的做法是本报告与后续报告一律落 `docs/reports/`（已排除），并避免在文档里粘贴未转义的任意值类名原文。
3. **masthead 注释与实际行号**：无冲突、无语法问题；`@import './animations.css';` 保持在 `@source` 之后不影响解析（`@source` 不是 `@import`，CSS 要求 `@import` 置顶在普通规则之前，两者间夹 `@source` 与注释在 Tailwind/PostCSS 处理下正常）。建议事项仅为：合并前对 `GET /zh` 做一次 dev 烟雾（注释里声称的 500 场景）确认恢复。
4. 未发现：花括号未闭合、重复定义、与 `@theme` 块冲突的改动（本 diff 只在文件头部插入，未动任何已有规则）。

## 2. AGENTS.md diff 审查（`git diff -- AGENTS.md`，+18/-0）

改动内容（纯增量，文件尾追加两块）：

- `<!-- BEGIN:nextjs-agent-rules -->` … `<!-- END:nextjs-agent-rules -->`：提示“T 不是你以为的 Next.js，动手前读 `node_modules/next/dist/docs/`”，并注明该块由 `next dev` 写入（校验点 `node_modules/next/dist/server/lib/generate-agent-files.js`），删掉只会再生成、提交它可保持工作树干净。
- `<!-- BEGIN:nextjs-agent-upgrade -->` … `<!-- END:nextjs-agent-upgrade -->`：Next CLI 的 `experimental.agentUpgrade` 升级提醒workflow说明。

结论：**无风险，建议与 globals.css 一并提交**。已核实生成点文件存在（`node_modules/next/dist/server/lib/generate-agent-files.js`）；注释自述“commit 它保持 tree clean”与 Next 行为一致，非人工可疑改动。两块均为 HTML 注释+Markdown，零运行时影响。不删、不改。

## 3. type-check 结果

| 项 | 值 |
|---|---|
| 命令 | `pnpm run type-check`（= `tsc --noEmit`） |
| 退出码 | **0** |
| 错误数 | **0**（日志 4 行，仅脚本横幅；`grep -c "error TS"` = 0） |
| 耗时 | 约 60s 内完成（240s timeout 未触发） |
| 覆盖范围 | `tsconfig.json`：`src/**/*.ts(x)` + `.next/types`，排除 `**/__tests__/**`、`*.test.*`（测试文件走 `type-check:test`） |
| CSS 覆盖 | `tsc` 不检查 CSS，`globals.css` 不在其错误面（§1 已人工审查） |

分类结论：**主仓 `src` 源码类型在本次巡检时点是绿的**，无 TS 错误可分类。注：巡检期间工作区还有他人的未提交改动（`src/app/api/v2/permissions/...` 及若干新增 `__tests__` 目录，见 `git status`）；其中 `src/.../route.ts` 的在制品也在本次 `tsc --noEmit` 范围内且通过，`__tests__` 按 tsconfig 排除不在内（但要跑需要走 `pnpm run type-check:test`，本任务范围外不跑）。

## 4. lint 抽样

- 命令：`pnpm exec eslint "src/app/api/v2/permissions/roles/[roleId]/route.ts" src/app/globals.css`，退出码 **0**；`route.ts` 零问题；`globals.css` 报告 `warning: File ignored because no matching configuration was supplied`（预期：ESLint 只配 TS/JS，CSS 无规则，非问题）。
- 未跑全量 `pnpm run lint`（`eslint src`，预计数分钟且与本任务“抽样”范围不符）。如需全量结论另开任务。

## 5. Top 问题清单（按严重度）

1. **[中] `botmem/` 未纳入 `@source not` 排除** — 工作树内仍存在含 `dark:bg-[var(--color-blue-900/30)]` 的文档（≥10 处），可能绕过 T986 修复再次触发 dev 500。
2. **[低中] 根目录散落 `*.md` / 未跟踪报告的文档污染面** — 此次未检出坏片段，但机制上新增根报告即可能复发；约定报告落 `docs/reports/` 并避免粘贴未转义任意值类名。
3. **[低] 测试文件类型面未在本巡检覆盖** — `tsconfig.json` 排除 `__tests__`，需另跑 `pnpm run type-check:test` 才能确认他人的 permissions 测试改动类型正确（不阻塞本次结论）。
4. **[信息] globals.css / AGENTS.md 两份 diff 均为纯增量、可提交** — 无语法、冲突、Next 16 约定问题；`AGENTS.md` 新增块为官方 `next dev` 自动生成，删后会再生，宜提交。

## 6. 建议修复顺序（本报告仅建议，未擅自改在制品）

1. 给 `src/app/globals.css` 补一行：`@source not "../../botmem";`（与现有四行同风格、同位置），并在 dev 下烟雾 `GET /zh` 确认不再 500 —— 这是唯一建议直接改的代码点，属低风险单行。
2. 随同一提交落地 `AGENTS.md` 的两块自动生成规则（不手改内容）；按仓规走 ff-only 同步规矩，不要在留底未做备份的情况下覆盖他人在制品（本巡检未动）。
3. 另开或顺手跑一次 `pnpm run type-check:test`，单独确认 permissions 测试在制品的类型面；发现问题归其作者修，本巡检不代修。
4. 长期：把自动检测根目录从“仓库根全量”收敛为显式 `@source` 白名单（`src/**/*`）会根治同类污染，但会动到现有检测面，建议单独立项评估，不在本批混入。

## 7. 续补（2026-12-13）：`type-check:test` 基线

- §3 的 type-check 只覆盖 `tsconfig.json` 的源码面；按 §6 第 3 项建议，收口时补跑了 `pnpm run type-check:test`（`tsc --noEmit -p tsconfig.test.json`）。
- 首次运行在默认 heap（约 2.4 GiB）下 OOM（退出码 134，日志无类型错误）；改用 `NODE_OPTIONS='--max-old-space-size=6144'` 后跑完，退出码 2，结果为 **596 个 TS 错误、153 个测试文件**。日志留存于本机 `/tmp/t-next-type-check-test-6g.txt`。
- 分桶（Top 错误码）：TS2345 136、TS2322 54、TS2493 43、TS2339 36、TS2349 32、TS2532 29、TS18048 28；Top 文件以既有 mcp-registry / rate-limiting-gateway / T926-remote-cursor 等测试为主。
- **与本批无关的判定**：按 T985/T988/T987、permissions roles、PermissionContext、auth、knowledge、workflow executors 等关键字筛选错误清单，命中为 **0**；即本批新增/改名的测试文件没有引入任何 `type-check:test` 新增错误，596 条为存量历史基线。
- 处理：本批仅记录基线，不顺手修复存量测试类型面；后续若要把 `type-check:test` 纳入 CI 门禁，应先规定 heap 上限（当前脚本未带 `NODE_OPTIONS`，在 8 GiB 机器上默认会 OOM），再按文件分批清零。
