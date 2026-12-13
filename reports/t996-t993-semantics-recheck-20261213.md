# T996 — 只读复核：T993 三处迁移的语义等价性独立验证（R205）

- 任务单：`docs/dev-task-20261213-R205-T996-999.md`「T996」一节
- 被复核报告：`reports/t993-remaining-numeric-parse-migration-20261213.md`
- 日期：2026-12-13
- 结论摘要：
  - **任务单点名的三项重点全部通过复核**：① `export/sync` 的 undefined 默认分支逐点等价（`0`/负数/缺失/非法 → undefined，见 §3.2）；
    ② `multimodal/image` 两段错误文案与 `success:false` 外形逐字未改（git diff 证实，仅解析行变化，route.ts:148/157 与 HEAD:144/152 相同）；
    ③ `import/preview` 的 `20abc` 收紧（20 → 10）属实且为报告已声明项。
  - **T993 测试三文件实跑 69/69 全绿**，与报告 §4.1 声称一致（§5）。
  - **发现 6 项漂移/报告表述出入**（§4）：其中真正未声明的语义漂移 3 项（D1 `0.x` 子 1 小数、
    D2 quality 纯空白——报告仅声明了 maxSize、D3 `0x10` 仅 pageSize 外溢——报告未声明），
    另 3 项为报告 §7.2 对 boolean 输入的判定与实测相反（D4）及端到端等价的中间值变化（D5/D6）。
    **全部只记录、不修复**（按任务单要求，修复由主管下一轮排期）。
  - 本任务未修改任何 `src/**`、`pagination.ts`、既有测试，未执行任何 git 写操作，未读 `.env.*`。

## 1. 动手前自查

```
$ git status --porcelain -- src/lib/api/pagination.ts src/app/api/multimodal/image src/app/api/export/sync src/app/api/import/preview reports/t993*
 M src/app/api/export/sync/route.ts
 M src/app/api/import/preview/route.ts
 M src/app/api/multimodal/image/route.ts
 M src/lib/api/pagination.ts
?? reports/t993-remaining-numeric-parse-migration-20261213.md
?? src/app/api/export/sync/__tests__/
?? src/app/api/import/preview/__tests__/
?? src/app/api/multimodal/image/__tests__/image-numeric-T993.test.ts
```

结论：四处业务文件均为 T993 未提交在制品，本任务全程只读，未撞车写操作。
`git diff HEAD` 四文件与 T993 报告 §2 清单逐项吻合（export/sync、import/preview、
multimodal/image 三路由 + pagination.ts 追加 `parseFloatParamStrict`）。

## 2. 改动/新增文件清单（本任务）

| 文件 | 类型 |
| --- | --- |
| `reports/t996-t993-semantics-recheck-20261213.md` | 新增（本报告，唯一落盘产物） |
| `/tmp/t996/verify.ts` + `/tmp/t996/out.txt` | 临时一次性验证脚本与输出（工作区外，不在 src/ 下；保留于 /tmp 供复查，主管可删） |

验证命令：`npx tsx /tmp/t996/verify.ts`（脚本直接 import 工作区 `src/lib/api/pagination.ts`
真实 helper，旧语义按 `git diff HEAD` 还原的原公式复刻）。未改动任何业务/测试文件。

## 3. 逐参数语义表（实测，回复 §5 亦附原始输出）

### 3.1 import/preview `maxRows`（route.ts:31，`parseBoundedIntParam(默认10, 1, 1000)`）

旧公式：`Math.max(1, Math.min(parseInt(raw) || 10, 1000))`

| 输入 | 旧 | 新 | 判定 |
| --- | --- | --- | --- |
| null / `''` / `'   '` / `abc` / `Infinity` / `-Infinity` | 10 | 10 | 一致 |
| `1`/`2`/`3`/`10`/`50`/`1000` | 原值 | 原值 | 一致 |
| `1001`/`999999`/`999999999`/`1024.9` | 1000 | 1000 | 一致 |
| `-5` | 1 | 1 | 一致 |
| `3.9` / `2.9` | 3 / 2 | 3 / 2 | 一致（trunc） |
| `0x10` | 16 | 16 | 一致 |

**语义变化（均为报告 §3.1 已声明）：**

| 输入 | 旧 | 新 | 说明 |
| --- | --- | --- | --- |
| `0` / `-0` / `0.5` | 10 | 1 | 声明的收紧（报告含任务单笔误订正） |
| `20abc` | 20 | 10 | **任务单点名项，复核通过：已声明收紧** |
| `10abc` / `0.5abc` | 10 / 10 | 10 / 10 | 数值巧合一致（实测确认） |
| `1e3` | 1 | 1000 | 声明的语义变化 |

### 3.2 export/sync `page` / `pageSize`（route.ts:109-131 本地 wrapper；GET:239-240、POST:351-352 共用）

旧公式（GET）：`raw ? parseInt(raw,10) : undefined`，再 `x && x > 0 ? x : undefined` 兜底；
旧公式（POST body）：`body.page && body.page > 0 ? body.page : undefined`（不截断、不钳制）。

**undefined 默认分支复核（任务单点名项）：通过。** 实测 page 与 pageSize 在
null/`''`/`'   '`/`abc`/`0`/`-0`/`-5`/`Infinity`/`-Infinity` 全部 → undefined，与旧一致；
合法值 `1`…`999999999` 原值透传一致；`2.9`/`3.9` 截断一致。

| 输入 | page 旧 → 新 | 判定 | pageSize 旧(路由层) → 新 | 判定 |
| --- | --- | --- | --- | --- |
| `10abc` | 10 → undefined | **已声明收紧** | 10 → undefined | **已声明收紧** |
| `20abc` | 20 → undefined | **已声明收紧** | 20 → undefined | **已声明收紧** |
| `1e3` | 1 → 1000 | **已声明** | 1 → 1000 | **已声明** |
| `1001` / `999999` / `1024.9` | 透传 → 透传 | 一致 | 透传 → 钳 1000 | **已声明新增钳制**（task-repository.ts:392 `FETCH_TASKS_MAX_PAGE_SIZE=1000`，仓储层旧亦钳 1000，端到端一致） |
| `0.5` | **undefined → 1** | ⚠️ **见 D1（未声明）** | **undefined → 1** | ⚠️ **见 D1** |
| `0x10` | undefined → 16 | ⚠️ **见 D3（报告称 page 一致，不符）** | undefined → 16 | ⚠️ **见 D3** |

POST body 数字口径：`2.9` 旧直通 2.9 → 新截断 2（报告 §3.2 表外，仅 3.2 实现要点外溢，
归 D5）；`100000` pageSize 旧路由透传（仓储钳 1000）→ 新路由钳 1000，端到端一致（已声明）。

### 3.3 multimodal/image `maxSize` / `quality`（route.ts:143/152）

旧公式：maxSize `raw ? parseInt(raw,10) : 10MB`，判定 `isNaN || ≤0 → success:false`；
quality `raw ? parseFloat(raw) : 0.8`，判定 `isNaN || <0 || >1 → success:false`。

**错误文案复核（任务单点名项）：通过。** 当前 route.ts:148 `'Invalid maxSize value'`、
route.ts:157 `'Invalid quality value (must be between 0 and 1)'`，与 `git show HEAD` 原文
（行 144/152）逐字相同；`{ success: false, error }` 返回外形未变；判定顺序
（maxSize → compress → quality）未变。

| 输入 | maxSize 旧 → 新 | 判定 | quality 旧 → 新 | 判定 |
| --- | --- | --- | --- | --- |
| null / `''` | 10MB → 10MB | 一致 | 0.8 → 0.8 | 一致 |
| `abc` / `Infinity` | NaN → NaN（→400 同文案） | 一致 | NaN → NaN（→400） | 一致 |
| `1024`/`1024.9`/`3.9` | 1024/1024/3 | 一致 | 3.9 原值 | 一致 |
| `0`/`-5` | →400 | 一致 | 0 合法；>1/<0 →400 | 一致 |
| `10abc`/`20abc`/`0.5abc` | 静默通过 → NaN→400 | **已声明收紧** | 0.5 静默通过 → NaN→400 | **已声明收紧** |
| `1e3` | 1 通过 → 1000 通过 | **已声明** | 1000→400 → 1000→400 | 一致 |
| `999999999` | 通过 → 通过 | 一致 | — | — |
| `'   '`（纯空白） | **NaN→400 → 10MB 通过** | **已声明**（报告 §3.3） | **NaN→400 → 0.8 通过** | ⚠️ **见 D2：报告仅声明 maxSize 行，quality 纯空白未单列声明** |
| `0x10` | 0→400 → 16 通过 | ⚠️ **见 D3** | 0 通过 → 16→400 | ⚠️ **见 D3（方向相反：旧过新拒）** |
| `Infinity` / `-Infinity` | NaN→400 → NaN→400 | 一致（最终拒绝） | ±Infinity→400 → NaN→400 | 一致（中间值不同，最终 400 相同；归 D6） |

## 4. 发现的漂移清单（只记录，不修复）

| # | 位置 | 输入 → 旧 → 新 | 类型 | 影响 |
| --- | --- | --- | --- | --- |
| D1 | export/sync route.ts:109-131 wrapper（`min:1` 钳制先于 ≤0 检查） | `'0.5'` → undefined（parseInt=0，`0 && …` 短路）→ **1**（Number=0.5，trunc=0 后钳下界 1，且 `Number(raw)<=0` 为 false 不落 undefined） | **真漂移，未声明**：报告 §3.2 称 `0`/负数一致，`0.5` 不在表内；报告 §6.2 的「逐点等价」不涵盖 (0,1) 区间 | page/pageSize 由「回落默认（1/100）」变「显式 1」；pageSize=1 与默认 100 差异可见 |
| D2 | multimodal/image route.ts:152（quality） | `'   '` → NaN → 400 → **0.8 通过** | **未声明子项**：报告 §3.3 纯空白行仅写 maxSize；quality 同机制同方向但报告未单列 | 错误变默认，方向与报告所述 maxSize 同 |
| D3 | 全仓 Number() 语义外溢 | `'0x10'`：page undefined→16（报告 §3.2 称 page「一致」，实测不符）；maxSize 0→400 变 16 通过；quality 0 通过变 16→400 | **未声明漂移**：报告仅声明 pageSize 的 `0x10`（§3.2 表）与 import/preview 的 `0x10` 一致（§3.1）；page/maxSize/quality 的 `0x10` 变化未声明 | 三处：两处由拒变过、一处由过变拒 |
| D4 | T993 报告 §7.2 vs wrapper 实测 | POST body `page:true`：报告称「旧 `>0` 恒 false → undefined，新 `Number(true)=1`」；实测：旧 POST 公式 `true && true>0` → **true**（透传给 fetchTasks，非 undefined）；新 wrapper `Number(true)=1` 但先经 helper 得 1、再 `Number(true)<=0` 为 false → **1**。实测 NEW=undefined 不成立、新旧均非 undefined | **报告判定有误**（非代码漂移）：boolean 输入旧为 `true`、新为 `1`，仍有差异（true vs 1），结论「存在 1 与 undefined 的差异」不准 | 仅报告表述问题；病态输入，仓储层另有兜底 |
| D5 | export/sync POST body 浮点 | `2.9` → 旧直通 2.9 → 新截断 2 | 中间值变化，报告 §3.2 注记区未单列 POST 浮点；最终分页行为等价（仓储层按整数页） | 无可见端到端差异 |
| D6 | multimodal quality ±Infinity | 旧 ±Infinity → 400；新 NaN → 400 | 中间值不同、最终拒绝与文案相同 | 无可见差异 |

**总评**：报告 §3 三表的主体结论（缺失/空串/`abc`/`0`/负数/超上界/`10abc`/`1e3`）
与实测逐项吻合，任务单点名三项全部成立。未声明漂移集中在报告表格未覆盖的边角输入
（`0.x`、`0x10` 跨参数外溢、quality 纯空白），均为「Number() 整串语义」的必然副作用，
非实现错误；按任务单只记录，由主管决定是否补声明或加白名单。

## 5. 实跑命令与输出摘要

### 5.1 一次性验证脚本（代表性输入全量实跑，28 输入 × 4 参数组 + POST body 型）

命令：`npx tsx /tmp/t996/verify.ts`（脚本路径与内容见 §2；旧公式按 git diff 还原，
新值直调工作区 `pagination.ts` 真实 helper，export/sync 的 wrapper 按 route.ts:107-131 逐行复刻）。

真实输出（节录，`DIFF` 行全量；完整输出留 `/tmp/t996/out.txt`）：

```
=== import/preview maxRows: OLD vs NEW ===
input="0" OLD=10 NEW=1 DIFF
input="-0" OLD=10 NEW=1 DIFF
input="0.5" OLD=10 NEW=1 DIFF
input="20abc" OLD=20 NEW=10 DIFF
input="1e3" OLD=1 NEW=1000 DIFF
（其余 23 例 SAME：null/''/'   '/'abc'/-5/1/2/3/3.9/2.9/10/50/1000/1001/999999/999999999/10abc/0.5abc/0x10/'  42  '/1024.9/±Infinity）

=== export/sync page: OLD vs NEW ===
input="0.5" OLD=undefined NEW=1 DIFF
input="20abc" OLD=20 NEW=undefined DIFF
input="10abc" OLD=10 NEW=undefined DIFF
input="1e3" OLD=1 NEW=1000 DIFF
input="0x10" OLD=undefined NEW=16 DIFF
（其余 SAME，含 null/''/'   '/'abc'/'0'/'-0'/'-5' → undefined 全部一致）

=== multimodal maxSize: OLD vs NEW ===
input="   " OLD=NaN NEW=10485760 DIFF
input="20abc" OLD=20 NEW=NaN DIFF
input="10abc" OLD=10 NEW=NaN DIFF
input="0.5abc" OLD=0 NEW=NaN DIFF
input="1e3" OLD=1 NEW=1000 DIFF
input="0x10" OLD=0 NEW=16 DIFF

=== multimodal quality: OLD vs NEW ===
input="   " OLD=NaN NEW=0.8 DIFF
input="20abc" OLD=20 NEW=NaN DIFF
input="10abc" OLD=10 NEW=NaN DIFF
input="0.5abc" OLD=0.5 NEW=NaN DIFF
input="0x10" OLD=0 NEW=16 DIFF
input="Infinity" OLD=Infinity NEW=NaN DIFF
input="-Infinity" OLD=-Infinity NEW=NaN DIFF

=== export/sync POST body non-string inputs ===
input=true (boolean) OLD-post=true NEW=undefined NEWpageSize=undefined
input=2.9 (number) OLD-post=2.9 NEW=2 NEWpageSize=2
input="50" (string) OLD-post=50 NEW=50 NEWpageSize=50
（false/{}/[]/0/-3 均为 undefined，两边 SAME；100000 pageSize NEW=1000 为已声明钳制）
```

注：POST body 行 `input=true NEW=undefined` 经 `node -e` 独立复核确认无误——
helper 对 boolean 在 `Number.isFinite(true)=false` 处即落哨兵 -1（wrapper 的
`Number(raw)<=0` 检查到不了），故 NEW=undefined 为真实源码行为；此与 T993 报告
§7.2「新为 Number(true)=1」的推演相反（见 §4 D4）。脚本输出与源码逐行推演一致。

### 5.2 T993 三个新增测试文件实跑

命令：
```
npx vitest run src/app/api/multimodal/image/__tests__/image-numeric-T993.test.ts \
  src/app/api/export/sync/__tests__/sync-pagination-T993.test.ts \
  src/app/api/import/preview/__tests__/preview-maxrows-T993.test.ts
```

真实结果（2026-12-13 22:43，vitest v4.1.12）：
```
✓ src/app/api/export/sync/__tests__/sync-pagination-T993.test.ts (25 tests)
✓ src/app/api/import/preview/__tests__/preview-maxrows-T993.test.ts (21 tests)
✓ src/app/api/multimodal/image/__tests__/image-numeric-T993.test.ts (23 tests)
Test Files  3 passed (3)
     Tests  69 passed (69)
  Duration  2.66s
```
与 T993 报告 §4.1 声称的「3 passed (3) / 69 passed (69)，21+25+23」**完全一致，无编造**。
（本任务未重跑报告 §4.2 的 10 文件/362 例与 §4.3 tsc——超出 T996 任务单范围；
D1/D2/D3 的边角输入不在既有 69 例覆盖内，故测试全绿与漂移并存，非矛盾。）

## 6. 遗留项（不在本任务范围，供主管裁决）

1. D1/D3 是否补入 T993 报告声明、或在 wrapper/helper 加 `0x` 拒绝与 (0,1) 区间处理 —— 需主管排期（本任务禁改）。
2. D4 为报告 §7.2 表述订正，建议主管在统一提交时顺手修正报告该段（真实差异为旧 `true` / 新 undefined，而非报告所述旧 undefined / 新 1）。
3. T993 报告 §7.1 的既有失败（`route.auth.test.ts` 2 例、`route.test.ts` 陈旧 mock）未在本任务复跑——
   任务单只要求实跑 T993 新增三文件；如需独立复核该既有失败结论，建议另立小任务。
4. 临时脚本 `/tmp/t996/verify.ts` 与输出 `/tmp/t996/out.txt` 留在工作区外，主管可删；如需归档建议由主管决定迁入 `scripts/`（本任务为新增脚本命名与 T997 互斥，未自作主张落盘）。
�盘）。
