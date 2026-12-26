# R327-B 报告 —— 前端裸 JSON 解析收敛到 readJsonBody（2026-12-25）

> 任务书：`/root/.openclaw/workspace/DEV_TASKS_20261225_2013_R327.md`「R327-B」+「通用约束」
> 执行者：R327-B 子代理
> 工作目录：`/root/.openclaw/workspace/7zi-frontend`（前端独立子应用）

---

## 1. 目标

把前端 `7zi-frontend/src/app/api/**` 剩余 **2 处**裸 JSON 解析（`request.json()`）收敛到前端公共 helper
`readJsonBody`（`7zi-frontend/src/app/api/_lib/read-json-body.ts`，**只读未改**），使前端侧 JSON 解析门禁归零，
且**不改变任何对外响应文案、状态码与响应流语义**。

---

## 2. 改动清单（4 个文件）

### 2.1 `7zi-frontend/src/app/api/ai/chat/stream/route.ts`（修改）

- 新增 import：`import { readJsonBody } from '@/app/api/_lib/read-json-body'`
- 删除 `parsed = await request.json()` + 外层 try/catch + 「null / 非对象 / 数组」手写判断，
  改为：

```ts
const parsed = await readJsonBody<Record<string, unknown>>(request)

if (!parsed.ok) {
  logger.error(
    '[AI Chat Stream] Invalid JSON body:',
    parsed.reason === 'invalid-json'
      ? new Error('invalid-json')
      : new Error('invalid-body')
  )
  return NextResponse.json({ error: '请求体格式错误' }, { status: 400 })
}

const body = parsed.data as unknown as ChatRequest
```

**契约对齐（逐条）**：

| 输入 | 改造前 | 改造后 | 一致 |
| --- | --- | --- | --- |
| 非法 JSON（语法错误 / 空 body） | 400 `{ error: '请求体格式错误' }` | 400 `{ error: '请求体格式错误' }` | ✅ |
| `null` body | 400 `{ error: '请求体格式错误' }` | 400 `{ error: '请求体格式错误' }` | ✅ |
| 数组 body | 400 `{ error: '请求体格式错误' }` | 400 `{ error: '请求体格式错误' }` | ✅ |
| 标量 body | 400 `{ error: '请求体格式错误' }` | 400 `{ error: '请求体格式错误' }` | ✅ |
| 合法对象 | SSE 200 流 | SSE 200 流（状态码 / headers / 分片语义全不变） | ✅ |

- `logger.error` 调用**保留**（以 `new Error(reason)` 等价方式记录原因）。
- **SSE 成功路径零改动**：状态码 200、`Content-Type: text/event-stream`、`Cache-Control: no-cache`、
  `Connection: keep-alive`、`X-Accel-Buffering: no`、delta 分片 / `done:true` / `data: [DONE]` 全部保持原样。
- 注：helper 对「空 body」判定为 `invalid-json`（原实现空 body 会抛 SyntaxError → 也是 400），对外可观察结果一致。

### 2.2 `7zi-frontend/src/app/api/projects/route.ts`（修改）

- 新增 import：`import { readJsonBody } from '@/app/api/_lib/read-json-body'`
- 删除 `body = await request.json()` + try/catch + `!body || typeof body !== 'object'` 手写判断，改为：

```ts
const parsedBody = await readJsonBody<Record<string, unknown>>(request)

if (!parsedBody.ok) {
  return createErrorResponse(
    new Error(
      parsedBody.reason === 'invalid-json' ? 'Invalid JSON' : 'Invalid request body'
    ),
    400,
    {}
  )
}

const data = parsedBody.data as unknown as ProjectCreateData
```

**契约对齐（逐条）**：

| 输入 | 改造前 | 改造后 | 一致 |
| --- | --- | --- | --- |
| 非法 JSON | 400，底层 message `Invalid JSON` | 400，底层 message `Invalid JSON`（reason=`invalid-json`） | ✅ |
| `null` / 数组 / 标量 | 400，底层 message `Invalid request body` | 400，底层 message `Invalid request body`（reason=`invalid-body`） | ✅ |
| 合法对象 | 走 `name` 校验 → 201 | 同上 | ✅ |

- **鉴权顺序未变**：`users[userId]` → 401 判断仍在 body 解析之前。
  - ⚠️ 事实澄清（与任务书措辞有出入，见 §5）：`403`（`project:create` 权限）由 `ProjectController.createProject`
    上的 `@RequirePermission` 装饰器执行，**位置在 body 解析之后**，改造前后顺序完全一致，本轮未改动。
- `createErrorResponse` 对普通 `Error` 会把对外 `message` 统一改写为 `'An internal error occurred'`，
  原始消息仅在 `NODE_ENV=development` 下以 `error.details.originalMessage` 暴露 —— 这是**改造前就存在**的行为，
  本轮未改变（`Invalid JSON` / `Invalid request body` 属底层 message，非对外 message）。

### 2.3 `7zi-frontend/src/app/api/ai/chat/stream/__tests__/R327-B-invalid-json-400.test.ts`（新增，11 个用例）

覆盖：非法 JSON（语法错误 / 截断字面量 / 空 body / 空白 body）→ 400 `请求体格式错误`；
`null` / 数组 / 字符串标量 / 数字标量 → 400 `请求体格式错误`；
成功路径不回归（200 + `text/event-stream` + 三个 SSE headers + delta/done/`[DONE]`）；
`content` 缺失 → 400 `消息内容不能为空`。

### 2.4 `7zi-frontend/src/app/api/projects/__tests__/R327-B-invalid-json-400.test.ts`（新增，12 个用例）

覆盖：非法 JSON（语法错误 / 截断字面量 / 空 body）→ 400；
`null` / 数组 / 字符串标量 → 400；
鉴权顺序：未知用户 + 非法 JSON → **401**（证明 401 在 body 解析之前）；
无权限用户 + 合法 body → **403**；无权限用户 + 非法 JSON → **400**（与改造前一致）；
成功路径不回归（201 + `success:true` + `data.name` / `data.ownerId`）、缺 name → 400、GET 列表 → 200。

> 说明：`createErrorResponse` 会改写对外 message，故原始文案断言置于
> `NODE_ENV === 'development'` 条件下（`error.details.originalMessage`），主断言为状态码 / `success` / `error.type`。

### 2.5 未改动 / 未触碰

- `7zi-frontend/src/app/api/_lib/**`（helper 只读）—— **未改**
- 后端 `src/**`、`scripts/**`、`.github/**`、其他 `docs/**` —— **未改**
- 既有测试文件（`src/app/api/ai/chat/stream/__tests__/route.test.ts`、
  `src/app/api/projects/__tests__/route.test.ts`）—— **未删未改**
- 未执行任何 `git add / commit / stash / checkout -- / reset / clean`

---

## 3. 实测验收（全部由本代理亲跑）

| 验收项 | 命令 | 结果 |
| --- | --- | --- |
| 前端裸解析归零 | `grep -rn "request.json()\|req.json()" src/app/api --include=*.ts \| grep -v __tests__` | **仅 1 命中**：`_lib/read-json-body.ts:4` 的**注释示例**（任务书允许保留）；无裸调用表达式 |
| 门禁 | `node scripts/audit-api-test-coverage.mjs --check-json-guard --json-guard-root frontend` | **exit 0**；「JSON 解析门禁（R325-B）：扫描 60 个文件（跳过测试文件 65 个）｜裸 json 解析命中 **0 条** → 通过」 |
| 前端 vitest | `cd 7zi-frontend && npx vitest run src/app/api/ai/chat/stream src/app/api/projects` | **Test Files 4 passed (4)｜Tests 53 passed (53)｜0 failed** |
| 前端 eslint | `cd 7zi-frontend && npx eslint src/app/api/ai/chat/stream/route.ts src/app/api/projects/route.ts --ext .ts` | **exit 0**（0 errors，0 warnings；两个新增测试文件因 `.eslintignore` 匹配被忽略，仅产生 2 条 “File ignored” warning，非 error） |
| 类型检查 | `cd 7zi-frontend && npx tsc --noEmit -p tsconfig.json` | 全仓 **3 处 TS 错误**，**全部不在本轮改动文件内**（本轮两个 route + 两个测试文件 **0 错误**）：<br>① `src/app/api/a2a/registry/route.ts(162,63)` TS2345<br>② `src/app/api/performance/cache/route.ts(119,18)` TS2345<br>③ `src/app/api/metrics/__tests__/route.test.ts(128,17)` TS2540<br>→ **本轮未新增任何类型错误** |

补充（契约覆盖审计顺带结果）：审计输出显示「总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）」，
其中前端子应用 58 个路由全部有契约测试。

---

## 4. 与既有行为的一致性核查

- **SSE 端点**：`src/app/api/ai/chat/stream/route.ts` 的成功路径代码块（`ReadableStream` 构造、headers、
  `generateStreamResponse` 调用、done/[DONE] 帧）**一行未改**。
- **既有测试**：本轮新增的 2 个文件为**纯新增**；既有 2 个测试文件的用例全部保留且全绿。
- **helper 语义对齐**：helper 把「空 body」判为 `invalid-json`，与原 `request.json()` 抛 SyntaxError 的可观察结果
  （400）一致；对 `null` / 数组 / 标量判为 `invalid-body`，与原手写判断一致。

---

## 5. 遗留问题 / 需主管留意

1. **任务书关于 403 顺序的措辞与代码实际不符**（已在代码注释与测试中如实标注，未擅自改动行为）：
   任务书写「鉴权顺序不变（`users[userId]` / 401 判断、权限 403 判断仍在 body 解析之前）」，
   但代码实际是 **403 由 `ProjectController.createProject` 上的 `@RequirePermission` 装饰器在 body 解析之后**抛出。
   本轮**未改动**该顺序（保持向后兼容），测试按真实行为断言。
   若主管希望 403 真正前置于 body 解析，需另开任务调整（属行为变更，会影响既有 `route.test.ts` 的「无权限用户」用例语义）。
2. **`createErrorResponse` 的文案改写**：`Invalid JSON` / `Invalid request body` 只是底层 `Error.message`，
   对外 `error.message` 恒为 `'An internal error occurred'`（除 development 环境的 `details.originalMessage`）。
   本轮保持原样未动；若主管希望对外可见这两条文案，需另开任务调整 `createErrorResponse` 的用法
   （例如改用 `createValidationError` / `ApiError`），**超出 R327-B 独占范围**。
3. **全仓 tsc 存在 3 处既有类型错误**（a2a/registry、performance/cache、metrics 测试），与本轮无关，未修。
4. 未推送远端，未做任何 git 写操作。

---

## 6. 交付文件清单

```
M 7zi-frontend/src/app/api/ai/chat/stream/route.ts
M 7zi-frontend/src/app/api/projects/route.ts
A 7zi-frontend/src/app/api/ai/chat/stream/__tests__/R327-B-invalid-json-400.test.ts
A 7zi-frontend/src/app/api/projects/__tests__/R327-B-invalid-json-400.test.ts
A docs/reports/2026-12-25-R327-B-frontend-json-guard-cleanup.md   （本报告）
```
