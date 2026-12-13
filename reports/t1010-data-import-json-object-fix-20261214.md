# T1010 — data/import JSON 对象形态恒 400 缺陷修复（2026-12-14）

> 承接 T1009 遗留的 P1 生产缺陷。**本次含生产代码修复**，是本轮唯一改生产逻辑的一处。

## 1. 缺陷

`src/app/api/data/import/route.ts` 的 POST：

- schema（`importRequestSchema`）的 `data` 允许两种形态：
  `z.union([z.string(), z.record(z.string(), z.unknown())])`
  —— 注释写明「CSV: string, JSON: Record」；
- 但 JSON 分支无条件执行 `parseJSON(validated.data as string)`，
  而 `parseJSON` 内部即 `JSON.parse(text)`（`src/lib/data-import-export.ts:454`）。

因此按 GET 接口自带 examples 描述的 JSON 用法（`data` 传对象）提交时，
实际执行的是 `JSON.parse(object)` → 抛 `"[object Object]" is not valid JSON` → 恒 400。
即 schema 的对象分支是**死分支**，接口文档描述的用法根本走不通。
`as string` 的类型断言而非类型守卫，是作者知情压制的痕迹。

## 2. 修复

新增 `normalizeJsonPayload(data)`，按真实语义分流：

| `data` 形态 | 处理 |
|---|---|
| 字符串 | 交 `parseJSON` 解析（失败仍抛 SyntaxError → 400） |
| 对象，含 `data` 字段且为对象 | 视为完整 `ExportResult`，`tables` 缺失时按 `Object.keys` 推导，`stats` 缺失时推导 |
| 对象，值为数组的表映射 | 视为 `{ table: rows[] }`，推导 `tables` 与 `stats` |
| 其他 | 抛 SyntaxError → 400（错误文案 `Failed to parse data`） |

同时给 CSV 分支补上 `data` 必须是字符串的守卫（此前 CSV 传对象会被
`parseCSV(object)` 静默处理），越界形态明确 400。

`buildStats` 为新增私有函数，依据表行数推导 `{ totalRows, tables }`。

## 3. 测试

`src/app/api/data/import/route.test.ts`（旧）与
`src/app/api/data/import/__tests__/route.integration.test.ts`：

- 旧用例用 `data: {}` + mock 掉 `parseJSON` 的返回值制造成功假象
  （生产代码里 `data:{}` 会走 `parseJSON('{}')` 得到 `{}`，
  再 `importData({}, options)`）。已改为传真实 JSON 文本；
- 集成测试中原断言 `expect(parseJSON).toHaveBeenCalledWith(requestBody.data)`
  在对象形态下本就不成立（对象不走 parseJSON，正是修复点），已更新为
  `expect(parseJSON).not.toHaveBeenCalled()`；
- 新增 3 例：
  - `T1010：data 传 JSON 文本时走 parseJSON 解析`
  - `T1010：data 传表映射 { table: rows[] } 时可导入并推导统计`
  - `T1010：data 为不合法对象形态时返回 400 解析错误`

## 4. 验证

```bash
$ npx vitest run src/app/api/data
 Test Files  9 passed (9)
      Tests  156 passed (156)

$ npx vitest run src/app/api/data/import
 Test Files  2 passed (2)
      Tests  38 passed (38)

$ pnpm run type-check
TSC_EXIT:0
```

## 5. 遗留

- `src/lib/data-import-export.ts:716-726` 的公共包装 `importData(data: string, ...)`
  与内部 `_importData(data: ExportResult, ...)` 签名不一致，且这两个包装全仓无生产调用方（死代码），
  正是本次测试 mock 错对象的成因。本次未动（改动面超出本单），建议后续单独立单清理。
- `data/export` 侧本轮无生产改动，仅测试契约收口（见 T1009 报告）。
