# T-DISPATCH-10：TODO/FIXME/HACK 技术债扫描报告（只读）

> 派发：T-DISPATCH-10；扫描时间：2026-12-13；工作区：`/root/.openclaw/workspace`
> 口径：`rg -n --no-heading -e '\b(TODO|FIXME|HACK|XXX)\b'`，排除 `node_modules/.git/.next/dist/build/coverage/*.min.js/*.map` 与 lockfile。扫描只读，未修改工作区文件（中间结果仅写 `/tmp/todo_scan.txt`）。

## 1. 总量与分布

全仓命中 581 行，但绝大多数是文档层面的转述/审计复述，不是可执行技术债：

| 口径 | 行数 | TODO | FIXME | HACK | XXX |
|---|---:|---:|---:|---:|---:|
| 全仓（含文档） | 581 | 537 | 84 | 32 | 48 |
| 代码文件（ts/tsx/js/py 等） | 75 | 68 | 0 | 0 | 7 |
| Markdown 文档 | 499 | 462 | 84 | 32 | 41 |

按顶层目录（全仓）：根目录 178、`docs` 129、`reports` 109、`memory` 51、`7zi-frontend` 37、`vendor` 36、`src` 15、`tests` 8。

代码层按目录：`vendor/szspd-ecommerce` 36、`7zi-frontend/src` 13、`src/lib` 12、`tests/api-integration` 5、`tests/integration` 3。

**关键结论：代码层 FIXME=0、HACK=0**——没有显式标注的“已知缺陷/临时 hack”；文档层的 84 个 FIXME、32 个 HACK 几乎全部是历史审计报告在复述扫描结果（如 `docs/TECH-DEBT-ASSESSMENT.md:75-77`、`reports/R184-A-deps-todo-audit.md:98`），不可当作待办清单。

### 真实债务 vs 假阳性（代码层 75 行）

- 假阳性/历史说明 19 行：`XXX` 均为占位示例（`?sku=XXX`、`token=XXX`、订单号 `SZ-YYMMDD-XXX`、`docs/XXX.md`、`##XXX`）；`context.TODO()` 为 Go 测试夹具字符串（`code-reviewer-extended.test.ts:264-273`）；模板字符串 `'// TODO: Fix this issue'`（`fix-suggester.ts:584`）；以及注释在说明“此前两处 TODO 已修复”（`src/lib/search/unified-search.ts:468`、`task-decomposer-retry.test.ts:6`、`alerting/channels.ts:5`）。
- 真实/待办技术债约 56 行，其中 vendor 28 行与主仓 `src` 28 行高度重叠（`vendor/szspd-ecommerce` 疑似 `src` 的镜像快照，已出现分叉：如 `src/lib/search/unified-search.ts:468` 已修复而 vendor 仍留 TODO，`src` 的任务重试已修复而 vendor 仍为空）。处理时应先决定镜像是否还维护，避免双份计债。

## 2. 最高优先级前 20 项（真实技术债）

| # | 位置 | 摘要 |
|---|---|---|
| 1 | `vendor/szspd-ecommerce/src/lib/security/encryption.ts:121` | TODO 重新加密旧密钥数据；密钥轮换后旧数据永久无法解密（`T251_*.md:14` 亦标 P0-3 未修） |
| 2 | `vendor/.../lib/workflow/triggers.ts:705` | Webhook 签名验证是空实现，配置了 `signature` 也放行 |
| 3 | `vendor/.../lib/audit-log/export-service.ts:124` | 审计导出“实际的签名验证”未实现，`verifySignature` 时恒 `return true` |
| 4 | `7zi-frontend/src/app/api/feedback/route.ts:201` | withAuth/withRateLimit 中间件链类型不兼容，靠 `as any` 绕过，上下文可能丢失 |
| 5 | `vendor/.../app/api/export/sync/route.ts:102`、`export/async/route.ts:103` | 导出接口未从数据库取真实数据（空壳） |
| 6 | `vendor/.../app/api/shop/create-payment/route.ts:7`、`create-payment-intent/route.ts:6` | Stripe 支付未集成 |
| 7 | `vendor/.../lib/workflow/triggers.ts:808` | Cron 解析仅支持 `*/N` 简化格式；`:827` 时区被忽略，调度时间错误 |
| 8 | `7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx:88` | `rollbackBy: 'user@example.com'` 硬编码用户，审计记录失真 |
| 9 | `7zi-frontend/src/app/pricing/page.tsx:278`、`register/page.tsx:188` | 定价/注册页“Integrate with backend API”未接通 |
| 10 | `7zi-frontend/src/app/dashboard/page.tsx:29` | 创建房间/发送邀请未调用 API |
| 11 | `tests/integration/monitoring/realtime-dashboard.test.ts:74,167,264` | 集成测试被 Socket.io 单例污染、指标/告警事件未正确发射，3 处测试失效 |
| 12 | `tests/api-integration/generated/test-stubs.ts:37,42,47,194,199` | 生成的测试桩全是 TODO，无真实断言 |
| 13 | `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:17,493,495` | zundo v2 集成失败，撤销/重做为手工实现 |
| 14 | `vendor/.../lib/multi-agent/task-decomposer.ts:524` | 子任务重试逻辑未实现（vendor 未同步主仓修复） |
| 15 | `7zi-frontend/src/components/feedback/FeedbackModal.tsx:196` | 反馈上传未接服务器 |
| 16 | `7zi-frontend/src/lib/offline/sync-manager.ts:410` | 离线同步端点为占位，未指向真实 API |
| 17 | `vendor/.../lib/tenant/service.ts:405` | `storageUsed: 0` 占位，存储计量缺失 |
| 18 | `vendor/.../lib/ai/smart-service.ts:335` | 模型健康检查未实现 |
| 19 | `vendor/.../lib/agents/core/index.ts:80` | 通信模块整体未实现 |
| 20 | `vendor/.../lib/auth/tenant/cross-tenant.ts:131` | 跨租户邀请邮件未发送；同类低优先级还有 `AgentStatusPanel.tsx:397` 下拉菜单、`WorkflowEditorEnhanced.tsx:299,401` 配置对话框/模板导入 |

## 3. 最值得先处理的 5 项及理由

1. #1 加密密钥轮换（`encryption.ts:121`）——数据安全级：一旦轮换发生且不重加密，历史密文永久不可解，不可逆，应先确认主仓 `src` 是否已修、vendor 是否仍在部署路径，并补重加密或禁止轮换。
2. #2/#3 两处签名验证空实现（`triggers.ts:705`、`export-service.ts:124`）——安全校验形同虚设（Webhook 可伪造、审计导出可篡改），且都是“恒真”逻辑，误报安全感，优先级高于普通功能缺失。
3. #4 反馈接口中间件链 `as any`（`feedback/route.ts:201`）——位于前端真实路径，鉴权/限流/CSRF 上下文传递断裂可能导致限流或鉴权失效，应先修类型再去掉断言。
4. #5 导出接口未接真实数据（`export/sync:102`、`async:103`）——对外承诺的功能是空壳，用户会拿到空导出，属于“假成功”型债务，影响信任。
5. #11/#12 测试失效与测试桩（`realtime-dashboard.test.ts`、`test-stubs.ts`）——不修则 CI 给出虚假绿灯，后续重构失去回归保护，应在改安全项前先恢复监控链路测试。

## 4. 建议

- 发布前检查固化代码层口径：`rg -n '\b(FIXME|HACK)\b' src 7zi-frontend/src` 非零即拦截；TODO 只统计。当前该项为 0，状态健康。
- 先裁决 `vendor/szspd-ecommerce` 镜像去留：若为废弃快照应移出扫描口径，可直接消去代码层约 36 行“重复债务”和多处主仓已修复的滞后 TODO。
- 文档层 499 行无需逐条处理，建议只保留 `docs/TECH-DEBT-ASSESSMENT.md` 一处权威盘点，其余历史报告中的 TODO/FIXME 字面量视为归档噪声。
