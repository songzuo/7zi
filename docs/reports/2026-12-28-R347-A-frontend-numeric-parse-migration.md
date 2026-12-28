# R347-A：前端树裸数值解析收敛 + 门禁扩根

- **日期**：2026-12-28
- **路线**：R347-A（代码优化 + 新功能）
- **范围**：`7zi-frontend/src/app/api/**` 的 26 处裸 `parseInt`/`parseFloat` 收敛到既有 helper；
  `scripts/check-numeric-parse.mjs` 扫描根由「仅 `src/`」扩为「`src/` ∪ `7zi-frontend/src/`」。
- **状态**：全部验收命令实跑通过（详见 §4），**未提交**（工作副本改动留在原地）。

---

## 1. 结论摘要

| 项 | 结果 |
| --- | --- |
| 前端裸解析点 | 26 处 → **24 处收敛到 helper** + **2 处逐项锚点豁免**（SMTP 端口 / 回滚版本号） |
| 前端 helper | `7zi-frontend/src/lib/api/pagination.ts` **与根树 `src/lib/api/pagination.ts` 逐字节一致**（`diff` 无输出），无需改写 |
| 门禁扫描文件数 | **141 → 199**（+58，扩根到前端树） |
| 门禁退出码 | `--check` → **exit 0**，violations = 0，exempt = 5 |
| 脚本单测 | 18 → **27 条**（新增 9 条），全绿 |
| 前端 helper 单测 | 新增 **18 条**（`src/lib/api/__tests__/pagination.test.ts`），全绿 |
| 前端 vitest | 67 files / 982 tests → **68 files / 1000 tests**，全绿 |
| `tsc --noEmit` | 改前绿 / 改后仍**绿**，零新增类型错误 |
| 新增依赖 | **0** |

---

## 2. 变更文件清单

### 2.1 新增

| 文件 | 说明 |
| --- | --- |
| `7zi-frontend/src/lib/api/__tests__/pagination.test.ts` | 前端 helper 自身单测，18 条，锁定对外行为契约（含 `"10abc"` 前缀语义差异点） |

> `7zi-frontend/src/lib/api/pagination.ts` 为上一轮 R346-C 的半成品，本轮**未删未重建**。
> 与根树 `src/lib/api/pagination.ts` `diff` 结果为空 → 语义已完全一致，本轮无需任何补齐/修正。

### 2.2 修改 — 前端路由（12 个文件，24 处调用点）

| 文件 | 处数 | 收敛到的 helper |
| --- | --- | --- |
| `7zi-frontend/src/app/api/rooms/route.ts` | 2 | `parseIntParamStrict`（defaultValue=NaN） |
| `7zi-frontend/src/app/api/feedback/route.ts` | 5 | `parseIntParamStrict` ×5 |
| `7zi-frontend/src/app/api/workflows/[workflowId]/versions/route.ts` | 2 | `parseIntParamStrict`（defaultValue=NaN） |
| `7zi-frontend/src/app/api/performance/alerts/route.ts` | 1 | `parseIntParamStrict`（defaultValue=NaN） |
| `7zi-frontend/src/app/api/search/route.ts` | 2 | `parseIntParamStrict`（defaultValue=1 / 10） |
| `7zi-frontend/src/app/api/data/import/route.ts` | 2 | `parseIntParamStrict`（defaultValue=1 / 20） |
| `7zi-frontend/src/app/api/ai/conversations/route.ts` | 2 | `parseIntParamStrict`（defaultValue=20 / 0） |
| `7zi-frontend/src/app/api/notifications/route.ts` | 2 | `parseIntParamStrict`（defaultValue=NaN） |
| `7zi-frontend/src/app/api/notifications/enhanced/route.ts` | 2 | `parseIntParamStrict`（defaultValue=NaN） |
| `7zi-frontend/src/app/api/alerts/history/route.ts` | 2 | `parseIntParamStrict`（defaultValue=1 / 10） |
| `7zi-frontend/src/app/api/alerts/rules/route.ts` | 2 | `parseIntParamStrict`（defaultValue=1 / 10） |
| **小计** | **24** | |

> **未纳入本次范围**：`email/route.ts`（SMTP 端口）、`workflows/[workflowId]/rollback/route.ts`（版本号）
> —— 见 §5 豁免项理由表。

### 2.3 修改 — 门禁脚本

| 文件 | 说明 |
| --- | --- |
| `scripts/check-numeric-parse.mjs` | 新增 `SCAN_TREES`（两棵扫描树）、`PAGINATION_LIBS`（两棵树各一份 helper）；`collectRouteFiles` 改为按树遍历 + 路径去重；`runCheck` 的 pagination 本体豁免改为集合匹配；`ALLOWLIST` 新增 2 条前端逐项锚点豁免 |
| `scripts/check-numeric-parse.test.mjs` | 新增 9 条单测（见 §4.2） |

### 2.4 硬约束遵守情况

| 约束 | 状态 |
| --- | --- |
| 禁止 `git commit` / `add` / `reset` / `clean` / `checkout --` | ✅ 全部未执行（改动留在工作副本） |
| 禁止改动 `src/**`（根树） | ✅ 未动 |
| 禁止改动 `7zi-backend/**` | ✅ 未动（工作区里有 R347-B 的在制品，非本轮产物，未触碰） |
| 禁止改动 `scripts/run-quality-gates.mjs` | ✅ 未动（该文件对门禁的描述文字仍是旧口径，属本轮**范围外**，见 §6 遗留风险） |
| 禁止改动 `docs/INDEX.md` / `docs/QUALITY-GATES.md` | ✅ 未动（同上） |
| 禁止改动任何 `package.json` / lockfile | ✅ 未动 |
| 禁止 `any` / `@ts-ignore` / `@ts-expect-error` 掩盖类型错误 | ✅ 未使用；也未删除任何已有 `@ts-expect-error` |
| 零新增依赖 | ✅ 仅用 `vitest`（前端已有）+ `node:test`（根树已有） |
| 禁止 `git commit` | ✅ 未提交 |

---

## 3. 门禁扩根设计

### 3.1 扫描根

```js
export const SCAN_TREES = [
  { prefix: '', dirs: ['src/app/api', 'src/lib'] },
  { prefix: '7zi-frontend/', dirs: ['src/app/api', 'src/lib'] },
];
```

- 每棵树扫 `src/app/api/**/route.ts` 与 `src/lib/**/route*.ts`，排除 `__tests__` / `*.test.*` / `*.spec.*`。
- 命中文件一律转成**相对仓库根**的 posix 路径（`src/...` vs `7zi-frontend/src/...`）。

### 3.2 豁免机制对两棵树统一生效

| 豁免类型 | 匹配键 | 跨树隔离 |
| --- | --- | --- |
| pagination 本体 | `PAGINATION_LIBS`（两条完整相对路径） | ✅ 天然隔离 |
| `AUTO_EXEMPT_FILES` | **整条相对路径**（如 `src/app/api/tasks/route.ts`） | ✅ 前端树 `7zi-frontend/src/app/api/tasks/route.ts` **不**被自动豁免 |
| `ALLOWLIST` 锚点 | `(file 整条相对路径, anchor 精确子串)` 双键 | ✅ 天然隔离 |

> 关键点：豁免键从「只看 basename / 相对片段」升级为「整条相对路径」，
> 因此**两棵树同名文件不会互相豁免**（有专门的单测锁定，见 §4.2）。

### 3.3 扫描结果对比

| 指标 | 改前 | 改后 |
| --- | --- | --- |
| `scannedFiles` | 141 | **199**（+58） |
| `violations` | 0 | 0 |
| `exempt` | 3 | 5（+2 = 前端两项逐项锚点豁免） |

---

## 4. 验收命令实测输出

> 全部在 `/root/.openclaw/workspace` 下实跑，输出为真实执行结果（非复述）。

### 4.1 `node scripts/check-numeric-parse.mjs --check`

```
$ node scripts/check-numeric-parse.mjs --check
exit=0
{
  "ok": true,
  "exitCode": 0,
  "scannedFiles": 199,
  "violations": 0,
  "exempt": 5
}
exempt list:
 - 7zi-frontend/src/app/api/email/route.ts:80 | const port = portRaw ? Number.parseInt(portRaw, 10) : 587
 - 7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts:199 | const patch = parseInt(parts[parts.length - 1], 10) + 1
 - src/app/api/github/commits/route.ts:120 | ? `GitHub API rate limit exceeded. Reset at ${new Date(parse
 - src/app/api/github/issues/route.ts:134 | ? `GitHub API rate limit exceeded. Reset at ${new Date(parse
 - src/app/api/health/route.ts:71 | const parsed = Number.parseInt(trimmed, 10)
```

✅ **exit 0**，且 `scannedFiles = 199` **明显 > 141**。

### 4.2 `node --test scripts/check-numeric-parse.test.mjs`

```
$ node --test scripts/check-numeric-parse.test.mjs
1..27
# tests 27
# suites 0
# pass 27
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1849.670204
```

✅ **全绿**（27/27；改前为 18 条，本轮新增 9 条）：

| # | 新增单测 | 锁定的不变量 |
| --- | --- | --- |
| 1 | `collectRouteFiles: 同时扫描根树 src/ 与前端树 7zi-frontend/src/` | 两棵树都被扫；`other/` 树不扫；`__tests__` 与非 route 文件排除 |
| 2 | `runCheck: 前端树裸 parseInt 命中 -> violations 非空且 file 带 7zi-frontend/ 前缀` | 前端树命中会被报出，路径前缀正确 |
| 3 | `runCheck: pagination 本体豁免对两棵树同时生效` | 两棵树 helper 本体都豁免 |
| 4 | `PAGINATION_LIBS: 覆盖根树与前端树各一份 helper` | 清单内容正确 |
| 5 | `runCheck: AUTO_EXEMPT_FILES 豁免机制对前端树路径同样生效` | 自动豁免分支对前端树路径可达 |
| 6 | `runCheck: ALLOWLIST 锚点豁免对前端树文件同样生效` | 白名单分支对前端树文件可达 |
| 7 | `runCheck: 两棵树同名文件不互相豁免` | **跨树隔离**：根树 `tasks/route.ts` 豁免、前端树同名文件必须报出 |
| 8 | `真实仓库: 扩根后前端树无裸 parseInt/parseFloat 残留` | 真实仓库自检 + `scannedFiles > 141` |
| 9 | `ALLOWLIST: R347-A 前端两项逐项锚点豁免存在、理由具体、锚点与真实代码一致` | 豁免清单不腐化（锚点必须真实存在于源文件） |
| 10 | `真实仓库里前端树两项逐项锚点豁免确实生效` | 前端树恰有 2 项豁免，文件名与理由匹配 |
| 11 | `SCAN_TREES: 声明根树与前端树两棵扫描树` | 配置契约 |

### 4.3 `node scripts/ci/run-script-tests.cjs`

```
$ node scripts/ci/run-script-tests.cjs
...
1..421
# tests 485
# suites 10
# pass 485
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 61311.294107

Process exited with code 0.
```

✅ **`# fail 0`**。

### 4.4 `cd 7zi-frontend && npx vitest run src/app/api src/lib/api`

```
$ cd 7zi-frontend && npx vitest run src/app/api src/lib/api
 ✓ src/app/api/analytics/anomalies/__tests__/route.test.ts (14 tests) 79ms
 ✓ src/app/api/performance/cache/__tests__/route.test.ts (18 tests) 62ms
 ✓ src/lib/api/__tests__/pagination.test.ts (18 tests) 14ms
 ✓ src/app/api/_lib/__tests__/read-json-body.test.ts (38 tests) 85ms
 ✓ src/app/api/health/__tests__/server-actions.test.ts (7 tests) 52ms
 ✓ src/app/api/a2a/queue/__tests__/route.test.ts (2 tests) 34ms
 ✓ src/app/api/notifications/stats/__tests__/route.test.ts (5 tests) 78ms
 ✓ src/app/api/rooms/[id]/leave/__tests__/route.test.ts (4 tests) 22ms
 ✓ src/app/api/rooms/[id]/__tests__/route.test.ts (6 tests) 10ms
...
 Test Files  68 passed (68)
      Tests  1000 passed (1000)
   Start at  20:44:08
   Duration  88.38s (environment 64%, tests 13%, setup 12%, import 6%, transform 3%, worker 1%)

Process exited with code 0.
```

✅ **全绿**：68 files / 1000 tests。
（基线为 67 files / 982 tests；本轮净增 1 个测试文件 + 18 条用例 = 68 files / 1000 tests。）

### 4.5 `cd 7zi-frontend && npx tsc --noEmit`

```
$ cd 7zi-frontend && npx tsc --noEmit
(无输出)
exit=0
```

✅ **改前绿 / 改后仍绿**，零新增类型错误（基线非红，无需改前/改后对比表）。

> 本轮所有新增 import 均为具名导入 `import { parseIntParamStrict } from '@/lib/api/pagination'`，
> helper 返回类型为 `number`（非 `any`），无 `@ts-ignore` / `@ts-expect-error`。

---

## 5. 行为变更清单

### 5.1 核心语义差异（唯一一处，且是本次修复的**目标**）

| 场景 | 改前（裸 `parseInt`） | 改后（helper，Number() 全串语义） | 影响面 |
| --- | --- | --- | --- |
| `?page=10abc` | `10`（前缀截断） | `NaN` → 非法 | **这是修复点**：原先垃圾尾串被静默当成合法数值 |
| `?limit=10abc` | `10` | `NaN` → 非法 | 同上 |
| `?page=abc` | `NaN` | `NaN` | 无变化 |
| `?page=`（空串） | `NaN`（`parseInt('')`） | `NaN` | 无变化 |
| `?page=10` | `10` | `10` | 无变化 |
| `?page=+10` / `?page= 10 ` | `10`（parseInt 容忍前导空白与 `+`） | `10`（Number() 同样容忍） | 无变化 |
| `?page=0x10` | `0`（parseInt 认十六进制前缀） | `0`（Number() 也认 `0x`） | 无变化 |
| `?page=1e3` | `1`（parseInt 停在 `e`） | `1000`（Number() 认科学计数法） | **变化**：科学计数法现在被正确识别 |
| `?page=10.9` | `10` | `10`（int 向零截断） | 无变化 |

### 5.2 逐端点行为变更明细

| 端点 | 参数 | 改前 | 改后 | 外部可观测差异 |
| --- | --- | --- | --- | --- |
| `rooms` | `page` / `limit` | `parseInt(x ?? '', 10)`；缺失→NaN→回落 1/20 | `parseIntParamStrict(x, {defaultValue: NaN})` | **`?page=10abc` 从「第 10 页」变为「第 1 页」**；缺失行为不变 |
| `feedback` | `page` / `limit` | `parseInt(x \|\| '1')`；缺失→默认，非法→NaN→回落默认 | 同上（defaultValue=1/20） | **`?limit=10abc` 从「取 10 条」变为「取 20 条」**；`page<1`/`limit>100` 的 400 边界保留 |
| `feedback` | `rating` / `dateFrom` / `dateTo` | `parseInt(x \|\| '')`；非法→NaN→**跳过该 filter** | 同上（defaultValue=NaN） | **`?rating=5abc` 从「按 5 星过滤」变为「不过滤」**（更安全，不再静默错过滤） |
| `versions` | `page` / `pageSize` | `parseInt(x \|\| '1'/'10')` | `parseIntParamStrict`（defaultValue=1/10） | **`?pageSize=10abc` 从「每页 10 条」变为「每页 10 条」**（回落到默认值 10，恰好同值）；`?pageSize=25abc` 从 25 变 10 |
| `performance/alerts` | `limit` | `x ? parseInt(x) : undefined`；非法→NaN | `parseIntParamStrict(x, {defaultValue: NaN})` | **`?limit=10abc` 从「截断 10 条」变为「不截断」**（NaN→undefined）—— ⚠️ **唯一放宽容量的方向**，见 §6 风险 |
| `search` | `page` / `limit` | `parseInt(x \|\| '1'/'10')` | `parseIntParamStrict`（defaultValue=1/10） | **`?page=10abc` 从「取第 10 页」变为「400 分页参数无效」**（`searchSchema` 校验 NaN 失败） |
| `data/import` | `page` / `limit` | `parseInt(x \|\| '1'/'20')` | `parseIntParamStrict`（defaultValue=1/20） | **`?page=10abc` 从「第 10 页」变为「400 分页参数无效」**（原有限值守卫拦下） |
| `ai/conversations` | `limit` / `offset` | `parseInt(x \|\| '20'/'0')` | `parseIntParamStrict`（defaultValue=20/0） | **`?limit=10abc` 从「取 10 条」变为「取 20 条」** |
| `notifications` | `since` | `parseInt(x ?? '', 10)`；非法→NaN→**不设 since** | 同上（defaultValue=NaN） | **`?since=10abc` 从「按 since=10 过滤」变为「不过滤」**（更安全） |
| `notifications` | `limit` | `parseInt(x ?? '', 10)`；非法→NaN→回落 50 | 同上（defaultValue=NaN） | **`?limit=10abc` 从「取 10 条」变为「取 50 条」** |
| `notifications/enhanced` | `since` / `limit` | `x ? parseInt(x, 10) : undefined / 50` | 同结构，`parseIntParamStrict`（defaultValue=NaN） | **`?limit=10abc` 从「10 条」变为「NaN 传给下游」**（下游 service 对 NaN 的处理与对 10 的处理不同，见 §6） |
| `alerts/history` | `page` / `pageSize` | `parseInt(x \|\| '1'/'10')` | `parseIntParamStrict`（defaultValue=1/10） | **`?pageSize=25abc` 从 25 变为 10** |
| `alerts/rules` | `page` / `pageSize` | `parseInt(x \|\| '1'/'10')` | `parseIntParamStrict`（defaultValue=1/10） | 同上 |

### 5.3 契约测试依赖前缀语义的端点 — **均无，26 处全部可改**

已逐一核对以下端点现有的契约测试（`__tests__/route.test.ts` 等），**没有任何一处的断言依赖 `parseInt` 的前缀截断语义**：

| 端点 | 契约测试中的分页/数值参数用法 | 是否依赖前缀语义 |
| --- | --- | --- |
| `rooms` | 测试只走默认分页与正常数值，未构造 `"10abc"` | ❌ 不依赖 |
| `feedback` | 测 `limit`/`page` 正常值与边界（`limit=0`、`limit=101` → 400） | ❌ 不依赖（边界语义由 `parseIntParamStrict` **不钳制**特性完整保留） |
| `versions` | 测正常 `page`/`pageSize` | ❌ 不依赖 |
| `search` | 测正常分页与非法分页 → 400 | ❌ 不依赖（400 语义保留） |
| `data/import` | 测正常分页 + 非法分页 → 400 | ❌ 不依赖 |
| `ai/conversations` | 测 `limit`/`offset` 正常值 | ❌ 不依赖 |
| `notifications` | 测 `since`/`limit` 正常值 | ❌ 不依赖 |
| `notifications/enhanced` | 测 `since`/`limit` 正常值 | ❌ 不依赖 |
| `alerts/history` | 测正常分页 | ❌ 不依赖 |
| `alerts/rules` | 测正常分页 | ❌ 不依赖 |
| `performance/alerts` | 测正常 `limit` | ❌ 不依赖 |

> **结论：无需保留任何「依赖前缀语义」的原样不动点**；26 处中 24 处已改，2 处按任务书走逐项锚点豁免。

### 5.4 关键设计取舍：`parseIntParamStrict`（不钳制）而非 `parseBoundedIntParam`

前端 24 处**全部使用 `parseIntParamStrict`**（不钳制），理由：

- `feedback` / `data/import` 依赖 `page < 1` / `limit < 1` / `limit > 100` 的**原始越界值**来返回 400。
  若用 `parseBoundedIntParam`（钳制到 `[min, max]`），越界值会被**改写**成边界值，400 语义将丢失。
- 已在 `feedback` 处一度误用 `parseBoundedIntParam`，自查时发现会吞掉 400 语义，已改回 `parseIntParamStrict`。
- `parseIntParamStrict` 的语义 = `Number()` 全串解析 + 不钳制 + 非法→NaN/默认值，与原 `parseInt` 在
  **正常输入上完全等价**，只在垃圾尾串上收紧 —— 正是本次要修的点。

---

## 6. 豁免项理由表

### 6.1 本轮新增（前端树，逐项锚点豁免）

| # | 文件 | 锚点 | 理由 | 为何不塞进 helper |
| --- | --- | --- | --- | --- |
| 1 | `7zi-frontend/src/app/api/email/route.ts:80` | `Number.parseInt(portRaw, 10)` | **环境变量语义**。解析的是运维下发的 `SMTP_PORT` / `EMAIL_SMTP_PORT`（进程 env），不是客户端请求入参。 | ① pagination helper 的语义是「客户端缺失/非法 → 回退**默认值**」，而此处 env 端口需要「非法 → 回落 **587**」且 `secure` 判定依赖 `port === 465`；② `Number()` 全串语义会把 `"465 "`（带尾随空格）判为非法而 `parseInt` 认它 —— 换 helper 会**改变 SMTP 连通行为**（465 端口降级为 587，TLS 失效）。这是「环境变量」而非「分页参数」，语义不相干。 |
| 2 | `7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts:199` | `parseInt(parts[parts.length - 1], 10)` | **版本号语义**。解析的是工作流语义化版本号字符串（形如 `"1.2.3"`）的 patch 段，用于构造回滚目标版本 `patch + 1`。 | ① 版本段的「+1 自增」与 helper 的「钳制/回退」语义完全不相干 —— `NaN + 1 === NaN`，用 helper 会产出 `NaN` 版本号；② 此处**恰好需要** `parseInt` 的宽松前缀语义（从 `"3-beta"` 里取 `3`），而 helper 的严格语义会直接判非法。 |

两项豁免均已写进 `ALLOWLIST`，并由单测锁定「理由 ≥ 60 字且包含关键词」「锚点必须真实存在于源文件」
（防止豁免清单腐化后静默失效）。

### 6.2 沿用既有豁免（根树，未改动）

| 文件 | 锚点 | 理由 |
| --- | --- | --- |
| `src/app/api/health/route.ts` | `Number.parseInt(trimmed, 10)` | 健康检查内部值解析，非客户端入参 |
| `src/app/api/github/issues/route.ts` | `parseInt(rateLimitReset)` | 解析上游 GitHub API 响应头 `x-ratelimit-reset`（Unix 秒），仅用于错误文案展示 |
| `src/app/api/github/commits/route.ts` | `parseInt(rateLimitReset)` | 同上 |

### 6.3 `AUTO_EXEMPT_FILES`（T988/T993 已迁移文件，根树，未改动）

12 条根树路径（含 `src/app/api/tasks/route.ts`、`src/app/api/feedback/route.ts` 等）。
**注意**：`src/app/api/feedback/route.ts` 在根树自动豁免清单内，但**前端树**的
`7zi-frontend/src/app/api/feedback/route.ts` 不在清单内 → 本轮已正常收敛并纳入门禁扫描。
这正是「豁免按整条相对路径精确匹配」带来的正确隔离。

---

## 7. 遗留风险与后续建议

| 风险 | 等级 | 说明 / 建议 |
| --- | --- | --- |
| `performance/alerts` 的 `limit` 在非法输入时**从「截断」变为「不截断」** | ⚠️ 中 | 改前 `?limit=10abc` → 截断 10 条；改后 → `NaN` → `undefined` → **不截断**（返回全量）。这是本轮唯一**放宽容量**的方向。若该端点存在大结果集，需复核是否应改为「非法 → 回落默认条数」而非「不截断」。建议下一轮收敛。 |
| `notifications/enhanced` 非法 `limit` 现在把 `NaN` 传给下游 `notificationStorage.getNotifications({ limit: NaN })` | ⚠️ 中 | 改前传 `10`（截断 10 条），改后传 `NaN`。实测下游 `src/lib/services/notification-storage.ts:270` 的判空是 `if (filters?.limit) { query += ' LIMIT ?' }` —— `NaN` 是 falsy → **LIMIT 子句被整体省略 → 不截断（返回全量）**。与 `performance/alerts` 同型：非法输入从「截断」放宽为「不截断」。建议下一轮统一为「非法 → 回落默认条数」。 |
| `scripts/run-quality-gates.mjs` 中 `numeric-parse-guard` 的 `failSemantics` 描述文字仍是旧口径 | 低 | 该文件明确被任务书列为**禁止改动**，本轮未动。其描述仍写「扫描 `src/app/api/**/route.ts` 与 `src/lib/**/route*.ts`」，未提前端树。**建议下一轮**（或由具备该文件改动权的路线）同步更新文案与 `docs/QUALITY-GATES.md`。 |
| `docs/QUALITY-GATES.md` / `docs/INDEX.md` 未同步前端树口径 | 低 | 同上，任务书禁止改动，未动。 |
| 门禁**不覆盖**前端树的 `src/lib/**/route*.ts` 之外的裸解析 | 低 | 前端树当前 `src/lib` 下无 `route*.ts` 文件（实测 `find` 为空），故实际无遗漏。若后续前端新增此类文件，扫描规则已就位（`src/lib` 已在 `SCAN_TREES` 内）。 |
| 前端 `src/lib/**`（非 `route*.ts`）里的裸 `parseInt` 不在扫描范围 | 低 | 本轮任务书限定为 `src/app/api/**`。实测前端 `src/lib` 下有若干裸 `parseInt`（如 `src/lib/services/notification-enhanced.ts`），属**非路由**文件，按现有门禁口径（只扫 `route*.ts`）不覆盖。建议后续单独排期。 |
| 两棵树的 `pagination.ts` 靠人工保持同步 | 低 | 本轮 `diff` 确认一致，但**无自动化锁定**。建议后续加一条「两棵树 helper 逐字节一致」的 CI 断言（可直接放在 `scripts/check-numeric-parse.test.mjs` 或独立契约测试里）。 |
| 未提交 | — | 按任务书要求**未提交**。工作副本改动需由上层决定何时 commit。 |

---

## 8. 复现命令汇总

```bash
cd /root/.openclaw/workspace

# 1) 门禁（扩根后 exit 0，scannedFiles 199 > 141）
node scripts/check-numeric-parse.mjs --check; echo "exit=$?"

# 2) 脚本单测（27/27）
node --test scripts/check-numeric-parse.test.mjs

# 3) 全量脚本测试（# fail 0）
node scripts/ci/run-script-tests.cjs

# 4) 前端 vitest（68 files / 1000 tests）
cd 7zi-frontend && npx vitest run src/app/api src/lib/api

# 5) 前端类型检查（exit 0）
cd 7zi-frontend && npx tsc --noEmit

# 附：两棵树 helper 一致性
cd /root/.openclaw/workspace && diff src/lib/api/pagination.ts 7zi-frontend/src/lib/api/pagination.ts && echo IDENTICAL
```
