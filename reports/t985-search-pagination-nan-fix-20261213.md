# T985 — /api/search 分页参数 NaN 泄漏修复报告

- **任务单**：docs/dev-task-20261213-R199-T985-986-987.md → T985
- **日期**：2026-12-13
- **范围**：仅 T985。未触碰 `src/app/api/search/params.ts`（T986 并行负责）、`search/v2/**`、`search/history/**`、`search/autocomplete/**`、`package.json`、`.env.production`。
- **提交状态**：未 git commit / push / reset / clean，改动全部留在工作区。

---

## 1. 问题根因

`src/app/api/search/route.ts` 用裸 `parseInt()` / `parseFloat()` 解析分页参数：

```ts
const limit = parseInt(searchParams.get('limit') || '50', 10);
const offset = parseInt(searchParams.get('offset') || '0', 10);
...
const fuzzyThreshold = parseFloat(searchParams.get('fuzzyThreshold') || '0.3');
```

具体缺陷：

| 输入 | 旧行为 | 后果 |
|---|---|---|
| `limit=abc` | `NaN` | `results.slice(0, NaN)` → `[]`；`page = Math.floor(NaN/NaN)+1 = NaN`；`JSON.stringify(NaN)` → `null` ⇒ 响应里 `page`/`pageSize` 变成 **null**（NaN 分页泄漏） |
| `limit=`（空串） | `parseInt('')` → `NaN` | 同上 |
| `limit=10abc` | `parseInt` → `10` | 与 `Number()` 语义不一致（守卫函数视为非法） |
| `limit=0` | `0` | `pageSize=0`，与 `search/v2`、`search/history` 口径不一致（v2 钳到 1） |
| `limit=-5` | `-5` | `slice(0, -5)` 负数边界，`page = Math.floor(0/-5)+1 = 1` 但语义荒谬 |
| `offset=-1` | `-1` | `slice(-1, ...)` 从尾部切片，负起点 |
| `limit=999999` | `999999` | 无上界，可一次性拉超大页 |
| `fuzzyThreshold=abc` | `NaN` | NaN 传入搜索引擎配置 |
| `fuzzyThreshold=5` / `-1` | `5` / `-1` | 超出 0..1 合法区间 |

仓库其实已有正确实现 `src/app/api/search/params.ts`（`parseBoundedIntParam` / `parseBoundedFloatParam`，
语义：缺失/空串/空白/非数字/非有限 → `defaultValue`；有限值钳到 `[min,max]`；int 向零截断），
`search/v2`、`search/history`、`search/autocomplete` 均已使用，**唯独主 `search` 路由漏掉**。

---

## 2. 改动文件清单

### 2.1 `src/app/api/search/route.ts`（修改）

- **L13-18** — 新增导入守卫函数与上界常量：
  ```ts
  import {
    parseBoundedFloatParam,
    parseBoundedIntParam,
    SEARCH_LIST_MAX_LIMIT,
    SEARCH_LIST_MAX_OFFSET,
  } from './params';
  ```
  （注意：`search/v2/route.ts` 用 `../params`，因为它在下层目录；主路由同目录故为 `./params`。）
- **L32-43** — `limit` / `offset` 改用 `parseBoundedIntParam`：
  - `limit`: `{ defaultValue: 50, min: 1, max: SEARCH_LIST_MAX_LIMIT /*1000*/ }`
  - `offset`: `{ defaultValue: 0, min: 0, max: SEARCH_LIST_MAX_OFFSET /*1000*/ }`
- **L66-70** — `fuzzyThreshold` 改用 `parseBoundedFloatParam`：`{ defaultValue: 0.3, min: 0, max: 1 }`

未改动：鉴权逻辑（`requireBearerAuth`）、过滤器解析、`applyAdditionalFilters` / `applyPagination`、
响应字段名 `results` / `total` / `page` / `pageSize` / `hasMore`、`history` 分支、错误处理分支。

### 2.2 `src/app/api/search/__tests__/t985-search-pagination.test.ts`（新建，回归测试）

独立 mock 集（auth / advanced-search / history-manager / error-handler / logger），
通过 `vi.hoisted` 捕获传给搜索引擎的 `options`，以便断言实际下传的 `limit` 与 `config.fuzzyThreshold`。

覆盖用例（19 条断言组）：

- 非法参数不得产生 NaN/null
  - `limit=abc` → `pageSize=50`、`page=1`、下传 `limit=50`
  - `offset=abc` → `page=1`、`pageSize=50`
  - `limit=abc&offset=abc` → `page`/`pageSize` 是 **number**、非 `null`、非 `NaN`
  - `limit=&offset=`（空串） → 回落默认值
  - `limit=10abc`（带尾随字符） → 回落默认值
- 越界钳制
  - `limit=0` → 钳到下界 `1`
  - `limit=-5` → 钳到下界 `1`
  - `offset=-1` → 钳到下界 `0`，`page=1`
  - `limit=999999` → 钳到上界 `1000`
  - `offset=999999` → 钳到上界 `1000`，结果为空数组
- `fuzzyThreshold` 守卫
  - `abc` → `0.3`；`5` → `1`；`-1` → `0`；缺省 → `0.3`
- 响应契约不变
  - 字段集合恰为 `results/total/page/pageSize/hasMore`，`total=2`、`page=1`、`pageSize=10`、`hasMore=false`

### 2.3 `src/app/api/search/__tests__/route.test.ts`（修改，1 处）

- **L322-329** — 原用例「应该处理零limit值」断言 `results.length === 0`，这是旧实现（`limit=0` 原样透传）
  的产物，与 T985 新语义（`limit=0` 钳到 `1`）冲突。已更新为断言 `pageSize === 1` 且 `results.length === 1`，
  并加注释说明 T985 语义变更。其余 46 条既有用例全部未改、全部通过。

---

## 3. 验证方式与实跑结果

### 3.1 单测

命令：

```
cd /root/.openclaw/workspace && npx vitest run src/app/api/search/__tests__/ --reporter=dot
```

实跑输出摘要（最终一次）：

```
 RUN  v4.1.12 /root/.openclaw/workspace
 Test Files  3 passed (3)
      Tests  89 passed (89)
   Start at  20:37:04
   Duration  5.44s (transform 4.16s, setup 5.18s, import 2.40s, tests 220ms, environment 6.21s)
```

3 个测试文件 = `route.test.ts`（既有）、`params-guards.test.ts`（既有）、`t985-search-pagination.test.ts`（新建）。

> 中间过程记录：首轮因导入路径写成 `../params`（应为 `./params`）报
> `Failed to resolve import "../params" from "src/app/api/search/route.ts"`，已修正；修正后仅
> `route.test.ts` 的零 limit 旧断言失败，更新该断言后全绿。

### 3.2 类型检查

命令：

```
cd /root/.openclaw/workspace && npx tsc --noEmit -p tsconfig.json
```

结果：`api/search` 相关路径**无任何类型错误**（过滤 `api/search` 的输出为空，退出码 0）。

---

## 4. 遗留项 / 备注

1. **未提交**：按通用约束未执行 git commit / push，改动留在工作区，由主管统一提交。
2. **`src/app/api/search/params.ts` 未动**：T986 正在并行改造（预计改为 re-export
   `src/lib/api/pagination.ts`）。本修复依赖的导出名 `parseBoundedIntParam` /
   `parseBoundedFloatParam` / `SEARCH_LIST_MAX_LIMIT` / `SEARCH_LIST_MAX_OFFSET` 在 T986 方案中保持不变，
   故不影响本改动；若 T986 最终改变导出名，需要同步更新本文件 L13-18 的导入。
3. **行为变更提示（对外可见）**：
   - `limit=0` 由「返回空数组、pageSize=0」变为「pageSize=1、返回 1 条」。
   - `limit`/`offset` 上界为 1000；`offset>1000` 会被钳到 1000（此前可无限翻页）。
   - `limit=10abc` 由「按 10 处理」变为「按默认 50 处理」（Number 语义，非 parseInt 前缀语义）。
   如需保留旧口径，需在守卫外包一层兼容逻辑，本次按任务单要求未保留。
4. **未覆盖**：其他路由的裸 `parseInt` 属 T986 范围（workflow / performance / analytics / multimodal / web-vitals），
   本任务未触碰。
5. **未跑全量测试套件**：仅跑了 `src/app/api/search/__tests__/` 目录；全仓 vitest 由主管统一验证。
6. **与 T986 并行改动的兼容性复验**：T985 收尾时 `src/app/api/search/params.ts` 已被 T986 改为
   re-export `src/lib/api/pagination.ts`。在那一状态下重跑
   `npx vitest run src/app/api/search/__tests__/ --reporter=dot` → **3 passed / 89 passed**，
   本改动不受 T986 影响（守卫导出名保持一致）。
