# R293-B：parsePaginationParams NaN 缺陷修复报告

- 日期：2026-12-20
- 范围：`src/lib/api/utils.ts` 的 `parsePaginationParams`
- 统一语义基准：`src/lib/api/pagination.ts`（`parseBoundedIntParam`，只读参考，未修改）

## 1. 缺陷根因

原实现：

```ts
const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10))
const per_page = Math.min(
  maxPerPage,
  Math.max(1, parseInt(url.searchParams.get('per_page') || defaultPerPage.toString(), 10))
)
```

问题点：

1. **`Math.max(1, NaN) === NaN`**：`Math.max` / `Math.min` 遇到 `NaN` 会整体传播 `NaN`，所以
   `?page=abc` → `page: NaN`，`?per_page=xyz` → `per_page: NaN`。
2. **`parseInt` 的前缀语义**：`"10abc"` 被解析成 `10`，与仓库统一语义（`Number()` 全串语义，
   尾随垃圾视为非法）不一致。
3. **无上限保护**：`page` 无上界，深分页 offset 可被放大到任意大。
4. **入参无防御**：`defaultPerPage` / `maxPerPage` 自身为 `NaN` 或 `< 1` 时同样产出 `NaN`。

下游影响：`(page - 1) * per_page` 得到 `NaN` offset，SQL `LIMIT NaN OFFSET NaN` 行为未定义/
直接报错；返回给前端时 `JSON.stringify(NaN)` 序列化为 `null`。

## 2. 修复方案

- `src/lib/api/utils.ts` 重写 `parsePaginationParams`，**函数签名不变**。
- 复用 `src/lib/api/pagination.ts` 的 `parseBoundedIntParam`（数字归一化逻辑单点实现，
  本仓库既定原则），并复用其 `API_MAX_OFFSET`（100_000）作为 `page` 上限。
- 语义：
  - `page`：缺失 / 空串 / 纯空白 / 非数字 / 非有限值（NaN, ±Infinity）→ `1`；否则
    `Math.trunc` 向零截断并钳制到 `[1, 100_000]`。
  - `per_page`：缺失 / 非法 → `defaultPerPage`；否则向零截断并钳制到 `[1, maxPerPage]`。
  - 尾随垃圾数字串（`"10abc"`）按非法处理。
  - `defaultPerPage` 非法（NaN / 非有限 / < 1）→ `20`；`maxPerPage` 非法 → `100`。
  - `defaultPerPage > maxPerPage` 时缺省 `per_page` 取 `min(default, max)`，保证合法值不越界。
- 返回值**永远是有限数字**，绝不为 `NaN`。

### 调用方影响核查

`grep -rn "parsePaginationParams" src/` 结果：仅 `src/lib/api/utils.ts` 定义处 +
三个测试文件（`t553-utils.test.ts`、`R291-api-utilities.test.ts`、`t659-api-coverage.test.ts`）。
**生产代码无调用方**，无其它函数依赖旧行为，改动为安全收敛。

## 3. 行为对比表（非法 / 边界输入）

| 输入 | 修复前 | 修复后 |
|---|---|---|
| `page` 缺失 | 1 | 1（不变） |
| `page=0` / `page=-1` | 1 | 1（不变） |
| `page=abc` | **NaN** | 1 |
| `page=1.5.2` | **NaN** | 1 |
| `page=NaN` / `page=Infinity` | **NaN** | 1 |
| `page=`（空串） | **NaN** | 1 |
| `page=%20%20`（纯空白） | **NaN** | 1 |
| `page=10abc` | 10 | 1 |
| `page=3.9` | 3 | 3（不变） |
| `page=999999999` | 999999999（无上限） | 100000 |
| `per_page` 缺失 | 20 | 20（不变） |
| `per_page=0` / `per_page=-5` | 1 | 1（不变） |
| `per_page=abc` / `=NaN` / `=`（空串） | **NaN** | 20（defaultPerPage） |
| `per_page=10abc` | 10 | 20（defaultPerPage） |
| `per_page=3.9` | 3 | 3（不变） |
| `per_page=999`（max=100） | 100 | 100（不变） |
| `per_page=999`（max=50） | 50 | 50（不变） |
| `defaultPerPage=NaN / 0 / -1` | **NaN** | 20 |
| `maxPerPage=NaN / 0` | **NaN** | 100 |

## 4. 测试清单与结果

### 改动/新增文件

- `src/lib/api/utils.ts` —— 重写 `parsePaginationParams`（复用 `parseBoundedIntParam`）。
- `src/lib/api/__tests__/R293-pagination-nan-fix.test.ts` —— **新增**，31 条回归用例。
- `src/lib/api/__tests__/t553-utils.test.ts` —— 更新 NaN 期望为回退默认值（附 R293-B 注释）。
- `src/lib/api/__tests__/R291-api-utilities.test.ts` —— 更新 `page=abc` 期望为 1（附 R293-B 注释）。
- `src/lib/api/__tests__/t659-api-coverage.test.ts` —— 补 R293-B 注释，行为期望不变。

### 用例覆盖（R293-B 新文件，31 条）

- `page`：缺失 / 0 / -1 / abc / 1.5.2 / NaN / Infinity / 空串 / 纯空白 / 10abc / 3.9 / 超上限（12）
- `per_page`：缺失 / 0 / -5 / abc / 10abc / NaN / 空串 / 999（max=100）/ 999（max=50）/ 3.9（10）
- 防御与组合：显式 default=30 / 非法 default(NaN,0,-1) / 非法 max(NaN,0) / 同时非法 / max=1 边界 / 合法值原样（9）
- 每条用例均附带 `Number.isFinite` + `not.toBeNaN()` 核心回归断言。

### 执行结果

| 命令 | 结果 |
|---|---|
| `npx vitest run src/lib/api` | **21 个测试文件全绿，1035 条测试全部通过**（含 t553 24、R291 81、t659 30、R293-B 新增 31） |
| `npx tsc --noEmit -p tsconfig.json` | **0 错误**（exit 0，无输出） |
| `npx eslint src/lib/api` | **0 error**（exit 0，无输出） |

未执行任何 git 写操作（无 add / commit / stash）。
