# B2 代码质量巡检报告（2026-12-13）

> 工作目录：`/root/.openclaw/workspace`；只读扫描，未修改源码。已排除 `node_modules/.git/.next/dist` 等依赖与构建目录（另行注明构建产物）。

## 总览数字
- 代码文件总数（**.js/.ts/.tsx/.jsx/.mjs/.cjs/.py/.sh**，排除依赖目录）：**6710**
- TODO/FIXME/XXX/HACK 命中行数：**81**
  - TODO: 75
  - FIXME: 2
  - XXX: 7（多为 URL 参数示例 `?sku=XXX` 等误报，非待办）
  - HACK: 0
- 按一级目录分布：{'vendor': 36, 'src': 15, '7zi-frontend': 14, 'tests': 8, 'botmem': 3, 'archive': 2, '.tasks': 2, 'skills': 1}
- 空代码文件数：**2**
- 重复脚本名（scripts/tools 目录，455 个脚本文件中）：`health-check.sh`×6、`task_scheduler.py`×5、`api-failure-recovery.py`×4、`self_check_and_repair.py`×4；另有大量同名脚本在 `scripts/`、`vendor/szspd-ecommerce/scripts/`、`botmem/scripts/` 三处复制（见下）。

## 1) TODO/FIXME/XXX/HACK 分布与抽样（前50条）
分布：vendor 36、src 15、7zi-frontend 14、tests 8、botmem 3、archive 2、.tasks 2、skills 1（注：vendor 与 src 存在同名镜像文件，数字有重复放大）。

1. `./vendor/szspd-ecommerce/src/lib/audit-log/export-service.ts:124:          // TODO: 实际的签名验证`
2. `./vendor/szspd-ecommerce/src/lib/performance-optimization.ts:125:    // TODO: 使用 PurgeCSS 或类似工具清理未使用的 CSS`
3. `./vendor/szspd-ecommerce/src/lib/websocket/collaboration-handlers.ts:650:    // TODO: 优化为只清理相关会话`
4. `./vendor/szspd-ecommerce/src/lib/workflow/triggers.ts:705:      // TODO: 实现签名验证`
5. `./vendor/szspd-ecommerce/src/lib/workflow/triggers.ts:808:    // TODO(P2): 实现完整的 Cron 表达式解析 (支持标准 5 字段格式)`
6. `./vendor/szspd-ecommerce/src/lib/workflow/triggers.ts:827:    // TODO(P3): 实现时区转换 (使用 Intl.DateTimeFormat)`
7. `./vendor/szspd-ecommerce/src/lib/multi-agent/task-decomposer.ts:524:        // TODO: 实现重试逻辑`
8. `./vendor/szspd-ecommerce/src/lib/tenant/service.ts:405:      storageUsed: 0, // TODO: 实现存储计算`
9. `./vendor/szspd-ecommerce/src/lib/search/unified-search.ts:217:      cacheHit: false, // TODO: Implement cache tracking`
10. `./vendor/szspd-ecommerce/src/lib/search/unified-search.ts:429:    // TODO: Implement efficient removal`
11. `./vendor/szspd-ecommerce/src/lib/search/unified-search.ts:437:    // TODO: Implement efficient removal`
12. `./vendor/szspd-ecommerce/src/lib/ai/code/__tests__/code-reviewer-extended.test.ts:264:    it('应检测 context.TODO 使用', async () => {`
13. `./vendor/szspd-ecommerce/src/lib/ai/code/__tests__/code-reviewer-extended.test.ts:267:    ctx := context.TODO()`
14. `./vendor/szspd-ecommerce/src/lib/ai/code/__tests__/code-reviewer-extended.test.ts:273:      // context.TODO 检查可能不存在，接受任何结果`
15. `./vendor/szspd-ecommerce/src/lib/ai/code/fix-suggester.ts:244:// TODO: Add removeEventListener in cleanup phase`,`
16. `./vendor/szspd-ecommerce/src/lib/ai/code/fix-suggester.ts:344:  // TODO: Add break condition to prevent infinite loop`
17. `./vendor/szspd-ecommerce/src/lib/ai/code/fix-suggester.ts:584:        newCode: '// TODO: Fix this issue',`
18. `./vendor/szspd-ecommerce/src/lib/ai/smart-service.ts:335:    // TODO: 实现模型健康检查`
19. `./vendor/szspd-ecommerce/src/lib/economy/pricing.ts:286:    // TODO: 集成真实会员系统后，从用户档案获取会员等级`
20. `./vendor/szspd-ecommerce/src/lib/economy/pricing.ts:501:   * TODO: 集成真实会员系统后替换为实际API调用`
21. `./vendor/szspd-ecommerce/src/lib/agents/core/index.ts:80:// 通信模块 - TODO: 需要实现`
22. `./vendor/szspd-ecommerce/src/lib/security/encryption.ts:121:    // TODO: 重新加密所有使用旧密钥的数据`
23. `./vendor/szspd-ecommerce/src/lib/auth/tenant/cross-tenant.ts:131:      // TODO: 发送邀请邮件`
24. `./vendor/szspd-ecommerce/src/app/api/cj/stock/route.ts:2:// 变体库存（二级懒加载）：GET ?sku=XXX[&vids=a,b,c]`
25. `./vendor/szspd-ecommerce/src/app/api/cj/detail/route.ts:2:// 商品详情（懒加载）：GET ?sku=XXX[&stock=1][&fresh=1]`
26. `./vendor/szspd-ecommerce/src/app/api/cj/sync/route.ts:9: * POST /api/cj/sync?token=XXX`
27. `./vendor/szspd-ecommerce/src/app/api/analytics/__tests__/api.test.ts:7:// TODO: Replace with proper testing framework - next/test not available`
28. `./vendor/szspd-ecommerce/src/app/api/shop/create-payment-intent/route.ts:6:    // TODO: Integrate with Stripe Elements`
29. `./vendor/szspd-ecommerce/src/app/api/shop/create-payment/route.ts:7:    // TODO: Integrate with Stripe - create PaymentIntent`
30. `./vendor/szspd-ecommerce/src/app/api/shop/orders/route.ts:187: * 安全约束：订单号是顺序号（SZ-YYMMDD-XXX），可被枚举，因此必须同时提供`
31. `./vendor/szspd-ecommerce/src/app/api/export/async/route.ts:103:  // TODO: 从数据库获取实际数据`
32. `./vendor/szspd-ecommerce/src/app/api/export/sync/route.ts:102:  // TODO: 从数据库获取实际数据`
33. `./vendor/szspd-ecommerce/src/components/room/RoomSettings.tsx:99:    // TODO: Need to add a callback to update room metadata, not just config`
34. `./vendor/szspd-ecommerce/src/components/workflow/WorkflowEditorEnhanced.tsx:299:    // TODO: 实现配置对话框`
35. `./vendor/szspd-ecommerce/src/components/workflow/WorkflowEditorEnhanced.tsx:401:    // TODO: 实现模板导入`
36. `./vendor/szspd-ecommerce/src/components/dashboard/AgentStatusPanel.tsx:397:              // TODO: 显示下拉菜单`
37. `./7zi-frontend/src/lib/collab/__tests__/conflict-resolver.test.ts:236:    // TODO: Re-enable after fixing fake timer issue with auto-resolve`
38. `./7zi-frontend/src/lib/performance/alerting/channels.ts:5: * R197-E: 接通真实发送点（此前均为只打日志的 TODO）。`
39. `./7zi-frontend/src/lib/offline/sync-manager.ts:410:    // TODO: Replace with actual API endpoint`
40. `./7zi-frontend/src/app/register/page.tsx:188:      // TODO: Integrate with backend API`
41. `./7zi-frontend/src/app/api/feedback/route.ts:201:// TODO: Fix middleware chain type compatibility - withAuth expects context but withRateLimit doesn't pass it`
42. `./7zi-frontend/src/app/pricing/page.tsx:278:      // TODO: Integrate with backend API`
43. `./7zi-frontend/src/app/dashboard/page.tsx:29:    // TODO: Call API to create room / send invitations when data is provided.`
44. `./7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:17:// TODO: Fix zundo v2.x integration - currently using manual undo/redo`
45. `./7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:493:// 撤销/重做 Hook (TODO: Implement proper undo/redo with zundo v2.x)`
46. `./7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:495:  // TODO: Implement with zundo v2.x temporal store`
47. `./7zi-frontend/src/components/WorkflowEditor/examples-v191.tsx:213:        // customField: 'default value', // TODO: Add custom field support in NodeConfig`
48. `./7zi-frontend/src/components/feedback/FeedbackModal.tsx:196:    // TODO: Upload to server`
49. `./7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx:88:          rollbackBy: 'user@example.com', // TODO: Get from auth`
50. `./7zi-frontend/tests/helpers/e2e-helpers.ts:234:  // TODO: Integrate with axe-core`

## 2) 空文件（代码文件）
- `./src/components/workflow/hooks/index.ts`（0 字节）
- `./vendor/szspd-ecommerce/src/components/workflow/hooks/index.ts`（0 字节，与上为镜像副本）
> 全仓含 node_modules 的空文件统计为 539 个，绝大多数在依赖目录内，无排查价值，故不列。

## 3) 超大单文件（按字节/行数，排除依赖目录；前15）
- `html/assets/index-Di71CKDo.js` — 41,529 行 / 1,261,428 B（疑似构建产物，非源码手写）
- `skills/academic-figures/tests/run_tests.py` — 12,015 行 / 630,905 B
- `skills/academic-figures/scripts/af_draw.py` — 5,586 行 / 288,331 B
- `skills/academic-figures/scripts/gen_figure.py` — 3,648 行 / 195,470 B
- `skills/academic-figures/scripts/af_flow.py` — 3,101 行 / 165,723 B
- `tests/api-integration/mocks/handlers.ts` — 4,522 行 / 132,760 B
- `botmem/*/claw-mesh-sync.sh` ×6 份完全同尺寸副本 — 各 1,480 行 / 93,308 B（bot2-bot6 及 claw-mesh-deploy/scripts 等 6 处）
- `skills/academic-figures/scripts/af_v23_charts.py` — 2,608 行 / 137,811 B
- `skills/aesthete-agent/scripts/palette_forge.py` — 2,688 行 / 137,159 B
- `src/lib/health-monitor/__tests__/health-monitor.test.ts` — 2,561 行 / 91,406 B
- `vendor/szspd-ecommerce/scripts/cj-catalog.mjs` — 1,618 行 / 85,661 B

## 4) 重复命名脚本 / 镜像副本问题
- 通用文件名占多数，属框架惯例不算异常：`index.ts`×352、`route.ts`×311、`route.test.ts`×145、`types.ts`×141、`page.tsx`×96。
- 真正值得关注的同名多副本：
  - `health-check.sh` ×6：`scripts/`、`vendor/szspd-ecommerce/scripts/`、`7zi-frontend/scripts/deploy/`、`monitoring/scripts/`、`botmem/scripts/` 等。
  - `task_scheduler.py` ×5、`api-failure-recovery.py` ×4、`self_check_and_repair.py` ×4：集中在 `tools/` 与多个 `botmem/bot*/tools/` 副本间。
  - 一批运维脚本在 `scripts/`、`vendor/szspd-ecommerce/scripts/`、`botmem/scripts/` 三处各一份（×3）：如 `cleanup-disk.sh`、`disk-cleanup.sh`、`disk-monitor.sh`、`replace-consoles.sh`、`analyze-coverage.sh`、`test-web-windows.sh`、`connect-windows-ssh.sh`、`version-utils.sh` 等，存在版本漂移风险。
  - `src/` 与 `vendor/szspd-ecommerce/src/` 大量同路径同尺寸文件互为镜像（如 `VisualWorkflowOrchestrator.test.ts`、`enhanced-anomaly-detector-advanced.test.ts`、`bottleneck-detector.ts` 均两处等尺寸），需确认哪份为权威源。

## 结论（只读建议，未执行任何修改）
1. TODO 总量不大（81 行），主要集中在 vendor/src 的未完成功能（签名校验、Cron 解析、Stripe 集成、导出实际数据、zundo 集成等）；FIXME 仅 2 条，HACK 为 0，XXX 多为误报。
2. 优先处理：2 个空 `hooks/index.ts`（镜像各一）、`claw-mesh-sync.sh` 六副本与三处 scripts 复制的版本统一。
3. 超大文件以技能脚本（academic-figures）与测试文件为主，构建产物 `html/assets/*.js` 不应计入手写代码质量。
