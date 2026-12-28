# R333-A 报告 —— 审计器失效测试文件路径口径统一 + 生成器两道守卫

- **日期**：2026-12-26
- **执行者**：R333-A 子代理
- **任务书**：`DEV_TASKS_20261226_2013_R333.md` → `## 1. R333-A`
- **工作副本**：`/root/.openclaw/workspace`

---

## 0. 结论速览

| 项 | 修复前 | 修复后 |
| --- | --- | --- |
| `brokenTests[].file`（同级失效测试文件） | `route.test.ts`（**只有文件名，无法定位路由目录**） | `broken/route.test.ts`（**恒为相对路由根的路径**） |
| `brokenTests[].file`（`__tests__/` 内失效测试文件） | `__tests__/route.test.ts`（**缺目录层级，口径不一致**） | `a/__tests__/route.test.ts`（同一口径） |
| JSON `uncoveredReasons` 里「单纯没有测试文件」的路由 | 出现且值为 `null`（易被读成「有个空原因码」） | **不出现**（`undefined`） |
| `node --test scripts/audit-api-test-coverage.test.mjs` | **141 pass / 1 fail**（R332-B 红灯） | **147 pass / 0 fail**（原 142 条全绿 + 新增 5 条回归） |
| 生成器「静默丢弃人工条目」 | 只有逐条 ⚠️，**无汇总行** | 逐条 ⚠️ + **「本次丢弃 N 条人工条目」汇总行**，退出码仍 0 |
| 生成器 `$ref` 目标存在性校验 | **无**（人工删 `components.responses.X` 无人拦） | **有**（目标不存在 → 抛错，退出码非 0） |
| `docs/api/openapi.yaml` | 129 路径 / 226 方法 / header 4 段 / 嵌套重复键 903 | **138 路径 / 243 方法 / header 1 段 / 嵌套重复键 0** |

**JSON 输出字段名未变**：仅 `brokenTests[].file` 的**取值口径**由「文件名」改为「路由根相对路径」；
`brokenTests[].route`（相对仓库根的路由路径）、`brokenTests[].reason`、`brokenTests[].detail`
以及 `routes` / `uncovered` / `totals` 等既有结构**一字未动**。

---

## 1. 必修项 ① —— 失效测试文件路径口径不一致（核心缺陷）

### 1.1 根因

`hasContractTest()` 收集候选测试文件时用了**两套不同的「相对路径」基准**，最后又把
`c.file` 原样塞进 `broken[].file`：

```js
// scripts/audit-api-test-coverage.mjs（修复前）
// B. 同级 route*.test.ts
siblingFiles.push({ file: SIBLING_TEST_FILE, abs: sibling });   // ← 只有文件名
// A. 同级 __tests__/ 目录内
dirFiles.push({ file: `${TEST_DIR}/${f}`, abs: path.join(testDir, f) }); // ← 目录内相对路径
...
broken.push({ file: c.file, reason: r.reason, detail: r.detail });   // ← 口径原样透传
```

后果：
- 同级文件 → `route.test.ts`：JSON 消费方拿到后**无法判断它属于哪个路由目录**；
- `__tests__/` 内文件 → `__tests__/route.test.ts`：丢了路由目录层级，与同级口径不一致；
- 两种情形混在同一个数组里，**同一份契约里两套坐标系**。

R332 报告 §9.1 记录的 R332-B 红灯用例断言 `/broken\/route\.test\.ts$/` 就是被这个缺陷卡住的。

### 1.2 修法（`scripts/audit-api-test-coverage.mjs`）

新增「路由根」推导函数，把 `broken[].file` 统一换算成**相对路由根**的 POSIX 路径：

```js
/**
 * 推导「路由根（route root）」绝对路径 —— 失效测试文件路径口径的基准（R333-A）。
 * 优先级：
 *   1. 显式传入 `options.routeRootAbs`；
 *   2. 由 `options.root` + ROUTE_ROOTS 逐个匹配（取包含 routeDirAbs 的那个）；
 *   3. 兜底：向上找到最近一层名为 `api` 的目录（Next.js App Router 约定）。
 */
function resolveRouteRootAbs(routeDirAbs, options = {}) { ... }
```

```js
// 换算点：两种候选来源共用同一基准
const r = checker.check(c.abs);
if (!r.ok) {
  // R333-A：路径口径统一为「相对路由根」的路径（两种候选来源一致）
  const relToRouteRoot = routeRootAbs
    ? toPosix(path.relative(routeRootAbs, c.abs))
    : c.file;
  broken.push({ file: relToRouteRoot, reason: r.reason, detail: r.detail });
}
```

`audit()` 侧显式把路由根传进去（**两处路由根 `src/app/api` 与 `7zi-frontend/src/app/api` 各自独立换算**）：

```js
verdicts.set(
  f,
  hasContractTest(path.dirname(f), {
    liveness: true,
    root,
    checker,
    // R333-A：显式给出路由根，失效测试文件路径以此为基准
    routeRootAbs: abs,
  }),
);
```

附带修正：`formatJson()` 的 `uncoveredReasons` 原本会把「单纯没有测试文件」的路由
也写进去（值为 `null`），消费方容易误读成「有一个空原因码」。现改为**只保留确有原因码的条目**：

```js
uncoveredReasons: Object.fromEntries(
  [...(result.uncoveredReasons ?? new Map()).entries()].filter(
    ([, v]) => v !== null && v !== undefined,
  ),
),
```

文本输出小节标题同步说明口径：

```js
L.push(`失效测试文件明细（R321-B 活性校验，共 ${brokenAll.length} 个文件；文件路径相对路由根）：`);
```

### 1.3 修复前后实测（同一份临时样本仓库，含 `broken` 与 `miss` 两个路由）

```
BEFORE brokenTests: ["route.test.ts"]
BEFORE uncoveredReasons: [["backend/broken/route.ts","test-file-unloadable"],["backend/miss/route.ts",null]]

AFTER  brokenTests: ["broken/route.test.ts"]
AFTER  uncoveredReasons: [["backend/broken/route.ts","test-file-unloadable"],["backend/miss/route.ts",null]]
```

> 说明：`audit()` 返回的 `uncoveredReasons` 是 `Map`，其内部仍保留 `null` 值条目
> （供 `applyBaseline()` 的 `reasonOf()` 与 `formatHuman()` 的原因码标签使用，**既有语义不变**）；
> 「不出现 null 条目」只作用于 **JSON 输出层**（`formatJson()`），R332-B 断言的正是 JSON 层。

### 1.4 R332-B 红灯用例转绿（**未删、未放宽任何断言**）

`scripts/audit-api-test-coverage.test.mjs` 中原有那一条用例**逐字未动**：

```js
test('R332-B: 失效测试文件在 JSON 输出的 brokenTests / uncoveredReasons 中可定位', () => {
  const root = makeMixedRepo();
  try {
    const r = runCli(['--json', '--root', root], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.brokenTests.length, 1, 'broken 路由应有 1 个失效测试文件');
    assert.equal(j.brokenTests[0].reason, LIVENESS_REASONS.UNLOADABLE);
    assert.match(j.brokenTests[0].file, /broken\/route\.test\.ts$/);   // ← 原样保留
    assert.equal(j.uncoveredReasons['backend/broken/route.ts'], LIVENESS_REASONS.UNLOADABLE);
    assert.equal(j.uncoveredReasons['backend/miss/route.ts'], undefined);
    assert.equal(j.totals.uncovered, 2);
  } finally { rm(root); }
});
```

> 补充核对：`git diff scripts/audit-api-test-coverage.test.mjs` 显示该文件的改动**全部是新增**
> （253 行新增、0 行删除），既有 142 条用例一行未删、一行未改。

### 1.5 新增回归用例（5 条，只增不删）

| 用例 | 覆盖点 |
| --- | --- |
| `R333-A: hasContractTest —— 同级失效测试文件的 file 恒为相对路由根的路径` | 同级文件 → `broken/route.test.ts` |
| `R333-A: hasContractTest —— __tests__/ 内失效测试文件的 file 与同级文件口径一致` | 两种来源口径一致、路径不含路由根前缀、非绝对路径 |
| `R333-A: audit —— brokenTests[].file 为路由根相对路径，route 字段仍为仓库根相对路径` | `file` 变、`route` 不变 |
| `R333-A: --json 输出 —— uncoveredReasons 只含有原因码的路由` | JSON 层无 `null` 条目 |
| `R333-A: 文本输出的「失效测试文件明细」打印路由根相对路径` | 文本输出可定位 |

---

## 2. 必修项 ② —— 生成器「静默丢弃人工条目」升格为可见缺陷

### 2.1 根因

`scripts/generate-openapi-paths.mjs` 的对账环节里，人工条目若「路径无匹配」且
「按 source 文件反查也找不到」，就 `console.warn` 一句然后 `continue`：

```js
if (!disc) {
  // route 文件已不存在 → 整条丢弃（虚构端点不得留在契约里）
  console.warn(`⚠️  丢弃无对应 route 文件的路径: ${rawPath}`)
  continue          // ← 只留一行警告，没有任何汇总；CI 日志里很容易被淹没
}
```

**丢弃本身是对的**（虚构端点不得留在契约里），问题在于「**静默**」：CI 不红、契约里悄悄少了一条端点，
没人知道少了什么。

### 2.2 修法

1. 引入汇总表 `discardedEntries`（记录 `path` / `source` / `reason`）；
2. 丢弃时**除了原有 ⚠️ 警告**，把条目记进汇总表；
3. 生成结束（`--dry-run` 与写盘两条路径都覆盖）**必定打印一条汇总行**（N=0 也打印）：

```js
function printDiscardedSummary() {
  const n = discardedEntries.length
  if (n === 0) {
    console.log('ℹ️  本次丢弃 0 条人工条目（路径无匹配且 source 不存在）')
    return
  }
  console.log(`⚠️  本次丢弃 ${n} 条人工条目（路径无匹配且 source 不存在）：`)
  for (const d of discardedEntries) {
    console.log(`    · ${d.path} → ${d.source}（原因：${d.reason}）`)
  }
}
```

**退出码保持 0**（生成器职责单一；「有丢弃即失败」的严格模式由 R333-C 的 `--check` 承担，本任务不越界实现）。

### 2.3 实测

真实仓库（当前 0 条丢弃）：

```
$ node scripts/generate-openapi-paths.mjs
✅ 已写入 138 条路径到 docs/api/openapi.yaml
ℹ️  本次丢弃 0 条人工条目（路径无匹配且 source 不存在）
exit=0
```

注入一条「路径无匹配且 source 不存在」的人工条目（临时 fixture，不动真实仓）：

```
⚠️  丢弃无对应 route 文件的路径: /zzz/ghost/endpoint      ← stderr：原有逐条警告仍在
...
⚠️  本次丢弃 1 条人工条目（路径无匹配且 source 不存在）：  ← stdout：新增汇总行
    · /zzz/ghost/endpoint → src/app/api/zzz/ghost/route.ts（原因：no-route-file）
exit=0                                                     ← 退出码仍为 0
```

且被丢弃的端点**不得**出现在生成的 `paths` 里（已在测试中断言）。

---

## 3. 必修项 ③ —— OpenAPI `$ref` 目标存在性校验

### 3.1 根因

`components:` 段是**人工维护**的 head（生成器不重写它），而 `paths:` 段是脚本生成的。
人工把 `components.responses.NotFound` 删掉后，`paths` 里仍留着
`$ref: '#/components/responses/NotFound'` —— **悬空引用**，生成器不报错、CI 不红，
直到运行时才炸。（R332 报告 §9.3）

### 3.2 修法

`assertValidResponses()` 增加第三参 `componentResponses`（`components.responses` 的键集合），
遇到 `$ref` 时校验目标存在性：

```js
const COMPONENT_RESPONSES_REF_PREFIX = '#/components/responses/'

function assertResponseRefExists(where, code, ref, componentResponses) {
  if (typeof ref !== 'string') return
  if (!ref.startsWith(COMPONENT_RESPONSES_REF_PREFIX)) return
  const name = ref.slice(COMPONENT_RESPONSES_REF_PREFIX.length)
  if (!name) throw new Error(`${where}: responses.${code} 的 $ref "${ref}" 缺少目标名`)
  if (!componentResponses) return
  if (!componentResponses.has(name)) {
    throw new Error(
      `${where}: responses.${code} 引用了不存在的 components.responses.${name}（$ref: ${ref}）`,
    )
  }
}
```

`components.responses` 从**现有 yaml** 解析（head 是人工维护的，生成器不重写）：

```js
function readComponentResponseNames() {
  try {
    const raw = readFileSync(OPENAPI, 'utf8')
    const doc = yaml.load(raw)
    const responses = doc?.components?.responses
    if (!responses || typeof responses !== 'object') return null
    return new Set(Object.keys(responses))
  } catch {
    return null
  }
}
```

**校验时机在写盘之前**（`main()` 内 `buildPaths()` 之前先取集合），因此不存在的目标
会让生成**整体失败**（抛错 → 退出码非 0），不会写出半成品契约。

> 兼容性说明：若 `openapi.yaml` 缺失或解析失败，`readComponentResponseNames()` 返回 `null`，
> 此时**跳过**存在性校验（不阻断生成），保持脚本在「空仓 / 首次初始化」场景下可用。

### 3.3 实测

注入悬空 `$ref`：

```
$ node generate-openapi-paths.mjs --dry-run
Error: GET /a2a/queue: responses.418 引用了不存在的 components.responses.GhostMissing（$ref: #/components/responses/GhostMissing）
    at assertResponseRefExists (.../generate-openapi-paths.mjs:125:11)
    at assertValidResponses (.../generate-openapi-paths.mjs:81:7)
    at buildPaths (.../generate-openapi-paths.mjs:1938:7)
    at main (.../generate-openapi-paths.mjs:1952:17)
realexit=1
```

把 `components.responses` 删到只剩 `BadRequest` / `Unauthorized`：

```
realexit=1   （同样抛错：引用了不存在的 components.responses.*）
```

组件齐全时正常生成（exit 0）。

---

## 4. `docs/api/openapi.yaml` 的处理

**只由 `node scripts/generate-openapi-paths.mjs` 生成，无任何手工编辑。**

- 路径数 **138**（未变）、方法数 **243**（未变）、header 注释段 **1** 段（未变）;
- 与 HEAD 版本的差异**全部**是工作副本中其他在制品（`src/app/api/**` 的新增路由）带来的，
  与本次改动**无关**：

```
old paths 129 → new paths 138
added : /notifications, /notifications/bulk, /notifications/{id},
        /projects/{id}, /user/profile, /v1/feedback,
        /v1/tenants/{id}, /v1/tenants/{id}/quota, /v1/tenants/{id}/stats
removed: （空）
components / info / tags 三段：**逐字相等**（JSON 序列化比对）
```

**本次生成器改动对产物「零影响」的证明**：把本次改动**回退**成一个临时脚本副本，
与当前脚本分别 `--dry-run`，两者输出**字节级一致**：

```
$ diff /tmp/old_out.txt /tmp/new_out.txt && echo "IDENTICAL paths output"
IDENTICAL paths output
3174070deb2826aa4d3dedc94ce2c977  /tmp/old_out.txt
3174070deb2826aa4d3dedc94ce2c977  /tmp/new_out.txt
```

幂等性（连跑两次，md5 不变）：

```
$ md5sum docs/api/openapi.yaml && node scripts/generate-openapi-paths.mjs && md5sum docs/api/openapi.yaml && node scripts/generate-openapi-paths.mjs && md5sum docs/api/openapi.yaml
617ba61c4864071e41daca86762de238  docs/api/openapi.yaml
✅ 已写入 138 条路径到 docs/api/openapi.yaml
ℹ️  本次丢弃 0 条人工条目（路径无匹配且 source 不存在）
617ba61c4864071e41daca86762de238  docs/api/openapi.yaml
✅ 已写入 138 条路径到 docs/api/openapi.yaml
ℹ️  本次丢弃 0 条人工条目（路径无匹配且 source 不存在）
617ba61c4864071e41daca86762de238  docs/api/openapi.yaml

$ grep -c "本段由 scripts/generate-openapi-paths.mjs" docs/api/openapi.yaml
1
```

---

## 5. 验收命令真实输出

### ① `node --test scripts/audit-api-test-coverage.test.mjs` → 147 pass / 0 fail

```
1..147
# tests 147
# suites 0
# pass 147
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 38087.208009
```

（修复前为 **141 pass / 1 fail**，红灯即 R332-B 那条；修复后原 142 条**全绿**，
另加 5 条 R333-A 回归用例。）

### ② `node --test scripts/generate-openapi-paths.test.mjs`（本次新建）→ 5 pass / 0 fail

```
1..5
# tests 5
# suites 0
# pass 5
# fail 0
```

### ③ 生成器连跑两次 → 退出 0，header 注释段 == 1

见 §4 幂等性实测（md5 三次一致、`grep -c` == 1、两次 exit 0）。

### ④ `node scripts/openapi-sync.mjs --strict` → 退出 0，路径 138/138、方法 243/243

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

### ⑤ `node scripts/openapi-lint.mjs --strict` → error 0 / warning 0（含 R7 `$ref` 目标存在性）

```
扫描：138 个路径 / 243 个操作 / 1237 个响应定义
✅ R1 … [error 0 / warning 0]
✅ R2 … [error 0 / warning 0]
✅ R3 … [error 0 / warning 0]
✅ R4 … [error 0 / warning 0]
✅ R5 … [error 0 / warning 0]
✅ R6 … [error 0 / warning 0]
✅ R7 — paths 中出现的所有 $ref 目标必须在 components 中真实存在  [error 0 / warning 0]
✅ 无违规。
结论：error 0 / warning 0
lint exit=0
```

### ⑥ `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` → 退出 0（196 路由 100%）

```
总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 138，零测试 0
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
基线豁免（R320-C）：基线 …/api-test-coverage-baseline.txt（0 条）｜豁免 0 条存量零测试路由｜基线外新增零测试 0 条
  覆盖率口径：全量 100.0%（阈值门禁按此判定）｜豁免后参考 100.0%（仅供参考，不参与门禁）
OK：所有 API 路由均具备契约测试。
exit=0
```

### ⑦ `npx tsc -p tsconfig.json --noEmit` → 0 error

```
tsc exit=0
```

### ⑧ `node --check` 新增测试文件语法合法

```
$ node --check scripts/generate-openapi-paths.test.mjs && node --check scripts/audit-api-test-coverage.test.mjs
（无输出 = 语法合法）
```

---

## 6. 改动文件清单

| 文件 | 改动 | 说明 |
| --- | --- | --- |
| `scripts/audit-api-test-coverage.mjs` | 修改 | 新增 `resolveRouteRootAbs()`；`broken[].file` 口径统一为路由根相对路径；`audit()` 显式传 `routeRootAbs`；`formatJson()` 的 `uncoveredReasons` 过滤 `null`；文本小节标题补口径说明 |
| `scripts/audit-api-test-coverage.test.mjs` | **仅新增**（+253 / -0） | 5 条 R333-A 回归用例；既有 142 条一字未动 |
| `scripts/generate-openapi-paths.mjs` | 修改 | 新增 `assertResponseRefExists()` + `readComponentResponseNames()`；`assertValidResponses()` 支持 `$ref` 目标校验；新增 `discardedEntries` 汇总表与 `printDiscardedSummary()` |
| `scripts/generate-openapi-paths.test.mjs` | **新建** | 5 条用例：丢弃汇总行（0 条 / 1 条）、悬空 `$ref` 抛错、`components.responses` 缺目标抛错、正常生成 |
| `docs/api/openapi.yaml` | 重新生成（脚本产物） | 138 路径 / 243 方法 / header 1 段；与 HEAD 的差异全部来自工作副本其他在制品 |
| `docs/reports/2026-12-26-R333-A-audit-broken-path-and-generator-guard.md` | 新建 | 本报告 |

**未触碰**（遵守约束）：`scripts/openapi-lint.mjs`、`scripts/openapi-sync.mjs`、
`src/**`、`7zi-frontend/**`、`.github/**`、`docs/INDEX.md`、`CHANGELOG.md`。
**未执行任何 git 写操作**（无 add / commit / push / reset / checkout / clean / stash）。

---

## 7. 遗留风险与边界

1. **`uncoveredReasons` 的 JSON 层语义变化**：JSON 输出里「单纯没有测试文件」的路由**不再出现**
   （原先值为 `null`）。仓内除测试外无其它消费方（已 grep 确认），但**外部**若有脚本按
   `'key' in uncoveredReasons` 判断，会受影响。`audit()` 返回的 `Map` 内部语义未变。
2. **路由根推导的兜底启发式**：`resolveRouteRootAbs()` 在既无 `routeRootAbs` 也无 `root` 时，
   向上找最近一层名为 `api` 的目录；若仓内出现非 App Router 约定的布局可能推错。
   仓内两处路由根均由 `audit()` 显式传入，兜底路径只在单元测试直接调用 `hasContractTest()` 时生效。
3. **`$ref` 校验范围**：本次只校验 `#/components/responses/*`（任务书指定的范围）。
   `#/components/schemas/*`、`#/components/parameters/*` 的存在性由 `scripts/openapi-lint.mjs` 的
   **R7 规则**覆盖（实测 error 0），本任务不越界改 lint。
4. **`components.responses` 解析失败时跳过校验**：首次初始化（`openapi.yaml` 尚不存在）时
   `readComponentResponseNames()` 返回 `null` → 跳过 `$ref` 存在性校验。这是刻意的
   「不阻断首次生成」取舍，代价是**首跑无 `$ref` 保护**（第二次起生效）。
5. **生成器仍是「有丢弃即 exit 0」**：本任务按约束保持退出码 0；
   「有丢弃即失败」需 R333-C 的 `--check` 严格模式落地。
6. **并行工作树**：`docs/api/openapi.yaml` 同时被 R332-C 的 lint 流程读取；本次重新生成的产物
   已通过 `openapi-lint.mjs --strict`（error 0 / warning 0）与 `openapi-sync.mjs --strict`（exit 0）。
7. **已知无关红灯**：`node --test scripts/openapi-lint.test.mjs scripts/openapi-sync.test.mjs`
   当前 **4 条失败**（`RULES 常量覆盖 R1–R6` / `summarize 对 R1–R6` 等），根因是
   R332-C 在制品把 lint 规则集扩到 R7 而其测试期望仍写 R1–R6 —— 属 R332-C/R333-C 地盘，
   **与本次改动无关**（本次未改 `scripts/openapi-lint.mjs` 及其测试）。
