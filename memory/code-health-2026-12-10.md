# 代码健康检查报告 — 2026-12-10

> 范围：只读检查（未改代码、未提交 git）。目录 `/root/.openclaw/workspace`，分支 `main...origin/main`。

## 项目概览
- **7zi**：AI 驱动团队管理平台。主仓 Next.js 16.2.1 / React 19.2.4 / TypeScript 5 / Tailwind 4，Node 22，npm 为主（根目录同时有历史遗留 `pnpm-lock.yaml`，`7zi-frontend/` 子项目用 pnpm，`7zi-backend/` 用 npm+Jest）。
- `package.json`：name `7zi-frontend` v1.14.2，48 deps / 32 devDeps，scripts 含 dev/build/lint/type-check/test/test:e2e 等（约 40+）。
- 文档入口 `README.md`、`docs/INDEX.md`（2026-12-10 更新，含自动清单脚本 `scripts/gen-docs-index.mjs`）。
- 最近提交（security/health 主线）：`eb4e0c1a17` 真实 env 脱离 Git 跟踪、`2145657df9` 密钥 gitignore、`0a0fafc1b1` Docker 健康检查对齐 `/api/health`、`e48fa4b59c` withSecurity 递归修复等。

## Git 状态（⚠️ 最突出风险）
- **1115 项未提交变更**：240 个已修改（`git diff --stat`：240 files, +22103/-28468，其中 `state/tasks.json` 单文件巨变）、**875 个未跟踪文件**。
- 未跟踪含大量 `DEV_TASKS_2026*.md` 流水文件及 `7zi-frontend/` 新接口/组件，疑似多个 worker 在制品堆积。
- 按 AGENTS.md 铁律：未提交改动视为他人在制品，**不可直接 reset/clean**；需先备份 diff、逐个判断、建留档分支再对齐上游。本次仅只读检查，未做任何处理。

## TODO / FIXME（src/ 共 17 处，12 文件）
真实代码待办（非测试引用）：
- `src/components/dashboard/AgentStatusPanel.tsx:397` — 显示下拉菜单
- `src/components/workflow/WorkflowEditorEnhanced.tsx:299,401` — 配置对话框、模板导入未实现
- `src/lib/auth/tenant/cross-tenant.ts:130` — 发送邀请邮件
- `src/lib/websocket/collaboration-handlers.ts:656` — 优化为只清理相关会话
- `src/lib/performance-optimization.ts:125` — PurgeCSS 清理未用 CSS
- `src/lib/agents/core/index.ts:80` — 通信模块 TODO 待实现（模块未接线风险）
- `src/lib/ai/code/fix-suggester.ts:244,344` — removeEventListener 清理、防止无限循环 break 条件

其余为测试中引用/历史注释（含已修复的描述：unified-search、task-decomposer-retry），`src/lib/db/__tests__/index.test.ts:302` 有类型不匹配 TODO。

## 失效引用
- ✅ `README.md` 与 `docs/INDEX.md` 中相对链接经脚本校验：**缺失 0**（抽查范围内无断链，INDEX 已做过断链修复）。
- ⚠️ `.env.production`、`.env.secrets` 已被 gitignore 且未被跟踪（`git ls-files` 为空），符合预期；注意本机 TOOLS.md 仍明文记录服务器清单，建议持续避免提交。

## 重复 / 堆积文件（明显问题）
- **根目录 .md 文件 951 个**：大量 `API_*`、`ARCHITECTURE_*`、`CHANGELOG_*`、`BUNDLE_ANALYSIS_*` 同名系报告并存（如 `API_SYNC_REPORT_20260329.md`、`API_DOCS_SYNC_REPORT_20260504.md`、`API_Docs_Sync_Report.md`），根目录已成报告垃圾场，建议归档到 `docs/archive/` 或 `reports/` 并只留索引入口。
- **已知重复实现**：`src/lib/db/index.ts` 与 `src/lib/db/index-unified.ts` 并存（README v1.14.3 已列为技术债待合并），另有 `index-analyzer.ts`、`connection.ts`、`connection-pool.ts`、`enhanced-db.ts` 多套 DB 入口，易误用。
- **备份残留**：`7zi-frontend/next.config.js.backup`、`next.config.ts.backup`、`7zi-frontend/lib-performance-backup-20260330.tar.gz`、`.git.backup`、`backups/`、`db-optimization-patches/` 等，应确认是否入仓/归档。
- **多锁并存**：根目录 `package-lock.json` + `pnpm-lock.yaml` 双锁（README 已说明约定），仍是误装依赖风险源。

## 建议（优先级）
1. 🔴 先处置 1115 项未提交变更：备份 diff → 分类（在制品/流水任务文件/生成物）→ 留档分支，勿直接 clean。
2. 🟡 根目录 951 个 .md 归档：仅保留 README/AGENTS/CHANGELOG 等入口，其余移入 `docs/archive/`。
3. 🟡 合并 `src/lib/db/index.ts` 与 `index-unified.ts`，明确单一 DB 入口。
4. 🟢 处理上述 8 处真实 TODO（尤其 fix-suggester 无限循环、agents/core 未实现模块）；清理 *.backup / tar.gz 残留。
5. 🟢 保留 INDEX 自动清单校验（`node scripts/gen-docs-index.mjs --check`）纳入 CI 防漂移。

---
生成：开发子代理只读检查，2026-12-10。仅写入本文件，未提交 git。
