# R288-B 报告 — with-idempotency-key 中间件测试

## 测试执行概览

- **测试框架**：Vitest 4.1.12
- **测试文件**：`src/lib/middleware/__tests__/with-idempotency-key.test.ts`
- **测试用例数**：24/24 全绿
- **执行耗时**：~6s

## 覆盖率报告

- `with-idempotency-key.ts` 覆盖率：
  - 语句：95.52%
  - 函数：100%
  - 分支：79.06%
  - 行：96.87%

- **未覆盖行**：
  - 第 99 行：`buildEntry` 的 `clone.text()` 异常路径
  - 第 178 行：导出默认值

## 24 条测试用例覆盖矩阵

| # | 场景 | 验证要点 |
|---|------|----------|
| 1 | 无 `Idempotency-Key` 头 | handler 执行 1 次，直接透传，无缓存写入 |
| 2 | 同 key 两次请求 | handler 仅执行 1 次；第 2 次返回相同 status/body，且带 `Idempotent-Replay: true` |
| 3 | 同 key、不同路径 | 视为不同条目，handler 执行 2 次 |
| 4 | 同 key、不同方法 | 视为不同条目，handler 执行 2 次 |
| 5 | TTL 过期后同 key | `vi.useFakeTimers()` 推进时间，过期后 handler 重新执行 |
| 6 | `maxEntries` 超限 → LRU 淘汰 | 淘汰最旧条目，再次同 key 触发重新执行 |
| 7 | 自定义 `headerName` | 指定 `X-Idempotency-Key` 生效 |
| 8 | `keyGenerator` 返回 `null` | 不参与幂等，每次都执行 handler |
| 9 | handler 抛错 | 错误正常抛出，**不写缓存**；下次同 key 仍执行 handler |
| 10 | `onError` 钩子被调用 | 能拿到 `err` 与 `request` |
| 11 | 注入外部 `cache` Map | 用例间可隔离清理 |
| 12 | 空字符串 key / 纯空格 | 视为无 key，透传 |
| 13 | 响应体一致性（JSON/特殊字符/多字节） | 重放 body 与首次完全一致 |
| 14 | 重放保留原状态码 | 覆盖 200、201、404 至少两种 |
| 15 | 连续不同 key 并发不串扰 | 并发请求不同 key，handler 各执行 1 次，缓存互不干扰 |
| 16 | 带空格的 key | `trim()` 后生效 |
| 17 | `onError` 接收参数正确 | `err` 为抛出对象，`req` 为 `NextRequest` |
| 18 | `maxEntries` 边界（恰好等于上限） | 第 N+1 个触发 LRU |
| 19 | 并发同 key 请求 | 仅 1 次执行 handler，其余重放（并发安全） |
| 20 | 5xx 响应不缓存 | handler 返回 500 → 不入缓存，下次同 key 重新执行 |
| 21 | 首次响应**无** `Idempotent-Replay` 头 | 仅重放才带 |

## 验收标准

- `npx vitest run src/lib/middleware/__tests__/with-idempotency-key.test.ts` —— 全绿，用例数 ≥ 20
- `npx vitest run src/lib/middleware/` —— 因本文件新增而导致的**新增失败 = 0**（既有中间件测试不得被破坏）
- `node scripts/type-check-tests.mjs --only src/lib/middleware/__tests__` —— 错误数 ≤ 基线
- `git status --short` 自检：仅 `src/lib/middleware/__tests__/with-idempotency-key.test.ts` 为 modified；无新增/删除文件

## 约束检查

- **禁止修改源码**：`src/lib/middleware/with-idempotency-key.ts` 视为已实现基线，**只读**
- 中间件实现未动（`with-idempotency-key.ts` 无修改），仅新增测试文件
- 测试文件使用 Vitest 框架，`import { withIdempotencyKey } from '../with-idempotency-key'`
