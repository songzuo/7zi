# API 路由 vs OpenAPI 差异报告 2026-12-10

> 静态扫描 `7zi-frontend/src/app/api/**/route.ts` 导出 handler 对比 `docs/api/openapi.yaml` `paths:`。OpenAPI `servers[0].url=https://7zi.com/api`，故文档路径相对 `/api`（如 `/health` 对应实际 `/api/health`），对比时剥离实际路径的 `/api` 前缀。参数 `[id]`/`[...slug]` 归一化为 `{id}`/`{slug}`。仅新增本报告，未修改 openapi.yaml。

## 统计

- 实际 `route.ts` 文件：55
- 实际路径：55，操作（方法+路径）：100
- OpenAPI 路径：19，操作：24
- 缺失（实际有、文档无，含方法不一致衍生）：95
- 多余/过时（文档有、实际无）：19
- 方法不一致路径：1
- 完全一致路径：3

## 1. 缺失（实际有、OpenAPI 无）

| 方法 | 实际路径 | 文件 |
|---|---|---|
| DELETE | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| DELETE | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| DELETE | `/api/alerts/rules/[id]` | `7zi-frontend/src/app/api/alerts/rules/[id]/route.ts` |
| DELETE | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| DELETE | `/api/notifications/[id]` | `7zi-frontend/src/app/api/notifications/[id]/route.ts` |
| DELETE | `/api/performance/alerts` | `7zi-frontend/src/app/api/performance/alerts/route.ts` |
| DELETE | `/api/performance/cache` | `7zi-frontend/src/app/api/performance/cache/route.ts` |
| DELETE | `/api/performance/queries` | `7zi-frontend/src/app/api/performance/queries/route.ts` |
| DELETE | `/api/performance/stats` | `7zi-frontend/src/app/api/performance/stats/route.ts` |
| DELETE | `/api/rooms/[id]` | `7zi-frontend/src/app/api/rooms/[id]/route.ts` |
| DELETE | `/api/rooms/[id]/members/[memberId]` | `7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/route.ts` |
| GET | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| GET | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| GET | `/api/agents/learning` | `7zi-frontend/src/app/api/agents/learning/route.ts` |
| GET | `/api/agents/learning/adjust` | `7zi-frontend/src/app/api/agents/learning/adjust/route.ts` |
| GET | `/api/agents/learning/[agentId]` | `7zi-frontend/src/app/api/agents/learning/[agentId]/route.ts` |
| GET | `/api/ai/chat` | `7zi-frontend/src/app/api/ai/chat/route.ts` |
| GET | `/api/ai/conversations` | `7zi-frontend/src/app/api/ai/conversations/route.ts` |
| GET | `/api/alerts/history` | `7zi-frontend/src/app/api/alerts/history/route.ts` |
| GET | `/api/alerts/rules` | `7zi-frontend/src/app/api/alerts/rules/route.ts` |
| GET | `/api/alerts/rules/[id]` | `7zi-frontend/src/app/api/alerts/rules/[id]/route.ts` |
| GET | `/api/analytics/anomalies` | `7zi-frontend/src/app/api/analytics/anomalies/route.ts` |
| GET | `/api/analytics/nodes` | `7zi-frontend/src/app/api/analytics/nodes/route.ts` |
| GET | `/api/analytics/overview` | `7zi-frontend/src/app/api/analytics/overview/route.ts` |
| GET | `/api/analytics/resources` | `7zi-frontend/src/app/api/analytics/resources/route.ts` |
| GET | `/api/analytics/trends` | `7zi-frontend/src/app/api/analytics/trends/route.ts` |
| GET | `/api/csrf/token` | `7zi-frontend/src/app/api/csrf/token/route.ts` |
| GET | `/api/data/import` | `7zi-frontend/src/app/api/data/import/route.ts` |
| GET | `/api/email` | `7zi-frontend/src/app/api/email/route.ts` |
| GET | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| GET | `/api/feedback/export` | `7zi-frontend/src/app/api/feedback/export/route.ts` |
| GET | `/api/feedback/stats` | `7zi-frontend/src/app/api/feedback/stats/route.ts` |
| GET | `/api/mcp/rpc` | `7zi-frontend/src/app/api/mcp/rpc/route.ts` |
| GET | `/api/metrics` | `7zi-frontend/src/app/api/metrics/route.ts` |
| GET | `/api/notifications` | `7zi-frontend/src/app/api/notifications/route.ts` |
| GET | `/api/notifications/enhanced` | `7zi-frontend/src/app/api/notifications/enhanced/route.ts` |
| GET | `/api/notifications/preferences/[userId]` | `7zi-frontend/src/app/api/notifications/preferences/[userId]/route.ts` |
| GET | `/api/notifications/socket` | `7zi-frontend/src/app/api/notifications/socket/route.ts` |
| GET | `/api/notifications/stats` | `7zi-frontend/src/app/api/notifications/stats/route.ts` |
| GET | `/api/notifications/[id]` | `7zi-frontend/src/app/api/notifications/[id]/route.ts` |
| GET | `/api/performance/alerts` | `7zi-frontend/src/app/api/performance/alerts/route.ts` |
| GET | `/api/performance/cache` | `7zi-frontend/src/app/api/performance/cache/route.ts` |
| GET | `/api/performance/queries` | `7zi-frontend/src/app/api/performance/queries/route.ts` |
| GET | `/api/performance/stats` | `7zi-frontend/src/app/api/performance/stats/route.ts` |
| GET | `/api/pwa` | `7zi-frontend/src/app/api/pwa/route.ts` |
| GET | `/api/reports` | `7zi-frontend/src/app/api/reports/route.ts` |
| GET | `/api/rooms` | `7zi-frontend/src/app/api/rooms/route.ts` |
| GET | `/api/rooms/[id]` | `7zi-frontend/src/app/api/rooms/[id]/route.ts` |
| GET | `/api/search` | `7zi-frontend/src/app/api/search/route.ts` |
| GET | `/api/users` | `7zi-frontend/src/app/api/users/route.ts` |
| GET | `/api/workflows/[workflowId]/versions` | `7zi-frontend/src/app/api/workflows/[workflowId]/versions/route.ts` |
| HEAD | `/api/health` ⚠️同路径方法不一致 | `7zi-frontend/src/app/api/health/route.ts` |
| HEAD | `/api/metrics` | `7zi-frontend/src/app/api/metrics/route.ts` |
| OPTIONS | `/api/a2a/jsonrpc` | `7zi-frontend/src/app/api/a2a/jsonrpc/route.ts` |
| OPTIONS | `/api/mcp/rpc` | `7zi-frontend/src/app/api/mcp/rpc/route.ts` |
| PATCH | `/api/auth` | `7zi-frontend/src/app/api/auth/route.ts` |
| PATCH | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| PATCH | `/api/notifications/[id]` | `7zi-frontend/src/app/api/notifications/[id]/route.ts` |
| PATCH | `/api/rooms/[id]` | `7zi-frontend/src/app/api/rooms/[id]/route.ts` |
| PATCH | `/api/rooms/[id]/members/[memberId]` | `7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/route.ts` |
| PATCH | `/api/rooms/[id]/members/[memberId]/role` | `7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/role/route.ts` |
| POST | `/api/a2a/jsonrpc` | `7zi-frontend/src/app/api/a2a/jsonrpc/route.ts` |
| POST | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| POST | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| POST | `/api/agents/learning/adjust` | `7zi-frontend/src/app/api/agents/learning/adjust/route.ts` |
| POST | `/api/ai/chat` | `7zi-frontend/src/app/api/ai/chat/route.ts` |
| POST | `/api/ai/chat/stream` | `7zi-frontend/src/app/api/ai/chat/stream/route.ts` |
| POST | `/api/ai/suggestions` | `7zi-frontend/src/app/api/ai/suggestions/route.ts` |
| POST | `/api/alerts/history` | `7zi-frontend/src/app/api/alerts/history/route.ts` |
| POST | `/api/alerts/rules` | `7zi-frontend/src/app/api/alerts/rules/route.ts` |
| POST | `/api/auth` | `7zi-frontend/src/app/api/auth/route.ts` |
| POST | `/api/data/import` | `7zi-frontend/src/app/api/data/import/route.ts` |
| POST | `/api/email` | `7zi-frontend/src/app/api/email/route.ts` |
| POST | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| POST | `/api/feedback/response` | `7zi-frontend/src/app/api/feedback/response/route.ts` |
| POST | `/api/mcp/rpc` | `7zi-frontend/src/app/api/mcp/rpc/route.ts` |
| POST | `/api/notifications` | `7zi-frontend/src/app/api/notifications/route.ts` |
| POST | `/api/notifications/enhanced` | `7zi-frontend/src/app/api/notifications/enhanced/route.ts` |
| POST | `/api/notifications/socket` | `7zi-frontend/src/app/api/notifications/socket/route.ts` |
| POST | `/api/performance/alerts` | `7zi-frontend/src/app/api/performance/alerts/route.ts` |
| POST | `/api/performance/cache` | `7zi-frontend/src/app/api/performance/cache/route.ts` |
| POST | `/api/performance/queries` | `7zi-frontend/src/app/api/performance/queries/route.ts` |
| POST | `/api/pwa` | `7zi-frontend/src/app/api/pwa/route.ts` |
| POST | `/api/reports` | `7zi-frontend/src/app/api/reports/route.ts` |
| POST | `/api/rooms` | `7zi-frontend/src/app/api/rooms/route.ts` |
| POST | `/api/rooms/[id]/join` | `7zi-frontend/src/app/api/rooms/[id]/join/route.ts` |
| POST | `/api/rooms/[id]/leave` | `7zi-frontend/src/app/api/rooms/[id]/leave/route.ts` |
| POST | `/api/rooms/[id]/transfer` | `7zi-frontend/src/app/api/rooms/[id]/transfer/route.ts` |
| POST | `/api/users` | `7zi-frontend/src/app/api/users/route.ts` |
| POST | `/api/workflows/[workflowId]/rollback` | `7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts` |
| PUT | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| PUT | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| PUT | `/api/alerts/rules/[id]` | `7zi-frontend/src/app/api/alerts/rules/[id]/route.ts` |
| PUT | `/api/auth` | `7zi-frontend/src/app/api/auth/route.ts` |
| PUT | `/api/notifications/preferences/[userId]` | `7zi-frontend/src/app/api/notifications/preferences/[userId]/route.ts` |

## 2. 多余/过时（OpenAPI 有、实际无）

| 方法 | OpenAPI路径（实际应为 `/api`+此） | 行号 |
|---|---|---|
| GET | `/auth/me` | 564 |
| GET | `/auth/verify` | 539 |
| GET | `/health/detailed` | 410 |
| GET | `/health/live` | 389 |
| GET | `/health/ready` | 399 |
| GET | `/orders` | 745 |
| GET | `/orders/{orderId}` | 775 |
| GET | `/payments/{paymentId}` | 805 |
| GET | `/status` | 717 |
| GET | `/tasks` | 658 |
| GET | `/user/preferences` | 598 |
| POST | `/auth/refresh` | 479 |
| POST | `/auth/register` | 457 |
| POST | `/auth/token` | 510 |
| POST | `/orders` | 758 |
| POST | `/payments` | 788 |
| POST | `/tasks` | 684 |
| POST | `/user/preferences` | 623 |
| PUT | `/user/preferences` | 640 |

## 3. 方法不一致

| 路径（相对/api） | 实际方法 | OpenAPI方法 |
|---|---|---|
| `/health` | GET, HEAD | GET |

## 4. 实际路由全清单

| 方法 | 路径 | 文件 |
|---|---|---|
| DELETE | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| DELETE | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| DELETE | `/api/alerts/rules/[id]` | `7zi-frontend/src/app/api/alerts/rules/[id]/route.ts` |
| DELETE | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| DELETE | `/api/notifications/[id]` | `7zi-frontend/src/app/api/notifications/[id]/route.ts` |
| DELETE | `/api/performance/alerts` | `7zi-frontend/src/app/api/performance/alerts/route.ts` |
| DELETE | `/api/performance/cache` | `7zi-frontend/src/app/api/performance/cache/route.ts` |
| DELETE | `/api/performance/queries` | `7zi-frontend/src/app/api/performance/queries/route.ts` |
| DELETE | `/api/performance/stats` | `7zi-frontend/src/app/api/performance/stats/route.ts` |
| DELETE | `/api/rooms/[id]` | `7zi-frontend/src/app/api/rooms/[id]/route.ts` |
| DELETE | `/api/rooms/[id]/members/[memberId]` | `7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/route.ts` |
| GET | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| GET | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| GET | `/api/agents/learning` | `7zi-frontend/src/app/api/agents/learning/route.ts` |
| GET | `/api/agents/learning/adjust` | `7zi-frontend/src/app/api/agents/learning/adjust/route.ts` |
| GET | `/api/agents/learning/[agentId]` | `7zi-frontend/src/app/api/agents/learning/[agentId]/route.ts` |
| GET | `/api/ai/chat` | `7zi-frontend/src/app/api/ai/chat/route.ts` |
| GET | `/api/ai/conversations` | `7zi-frontend/src/app/api/ai/conversations/route.ts` |
| GET | `/api/alerts/history` | `7zi-frontend/src/app/api/alerts/history/route.ts` |
| GET | `/api/alerts/rules` | `7zi-frontend/src/app/api/alerts/rules/route.ts` |
| GET | `/api/alerts/rules/[id]` | `7zi-frontend/src/app/api/alerts/rules/[id]/route.ts` |
| GET | `/api/analytics/anomalies` | `7zi-frontend/src/app/api/analytics/anomalies/route.ts` |
| GET | `/api/analytics/nodes` | `7zi-frontend/src/app/api/analytics/nodes/route.ts` |
| GET | `/api/analytics/overview` | `7zi-frontend/src/app/api/analytics/overview/route.ts` |
| GET | `/api/analytics/resources` | `7zi-frontend/src/app/api/analytics/resources/route.ts` |
| GET | `/api/analytics/trends` | `7zi-frontend/src/app/api/analytics/trends/route.ts` |
| GET | `/api/csrf/token` | `7zi-frontend/src/app/api/csrf/token/route.ts` |
| GET | `/api/data/import` | `7zi-frontend/src/app/api/data/import/route.ts` |
| GET | `/api/email` | `7zi-frontend/src/app/api/email/route.ts` |
| GET | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| GET | `/api/feedback/export` | `7zi-frontend/src/app/api/feedback/export/route.ts` |
| GET | `/api/feedback/stats` | `7zi-frontend/src/app/api/feedback/stats/route.ts` |
| GET | `/api/health` | `7zi-frontend/src/app/api/health/route.ts` |
| GET | `/api/mcp/rpc` | `7zi-frontend/src/app/api/mcp/rpc/route.ts` |
| GET | `/api/metrics` | `7zi-frontend/src/app/api/metrics/route.ts` |
| GET | `/api/notifications` | `7zi-frontend/src/app/api/notifications/route.ts` |
| GET | `/api/notifications/enhanced` | `7zi-frontend/src/app/api/notifications/enhanced/route.ts` |
| GET | `/api/notifications/preferences/[userId]` | `7zi-frontend/src/app/api/notifications/preferences/[userId]/route.ts` |
| GET | `/api/notifications/socket` | `7zi-frontend/src/app/api/notifications/socket/route.ts` |
| GET | `/api/notifications/stats` | `7zi-frontend/src/app/api/notifications/stats/route.ts` |
| GET | `/api/notifications/[id]` | `7zi-frontend/src/app/api/notifications/[id]/route.ts` |
| GET | `/api/performance/alerts` | `7zi-frontend/src/app/api/performance/alerts/route.ts` |
| GET | `/api/performance/cache` | `7zi-frontend/src/app/api/performance/cache/route.ts` |
| GET | `/api/performance/queries` | `7zi-frontend/src/app/api/performance/queries/route.ts` |
| GET | `/api/performance/stats` | `7zi-frontend/src/app/api/performance/stats/route.ts` |
| GET | `/api/projects` | `7zi-frontend/src/app/api/projects/route.ts` |
| GET | `/api/pwa` | `7zi-frontend/src/app/api/pwa/route.ts` |
| GET | `/api/reports` | `7zi-frontend/src/app/api/reports/route.ts` |
| GET | `/api/rooms` | `7zi-frontend/src/app/api/rooms/route.ts` |
| GET | `/api/rooms/[id]` | `7zi-frontend/src/app/api/rooms/[id]/route.ts` |
| GET | `/api/search` | `7zi-frontend/src/app/api/search/route.ts` |
| GET | `/api/users` | `7zi-frontend/src/app/api/users/route.ts` |
| GET | `/api/workflows/[workflowId]/versions` | `7zi-frontend/src/app/api/workflows/[workflowId]/versions/route.ts` |
| HEAD | `/api/health` | `7zi-frontend/src/app/api/health/route.ts` |
| HEAD | `/api/metrics` | `7zi-frontend/src/app/api/metrics/route.ts` |
| OPTIONS | `/api/a2a/jsonrpc` | `7zi-frontend/src/app/api/a2a/jsonrpc/route.ts` |
| OPTIONS | `/api/mcp/rpc` | `7zi-frontend/src/app/api/mcp/rpc/route.ts` |
| PATCH | `/api/auth` | `7zi-frontend/src/app/api/auth/route.ts` |
| PATCH | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| PATCH | `/api/notifications/[id]` | `7zi-frontend/src/app/api/notifications/[id]/route.ts` |
| PATCH | `/api/rooms/[id]` | `7zi-frontend/src/app/api/rooms/[id]/route.ts` |
| PATCH | `/api/rooms/[id]/members/[memberId]` | `7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/route.ts` |
| PATCH | `/api/rooms/[id]/members/[memberId]/role` | `7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/role/route.ts` |
| POST | `/api/a2a/jsonrpc` | `7zi-frontend/src/app/api/a2a/jsonrpc/route.ts` |
| POST | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| POST | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| POST | `/api/agents/learning/adjust` | `7zi-frontend/src/app/api/agents/learning/adjust/route.ts` |
| POST | `/api/ai/chat` | `7zi-frontend/src/app/api/ai/chat/route.ts` |
| POST | `/api/ai/chat/stream` | `7zi-frontend/src/app/api/ai/chat/stream/route.ts` |
| POST | `/api/ai/suggestions` | `7zi-frontend/src/app/api/ai/suggestions/route.ts` |
| POST | `/api/alerts/history` | `7zi-frontend/src/app/api/alerts/history/route.ts` |
| POST | `/api/alerts/rules` | `7zi-frontend/src/app/api/alerts/rules/route.ts` |
| POST | `/api/auth` | `7zi-frontend/src/app/api/auth/route.ts` |
| POST | `/api/auth/login` | `7zi-frontend/src/app/api/auth/login/route.ts` |
| POST | `/api/auth/logout` | `7zi-frontend/src/app/api/auth/logout/route.ts` |
| POST | `/api/data/import` | `7zi-frontend/src/app/api/data/import/route.ts` |
| POST | `/api/email` | `7zi-frontend/src/app/api/email/route.ts` |
| POST | `/api/feedback` | `7zi-frontend/src/app/api/feedback/route.ts` |
| POST | `/api/feedback/response` | `7zi-frontend/src/app/api/feedback/response/route.ts` |
| POST | `/api/mcp/rpc` | `7zi-frontend/src/app/api/mcp/rpc/route.ts` |
| POST | `/api/notifications` | `7zi-frontend/src/app/api/notifications/route.ts` |
| POST | `/api/notifications/enhanced` | `7zi-frontend/src/app/api/notifications/enhanced/route.ts` |
| POST | `/api/notifications/socket` | `7zi-frontend/src/app/api/notifications/socket/route.ts` |
| POST | `/api/performance/alerts` | `7zi-frontend/src/app/api/performance/alerts/route.ts` |
| POST | `/api/performance/cache` | `7zi-frontend/src/app/api/performance/cache/route.ts` |
| POST | `/api/performance/queries` | `7zi-frontend/src/app/api/performance/queries/route.ts` |
| POST | `/api/projects` | `7zi-frontend/src/app/api/projects/route.ts` |
| POST | `/api/pwa` | `7zi-frontend/src/app/api/pwa/route.ts` |
| POST | `/api/reports` | `7zi-frontend/src/app/api/reports/route.ts` |
| POST | `/api/rooms` | `7zi-frontend/src/app/api/rooms/route.ts` |
| POST | `/api/rooms/[id]/join` | `7zi-frontend/src/app/api/rooms/[id]/join/route.ts` |
| POST | `/api/rooms/[id]/leave` | `7zi-frontend/src/app/api/rooms/[id]/leave/route.ts` |
| POST | `/api/rooms/[id]/transfer` | `7zi-frontend/src/app/api/rooms/[id]/transfer/route.ts` |
| POST | `/api/users` | `7zi-frontend/src/app/api/users/route.ts` |
| POST | `/api/workflows/[workflowId]/rollback` | `7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts` |
| PUT | `/api/a2a/queue` | `7zi-frontend/src/app/api/a2a/queue/route.ts` |
| PUT | `/api/a2a/registry` | `7zi-frontend/src/app/api/a2a/registry/route.ts` |
| PUT | `/api/alerts/rules/[id]` | `7zi-frontend/src/app/api/alerts/rules/[id]/route.ts` |
| PUT | `/api/auth` | `7zi-frontend/src/app/api/auth/route.ts` |
| PUT | `/api/notifications/preferences/[userId]` | `7zi-frontend/src/app/api/notifications/preferences/[userId]/route.ts` |

## 5. OpenAPI 全清单

| 方法 | 路径 | 行号 |
|---|---|---|
| GET | `/auth/me` | 564 |
| GET | `/auth/verify` | 539 |
| GET | `/health` | 369 |
| GET | `/health/detailed` | 410 |
| GET | `/health/live` | 389 |
| GET | `/health/ready` | 399 |
| GET | `/orders` | 745 |
| GET | `/orders/{orderId}` | 775 |
| GET | `/payments/{paymentId}` | 805 |
| GET | `/projects` | 700 |
| GET | `/status` | 717 |
| GET | `/tasks` | 658 |
| GET | `/user/preferences` | 598 |
| POST | `/auth/login` | 429 |
| POST | `/auth/logout` | 587 |
| POST | `/auth/refresh` | 479 |
| POST | `/auth/register` | 457 |
| POST | `/auth/token` | 510 |
| POST | `/orders` | 758 |
| POST | `/payments` | 788 |
| POST | `/projects` | 708 |
| POST | `/tasks` | 684 |
| POST | `/user/preferences` | 623 |
| PUT | `/user/preferences` | 640 |

## 局限

方法提取：`export [async] function METHOD`/`export const METHOD`/`export {METHOD}`；无导出记 `?` 需人工复核。静态对比不含 middleware 重写/代理及 handler 内按 query 分流。
