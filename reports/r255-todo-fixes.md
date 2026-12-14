# R255-B TODO/FIXME/XXX 审计与修复记录

审计范围：`src/`、`7zi-frontend/src/`、`7zi-backend/`（排除 node_modules/.next/coverage/*.md/测试夹具字符串）

## 分布统计（源码，非测试文档）

| 标记 | 命中 | 说明 |
|---|---:|---|
| TODO | 27 | 含 5 处测试内历史注释/字符串字面量（如 `src/lib/ai/code/fix-suggester.ts` 生成代码模板、`XXX` 测试数据）实际可行动约 20 处 |
| FIXME | 0 | — |
| XXX | 1 | `src/lib/__tests__/T840-performance-monitor.test.ts` 测试数据，非未完成项 |
| HACK | 0 | — |

主要残留簇：
- `7zi-frontend` 工作流版本/反馈/定价/注册页（外部 API 集成类，多需服务端配合）
- `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts` zundo 集成（需依赖改造，不适合本轮）
- `src/components/dashboard/QuickActions.tsx` 通知/帮助占位（有 T939 回归测试锁定 disabled 语义，本轮不动）
- `7zi-backend/websocket-service/.env.example` 历史 P0 TODO（代码已修复，仅文档残留）

## 本轮修复（3 项，独立、低风险、向后兼容）

1. **`7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx`**
   - 原：回滚请求写死 `rollbackBy: 'user@example.com'`（TODO: Get from auth）。
   - 改：从 `useAuthStore.getState()` 取当前用户 `email || id`（未登录回退 `anonymous`），并附带 `Authorization: Bearer <token>`（token 存在时，与 `FeedbackAdminPanel` 既有模式一致）。服务端 `rollbackBy` 必填校验不变。

2. **`7zi-frontend/src/lib/offline/sync-manager.ts`**
   - 原：`sendToServer` 硬编码 `/api/sync/{collection}`，TODO 称「Replace with actual API endpoint」；仓库内无该路由。
   - 改：`SyncConfig` 新增可选 `endpointPrefix`（默认 `/api/sync`，行为不变）；推送与增量拉取（`/updates?since=`）均走该前缀。网关/非同源部署可注入完整基地址，免改代码。删除「simulated」误导注释。
   - 注：前端仓库仍无 `/api/sync` 路由实现，这是「可配置化」而非「服务端落地」，需后端另行实现对应路由才真正打通。

3. **`7zi-backend/websocket-service/.env.example`**
   - 原：`JWT_SECRET=your-super-secret-jwt-key-here` + 「TODO (P0): Fix hardcoded demo-secret-key」。
   - 核实：源码 `src/index.js` 经 `src/lib/jwt-secret.js` 校验，生产未设置/过短直接退出，历史回退已修复（见同目录 `SECURITY_FIX_REPORT.md`），TODO 仅为文档残留。
   - 改：占位值换为明确的 dev-only 长字符串，注释写明生成命令、≥32 字符要求与校验入口。

## 未选（本轮不动，后续建议）

- `QuickActions` 通知/帮助：需真实页面路由或通知中心接入，T939 测试锁定现状，贸然启用风险高。
- `FeedbackModal` 附件上传：现为本地 FileReader dataURL，且服务端 `attachments` 限每项 ≤500 字符——直传必被 400；需先做服务端上传接口+分片/压缩，超出「小修」范围。当前大文件（>500 字符 dataURL）实际已有上限问题，建议后续评审。
- WorkflowEditor zundo、pricing/register 集成：涉及依赖/后端契约，需专项任务。
- `src/lib/db/__tests__`、`7zi-frontend/src/lib/collab/__tests__` 等测试内 TODO：属测试维护，留给测试线处理。

## 验证

- `7zi-frontend`：`npx vitest run src/app/api/workflows/[workflowId]/rollback/__tests__/route.test.ts src/lib/offline/__tests__/t1018-storage.test.ts` → **2 文件 / 45 测试全过**。
- `npx tsc --noEmit --skipLibCheck` 过滤本轮两文件：无报错。
- `npx eslint` 两文件：无输出（通过）。
- 未 commit/push/reset/clean（遵循 AGENTS.md 铁律）；`src/lib/performance-optimization.ts` 等 diff 为其他 worker 在制品，非本轮改动。
