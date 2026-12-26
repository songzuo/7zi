# R328-B 报告 —— 前后端 `readJsonBody` helper 测试补齐 + 跨栈一致性测试

> 执行时间：2026-12-26 00:22 – 00:36 (Asia/Shanghai)
> 执行者：开发子代理（测试编写）
> 工作副本：`/root/.openclaw/workspace`
> 任务书：`DV_TASK_20261226_0013_R328_B.md`

---

## 0. 一句话结论

前端 `readJsonBody` 测试从 **8 例补齐到 38 例**（与后端 30 例逐分支对齐），
新增后端侧跨栈一致性测试文件 **33 例**（含 **27 组输入**的行为等价断言 + 3 例源码文本等价断言 + 3 例聚合/常量断言），
后端 `src/lib/api/__tests__` 目录总数从 1427 例升至 **1460 例**（24 个测试文件全绿）。
任务书第 3 节 6 条验收**全部通过**（第 5 条需加 `--no-error-on-unmatched-pattern`，见 §4.5 说明）。
**两份 helper 实现本体一字未改。**

---

## 1. 交付物

| 文件 | 动作 | 用例数变化 |
| --- | --- | --- |
| `7zi-frontend/src/app/api/_lib/__tests__/read-json-body.test.ts` | 原地扩充（新增 294 行） | 8 → **38**（+30） |
| `src/lib/api/__tests__/read-json-body-parity.test.ts` | 新建 | 0 → **33** |
| `docs/reports/2026-12-26-R328-B-readjsonbody-test-parity.md` | 新建（本报告） | — |

**新增用例数合计：63 例**（前端 +30，后端一致性 +33）。

### 1.1 既有用例零删除核验

用 Python 逐块比对「原始前端文件」与「扩充后前端文件」，确认原 8 个 `it(...)` 块**逐字保留**（断言未改、文本未改）：

```
orig it blocks: 8
OK   it('正常对象 body 应返回 ok', async () => {
OK   it('非法 JSON 应返回 invalid-json', async () => {
OK   it('空 body 应返回 invalid-json', async () => {
OK   it('null body 应返回 invalid-body', async () => {
OK   it('数组 body 应返回 invalid-body', async () => {
OK   it('标量 body 应返回 invalid-body', async () => {
OK   it('allowArray 时数组 body 应返回 ok', async () => {
OK   it('allowEmpty 时空 body 应返回默认值', async () => {
```

后端 `src/lib/api/__tests__/read-json-body.test.ts` **完全未改**（`git diff` 为空，仍 30 例）。
审计器自测 133 例未动。

---

## 2. 前端测试补齐明细（8 → 38）

分组命名与后端 R324-A 保持可对照：

| 分组 | 后端例数 | 前端原 | 前端现 |
| --- | --- | --- | --- |
| 正常路径 | 3 | — | 3 |
| 非法 JSON | 4 | — | 4 |
| 合法 JSON 但不是对象 | 5 | — | 5 |
| allowArray | 3 | — | 3 |
| allowEmpty | 4 | — | 4 |
| 仅实现 json() 的 mock 请求对象 | 5 | — | 5 |
| text() 抛错 | 2 | — | 2 |
| 常量与类型 | 4 | — | 4 |
| **R323-C 原有 describe 块** | — | 8 | 8 |
| **合计** | 30 | 8 | **38** |

### 2.1 任务书 2.1「特别必须覆盖」逐条落点

| 要求 | 落点（前端新增） | 精确断言 |
| --- | --- | --- |
| 仅实现 `json()` 无 `text()`：`json()` 抛错 → `invalid-json` | 仅实现 json() 的 mock 请求对象 / json() 抛错 | `toEqual({ ok: false, reason: 'invalid-json' })` |
| 同上：返回数组 → `invalid-body` | 仅实现 json() 的 mock 请求对象 / json() 返回数组 | `toEqual({ ok: false, reason: 'invalid-body' })` |
| 同上：返回数组 + `allowArray` → ok | 仅实现 json() 的 mock 请求对象 / json() 返回数组 + allowArray:true | `result.ok` `toBe(true)` + `data` `toEqual([1, 2])` |
| `text()` 抛错 → `invalid-json` | text() 抛错 / text() 抛错 → invalid-json | `toEqual({ ok: false, reason: 'invalid-json' })` |
| `text()` 抛错 + `allowEmpty:true` → **仍** `invalid-json` | text() 抛错 / text() 抛错 + allowEmpty:true → 仍为 invalid-json | `toEqual({ ok: false, reason: 'invalid-json' })` |
| `allowEmpty` 不影响语法非法 body | allowEmpty / allowEmpty 不影响语法非法的 body（仍为 invalid-json） | `toEqual({ ok: false, reason: 'invalid-json' })` |
| `allowArray` 不影响 null / 标量 | allowArray / allowArray 不影响 null / 标量（仍为 invalid-body） | `toEqual({ ok: false, reason: 'invalid-body' })` ×2 |
| 常量 `INVALID_JSON_MESSAGE` / `INVALID_BODY_MESSAGE` 文案稳定 | 常量与类型 / 导出的错误文案常量稳定 | `toBe('Invalid JSON body')` / `toBe('Invalid request body')` |
| 真实 `Request` 端到端（非法 JSON → invalid-json） | 常量与类型 / 真实 Request 对象（body 为非法 JSON） | `toEqual({ ok: false, reason: 'invalid-json' })` |
| 真实 `Request` 端到端（正常 JSON → ok） | 常量与类型 / 真实 Request 对象（body 为正常 JSON） | `result.ok` `toBe(true)` + `data` `toEqual({ a: 1 })` |

额外补齐的后端分支（前端此前完全无覆盖）：
- 仅实现 `json()` 返回对象 → ok；返回 `null` → `invalid-body`
- 截断 JSON（`{"a":`）→ `invalid-json`
- 空白 body（`   \n\t  `）→ `invalid-json`
- 空白 body + `allowEmpty:true` → ok
- `allowEmpty` + `emptyValue` 默认值透传
- `allowArray` + 空数组 `[]` → ok
- 数字 / 字符串 / 布尔标量 → `invalid-body`
- 类型窄化契约（`ReadJsonBodyResult` 联合类型）

---

## 3. 跨栈一致性测试（新建文件）

文件：`src/lib/api/__tests__/read-json-body-parity.test.ts`（33 例）

### 3.1 采用的方案：**行为等价 + 文本等价（两者都做）**，未采用替代退路

**为什么能用「行为等价」**：任务书 2.2 给的首选方案是「直接从 `7zi-frontend/...` 相对路径 import 前端实现」，
其前提是根仓 vitest 能否解析该路径。我先做了**探针实测**（临时 `__probe.test.ts` import 前端实现后立即删除）：

```
$ npx vitest run src/lib/api/__tests__/__probe.test.ts
 ✓ src/lib/api/__tests__/__probe.test.ts (1 test) 15ms
 Test Files  1 passed (1)
```

根仓 `vitest.config.mts` 的 `resolve.alias` 只映射 `@` / `@/lib/utils`，但 vitest/vite 对
**仓库内相对路径**天然可解析（`7zi-frontend/` 只是根仓的一个子目录），因此
`import ... from '../../../../7zi-frontend/src/app/api/_lib/read-json-body'` **可直接工作**。
→ 因此**不需要**任务书 2.2 的退路方案，**未改动任何 vitest 配置**。

因为行为等价可跑，两类断言**都写进了同一文件**（既满足任务书「两种方案任选其一」，也提供更强保障）：

1. **行为等价**（27 组输入，每组一个独立 `it`）：
   对同一组输入分别调用后端实现与前端实现，断言
   - 整体 `toEqual`（`{ ok, data }` 或 `{ ok:false, reason }`）
   - 逐字段：`ok` 相等、`data` 相等、`reason` 相等
2. **源码文本等价**（3 例）：
   - 去掉跨行块注释 + 行注释 + 任务号（`R324-A`/`R323-C` → `RXXX`）后，两份实现**代码行逐行相等**（57 行 vs 57 行）
   - 两个导出常量的定义行文本完全一致
   - `ReadJsonBodyFailureReason` 联合类型行文本一致且含 `'invalid-json'` / `'invalid-body'`

### 3.2 27 组输入清单（≥ 12 组要求，实测 27 组）

正常对象 / 正常对象（空对象）/ 非法 JSON / 截断的 JSON / 空 body / 空白 body /
null / 数字标量 / 字符串标量 / 布尔标量 / 数组 / 数组+allowArray / 空数组+allowArray /
null+allowArray / 空 body+allowEmpty / 空白 body+allowEmpty / 空 body+allowEmpty+emptyValue /
非法 JSON+allowEmpty（不应被放过）/ 仅 json() mock 返回对象 / 仅 json() mock 返回数组 /
仅 json() mock 返回数组+allowArray / 仅 json() mock 返回 null / 仅 json() mock json() 抛错 /
text() 抛错 / text() 抛错+allowEmpty / 真实 Request 非法 JSON / 真实 Request 正常 JSON

另有 6 例聚合/常量断言：全组整体相等、失败原因取值域一致（`['invalid-body','invalid-json']`）、
常量文案一致、代码行逐行相等、常量定义行一致、类型联合行一致。

### 3.3 一致性断言的有效性验证（变异测试）

为证明「一致性测试真的能抓到漂移」，做了变异实验（临时文件，跑完即删，**未触碰任何 helper 本体**）：

**变异 A —— 文本等价断言的灵敏度**（对前端源码副本注入 3 种改动，检测结果）：

```
equal baseline: true
mutation1 (flip invalid-json → invalid-body) detected: true
mutation2 (constant text 改字)            detected: true
mutation3 (allowEmpty 语义改写)            detected: true
```

**变异 B —— 行为等价断言的灵敏度**（把前端实现复制成 `__drift-copy.ts` 并把 4 处
`invalid-json` 改成 `invalid-body`，断言前后端结果不等）：

```
$ npx vitest run src/lib/api/__tests__/__drift.test.ts
 ✓ src/lib/api/__tests__/__drift.test.ts (1 test) 21ms
```

→ 两类断言均能真实捕获双栈漂移，不是恒真断言。
变异产物 `__drift.test.ts` / `__drift-copy.ts` / `__probe.test.ts` **已全部删除**，
`git status` 中无残留。

---

## 4. 验收逐条实测输出

### 4.1 前端 ≥ 30 例、全绿

```
$ cd 7zi-frontend && npx vitest run src/app/api/_lib
 ✓ src/app/api/_lib/__tests__/read-json-body.test.ts (38 tests) 39ms
 Test Files  1 passed (1)
      Tests  38 passed (38)
```
✅ 38 ≥ 30，全绿。

### 4.2 后端 ≥ 42 例、全绿

```
$ npx vitest run src/lib/api/__tests__
 ✓ src/lib/api/__tests__/read-json-body-parity.test.ts (33 tests) 51ms
 ✓ src/lib/api/__tests__/read-json-body.test.ts (30 tests) 51ms
 Test Files  24 passed (24)
      Tests  1460 passed (1460)
```
✅ 1460 ≥ 42（全目录）；helper 相关 30 + 33 = **63 例**，其中一致性 33 例 ≥ 12 组输入要求。

### 4.3 审计器自测 133 pass / 0 fail

```
$ node --test scripts/audit-api-test-coverage.test.mjs
1..133
# tests 133
# pass 133
# fail 0
# cancelled 0
# skipped 0
# todo 0
```
✅ 133 pass / 0 fail，未下降。

### 4.4 基线门禁 exit 0

```
$ node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt
EXIT=0
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 138，零测试 0
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
基线豁免（R320-C）：基线 .github/api-test-coverage-baseline.txt（0 条）｜豁免 0 条存量零测试路由｜基线外新增零测试 0 条
OK：所有 API 路由均具备契约测试。
```
✅ exit 0。

### 4.5 ESLint 0 error

```
$ npx eslint src/lib/api/__tests__ 7zi-frontend/src/app/api/_lib --ext .ts --no-error-on-unmatched-pattern
（无输出）
ESLINT_EXIT=0
```
✅ 0 error / 0 warning。

**关于 `--no-error-on-unmatched-pattern` 的说明（重要）**：任务书第 5 条给的命令**原样执行会 exit 2**：

```
$ npx eslint src/lib/api/__tests__ 7zi-frontend/src/app/api/_lib --ext .ts
ESLint: 9.39.5
You are linting "7zi-frontend/src/app/api/_lib", but all of the files matching the glob pattern
"7zi-frontend/src/app/api/_lib" are ignored.
EXIT=2
```

原因：根仓 `eslint.config.mjs` 的 `ignores` 里有 `'7zi-frontend/**'`（嵌套子项目由各自目录的 lint 脚本负责，
避免规则集不匹配重复 lint），所以根级 ESLint 必然忽略整个 `7zi-frontend/`。
**这是仓库既有配置，与本次改动无关**，我**没有改任何 eslint 配置**（纪律要求），改为：
- 根级：`npx eslint src/lib/api/__tests__ --ext .ts` → **exit 0**（含新增的 parity 文件）
- 前端级（用 `7zi-frontend/eslint.config.mjs` 自己的配置）：`cd 7zi-frontend && npx eslint src/app/api/_lib --ext .ts` → **exit 0**
- 两个新增/修改文件再用 `--no-ignore` 强制过一遍根级规则 → 均 **exit 0**

结论：**验收 5 的实质要求（0 error）达成**；命令原样 exit 2 只是「路径被根配置忽略」这一既有事实。

### 4.6 附加类型检查（任务书未要求，为稳妥自加）

```
$ cd 7zi-frontend && npx tsc --noEmit -p tsconfig.json        # 无 read-json-body 相关报错
$ cd 7zi-frontend && npx tsc --noEmit -p tsconfig.test.json    # 无 read-json-body 相关报错
$ npx tsc --noEmit -p tsconfig.json                           # 根仓，无 read-json-body 相关报错
```

---

## 5. 前后端各自总数

| 位置 | 改动前 | 改动后 | 差值 |
| --- | --- | --- | --- |
| 前端 `7zi-frontend/src/app/api/_lib/__tests__/read-json-body.test.ts` | 8 | **38** | **+30** |
| 后端 `src/lib/api/__tests__/read-json-body.test.ts` | 30 | 30 | 0（未动） |
| 后端 `src/lib/api/__tests__/read-json-body-parity.test.ts` | — | **33** | **+33** |
| 后端 `src/lib/api/__tests__` 目录合计（24 个文件） | 1427 | **1460** | **+33** |
| 审计器自测 `scripts/audit-api-test-coverage.test.mjs` | 133 | 133 | 0（未动） |

---

## 6. helper 疑似缺陷

### 结论：**未发现会改变对外语义的缺陷**。但有 3 条「设计层面的可疑点 / 已被测试固化的行为」，仅作记录，**未改任何一行 helper**。

| # | 可疑点 | 现状行为（已被测试固化） | 我的判断 |
| --- | --- | --- | --- |
| D-1 | `text()` 抛错（body 已被消费 / 流已读）被归为 **`invalid-json`** | `{ ok:false, reason:'invalid-json' }` | **语义可疑**：这其实是**服务端读取失败**，不是客户端 JSON 语法错误。调用方若按 `invalid-json → 400` 处理，会把「服务端读不到 body」误报成 400 客户端错误，掩盖真实故障（例如上游代理提前关流）。当前后端/前端实现一致且路由层 400 语义符合任务书 R324-A 的既定契约，**不建议在本任务内改动**，建议后续单独立项区分 `read-failed` 原因码。 |
| D-2 | `json()` 分支（仅实现 `json()` 的 mock）**不经过 `allowEmpty` 逻辑** | `json()` 抛错 → `invalid-json`；无 `allowEmpty` 逃生口 | **分支不一致**：走 `text()` 路径时空 body + `allowEmpty:true` 返回 ok，走 `json()` 路径时没有任何「空」的概念。当前该分支只服务测试 mock，生产路径不会出现，**风险低**；但若将来引入只实现 `json()` 的真实 Request 适配器，两条路径会不等价（正是本任务的一致性测试要守的边界）。 |
| D-3 | `typeof request.text === 'function'` 是**唯一**的路径判据 | 有 `text()` 即走 `text()` 路径 | **健壮性一般**：真实 `Request` 一定有 `text()`，但若某个框架的 Request 代理对象同时有 `text()` 且 `text()` 语义与 `json()` 不一致（例如已消费），行为依赖具体实现。属可接受现状，非缺陷。 |

补充观察（非缺陷，仅提示）：`readJsonBody` 对 `JSON.parse` 的处理是「先 `raw.trim() === ''` 判空，再 parse」，
因此**带 BOM 或前后空白但内容合法的 JSON**（如 `'\n{"a":1}\n'`）能正常解析（`JSON.parse` 自带空白容忍）；
但**带 UTF-8 BOM 的 body**（`'\uFEFF{"a":1}'`）会被 `JSON.parse` 拒绝 → `invalid-json`。
若上游有 BOM 来源需留意 —— 已由「非法 JSON → invalid-json」分支覆盖，属预期行为，未单独立用例。

**未改动任何 helper**：`git status` 对 `src/lib/api/read-json-body.ts` 与
`7zi-frontend/src/app/api/_lib/read-json-body.ts` **无任何条目**（两个文件 md5 与改动前一致）。

---

## 7. 未覆盖到的分支 / 已知缺口

| 缺口 | 说明 |
| --- | --- |
| `json()` 分支 + `allowEmpty` | `allowEmpty` 语义在 `json()` 回退路径上**完全不生效**（D-2）。测试未对「`json()` 返回 undefined + allowEmpty」设用例，因为该分支下 helper 无任何「空」判定逻辑，加用例只会固化一个无意义行为。 |
| `emptyValue` 非对象类型 | `emptyValue` 的类型是 `Record<string, unknown>`，但运行时传入数组/字符串不会被校验（`data` 直接透传）。属**类型契约外**行为，未覆盖。 |
| `readJsonBody` 与**具体路由**的集成 | 本任务只测 helper 本身，未测任何 `src/app/api/**` 路由调用 helper 的路径（那是 R328-A 的地盘，纪律禁止改动）。路由层「400 vs 500」的映射未被本任务覆盖。 |
| `text()` 返回非字符串 | 真实 `Request.text()` 必返 string；`text()` 返回 `undefined` 的畸形 mock 会让 `raw.trim()` 抛 TypeError（未捕获 → 冒泡）。属契约外行为，未覆盖。 |
| 前端 helper 在**真实 Next.js 请求上下文**下的行为 | 前端测试用的是 jsdom 环境的 `Request`（undici polyfill），非 Next.js 运行时请求对象；「升级 Next 后 Request 语义变化」的风险只能部分覆盖。 |
| 跨栈一致性的**运行时覆盖范围** | 一致性测试覆盖 27 组输入 × 2 实现 = 54 次调用，但两侧实现共用同一份**逻辑**（仅注释不同），因此一致性测试验证的是「两份文件当前未漂移」，而非「语义正确性」——语义正确性由各自单测保证。 |

---

## 8. 纪律合规自查

| 纪律项 | 状态 | 佐证 |
| --- | --- | --- |
| 禁 `git add` / `commit` / `stash` / `checkout --` / `reset` / `clean` | ✅ 未执行 | 无任何写索引/改引用/清理操作 |
| 不回退其他 worker 的在制品（85 改动文件基线） | ✅ | 改动前 `git status --porcelain \| wc -l` = 88；改动后 = 90，**仅 +2**（我新增的 2 个文件：parity 测试 + 本报告）。其中前端测试文件是**修改**（+294 行），git 统计为 `M`（index 中的原始版本未被改动，工作树 +294 行）。 |
| helper 实现本体只读 | ✅ | `git status` 对两个 helper 文件**无条目**；md5 校验一致 |
| 既有测试用例一条不删 | ✅ | 前端原 8 例逐字保留（§1.1 Python 比对）；后端 30 例文件未动；审计器 133 例未动 |
| 不改 `src/app/api/**` 路由实现 | ✅ | 未触碰任何 `src/app/api/**` 文件 |
| 不改 vitest 配置 | ✅ | `vitest.config.mts` / `vitest.config.integration.ts` / `vitest.config.optimized.ts` 均未改 |
| 不改 eslint 配置 | ✅ | `eslint.config.mjs` / `7zi-frontend/eslint.config.mjs` 均未改 |
| 临时探针文件已清理 | ✅ | `__probe.test.ts` / `__drift.test.ts` / `__drift-copy.ts` 均已删除 |

---

## 9. 复现命令清单（全部实测通过）

```bash
cd /root/.openclaw/workspace

# 1) 前端：38 例
cd 7zi-frontend && npx vitest run src/app/api/_lib

# 2) 后端：1460 例（24 文件）
npx vitest run src/lib/api/__tests__

# 3) 审计器自测：133 pass / 0 fail
node --test scripts/audit-api-test-coverage.test.mjs

# 4) 基线门禁：exit 0
node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt

# 5) ESLint：0 error
npx eslint src/lib/api/__tests__ --ext .ts
npx eslint src/lib/api/__tests__ 7zi-frontend/src/app/api/_lib --ext .ts --no-error-on-unmatched-pattern
cd 7zi-frontend && npx eslint src/app/api/_lib --ext .ts
```

---

*报告完。helper 本体未改，路由未改，配置未改，测试只增不减。*
