# T993 — 剩余 3 个路由裸数值解析迁移到统一分页模块（R204）

- 任务单：`docs/dev-task-20261213-R204-T993-995.md`（仅 T993 一节）
- 日期：2026-12-13
- 结论：三处迁移全部落地；multimodal/image 的错误对象语义与文案可等价保留，**无遗留停手项**。
  仅 1 处任务单要求之外的新增：`pagination.ts` 追加一个向后兼容的严格浮点 helper
  （理由与兼容性见 §5）。未执行任何 git commit/push/reset/clean/stash；未动
  T988 的 8 个 route.ts 及既有 `__tests__`；未碰 search/workflow/performance；
  `package.json` version 仍 v1.14.4。

## 1. 动手前自查

对 3 个目标文件 + `src/lib/api/pagination.ts` 执行 `git status --porcelain` 与
`git diff --stat`：**全部干净**（无他人并发改动），预扫结论（22:13 时三文件干净）成立。

## 2. 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/app/api/import/preview/route.ts` | 第 28 行 `Math.max(1, Math.min(parseInt(...) \|\| 10, 1000))` → `parseBoundedIntParam(raw, { defaultValue: 10, min: 1, max: 1000 })`；新增 import。 |
| `src/app/api/export/sync/route.ts` | 新增 `parsePageParam` / `parsePageSizeParam` 两个本地纯函数 + import；GET（原 204-205）与 POST（body 数字）共用同一解析口径，删除两处 `page && page > 0` 手写兜底。 |
| `src/app/api/multimodal/image/route.ts` | `validateAndParseFormData` 内 maxSize 改 `parseIntParamStrict`、quality 改 `parseFloatParamStrict`（新增）；判定顺序、错误文案、`success:false` 返回外形原样保留。 |
| `src/lib/api/pagination.ts` | **追加**导出 `parseFloatParamStrict`（29 行新增，零删除、零修改；见 §5）。 |
| `src/app/api/import/preview/__tests__/preview-maxrows-T993.test.ts` | 新增 21 例（真实 handler 直调 + mock 鉴权/service 边界）。 |
| `src/app/api/export/sync/__tests__/sync-pagination-T993.test.ts` | 新增 25 例（GET query 表驱动 16 + POST body 表驱动 8 + 非法 JSON 1；mock auth/task-repository/export-service 边界）。 |
| `src/app/api/multimodal/image/__tests__/image-numeric-T993.test.ts` | 新增 23 例（真实 POST handler + mock jwt/multimodal 边界，照抄同目录 route.auth.test.ts 模式；error-handler 走真实实现断言 success:false）。 |

无其他改动。收尾 `git diff --stat HEAD`（业务 4 文件）：
`export/sync/route.ts +52/-…、import/preview/route.ts +9、multimodal/image/route.ts +15/-…、lib/api/pagination.ts +29`，合计 89 insertions / 16 deletions。

## 3. 逐点语义变化表

旧语义均由 `node -e` 实测基线（22:20 前后）与源码核对，非推测。

### 3.1 import/preview `maxRows`（任务单口径纠正一处）

| 输入 | 旧（parseInt 前缀） | 新（parseBoundedIntParam） | 判定 |
| --- | --- | --- | --- |
| 缺失 / 空串 / `abc` | 10 | 10 | 一致 |
| `3` / `1` / `1000` | 原值 | 原值 | 一致 |
| `1001` / `999999` | 1000 | 1000 | 一致 |
| `-5` | 1（负数真值进 Math.max） | 1（钳下界） | 一致（任务单笔误无碍） |
| `0` / `-0` / `0.5` | **10**（`parseInt → 0` 后 `\|\| 10` 短路；实测订正任务单「原→1」笔误） | **1**（钳下界） | **语义变化**：0 从默认 10 变 1 |
| `20abc` | 20（前缀接受） | 10（整串非数字 → 默认） | **语义变化**（任务单已预告） |
| `10abc` | 10 | 10 | 数值巧合一致，路径不同（默认而非前缀） |
| `1e3` | 1（前缀 → 1） | 1000（整串 1000 → 钳上界） | **语义变化** |
| `0x10` | 16（无基数 parseInt 认十六进制） | 16（Number() 亦认） | 一致 |
| `3.9` | 3 | 3（trunc） | 一致 |

### 3.2 export/sync `page` / `pageSize`（GET query；POST body 数字同口径）

依据（pageSize 上限取值）：`src/app/api/export/lib/task-repository.ts:391-392`
`FETCH_TASKS_DEFAULT_PAGE_SIZE = 100`、`FETCH_TASKS_MAX_PAGE_SIZE = 1000`；
仓储层 `fetchTasks` 本就按 1000 截断单页（既有端到端测试锁定：pageSize=100000 → 1000 行）。
本轮把同一常量的钳制**前移到路由解析层**，与仓储层同口径；任务单备选的
`API_MAX_LIMIT=1000` 与之数值相同，故选用仓储常量 `FETCH_TASKS_MAX_PAGE_SIZE`（单一事实源）。

| 输入 | 旧（parseInt + `x && x > 0` 兜底） | 新（parseBoundedIntParam 哨兵 + ≤0 落 undefined） | 判定 |
| --- | --- | --- | --- |
| 缺失 / 空串 / `abc` | undefined（走仓储默认 1/100） | undefined | 一致（undefined 分支保留） |
| `0` / `-5` | undefined（落回缺省） | undefined | 一致。注：既有测试 `pagination-caps-route.test.ts` 锁定「0/负数 → 第 1 页默认 100 行」；实现中一度按「钳下界 1」写，被该测试抓出后改回 undefined 分支（见 §6） |
| `2` / `50` / `2.9` | 原值 / 截断 | 原值 / 截断 | 一致 |
| `pageSize=1000` | 1000 | 1000 | 一致 |
| `pageSize=1001` / `100000` | 透传，仓储层再钳 1000 | 路由层直钳 1000 | **新增钳制**（最终行数一致，入参提前收敛） |
| `page=999999` | 透传 | 透传（无上界钳制，`max=MAX_SAFE_INTEGER`） | 一致 |
| `10abc` | 10（前缀接受） | undefined | **语义变化（收紧）** |
| `1e3` | 1（前缀） | 1000（pageSize 再钳至 1000；page 为 1000） | **语义变化** |
| `0x10` | 0 → undefined（`parseInt(…,10)`） | 16（Number()） | **语义变化** |
| POST body `1e3`（JSON 数字 1000） | 直通 1000（pageSize 未钳） | 1000 且 pageSize 钳 1000 | 一致 |

实现要点（供复核）：哨兵 `-1` 不在钳制区间内，不能取 0——因为 `"0"` 是合法有限数
会被钳成下界 1，与「非法→undefined」不可区分；故哨兵承接非法、有限值 ≤0 再显式
落 undefined，与旧兜底逐点等价。

### 3.3 multimodal/image `maxSize` / `quality`（错误语义等价保留）

| 输入 | 旧（parseInt/parseFloat 前缀） | 新（Strict 整串） | 判定 |
| --- | --- | --- | --- |
| maxSize 缺失 / 空串 | 10MB | 10MB（defaultValue） | 一致 |
| maxSize `abc` | NaN → `success:false`「Invalid maxSize value」 | NaN → 同文案 | 一致 |
| maxSize `0` / `-5` | ≤0 → 同上 400 | ≤0 → 同上 400 | 一致 |
| maxSize `1024` / `1024.9` | 1024 / 1024 | 1024 / 1024（trunc） | 一致 |
| maxSize `10abc` | 10 静默通过 | NaN → 400 | **收紧**（错误对象、文案、状态码不变） |
| maxSize `1e3` | 1 通过 | 1000 通过 | 值变化、仍合法（无上限钳制，与旧一致） |
| maxSize `999999999` | 通过 | 通过（不设上限） | 一致 |
| maxSize 纯空白 `'   '` | truthy → parseInt=NaN → 400 | 空白短路 → 默认 10MB 通过 | **收紧方向相反**：由报错变默认（与全仓 Number() 系统一口径） |
| quality 缺失 / 空串 | 0.8 | 0.8 | 一致 |
| quality `0` / `1` / `0.5` | 原值（[0,1] 含端点） | 原值 | 一致 |
| quality `abc` / `1.5` / `-0.1` / `2` | → 400「Invalid quality value (must be between 0 and 1)」 | 同文案 400 | 一致 |
| quality `0.5abc` | 0.5 静默通过 | NaN → 400 | **收紧** |
| quality `1e3` | 1000 → >1 → 400 | 1000 → >1 → 400 | 一致 |

判定顺序（先 maxSize 后 quality）、`isNaN` 双检、两段错误文案字符串逐字未改；
`validateAndParseFormData` 的 `{ success: false, error }` 返回外形与
`createValidationError` 透传不变。**无需停手：可等价保留，故未列遗留。**

## 4. 验证（实跑输出摘要）

### 4.1 新增单测（3 文件，69 例）

命令：
```
npx vitest run src/app/api/import/preview/__tests__/preview-maxrows-T993.test.ts \
  src/app/api/export/sync/__tests__/sync-pagination-T993.test.ts \
  src/app/api/multimodal/image/__tests__/image-numeric-T993.test.ts
```
真实结果：`Test Files 3 passed (3) / Tests 69 passed (69)`（21 + 25 + 23），Duration 4.16s。
（首跑有 2 处测试自身笔误——一处引号未转义导致解析失败、一处响应体消费后 clone——
已当场修正重跑，未编造；修正后全绿如上。）

### 4.2 受影响目录既有单测

命令（10 文件并跑）：
```
npx vitest run src/app/api/export/sync/__tests__/sync-pagination-T993.test.ts \
  src/app/api/export/__tests__/pagination-caps-route.test.ts \
  src/app/api/export/__tests__/pagination-caps-sync-async.test.ts \
  src/app/api/export/__tests__/sync-real-db.test.ts \
  src/app/api/export/__tests__/boundary-t856.test.ts \
  src/app/api/import/__tests__/import.routes.test.ts \
  src/app/api/import/preview/__tests__/preview-maxrows-T993.test.ts \
  src/app/api/multimodal/image/__tests__/image-numeric-T993.test.ts \
  src/lib/api/__tests__/pagination-contract.test.ts \
  src/lib/api/__tests__/pagination.test.ts
```
真实结果：`Test Files 10 passed (10) / Tests 362 passed (362)`，Duration 14.95s。
覆盖：既有 import 路由测试、export sync 真实 DB 测试、分页上限三件套（T638/T646）、
boundary-t856、pagination 纯函数契约（137 例）与既有 pagination 测试（24 例）均无回归。

### 4.3 tsc

```
npx tsc --noEmit --pretty false
```
复跑两次：`exit=0`、输出 0 行 —— **全仓零类型错误**（含 4 个改动文件与 3 个新测试文件），
无既有噪声需区分。（exit 与行数双查确认非静默失败。）

### 4.4 既有失败的隔离判定（multimodal route.auth.test.ts）

`route.auth.test.ts` 有 2 例失败（合法 token POST 期望 200 实得 400）。
已用对照实验隔离：将 `route.ts` 临时换回 `HEAD` 原版重跑 —— **原版同样 2 例失败（10/12）**，
且失败点在数值解析之前的 `validateImage` 环节（该测试 mock 的
`validateImage` 返回 `{ valid: true }`，而当前实现期望含其他字段/走真实校验），
与本次改动无关。实验后已还原改动文件（diff stat 复核一致）。
该既有失败按铁律不修（不在 T993 范围、既有测试文件禁改），列入 §7 遗留项。
（注：同目录 `route.test.ts` 的 mocks 与当前实现错位更远，未纳入验证集；
其失败与否与本次改动无关性可同理对照，但按「不动既有 __tests__」未深挖。）

## 5. pagination.ts 新增 helper 说明（任务单许可项）

任务单允许「确需新增纯 helper 时先写报告说明理由并保持向后兼容」。
本轮新增 `parseFloatParamStrict`：

- 理由：`quality` 是 `[0,1]` 小数且非法必须报错（400），既有
  `parseBoundedFloatParam` 会钳制+给默认值（静默降级），
  `parseIntParamStrict` 又会截断小数 —— 两者都无法等价表达旧语义
  「parseFloat 整串 + 越界报错」。新 helper 是 `parseIntParamStrict` 的浮点对应物，
  语义同源（缺失/空串/空白→default，非数字/非有限→NaN，其余原样）。
- 向后兼容：纯追加导出（+29 行，0 删除、0 修改既有函数/常量）；既有契约测试
  `pagination-contract.test.ts`（137 例）与 `pagination.test.ts`（24 例）全绿，
  T988 的 8 个路由未受任何影响。

## 6. 过程中抓出的真实语义陷阱（已修正）

1. **任务单笔误**：其称 import/preview「`0` 原→1、新→钳1，一致」——实测旧值
   `parseInt("0") || 10 → 10`。报告 §3.1 已按实测订正（新 1 vs 旧 10）。
2. **哨兵误用**：export/sync 第一版以「钳下界 1」实现 0/负数，被既有
   `pagination-caps-route.test.ts` 抓出（其断言 0/负数落回缺省 100 行）——
   遂改为哨兵 + ≤0 显式落 undefined，并把该语义变化从「变化」改回「一致」。
   教训：`parseBoundedIntParam` 的钳制语义与「保留 undefined 分支」在 0 点上
   天然冲突，必须显式处理，不能想当然。
3. multimodal 纯空白串方向与直觉相反（旧 400 → 新默认），见 §3.3，已单测锁定。

## 7. 遗留项（不在本次范围，供主管裁决）

1. `src/app/api/multimodal/image/__tests__/route.auth.test.ts` 2 例既有失败
   （HEAD 原版同失败，根因在 validateImage mock 与当前实现错位），
   与路径 `src/app/api/multimodal/image/route.test.ts` 的陈旧 mock 一并，
   建议另立测试修复任务；本任务按铁律未动既有测试文件。
2. export/sync POST body 的 `page/pageSize` 若传 JSON 字符串数字（如 `"50"`），
   新旧均可解析（Number()）。**订正（T996 D4）**：`page:true` 时旧 POST 公式
   `true && true > 0` 透传 `true`（非 undefined），新 helper 对非有限 boolean 落哨兵
   → undefined；二者均非本报告原述「旧 undefined / 新 1」。属病态输入、仓储层另有兜底，
   未单测锁定；如需严控可后续在 `parsePageParam` 入口加 `typeof` 白名单（本次按最小改动未加）。
3. T988 的 8 个路由、T989 契约、T994 路由级契约仍由各任务/主管统一提交；
   本报告文件与 3 个新测试文件、4 处业务改动一并待提交（本任务未执行任何 git 写操作）。

## 8. 提交建议（草案，不执行）

```
refactor(api): T993 迁移剩余 3 路由裸数值解析到 pagination 统一模块

- import/preview maxRows → parseBoundedIntParam(10,1,1000)
- export/sync page/pageSize 保留 undefined 分支，pageSize 钳 FETCH_TASKS_MAX_PAGE_SIZE=1000
- multimodal/image maxSize/quality 改严格解析，保留 success:false 错误语义与文案
- pagination.ts 追加 parseFloatParamStrict（向后兼容）
- 新增 3 个 T993 单测文件（69 例）；报告 reports/t993-*.md
```
