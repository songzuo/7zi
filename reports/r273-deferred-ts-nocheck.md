# R273 待真修复清单（`@ts-nocheck` 恢复标记，2026-12-15）

R273 三路摘标记后经主代理逐区分片实测，以下文件摘标记会暴露真实类型错误，
本轮恢复原 `@ts-nocheck`，单独开真修复单处理；禁止裸摘留红。

## 错误量大的（需补齐完整实体/泛型 mock 建模）
| 文件 | 摘后错误数 | 主要问题 |
|---|---|---|
| src/lib/undo-redo/__tests__/middleware.test.ts | 110 | Zustand middleware 泛型 store 推断为 never |
| src/lib/undo-redo/__tests__/manager.test.ts | (含于上 114) | entries 属性缺失等 |
| src/lib/undo-redo/__tests__/extra-coverage.test.ts | 3 | 参数隐式 any |
| src/components/room/T793_RoomCard.test.tsx | 66 | mock participant/room 工厂缺 Room 必填字段 + 参数隐式 any |

## 小量错误但需补实体字段的（5–16 错/区）
- src/components/rating/__tests__/（3 文件，5 错）
- src/components/team/（2 文件，14 错）
- src/contexts/ChatContext.test.tsx、PermissionContext.test.tsx（8 错）
- src/hooks/__tests__/useThemeEnhanced.test.ts、useWebRTCMeeting.test.ts（16 错）
- src/lib/services/__tests__/（2 文件，5 错）
- src/lib/export/__tests__/（2 文件，6 错）
- src/lib/db/index.test.ts（4 错中含 2 个未触碰既存文件）
- src/lib/logger/activity-types.test.ts（8 错）
- src/lib/collaboration/manager.test.ts（2 错）
- src/lib/performance/anomaly-detection/__tests__/t385-regression.test.ts（2 错）
- src/lib/data-import-export.test.ts / .smoke.test.ts（25 错：ExportOptions/ImportOptions 字面量类型不符）
- src/lib/performance-optimization.test.ts、search-filter-enhanced.test.ts、timing.test.ts（根目录组）
- src/lib/multimodal/__tests__/multimodal-service.test.ts（本文件 0 错；同区 multimodal-utils 有 2 既存错，本轮一并恢复）

## 从未触碰（不在任何已派单范围）
- src/components/knowledge-lattice/KnowledgeLatticeScene.test.tsx
- src/components/analytics/__tests__/integration.test.tsx
- src/components/collaboration/collaboration.test.tsx
- src/components/__tests__/NetworkErrorBoundary.test.tsx
- src/components/agent-dashboard/agent-dashboard.test.tsx

## 既存错误（非本批，勿混入收口）
- src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts:494（1 错，CaptureContext.level）
- src/lib/websocket/__tests__/server.test.ts:2 行级 @ts-expect-error（1 处，mock 兼容）
- src/lib/plugins/PluginLoader.ts 2 处、PluginManager.ts 1 处行级 @ts-expect-error（动态加载/泛型 hook）

## 合计
当前 `@ts-nocheck` 残存 32 个测试文件。建议下一批按目录拆小单、每单要求
「摘标记 + 真修复到分片 0 错 + vitest 不回归」三件套，禁止纯删标记交付。
