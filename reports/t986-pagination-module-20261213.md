# T986 — 统一分页/范围参数解析模块

- 任务单：`docs/dev-task-20261213-R199-T985-986-987.md` → **T986**
- 执行日期：2026-12-13
- 工作区：`/root/.openclaw/workspace`（分支 main，基线 commit `6f0ca6ceb4`）
- 状态：**完成**（改动留在工作区，未 commit / push）

---

## 1. 一句话目标

新增统一分页/范围参数解析模块 `src/lib/api/pagination.ts`，并把各路由里裸写的
`parseInt(searchParams.get(...) || '...')` 迁移过去，让所有端点拥有一致的
「非法值 → 默认值 / 钳制到上下界」语义。

---

## 2. 模块设计

### 2.1 文件

`src/lib/api/pagination.ts`（新增，154 行）

### 2.2 语义基准

以 `src/app/api/search/params.ts`（T647b）现有实现为**唯一语义基准**，
`parseBoundedIntParam` / `parseBoundedFloatParam` 的函数体逐行等价迁移：

| 输入 | 行为 |
|---|---|
| `null` / `undefined`（缺失） | → `defaultValue` |
| `''`（空串） | → `defaultValue` |
| `'   '` / `'\t\n '`（纯空白） | → `defaultValue` |
| `'abc'`（非数字） | → `defaultValue` |
| `NaN` / `'NaN'` | → `defaultValue` |
| `±Infinity` / `'-Infinity'` | → `defaultValue` |
| `'10abc'`（尾随垃圾） | → `defaultValue`（**Number() 语义，非 parseInt() 前缀语义**） |
| 有限值 | 钳制到 `[min, max]` |
| 有限小数（int 版） | `Math.trunc` 向零截断 |
| 有限小数（float 版） | 不截断，保留精度 |

> 关键差异点：原实现用 `Number(raw)` 而非 `parseInt(raw)`，因此 `"10abc"` 是**非数字**
> 而非 `10`。本模块保持这一行为一致。

### 2.3 导出清单

**解析函数**

| 导出 | 说明 |
|---|---|
| `parseBoundedIntParam(raw, {defaultValue,min,max})` | 有界整数，非法 → defaultValue，合法 → 钳制 + 向零截断 |
| `parseBoundedFloatParam(raw, {defaultValue,min,max})` | 有界浮点，非法 → defaultValue，合法 → 钳制不截断 |
| `parseIntParamStrict(raw, {defaultValue})` | **T986 新增**：不钳制；缺失/空串/空白 → defaultValue；非数字/非有限/`"10abc"` → `NaN`。供「非法分页必须 400」的端点使用，由调用方自行做越界判定 |

`parseIntParamStrict` 的存在理由：部分端点（`/api/workflow/[id]/history`、
`/api/workflow/[id]/versions`）原有行为是**非法分页返回 400**，
而非回落到默认值。若直接改用 `parseBoundedIntParam`，非法值会被静默钳制，
把 400 变成 200 —— 属于行为回退。用 strict 版 + 原有 `isNaN/limit<1/limit>1000/offset<0`
判定即可**零行为变化**地完成迁移。

**边界常量**

| 常量 | 值 | 用途 |
|---|---|---|
| `API_MAX_LIMIT` | 1000 | 列表类 limit 上限（search 列表同量级） |
| `API_MIN_LIMIT` | 0 | limit 下限（保留 `limit=0 → slice 空列表` 语义） |
| `API_MIN_OFFSET` | 0 | offset 下限 |
| `API_MAX_OFFSET` | 100000 | offset 上限（宽松，挡深分页） |
| `API_MIN_TIMESTAMP` | 0 | 时间戳下界（1970-01-01） |
| `API_MAX_TIMESTAMP` | 8640000000000000 | 时间戳上界（JS Date 可表示最大值） |
| `API_MIN_TREND_DAYS` | 1 | trendDays 下界 |
| `API_MAX_TREND_DAYS` | 365 | trendDays 上界 |
| `API_MAX_BOTTLENECK_LIMIT` | 100 | bottleneckLimit 上界 |
| `SEARCH_LIST_MAX_LIMIT` | 1000 | **既有导出，值不变** |
| `SEARCH_LIST_MAX_OFFSET` | 1000 | **既有导出，值不变** |
| `AUTOCOMPLETE_MAX_LIMIT` | 100 | **既有导出，值不变** |

`SEARCH_LIST_MAX_LIMIT` / `SEARCH_LIST_MAX_OFFSET` / `AUTOCOMPLETE_MAX_LIMIT`
原先定义在 `src/app/api/search/params.ts`，现一并搬进统一模块，
使 `params.ts` 能退化为纯 re-export。

### 2.4 设计原则

1. **纯函数、无副作用**：不耦合 auth / audit / logger，可安全在任何端点复用。
2. **单一语义来源**：`src/lib/api/pagination.ts` 是分页解析的唯一事实来源；
   `src/app/api/search/params.ts` 退化为 re-export 门面，避免两份实现漂移。
3. **不静默改变既有 HTTP 契约**：默认值、错误码、响应字段名全部保持不变；
   只把「裸 parseInt」换成「带上下界的解析」。
4. **区分「回落」与「报错」两种非法值策略**：由端点语义决定用 bounded 还是 strict。

---

## 3. 改动文件清单

### 新增

| 文件 | 说明 |
|---|---|
| `src/lib/api/pagination.ts` | 统一分页/范围参数解析模块（154 行） |
| `src/lib/api/__tests__/pagination.test.ts` | 模块单测（24 个用例） |

### 修改（10 个）

| 文件 | 关键行 | 改动 |
|---|---|---|
| `src/app/api/search/params.ts` | 16–22 | 退化为纯 re-export；原 70 行实现搬至统一模块 |
| `src/app/api/workflow/route.ts` | 16–22（import）、92–101（解析） | limit/offset → `parseBoundedIntParam` |
| `src/app/api/workflow/[id]/executions/route.ts` | 12–18（import）、35–44（解析） | limit/offset → `parseBoundedIntParam` |
| `src/app/api/workflow/[id]/run/route.ts` | 12–18（import）、145–154（解析） | limit/offset → `parseBoundedIntParam` |
| `src/app/api/workflow/[id]/metrics/route.ts` | 9–14（import）、30–41（解析） | trendDays / bottleneckLimit → `parseBoundedIntParam` |
| `src/app/api/workflow/[id]/history/route.ts` | 15（import）、78–79（解析） | limit/offset → `parseIntParamStrict`（保留 400 语义） |
| `src/app/api/workflow/[id]/versions/route.ts` | 15（import）、31–32（解析） | limit/offset → `parseIntParamStrict`（保留 400 语义） |
| `src/app/api/performance/metrics/route.ts` | 14–20（import）、297–311（解析）、446–450（解析） | startTime/endTime/limit/before → `parseBoundedIntParam` |
| `src/app/api/performance/alerts/route.ts` | 16–20（import）、160–164（解析） | limit → `parseBoundedIntParam` |
| `src/app/api/performance/report/route.ts` | 11–15（import）、412–429（解析） | startTime/endTime → `parseBoundedIntParam`（保留 NaN 回显语义） |

未触碰：`src/app/api/search/route.ts`（另一个子代理并行负责）、
`package.json`、`.env.production`。

---

## 4. 迁移清单与各端点边界值

### 4.1 Workflow 路由

| 端点 | 参数 | 默认值 | min | max | 解析函数 | 越界行为 |
|---|---|---|---|---|---|---|
| `GET /api/workflow` | `limit` | 50 | 0 | 1000 | bounded | 钳制 |
| | `offset` | 0 | 0 | 100000 | bounded | 钳制 |
| `GET /api/workflow/[id]/executions` | `limit` | 50 | 0 | 1000 | bounded | 钳制 |
| | `offset` | 0 | 0 | 100000 | bounded | 钳制 |
| `GET /api/workflow/[id]/run` | `limit` | 50 | 0 | 1000 | bounded | 钳制 |
| | `offset` | 0 | 0 | 100000 | bounded | 钳制 |
| `GET /api/workflow/[id]/history` | `limit` | 100 | — | — | **strict** | 非数字 → NaN → 原有 400 |
| | `offset` | 0 | — | — | **strict** | 非数字 → NaN → 原有 400 |
| `GET /api/workflow/[id]/versions` | `limit` | 50 | — | — | **strict** | 非数字 → NaN → 原有 400 |
| | `offset` | 0 | — | — | **strict** | 非数字 → NaN → 原有 400 |
| `GET /api/workflow/[id]/metrics` | `trendDays` | 7 | 1 | 365 | bounded | 钳制 |
| | `bottleneckLimit` | 5 | 1 | 100 | bounded | 钳制 |

> history / versions 的原有判定逻辑
> （`isNaN(limit) || limit < 1 || limit > 1000` → 400 `Limit must be between 1 and 1000`；
> `isNaN(offset) || offset < 0` → 400 `Offset must be >= 0`）**一字未改**，
> 仅替换了取值方式，因此错误码与错误文案完全不变。

### 4.2 Performance 路由

| 端点 | 参数 | 默认值 | min | max | 解析函数 | 说明 |
|---|---|---|---|---|---|---|
| `GET /api/performance/metrics` | `startTime` | 0 | 0 | 8.64e15 | bounded | 时间戳宽松上下界 |
| | `endTime` | `Date.now()` | 0 | 8.64e15 | bounded | 同上 |
| | `limit` | 100 | 0 | 1000 | bounded | |
| `DELETE /api/performance/metrics` | `before` | 0 | 0 | 8.64e15 | bounded | 清理时间戳 |
| `GET /api/performance/alerts` | `limit` | 50 | 0 | 1000 | bounded | |
| `GET /api/performance/report` | `startTime` | `now - 24h` | 0 | 8.64e15 | bounded | **见下方特例** |
| | `endTime` | `now` | 0 | 8.64e15 | bounded | **见下方特例** |

**performance/report 的 NaN 特例**

`report` 端点的既有行为被 `route.t746-coverage.test.ts` 显式锁定：
`?period=x&startTime=abc&endTime=def` → 200，且 `period.start` / `period.end`
序列化为 `null`（因为 `JSON.stringify(NaN) === null`）。
原实现 `parseInt('abc')` → `NaN`；若直接换成 bounded 解析，非数字会回落到
默认时间戳，测试就会红。

因此该端点采用「**显式传入但非法 → 仍然 NaN；合法 → 钳制**」的策略：
`defaultValue` 取 `raw === null || raw.trim() === '' ? <正常默认> : Number.NaN`。
缺失/空串行为与原来完全一致，非法值行为也与原来完全一致，只是新增了上下界防护。

### 4.3 Search 路由（兼容层）

`src/app/api/search/params.ts` 现为纯 re-export，以下既有消费方**无需改动**：

- `src/app/api/search/v2/route.ts` → `from '../params'`
- `src/app/api/search/history/route.ts` → `from '../params'`
- `src/app/api/search/autocomplete/route.ts` → `from '../params'`
- `src/app/api/search/route.ts` → `from './params'`（他人负责，本任务未触碰）
- `src/app/api/search/__tests__/params-guards.test.ts` → `from '../params'`

导出名 `parseBoundedIntParam` / `parseBoundedFloatParam` /
`SEARCH_LIST_MAX_LIMIT` / `SEARCH_LIST_MAX_OFFSET` / `AUTOCOMPLETE_MAX_LIMIT`
全部保持不变。

---

## 5. 测试实跑结果

### 5.1 新增单测

```
$ npx vitest run src/lib/api/__tests__/pagination.test.ts --reporter=dot
```

```
 Test Files  1 passed (1)
      Tests  24 passed (24)
   Duration  4.19s
```

覆盖矩阵：

| 用例组 | 覆盖点 |
|---|---|
| `parseBoundedIntParam` | 缺失(null/undefined)、空串、纯空白(`'   '`/`'\t\n '`)、非数字(`'abc'`/`'xyz'`)、NaN(`NaN`/`'NaN'`)、±Infinity(数字与字符串)、负数、小数(10.9/10.1/10.99)、超上界(1001/999999)、超下界(-1001)、`"10abc"`/`"abc10"`、合法值、带符号 `'+20'`、指数 `'1e2'` |
| `parseBoundedFloatParam` | 缺失/空串/空白、非数字/NaN/±Infinity、`"10abc"`、不截断(0.55/0.123)、超上界(5→1)、超下界(-5→0) |
| `parseIntParamStrict` | 缺失→defaultValue、空串/空白→defaultValue、非数字/NaN/±Infinity/`"10abc"`→NaN、合法值向零截断且不钳制（含 1001 / -1 原样返回） |
| 常量 | `API_MAX_LIMIT=1000`、`API_MIN_LIMIT=0`、`API_MIN_OFFSET=0`、`API_MAX_TREND_DAYS=365`、`API_MIN_TREND_DAYS=1`、`API_MAX_BOTTLENECK_LIMIT=100`、`API_MAX_TIMESTAMP=8.64e15`、`SEARCH_LIST_MAX_LIMIT=1000`、`SEARCH_LIST_MAX_OFFSET=1000`、`AUTOCOMPLETE_MAX_LIMIT=100` |

### 5.2 Search 既有测试（改 params.ts 后立即跑）

```
$ npx vitest run src/app/api/search/__tests__/ --reporter=dot
```

```
 Test Files  3 passed (3)
      Tests  89 passed (89)
   Duration  9.44s
```

✅ 未打破任何既有测试（`params-guards.test.ts` / `route.test.ts` / `t985-search-pagination.test.ts`）。

### 5.3 Workflow + Performance 全量回归

```
$ npx vitest run src/app/api/workflow/ src/app/api/performance/ --reporter=dot
```

```
 Test Files  5 failed | 25 passed (30)
      Tests  129 failed | 218 passed (347)
   Duration  55.38s
```

**这 129 个失败全部是改动前就存在的基线失败**，与本次改动无关。验证方法：

1. `git stash push -u` 把本次全部改动（含新增文件）暂存起来；
2. 在**原始基线**上跑同一条命令 → 同样是 `129 failed | 218 passed (347)`，同样 5 个文件失败；
3. `git stash pop` 恢复改动后再跑 → 失败集合用 `diff` 逐行比对：

```
$ diff /tmp/baseline_fails.txt /tmp/after_fails.txt && echo "IDENTICAL FAILURE SETS"
IDENTICAL FAILURE SETS
```

即 **129 条失败用例的完整清单逐条一致，无新增失败、无消失失败**。

基线失败文件（均为 auth 401 相关，与分页无关）：

- `src/app/api/workflow/[id]/run/__tests__/t743-coverage.test.ts`
- `src/app/api/workflow/[id]/stream/__tests__/t743-coverage.test.ts`
- `src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts`
- `src/app/api/performance/alerts/route.t746-coverage.test.ts`
- `src/app/api/performance/report/route.t746-coverage.test.ts`

典型症状：`expected 401 to be 200` / `expected 401 to be 404` / `expected 401 to be 500`
—— 这些测试文件未 mock `@/lib/auth/require-bearer`，真实鉴权拦截导致 401。
**属既有环境问题，不在 T986 范围内，未做修改。**

### 5.4 Performance 专项（排除基线失败文件）

```
$ npx vitest run src/app/api/performance/metrics/ src/app/api/performance/__tests__/ --reporter=dot
```

```
 Test Files  2 passed (2)
      Tests  44 passed (44)
```

✅ 含 `metrics` 路由的时间范围过滤 / limit 生效 / 默认 limit=100 / `before=invalid` 等用例全绿。

### 5.5 汇总联跑（新增单测 + search + performance 专项）

```
$ npx vitest run src/lib/api/__tests__/pagination.test.ts src/app/api/search/__tests__/ \
    src/app/api/performance/metrics/ src/app/api/performance/__tests__/ --reporter=dot
```

```
 Test Files  6 passed (6)
      Tests  157 passed (157)
```

✅ 6 个测试文件 / 157 个用例全绿。

### 5.6 类型检查

```
$ npx tsc --noEmit -p tsconfig.json
```

无输出，`tsc exit=0` → **0 错误**。

---

## 6. 遗留项 / 风险

1. **129 条基线失败（既有，非本次引入）**
   `workflow/[id]/run`、`workflow/[id]/stream`、`workflow/[id]/versions`、
   `performance/alerts`、`performance/report` 五个测试文件在基线即因
   auth 401 而全红。建议另开任务为这些测试补 `vi.mock('@/lib/auth/require-bearer')`，
   或调整 `requireBearerAuth` 在测试环境的默认行为。
   本任务已用 stash + diff 严格证明失败集合未变化，未强行覆盖。

2. **`performance/report` 的 NaN 回显仍存在（有意保留）**
   `?period=x&startTime=abc` 依然返回 `period.start = null`。
   这是被 `route.t746-coverage.test.ts` 显式锁定的既有行为，
   本次只加了上下界防护，未改变契约。若后续要彻底消除 NaN，
   需先改该测试的期望（属行为变更，需产品确认）。

3. **`API_MAX_OFFSET = 100000` 是本次新引入的硬上限**
   偏移超过 10 万会被静默钳制到 10 万，而不是报错。
   这是安全侧的取舍（防深分页打爆内存）。若某端点需要报错语义，
   应改用 `parseIntParamStrict`。

4. **`workflow/[id]/history` 与 `[id]/versions` 仍用 strict 版 + 手写范围判定**
   本次为「零行为变化」而未动其 400 逻辑。后续可统一收敛为
   「bounded 解析 + 显式越界检查」的统一写法，但那是独立的重构任务。

5. **`src/app/api/search/route.ts` 未触碰**
   由另一子代理并行负责（其依赖的 `params.ts` 导出保持不变，不会有破坏）。

6. **未 commit**
   按任务单要求，改动全部留在工作区，未执行 git commit / push / reset / clean。

---

## 7. 复现命令汇总

```bash
cd /root/.openclaw/workspace

# 新增单测
npx vitest run src/lib/api/__tests__/pagination.test.ts --reporter=dot

# search 既有测试（params.ts re-export 后）
npx vitest run src/app/api/search/__tests__/ --reporter=dot

# 受影响路由回归
npx vitest run src/app/api/workflow/ src/app/api/performance/ --reporter=dot

# performance 专项
npx vitest run src/app/api/performance/metrics/ src/app/api/performance/__tests__/ --reporter=dot

# 类型检查
npx tsc --noEmit -p tsconfig.json
```
