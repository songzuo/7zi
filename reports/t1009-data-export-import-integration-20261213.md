# T1009 — data export/import 旧集成测试契约收口

- 任务单：T1009
- 日期：2026-12-13
- 范围：`src/app/api/data/export/**`、`src/app/api/data/import/**` 下的测试文件
- 基线 HEAD：`016131a014`（`test(workflow): 收口 execution details/cancel 旧集成测试契约（T1007）`）

## 1. 基线

```
pnpm vitest run src/app/api/data/export src/app/api/data/import
→ Test Files 4 failed (4)
  Tests      58 failed | 2 passed (60)
```

失败根因分布：

| 现象 | 用例数 | 根因分类 |
|---|---|---|
| `expected 401 to be 200/400/500` | 55 | **测试过时**：路由已被 `requireBearerAuth` 门控，旧用例不带 Authorization header |
| `TypeError: Cannot read properties of undefined (reading 'body')` | 1 | **测试过时**：401 响应的 body 里没有 `usage`，旧用例继续读 `data.usage.body` |
| `expected undefined to be defined`（importModes/examples 读不到） | 2 | **测试过时**：同上，401 body 无这些字段 |
| `expected '{"success":false,...}' to contain 'id,name,status'` | 1 | **测试过时**：同上，读到的是 401 错误体 |
| `Content-Disposition` / `Cache-Control` 断言为 null | 2 | **测试过时**：同上 |
| `promise resolved "Response {status:401...}" instead of rejecting` | 1 | **测试自身 bug**：路由对非法 JSON body 有 try/catch 兜底 → 500，不是 reject |

### 契约核对（对照生产代码）

`src/app/api/data/export/route.ts` / `src/app/api/data/import/route.ts` 的现行契约：

1. **鉴权**：`requireBearerAuth(request)` 在 GET/POST 首行执行，未带 `Authorization: Bearer <token>` → 401 `{success:false,error:'Missing or invalid Authorization header'}`。
2. **被调用的底层函数**：路由 import 的是 `_exportData` / `_importData`（下划线内部实现），**不是** `exportData` / `importData` 公共包装。旧用例 mock 的是 `exportData`/`importData`，mock 未命中 → 真实实现跑起来打真库，报 401 之外的各种意外。
3. **成功响应信封**：
   - export POST：文件下载语义 —— 裸文本 body + `Content-Type` / `Content-Disposition` / `Cache-Control` 三个头，**没有** `{success,data}` 信封。
   - import POST：平铺结构 `{success, backup, stats, errors, importedAt, message}`，**没有** `data` 包装层。
4. **错误响应**：`{success:false, error: <string>, details?}`。`error` 是**字符串**，不是 `{type,message}` 对象；Zod 错误时 `error='Validation error'` + `details=issues`；`validateImportOptions` 失败时 `error='Invalid import options'` + `details=errors`。
5. **GET 响应**：export 返回 `{success,message,supportedTables,usage}`；import 返回 `{success,message,importModes,usage,examples}`。
6. **import CSV 分支**：路由自己用 `parseCSV` 结果拼 `ExportResult`（`tables` / `stats` 由路由计算），不经过 `parseJSON`。

## 2. 改动清单

| 文件 | 改动 |
|---|---|
| `src/app/api/data/export/__tests__/route.integration.test.ts` | mock `@/lib/auth/require-bearer` 恒 ok；mock 目标从 `exportData` 改为 `_exportData`；非法 JSON body 用例改为断言 500（匹配路由 try/catch 语义）；错误体 `error` 断言改为字符串 |
| `src/app/api/data/import/__tests__/route.integration.test.ts` | mock `@/lib/auth/require-bearer` 恒 ok；mock 目标从 `importData` 改为 `_importData`；GET「handle errors gracefully」改为断言 GET 不读 body → 200；`parseJSON` 实参改为字符串；新增「batchSize 超 schema 上限 → 400 Validation error」用例；CSV 分支断言 `importData` 收到路由拼装的 `tables`/`stats` |
| `src/app/api/data/export/route.test.ts` | 同上（mock `_exportData` + 鉴权 mock） |
| `src/app/api/data/import/route.test.ts` | 同上（mock `_importData` + 鉴权 mock）；`parseJSON` 入参改字符串；parse error 改抛 `SyntaxError`（路由只把 SyntaxError 归 400，普通 Error 归 500）；validation error 用例 `mode` 由非法值改为合法值以走到 `validateImportOptions` 分支 |

生产代码（`src/app/api/data/**`、`src/lib/**`）**零改动**。

## 3. 验证

```
pnpm vitest run src/app/api/data/export src/app/api/data/import
→ Test Files 4 passed (4)
  Tests      61 passed (61)
```

```
pnpm run type-check
→ tsc --noEmit
→ TSC_EXIT:0
```

## 4. 疑似生产缺陷（未修改，交主管派单）

### P1 — `/api/data/import` POST 的 JSON 分支：Zod 允许对象，但实现按字符串解析

- **位置**：`src/app/api/data/import/route.ts:53`（schema）、`src/app/api/data/import/route.ts:151`（消费点）；配合 `src/lib/data-import-export.ts:454`（`parseJSON(json: string)`）。
- **问题**：
  ```ts
  // route.ts:53 —— schema 明确允许 Record
  data: z.union([z.string(), z.record(z.string(), z.unknown())]), // CSV: string, JSON: Record
  // route.ts:151 —— 实现却无条件按 string 传给 parseJSON
  parsedData = parseJSON(validated.data as string)
  ```
  `parseJSON` 内部是 `JSON.parse(json)`，传对象会被隐式转成 `"[object Object]"` → `SyntaxError` → 400 `"Failed to parse data"` / `"[object Object]" is not valid JSON`。
- **证据（实跑探针）**：按 GET 自身文档给出的示例（`examples[0].body.data` 就是对象）POST：
  ```
  STATUS 400 {"success":false,"error":"Failed to parse data","details":"\"[object Object]\" is not valid JSON"}
  ```
  即：**接口自带的 usage/examples 文档描述的 JSON 用法无法工作**，只有把同一份数据再 `JSON.stringify` 成字符串才被接受（测试即按此口径写）。
- **证据（代码交叉）**：`route.ts:151` 的 `as string` 是断言而非类型守卫，说明作者知道这里类型不匹配但用断言压过去了；schema 的 `z.record(...)` 分支对 JSON 路径来说完全是死分支。
- **建议修法（不在本任务范围）**：`format==='json'` 时若 `typeof validated.data === 'string'` 则 `parseJSON`，否则直接当 `ExportResult` 使用（再补一次运行时形状校验）；或收紧 schema 只允许 string 并同步修正 GET examples。
- **影响面**：仅 POST /api/data/import 的 JSON 路径；CSV 路径不受影响。

### P2（次要，公共包装函数签名与内部实现不一致）

`src/lib/data-import-export.ts:716-726` 的公共包装：

```ts
export async function exportData(options) { return _exportData(options) }
export async function importData(data: string, options) {
  const parsedData: ExportResult = JSON.parse(data)   // 与 _importData(data: ExportResult, ...) 签名不同
  return await _importData(parsedData, options)
}
```

- `importData` 的 `data` 参数类型是 `string`，而路由实际用的是 `_importData(ExportResult, ...)`；两个同义 API 语义不同，容易让调用方/测试 mock 错对象（本次旧集成测试正是栽在这里）。
- `exportData`/`importData` 这两个公共包装目前**全仓无生产调用方**（grep 仅命中 `src/lib/prefetch/*` 里同名但完全无关的 `UserBehaviorAnalyzer.exportData/importData`），属于事实上的死代码。
- **建议**：删除这两个包装、或让 `importData(data: ExportResult, ...)` 与 `_importData` 同签名，避免两套语义。

### P3（次要，import 路由的错误分类）

`src/app/api/data/import/route.ts` catch 块只把 `SyntaxError` 映射到 400，其余异常（业务异常、DB 异常）统一 500。测试已按现实现断言（`"Failed to parse data"` 400 / `"Database import failed"` 500）。这本身是合理的保守设计，**不算缺陷**，仅在此登记以说明断言口径来源。

## 5. 遗留问题

- P1（JSON 分支 400）未修 —— 按任务纪律「禁止修改生产代码」，已单列上报。
- 本任务只覆盖 `src/app/api/data/**`。`src/lib/data-import-export.test.ts`、`src/lib/__tests__/T845-data-import-export.test.ts` 等 lib 层用例本次未跑（不在指派范围），其状态需主管另行确认。
- `.github/KNOWN-TEST-FAILURES.md` 未改动：本次收口的是尚未登记在该清单上的两个目录，清单第二节针对的是历史 shard 快照，未逐条核对是否需要清理。**建议主管在汇总时一并复核该清单是否需要移除对应条目。**
