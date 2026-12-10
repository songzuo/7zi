# 7zi API 文档入口（T608）

> 现行规范：[`openapi.yaml`](./openapi.yaml)（OpenAPI 3.0.3，`info.version: 1.14.2`，
> 与根 `package.json` 版本一致）。本页为导航与调用速查，逐项 schema 以
> `openapi.yaml` 为准。

## 先说清现状（避免误读）

| 来源 | 说明 |
|---|---|
| 本目录 `openapi.yaml` | T608 新写的核心契约：19 条路径。已验证接口与桩/规划接口用 `x-implementation-status` 区分 |
| `docs/v150-openapi.yaml` | 历史完整规范（35 条路径，`version: 1.5.0`），覆盖 a2a/rbac/notifications 等更多域；本文件未全量复制，后续应合并为单一权威源 |
| `API.md`（仓库根）、`docs/api/API-DOCUMENTATION.md` | 历史文字文档，含统一响应格式等有用约定；与代码可能漂移，以路由代码为准 |
| `docs/api/UNIFIED_RESPONSE_FORMAT.md` | 统一响应规范背景（`{success, data/error}`） |

代码事实（写于 2026-12-09 核查）：主仓为根目录 Next.js，真实路由在
`src/app/api/`（共 108 个 `route.ts`，含 a2a、rbac、workflow、search 等，
本规范只收核心域）。**订单与支付在 `src/app/api/` 下尚无 `route.ts`**，
`openapi.yaml` 中 `/orders`、`/payments` 为 `planned`，实现前调用将 501。
`src/app/api/projects/route.ts` 为桩实现（GET 返回空数组、POST 返回空对象），
标为 `stub`。

## 接口清单

本规范共 **19 条路径、24 个操作**：已验证 14 条路径（17 个操作）、
桩 1 条路径（2 个操作）、规划 4 条路径（5 个操作）。

### Health（无需鉴权）

| 方法 | 路径 | 状态 | 来源 |
|---|---|---|---|
| GET | `/api/health` | verified | `src/app/api/health/route.ts` |
| GET | `/api/health/live` | verified | `src/app/api/health/live/route.ts` |
| GET | `/api/health/ready` | verified | `src/app/api/health/ready/route.ts` |
| GET | `/api/health/detailed` | verified | `src/app/api/health/detailed/route.ts` |
| GET | `/api/status` | verified | `src/app/api/status/route.ts`（部分指标为演示数据） |

### Auth / Users

| 方法 | 路径 | 状态 | 鉴权 | 来源 |
|---|---|---|---|---|
| POST | `/api/auth/login` | verified | 无 | `src/app/api/auth/login/route.ts` |
| POST | `/api/auth/register` | verified | 无 | `src/app/api/auth/register/route.ts` |
| POST | `/api/auth/refresh` | verified | refreshToken 体参 | `src/app/api/auth/refresh/route.ts` |
| POST | `/api/auth/token` | verified | 无（grant 换取） | `src/app/api/auth/token/route.ts` |
| GET | `/api/auth/verify` | verified | Bearer 或 `?token=` | `src/app/api/auth/verify/route.ts` |
| GET | `/api/auth/me` | verified | Bearer | `src/app/api/auth/me/route.ts` |
| POST | `/api/auth/logout` | verified | Bearer | `src/app/api/auth/logout/route.ts` |
| GET/POST/PUT | `/api/user/preferences` | verified | 当前以 `user_id` 入参，未强制 Bearer | `src/app/api/user/preferences/route.ts` |

### Tasks / Projects

| 方法 | 路径 | 状态 | 来源 |
|---|---|---|---|
| GET/POST | `/api/tasks` | verified | `src/app/api/tasks/route.ts`（仅 GET/POST 在该文件核实；单任务 GET/PUT/DELETE 未核实，不要当已上线） |
| GET/POST | `/api/projects` | stub | `src/app/api/projects/route.ts`（空壳响应，请求字段未定义） |

### Orders / Payments（规划中，尚无实现）

| 方法 | 路径 | 状态 |
|---|---|---|
| GET/POST | `/api/orders` | planned |
| GET | `/api/orders/{orderId}` | planned |
| POST | `/api/payments` | planned |
| GET | `/api/payments/{paymentId}` | planned |

规划约定：金额由服务端按商品价格计算（不信任客户端总价）；支付只存网关
流水号不存卡号；发起支付支持 `Idempotency-Key` 头，最终状态以网关
webhook 回调为准。落地时把对应 `x-implementation-status` 改为 `verified`
并补真实 `route.ts` 路径。

## 鉴权（Bearer）

```http
Authorization: Bearer <access_token>
```

- 登录：`POST /api/auth/login`（`email` + `password`，可选 `rememberMe`）
  返回 `{ success, user, token, refreshToken?, expiresAt? }`。
- 令牌端点：`POST /api/auth/token`，OAuth2 风格
  （`grant_type=password|api_key|client_credentials`），返回
  `{ access_token, token_type: Bearer, expires_in, refresh_token? }`。
- 刷新：`POST /api/auth/refresh`，体参 `{ refreshToken }`。
- 校验：`GET /api/auth/verify`，头优先于 `?token=`；响应为 RFC 7662
  风格 `{ active, ... }`，不是统一包裹格式。
- 登出：`POST /api/auth/logout`，需 Bearer，服务端吊销并清 Cookie。
- 浏览器端登录同时下发 Cookie；服务端接口以 Bearer 头为准。
  不要把 token 写进 URL 做业务调用（`/auth/verify?token=` 仅作兼容）。

## 统一响应与错误码

成功（多数接口）：`{ "success": true, "data": ... }`。
例外：`/auth/verify` 返回 `{active,...}`；`/auth/token` 返回 OAuth2 风格体；
`/user/preferences` 错误时返回 `{ "error": "..." }`（历史格式）。

错误：`{ "success": false, "error": { "code": "...", "message": "..." } }`。
`code` 对齐 `src/lib/errors/unified-types.ts`：

| HTTP | code | 含义 |
|---|---|---|
| 400 | `VALIDATION_ERROR` | 参数/校验失败 |
| 401 | `UNAUTHORIZED` / `AUTH_FAILED`（登录失败） | 未认证或凭据错误 |
| 403 | `FORBIDDEN` | 无权限 |
| 404 | `NOT_FOUND` | 资源不存在 |
| 409 | `CONFLICT` | 冲突（如重复创建偏好） |
| 429 | `RATE_LIMIT` / `RATE_LIMIT_EXCEEDED` | 限流 |
| 500 | `INTERNAL_ERROR` | 内部错误 |
| 503 | — | 服务不可用（健康检查不达标时） |
| 501 | — | 订单/支付未实现时（规划阶段） |

## 调用示例（curl）

```bash
BASE=https://7zi.com/api   # 本地开发改 http://localhost:3000/api

# 1) 健康检查（无需鉴权）
curl -s "$BASE/health"

# 2) 登录并取出 token
curl -s -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"user@example.com","password":"SecurePass123"}'
# -> { "success": true, "user": {...}, "token": "eyJ...", ... }

TOKEN=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...  # 替换为上一步返回的 token

# 3) 当前用户（需 Bearer）
curl -s "$BASE/auth/me" -H "Authorization: Bearer $TOKEN"

# 4) 校验令牌
curl -s "$BASE/auth/verify" -H "Authorization: Bearer $TOKEN"

# 5) 刷新令牌
curl -s -X POST "$BASE/auth/refresh" \
  -H 'Content-Type: application/json' \
  -d '{"refreshToken":"<refresh-token>"}'

# 6) 用户偏好（现状以 user_id 入参）
curl -s "$BASE/user/preferences?user_id=user_123"
curl -s -X PUT "$BASE/user/preferences" \
  -H 'Content-Type: application/json' \
  -d '{"user_id":"user_123","locale":"zh","theme":"dark"}'

# 7) 任务列表 / 创建任务（需 Bearer）
curl -s "$BASE/tasks?page=1&limit=20&status=pending&sortBy=createdAt&sortOrder=desc" \
  -H "Authorization: Bearer $TOKEN"
curl -s -X POST "$BASE/tasks" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"编写发布说明","priority":"medium"}'

# 8) 公开状态页
curl -s "$BASE/status"

# 9) 登出
curl -s -X POST "$BASE/auth/logout" -H "Authorization: Bearer $TOKEN"
```

用 Swagger UI / Redoc 查看 `openapi.yaml`：任选可导入 OpenAPI 3.0 的工具
加载 `docs/api/openapi.yaml` 即可；注意其中 `planned` 路径在真实服务上
目前会返回 404/501，不要据此联调订单/支付。

## 版本策略

- **URL 版本**：现有路由在 `/api/...`（无版本段），多租户域已有例外
  `/api/v1/tenants/**`（`src/app/api/v1/tenants/`）；新域建议用 `/api/v1/...`。
- **规范版本**：`info.version` 用语义化版本，与根 `package.json` 对齐
  （当前两处均为 `1.14.2`）。破坏性变更升 major 并新增版本段，
  如 `/api/v2/...`，旧版本保留一个发布周期并标 `deprecated: true`。
- **兼容约定**：只增可选字段不算破坏；删除/改名、改错误码、改状态码语义
  视为破坏性变更。响应新增字段允许，客户端应忽略未知字段。
- 本目录与 `docs/v150-openapi.yaml` 目前并存；下次文档同步时应以代码为准
  合并（补齐 a2a/rbac/workflow/search 等域），并把 `x-implementation-status`
  逐条复核后删除或更新。

## 已知受限/未验证点

1. 订单、支付无实现（`planned`），金额、货币、幂等、webhook 均为目标契约，
   未联调验证。
2. `/api/projects` 为桩；`/api/tasks` 仅 GET/POST 经核实，单任务操作未核实。
3. `/api/user/preferences` 当前无 Bearer 强制校验，靠 `user_id` 入参，
   存在越权风险，应改为从令牌解析当前用户后再开放。
4. `/api/health/detailed`、`/api/status` 的详细字段为实现决定或演示数据，
   规范只约束顶层结构；`/api/auth/register` 的 409 细节以实现为准。
5. 本文件仅覆盖核心域；`src/app/api/` 其余路由（a2a、workflow、rbac、
   analytics、search 等）见 `docs/v150-openapi.yaml` 与根 `API.md`。
