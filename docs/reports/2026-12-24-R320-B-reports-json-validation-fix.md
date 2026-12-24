# R320-B 报告 · reports 路由 JSON 校验修复 + 契约测试补齐

- **轮次**：R320-B（Bug 修复 + 测试编写）
- **日期**：2026-12-24
- **执行者**：R320-B 子代理
- **范围**：`src/app/api/reports/**`（实现 + 测试，整棵子树独占）

## 0. 一句话结论

R319-A 登记的 Q1 / Q2 缺陷已修复（非法 JSON 与 null body 由 **500 → 400**），
并顺带修掉 `reports/generate` 的同类缺陷（登记为 **Q3**）；`reports/generate`、`reports/templates`
两条原本零测试的路由已补齐同级 `__tests__/route.test.ts` 契约测试（19 + 13 例）。
路径限定测试 **7 文件 / 144 例全绿**，覆盖审计器 `reports/` 子树零测试数由 **2 → 0**。

---

## 1. 修复点清单

| 编号 | 缺陷描述 | 根因 | 修改点（文件:行） | 状态码对照 | 错误信封 |
| --- | --- | --- | --- | --- | --- |
| **Q1** | `POST /api/reports/custom` 非法 JSON 请求体返回 500 | `await request.json()` 的 `SyntaxError` 冒泡到路由外层通用 `catch`，被 `createErrorResponse` 兜底成 `INTERNAL_ERROR`/500 | `src/app/api/reports/custom/route.ts:31-38`（新增独立 try/catch 解析段） | **500 → 400** | `VALIDATION_ERROR` / `Invalid JSON body` |
| **Q2** | `POST /api/reports/custom` body 为 `null` 时读取 `body.title` 抛 TypeError → 500 | `request.json()` 对 `null` 文本解析成功返回 `null`（不抛错），随后 `body.title` 触发 TypeError，同样落入通用 catch → 500 | `src/app/api/reports/custom/route.ts:40-43`（body 非对象守卫） | **500 → 400** | `VALIDATION_ERROR` / `Request body must be a JSON object` |
| **Q3**（本轮新登记并修复） | `POST /api/reports/generate` 非法 JSON 与 null body 同样 500（与 Q1/Q2 同源） | 同 Q1/Q2 | `src/app/api/reports/generate/route.ts:33-45` | **500 → 400** | 同上（`Invalid JSON body` / `Request body must be a JSON object`） |

### 1.1 修改点明细

**`src/app/api/reports/custom/route.ts`**

```ts
// 行 31-43（新增）
try {
  // R320-B（Q1）：非法 JSON 属于客户端输入错误 → 400，不再兜底成 500
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return createValidationError('Invalid JSON body')
  }

  // R320-B（Q2）：body 为 null / 非对象 → 400，避免读取 body.title 抛 TypeError
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return createValidationError('Request body must be a JSON object')
  }
```

同时把后续字段读取由 `body.xxx` 改为 `payload.xxx`（`payload` 为 `body as {...}` 的显式类型视图，行 45-54、57-83），
避免 `body` 为 `unknown` 时 TS 报错；对外透传的**字段集合与取值语义完全不变**（`title`/`description`/`sections`/`timeRange`/`customRange`/`filters`/`language`/`tone`）。

**`src/app/api/reports/generate/route.ts`**：同样的解析段 + 对象守卫（行 33-45），字段读取改为 `payload.xxx`（行 47-83），
`ReportGenerateRequest` 的构造结构（扁平字段 + `options` 子对象）**逐字段保持原样**。

### 1.2 兼容性说明

- 响应结构未改：仍使用仓内既有 `createValidationError()` / `createSuccessResponse()` / `createErrorResponse()`，
  即 `{ success: false, error: { type, message, userMessage, action, help, details, timestamp }, requestId }`，
  `error.type` 为 `VALIDATION_ERROR`（既有 `ErrorType.VALIDATION` 枚举值）。
- 成功路径（200）与「生成器抛错 → 500 `INTERNAL_ERROR`」路径**未变**；鉴权（401/403）仍优先于参数校验。
- 新增两条错误文案（`Invalid JSON body` / `Request body must be a JSON object`）为新增信息，不删除任何既有文案。

---

## 2. 修复前后行为对照（实测）

「修复前」基线用一份**临时复刻旧逻辑**的测试文件实测得到（`src/app/api/reports/__tests__/tmp-before-baseline.test.ts`，
实测后已删除，不入库）：

```
$ npx vitest run src/app/api/reports/__tests__/tmp-before-baseline.test.ts --reporter=verbose
 ✓ BEFORE 基线（修复前实现逻辑） > custom 非法 JSON -> 500
 ✓ BEFORE 基线（修复前实现逻辑） > custom body=null -> 500
 ✓ BEFORE 基线（修复前实现逻辑） > generate 非法 JSON -> 500
 ✓ BEFORE 基线（修复前实现逻辑） > generate body=null -> 500
 Test Files  1 passed (1)
      Tests       4 passed (4)
```

「修复后」实测（见 §4 完整输出）：

| 用例 | 修复前 | 修复后 | 对应测试位置 |
| --- | --- | --- | --- |
| custom POST 非法 JSON `{not-json` | 500（INTERNAL_ERROR） | **400（VALIDATION_ERROR / Invalid JSON body）** | `custom/__tests__/route.contract.test.ts`、`__tests__/custom-route.test.ts`、`__tests__/T930-reports.test.ts` |
| custom POST body=`null` | 500（INTERNAL_ERROR） | **400（VALIDATION_ERROR / Request body must be a JSON object）** | 同上（3 个文件各 1 例） |
| generate POST 非法 JSON | 500（INTERNAL_ERROR） | **400（VALIDATION_ERROR / Invalid JSON body）** | `generate/__tests__/route.test.ts`、`__tests__/generate-route.test.ts`、`__tests__/T930-reports.test.ts` |
| generate POST body=`null` | 500（INTERNAL_ERROR） | **400（VALIDATION_ERROR / Request body must be a JSON object）** | 同上（3 个文件各 1 例） |
| generate POST body=`[1,2,3]`（数组） | 400（`body.timeRange` 为 undefined → 落到「timeRange is required」，属**巧合通过**，语义不明确） | **400（VALIDATION_ERROR / Request body must be a JSON object）** | `generate/__tests__/route.test.ts`（新增用例） |
| custom POST body=`[1,2,3]`（数组） | 400（`body.title` 为 undefined → 「title is required」，同为巧合通过） | **400（VALIDATION_ERROR / Request body must be a JSON object）** | `custom/__tests__/route.contract.test.ts`（body=null 用例已覆盖对象守卫；数组形态在 generate 用例中覆盖） |

> 说明：旧行为「body 为数组」会因属性为 undefined 而命中 400 分支，属于**巧合通过**；
> 新实现显式把「非对象 body」（null / 数组 / 标量）统一归为 400 并给出明确文案，语义更确定，
> 状态码不变（400 → 400），仅错误 message 更精确。

---

## 3. 测试编写

### 3.1 新增测试文件（原本零测试路由）

| 文件 | 用例数 | 覆盖内容 |
| --- | --- | --- |
| `src/app/api/reports/generate/__tests__/route.test.ts`（新增） | **19** | POST：成功路径（200 + `data.report`/`data.timestamp`、请求体结构化映射为 `ReportGenerateRequest`、缺 `templateId`/`templateType` 放行）；鉴权（401 / 403 / 鉴权优先于参数校验）；参数非法与边界（缺 `timeRange` → 400、`timeRange=''` → 400、非法 JSON → 400、body `null` → 400、body 数组 → 400、非法 `templateType` 枚举 → 200 原样透传、`maxSections` 越界 → 200 原样透传、生成器抛错 → 500）。GET：成功路径（`supportedTypes`/`templates`/`options`）、鉴权 401/403、查询参数被忽略、模板读取异常 → 500 |
| `src/app/api/reports/templates/__tests__/route.test.ts`（新增） | **13** | 成功路径（全量模板、`total`、摘要含 `id`/`version`/`variables`/`metadata`、按 `type` 过滤、按 `language` 过滤、合法无匹配 → 200 空列表）；鉴权（401 / 403 / 鉴权优先于参数校验）；参数非法与边界（非法 `type` → 400 + `details.allowed`、非法 `language` → 400 + `details.allowed`、`type=''` → 400、双非法时 `type` 先校验、模板读取异常 → 500） |

### 3.2 既有测试文件（按新契约同步断言，未删除任何用例）

| 文件 | 改动 | 用例数（前 → 后） |
| --- | --- | --- |
| `src/app/api/reports/__tests__/T930-reports.test.ts` | 4 处断言由「500」改为「400 + VALIDATION_ERROR + 具体 message」（custom 非法 JSON / custom body=null / generate 非法 JSON / generate body=null） | 53 → 53（**用例数不变，断言收紧为正确契约**） |
| `src/app/api/reports/__tests__/custom-route.test.ts` | 2 处同上 | 14 → 14 |
| `src/app/api/reports/__tests__/generate-route.test.ts` | 2 处同上 | 17 → 17 |
| `src/app/api/reports/custom/__tests__/route.contract.test.ts` | 1 处「非法 JSON → 500」改为「非法 JSON → 400 + 精确 message」；**并新增 1 例**「body 为 null → 400」 | 12 → **13**（+1） |

> 纪律说明：R319-A 的 `route.contract.test.ts` 曾把「非法 JSON → 500」当作**实现契约**写入断言；
> 本轮该契约被判定为缺陷并修复，因此该断言**由 500 改为 400 并补充精确 message**，
> 属于「随实现修正同步纠正断言」，不是「放宽断言消绿」——断言强度是**提高**的（增加了 error.type 与 error.message 精确匹配）。
> 未删除任何既有用例，未使用 `expect.any()` 之类宽松形式。

---

## 4. 实测输出

### 4.1 路径限定 vitest（R320-B 允许的唯一测试命令）

```
$ npx vitest run src/app/api/reports --reporter=dot

 Test Files  7 passed (7)
      Tests  144 passed (144)
   Start at  06:23:36
   Duration  11.28s (transform 3.08s, setup 6.49s, import 2.40s, tests 1.33s, environment 14.58s)
```

修复前同命令基线（来自 R319-A 报告）：**5 文件 / 111 例全绿**。
本轮后：**7 文件 / 144 例全绿**（+2 文件 / +33 例 = 新增 19 + 新增 13 + 契约用例 +1；
其余为既有用例的断言修正，**用例数不减**）。

### 4.2 类型检查（路径限定 grep）

```
$ npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "api/reports"
（无输出）

$ npx tsc --noEmit -p tsconfig.test.json 2>&1 | grep -E "api/reports"
（无输出）
```

### 4.3 ESLint

```
$ npx eslint src/app/api/reports --ext .ts
（无输出，exit 0）
```

### 4.4 覆盖审计器（只读扫描器）

```
$ node scripts/audit-api-test-coverage.mjs --json
totals: { routes: 196, covered: 180, uncovered: 16, coverageRate: 0.9184 }
```

- 修复前：`covered: 178, uncovered: 18, coverageRate: 0.9082`，零测试路由含
  `src/app/api/reports/generate/route.ts`、`src/app/api/reports/templates/route.ts`。
- 修复后：reports 子树零测试路由 **2 → 0**（`uncovered` 列表中已无任何 `reports/` 条目），
  整体 `covered 178 → 180`、`coverageRate 0.9082 → 0.9184`。

---

## 5. 「reports/** 其它路由同类缺陷」巡检结论

reports 子树共 3 条路由（`custom` / `generate` / `templates`），逐条巡检 `request.json()` 使用情况：

| 路由 | 是否解析 JSON body | 巡检结论 |
| --- | --- | --- |
| `src/app/api/reports/custom/route.ts` | 是（POST） | **已修（Q1/Q2）** |
| `src/app/api/reports/generate/route.ts` | 是（POST） | **已修（Q3）** |
| `src/app/api/reports/templates/route.ts` | 否（仅 GET，参数走 `searchParams`） | 无同类问题 |

`templates` 路由的 GET 只读 `URL.searchParams`，并已自带枚举白名单校验（非法 `type`/`language` → 400），
不存在「非法 JSON → 500」路径。**reports 子树内无剩余待裁决缺陷。**

---

## 6. 待主管裁决事项

1. **错误文案统一性**：`Invalid JSON body` / `Request body must be a JSON object` 是本轮新引入的两条文案。
   仓内其它路由（如 `src/app/api/**` 其它子树）是否需要统一口径，建议由主管裁决后再由对应子树负责人统一，
   本轮**未越界**修改其它目录。
2. **`body` 为数组时的语义**：本轮统一归为 400（非对象 body）。若主管认为数组 body 应当走
   「缺少必填字段 → `title is required`」的口径，可只调整守卫顺序（一行改动），不影响 400 状态码。

---

## 7. 纪律自检

- ✅ 未执行 `git add` / `git commit` / `git stash` / `git reset` / `git checkout`（提交由主管统一做）。
- ✅ 只跑路径限定命令：`npx vitest run src/app/api/reports --reporter=dot`；未跑全量 vitest、未跑全量 `tsc --noEmit`（仅路径限定 grep 输出）。
- ✅ 只改 `src/app/api/reports/**`（实现 2 个 route.ts + 测试 4 个既有文件 + 新增 2 个测试文件）+ 本报告文件。
- ✅ 未删除任何生产代码或路由；修复均为行为修正。
- ✅ 未删除任何既有测试用例；断言由「只查状态码」收紧为「状态码 + error.type + error.message 精确匹配」。
- ✅ 未使用 `@ts-nocheck` / `@ts-ignore` / `any`（新增代码使用 `unknown` + 显式类型断言）。
- ✅ 所有 mock 均用 `vi.hoisted()` 包裹，无初始化顺序错误。
- ✅ 修复前状态码基线为**实测**（临时复刻文件，已删除），非推测。
