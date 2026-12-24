# R323-B：后端非法 JSON body 语义修正（500 → 400）

- **日期**：2026-12-25
- **执行者**：7zi 项目开发子代理（独占范围：workflow / ratings / tasks / v1-tenants 四棵子树）
- **上游任务**：R323（全仓审计发现大量路由在 `await request.json()` 处无非法 JSON 兜底）

---

## 一、问题背景

客户端发送非法 JSON（如 `not-json`）时：

1. `await request.json()` 内部 `JSON.parse` 抛 `SyntaxError`；
2. 该异常被路由外层 `catch` 捕获；
3. 统一错误响应按「服务端错误」处理 → 返回 **500 INTERNAL_ERROR**。

但非法 JSON 属于**客户端输入错误**，正确语义应为 **400**。同类问题还有：

- body 为 `null` / 数组 / 标量时，后续代码解引用 `body.xxx` 抛 `TypeError` → 同样落到 500；
- 静默吞掉异常的实现（`request.json().catch(() => ({}))`）会把非法输入当成「空 body」处理，掩盖了客户端错误。

---

## 二、排查结果（全量 `request.json()` 调用点）

在四棵子树内逐个排查 `await request.json()` / `req.json()` 调用点，共 **16 处**：

| # | 文件 | 方法 | 改前 | 改后 | 处置 |
|---|------|------|------|------|------|
| 1 | `src/app/api/workflow/route.ts` | POST | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 2 | `src/app/api/workflow/[id]/route.ts` | PUT | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 3 | `src/app/api/workflow/[id]/run/route.ts` | POST | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 4 | `src/app/api/workflow/[id]/versions/route.ts` | POST | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 5 | `src/app/api/workflow/[id]/versions/settings/route.ts` | PUT | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 6 | `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts` | POST | 静默吞掉（`.catch(() => ({}))`）→ 当成空 body 处理 | **400 VALIDATION_ERROR**（无 body 仍按空对象走成功路径） | ✅ 已修 |
| 7 | `src/app/api/workflow/history/export/route.ts` | POST | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 8 | `src/app/api/ratings/route.ts` | POST | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 9 | `src/app/api/ratings/[id]/route.ts` | PATCH | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 10 | `src/app/api/ratings/[id]/helpful/route.ts` | POST | 400（已有兜底） | 400（不变） | ➖ 本就合规，未改 |
| 11 | `src/app/api/tasks/route.ts` | POST | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 12 | `src/app/api/v1/tenants/route.ts` | POST | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 13 | `src/app/api/v1/tenants/[id]/route.ts` | PUT | 500 INTERNAL_ERROR | **400 VALIDATION_ERROR** | ✅ 已修 |
| 14 | `src/app/api/v1/tenants/accept/route.ts` | POST | 500 INTERNAL_ERROR | **400 INVALID_REQUEST** | ✅ 已修 |
| 15 | `src/app/api/v1/tenants/switch/route.ts` | POST | 500 INTERNAL_ERROR | **400 INVALID_REQUEST** | ✅ 已修 |
| 16 | `src/app/api/v1/tenants/login/route.ts` | POST | 500 INTERNAL_ERROR | **400 INVALID_REQUEST** | ✅ 已修 |
| 17 | `src/app/api/v1/tenants/invite/route.ts` | POST | 500 INTERNAL_ERROR | **400 INVALID_REQUEST** | ✅ 已修 |
| 18 | `src/app/api/v1/tenants/transfer/route.ts` | POST | 500 INTERNAL_ERROR | **400 INVALID_REQUEST** | ✅ 已修 |

> 其中 `src/app/api/tasks/rate-limit-example.ts` 只是文档示例文件，不参与运行时，无 `request.json()` 调用点，未改动。

**共 17 处调用点，其中 16 处需修复，1 处（ratings/[id]/helpful）本就合规。**

---

## 三、改动点清单（文件:行）

| 文件 | 改前状态码 | 改后状态码 | 错误码 | 说明 |
|------|-----------|-----------|--------|------|
| `src/app/api/workflow/route.ts:63-84` | 500 | 400 | `VALIDATION_ERROR` | 非法 JSON → 400；null/数组/标量 → 400 |
| `src/app/api/workflow/[id]/route.ts:165-185` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/workflow/[id]/run/route.ts:28-45` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/workflow/[id]/versions/route.ts:60-90` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/workflow/[id]/versions/settings/route.ts:44-68` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts:28-52` | 静默吞掉（200/404） | 400 | `VALIDATION_ERROR` | 改为读 raw text 后 `JSON.parse`，非法 JSON → 400；**完全没有 body 仍按空对象走成功路径**（向后兼容） |
| `src/app/api/workflow/history/export/route.ts:37-52` | 500 | 400 | `VALIDATION_ERROR` | 修复 T134 报告 D1/D2 |
| `src/app/api/ratings/route.ts:257-274` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/ratings/[id]/route.ts:20-38` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/tasks/route.ts:524-542` | 500 | 400 | `VALIDATION_ERROR` | 解析**提前到 `ensureTasksTable()` 之前**，非法 body 不再触发建表 DDL 副作用 |
| `src/app/api/v1/tenants/route.ts:52-74` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/v1/tenants/[id]/route.ts:86-106` | 500 | 400 | `VALIDATION_ERROR` | 同上 |
| `src/app/api/v1/tenants/accept/route.ts:16-46` | 500 | 400 | `INVALID_REQUEST` | 同上 |
| `src/app/api/v1/tenants/switch/route.ts:26-57` | 500 | 400 | `INVALID_REQUEST` | 同上 |
| `src/app/api/v1/tenants/login/route.ts:15-45` | 500 | 400 | `INVALID_REQUEST` | 同上 |
| `src/app/api/v1/tenants/invite/route.ts:26-57` | 500 | 400 | `INVALID_REQUEST` | 同上 |
| `src/app/api/v1/tenants/transfer/route.ts:26-57` | 500 | 400 | `INVALID_REQUEST` | 同上 |

### 统一兜底模式

```ts
// R323-B：非法 JSON 属于客户端输入错误 → 400（此前落入 catch → 500）
let parsed: unknown
try {
  parsed = await request.json()
} catch {
  return createValidationError('Request body must be valid JSON')   // 400
}
// null / 数组 / 标量 body → 400，避免读取 body.xxx 抛 TypeError
if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
  return createValidationError('Request body must be a JSON object') // 400
}
const body = parsed as <既有类型>
```

---

## 四、前后对照表

### 4.1 请求示例

```http
POST /api/workflow
Content-Type: application/json

not-json
```

| | 改前 | 改后 |
|---|---|---|
| HTTP 状态码 | `500 Internal Server Error` | `400 Bad Request` |
| 错误码 | `INTERNAL_ERROR` | `VALIDATION_ERROR` / `INVALID_REQUEST` |
| 错误信息 | `Internal server error` | `Request body must be valid JSON` |

### 4.2 null body

```http
POST /api/v1/tenants
Content-Type: application/json

null
```

| | 改前 | 改后 |
|---|---|---|
| HTTP 状态码 | `500`（`TypeError: Cannot read properties of null (reading 'name')`） | `400` |
| 响应体 | `{ success:false, error:{ code:'INTERNAL_ERROR', message:'Internal server error' } }` | `{ success:false, error:{ code:'VALIDATION_ERROR', message:'Request body must be a JSON object' } }` |

### 4.3 正常 body（成功路径不变）

| 端点 | 改前 | 改后 |
|------|------|------|
| `POST /api/workflow` | 201 | 201（不变） |
| `POST /api/workflow/[id]/versions/[versionId]/rollback` | 200 | 200（不变；**无 body 仍走成功路径**） |
| `POST /api/workflow/history/export` | 200 | 200（不变） |
| `POST /api/ratings` | 200 | 200（不变） |
| `POST /api/tasks` | 201 | 201（不变） |
| `POST /api/v1/tenants` | 201 | 201（不变） |
| `PUT /api/v1/tenants/[id]` | 200 | 200（不变） |
| `POST /api/v1/tenants/{accept,switch,login,invite,transfer}` | 200 | 200（不变） |

### 4.4 鉴权失败（语义不变）

| 场景 | 状态码 |
|------|--------|
| `requireBearerAuth` 失败（workflow 子树） | 401（不变） |
| `withAuth` 失败（tasks） | 401（不变） |
| `requireIdentity` 失败（tenants 列表 / 单条） | 401（不变） |
| `tenantAuthMiddleware` 失败（tenants switch/invite/transfer） | 401（不变） |
| `tenantAuthService.verifyAndGetContext` 返回空（accept） | 401（不变） |

**鉴权检查一律排在 body 解析之前**（tenants switch/invite/transfer、accept 已如此），因此未认证请求依旧先返回 401，不会因 body 非法而泄露「解析成功与否」的信息。

---

## 五、契约测试

### 5.1 新增测试文件

| 文件 | 用例数 | 覆盖 |
|------|-------|------|
| `src/app/api/workflow/__tests__/R323-B-invalid-json-400.test.ts` | 21 | workflow 全 7 个端点：非法 JSON → 400、null → 400、数组 → 400、正常 → 2xx、鉴权 → 401 |
| `src/app/api/ratings/__tests__/R323-B-invalid-json-400.test.ts` | 8 | POST /api/ratings、PATCH /api/ratings/[id]：非法 JSON / null / 数组 / 标量 → 400，正常 → 2xx |
| `src/app/api/tasks/__tests__/R323-B-invalid-json-400.test.ts` | 6 | POST /api/tasks：非法 JSON / null / 数组 / 标量 → 400，正常 → 201，鉴权 → 401，且非法 body 不触发建表 DDL |
| `src/app/api/v1/tenants/__tests__/R323-B-invalid-json-400.test.ts` | 27 | tenants 全 7 个端点：非法 JSON / null / 数组 → 400，正常 → 2xx，鉴权 → 401 |

**新增用例合计：62 条。**

### 5.2 既有测试更新（未删除任何用例，仅把「旧行为断言」改为「新语义断言」）

既有 6 条用例原本**显式锁定**「非法 JSON → 500」这一缺陷行为。它们属于本次任务的语义变更范围，故改写断言（用例本身保留）：

| 文件 | 用例 | 改前断言 | 改后断言 |
|------|------|---------|---------|
| `src/app/api/v1/tenants/__tests__/route.test.ts` | `500: createTenant 抛错兜底；非法 JSON 亦兜底` | 非法 JSON → 500 `INTERNAL_ERROR` | 非法 JSON → 400 `VALIDATION_ERROR`，且不调用 `createTenant` |
| `src/app/api/v1/tenants/accept/__tests__/route.test.ts` | `500 INTERNAL_ERROR: 请求体不是合法 JSON 时兜底` | 500 `INTERNAL_ERROR` | 400 `INVALID_REQUEST` |
| `src/app/api/v1/tenants/transfer/__tests__/route.test.ts` | `500 INTERNAL_ERROR: 请求体非 JSON 时兜底` | 500 `INTERNAL_ERROR` | 400 `INVALID_REQUEST` |
| `src/app/api/workflow/[id]/run/route.coverage.test.ts` | `returns an error response when the body is not valid JSON` | 500 | 400 |
| `src/app/api/workflow/[id]/run/__tests__/t743-coverage.test.ts` | `非法 JSON 请求体 → 500 信封 …` | 500 | 400 |
| `src/app/api/workflow/[id]/versions/route.coverage.test.ts` | `returns an error response when the body is malformed JSON` | 500 | 400 + 断言未创建版本 |
| `src/app/api/workflow/history/export/route.test.ts` | `should surface a malformed JSON body as a structured 500 error…`（T134 D1） | 500 `INTERNAL_ERROR` | 400 `VALIDATION_ERROR` |
| `src/app/api/workflow/history/export/route.test.ts` | `should surface a null JSON body as a structured 500 error…`（T134 D2） | 500 `INTERNAL_ERROR` | 400 `VALIDATION_ERROR` |

### 5.3 vitest 运行输出（限定路径）

```
$ npx vitest run src/app/api/workflow src/app/api/ratings src/app/api/tasks src/app/api/v1/tenants

 Test Files  51 passed (51)
      Tests  555 passed (555)
   Start at  00:37:23
   Duration  60.42s (transform 6.14s, setup 32.67s, import 15.22s, tests 5.06s, environment 99.73s)

 Process exited with code 0
```

### 5.4 TypeScript 检查（限定本次改动子树）

```
$ npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "api/(workflow|ratings|tasks|v1/tenants)"
TSC-SCOPE-CLEAN
```

（本次改动子树 **零 TS 报错**；因 `request.json()` 返回 `any`，为消除隐式 `any` 传播，对解析结果补了显式类型收窄，未改变任何既有字段语义。）

---

## 六、git diff --stat

### 6.1 已跟踪文件（修改）

```
 src/app/api/ratings/[id]/route.ts                  | 14 ++++++++-
 src/app/api/ratings/route.ts                      | 18 +++++++++--
 src/app/api/tasks/route.ts                        | 16 ++++++++--
 src/app/api/v1/tenants/[id]/route.ts              | 21 +++++++++++-
 src/app/api/v1/tenants/__tests__/route.test.ts    |  9 ++++--
 .../api/v1/tenants/accept/__tests__/route.test.ts |  6 ++--
 src/app/api/v1/tenants/accept/route.ts            | 31 ++++++++++++++++++-
 src/app/api/v1/tenants/invite/route.ts            | 32 ++++++++++++++++++-
 src/app/api/v1/tenants/login/route.ts             | 31 ++++++++++++++++++-
 src/app/api/v1/tenants/route.ts                   | 36 ++++++++++++++++++----
 src/app/api/v1/tenants/switch/route.ts            | 32 ++++++++++++++++++-
 .../v1/tenants/transfer/__tests__/route.test.ts   |  6 ++--
 src/app/api/v1/tenants/transfer/route.ts          | 32 ++++++++++++++++++-
 src/app/api/workflow/[id]/route.ts                | 22 +++++++++++-
 .../[id]/run/__tests__/t743-coverage.test.ts      |  4 +--
 .../api/workflow/[id]/run/route.coverage.test.ts  |  4 +--
 src/app/api/workflow/[id]/run/route.ts            | 21 ++++++++++++--
 .../[id]/versions/[versionId]/rollback/route.ts   | 20 +++++++++++-
 .../workflow/[id]/versions/route.coverage.test.ts |  5 +--
 src/app/api/workflow/[id]/versions/route.ts       | 31 +++++++++++++++++--
 src/app/api/workflow/[id]/versions/settings/route.ts | 24 ++++++++++++---
 src/app/api/workflow/history/export/route.test.ts | 24 ++++++---------
 src/app/api/workflow/history/export/route.ts      | 14 ++++++++-
 src/app/api/workflow/route.ts                     | 35 +++++++++++++++++----
 24 files changed, 424 insertions(+), 64 deletions(-)
```

### 6.2 新增文件（未跟踪）

```
 src/app/api/workflow/__tests__/R323-B-invalid-json-400.test.ts   | 329 行
 src/app/api/ratings/__tests__/R323-B-invalid-json-400.test.ts    | 162 行
 src/app/api/tasks/__tests__/R323-B-invalid-json-400.test.ts      | 141 行
 src/app/api/v1/tenants/__tests__/R323-B-invalid-json-400.test.ts | 350 行
                                                        合计 982 行
```

---

## 七、向后兼容性说明

1. **既有成功路径完全不变**：所有端点在 body 合法时走的分支、返回状态码、响应体结构均未改动。
2. **既有字段语义未变**：`createRequest` / `body` 各字段的取值与传递方式不变，仅补了 TS 类型收窄。
3. **既有 401 / 403 语义未变**：鉴权检查位置保持在 body 解析之前。
4. **唯一的行为收紧**：`workflow/[id]/versions/[versionId]/rollback` 原先对非法 JSON 静默按空 body 处理（返回 200/404），现改为 400。这是本次任务明确要求修正的语义，且**完全没有 body**（空 body）仍然按空对象处理 → 走成功路径，不会破坏既有客户端调用。

---

## 八、遗留问题 / 后续建议

1. **其他子树仍有同类问题**：本次仅处理 workflow / ratings / tasks / v1-tenants 四棵子树。仓库中其他 `src/app/api/**` 子树（如 notifications、reports、issues 等）仍有 `await request.json()` 无兜底的情况，建议由主管派发 R323-C / R323-D 覆盖。
2. **未抽取公共 helper**：为遵守「独占范围」硬约束（不得修改 `src/lib/**`），本次在每个路由内**就地**实现兜底样板代码。后续建议在 `src/lib/api/` 下新增统一的 `readJsonObject(request)` 工具（返回 `{ ok, value } | { ok:false, response }`），再逐步收敛这 16 处重复代码。
3. **`ratings` 可选鉴权**：`POST /api/ratings` 使用「可选鉴权」（无 token 时允许匿名提交），因此无法断言该端点的 401 行为，契约测试只覆盖 400 与 2xx。其余有强制鉴权的端点均已断言 401。
4. **未运行全量 vitest / 全量 tsc**：遵守任务硬约束，测试与类型检查均限定在本次改动子树范围内。
5. **`git add` / `commit` 未执行**：遵守硬约束，改动全部留在工作区，由主管统一提交。
