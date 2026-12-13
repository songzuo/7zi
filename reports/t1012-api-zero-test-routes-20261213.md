# T1012 — 主仓 API 零测试路由补齐（5 路由）报告

**任务单**：`docs/dev-task-20261213-R206-T1012-1016.md` → 「T1012」一节
**任务号**：T1012（因并行 cron 占用 T1008–T1011 号段而订正）
**执行时间**：2026-12-13 ~ 2026-12-14（Asia/Shanghai）
**执行范围**：仅新增测试文件 + 本报告；未改动任何既有生产文件、既有测试文件、CI 配置、env、lockfile；未执行任何 git 写操作（无 add/commit/push/reset/clean/stash/revert）。

---

## 一、文件清单

### 新增测试文件（5 个，本任务唯一产物）

| 文件 | 路由 | 用例数 |
|---|---|---|
| `src/app/api/reports/__tests__/templates-route.test.ts` | `src/app/api/reports/templates/route.ts`（GET） | 15 |
| `src/app/api/reports/__tests__/custom-route.test.ts` | `src/app/api/reports/custom/route.ts`（POST） | 14 |
| `src/app/api/reports/__tests__/generate-route.test.ts` | `src/app/api/reports/generate/route.ts`（GET + POST） | 17 |
| `src/app/api/user/avatar/__tests__/avatar-route.test.ts` | `src/app/api/user/avatar/route.ts`（POST + DELETE） | 24 |
| `src/app/api/monitoring/realtime/__tests__/realtime-route.test.ts` | `src/app/api/monitoring/realtime/route.ts`（GET + `getSocketIOServer`） | 6 |

合计 **76 个新用例**。

### 新增报告文件（1 个）

- `reports/t1012-api-zero-test-routes-20261213.md`（本文件）

### 修改文件

**无。** 工作区中出现的其他改动（`src/app/api/__tests__/integration/workflow-*.test.ts` 的 M 状态、`7zi-frontend/src/components/analytics/**` 的新文件）均来自并行 worker，**非本任务产物**，未触碰。

---

## 二、mock 范式

参照任务单指定的 `src/app/api/v2/permissions/__tests__/assign-remove-role-route.test.ts`：

- `vi.hoisted()` 建立 `boundary` 边界对象，承载 mock 函数与可变状态（如 `authMode`）。
- `vi.mock()` 替换依赖边界：
  - reports 三路由：`@/lib/auth/require-bearer`（鉴权）、`@/lib/ai/reports`（`reportGenerator`，禁真实 DB）、`@/lib/logger`（禁 Sentry 真实初始化）。
  - avatar：`@/lib/auth/jwt`（`verify`）、`@/lib/auth/repository`（`getUserById`/`updateUser`）、`@/lib/storage/avatar`（`saveAvatarFile`/`deleteAvatarFile`，其余用 `importOriginal` 保留真实白名单逻辑）、`@/lib/logger`。
  - realtime：`socket.io`（Server 替身）、三个 monitoring 服务模块（`initialize` 替身）。
- `NextRequest` 直接构造请求对象，multipart 用 `FormData` + `File`。

---

## 三、各路由覆盖点

### 3.1 `GET /api/reports/templates`

覆盖：鉴权 401（不触碰引擎）；正常 200 信封（`success/data/templates/total/timestamp`）；模板摘要只暴露元信息（无 `sections`/`content`）；`variables` 被裁剪为 5 字段；`?type=` 过滤；`?language=` 过滤；`?type=&language=` 组合过滤；**合法但无匹配 → 200 空列表**（区别于非法值 400）；非法 `type` → 400 `VALIDATION_ERROR` + `details.allowed`；非法 `language` → 400；空串参数 → 400；超长非法参数 → 400；引擎抛 `Error` → 500；引擎抛非 Error → 500；模板缺 `variables` → 500。

### 3.2 `POST /api/reports/custom`

覆盖：鉴权 401；正常 200（`report` + `timestamp`）；参数原样透传给 `generateCustom`（含 `language`/`tone`/`filters`/`customRange`）；缺 `title` → 400；`title=''` → 400；缺 `timeRange` → 400；`sections=[]` → 400；`sections` 非数组 → 400；非法 JSON → 500；`body=null` → 500；生成器抛异常 → 500；抛非 Error → 500；`title` 超长 100k → 200 原样透传；非法 `language`/`tone` → 200 原样透传（无白名单）。

### 3.3 `GET/POST /api/reports/generate`

GET：鉴权 401；200 返回 `supportedTypes`/`templates`/`options`（`timeRanges`/`languages`/`tones`）；GET 模板摘要不含 `version`/`variables`；GET **忽略** `type`/`language` 查询参数（不报 400）；模板列表异常 → 500。
POST：鉴权 401；200 返回 `report`；请求体 → `ReportGenerateRequest` 结构化映射（含 `options` 子对象）；缺 `timeRange` → 400；`timeRange=''` → 400；缺 `templateId`/`templateType` 放行；非法枚举原样透传；非法 JSON → 500；`body=null` → 500；生成器异常/非 Error → 500；`maxSections` 越界原样透传。

### 3.4 `POST/DELETE /api/user/avatar`

POST：无 Authorization → 401（不读用户表）；token 无效 → 401；**agent token → 403**；正常 200（`avatarUrl`/`avatar` + `updateUser` 写回）；替换旧头像 → 清理旧托管文件；新旧头像相同 → 不重复删除；缺 `avatar` 字段 → 400；空文件 → 400；非法 MIME → 400（文案含允许类型）；超限 → 400（含 MB 数）；**IDOR**（表单 `user_id` 不一致 → 403）；`user_id` 一致放行；用户不存在 → 404；`status=deleted` → 404；非 multipart 体 → 400；存储层异常 → 500。
DELETE：无 Authorization → 401；正常 200（`avatarUrl=null` + 清空 + 删文件）；无旧头像仍 200 且 `deleteAvatarFile(null)`；IDOR → 403；一致放行；用户不存在 → 404；已删除 → 404；仓储异常 → 500。

### 3.5 `GET /api/monitoring/realtime` + `getSocketIOServer`

GET：200 + `Content-Type: application/json`；返回 `{message, status:'ok'}` 且 `message` 指向 `/api/monitoring/ws`；GET 不触发 Socket.IO 初始化；GET 响应体非标准信封（裸 JSON，无 `success`/`data`，键集合恰为 `message`+`status`）。
`getSocketIOServer`：首次创建实例（`path=/api/monitoring/ws`、`transports=['websocket','polling']`）并初始化 dashboard/metrics/alert 三个服务；重复调用复用同一实例（单例）不重复初始化；`NEXT_PUBLIC_APP_URL` 未设置时 CORS origin 回退 `*`。

---

## 四、实跑输出（原样）

### 4.1 定向测试

命令：

```
npx vitest run src/app/api/reports src/app/api/user/avatar src/app/api/monitoring/realtime
```

输出（末次完整运行）：

```
 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/app/api/user/avatar/__tests__/avatar-route.test.ts (24 tests) 245ms
 ✓ src/app/api/reports/__tests__/T930-reports.test.ts (53 tests) 2152ms
     ✓ 无 Authorization -> 401 735ms
     ✓ 无 Authorization -> 401 352ms
 ✓ src/app/api/reports/__tests__/templates-route.test.ts (15 tests) 475ms
 ✓ src/app/api/reports/__tests__/generate-route.test.ts (17 tests) 351ms
 ✓ src/app/api/reports/__tests__/custom-route.test.ts (14 tests) 423ms
stdout | src/app/api/monitoring/realtime/__tests__/realtime-route.test.ts > getSocketIOServer > 首次调用创建 Socket.IO 实例（path=/api/monitoring/ws）并初始化三个服务
[RealTimeMonitoring] Socket.IO server initialized
stdout | src/app/api/monitoring/realtime/__tests__/realtime-route.test.ts > getSocketIOServer > 重复调用复用同一实例（单例），不重复初始化
[RealTimeMonitoring] Socket.IO server initialized
stdout | src/app/api/monitoring/realtime/__tests__/realtime-route.test.ts > getSocketIOServer > CORS origin 取自 NEXT_PUBLIC_APP_URL，未设置时回退为 *
[RealTimeMonitoring] Socket.IO server initialized
 ✓ src/app/api/monitoring/realtime/__tests__/realtime-route.test.ts (6 tests) 187ms

 Test Files  6 passed (6)
      Tests  129 passed (129)
   Start at  00:19:15
   Duration  26.55s (transform 6.39s, setup 16.84s, import 2.65s, tests 3.83s, environment 35.54s)
```

> 说明：6 个测试文件中，`T930-reports.test.ts`（53 用例）是仓库**既有**文件，本次一并被该目录级命令扫到，未做任何修改；本任务新增 5 文件共 76 用例全部通过。合计 129 = 53（既有）+ 76（新增）。

### 4.2 类型检查

命令：

```
NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p tsconfig.json
```

输出：

```
exit=0
```

（无任何报错行。新增测试文件未引入 `any` / `@ts-ignore` / `@ts-expect-error`。）

---

## 五、待决项（真实行为怪癖，未改断言迎合实现）

1. **`POST /api/user/avatar` 的 `file instanceof File` 在 jsdom 环境下恒为 false（环境敏感缺陷）。**
   Vitest 默认 `environment: 'jsdom'`（见 `vitest.config.mts`）。此时 `NextRequest.formData()` 由 undici 解析，返回的是 **Node 的 `File`**，而测试全局 `File` 是 **jsdom 的 `File`**，两者不是同一个构造器 → `file instanceof File` 恒 false → 合法上传也会被判为 `Avatar file is required`（400）。
   实测证据（临时探针，已删除）：

   ```
   jsdom env instanceof File: false  ctor File
   node  env instanceof File: true   ctor File
   ```

   本测试文件因此显式声明 `// @vitest-environment node`，让 Node 的 `File` 成为全局 `File`，与 undici 解析结果一致，从而覆盖到真实的成功路径。
   **这是生产代码与测试环境的耦合缺陷**：同一段路由代码在 jsdom 下行为与生产（Node runtime）不同。建议主管决定是否在路由中改用 duck-typing（如 `typeof file?.arrayBuffer === 'function'`）或 `Blob`/`File` 双判。本任务**未改生产代码**。

2. **`GET /api/reports/templates` 与 `GET /api/reports/generate` 的模板摘要字段不一致。**
   `templates` 路由返回 `version` + `variables`；`generate` 路由的 GET 只返回 `id/type/name/description/supportedLanguages/supportedTones`，**缺 `version`/`variables`**。两处摘要形状不同，客户端需分别处理。已按真实行为分别断言，未统一。

3. **`GET /api/reports/generate` 静默忽略 `type`/`language` 查询参数。**
   同一目录下的 `GET /api/reports/templates` 对非法 `type`/`language` 明确 400（T1004 引入），而 `generate` 的 GET 完全不过滤也不报错（哪怕传 `type=bogus`）。契约不一致，疑似遗漏。

4. **`POST /api/reports/generate` 与 `POST /api/reports/custom` 均无枚举白名单校验。**
   `templateType`/`timeRange`/`language`/`tone` 传任意字符串都 200 原样透传给生成器；`maxSections` 无上限校验（`999999` 放行）；`title` 无长度限制（100k 字符放行）。与 `templates` 路由的 400 策略不一致。

5. **`POST /api/reports/custom` 与 `POST /api/reports/generate` 对 `body === null` / 非法 JSON 返回 500 而非 400。**
   `request.json()` 的解析异常被统一 catch → `createErrorResponse` → 500 `INTERNAL_ERROR`。客户端无法区分「JSON 语法错误」与「服务端崩了」。

6. **`GET /api/monitoring/realtime` 不走标准信封。**
   直接 `new Response(JSON.stringify(...))`，返回裸 `{message, status}`，缺 `success`/`data`/`timestamp`。仓库其余 API 路由统一用 `createSuccessResponse`。与全站 API 契约不一致。

7. **`getSocketIOServer` 在 Vitest 下可测，但生产中依赖自定义 server 传入 `HTTPServer`。**
   本次用 `socket.io` 替身覆盖了构造与单例语义；真实 `SocketIOServer` 的 upgrade/鉴权行为**不在本任务覆盖范围**（该路由也不做鉴权——任何人都可连 `/api/monitoring/ws` 拿实时指标与告警，**建议主管评估是否为监控数据加鉴权**）。

8. **`POST /api/user/avatar` 的 401 响应体是裸 `{success:false, error}`**，与全站 `ErrorResponse`（`error.type`/`error.message`/`error.userMessage`…）不一致；`DELETE` 同理。属既有实现，本次如实断言。

9. **未覆盖项（明确声明）**：
   - `getSocketIOServer` 中三个监控服务（`realTimeDashboard`/`enhancedMetricsCollector`/`alertManager`）的**内部逻辑**（订阅管理、指标聚合、告警规则）不在本次范围，只断言了 `initialize()` 被调用一次。
   - `reportGenerator` 内部（模板引擎 / 数据聚合器 / NLG）未测，本次按既有 `T930-reports.test.ts` 惯例整体 mock 掉。
   - 真实文件系统落盘（`saveAvatarFile` 写 `public/uploads/avatars`）未测——本次 mock 掉以免污染工作区；`src/lib/storage/avatar.ts` 自身不在本次 5 路由范围内。

---

## 六、纪律自检

- [x] 未修改任何既有 `route.ts` / lib / 既有测试文件
- [x] 未执行 `git add` / `commit` / `push` / `reset` / `clean` / `stash` / `revert`
- [x] 未跑全量 `vitest`（仅跑本路定向目录）
- [x] 未新增 `any` / `@ts-ignore` / `@ts-expect-error`
- [x] 未改 `.github/workflows/*`、`.env*`、`next.config.ts`、`package.json`、lockfile
- [x] 未改 `botmem/`、`vendor/`、`archive/`、`7zi-backend/`
- [x] 报告路径与文件名按订正要求：`reports/t1012-api-zero-test-routes-20261213.md`
