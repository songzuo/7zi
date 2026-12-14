# R235 只读审计报告（2026-12-14）

> 方法：只读巡检 `git log -5`、`git status --short` 分组统计、`rg TODO|FIXME|HACK`（范围 `src` 与 `7zi-frontend/src`，排除 `*test*/*spec*/vendor/node_modules`）。未修改任何已有文件，未 commit/push/reset。

## 1) 当前 HEAD 与近期提交

- 工作区：`/root/.openclaw/workspace`
- HEAD：`6009cb22e9`

| Hash | 日期 | 作者 | 提交 |
|---|---|---|---|
| `6009cb22e9` | 2026-12-14 | AI 主管 | docs(memory): 归档 R234 t704 CSV 导入修复 |
| `c2d934f6ec` | 2026-12-14 | AI 主管 | fix(test): 对齐 t704 CSV 导入夹具为真实导出文件名（R234，58 例复绿） |
| `a915e5e61a` | 2026-12-14 | AI 主管 | fix(backup): CSV 导入分离清单文件名与 SQL 表名（R234） |
| `c6041bf726` | 2026-12-14 | AI 主管 | docs(memory): 归档 R233 后端格式化与旁路审计收尾 |
| `ecbe46e403` | 2026-12-14 | AI 主管 | style(backend): 提交 websocket 与 workflow-engine 格式化在制品（R233，测试复绿 162 例） |

## 2) 脏工作区规模与风险提示

### 规模（`git status --short`）

- 总计 **684** 条：` M`（已修改）**646**，`??`（未跟踪）**38**。
- `git diff --shortstat HEAD`（仅已跟踪修改）：**646 files changed, 21205 insertions(+), 19365 deletions(-)**。

按顶层目录：

| 目录 | 数量 |
|---|---:|
| `7zi-frontend/` | 631 |
| `src/` | 30 |
| `docs/` | 2 |
| 其他（`scripts/`、`package.json`、`botmem`、`HEARTBEAT.md`、根目录 `DEV_TASKS_*.md`/`T11xx_报告.md` 等） | 21 |

`7zi-frontend/` 内按子目录：`src/lib` 264、`src/components` 196、`src/app` 101、`src/hooks` 23、`src/features` 22、其余 ≤5。

按扩展名（`git status --short` 路径后缀）：`.ts` 434、`.tsx` 220、`.md` 合计 20（8 + 12 条带引号中文文件名按 `.md"` 计）、`.js` 3、`.mjs` 1、`.json` 1、无扩展名 5。

注：`src/` 的 30 条里大量为未跟踪测试（如 `src/lib/multi-agent/__tests__/T1133-*.test.ts`、`src/lib/auth/__tests__/T1137-*.test.ts`、`src/lib/monitoring/__tests__/T1130-*.test.ts` 等）与少量已修改源码（`src/lib/auth/tenant/service.ts`、`src/lib/multi-agent/message-bus.ts`、`src/components/ai-report/export/ReportExporter.tsx` 等）。

### 风险提示（铁律）

- **不得丢弃在制品**：646 个已修改文件 + 38 个未跟踪文件均为其他 worker 在制品。禁止 `git reset --hard`、`git clean -fd`、force push、删分支。
- 同步只允许快进：`git fetch && git merge --ff-only`；冲突以上游为准，本地独有内容先 `git diff HEAD > patch` 备份并建留档分支（见 `AGENTS.md`、`docs/同步规范-多副本.md`）。
- `.env.production` 不跟上游走（未被 git 追踪、仅靠 `.gitignore` 排除），改端口/密钥只改本地文件、不提交。
- 规模提示：单次 diff 已超 2 万行增删，后续提交前应按目录/主题分片审查（尤其 `7zi-frontend/src/lib` 264 与 `src/components` 196），避免整仓一次性提交导致审查失效与回滚困难。

## 3) TODO 分布（代码口径，排除测试/vendor）

- 范围：`src` + `7zi-frontend/src`，排除 `*test*`、`*spec*`、`vendor/**`、`node_modules/**`。
- 总命中：**18**，类型分布：`TODO` 18、`FIXME` 0、`HACK` 0。

Top 文件（`rg -c`）：

| 数量 | 文件 |
|---:|---|
| 3 | `src/lib/ai/code/fix-suggester.ts` |
| 3 | `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts` |
| 2 | `src/components/dashboard/QuickActions.tsx` |
| 1 | `src/lib/search/unified-search.ts` |
| 1 | `7zi-frontend/src/lib/performance/alerting/channels.ts` |
| 1 | `7zi-frontend/src/lib/offline/sync-manager.ts` |
| 1 | `7zi-frontend/src/components/feedback/FeedbackModal.tsx` |
| 1 | `7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx` |
| 1 | `7zi-frontend/src/components/WorkflowEditor/examples-v191.tsx` |
| 1 | `7zi-frontend/src/app/register/page.tsx` |
| 1 | `7zi-frontend/src/app/pricing/page.tsx` |
| 1 | `7zi-frontend/src/app/dashboard/page.tsx` |
| 1 | `7zi-frontend/src/app/api/feedback/route.ts` |

代表性条目（`rg -n` 前 18 行全量）：

- `7zi-frontend/src/components/feedback/FeedbackModal.tsx:196` — `// TODO: Upload to server`
- `src/components/dashboard/QuickActions.tsx:176,199` — `// TODO: 待实现 — 对应功能尚未实现，暂未启用`
- `7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx:91` — `rollbackBy: 'user@example.com', // TODO: Get from auth`
- `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:17,487,489` — zundo v2.x 集成 / undo-redo temporal store 待实现
- `7zi-frontend/src/app/register/page.tsx:188`、`7zi-frontend/src/app/pricing/page.tsx:278` — `// TODO: Integrate with backend API`
- `7zi-frontend/src/app/api/feedback/route.ts:206` — `// TODO: Fix middleware chain type compatibility`
- `7zi-frontend/src/lib/offline/sync-manager.ts:415` — `// TODO: Replace with actual API endpoint`
- `src/lib/ai/code/fix-suggester.ts:244,344,584` — cleanup `removeEventListener`、防无限循环 break 条件等建议文案内 TODO

注：`channels.ts:5` 与 `unified-search.ts:468` 的命中为注释中提及历史 TODO 的说明文字，非待办本身。

## 4) 建议的后续 3 个优先任务（带文件路径）

1. **分片提交在制品、降低整仓污染风险**（先备份 `git diff HEAD > patch_<date>.patch`，再按主题分片审查提交；禁止 reset/clean）
   - 优先范围：`7zi-frontend/src/lib/`（264 脏文件，含未跟踪 `optimizer.ts`、`code-splitting.tsx`）、`7zi-frontend/src/components/`（196）、`7zi-frontend/src/app/`（101）
   - 同步核对：`src/lib/auth/tenant/service.ts`、`src/lib/multi-agent/message-bus.ts` 等 `src/` 已修改源码与对应未跟踪测试（`src/lib/auth/__tests__/T1137-*.test.ts`、`src/lib/multi-agent/__tests__/T1133-*.test.ts`）是否成套。

2. **接通 3 处“假数据/未接后端” TODO（用户可感知）**
   - `7zi-frontend/src/components/feedback/FeedbackModal.tsx:196` — 上传到服务端替代 `// TODO: Upload to server`
   - `7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx:91` — `rollbackBy` 改为从 auth 取真实用户，去除硬编码 `user@example.com`
   - `7zi-frontend/src/app/register/page.tsx:188` 与 `7zi-frontend/src/app/pricing/page.tsx:278` — 接通后端注册/定价 API；顺带确认 `7zi-frontend/src/app/dashboard/page.tsx:29` 的房间创建/邀请接口、`7zi-frontend/src/lib/offline/sync-manager.ts:415` 的真实同步端点。

3. **收尾 WorkflowEditor 的 zundo 集成 TODO 并清理示例债**
   - `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:17,487,489` — 用 zundo v2.x temporal store 替代手写 undo/redo
   - `7zi-frontend/src/components/WorkflowEditor/examples-v191.tsx:204` — `NodeConfig` 支持 `customField` 或删除示例 TODO
   - 附带核对 `src/components/dashboard/QuickActions.tsx:176,199` 两处“待实现”入口：实现或下线，避免死按钮。
