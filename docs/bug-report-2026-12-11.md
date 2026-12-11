# Bug 巡检报告 — 2026-12-11

巡检范围（只读）：`git status`、根 `README.md`、`docs/INDEX.md`、`docs/QUICKSTART.md`、`src/` 与 `scripts/` 的 TODO/FIXME。
未碰 `.env*`，未做任何破坏性 git 操作。

## ✅ 本轮已修复（低风险）

### BUG-1 协作会话断开不清理（参与者/锁泄漏）— 已修

- 位置：`src/lib/websocket/collaboration-handlers.ts` `handleCollaborationDisconnect`
- 现象：函数遍历用户房间但循环体为空（自带 TODO + T826 测试标注 QUIRK），用户断开后仍留在协作会话、其编辑锁不释放；会话为空也不会销毁。
- 修复：`CollaborationManager` 新增 `getSessionsByRoom()` 与 `leaveCollaborationForUser(userId, roomIds)`（按房间定位会话，复用已有的 `leaveCollaboration` 释放锁/移除参与者/销毁空会话）；断开处理器真正调用之，异常只记日志不抛出。
- 验证：`npx vitest run src/lib/websocket/__tests__/T826-collaboration-handlers.test.ts src/lib/websocket/__tests__/collaboration-integration.test.ts` → **77 passed**；`tsc --grep collaboration` 无新增错误。

### DOC-1 `docs/QUICKSTART.md` 与现状口径冲突 — 已更新

- 原文推荐主仓用 `pnpm install/pnpm dev`、删 `package-lock.json` 重装、用旧 `docker-compose`、项目结构写 `app/lib` 顶层目录，与 README「快速开始」及 CI（`npm ci`、Node 22）矛盾，新人照此跑必踩坑。
- 已对齐：主仓 npm、pnpm 仅限 `7zi-frontend/`、不删锁文件、`docker compose`、`src/` 结构，并补验证三件套与索引自检命令。

## ⚠️ 未修（需专项处理）

### BUG-2 `src/lib/websocket/__tests__/collaboration.test.ts` 17 例失败（既存，非本轮引入）

- 报错：mock 缺 `applyOperationToContent` 导出（`No "applyOperationToContent" export is defined on the mock`）。属测试 mock 与被测 API 漂移，需按当前 `collaboration/manager` 导出补齐 mock 或用 `importOriginal`，建议单开任务并连带核对同类 mock。

### TODO/TODO 清单（巡检结果，未动）

| 位置 | 内容 | 处置建议 |
|---|---|---|
| `src/lib/auth/tenant/cross-tenant.ts:130` | 邀请邮件发送被注释（TODO 发送邀请邮件） | 需接邮件服务时实现 `sendInviteEmail`，当前邀请成功但邮件不发属功能缺口 |
| `src/lib/performance-optimization.ts:125` | PurgeCSS 未落地 | 性能专项 |
| `src/lib/db/__tests__/index.test.ts:302` | 期望 `DatabaseHealthResult.connected` 与实际类型不符 | 测试类型对齐专项 |
| `src/lib/ai/code/fix-suggester.ts:244,344,584` | 多为建议代码内的示例 TODO 文本 | 巡检确认非实际缺口，忽略 |

### DOC-2 文档索引 9 处断链（建议）

`docs/INDEX.md` 自动区块校验通过（`gen-docs-index.mjs --check` 绿），但手写导航有 9 个失效相对链接：`src/lib/ai/MULTIMODEL_GUIDE.md`(2 处)、`v110_AI_ENHANCEMENT_ROADMAP.md`、`v111_ROADMAP.md`、`TESTING_GUIDE.md`、`tests/api-integration/TEST_COVERAGE_REPORT.md`、`scripts/README.md`、`RELEASE_NOTES_v1.4.0.md`、`README.md#快速开始锚点`。建议逐个确认文件是否移动/更名后修正或删除，避免新人点空。

## 验证汇总

- `node scripts/gen-docs-index.mjs --check` → ✓ 一致（改 QUICKSTART 前已绿；未改 INDEX)
- T826 + collaboration-integration → 77 passed
- `collaboration.test.ts` → 17 failed / 18 passed（既存，与本轮改动无关，已在 stash 基线复现确认）
- `npx tsc --noEmit --skipLibCheck` 过滤 collaboration → 无新增错误
