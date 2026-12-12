# R191-B API 校验/鉴权复测报告

日期：2026-12-12 · 分支：main · 范围：`7zi-frontend/src/app/api/**/route.ts`（58 个路由）

## 方法
- `git status` 先行检查，未动他人未提交改动（并行在制品保留）。
- 脚本扫描：每路由鉴权痕迹（session/auth/401）、400/401/403/500 计数、内部错误回显模式。
- 人工核查中间件：`src/middleware/auth.middleware.ts` 仅保护 `/api/search,/api/data/import,/api/data/export`，且无 Next `middleware.ts` 入口自动挂载（仅 `/api/data/import` 等少数路由内自检）。

## 问题清单

### P1（已修复）500 响应回显内部错误信息
以下 6 文件在 catch 中把 `error.message` 直接返回客户端，可能泄漏文件路径、SQL/驱动细节、内部服务名：
- `src/app/api/performance/alerts/route.ts`（3 处）
- `src/app/api/performance/cache/route.ts`（3 处）
- `src/app/api/performance/queries/route.ts`（3 处）
- `src/app/api/performance/stats/route.ts`（2 处）
- `src/app/api/reports/route.ts`（2 处，`details` 字段）
- `src/app/api/a2a/jsonrpc/route.ts`（1 处，JSON-RPC `-32603` 的 `data`）

### P2（仅记录，未改 — 需产品/鉴权设计决策，非低风险）
32 个路由无显式鉴权字符串。需逐个判定是「公开接口（health/csrf/feedback 提交/auth 登录）」还是「应鉴权却裸奔（ai/*、alerts/*、performance/*、rooms/[id]/*、workflows/*、data/import、email 等）」。其中：
- `performance/*`、`reports`、`data/import` 为管理/数据类，若确无上游网关鉴权应优先补 `getServerSession`/token 校验 + 401 —— 但这会改变前端未登录调用行为，属中风险，留待主代理拍板后单独任务。
- `health`、`csrf/token`、`auth/login|logout`、`pwa`、`feedback`（提交）为预期公开面。
- 错误响应一致性：各路由风格不一（`{success:false,error}` / `{error,details}` / JSON-RPC envelope），统一需跨文件重构，本次不做。

## 修复（低风险，仅后端 API 文件）
14 处将客户端可见的内部错误替换为通用文案，HTTP 状态码与响应结构不变；服务端已有日志的（reports、a2a）保留日志。
- performance/*：`error: 'Internal server error'`
- reports：`details: 'Internal server error'`
- a2a jsonrpc：`data: 'Internal error'`（与既有 `message:'Internal error'` 一致）

## 验证
- `git diff --stat`：6 文件，14+/14-，无结构变化。
- `npx tsc --noEmit --skipLibCheck` 过滤目标文件：无报错。
- `npx vitest run src/app/api/a2a/jsonrpc/__tests__/route.test.ts`：13/13 通过。
- 复扫：目标文件不再含 `error instanceof Error ? error.message`。
- performance/reports 无现成单测文件，未跑。

## 结论
已消除内部错误信息泄漏面。鉴权覆盖缺口为设计级问题，建议单开任务：先确认部署层（反代/网关）是否已有鉴权，再决定路由内补检范围，避免误伤公开接口与现有前端调用。
