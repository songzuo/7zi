# R291-A 修复报告：src/lib/search/sort-filter.ts 三缺陷

- **日期**：2026-12-19
- **任务**：R291-A（子代理 bug 修复工程师）
- **目标文件**：`src/lib/search/sort-filter.ts`（唯一改动的源文件）
- **新增测试**：`src/lib/search/__tests__/sort-filter-defects.test.ts`

---

## 一、缺陷分析

### D1：`matchValue` 部分匹配分支不可达

**位置**：`src/lib/search/sort-filter.ts` → `matchValue()`

**修复前代码**：

```ts
// Exact match
if (value === filterValue) return true

// String case-insensitive match
if (typeof value === 'string' && typeof filterValue === 'string') {
  return value.toLowerCase() === filterValue.toLowerCase()
}

// Partial string match
if (typeof value === 'string' && typeof filterValue === 'string') {
  return value.toLowerCase().includes(filterValue.toLowerCase())
}
```

**根因（一句话）**：大小写不敏感相等那一分支用的是 `return`（而非 `return ... ? true : false` 的两段式），两个字符串只要不完全相等就直接返回 `false`，其后的 `includes` 分支在字符串场景下**永远不可达**，子串过滤形同虚设。

**最小复现（修复前实测）**：

```ts
applyAdvancedFilters(
  [result({ id: 'a', type: 'task', name: 'Fix login bug' })],
  [{ field: 'name', values: ['login'], mode: 'and' }]
)
// → matched: 0   （期望 1）
```

**修复**：把「相等」与「子串包含」合并进同一个字符串分支内 —— 先判相等（`v === f`）返回 true，再以大小写不敏感的子串包含作为最终兜底；两者都不成立才落到类型分支（数组包含等）。同时对空字符串过滤值做了防护：`includes('')` 恒为 true，会把所有项都命中，故 `f.length > 0` 才参与子串匹配。

```ts
if (typeof value === 'string' && typeof filterValue === 'string') {
  const v = value.toLowerCase()
  const f = filterValue.toLowerCase()

  // String case-insensitive equality
  if (v === f) return true

  // Partial string match（大小写不敏感的子串包含）作为最终兜底。
  if (f.length > 0 && v.includes(f)) return true
}
```

**语义保持**：完全相等匹配（`value === filterValue`）、大小写不敏感相等、数组包含匹配（`Array.isArray(value)` → `some(matchValue)`）全部不变；新增的只是「字符串子串包含」这一层兜底。

### D2：hybrid 排序 score 缺失导致 NaN

**位置**：`sortResults()` → `case 'hybrid'`

**根因（一句话）**：`const relevanceA = a.score` 直接取运行时值，而运行时数据来自 API/索引，`score` 可能为 `undefined`（或 `NaN`），`(1-w)*undefined + w*recency` 得到 `NaN`，比较函数返回 `NaN`，排序顺序未定义。

**最小复现（修复前实测）**：两项 `updatedAt` 相同、一项 `score=undefined`、一项 `score=0.9`，期望高分行在前；实际输出 `['a'(无score), 'b'(0.9)]` —— 高分行被排到后面，顺序随机化。

**修复**：统一兜底为 0，且用 `Number.isFinite` 顺带挡掉 `NaN`（`?? 0` 挡不住 `NaN`）：

```ts
const relevanceA = Number.isFinite(a.score) ? a.score : 0
const relevanceB = Number.isFinite(b.score) ? b.score : 0
```

> 注：`relevance` 排序分支原本已用 `(b.score ?? 0) - (a.score ?? 0)`，本次未改动（`search-edge-cases.test.ts` 已有覆盖）。

### D3：`calculateRecencyScore` 非法日期产生 NaN

**位置**：`calculateRecencyScore()`

**根因（一句话）**：`new Date('not-a-date').getTime()` → `NaN` → `daysSince` 为 `NaN` → `daysSince <= 0` / `>= 90` 两个比较全为 `false` → 落到 `Math.exp(NaN / 30)` = `NaN`，把 hybrid 排序整体拖成 `NaN`。

**最小复现（修复前实测）**：`updatedAt='not-a-date'`（`score=0.9`）与 `updatedAt` 合法（`score=0.1`）两行做 hybrid 排序，输出 `['a','b']` —— 非法日期被当作「最新」排到最前。

**修复**：非法日期直接返回中性分数 `0.5`，与「无日期」的既有约定一致：

```ts
const date = new Date(dateValue as string).getTime()

// 非法日期字符串（如 'not-a-date'）会得到 NaN：……此处返回中性分数 0.5，与「无日期」保持一致。
if (!Number.isFinite(date)) return 0.5
```

---

## 二、修复 diff 摘要

文件：`src/lib/search/sort-filter.ts`（+19 / −7 行）

| 位置 | 变更 |
| --- | --- |
| `matchValue()` | 合并「大小写不敏感相等」与「子串包含」为单一字符串分支；相等优先、子串兜底；空字符串过滤值不参与子串匹配 |
| `sortResults()` `case 'hybrid'` | `a.score` / `b.score` → `Number.isFinite(x) ? x : 0` 兜底 |
| `calculateRecencyScore()` | 新增 `if (!Number.isFinite(date)) return 0.5` |

**约束遵守**：
- 公开 API 完全不变（`sortResults` / `applyAdvancedFilters` / `createFiltersFromSearchFilters` / `executeSearch` / `parseSortOption` / `extractFieldValues` / `groupResultsByField` 签名与导出未动）。
- 未引入任何新依赖。
- 未改动 `docs/INDEX.md`、`README.md`、`HEARTBEAT.md`、`tmp`、`7zi-frontend/**`、`src/lib/security/**`、`src/lib/tenant/**`。
- 未执行任何 `git add` / `commit` / `stash` 等写操作。

---

## 三、测试清单与结果

新增文件：`src/lib/search/__tests__/sort-filter-defects.test.ts`（**26 条用例**）

### D1 —— matchValue 部分匹配分支不可达（12 条）

| # | 用例 | 断言要点 |
| --- | --- | --- |
| 1 | 字符串子串匹配应命中（修复前为 0 条） | `name='Fix login bug'` + filter `login` → 命中 `a` |
| 2 | 子串匹配对大小写不敏感 | filter `LOGIN` 命中 `Fix login bug` |
| 3 | 完全相等匹配依然生效 | `status='open'` 精确命中 |
| 4 | 大小写不敏感的相等匹配依然生效 | filter `OPEN` 命中 `status='open'` |
| 5 | 数组字段包含匹配依然生效 | `keywords=['bug','login']` + filter `login` 命中 |
| 6 | 数组字段内的元素支持子串匹配 | `keywords=['login']` + filter `log` 命中 |
| 7 | 多值过滤命中任意一个（子串语义） | filters `['login','docs']` → 命中 `a`,`b` |
| 8 | 嵌套字段（对象数组）支持子串匹配 | `labels.name` + filter `urg` 命中 `urgent` |
| 9 | 完全不相干的字符串不应被误命中 | `Write documentation` + filter `login` → 0 条 |
| 10 | 空字符串过滤值不匹配任何项 | filter `''` → 0 条（防 `includes('')` 恒真） |
| 11 | 非字符串类型不做子串匹配 | `priority` 数值/字符串精确匹配正常 |
| 12 | and-not 模式下子串匹配同样生效 | `name` 含 `login` 的被排除 |

### D2 —— hybrid 排序 score 缺失导致 NaN（4 条）

| # | 用例 | 断言要点 |
| --- | --- | --- |
| 13 | score 缺失的项按 0 参与排序，不产生 NaN | `scored(0.9)` 在 `noScore` 之前 |
| 14 | 多个 score 缺失的项之间保持稳定顺序 | `['a','b','c']` 顺序不变 |
| 15 | score 为 NaN 时同样兜底为 0 | `good(0.9)` 在 `nanScore` 之前 |
| 16 | hybrid 排序结果中不含 NaN | 三项混合缺失/正常/低分，结果长度与内容正确 |

### D3 —— calculateRecencyScore 非法日期产生 NaN（4 条）

| # | 用例 | 断言要点 |
| --- | --- | --- |
| 17 | 非法日期字符串不再污染 hybrid 排序 | `valid`（近期）在 `invalid` 之前 |
| 18 | 非法日期的项与无日期的项 recency 一致（中性 0.5） | 顺序 `['recent','invalid','undated']` |
| 19 | 非法日期的项不会排在最前（被当作中性而非最新） | `recent` 在 `invalid` 之前 |
| 20 | 全部非法日期时排序仍按 relevance 正常进行 | `high(0.8)` 在 `low(0.2)` 之前 |

### 既有约定不回归（6 条）

| # | 用例 | 断言要点 |
| --- | --- | --- |
| 21 | date-desc 把无日期的实体排在最后 | `['dated','undated']` |
| 22 | date-asc 把无日期的实体排在最后 | `['dated','undated']` |
| 23 | relevance 排序遇缺失 score 不产生 NaN | `['b','a']` |
| 24 | AND 过滤：多个条件同时满足才保留 | 只留 `a` |
| 25 | OR 过滤：命中任意一个条件即保留 | `['a','c']` |
| 26 | 空过滤条件返回全部结果 | 长度 2 |

### 执行结果

**验收命令 2**：

```
npx vitest run src/lib/search/__tests__/sort-filter-defects.test.ts \
                src/lib/search/__tests__/sort-filter.test.ts \
                src/lib/search/__tests__/search-edge-cases.test.ts
```

```
 ✓ src/lib/search/__tests__/sort-filter-defects.test.ts  (26 tests)  53ms
 ✓ src/lib/search/__tests__/sort-filter.test.ts          (33 tests)  73ms
 ✓ src/lib/search/__tests__/search-edge-cases.test.ts     (22 tests)  78ms

 Test Files  3 passed (3)
      Tests  81 passed (81)
```

**回归扩测**（整个 search 域）：

```
npx vitest run src/lib/search/
→ Test Files  12 passed (12)
     Tests  273 passed (273)
```

---

## 四、tsc 结果

**验收命令 1**：

```
npx tsc --noEmit -p tsconfig.json
→ EXIT=0，无任何输出（0 错误）
```

> 补充说明：
> - `tsconfig.json` 的 `include` 覆盖 `src/**/*.ts`，但 `exclude` 里排除了 `src/**/__tests__/**` 与 `src/**/*.test.ts`，因此新增测试文件不在该配置的检查范围内。
> - 为确保新测试文件本身类型无误，额外用一份临时 scoped tsconfig（只 include `sort-filter.ts` + `types.ts` + 新测试文件）跑了一次 `tsc --noEmit`，结果 **EXIT=0，0 错误**；该临时配置已在验证后删除，未留在工作区。
> - 仓库级 `tsconfig.test.json`（含全部测试文件）在当前机器上因 Node 堆内存不足（OOM, exit 134）无法完成全量检查，属于**全仓既有环境限制**，与本次改动无关；已用 scoped 配置覆盖本次新增文件完成等价校验。

---

## 五、影响面评估

- `matchValue` 只被 `passesFilter` 调用，后者服务于 `applyAdvancedFilters` → `executeSearch` / `UnifiedSearchManager.search()`。
- 语义变化仅影响**字符串类型**的过滤命中范围：现在除「完全相等 / 大小写不敏感相等」外，还会命中「子串包含」。对于 `status` / `priority` / `assignee` 这类枚举/ID 字段，子串命中通常等价于原语义；对 `name` / `title` / `labels.name` 等文本字段则新增了模糊过滤能力（正是本次需求目标）。
- 排序侧的 D2 / D3 修复均为**数值兜底**，不改变合法数据下的排序结果。

---

## 六、交付清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `src/lib/search/sort-filter.ts` | 修改 | 三处缺陷修复（+19 / −7） |
| `src/lib/search/__tests__/sort-filter-defects.test.ts` | 新增 | 26 条回归用例 |
| `docs/reports/2026-12-19-R291-A-search-sort-fix.md` | 新增 | 本报告 |
