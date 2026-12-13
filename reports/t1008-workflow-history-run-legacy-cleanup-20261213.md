# T1008 — workflow-history / workflow-run 旧集成测试契约收口（2026-12-13）

> 范围：`src/app/api/__tests__/integration/workflow-history.test.ts`、
> `src/app/api/__tests__/integration/workflow-run.test.ts` 两文件。
> **未改任何生产代码**；与同路由现代测试（`[id]/history/route.test.ts`、
> `[id]/run/route.test.ts` 及各自 `route.coverage.test.ts`）的既有锁定口径对齐。

## 0. 定位（先确认真实文件存在再动手）

T1007 报告点名同域剩余两组旧集成测试。仓库内 `workflow-history` / `workflow-run`
相关测试文件经全量检索后确认如下：

| 文件 | 归属 | 是否本单目标 |
| --- | --- | --- |
| `src/app/api/__tests__/integration/workflow-history.test.ts` | 旧集成测试 | ✅ 是 |
| `src/app/api/__tests__/integration/workflow-run.test.ts` | 旧集成测试 | ✅ 是 |
| `src/app/api/workflow/[id]/history/route.test.ts` | 现代同路由单测 | 否（已绿） |
| `src/app/api/workflow/[id]/history/route.coverage.test.ts` | 现代同路由单测 | 否（已绿） |
| `src/app/api/workflow/[id]/run/route.test.ts` | 现代同路由单测 | 否（已绿） |
| `src/app/api/workflow/[id]/run/route.coverage.test.ts` | 现代同路由单测 | 否（已绿） |
| `src/app/api/workflow/history/export/{route,integration}.test.ts` | history export 域 | 否（已绿） |
| `src/lib/workflow/__tests__/history.test.ts` | history **服务层**单测 | 否（已绿） |

`src/lib/workflow/__tests__/history.test.ts` 是 `WorkflowHistoryService` 服务层单测
（直接打 sqlite），不经过 API 路由、无鉴权门控，契约与现代实现无冲突，故不在本单范围。

## 1. 根因（基线实测 51 failed / 5 passed，共 56 例 / 2 files）

1. **401 截断（主因）**：两条路由现均在函数首行 `await requireBearerAuth(request)`，
   旧集成测试既未携带 `Authorization: Bearer ...`，也未 mock 门控 →
   全部在业务逻辑前以 401 截断，`json.data` 为 undefined，连带后续
   `json.data.entries` / `json.data.instances` 读取报
   `Cannot read properties of undefined`。
2. **错误信封形状不一致**：旧测试 mock 掉了 `src/lib/api/error-handler`，
   自造了一份与生产实现**不同**的错误结构（顶层 `error.type = 'INTERNAL'`、
   `error.type = 'VALIDATION_ERROR'`，缺 `ErrorType` 真实枚举值
   `INTERNAL_ERROR` / `VALIDATION_ERROR` 之外的语义对齐），而现行生产实现统一为
   `{success:false, error:{type, message, userMessage, action, help, details, timestamp}}`。
   旧 run 测试末尾还断言 `json.error` 上直接有 `message` 字段 —— 生产信封里
   `message` 位于 `json.error.message`，且 401 门控响应更直接返回
   `{success:false, error:'Missing or invalid Authorization header'}`（error 为字符串）。
3. 上述两点叠加，使**两个文件 56 例中 51 例红**，仅 5 例（不依赖 `json.data` 的
   宽松断言，如"应返回 200"被 401 打断前的空 body 解析类）侥幸通过。

> 注：这两组旧测试的**成功路径断言本身**（`json.data.entries` / `json.data.total` /
> `json.data.summary` / `json.data.instances` / `json.data.stats` / `json.data.limit` /
> `json.data.offset` / `json.data.instanceId` / `json.data.message`）与现行生产实现的
> `{success, data}` 信封**已经一致**，无需改写业务断言；只需打通鉴权、还原真实错误信封。

## 2. 改动（仅两测试文件，未触碰任何生产代码）

### 2.1 `workflow-history.test.ts`

- 补 `requireBearerAuth` 成功桩（与 T1007 同仓惯例一致）：
  ```ts
  vi.mock('@/lib/auth/require-bearer', () => ({
    requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })),
  }))
  ```
  放在 route import 之前（Vitest `vi.mock` 会被 hoist，此写法与仓库既有惯例一致）。
- **删除对 `src/lib/api/error-handler` 的整块 mock**，改为直接跑生产实现的统一信封，
  这样断言的才是真实契约而不是测试自造的替身。随之移除不再使用的
  `import { NextResponse } from 'next/server'`。
- 保留原有 `workflowHistoryService` 服务 mock（该模块是真正的外部依赖桩，
  与错误信封无关，属于合理隔离）。

### 2.2 `workflow-run.test.ts`

- 同上补 `requireBearerAuth` 成功桩。
- **删除对 `src/lib/api/error-handler` 的整块 mock**，直接跑生产统一信封；
  移除不再使用的 `NextResponse` import。
- 保留原有 `workflowEngine` mock（真实外部依赖桩）。

### 2.3 未改动的部分（刻意为之）

- `workflowId` 不匹配 → 404 的口径：本单两文件**不涉及**跨工作流归属校验
  （history 路由按 `workflowId` 过滤、run 路由回显 `id`），无 400/404 语义分歧，
  故无需按"不匹配一律 404"改写。
- `nodes` vs `nodeExecutions`：该字段差异属 execution details 域，已由 T1007 收口，
  不在本单两文件内。
- 生产路由 `src/app/api/workflow/[id]/{history,run}/route.ts` **一行未动**。

## 3. 验证方式与实跑输出（真实结果）

### 3.1 目标两文件（收口后）

```bash
$ npx vitest run \
  src/app/api/__tests__/integration/workflow-history.test.ts \
  src/app/api/__tests__/integration/workflow-run.test.ts
 Test Files  2 passed (2)
      Tests  56 passed (56)
```
（history 36 例 + run 20 例 = 56 例，全部通过）

### 3.2 目标两文件 + T1007 已收口的 execution 测试 + 同路由现代单测（联合回归）

```bash
$ npx vitest run \
  src/app/api/__tests__/integration/workflow-history.test.ts \
  src/app/api/__tests__/integration/workflow-run.test.ts \
  src/lib/workflow/__tests__/workflow-execution.integration.test.ts \
  'src/app/api/workflow/[id]/history/route.test.ts' \
  'src/app/api/workflow/[id]/history/route.coverage.test.ts' \
  'src/app/api/workflow/[id]/run/route.test.ts' \
  'src/app/api/workflow/[id]/run/route.coverage.test.ts'
 Test Files  7 passed (7)
      Tests  96 passed (96)
```

### 3.3 同域相邻文件（未改动，确认无回归）

```bash
$ npx vitest run \
  src/app/api/workflow/history/export/integration.test.ts \
  src/app/api/workflow/history/export/route.test.ts \
  src/lib/workflow/__tests__/history.test.ts
 Test Files  3 passed (3)
      Tests  44 passed (44)
```

### 3.4 类型检查

```bash
$ pnpm run type-check
TSC_EXIT:0
```

`tsconfig.json` 默认 exclude 掉所有 `*.test.ts`，故上一步不覆盖测试文件；
为单独验证本批两个测试文件的类型正确性，用一次性配置（验证后已删除，未入库）：

```bash
$ NODE_OPTIONS='--max-old-space-size=8192' npx tsc --noEmit -p tsconfig.t1008.tmp.json
EXIT:0        # 0 行输出，两文件零类型错误
```

## 4. 遗留

- `.github/KNOWN-TEST-FAILURES.md` 第二节的泛化签名（2026-10 采集）不逐行删除。
  T1007 曾按体例在该文件追加 `#### T1007 精确收口` 小节；**本单未改该文件**
  ——任务单纪律限定「只碰你负责的测试文件与你的报告文件」，且 `git add` 白名单
  也只含两个测试文件 + 本报告。若需按 T1007 体例登记 T1008 精确签名，
  建议由主管在合并阶段统一补（签名文本见本报告第 1 节「根因」段）。
- `pnpm run type-check:test`（`tsconfig.test.json`，把全部 `src/**/*.ts` 纳入）
  在本单环境下 600s 未跑完（TSC_EXIT=124）；放开堆上限重跑 1800s 后
  `FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory`
  （EXIT=134）。这是**仓级既存**的全量测试编译面 OOM，与本单改动的两个文件无关
  （已用一次性配置单编这两个文件验证：EXIT=0，零错误）。属下一单可单独处置的
  存量问题，不在本单范围。
- `src/app/api/workflow/[id]/history/export/**` 与 `src/lib/workflow/__tests__/history.test.ts`
  虽属 "history" 关键词命中，但已是全绿且契约无冲突，不在本单范围，未改动。

