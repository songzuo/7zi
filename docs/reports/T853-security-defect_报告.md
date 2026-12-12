# T853 报告 — 修复 T852/T844 测试锁死的真实安全缺陷

## 摘要
4 项已证实缺陷全部修复并双跑通过（workspace）。T852 测试由「替身桩 security + callMe 绕过 + 锁死 500」改为真跑路径，断言强度不变（401/403/429/400/200 契约全保留）。

## 逐项根因与修复

### 1) `withSecurity` 闭包自引用递归 → login/register 首请求即 429、handler 永不执行（已修复）
- 根因：`src/lib/middleware/security.ts` 中 brute-force 回调引用外层变量 `wrappedHandler`，而赋值语句在回调创建后把 `wrappedHandler` 改指向 brute-force 中间件自身，运行时无限自递归（限流层逐层叠加计数 → 429），真实 handler 永不执行。
- 修复：回调创建前用 `const innerHandler = wrappedHandler` 捕获内层 handler，回调调用 `innerHandler(req)`。与其后 rate-limit/CORS/headers 的赋值式组合一致。
- 测试更新：T852 删除 `@/lib/middleware/security` 替身桩（改为真跑；`middleware-rbac` 的 importActual 恢复行保留——误删一次导致 6 例 rbac 403 失败，已恢复并复验）。

### 2) `GET /api/auth/me` 返回未调用函数（已修复）
- 根因：`return withProtectedSecurity(async (req) => {...})` 只返回被包裹函数、未传入 request 调用，Next 若直接 await GET 得到函数而非 Response，handler 永不执行。
- 修复：模块级 `const handler = withProtectedSecurity(...)`，`GET` 改为 `return handler(request)`。
- 测试更新：T852 的 `callMe()` 改为真实请求路径 `return meGET(r)`，401/200/404 断言不变。
- 注：部署树 me 路由原本即为正确写法（无 withProtectedSecurity 包裹），属既存版本差，未覆盖。

### 3) `createErrorResponse` 丢弃普通 Error 的 statusCode（已修复，向后兼容）
- 根因：`src/lib/api/error-handler.ts` 仅 ApiError 实例取其 statusCode，普通 Error 一律 `statusCode ?? 500`。`POST /api/rbac/roles` 对重复 ID 显式设置 `statusCode=409` 后调用之，意图 409 实际 500。
- 修复（最小、向后兼容）：未给显式参数时，若 error 携带 400–599 整数型数值 `statusCode` 则采用之；显式参数仍优先。无携带者行为不变（回归 error-handler/t553-utils 全绿）。
- 测试更新：T852 与 T846-rbac-roles 的「重复 ID」用例由锁死 500 改为期望 409（analyze 过程中误改了 T846 两处抛错→500 用例，第一轮回归即捕获并已更正）。

### 4) `validateNextRequest` 未 await `json()`（已修复）
- 根因：`src/lib/security/signature.ts` 同步把 `request.json()` 返回的 Promise 当 body 参与签名（JSON.stringify→"{}"），带 body 的 POST 恒按空对象验签。
- 修复：函数改 `async` 并 `await request.json()`，返回 `Promise<{valid, reason?}>`。全仓 prod 调用方 grep 为空（仅测试引用），签名变更无生产影响面。
- 测试更新：`signature.test.ts` 与 `T844-signature.test.ts` 改 async；POST 闭环由「恒 false」改为真 body 闭环通过、篡改失败；「签 {} 而 body 非空」由旧掩盖行为改为应失败。

## 改动文件清单与 diff 摘要
| 文件 | 摘要 |
|---|---|
| `src/lib/middleware/security.ts` | +innerHandler 捕获（约 +6 行） |
| `src/app/api/auth/me/route.ts` | handler 模块级构造 + `handler(request)` 调用 |
| `src/lib/api/error-handler.ts` | +carried statusCode 采用逻辑（约 +10 行） |
| `src/lib/security/signature.ts` | async 化 + await json()（2 行签名差异） |
| `src/app/api/__tests__/T852-api-security-contract.test.ts` | 去 security 替身桩、callMe 真调、重复ID 期望 409 |
| `src/lib/security/__tests__/signature.test.ts` / `T844-signature.test.ts` | async 化与新契约断言 |
| `src/app/api/rbac/roles/__tests__/T846-rbac-roles.test.ts` | 重复ID 期望 409（2 处抛错断言保持 500） |

## 测试结果（改前 → 改后，均双跑）
- 改前基线：`npx tsc --noEmit` = **859** 个既存错误；T852（桩语义）47/47。
- 改后 tsc = **853**（净 −6；本次涉及文件 0 新增错误；全仓既存错误未处理，含 websocket compression、T841 NODE_ENV 只读赋值等）。
- T852：**47/47 双跑通过**（真跑 security 中间件，含 login 10/min 真实限流、me 真实请求路径、rbac 重复 ID 真实 409）。
- 回归套件一次全跑（11 文件 341 例）：337/341 → 修正 T846 两处误改断言后全绿；复跑子集（T852/T844/signature/error-handler/T846-login）166/166，二次复跑 T852+T846-rbac 60/60。
- T844-signature 45/45、signature 35/35、error-handler 31/31、t553-utils、security/security-headers/cors-compat、t738-auth-routes 均通过。

## 部署树同步与校验
- 部署树 `/root/7zi-project` 四个源码文件与工作区版本差较大（security.ts 缺工作区大量他人未提交改动、me 路由部署版反而正确、error-handler/signature 为旧基线且工作区干净）。**未整文件覆盖**：仅把本次四处 hunk 外科手术式补入部署树对应位置（innerHandler 捕获、carried statusCode、async/await），4 个测试文件整文件复制并 diff 校验一致（SAME×4）。
- 部署树运行 T852+signature+T844：127 例中 122 通过、5 失败——失败为 T852 附录已记录的双树源码漂移（deploy login 限流计数、audit-logs 数值守卫、admin blacklist/rules 路由实现差），与本次 hunk 无关，未回灌未改断言，待主 Agent 收口。

> 注：本报告原写入 `T853_报告.md`，与 R157 路 14:40 的 bundle-optimizer 同名报告撞名并覆盖了原文（未跟踪文件、无备份，无法逐字恢复）。2026-12-10 21:02 收口时已迁移至本独立文件，旧文件改为显著标注的重建版。教训：写报告前先 `ls T853*` 查重。

## 未处理 / 风险项
- `validateNextRequest` 变为 async：若有仓外/未入库调用方按同步签名使用将拿到 Promise——仓内 grep 无 prod 调用方；建议部署前再全仓复核一次（含 7zi-backend 等子目录）。
- `createErrorResponse` 采用 plain Error 的 statusCode：若某调用方给 Error 挂了非 HTTP 语义的同名数值字段（400–599 内）会被误采用——仓内回归未见此情形，`utils.ts` 同名函数未改（其签名本就要求显式传参）。
- `withSecurity` 修复后 brute-force 的计数路径在真实 login 流程首次被完整走通（此前被递归掩盖）；T852 login 401/429 断言已真跑覆盖，生产上线前建议补一轮真实登录冒烟。

## 合规声明
- 动手前已把工作区全部未提交 diff 备份至 `/tmp/T853-backup.patch`（75252 行）；未覆盖他人未提交改动（security.ts 的既有 WIP 在工作区原样保留在我的 hunk 之外）；未执行 reset/clean/commit/push，未用 `git add -A`，未改任何 `.env*`。
- 备份中的 `M src/app/api/auth/me/route.ts`、`M src/lib/middleware/security.ts` 为备份前既存状态；本次在其上做最小增量修改。
