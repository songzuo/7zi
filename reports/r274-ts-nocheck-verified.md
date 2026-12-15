# R274 `@ts-nocheck` 摘除 — 主代理复核结论（2026-12-15 10:25）

## 背景
R273 收口后 `src/**/*.test.ts(x)` 仍带整文件 `@ts-nocheck` 者 32 个。
R274 派 A/B/C/D 四路子代理按目录互斥处理。子代理**普遍只删除标记行、未做真修复**，
主代理逐区分片实测后重新定性。

## 实测方法
- 分片类型检查：`node scripts/type-check-tests.mjs --only <dir> --check`
  （读 `reports/type-check-shards/*.json` 的 `errorFiles` 字段为准，
  **`output` 字段有截断，不可用于逐文件计数** —— 本轮曾因解析 `output` 误判 13 个文件为干净）
- HEAD 基线对比：`git stash` 回 HEAD 同口径复跑，区分「既存红」与「本次暴露」
- vitest：`./node_modules/.bin/vitest run --retry=0 <files>`

## 关键基线结论
| 目录 | HEAD 基线 | 摘标记后 | 判定 |
|---|---|---|---|
| `src/app/api` | 25 错 | 25 错 | 既存红，非本批引入 |
| `src/components` | **0 错** | **145 错** | 本批暴露 145 错 |
| `src/lib/search` | 既存 | 28 错 | 错在未触碰的 `src/lib/search/__tests__/*` |

→ `src/components` 基线为 0，摘标记后变 145，**裸摘即回退**，必须回滚或真修。

## 处置结果
### 保留摘除并入库（8 个文件）
实测 0 类型错误 + vitest 247/247 全绿：
- src/components/agent-dashboard/agent-dashboard.test.tsx
- src/components/knowledge-lattice/KnowledgeLatticeScene.test.tsx
- src/lib/data-import-export.test.ts
- src/lib/data-import-export.smoke.test.ts
- src/lib/multimodal/__tests__/multimodal-service.test.ts
- src/lib/performance-optimization.test.ts
- src/lib/search-filter-enhanced.test.ts
- src/lib/timing.test.ts

### 恢复 `@ts-nocheck`（24 个文件）
摘标记后暴露真实类型错误，本轮恢复标记、单独开真修复单（**禁止裸摘留红**）：

| 错误数 | 文件 |
|---|---|
| 110 | src/lib/undo-redo/__tests__/middleware.test.ts |
| 66 | src/components/room/T793_RoomCard.test.tsx |
| 13 | src/hooks/__tests__/useThemeEnhanced.test.ts |
| 9 | src/components/__tests__/NetworkErrorBoundary.test.tsx |
| 7 | src/components/team/CollaborationItemCard.test.tsx |
| 7 | src/components/team/TeamMemberCard.test.tsx |
| 6 | src/components/analytics/__tests__/integration.test.tsx |
| 6 | src/lib/undo-redo/__tests__/extra-coverage.test.ts |
| 4 | src/lib/export/__tests__/export.test.ts |
| 3 | src/hooks/useWebRTCMeeting.test.ts |
| 3 | src/lib/services/__tests__/notification-service.test.ts |
| 2 | src/components/collaboration/collaboration.test.tsx |
| 2 | src/components/rating/__tests__/RatingList.simple.test.tsx |
| 2 | src/components/rating/__tests__/RatingList.test.tsx |
| 2 | src/lib/export/__tests__/export-edge-cases.test.ts |
| 2 | src/lib/services/__tests__/notification-storage-email.test.ts |
| 1 | src/components/rating/__tests__/integration.test.tsx |
| 1 | src/lib/performance/anomaly-detection/__tests__/t385-regression.test.ts |
| 1 | src/lib/undo-redo/__tests__/manager.test.ts |
| 8 | src/contexts/ChatContext.test.tsx + PermissionContext.test.tsx |
| 1 | src/lib/collaboration/manager.test.ts |
| 4 | src/lib/db/index.test.ts |
| 8 | src/lib/logger/activity-types.test.ts |

### 主要错误类型
1. `Mock<Procedure | Constructable> & { mockResolvedValue }` 不可赋给 `() => void | Promise<void>`（NetworkErrorBoundary，9 处）
2. Zustand store 泛型推断为 `never`（undo-redo middleware，110 处）
3. mock 工厂缺实体必填字段（RoomCard / team / rating）
4. `payload` possibly undefined / tuple index out of range
5. 已失效的 `@ts-expect-error`（TS2578）

## 教训（写入 MEMORY）
1. **子代理报告与"只删标记"不可信**：R274 四路交付均为纯删标记，需主代理逐区分片实测复核。
2. **`type-check-tests.mjs` 的 `output` 字段会截断**，逐文件计数必须读 `errorFiles`；
   本轮曾据此误判 13 个含错文件为干净。
3. **摘标记必须同时给出 HEAD 基线**：否则分不清「既存红」与「本批暴露」。
   `src/components` 基线 0 → 145 的例子说明裸摘即回退。

## 遗留
`@ts-nocheck` 残存 = 32 − 8 = **24** 个测试文件（全部已在
`reports/r273-deferred-ts-nocheck.md` 登记错误量与类型）。
下一批应按目录拆小单，每单要求「摘标记 + 真修复到分片 0 错 + vitest 不回归」三件套。
