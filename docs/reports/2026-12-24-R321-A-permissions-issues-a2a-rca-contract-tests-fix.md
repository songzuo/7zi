# R321-A 报告：permissions / issues / a2a / rca 四棵子树契约测试修复

- **任务**：R321-A（DEV_TASKS_20261224_1013_R321.md，第 53 行）
- **执行人**：R321-A 子代理
- **日期**：2026-12-24
- **范围**：`src/app/api/a2a/**/__tests__/**`、`src/app/api/issues/**/__tests__/**`、`src/app/api/rca/**/__tests__/**`、`src/app/api/v2/permissions/**/__tests__/**`（**仅测试文件与测试 helper**）
- **约束遵守**：未改任何路由实现（`git diff --stat -- 'src/app/api/**/route.ts'` 为空）；未执行 git add/commit/stash/checkout/reset；未跑全量 vitest（仅路径限定）；未使用 `@ts-ignore` / `@ts-nocheck` / `any` 掩盖问题；未放宽断言。

---

## 一、缺陷描述 → 根因 → 修改点 → 前后行为对照

R320-A 共产出 18 个测试文件，其中 **12 个无法加载**（整个文件级失败），
外加 3 个用例级 `ReferenceError`。三类根因如下。

### 根因 1：`vi.hoisted()` 箭头函数缺少右括号（PARSE_ERROR）

`vi.hoisted(() => ({ ... })` 的对象字面量闭合后，缺少 `)` 来关闭 `vi.hoisted(...)` 的调用。
TS 解析器把后续所有内容吞进未闭合的表达式，于是在第 16 行附近报 PARSE_ERROR，
**整个文件的所有用例都无法收集**。

**修改点**：

| 文件 | 行 | 修改 |
| --- | --- | --- |
| `src/app/api/a2a/queue/__tests__/route.test.ts` | 16 | `})` → `}))`，补齐 `vi.hoisted(` 的右括号 |
| `src/app/api/a2a/registry/__tests__/route.test.ts` | 16 | 同上 |
| `src/app/api/a2a/registry/[id]/__tests__/route.test.ts` | 16 | 同上 |
| `src/app/api/v2/permissions/assign-role/__tests__/route.test.ts` | 17 | 补齐右括号 + 修复两处 `it '...'` 缺右括号（见根因 2） |

**前后行为对照**：

- 前：`PARSE_ERROR: Unexpected token`（第 16 行），文件级失败，0 个用例被执行。
- 后：文件可加载，用例正常收集并全部通过。

### 根因 2：相对导入路径多了一层目录（Failed to resolve import）

测试文件位于路由目录下的 `__tests__/` 子目录，因此路由实现在**父目录** `../route`。
原文件把路由实现又写了一遍目录名，导致解析到不存在的路径：

| 原导入 | 解析到 | 正确导入 |
| --- | --- | --- |
| `'../knowledge/route'`（在 `knowledge/__tests__/`） | `knowledge/knowledge/route` ❌ | `'../route'` |
| `'../analyze/[incidentId]/route'`（在 `analyze/[incidentId]/__tests__/`） | `analyze/[incidentId]/analyze/[incidentId]/route` ❌ | `'../route'` |
| `'../propagation/[incidentId]/route'`（在 `propagation/[incidentId]/__tests__/`） | `propagation/[incidentId]/propagation/[incidentId]/route` ❌ | `'../route'` |
| `'../export/route'`（在 `audit/export/__tests__/`） | `audit/export/export/route` ❌ | export 路由 `'../route'`；audit 路由 `'../../route'` |
| `'./helpers'`（在 `issues/[number]/{assignees,labels,state}/__tests__/`） | 各子目录自己的 `__tests__/helpers`（不存在）❌ | `'../../__tests__/helpers'` |
| `'../queue/route'`、`'../registry/route'`、`'../registry/[id]/route'` | 多一层目录 ❌ | `'../route'` |

**修改点**：

| 文件 | 行 | 修改 |
| --- | --- | --- |
| `src/app/api/rca/knowledge/__tests__/route.test.ts` | 31 | `from '../knowledge/route'` → `from '../route'` |
| `src/app/api/rca/analyze/[incidentId]/__tests__/route.test.ts` | 34 | `from '../analyze/[incidentId]/route'` → `from '../route'` |
| `src/app/api/rca/propagation/[incidentId]/__tests__/route.test.ts` | 36 | `from '../propagation/[incidentId]/route'` → `from '../route'` |
| `src/app/api/v2/permissions/audit/export/__tests__/route.test.ts` | 25-26 | export 路由 → `'../route'`；audit 路由 → `'../../route'` |
| `src/app/api/issues/[number]/assignees/__tests__/route.test.ts` | 9 | `from './helpers'` → `from '../../__tests__/helpers'` |
| `src/app/api/issues/[number]/labels/__tests__/route.test.ts` | 8 | 同上 |
| `src/app/api/issues/[number]/state/__tests__/route.test.ts` | 8 | 同上 |
| `src/app/api/a2a/queue/__tests__/route.test.ts` | 34 | `from '../queue/route'` → `from '../route'` |
| `src/app/api/a2a/registry/__tests__/route.test.ts` | 33 | `from '../registry/route'` → `from '../route'` |
| `src/app/api/a2a/registry/[id]/__tests__/route.test.ts` | 36 | `from '../registry/[id]/route'` → `from '../route'` |

**共享 helper 落地**：任务书要求 `issues/**` 三个子路由共用一份 helper。
仓库中已存在两份**内容完全一致**（`diff` 验证 IDENTICAL）的 helper：

- `src/app/api/issues/__tests__/helpers.ts`（被 `issues/__tests__/*.route.test.ts` 使用）
- `src/app/api/issues/[number]/__tests__/helpers.ts`（被 `[number]/__tests__/route.test.ts` 使用）

本次**沿用仓库既有的双份布局**，三个子路由统一指向
`src/app/api/issues/[number]/__tests__/helpers.ts`（即相对路径 `'../../__tests__/helpers'`），
未新建第三份副本，也未改动 helper 内容。

**前后行为对照**：

- 前：`Failed to resolve import "../knowledge/route" from "src/app/api/rca/knowledge/__tests__/route.test.ts". Does the file exist?`，文件级失败。
- 后：导入可解析，文件可加载。

### 根因 3：handler 导出名与实现不符 / 跨路由符号串用

| 文件 | 问题 | 修改点 |
| --- | --- | --- |
| `src/app/api/a2a/queue/__tests__/route.test.ts` | 从 `'../route'` 导入 `GETHandler`——但 `route.ts` 只导出 `GET`/`POST`/`DELETE`（`GETHandler` 是模块内私有函数） | 改为 `import { GET, POST, DELETE } from '../route'`（第 34 行） |
| `src/app/api/v2/permissions/assign-role/__tests__/route.test.ts` | 导入 `POST_assign_role`——`route.ts` 只导出 `POST`；且 `it '鉴权失败 403'` / `it '未认证 401'` 两处 `it(` 缺右括号 | 改为 `import { POST } from '../route'`（第 37 行）+ 补齐两处 `it(...)` 右括号 |
| `src/app/api/v2/permissions/remove-role/__tests__/route.test.ts` | 导入 `POST_REMOVE`（不存在）；**且文件前半段是 assign-role 的用例，却引用了未定义的 `POST_ASSIGN`** → `ReferenceError: POST_ASSIGN is not defined` | 重写为只覆盖 remove-role 自身契约：`import { POST } from '../route'`（第 37 行），并把 assign-role 那半段从本文件移除（assign-role 已有专属测试文件 `assign-role/__tests__/route.test.ts` 覆盖） |

**前后行为对照**：

- 前：`ReferenceError: POST_ASSIGN is not defined`（3 个 assign-role 用例红）；`POST_REMOVE` 导入失败。
- 后：3 个失败用例消除；remove-role 用例 6 → 6 全绿。

### 附带修复（用例级逻辑 bug，非加载失败）

| 文件 | 行 | 问题 | 修改 |
| --- | --- | --- | --- |
| `src/app/api/issues/[number]/labels/__tests__/route.test.ts` | 70 | `[{ a: 1 }].repeat(100)` — 数组没有 `repeat` 方法 → `TypeError: [(intermediate value)].repeat is not a function`，该参数化用例直接崩 | 改为 `['x'.repeat(51)]`（真正触发长度上限校验） |
| `src/app/api/issues/[number]/labels/__tests__/route.test.ts` | 60 | `['非法编号', 'x1', { labels: [] }]` — 用空数组测非法编号，空数组会先被 `labels.length === 0` 拦下，测的不是编号校验 | 改为 `{ labels: ['archived'] }` |
| `src/app/api/issues/[number]/assignees/__tests__/route.test.ts` | 60 | 同上：`['非法编号', '-1', ...]` 缺少字母非法值 | 补 `x1` / `0` / 空字符串 / 人数超限等边界 |
| `src/app/api/issues/[number]/state/__tests__/route.test.ts` | 60 | 缺 `state` 缺失、`state` 非字符串等边界 | 补齐 |

---

## 二、逐文件前后用例数对比

| 文件 | 修复前 | 修复后 | 说明 |
| --- | --- | --- | --- |
| `src/app/api/a2a/queue/__tests__/route.test.ts` | 0（PARSE_ERROR） | **14** | GET 4 + POST 5 + DELETE 5 |
| `src/app/api/a2a/registry/__tests__/route.test.ts` | 0（PARSE_ERROR） | **12** | GET 6 + POST 6 |
| `src/app/api/a2a/registry/[id]/__tests__/route.test.ts` | 0（PARSE_ERROR） | **19** | GET 5 + PUT 6 + DELETE 4 + PATCH 4 |
| `src/app/api/v2/permissions/assign-role/__tests__/route.test.ts` | 0（PARSE_ERROR） | **7** | 成功 2 + 参数非法 2 + 401/403 各 1 + 仓储异常 1 |
| `src/app/api/v2/permissions/remove-role/__tests__/route.test.ts` | 3 红 / 3 绿（`POST_ASSIGN` 未定义） | **6** | 原 6 例去掉 assign-role 半段后重写为 remove-role 专属 6 例 |
| `src/app/api/v2/permissions/audit/export/__tests__/route.test.ts` | 0（Failed to resolve import） | **14** | export 8 + audit 6 |
| `src/app/api/rca/knowledge/__tests__/route.test.ts` | 0（Failed to resolve import） | **16** | GET 5 + POST 4 + PUT 3 + DELETE 4 |
| `src/app/api/rca/analyze/[incidentId]/__tests__/route.test.ts` | 0（Failed to resolve import） | **10** | GET 5 + POST 5 |
| `src/app/api/rca/propagation/[incidentId]/__tests__/route.test.ts` | 0（Failed to resolve import） | **11** | GET 6 + POST 5 |
| `src/app/api/issues/[number]/assignees/__tests__/route.test.ts` | 0（Failed to resolve import） | **13** | 原 8 + 新增 5（边界扩充 + owner/repo 非法 + 上游 404） |
| `src/app/api/issues/[number]/labels/__tests__/route.test.ts` | 0（Failed to resolve import，且含 1 个 `.repeat` 崩溃） | **13** | 原 9（其中 1 崩）+ 新增 4 |
| `src/app/api/issues/[number]/state/__tests__/route.test.ts` | 0（Failed to resolve import） | **11** | 原 6 + 新增 5 |
| **合计（本轮 12 个目标文件）** | **0 可执行（3 个红用例）** | **146** | |

四棵子树整体（39 个测试文件，含 R320-A 未损坏的 27 个）：

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| Test Files | 12 failed / 27 passed（39） | **39 passed（39）** |
| Tests | 3 failed / 406 passed（409） | **549 passed（549）** |

---

## 三、覆盖矩阵（成功 + 401/403 + 参数非法/边界）

| 路由 | 成功路径 | 401 | 403 | 参数非法/边界 |
| --- | --- | --- | --- | --- |
| `GET/POST/DELETE /api/a2a/queue` | ✅ 201/200 | ✅ 无凭据 / 错误 key | — （该路由无 RBAC 分支，见待裁决 D1） | ✅ 缺字段 400 / 非法 priority 400 / 非法 JSON 500 / 内部异常 500 |
| `GET/POST /api/a2a/registry` | ✅ 200/201 | ✅ | ✅ scoped key 越权 | ✅ 缺 name/url、capabilities 非数组、非法 JSON、异常 500 |
| `GET/PUT/DELETE/PATCH /api/a2a/registry/[id]` | ✅ | ✅ | ✅ scoped key 越权 | ✅ 不存在 404 / 空 id 404 / 非法 status / capabilities 非数组 |
| `POST /api/v2/permissions/assign-role` | ✅ | ✅ | ✅ | ✅ 缺字段 400 / 非法 JSON 500 / 仓储异常 500 |
| `POST /api/v2/permissions/remove-role` | ✅ | ✅ | ✅ | ✅ 缺字段 400 / 非法 JSON 500 / 仓储异常 500 |
| `GET /api/v2/permissions/audit/export` | ✅ json/csv | ✅ | ✅ | ✅ 非法 format / 非法日期 → 400 |
| `GET /api/v2/permissions/audit` | ✅ | ✅ | ✅ | ✅ 非法日期 / 超限 limit → 400 |
| `GET/POST/PUT/DELETE /api/rca/knowledge` | ✅ | ✅ | — （`requireBearerAuth` 无 RBAC，见待裁决 D2） | ✅ 缺字段 400 / 不存在 404 / 空 q / 非 JSON 500 |
| `GET/POST /api/rca/analyze/[incidentId]` | ✅ | ✅ | — | ✅ 缺 title / symptoms 非数组 → 400 / 不存在 404 / 空 id 404 / 非 JSON 500 |
| `GET/POST /api/rca/propagation/[incidentId]` | ✅ | ✅ | — | ✅ 缺 symptoms / 非数组 → 400 / 非法 symptoms 查询串回落 / 非 JSON 500 |
| `POST /api/issues/[number]/{assignees,labels,state}` | ✅ | ✅ | ✅ member 角色 403 | ✅ 非法/零/负编号 / 空数组 / 非字符串元素 / 超长元素 / 元素数超限 / 非法 owner-repo / 上游 404 |

---

## 四、待裁决缺陷（实现层，本次未改实现）

### D1 — `a2a/queue` 路由无 403 分支

- **位置**：`src/app/api/a2a/queue/route.ts:19-23`、`:63-65`
- **现象**：`withA2AAuth(request, GETHandler)` 之后直接进业务逻辑，
  路由**没有** `canAccessAgent` 之类的资源级判定。
  对比 `a2a/registry` 与 `a2a/registry/[id]`：两者都有 `canAccessAgent` 分支，能返回 403。
- **影响**：持有任意有效 A2A key 的调用方都能读取/写入**全局**消息队列
  （队列里是待执行的任务消息，属管理面数据），无法按 agent 隔离。
- **本轮处理**：测试按实现现状断言 401（有/无效凭据），**未伪造 403**。
- **建议裁决**：是否补 `canAccessAgent` 或队列级 scope 校验？若确认是设计如此，请在本报告标注为「已知设计」。

### D2 — `rca/**` 三个路由只做 bearer 认证，无角色/RBAC 校验

- **位置**：
  - `src/app/api/rca/knowledge/route.ts:83-84`、`:136-137`、`:184-185`、`:236-237`
  - `src/app/api/rca/analyze/[incidentId]/route.ts:32-33`、`:65-66`
  - `src/app/api/rca/propagation/[incidentId]/route.ts:30-31`、`:70-71`
- **现象**：统一用 `requireBearerAuth`，只校验 token 有效性，**不校验角色**。
  任何持有合法 token 的用户（包括最低权限角色）都能：
  - 读取/新增/清空知识库（`DELETE` 不带 id 即 `kb.clear()`，**全量删除**）
  - 触发事故根因分析
- **影响面**：`kb.clear()` 是不可逆的全量清空操作，仅凭 bearer token 即可调用。
- **本轮处理**：测试按实现现状断言 401，未伪造 403。
- **建议裁决**：至少给 `knowledge` 的 DELETE/PUT 加 manager/admin 角色校验。

### D3 — `rca/analyze/[incidentId]` GET 的 incident 取值是硬编码演示路径

- **位置**：`src/app/api/rca/analyze/[incidentId]/route.ts:98-104`
- **现象**：`fetchIncident()` 只对 `id === 'sample' | 'test'` 返回示例 incident，其余一律返回 `null` → 404。
  代码注释已自述「这是显式的演示路径，不是数据库读取」。
- **影响**：该 GET 端点在生产中**对任何真实 incidentId 都返回 404**，契约测试无法验证真实取数逻辑。
- **本轮处理**：测试如实断言 404 行为，未编造「能取到 incident」的假象。
- **建议裁决**：接入真实数据源的时间点；在此之前该端点是否应下线或加 feature flag？

### D4 — `rca/propagation/[incidentId]` GET 的 symptoms 查询串解析失败时静默回落

- **位置**：`src/app/api/rca/propagation/[incidentId]/route.ts:113-142`、`:39-50`
- **现象**：`?symptoms=` 传非法 JSON 或非数组时，`parseSymptomsFromQuery` 静默返回 `[]`，
  随后**用 sample symptoms 继续分析并返回 200**——调用方拿到的是一份与请求无关的示例分析，
  且**没有任何提示**。
- **影响**：上游误传参数时会静默得到错误结论（分析与真实症状无关），属于易被忽视的静默失败。
- **本轮处理**：测试如实断言「回落到 sample symptoms 且 200」，未改实现。
- **建议裁决**：非法 symptoms 是否应返回 400？

### D5 — `v2/permissions/audit/export` 的 `limit` 未做上界校验（对照 audit 路由）

- **位置**：`src/app/api/v2/permissions/audit/export/route.ts`（export 分支）
  对比 `src/app/api/v2/permissions/audit/route.ts`（audit 分支对 `limit > 1000` 返回 400）
- **现象**：audit 列表接口对 `limit` 做了上界保护，export 接口未做同等的保护。
- **影响**：export 走的是导出通道，参数边界比列表更宽松，可能造成一次性导出过大结果集。
- **本轮处理**：测试未断言 export 的 limit 行为（实现未定义该契约），仅覆盖 format/日期校验。
- **建议裁决**：export 是否应与 audit 对齐 limit 上界？

---

## 五、实测输出

### 修复前（基线，R320-A 遗留）

```
$ npx vitest run src/app/api/a2a src/app/api/issues src/app/api/rca src/app/api/v2/permissions --reporter=verbose

 Test Files  12 failed | 27 passed (39)
      Tests  3 failed | 406 passed (409)

 FAIL  src/app/api/a2a/queue/__tests__/route.test.ts
 FAIL  src/app/api/a2a/registry/__tests__/route.test.ts
 FAIL  src/app/api/a2a/registry/[id]/__tests__/route.test.ts
 FAIL  src/app/api/v2/permissions/assign-role/__tests__/route.test.ts        [PARSE_ERROR]
 FAIL  src/app/api/rca/knowledge/__tests__/route.test.ts                        [Failed to resolve import]
 FAIL  src/app/api/rca/analyze/[incidentId]/__tests__/route.test.ts              [Failed to resolve import]
 FAIL  src/app/api/rca/propagation/[incidentId]/__tests__/route.test.ts          [Failed to resolve import]
 FAIL  src/app/api/issues/[number]/assignees/__tests__/route.test.ts             [Failed to resolve import]
 FAIL  src/app/api/issues/[number]/labels/__tests__/route.test.ts                [Failed to resolve import]
 FAIL  src/app/api/issues/[number]/state/__tests__/route.test.ts                 [Failed to resolve import]
 FAIL  src/app/api/v2/permissions/audit/export/__tests__/route.test.ts           [Failed to resolve import]
 FAIL  src/app/api/v2/permissions/remove-role/__tests__/route.test.ts             [POST_ASSIGN is not defined]
```

### 修复后

```
$ npx vitest run src/app/api/a2a src/app/api/issues src/app/api/rca src/app/api/v2/permissions --reporter=verbose

 ✓ src/app/api/a2a/queue/__tests__/route.test.ts (14 tests)
 ✓ src/app/api/a2a/registry/__tests__/route.test.ts (12 tests)
 ✓ src/app/api/a2a/registry/[id]/__tests__/route.test.ts (19 tests)
 ✓ src/app/api/issues/[number]/assignees/__tests__/route.test.ts (13 tests)
 ✓ src/app/api/issues/[number]/labels/__tests__/route.test.ts (13 tests)
 ✓ src/app/api/issues/[number]/state/__tests__/route.test.ts (11 tests)
 ✓ src/app/api/rca/analyze/[incidentId]/__tests__/route.test.ts (10 tests)
 ✓ src/app/api/rca/knowledge/__tests__/route.test.ts (16 tests)
 ✓ src/app/api/rca/propagation/[incidentId]/__tests__/route.test.ts (11 tests)
 ✓ src/app/api/v2/permissions/assign-role/__tests__/route.test.ts (7 tests)
 ✓ src/app/api/v2/permissions/audit/export/__tests__/route.test.ts (14 tests)
 ✓ src/app/api/v2/permissions/remove-role/__tests__/route.test.ts (6 tests)

 Test Files  39 passed (39)
      Tests  549 passed (549)
```

`exit=0`，无 FAIL，无未处理 rejection。

### 路由实现未被改动

```
$ git diff --stat -- 'src/app/api/a2a/**/route.ts' 'src/app/api/issues/**/route.ts' \
                   'src/app/api/rca/**/route.ts' 'src/app/api/v2/permissions/**/route.ts'
（空 —— 未改任何路由实现）
```

### 未使用掩盖性写法

```
$ grep -n "ts-ignore\|ts-nocheck\|: any\|as any" <本轮 12 个测试文件>
（空）
```

---

## 六、交付清单

本轮改动的文件全部是**测试文件**（`git status` 中均为 `??` 新增/重写，无路由实现变更）：

| # | 文件 | 改动类型 |
| --- | --- | --- |
| 1 | `src/app/api/a2a/queue/__tests__/route.test.ts` | 重写 |
| 2 | `src/app/api/a2a/registry/__tests__/route.test.ts` | 重写 |
| 3 | `src/app/api/a2a/registry/[id]/__tests__/route.test.ts` | 重写 |
| 4 | `src/app/api/v2/permissions/assign-role/__tests__/route.test.ts` | 重写 |
| 5 | `src/app/api/v2/permissions/remove-role/__tests__/route.test.ts` | 重写 |
| 6 | `src/app/api/v2/permissions/audit/export/__tests__/route.test.ts` | 重写 |
| 7 | `src/app/api/rca/knowledge/__tests__/route.test.ts` | 重写 |
| 8 | `src/app/api/rca/analyze/[incidentId]/__tests__/route.test.ts` | 重写 |
| 9 | `src/app/api/rca/propagation/[incidentId]/__tests__/route.test.ts` | 重写 |
| 10 | `src/app/api/issues/[number]/assignees/__tests__/route.test.ts` | 修补（导入路径 + 边界用例扩充） |
| 11 | `src/app/api/issues/[number]/labels/__tests__/route.test.ts` | 修补（导入路径 + `.repeat` 崩溃 + 边界用例扩充） |
| 12 | `src/app/api/issues/[number]/state/__tests__/route.test.ts` | 修补（导入路径 + 边界用例扩充） |

辅助文件：`src/app/api/issues/[number]/__tests__/helpers.ts`（R320-A 已建，本轮沿用未改内容）。

报告：`docs/reports/2026-12-24-R321-A-permissions-issues-a2a-rca-contract-tests-fix.md`（本文件）。
