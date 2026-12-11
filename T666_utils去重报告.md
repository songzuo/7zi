# T666 utils 去重报告

## 实测复核（逐字节相同）
- `7zi-frontend/src/lib/utils.ts` 与 `7zi-frontend/src/core/utils/utils.ts`
- md5 两侧均为 `79581a168b96ae760323f1155693faf3`（4106 bytes）
- `diff -u` 无差异（exit 0）
- 两侧均无默认导出；命名导出：`generateSecureId, cn, formatNumber, formatRelativeTime, truncateText, debounce, throttle`（内部非导出 helper `generateSecureRandomString` 不在公开面）

## 引用计数（保留依据，grep `@/lib/utils` / `@/core/utils*` 于 7zi-frontend/src）
| 侧 | 引用数 | 说明 |
|---|---|---|
| `src/lib/utils.ts`（`@/lib/utils`） | **58** | 组件/UI/lib 广泛使用 `cn`/`generateSecureId` 等 |
| `src/core/utils/utils.ts`（`@/core/utils/utils`） | 1 | `src/lib/evomap/gateway.ts:27` |
| 经 barrel `src/core/utils/index.ts`（`@/core/utils`） | 1 import 点 + barrel 自身 re-export | `src/lib/db/query-optimizer.ts:8`；barrel 从 `./utils` 转出 7 个符号 |

结论：保留 `src/lib/utils.ts` 为唯一源，`src/core/utils/utils.ts` 改为纯 re-export。lib/utils 只依赖外部包 `clsx`/`tailwind-merge`，不反向依赖 core，无循环风险。

## 改动
仅改 `7zi-frontend/src/core/utils/utils.ts`（4106B → 376B shim）：
```ts
export * from '../../lib/utils'
```
（附注释说明原因；原文件无默认导出，故不加默认导出转发。barrel `core/utils/index.ts` 无需改动，其 `from './utils'` 仍解析到同一批符号。）

## 验证
- 临时 vitest 冒烟测试（写后删除）：断言 core 与 barrel 的 7 个符号与 lib **同一函数引用**，且 `cn/formatNumber/truncateText/generateSecureId/debounce/throttle` 行为正常 → **1 passed**。
- `npx tsc --noEmit --skipLibCheck`（7zi-frontend）：全仓存在与本次无关的既有错误（如 `ErrorFallback.test.tsx` 的 mock 类型、`prometheus-server.test.ts` 的 NODE_ENV 只读），但 grep `lib/utils|core/utils` **无任何报错**。
- 无现成 utils 专用单测文件（已查找），故以冒烟测试 + tsc 定向 grep 代替。

## 约束遵守
- 改前 `git status`：工作区本就大量脏文件（其他 worker 在制品），但目标两文件干净（无输出）；未做任何 reset/clean/force push。
- 仅改 1 个副本文件 + 本报告，未动 lib 源与 barrel。

## 后续建议（不在本任务范围）
- 可将 `evomap/gateway.ts`、`query-optimizer.ts` 的 import 直接改指 `@/lib/utils`，随后删除 shim 与 barrel 中 utils 转出；但保留 shim 亦可长期无害。
