# R312-C 报告：`/api/revalidate` 响应契约收口 + pagination 跨文件污染修复

- 日期：2026-12-23
- 负责人：R312-C 子代理
- 独占范围：`src/app/api/revalidate/**`、`src/app/api/__tests__/pagination-routes-contract.test.ts`

---

## ① `/api/revalidate` 响应契约判断结论

### 结论

**仓内主流契约是 `{ success, data }` 信封，文档一致 → 改测试，不改实现。**

`src/app/api/revalidate/route.ts` 的实现（`createSuccessResponse({ message, path, tag, timestamp })`）
是正确的、与仓内标准封装一致的写法；是**测试断言停留在历史顶层平铺形态**，没有跟上标准响应封装。

### 证据 1：`createSuccessResponse` 签名与输出形状

`src/lib/api/error-handler.ts:124-136`：

```ts
/**
 * Create standardized success response
 * This is the recommended way to create success responses in API routes
 */
export function createSuccessResponse<T = unknown>(
  data: T,
  status: number = 200
): NextResponse<SuccessResponse<T>> {
  return NextResponse.json(
    {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    },
    { status }
  )
}
```

→ 输出形状固定为 `{ success: true, data: <payload>, timestamp }`，**payload 一定在 `data` 下**。

同文件顶部的 `ErrorResponse` 接口注释（第 5-15 行）也写明标准错误格式：

```
 * Standard error response format:
 * {
 *   success: false,
 *   error: { type, message, details?, timestamp }
 * }
```

### 证据 2：仓内主流写法是 `{success, data}`，不是顶层平铺

| 指标 | 数值 | 采集命令 |
| --- | --- | --- |
| `src/app/api/**` 中 `createSuccessResponse` 调用点 | **168 处** | `grep -rn "createSuccessResponse" src/app/api --include=*.ts \| wc -l` |
| `src/app/api/**` 中测试断言 `body.error.message`（错误信封） | **137 处** | `grep -rn "\.error\.message" src/app/api --include=*.test.ts \| wc -l` |
| 仓内其它测试断言 `body.data.*` | 大量（sentry-test / tasks / feedback / ratings 等均如此） | 例：`src/app/api/sentry-test/__tests__/route.test.ts:28` → `expect(d.data.message).toMatch(/message/i)` |

`src/lib/api/utils.ts` 另有 `createSimpleSuccessResponse()`（无 data 包装），但其源码注释明确写着
"Use sparingly - prefer createSuccessResponse for consistency" —— 即"无 data 包装"是**例外**，
标准路径就是 `createSuccessResponse`。

### 证据 3：文档一致

- `docs/API-ENDPOINTS.md:19` 与 `:245`：只登记方法/路径/说明/鉴权/实现文件，**未对 revalidate 的响应体形状做与标准信封相悖的约定**：
  ```
  | `/api/revalidate` | GET, POST | ISR 缓存按 path / tag 重新验证 | Revalidation secret |
  ```
- `docs/API_UTILITIES_CONTRACT.md:92` 明确登记标准工具契约：
  ```
  | `createSuccessResponse` | `<T>(data, statusCode=200)` | 返回 `{ success: true, data, timestamp }`，`timestamp` 为 ISO 字符串 |
  ```
- `docs/API.md` 中其它端点的响应文档也统一写作 `{ success: true, data: {...} }`
  （1809 / 1862 / 1886 / 1900 / 3118 / 3143 / 3173 行）。

→ **文档与实现一致，且与仓内主流一致。无需改实现，无需改文档。**

### 我的改法

只改 `src/app/api/revalidate/__tests__/route.test.ts`：

1. 断言从顶层平铺改为信封：
   - `data.message` → `data.data.message`
   - `data.path` → `data.data.path`
   - `data.tag` → `data.data.tag`
   - 错误信封：`data.error` / `data.error.message`
2. 补齐任务要求的四类锁定用例：
   - **非法 secret → 401**：`body.error.message === 'Invalid revalidation secret'`，且 `revalidatePath` / `revalidateTag` **均未被调用**
   - **合法 secret + path → 200 且确实调用 `revalidatePath`**：断言 `toHaveBeenCalledWith('/dashboard', 'page')` 且 `revalidateTag` 未调用
   - **合法 secret + tag → 200 且确实调用 `revalidateTag`**：断言 `toHaveBeenCalledWith('dashboard')` 且 `revalidatePath` 未调用
   - **body 非 JSON → 按现有 catch 行为如实锁定为 500**：路由的 catch 走 `createErrorResponse(new Error(...))` → 500 + 标准错误信封，故锁定 `status === 500` 且 `data.error.message` 为非空字符串
3. 用 `vi.useFakeTimers()` + `vi.setSystemTime()` 固定时钟，锁定 `data.data.timestamp` 与顶层 `data.timestamp` 均为 `'2026-03-18T08:00:00.000Z'`（避免真实时钟导致断言抖动）。
4. `afterEach` 复位 `process.env.REVALIDATION_SECRET`（恢复原值）、`vi.useRealTimers()`、`vi.clearAllMocks()`。

### 用例数前后对比

| | 用例数 | 结果 |
| --- | --- | --- |
| 改前 | 22 | **14 failed / 8 passed** |
| 改后 | **24** | **24 passed / 0 failed** |

（新增 2 例：GET 分支的 `revalidateTag` 实际调用断言、POST 分支的 `revalidatePath` 实际调用断言；
原有 22 例全部保留并按信封改写断言。）

命令：
```
npx vitest run src/app/api/revalidate/__tests__/route.test.ts
# → Test Files 1 passed (1) / Tests 24 passed (24)
```

---

## ② `pagination-routes-contract.test.ts` 跨文件污染：定位与修复

### 现象

- 单独跑：`npx vitest run src/app/api/__tests__/pagination-routes-contract.test.ts` → 77 passed
- 全量跑 `npx vitest run src/app/api` → 11 个（实测 10 个）`/api/tasks` 的「200|400 且无 NaN 泄漏」用例红

### 定位过程（组合实验）

**实验 1 —— 两两组合，扫描 R312-A 并发修改过的文件**（`git status` 里的 M 文件）：

```
for f in src/app/api/__tests__/t739-misc-api.test.ts \
         src/app/api/admin/__tests__/admin-auth.test.ts \
         src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts \
         src/app/api/analytics/__tests__/api.test.ts \
         src/app/api/analytics/export/route.t746-coverage.test.ts \
         src/app/api/auth/permissions/__tests__/T846-auth-permissions.test.ts \
         src/app/api/performance/alerts/route.t746-coverage.test.ts \
         src/app/api/projects/__tests__/route.boundary.test.ts \
         src/app/api/projects/__tests__/route.test.ts ; do
  npx vitest run "$f" src/app/api/__tests__/pagination-routes-contract.test.ts
done
```

结果（唯一命中）：

```
src/app/api/__tests__/t739-misc-api.test.ts ->  Tests  10 failed | 110 passed (120)   ← 污染源
src/app/api/admin/__tests__/admin-auth.test.ts -> Tests  92 passed (92)
src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts -> Tests 151 passed (151)
src/app/api/analytics/__tests__/api.test.ts -> Tests 114 passed (114)
src/app/api/analytics/export/route.t746-coverage.test.ts -> Tests 90 passed (90)
src/app/api/auth/permissions/__tests__/T846-auth-permissions.test.ts -> Tests 88 passed (88)
src/app/api/performance/alerts/route.t746-coverage.test.ts -> Tests 100 passed (100)
src/app/api/projects/__tests__/route.boundary.test.ts -> Tests 77 passed (77)
src/app/api/projects/__tests__/route.test.ts -> Tests 77 passed (77)
```

**实验 2 —— 确认是概率性（时绿时红）而非确定性**：同一组合连跑 5 次：

```
run1 -> Tests 120 passed (120)
run2 -> Tests 120 passed (120)
run3 -> Tests 10 failed | 110 passed (120)   ← 红
run4 -> Tests 120 passed (120)
run5 -> Tests 120 passed (120)
```

**实验 3 —— 抓失败断言原文**（`sed 's/\x1b\[[0-9;]*m//g' /tmp/t739-3.log`）：

```
 FAIL  src/app/api/__tests__/pagination-routes-contract.test.ts > T994 GET /api/tasks — 路由级契约 > 200|400 且无 NaN 泄漏：?limit=abc
AssertionError: status=500 body={"success":false,"error":{"type":"INTERNAL_ERROR",
  "message":"[vitest] No \"getDatabase\" export is defined on the \"@/lib/db/index\" mock.
  Did you forget to return it from \"vi.mock\"?\nIf you need to partially mock a module,
  you can use \"importOriginal\" helper inside:\n",
  "code":"SERVER_ERROR", ...}}: expected [ 200, 400 ] to include 500
 ❯ src/app/api/__tests__/pagination-routes-contract.test.ts:233
 ❯ src/app/api/__tests__/pagination-routes-contract.test.ts:336
```

关键信息：错误不是 NaN 泄漏，而是 **500**，根因是 **mock 的 `@/lib/db/index` 缺少 `getDatabase` 导出**。

### 污染源结论

污染源是 **pagination 测试文件自身的双路径重复 mock**（不是 t739 那个文件的错，是 t739 的存在把
pagination 自己的缺陷暴露出来）：

```ts
// 改前
vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: vi.fn(async () => mockDb),     // ← 只有 getDatabaseAsync
}))
vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(() => mockDb),
  getDatabaseAsync: vi.fn(async () => mockDb),
}))
```

- `@/lib/db` 与 `@/lib/db/index` 在 Vite alias（`@` → `./src`）+ 目录 index 解析下
  **指向同一个模块文件 `src/lib/db/index.ts`**（`path.resolve` 验证：
  `/root/.openclaw/workspace/src/lib/db/index`）。
- 两个 `vi.mock` 工厂因此注册到**同一个 resolved id** 上，谁最终生效取决于解析/注册顺序 →
  **概率性**（这解释了为什么单跑必绿、组合跑时绿时红）。
- 当缺 `getDatabase` 的那份工厂生效时，`src/app/api/tasks/route.ts:12` 的
  `import { getDatabase } from '@/lib/db'` 拿不到导出 → 路由抛
  `No "getDatabase" export is defined on the "@/lib/db/index" mock` → 500。
- 而 pagination 的契约断言只允许 `200 | 400` 且显式 `expect(response.status).not.toBe(500)`
  → 红。11 个（实测 10 个）tasks 的「200|400 且无 NaN 泄漏」参数变体全部命中。
- `t739-misc-api.test.ts` 本身 mock 的是 `@/lib/auth/require-bearer` 等，**没有** mock db，
  它只是改变了模块加载/解析顺序，从而让 pagination 里两个竞态 mock 的胜者翻转。

补充扫描确认：全仓只有这一个文件同时 mock 了这两个路径 ——

```
grep -rln "vi.mock('@/lib/db/index'" src --include=*.test.ts | while read f; do
  grep -q "vi.mock('@/lib/db'" "$f" && echo "BOTH: $f"; done
# → BOTH: src/app/api/__tests__/pagination-routes-contract.test.ts
```

### 修法（完全在独占范围内）

`src/app/api/__tests__/pagination-routes-contract.test.ts`：把两个路径的 mock **合并成同一个工厂**，
且工厂**同时提供 `getDatabase` 与 `getDatabaseAsync`**。这样无论哪一份胜出，
tasks / feedback / ratings 三条路由拿到的桩都完整：

```ts
// 注意：必须用 function 声明（vi.mock 会被提升到文件顶部）。
function dbModuleMock() {
  return {
    getDatabase: vi.fn(() => mockDb),
    getDatabaseAsync: vi.fn(async () => mockDb),
  }
}
vi.mock('@/lib/db/index', dbModuleMock)
vi.mock('@/lib/db', dbModuleMock)
```

并补了注释说明「两个 alias 指向同一模块文件 → 竞态」的根因，避免后人再犯。

**没有**使用 `it.skip` / `describe.skip` / `.todo` / vitest 配置排除。
**没有**改动任何独占范围之外的文件。

### 前后对比

**（a）与污染源组合跑**（`npx vitest run src/app/api/__tests__/t739-misc-api.test.ts src/app/api/__tests__/pagination-routes-contract.test.ts`）：

| | 结果 |
| --- | --- |
| 改前 | 5 次连跑：4 次 120 passed，1 次 **10 failed**（约 1/5 概率翻红） |
| 改后 | **8 次连跑：8 次全部 120 passed (120)**，零翻红 |

**（b）pagination 文件单独跑**：

```
npx vitest run src/app/api/__tests__/pagination-routes-contract.test.ts
# → ✓ src/app/api/__tests__/pagination-routes-contract.test.ts (77 tests) 248ms
# → Test Files  1 passed (1) / Tests  77 passed (77)
```

**（c）全量跑 `npx vitest run src/app/api`**（修完后，yieldMs 300s+ 耐心等待）：

```
✓ src/app/api/__tests__/pagination-routes-contract.test.ts (77 tests) 248ms
 Test Files  2 failed | 239 passed (241)
      Tests  4127 passed (4127)
```

→ **pagination 的 77 例在全量跑中全绿**，且**全量 4127 个用例零失败**。

> 修前全量对照（同一机器、同一 commit 基线）：
> - `/tmp/full-api.log`（原始 revalidate 测试 + 原始 pagination）：`Tests 34 failed | 4135 passed (4169)`
> - `/tmp/full-api-old-reval.log`（原始 revalidate 测试 + 原始 pagination）：`Tests 56 failed | 4111 passed (4167)`
> - `/tmp/full-api3.log`（本次修复合入后）：`Tests 4127 passed (4127)` ← 零失败
>
> 修前两次全量里 pagination 之所以没红，是因为 34/56 个失败来自其它文件的**并发**未提交改动
> （R312-A 正在改的那批文件），文件加载顺序与本次全量不同 → 竞态 mock 的胜者翻转方向不同。
> 这正是「概率性污染」的特征，也是它能躲过全量复测的原因。

### 关于全量跑里剩下的 2 个 `Test Files failed`

```
FAIL  src/app/api/projects/__tests__/route.test.ts [ ... ]
      [PARSE_ERROR] Invalid Character `⨯` - in src/app/api/projects/__tests__/route.test.ts at 0..3
FAIL  src/app/api/projects/__tests__/route.boundary.test.ts [ ... ]
```

这是**文件级收集失败（parse error），不是用例失败**（`Tests 4127 passed (4127)`，无 failed）。
原因是这两个文件当前**工作区内容被并发写坏**（文件整体被替换成 UTF-8 编码的二进制碎片，
`git diff --stat` 显示 `397 +--------------------------`，即 396 行被删成 1 行）。
该文件**不在**我的独占范围内，属于其它 worker 的在制品，我没有改动。
（它在修前后的全量跑里都失败，与本次改动无关。）

---

## 需要主管代改的外部文件清单

**本次任务范围内无需主管代改任何文件。**

以下两项**可选**的跟进（均**不需要**改，列出供主管知悉）：

1. `src/app/api/projects/__tests__/route.test.ts` 与
   `src/app/api/projects/__tests__/route.boundary.test.ts`
   —— 当前工作区内容被并发写坏（parse error，`⨯` 非法字符），导致全量跑有 2 个
   `Test Files failed`。**不在我的独占范围，未改动**。修法：让该文件的作者/主管从
   `git show HEAD:src/app/api/projects/__tests__/route.test.ts` 恢复即可
   （HEAD 版本 12524 字节、可正常解析；当前工作区 18786 字节、为坏内容）。
   注：因 AGENTS.md 铁律 3（未提交改动 = 其他 worker 的在制品），我没有执行
   `git checkout --` / `git stash`。

2. `docs/API-ENDPOINTS.md` —— **无需改动**。该文档只登记 `/api/revalidate` 的方法/路径/说明/鉴权/实现文件，
   未对响应体形状作任何与标准信封相悖的约定，与 `{success, data}` 主流契约一致。

## 禁止项自查

- ❌ 未执行 `git add` / `git commit` / `git stash` / `git checkout --`
  （验证旧版时用的是 `git show HEAD:<path> > /tmp/...` 再 `cp` 覆盖 + 事后 `cp` 还原，全程不碰 git 索引与工作树历史）
- ❌ 未执行全量 `tsc --noEmit`
- ❌ 未使用 `it.skip` / `describe.skip` / `.todo` / vitest 配置排除
- ❌ 未改动独占范围外的任何文件
