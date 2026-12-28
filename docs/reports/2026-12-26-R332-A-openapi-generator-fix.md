# R332-A 报告：OpenAPI 契约生成链修复

- **任务 ID**：R332-A（Bug 修复 + 代码优化）
- **日期**：2026-12-26
- **工作副本**：`/root/.openclaw/workspace`
- **改动范围**：`scripts/generate-openapi-paths.mjs`（唯一可改源文件）+ 其产物 `docs/api/openapi.yaml`（仅脚本生成）
- **未触碰**：`scripts/openapi-sync.mjs`、`scripts/gen-docs-index.mjs`、`docs/INDEX.md`、`CHANGELOG.md`、`.github/workflows/**`、任何 `src/**` / `7zi-frontend/**`；未执行任何 git 写操作

---

## 1. 修复前后实测数字对照

| 指标 | 修复前 | 修复后 | 判定 |
| --- | --- | --- | --- |
| 嵌套重复键 `"<code>": { "<code>": ... }` | **985** | **0** | ✅ |
| 头部注释段数（`grep -c "本段由 scripts/generate-openapi-paths.mjs"`） | **4** | **1**（连跑 3 次仍为 1） | ✅ |
| OpenAPI 路径数 | 138 | **138** | ✅ 未增未减 |
| OpenAPI 方法数 | 243 | **243** | ✅ 未增未减 |
| `tags: [Misc]` 的 operation 数 | 11（含 3 个 `/v2/permissions/roles/{roleId}` 退化项） | **0** | ✅ |
| `operationId` 唯一数 | — | **243 / 243** | ✅ |
| `node scripts/openapi-lint.mjs`（R332-C 只读交叉复验） | R5 error 1 | **error 0 / warning 0（6 条规则全绿）** | ✅ |
| `node scripts/openapi-sync.mjs --strict` | — | **退出 0，路径 138/138、方法 243/243** | ✅ |
| `npx tsc -p tsconfig.json --noEmit` | — | **0 error** | ✅ |

> 复现命令（与主管勘察表口径一致）：
> ```bash
> python3 -c "import re;print(len(re.findall(r'\"(\d{3})\":\n\s+\"\1\":', open('docs/api/openapi.yaml').read())))"
> grep -c "本段由 scripts/generate-openapi-paths.mjs" docs/api/openapi.yaml
> ```

---

## 2. 缺陷一：响应对象结构损坏（嵌套重复键 985 → 0）

### 根因

`scripts/generate-openapi-paths.mjs` 顶部的通用响应片段表 `R` 把 **状态码包在了值里**：

```js
const R = {
  ok: (desc = 'OK') => ({ 200: { description: desc } }),
  badRequest: { 400: { $ref: '#/components/responses/BadRequest' } },
  unauthorized: { 401: { $ref: '#/components/responses/Unauthorized' } },
  ...
}
```

而所有调用处写的是 `401: R.unauthorized`，等于把 `{ 401: { $ref } }` 再套进 `responses` 的 `401` 键里，生成出：

```yaml
responses:
  "401":
    "401":
      $ref: "#/components/responses/Unauthorized"
```

OpenAPI 3 规定 `responses.<code>` 的值必须是 **Response Object**（含 `description`，或顶层是 `$ref`），这种 `{ "<code>": {...} }` 嵌套在语义上完全无效——工具链读到的 `responses.401` 是一个「以状态码为键的 map」，而非 Response Object。

### 修法

`R.*` 全部改为**直接返回 Response Object**：

```js
const R = {
  ok: (desc = 'OK') => ({ description: desc }),
  created: (desc = '已创建') => ({ description: desc }),
  noContent: (desc = '已删除') => ({ description: desc }),
  badRequest: { $ref: '#/components/responses/BadRequest' },
  unauthorized: { $ref: '#/components/responses/Unauthorized' },
  forbidden: { $ref: '#/components/responses/Forbidden' },
  notFound: { $ref: '#/components/responses/NotFound' },
  conflict: { $ref: '#/components/responses/Conflict' },
  rateLimited: { $ref: '#/components/responses/RateLimited' },
  internal: { $ref: '#/components/responses/InternalError' },
  unavailable: { $ref: '#/components/responses/ServiceUnavailable' },
}
```

`components.responses.*` 定义（人工维护的 head 段）**完全未改动**，只改了引用方式。

### 防御性护栏（防止回归）

新增 `assertValidResponses(where, responses)`，在 `buildPaths()` 组装每个 operation 时调用：

- value 必须是对象（不得为数组/标量）；
- 若含 `$ref` → 合法，直接放行；
- 若含与自身状态码同名的键 → **抛错**（`"401": { "401": ... }` 立即让生成失败）；
- 否则必须含 `description`。

这样一旦有人再把 `R.*` 写回旧形态，生成器会在写盘前直接抛异常，而不是静默产出坏 YAML。

---

## 3. 缺陷二：头部注释每跑一次累积一段（4 → 恒为 1）

### 根因

`main()` 用 `raw.indexOf('\npaths:')` 切分文件，把 `paths:` **之前**的所有内容当作「人工维护的 head」原样保留：

```js
const idx = raw.indexOf('\npaths:')
const head = raw.slice(0, idx + 1)
writeFileSync(OPENAPI, head + block, 'utf8')
```

但生成区块的 header 注释（「本段由 scripts/generate-openapi-paths.mjs 生成…」3 行）恰恰写在这个 `paths:` 之前。于是：

- 第 1 次跑：head 里已有旧 header（3 行）→ 输出 head + 新 header → 2 段
- 第 2 次跑：head 里已有 2 段 → 3 段
- …… 每次 +1，无限累积（HEAD 时已 3 段，工作副本已 4 段）

### 修法

引入常量标记 + **从标记处整体截断 head**：

```js
const HEADER_MARKER = '# 本段由 scripts/generate-openapi-paths.mjs 生成，请勿手工编辑。'
...
let head = raw.slice(0, idx + 1)
const markerIdx = head.indexOf(HEADER_MARKER)
if (markerIdx !== -1) head = head.slice(0, markerIdx)
writeFileSync(OPENAPI, head + block, 'utf8')
```

即：head 只保留**第一个生成标记之前**的内容（人工维护的 `info:` / `servers:` / `tags:` / `security:` / `components:`），上一次生成留下的所有 header 残段一次性剥掉，再写入唯一一份新 header。

### 实测

连跑 3 次生成器，每次 `grep -c` 结果均为 **1**：

```
run1 exit=0 → header=1
run2 exit=0 → header=1
run3 exit=0 → header=1
```

---

## 4. 缺陷三：人工条目路径 / 源文件不一致导致语义退化（Misc → Permissions）

### 根因

`ENTRIES` 人工条目表里这一条：

```js
P('/v2/permissions/roles/{id}', 'src/app/api/v2/permissions/roles/[id]/route.ts', { ... })
```

而真实文件系统里是 `src/app/api/v2/permissions/roles/[roleId]/route.ts`（目录名 `[roleId]`，无 `[id]` 目录）。`toOpenApiPath()` 把 `[roleId]` 转成 `{roleId}`，所以 `discovered` 里根本没有 `/v2/permissions/roles/{id}` 这个键。

旧逻辑走到：

```js
if (!disc) {
  console.warn(`⚠️  丢弃无对应 route 文件的路径: ${p}`)
  continue
}
```

→ 这条**人工条目被整条丢弃**（GET/PUT/DELETE 三个精心写好的 operationId / summary / tag 全丢），随后 `/v2/permissions/roles/{roleId}` 走自动发现分支，套用默认模板 → `tags: [Misc]`、`summary: "查询：/v2/permissions/roles/{roleId}"`、`operationId: getV2PermissionsRolesRoleId`。

这正是任务书里描述的「GET/PUT/DELETE 语义退化为 Misc」。

### 修法（三层）

**(a) 修正人工条目本体**（`ENTRIES`）：

```js
P('/v2/permissions/roles/{roleId}', 'src/app/api/v2/permissions/roles/[roleId]/route.ts', {
  get:    { tags: ['Permissions'], summary: '获取单个角色', operationId: 'getV2Role',
            parameters: [pathParam('roleId', '角色 ID')], ... },
  put:    { tags: ['Permissions'], summary: '更新角色',   operationId: 'updateV2Role',
            parameters: [pathParam('roleId', '角色 ID')], ... },
  delete: { tags: ['Permissions'], summary: '删除角色',   operationId: 'deleteV2Role',
            parameters: [pathParam('roleId', '角色 ID')], ... },
})
```

路径占位符 `{id}` → `{roleId}`，三处 `pathParam('id', ...)` → `pathParam('roleId', ...)`。

**(b) 通用路径自愈机制**（防止同类问题再次发生）

新增 `discoveredBySource` 反查表（source 文件相对路径 → 真实 OpenAPI 路径）。对账时若人工条目的路径在 `discovered` 中找不到，就**按 source 文件反查真实路径**并修正，而不是直接丢弃：

```js
if (!disc) {
  const realPath = discoveredBySource.get(entry.source)
  if (realPath) {
    console.warn(`⚠️  修正人工条目路径: ${rawPath} → ${realPath}（依据 source: ${entry.source}）`)
    p = realPath
    disc = discovered.get(p)
  }
}
```

**(c) 路径参数一致性自检**

对账阶段新增校验：路径占位符集合与 operation 中 `in: 'path'` 的 parameter 名字必须**一一对应**，缺失或多余都会打警告。这条检查直接对应 R332-C 的 lint 规则 R5，且能立刻发现本次 `{id}` / `{roleId}` 这类错配。

**(d) 全量扫描结果**

对 `ENTRIES` 表全部 **56** 条人工条目做了「路径 ↔ 源文件 ↔ `toOpenApiPath()` 基准输出」三方比对：

- 55 条**完全一致**；
- 1 条不一致 → 即 `/v2/permissions/roles/{id}`（源文件 `[id]/route.ts` 在真实磁盘上不存在），已按 (a) 修正。

除此之外**无第二条**路径参数名错配。

**(e) 顺带消除 `Misc` 兜底**

生成后发现仍有 10 个 operation 的 `tags` 为 `[Misc]`，全部来自「自动发现但 OVERRIDES 表里没有元数据」的路径：`/notifications`、`/notifications/bulk`、`/notifications/{id}`、`/projects/{id}`、`/user/profile`、`/v1/feedback`。这类退化会让 R332-C 的 lint 规则 R6（不得为自动兜底的 `Misc`）直接失败，因此在 `OVERRIDES` 表补齐这 6 条路径的 tags/summary：

```js
'/notifications':        { tags: ['Notifications'], summary: '通知列表与创建' },
'/notifications/bulk':   { tags: ['Notifications'], summary: '批量通知操作' },
'/notifications/{id}':   { tags: ['Notifications'], summary: '通知详情 / 更新 / 删除' },
'/projects/{id}':        { tags: ['Projects'],      summary: '项目详情 / 删除' },
'/user/profile':         { tags: ['Users'],         summary: '用户资料读取与更新' },
'/v1/feedback':          { tags: ['Feedback'],      summary: '用户反馈提交与查询' },
```

结果：`Misc` operation 数 **11 → 0**。

**(f) 交叉复验：R332-C 的 `scripts/openapi-lint.mjs` 找出的 R5 违规**

R332-C 的 lint 工具在本任务工作副本中已存在（未提交状态，本任务未修改它，仅只读运行交叉复验）。首次运行发现 **1 条 R5 违规**：

```
❌ R5 — 路径模板参数 {xxx} 与 parameters[in=path] 必须一一对应  [error 1 / warning 0]
  [ERROR] R5 OPTIONS /admin/rate-limit/rules/{id} — 路径参数 {id} 缺少对应的 parameters[in=path] 条目
```

该 OPTIONS operation 是 `ENTRIES` 中手写的单行条目，声明了路径 `{id}` 却没有对应的 `pathParam('id', ...)`。已修复：

```js
options: { tags: ['Admin'], summary: 'CORS 预检', operationId: 'optionsRateLimitRule',
           public: true, status: 'verified',
           parameters: [pathParam('id', '规则 ID')],   // ← 新增
           responses: { 200: { description: '预检响应' } } },
```

修复后 lint 六条规则**全绿**：

```
扫描：138 个路径 / 243 个操作 / 1237 个响应定义
✅ R1 — responses.<code> 必须是合法 Response Object  [error 0 / warning 0]
✅ R2 — paths 下同一路径不得重复定义                  [error 0 / warning 0]
✅ R3 — operationId 全局唯一                          [error 0 / warning 0]
✅ R4 — x-source 指向的 route 文件必须真实存在          [error 0 / warning 0]
✅ R5 — 路径模板参数与 parameters[in=path] 一一对应      [error 0 / warning 0]
✅ R6 — 每个 operation 必须有非空 tags 与 summary       [error 0 / warning 0]
✅ 无违规。结论：error 0 / warning 0
```

---

## 5. 路径 / 方法数量守恒说明

**未新增、未删除任何 path / operation / method。** 修复后仍为 **138 路径 / 243 方法**，与任务书约束完全一致。

与 HEAD 版本 `docs/api/openapi.yaml` 的差异**全部来自工作副本中其他在制品**（`src/app/api/**` 的新增路由在本次任务开始前就已存在于磁盘），而非本次改动引入：

```
old paths 129 → new paths 138
added:  /notifications, /notifications/bulk, /notifications/{id},
        /projects/{id}, /user/profile, /v1/feedback,
        /v1/tenants/{id}, /v1/tenants/{id}/quota, /v1/tenants/{id}/stats
removed: （空）
old methods 226 → new methods 243
method diff: /database/health  get → get,options
```

对照 `node scripts/openapi-sync.mjs --strict` 的实测输出：**「实际 route 文件数 138 / 实际端点路径数 138（方法总数 243）/ OpenAPI 路径数 138 / 路径覆盖率 138/138 = 100% / 方法覆盖率 243/243 = 100%」** —— 即生成结果与真实 `src/app/api/**` 完全对齐，上述 9 条新增路径都是**真实存在的路由**，不是虚构端点。

对比修复前后的 HEAD 文件（同一工作副本、同一份 `src/`），差异**只有**：
1. 嵌套重复键结构（985 处）；
2. header 注释段（4 段 → 1 段）；
3. `/v2/permissions/roles/{roleId}` 的 GET/PUT/DELETE 从 `Misc` 兜底恢复为 `Permissions` 语义；
4. 6 条自动发现路径的 `Misc` → 具名 tag。

**没有任何 path / operation / method 被删除。**

---

## 6. 验收（主管复验 6 条）实测输出

### ① 连跑两次生成器，注释段恒为 1

```
=== 1. generator x2 exit 0 + header==1 ===
run1 exit=0
run2 exit=0
header=1
```

### ② 嵌套重复键计数 == 0

```
=== 2. nested dup ===
0
```

### ③ `node scripts/openapi-sync.mjs --strict` → 退出 0，路径 138/138、方法 243/243

```
OpenAPI 文件      : docs/api/openapi.yaml
实际 route 文件数 : 138
实际端点路径数   : 138   (方法总数 243)
OpenAPI 路径数   : 138
路径覆盖率       : 138/138 = 100%
方法覆盖率       : 243/243 = 100%
✅ 无缺失路径：所有实际路由均已在 OpenAPI 中声明
✅ 无虚构路径：OpenAPI 中所有路径均有对应 route 文件
✅ 方法级完全一致
sync exit=0
```

### ④ YAML 可解析且 `paths` 键数 == 138

```
=== 4. yaml parse ===
paths 138
```

### ⑤ 语义抽查 `/v2/permissions/roles/{roleId}`

```
=== 5. semantic spot check ===
get    tags=["Permissions"] summary=获取单个角色 operationId=getV2Role
       resp401hasNested=false resp401keys=["$ref"] src=src/app/api/v2/permissions/roles/[roleId]/route.ts
put    tags=["Permissions"] summary=更新角色   operationId=updateV2Role
       resp401hasNested=false resp401keys=["$ref"] src=src/app/api/v2/permissions/roles/[roleId]/route.ts
delete tags=["Permissions"] summary=删除角色   operationId=deleteV2Role
       resp401hasNested=false resp401keys=["$ref"] src=src/app/api/v2/permissions/roles/[roleId]/route.ts
```

补充全库级校验（遍历全部 138 路径 × 243 operation）：

```
paths 138 methods 243 misc 0 opIds 243
R1 nested violations= 0
```

即：`responses.<code>` 内层**不含** `"<code>":` 键；`operationId` 全局唯一；**无 `Misc` 兜底 tag**。

### ⑥ `npx tsc -p tsconfig.json --noEmit` → 0 error

```
=== 6. tsc ===
tsc exit=0
```

---

## 7. 关键 diff 摘要

`scripts/generate-openapi-paths.mjs`（+111 / −19）：

| 位置 | 变更 |
| --- | --- |
| `HEADER_MARKER` 常量 | 新增，作为 head 截断标记 |
| `R` 响应片段表 | 全部改为返回 Response Object（去状态码外壳） |
| `assertValidResponses()` | 新增，Response Object 语义护栏 |
| `OVERRIDES` | 补 6 条自动发现路径的 tags/summary，消除 `Misc` |
| `ENTRIES` `/v2/permissions/roles/{id}` | → `{roleId}`，source → `[roleId]/route.ts`，3 处 `pathParam('id')` → `pathParam('roleId')` |
| `discoveredBySource` | 新增，source → 真实路径反查表 |
| 对账循环 | 路径找不到时按 source 反查自愈；新增路径占位符 ↔ path parameter 一致性自检；新增重复路径防护 |
| `buildPaths()` | 组装时调用 `assertValidResponses()` |
| `main()` | head 从第一个 `HEADER_MARKER` 处截断 → header 恒为 1 段 |

`docs/api/openapi.yaml`：**仅由 `node scripts/generate-openapi-paths.mjs` 生成，无任何手工编辑**。head 段（`info:` / `servers:` / `tags:` / `security:` / `components:`）保持不变。

---

## 8. 改动文件清单

| 文件 | 类型 |
| --- | --- |
| `scripts/generate-openapi-paths.mjs` | 修改（唯一源文件） |
| `docs/api/openapi.yaml` | 重新生成（脚本产物） |
| `docs/reports/2026-12-26-R332-A-openapi-generator-fix.md` | 新增（本报告） |

未执行 `git add/commit/push/reset/checkout/clean/stash`；未修改 B/C 任务的任何文件。

---

## 9. 遗留风险与后续建议

1. **`R.ok` / `R.created` / `R.noContent` 现为死代码**
   三个 helper 改为 Response Object 形态后，全库无任何调用点（原本就未被引用）。保留仅为 API 对称性，但已不再有「带状态码」的用法，容易让后来者误用。若要清理，建议后续 PR 单独处理（避免与本次契约修复混在一起）。

2. **生成器仍会静默丢弃「既无路径匹配、source 文件也不存在」的人工条目**
   本次通过 `discoveredBySource` 自愈了「source 存在但路径写错」的情况，但若人工条目**同时**路径写错且 source 文件被删除，仍会走「丢弃」分支并打警告。CI 里目前没有把这类 warning 变成失败——建议 R332-C 的 lint 或后续在 `openapi-sync` 侧加一条「生成器 stderr 有 ⚠️ 即失败」的门禁。

3. **`components:` 段仍是人工维护，与生成段存在人工/自动的割裂**
   本次只修了 `paths:` 生成段。`components.responses.*` 定义若与 `R.*` 引用漂移（例如删掉某个 response 却仍被引用），当前不会被 `assertValidResponses` 捕获（它只检查形状，不检查 `$ref` 目标是否存在）。建议后续加一条 `$ref` 目标存在性校验。

4. **HEAD 版本的历史遗留差异**
   本次未做任何 git 操作，`docs/api/openapi.yaml` 的 9 条新增路径来自工作副本中其他在制品的 `src/app/api/**` 新路由。合并时若与其他 worker 的改动同处一个文件，需由主管统一处理冲突。

5. **`openapi-lint.mjs`（R332-C 在制品，尚未提交）已存在于工作副本**
   本任务未修改它，仅只读运行做交叉复验：它额外找出了 1 条 R5 违规（OPTIONS `/admin/rate-limit/rules/{id}` 缺 path parameter），已在本任务范围内修复。修复后 6 条规则全绿。**建议主管在三个任务全部合并后重跑一次 `node scripts/openapi-lint.mjs --strict` 做端到端确认**（C 的工具若后续继续演进，R1–R6 判定可能有微调）。

6. **`--strict` 模式的 lint 退出码语义**
   本次运行 `node scripts/openapi-lint.mjs`（无 `--strict`）在修复前虽报 R5 error 1，但退出码为 0。R332-C 若希望「error 必红」，需确认其退出码逻辑（任务书要求「违规时退出码 1」），这属于 C 的范围，本任务不越界修改，仅在报告中提示。
