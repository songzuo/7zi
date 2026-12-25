# R324-A 报告 —— 公共 helper `readJsonBody` 收敛（R323-B 内联样板 → 单一 helper）

- **执行代理**：R324-A（代码优化 + 测试编写）
- **落盘时间**：2026-12-25 02:13 ~ 02:45 (Asia/Shanghai)
- **任务书**：`DEV_TASKS_20261225_0213_R324.md` → 「R324-A」章节
- **工作副本**：`/root/.openclaw/workspace`（主仓）
- **结论**：✅ **全部通过** —— helper 落地、18 个路由样板收敛、30 条 helper 单测、585 条子树用例全绿、eslint exit 0

---

## 1. 交付物

### 1.1 公共 helper（**最优先产出，已先行落盘供 R324-B 使用**）

`src/lib/api/read-json-body.ts`（新增，82 行）

语义与前端 `7zi-frontend/src/app/api/_lib/read-json-body.ts` **完全一致**（逐行对齐，仅注释里的任务编号从 R323-C 改为 R324-A）：

| 导出 | 说明 |
| --- | --- |
| `ReadJsonBodyFailureReason` | `'invalid-json' \| 'invalid-body'` |
| `ReadJsonBodyResult<T>` | `{ ok: true, data }` \| `{ ok: false, reason }` |
| `ReadJsonBodyOptions` | `allowArray` / `allowEmpty` / `emptyValue` |
| `INVALID_JSON_MESSAGE` | `'Invalid JSON body'` |
| `INVALID_BODY_MESSAGE` | `'Invalid request body'` |
| `readJsonBody(request, options?)` | 主函数 |

关键行为：

- `invalid-json`：空 body（空串或纯空白）/ 语法非法 JSON / `text()` 抛错 / `json()` 抛错
- `invalid-body`：`null` / 数字 / 字符串 / 布尔 / 数组（数组需 `allowArray: true` 显式放开）
- **兼容仅实现 `json()` 的 mock 请求对象**（无 `text()` 时走 `json()` 分支）
- `allowEmpty: true` 时空 body 返回 `emptyValue ?? {}`
- `allowArray: true` 时数组返回 `ok: true`

### 1.2 helper 单测

`src/lib/api/__tests__/read-json-body.test.ts`（新增，30 条用例）

覆盖矩阵：

| 分组 | 用例数 | 覆盖点 |
| --- | --- | --- |
| 正常路径 | 3 | 正常对象 / 空对象 `{}` / 泛型类型标注 |
| 非法 JSON | 4 | 语法非法 `not-json` / 截断 JSON / 空 body / 纯空白 body |
| 合法但非对象 | 5 | `null` / 数字 / 字符串 / 布尔 / 数组（默认 `invalid-body`） |
| `allowArray` | 3 | 数组放开 / 空数组 / 不影响 null 与标量 |
| `allowEmpty` | 4 | 空 body → `{}` / `emptyValue` / 空白 body / 不豁免语法非法 |
| 仅 `json()` 的 mock | 5 | 对象 / 数组 / 数组+allowArray / null / `json()` 抛错 |
| `text()` 抛错 | 2 | → `invalid-json` / +`allowEmpty` 仍为 `invalid-json` |
| 常量与类型 | 3 | 常量稳定性 / 结果类型窄化 / 真实 `Request` 对象（合法 + 非法） |

### 1.3 收敛的 18 处内联样板

全部位于本任务独占子树 `src/app/api/{workflow,ratings,tasks,v1/tenants}/**`：

| # | 文件 | 端点 | 失败响应构造 |
| --- | --- | --- | --- |
| 1 | `src/app/api/workflow/route.ts` | POST | `createValidationError` |
| 2 | `src/app/api/workflow/[id]/route.ts` | PUT | `createValidationError` |
| 3 | `src/app/api/workflow/[id]/run/route.ts` | POST | `createValidationError` |
| 4 | `src/app/api/workflow/[id]/versions/route.ts` | POST | `createValidationError` |
| 5 | `src/app/api/workflow/[id]/versions/settings/route.ts` | PUT | `createValidationError` |
| 6 | `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts` | POST | `createValidationError`（**`allowEmpty: true`**，保留"无 body 走成功路径"的历史兼容） |
| 7 | `src/app/api/workflow/history/export/route.ts` | POST | `createValidationError`（英文文案） |
| 8 | `src/app/api/ratings/route.ts` | POST | `createValidationError` + `logRequestComplete` |
| 9 | `src/app/api/ratings/[id]/route.ts` | PATCH | `createValidationError`（2 空格缩进变体） |
| 10 | `src/app/api/ratings/[id]/helpful/route.ts` | POST | `createValidationError` + `logRequestComplete`（两条文案不同，见下） |
| 11 | `src/app/api/tasks/route.ts` | POST | `createValidationErrorResponse` |
| 12 | `src/app/api/v1/tenants/route.ts` | POST | `NextResponse.json`（`code: 'VALIDATION_ERROR'`） |
| 13 | `src/app/api/v1/tenants/[id]/route.ts` | PUT | `NextResponse.json`（`code: 'VALIDATION_ERROR'`） |
| 14 | `src/app/api/v1/tenants/transfer/route.ts` | POST | `NextResponse.json`（`code: 'INVALID_REQUEST'`） |
| 15 | `src/app/api/v1/tenants/invite/route.ts` | POST | `NextResponse.json`（`code: 'INVALID_REQUEST'`） |
| 16 | `src/app/api/v1/tenants/login/route.ts` | POST | `NextResponse.json`（`code: 'INVALID_REQUEST'`） |
| 17 | `src/app/api/v1/tenants/switch/route.ts` | POST | `NextResponse.json`（`code: 'INVALID_REQUEST'`） |
| 18 | `src/app/api/v1/tenants/accept/route.ts` | POST | `NextResponse.json`（`code: 'INVALID_REQUEST'`） |

收敛后**这 4 个子树内已无任何 `request.json()` / `request.text()` 裸调用**（`grep` 复核为空）：

```
$ grep -rn "request.json()\|request.text()" src/app/api/workflow src/app/api/ratings \
    src/app/api/tasks src/app/api/v1/tenants --include=*.ts | grep -v __tests__ | grep -v "\.test\.ts"
(无输出)
```

---

## 2. 前后代码对照

### 2.1 通用形态（中文文案，workflow 主干）

**改前**（R323-B 内联样板，11 行）：

```ts
    // R323-B：非法 JSON 属于客户端输入错误 → 400（不再兜底成 500）
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      return createValidationError('请求体不是合法的 JSON')
    }
    // null / 数组 / 标量 body → 400，避免读取 body.name 抛 TypeError
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return createValidationError('请求体必须是 JSON 对象')
    }
```

**改后**（R324-A，7 行）：

```ts
    // R324-A：统一走公共 helper 读取请求体（非法 JSON / 非对象 body → 400）
    const parsedResult = await readJsonBody(request)
    if (!parsedResult.ok) {
      return createValidationError(
        parsedResult.reason === 'invalid-json' ? '请求体不是合法的 JSON' : '请求体必须是 JSON 对象'
      )
    }
    const parsed = parsedResult.data as unknown
```

### 2.2 允许空 body 的变体（rollback）

**改前**：

```ts
    let parsed: unknown = {}
    const rawBody = await request.text()
    if (rawBody.trim() !== '') {
      try {
        parsed = JSON.parse(rawBody)
      } catch {
        return createValidationError('请求体不是合法的 JSON')
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return createValidationError('请求体必须是 JSON 对象')
      }
    }
```

**改后**：

```ts
    const parsedResult = await readJsonBody(request, { allowEmpty: true })
    if (!parsedResult.ok) {
      return createValidationError(
        parsedResult.reason === 'invalid-json' ? '请求体不是合法的 JSON' : '请求体必须是 JSON 对象'
      )
    }
    const parsed = parsedResult.data as unknown
```

### 2.3 两条文案不同的变体（ratings/[id]/helpful）

**改前**：非法 JSON → `'Request body must be valid JSON'`；非对象 → `'helpful (or is_helpful) must be a boolean'`（两条独立分支）。

**改后**：同一分支内按 `reason` 三元选择，**文案一字未改**：

```ts
    const parsedResult = await readJsonBody(request)
    if (!parsedResult.ok) {
      const response = await createValidationError(
        parsedResult.reason === 'invalid-json'
          ? 'Request body must be valid JSON'
          : 'helpful (or is_helpful) must be a boolean'
      )
      logRequestComplete(metadata, response, startTime)
      return response
    }
```

### 2.4 tenants 的 NextResponse 变体

**改前**：

```ts
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      return NextResponse.json(
        { success: false, error: { code: 'INVALID_REQUEST', message: 'Request body must be valid JSON' } },
        { status: 400 }
      )
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { success: false, error: { code: 'INVALID_REQUEST', message: 'Request body must be a JSON object' } },
        { status: 400 }
      )
    }
```

**改后**：

```ts
    const parsedResult = await readJsonBody(request)
    if (!parsedResult.ok) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message:
              parsedResult.reason === 'invalid-json'
                ? 'Request body must be valid JSON'
                : 'Request body must be a JSON object',
          },
        },
        { status: 400 }
      )
    }
    const parsed = parsedResult.data as unknown
```

### 2.5 行为等价性论证

| 场景 | 改前 | 改后 | 等价 |
| --- | --- | --- | --- |
| body = `not-json` | `request.json()` 抛 SyntaxError → catch → 400「合法 JSON」文案 | `text()` → `JSON.parse` 抛 → `invalid-json` → 400「合法 JSON」文案 | ✅ |
| body = `null` | 解析成功但 `parsed === null` → 400「JSON 对象」文案 | `invalid-body` → 400「JSON 对象」文案 | ✅ |
| body = `[1,2,3]` | `Array.isArray` → 400「JSON 对象」文案 | `invalid-body` → 400「JSON 对象」文案 | ✅ |
| body = `123` / `"x"` / `true` | `typeof !== 'object'` → 400「JSON 对象」文案 | `invalid-body` → 400「JSON 对象」文案 | ✅ |
| body = `{}` | 通过 | 通过，`data = {}` | ✅ |
| body 缺失（rollback） | `parsed = {}` → 成功路径 | `allowEmpty: true` → `data = {}` → 成功路径 | ✅ |
| 状态码 | 全部 400 | 全部 400 | ✅ |
| 鉴权顺序 | body 解析前 | body 解析前（**未动**） | ✅ |
| `logRequestComplete` 调用 | 失败分支调用 | 失败分支调用 | ✅ |

**注意**：唯一结构性差异是「空 body」的判定位置 —— 改前 `request.json()` 在空 body 上抛错（`invalid-json` 语义），改后 helper 也返回 `invalid-json`；rollback 是唯一显式允许空 body 的路由，已用 `allowEmpty: true` 保留原语义。

---

## 3. 测试证据

### 3.1 helper 单测

```
$ npx vitest run src/lib/api/__tests__/read-json-body.test.ts
 ✓ src/lib/api/__tests__/read-json-body.test.ts (30 tests) 31ms
 Test Files  1 passed (1)
      Tests  30 passed (30)
```

### 3.2 任务书要求的 4 子树 + helper 单测（**限定路径**）

```
$ npx vitest run src/lib/api/__tests__/read-json-body.test.ts \
    src/app/api/workflow src/app/api/ratings src/app/api/tasks src/app/api/v1/tenants

 Test Files  52 passed (52)
      Tests  585 passed (585)
   Duration  96.98s
```

- **既有 R323-B 契约测试 173 条一条未少、一条未改**（4 个 `R323-B-invalid-json-400.test.ts` 保持原样，全绿）
- 相对上轮基线（4 子树 173 条）：`173 + 30（helper 单测）` = 203 条核心契约 + 其余历史用例，合计 **585 条全绿**

### 3.3 路径限定 tsc

```
$ npx tsc -p tsconfig.r324a.json   # include = helper + 单测 + 18 个改动路由
EXIT=0
```

（临时 tsconfig 已删除；**未跑全量 `tsc --noEmit`**）

---

## 4. ESLint

### 4.1 任务书要求的路径限定门禁

```
$ npx eslint src/lib/api/read-json-body.ts src/lib/api/__tests__/read-json-body.test.ts \
    src/app/api/workflow src/app/api/ratings src/app/api/tasks src/app/api/v1/tenants --max-warnings=0
EXIT=0
```

### 4.2 一处必要的配置改动（已记录）

根级 `eslint.config.mjs` 全局忽略 `__tests__/**`（历史原因：存量测试 mock 类型复杂、需 `@ts-nocheck`）。
显式把 `src/lib/api/__tests__/read-json-body.test.ts` 列入命令行会让 eslint 报
`File ignored because of a matching ignore pattern` 警告，在 `--max-warnings=0` 下直接 exit 1。

**最小化修复**（只放开这一个文件，不影响存量）：

```js
      '__tests__/**',
      '__mocks__/**',
      // R324-A：公共 helper 的单测文件需要真正被 lint（任务书要求 --max-warnings=0 门禁）。
      // 只放开这一个文件，其余 __tests__ 仍按上面的规则忽略，
      // 避免把同目录存量测试文件的 warning 引入门禁。
      '!src/lib/api/__tests__/read-json-body.test.ts',
```

> 试过 `'!src/lib/api/__tests__/**'`（放开整个目录），会把同目录存量文件
> （`t553-utils.test.ts` 等 6 个文件、6 errors / 34 warnings）的历史问题拉进门禁 → 已收窄为单文件。

**生效性验证**（注入未使用变量，确认该文件确实被 lint，随后还原）：

```
$ npx eslint src/lib/api/__tests__/read-json-body.test.ts
  291:7  warning  'unusedR324a' is assigned a value but never used.
EXIT=0   # 还原后
```

### 4.3 全仓 lint 无回归

```
$ npx eslint src --cache --cache-location .eslintcache
EXIT=0
```

---

## 5. 改动文件清单

### 新增

| 文件 | 说明 |
| --- | --- |
| `src/lib/api/read-json-body.ts` | 公共 helper（**R324-B 只读不改**） |
| `src/lib/api/__tests__/read-json-body.test.ts` | helper 单测（30 条） |

### 修改（18 个路由 + 1 个配置）

| 文件 |
| --- |
| `src/app/api/workflow/route.ts` |
| `src/app/api/workflow/[id]/route.ts` |
| `src/app/api/workflow/[id]/run/route.ts` |
| `src/app/api/workflow/[id]/versions/route.ts` |
| `src/app/api/workflow/[id]/versions/settings/route.ts` |
| `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts` |
| `src/app/api/workflow/history/export/route.ts` |
| `src/app/api/ratings/route.ts` |
| `src/app/api/ratings/[id]/route.ts` |
| `src/app/api/ratings/[id]/helpful/route.ts` |
| `src/app/api/tasks/route.ts` |
| `src/app/api/v1/tenants/route.ts` |
| `src/app/api/v1/tenants/[id]/route.ts` |
| `src/app/api/v1/tenants/transfer/route.ts` |
| `src/app/api/v1/tenants/invite/route.ts` |
| `src/app/api/v1/tenants/login/route.ts` |
| `src/app/api/v1/tenants/switch/route.ts` |
| `src/app/api/v1/tenants/accept/route.ts` |
| `eslint.config.mjs`（新增 1 条 ignore 例外，见 §4.2） |

### 未触碰

- **既有测试文件**：全部保持原样（含 4 个 `R323-B-invalid-json-400.test.ts`），**未删除任何用例**
- **R324-B 独占子树**（a2a / admin / analytics / auth / …共 51 个路由）**未触碰**
- **R324-C 独占子树**（`7zi-frontend/**`、`src/app/profile/**`）**未触碰**

---

## 6. 硬约束遵守情况

| 约束 | 状态 |
| --- | --- |
| 禁止 `git add` / `commit` / `stash` / `checkout` / `reset` / `clean` | ✅ 全部未执行（仅用 `git status` / `git diff` 只读查看） |
| 禁止全量 `vitest` | ✅ 仅跑限定路径（helper 单测 + 4 子树） |
| 禁止全量 `tsc --noEmit` | ✅ 仅跑路径限定 `tsc -p tsconfig.r324a.json`（临时文件已删） |
| 测试路径限定 | ✅ |
| 不得删除已有测试用例 | ✅ 一条未删、一条未改 |
| 报告独立文件名 | ✅ `docs/reports/2026-12-25-R324-A-read-json-body-helper.md` |
| 与既有在制品冲突时以工作区当前状态为基线 | ✅ 所有改动基于当前工作区内容；`git status` 显示的 `a2a/*`、`auth/*` 等改动为 **R324-B 并行产物**，本任务未触碰 |

---

## 7. 给 R324-B 的接口说明

```ts
import { readJsonBody } from '@/lib/api/read-json-body'

const result = await readJsonBody(request)          // 默认：禁止空 body / 数组
const result = await readJsonBody(request, { allowEmpty: true })   // 空 body → {}
const result = await readJsonBody(request, { allowArray: true })   // 允许顶层数组

if (!result.ok) {
  // result.reason === 'invalid-json'  → 空 body / 语法非法
  // result.reason === 'invalid-body' → null / 标量 / 数组（未放开）
  return /* 400 */;
}
const body = result.data as MyBodyType
```

- helper **已在任务开始阶段先行落盘**，`src/lib/api/read-json-body.ts` 可直接 import。
- helper 只依赖标准 `Request`（`text()` / `json()`），**不引入任何第三方依赖**。
- 若某端点本就不接受 body（GET 端点等），**不要调用 helper**，直接跳过。
- 若端点已有自己的 try/catch 语义，**保持原样**，不要强行替换。
