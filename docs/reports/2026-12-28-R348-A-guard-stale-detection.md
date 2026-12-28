# R348-A：守卫豁免腐化检测（死豁免自愈 + 清单漂移检测）

- **日期**：2026-12-28
- **执行者**：R348-A（子代理）
- **基线提交**：`51f7a8d8dc`（main，任务书提交 `4c75762373` 之后）
- **性质**：代码优化 / 新功能（只加检测与报告，**不改任何既有豁免条目**）
- **状态**：实现完成，全部验收命令实跑通过；**未自行提交**（按任务书要求）

---

## 一、问题根因

### 1.1 直接根因：豁免清单腐化，且此前**没有任何机器检测**

质量门禁脚本用「豁免清单」把已知问题挡在门外：

| 脚本 | 清单 | 条目数 |
|---|---|---|
| `scripts/check-numeric-parse.mjs` | `AUTO_EXEMPT_FILES` | 11 |
| `scripts/check-image-loading.mjs` | `FILES`（附加清单） | 9 |

这类清单的**唯一价值**在于「挡住某个具体的坏味道」。一旦它所指向的问题被修好，
条目却还留在清单里，这条豁免就从「有意义的例外」退化成「一个空白通行证」——
它不再挡住任何东西，却仍然**占着一条豁免名额**，并让守卫的约束力被无声稀释。

更糟的是：**「清单是否还与现实一致」此前完全没有机器检测**。
门禁只关心「有没有新的未豁免违规」，从不会回头问「这 11 条豁免还有效吗」。
于是形成闭环：

```
迁移完成 → 条目无人清理 → 清单腐化 → 守卫约束力下降 → 无人察觉 → 继续腐化
```

这是典型的「只有人记得清理才看得见」的历史教训复发点。

### 1.2 实测基线（本代理独立复核，非照抄 R347 结论）

R348-A 在真实仓库实测：

- **`AUTO_EXEMPT_FILES` 11/11 条全部腐化**：11 个文件全部存在、全部在扫描范围内，
  但**真实代码行上 0 处裸 `parseInt`/`parseFloat` 命中**。
  （`src/app/api/vitals/route.ts` 与 `src/app/api/web-vitals/route.ts` 里
  确有两处 `parseInt` 字面量，但**都在注释里** —— 本实现的词法层已剥离注释，
  因此不算命中，符合「排除注释」的判定口径。）
- **`FILES` 附加清单（9 条）当前 0 条漂移**：9 条全部仍被 `discoverImageFiles()` 自动发现到。
  但自动发现还额外覆盖 **17 个未登记文件**（26 discovered vs 9 declared），
  说明两套口径确实并存、确实需要一致性检测机制来盯住漂移。

### 1.3 为什么「先检测、后清理」而不是直接删

清理豁免是**破坏性操作**：删掉一条 `AUTO_EXEMPT_FILES` 后，守卫会立刻开始对
该历史文件判红 —— 而这些文件里可能还有别的（非裸解析的）违规没被迁移完。
历史教训也明确提示过：豁免条目按**整条路径精确匹配**，路径基准一变就失配，
盲删极易造成「门禁突然变红」的事故。

所以本次的处置是：**把腐化变成机器可检测、可自动收敛的机制**，而不是靠人记得清理。
检测 + 报告 + 建议命令 → 人工裁定 → 再删。**绝不自动删除。**

---

## 二、变更文件清单

| 文件 | 状态 | 说明 |
|---|---|---|
| `scripts/lib/guard-stale.mjs` | **新增** | 共享纯函数库：死豁免判定、清单漂移判定、报告渲染 |
| `scripts/check-numeric-parse.mjs` | 修改 | 新增死豁免检测 + `--check-stale` / `--prune-stale` + JSON stale 字段 |
| `scripts/check-numeric-parse.test.mjs` | 修改 | 新增 16 条 R348-A 用例（含反向证明） |
| `scripts/check-image-loading.mjs` | 修改 | 新增 `detectFilesDrift()` + CLI 末尾漂移报告 |
| `scripts/check-image-loading.test.mjs` | 修改 | 新增 6 条 R348-A 用例；fixture 需一并复制共享库 |

**未改动**（遵守任务书边界）：`scripts/run-quality-gates.mjs`、`scripts/ci/**`、
`CI-GATE-REGISTRY.json`、`.github/workflows/**`、`src/**`、
`7zi-frontend/**`、`7zi-backend/**`、已有 `docs/**` 文件。
本报告是 `docs/reports/` 下**唯一新增**的文件。

**零新增依赖**：只使用 `node:fs` / `node:path` / `node:url` 等内置模块；
未改 `package.json` / lockfile。

---

## 三、实现要点

### 3.1 共享库 `scripts/lib/guard-stale.mjs`

两个与具体守卫解耦的纯函数（无 IO，便于隔离单测）：

```js
detectStaleExemptions(entries)   // 判定哪些豁免条目已腐化
detectListDrift(declared, discovered)  // 判定两份口径之间的漂移
```

**腐化判定口径（逐条独立判定，先到先得）**：

| 原因 | 含义 |
|---|---|
| `file-missing` | 条目指向的文件在仓库里已不存在 |
| `not-scanned` | 文件还在，但已不在守卫的扫描范围内（搬家/改名/不再匹配 route 规则） |
| `no-hits` | 文件仍在扫描范围内，但**真实代码行**上已无任何命中 |

`no-hits` 是最关键的一条：某条豁免当初存在的**唯一理由**就是「该文件里有裸解析」，
现在裸解析清零 → 豁免已不承担任何作用 → 腐化。

「真实代码行」由既有的 `scanContent()` 判定 —— 它用 `stripLine()` 逐行剥离
注释（行内 `//`、跨行块注释）与字符串/模板字面量字面量部分，
所以**注释里的 `parseInt(...)` 字面量不算命中**，这正是
`vitals/route.ts` 与 `web-vitals/route.ts` 被正确判为腐化的原因。

### 3.2 `check-numeric-parse.mjs`：豁免自愈

新增导出：

- `detectStaleAutoExemptions(root, overrides)` —— 逐条评估 `AUTO_EXEMPT_FILES`，
  返回 `{ stale, active }`。
- `computeExitCode(result, opts)` —— 退出码计算抽成纯函数（便于单测断言两种口径）。
- `formatPruneSuggestion(info)` —— 渲染「建议删除清单」，**输出全部以 `#` 注释行**。

新增 CLI 参数：

| 参数 | 行为 |
|---|---|
| （无参数）/ `--json` / `--check` | **与现状完全一致**：腐化豁免**仅报告**，JSON 里体现 `staleExemptions`，**不影响退出码** |
| `--check-stale` | 存在腐化豁免 → **退出码非 0**（CI 可把腐化当门禁）；输出为 JSON（机器可读） |
| `--prune-stale` | **只打印**建议删除的腐化清单 —— **不落盘、不自动删除** |

JSON 输出新增字段（**新增，不改动既有字段**）：
`staleExemptions` / `activeExemptions` / `staleExemptionCount`。

### 3.3 为何默认行为保持向后兼容（关键设计点）

**核心原则：新增能力一律「默认关闭、显式开启」。**

1. **退出码路径完全未变**：`computeExitCode()` 里腐化判定被 `opts.checkStale` 门控，
   默认 `undefined` → falsy → 腐化不影响退出码。
   现有门禁 `numeric-parse-guard` 走的正是 `node scripts/check-numeric-parse.mjs --json`，
   其退出码语义与改动前**逐位一致**（只看 `violations`）。
2. **`ok` 字段未变**：`runCheck()` 返回的 `ok` 仍只由 `violations.length === 0` 决定。
   `staleExemptions` 是**新增的旁路字段**，不参与 `ok` 计算 ——
   这保证任何依赖 `ok` / `exitCode` 的下游消费者都不会被突然变红。
3. **只增不改**：既有导出（`scanContent` / `runCheck` / `parseArgs` / `ALLOWLIST` /
   `AUTO_EXEMPT_FILES` / `PAGINATION_LIBS` / `SCAN_TREES`）签名与语义全部保持；
   `runCheck` 只是**多返回**了两个字段。既有 27 条单测全部原样通过（基线用例 27/27 绿）。
4. **不自动删除**：腐化条目绝不从 `AUTO_EXEMPT_FILES` 里移除 ——
   删除豁免是破坏性操作（会让守卫突然对历史文件变红），须人工裁定。
   `--prune-stale` 的输出**全部是 `#` 注释行**，且单测断言「仓库里不得出现任何新增的
   落盘清单文件」与「源码里的 `AUTO_EXEMPT_FILES` 条目不得被自动删除」。
5. **image-loading 侧完全无退出码变化**：漂移报告只追加到 stdout 末尾，
   `process.exit(result.fail ? 1 : 0)` 逻辑一字未动。

### 3.4 `check-image-loading.mjs`：清单漂移检测

新增导出 `detectFilesDrift(root, opts)`，返回：

- `declaredMissing` —— 附加清单 `FILES` 里的条目**在自动发现结果中已不存在**
  （文件已删，或该文件已不再使用 `next/image`）。→ **仅报告**，不判红。
- `discoveredUndeclared` —— 自动发现但**未登记**在 `FILES` 里的文件。→ **仅信息**，不判红
  （自动发现本就是覆盖面主口径，`FILES` 本就是「附加」清单，未登记不是缺陷）。

CLI 在报告末尾追加漂移区块 + 一句「不影响退出码」的说明。

### 3.5 反向证明（回归有效性）

任务书要求：构造「已迁移干净的文件」+「仍含裸解析的文件」，证明检测能区分二者，
且**必须在修复前是失败/未定义的**。

**修复前**：`detectStaleAutoExemptions` 不存在（连函数都没有），
`detectStaleExemptions` 也不存在 —— 该用例**无法编写**（import 即失败）。

**修复后**（用例已通过）：

```
R348-A 反向证明: 死豁免检测区分「已迁移干净的文件」与「仍含裸解析的文件」
  fixture:
    src/app/api/tasks/route.ts    → 已迁移干净（parseBoundedIntParam helper）
    src/app/api/ratings/route.ts  → 仍含裸解析（parseInt(raw, 10)）
  断言:
    stale.length === 1
    stale[0].file === 'src/app/api/tasks/route.ts'
    stale[0].reason === 'no-hits'
    active.map(f) === ['src/app/api/ratings/route.ts']
    active[0].hits === 1
```

另有配套用例证明「注释/字符串里的字面量不算命中」（`vitals` 形态），
以及 `file-missing` / `not-scanned` 两种腐化原因各自能被正确区分。

---

## 四、验收命令与实测输出

以下全部**实跑**（2026-12-28，仓库 `/root/.openclaw/workspace`）。

### 4.1 `node scripts/check-numeric-parse.mjs --check` → **exit 0**（默认向后兼容）

```
exit=0
```

> 无参数、`--json`、`--check` 三种口径下，只要没有未豁免命中，退出码一律为 0 ——
> **腐化豁免不判红**（有专门单测 `R348-A: CLI 默认（--check）与无参数退出码均为 0` 锁定）。

### 4.2 `node scripts/check-numeric-parse.mjs --check-stale` → **exit 1** + 11 条 stale

```
exit=1
FAIL: 11 条腐化豁免（stale）—— 清单已与现实脱节，请人工裁定后清理（可用 --prune-stale 打印建议清单）。
```

JSON 输出的 stale 列表（`staleExemptionCount = 11`，`activeExemptions = []`）：

| # | 路径 | 腐化原因 |
|---|---|---|
| 1 | `src/app/api/analytics/metrics/route.ts` | `no-hits` |
| 2 | `src/app/api/feedback/route.ts` | `no-hits` |
| 3 | `src/app/api/ratings/route.ts` | `no-hits` |
| 4 | `src/app/api/tasks/route.ts` | `no-hits` |
| 5 | `src/app/api/export/jobs/route.ts` | `no-hits` |
| 6 | `src/app/api/vitals/route.ts` | `no-hits` |
| 7 | `src/app/api/rate-limit/route.ts` | `no-hits` |
| 8 | `src/app/api/web-vitals/route.ts` | `no-hits` |
| 9 | `src/app/api/export/sync/route.ts` | `no-hits` |
| 10 | `src/app/api/import/preview/route.ts` | `no-hits` |
| 11 | `src/app/api/multimodal/image/route.ts` | `no-hits` |

> **11/11 条全部腐化**（任务书预期「≥9 条」，实测 11 条，与主管结论一致）。

### 4.3 `node scripts/check-image-loading.mjs` → **exit 0**，报告含漂移信息

```
exit=0
...
checked=33 failures=0

附加清单 vs 自动发现 —— 漂移:
  附加清单中已不在自动发现结果里的条目（0）:
  自动发现但不在附加清单里的文件（17，仅信息）:
    - 7zi-frontend/src/app/design-system/guidelines/page.tsx
    - 7zi-frontend/src/components/OptimizedImage.tsx
    - 7zi-frontend/src/components/ui/LazyImage.tsx
    - src/components/LazyLoadImage.tsx
    - src/components/MemberCard.tsx
    - src/components/OptimizedImage.tsx
    - src/components/SearchFilter.tsx
    - src/components/TaskBoard.tsx
    - src/components/TaskBoardSearch.tsx
    - src/components/UserProfile/UserProfile.tsx
    - src/components/UserSettings/AvatarUpload.tsx
    - src/components/dashboard/RoomParticipantList.tsx
    - src/components/meeting/MeetingRoom.tsx
    - src/components/mobile/TaskCardMobile.tsx
    - src/components/multimodal/ImageUploader.tsx
    - src/components/room/ParticipantList.tsx
    - src/components/shared/ui.tsx
注：漂移为**信息性报告**，不影响退出码（清除附加清单属破坏性操作，须人工裁定）。
```

> `declaredMissing = 0`（9 条附加清单条目当前均仍被自动发现到，无腐化）；
> `discoveredUndeclared = 17`（自动发现覆盖面本就大于附加清单，属预期）。

### 4.4 `node scripts/ci/run-script-tests.cjs` → **`# fail 0`**

```
1..443
# tests 507
# suites 10
# pass 507
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 55349.264318
```

> 其中 `check-numeric-parse.test.mjs` 43 条（基线 27 条 → 新增 16 条 R348-A 用例）、
> `check-image-loading.test.mjs` 24 条（基线 18 条 → 新增 6 条 R348-A 用例）全绿；
> 其余历史用例**无一条被改动或跳过**。
>
> **回归验证（把新增测试文件 stash 掉、只留实现）**：
> `check-numeric-parse.test.mjs` 基线 27 条仍 **27/27 全绿** ——
> 说明本次实现**没有破坏任何既有语义**（既有测试原样通过）。
> `check-image-loading.test.mjs` 基线 18 条此时 6 条红 ——
> 原因是该测试的隔离方案是「把被测脚本**单独复制**到 tmp 仓库跑」，
> 而新实现引入了 `scripts/lib/guard-stale.mjs` 依赖，tmp 仓库里没有该文件。
> 处置：已在测试 fixture 中**一并复制共享库**（`SOURCE_LIB`），恢复全绿。
> 这是一次**已知的耦合代价**（被测脚本不再能单文件复制隔离），
> 已在测试代码中显式注释说明，后续若有新的守卫脚本依赖 `scripts/lib/`，
> 同样需要复制该目录。

### 4.5 `node scripts/run-quality-gates.mjs --only numeric-parse-guard,image-loading-guard` → **2/2 PASS**

```
质量门禁执行器（R337-C）— 2026-12-28T14:33:36.215Z
模式：--only numeric-parse-guard,image-loading-guard

门禁 id                    状态    耗时        标题
------------------------------------------------------------------------------
numeric-parse-guard      PASS  348ms     裸数值解析守卫（check-numeric-parse --json）
image-loading-guard      PASS  630ms     next/image 加载属性守卫（check-image-loading）

失败摘要：
（无失败门禁）

汇总：共 2 道，通过 2，失败 0，跳过 0
exit=0
```

> **两道既有门禁依然绿** —— 新参数默认值没有把门禁弄红。

### 4.6 附加实测：`node scripts/check-numeric-parse.mjs --prune-stale` → **exit 0，只打印不落盘**

```
# R348-A：建议删除的腐化豁免清单（本命令只打印，不写任何文件）
# 腐化条目数：11

# 建议从 scripts/check-numeric-parse.mjs 的 AUTO_EXEMPT_FILES 中删除下列条目：
#   src/app/api/analytics/metrics/route.ts  [no-hits]
#   src/app/api/feedback/route.ts  [no-hits]
#   src/app/api/ratings/route.ts  [no-hits]
#   src/app/api/tasks/route.ts  [no-hits]
#   src/app/api/export/jobs/route.ts  [no-hits]
#   src/app/api/vitals/route.ts  [no-hits]
#   src/app/api/rate-limit/route.ts  [no-hits]
#   src/app/api/web-vitals/route.ts  [no-hits]
#   src/app/api/export/sync/route.ts  [no-hits]
#   src/app/api/import/preview/route.ts  [no-hits]
#   src/app/api/multimodal/image/route.ts  [no-hits]

# 人工确认后再手动编辑 AUTO_EXEMPT_FILES；本脚本不会替你改文件。
exit=0
```

> 输出**全部为 `#` 注释行**（单测断言「除注释外不应有任何输出行」），
> 未写入任何文件（单测断言「仓库里不得出现任何新增的落盘清单文件」），
> 源码中的 11 条 `AUTO_EXEMPT_FILES` 条目**一条未删**（单测逐条断言仍在）。

---

## 五、建议删除的腐化豁免清单（供主管裁定）

**R348-A 不自行删除任何条目**（删除属破坏性操作，须人工裁定）。
以下 11 条经**机器实测**确认已腐化（原因均为 `no-hits` —— 文件存在、在扫描范围内、
但真实代码行上已无任何裸 `parseInt`/`parseFloat` 命中）：

1. `src/app/api/analytics/metrics/route.ts`
2. `src/app/api/feedback/route.ts`
3. `src/app/api/ratings/route.ts`
4. `src/app/api/tasks/route.ts`
5. `src/app/api/export/jobs/route.ts`
6. `src/app/api/vitals/route.ts`
7. `src/app/api/rate-limit/route.ts`
8. `src/app/api/web-vitals/route.ts`
9. `src/app/api/export/sync/route.ts`
10. `src/app/api/import/preview/route.ts`
11. `src/app/api/multimodal/image/route.ts`

**删除前建议确认**（防止「删了之后门禁突然变红」）：

- 这 11 个文件在删条目后**是否会立刻产生未豁免违规**？
  实测：**不会** —— 这正是它们被判为 `no-hits` 的前提
  （若文件里有裸解析，会被判为 `active` 而非 `stale`）。
- 删除的副作用是**覆盖面收窄**：以后这些文件若重新引入裸解析，将**立即**被门禁报出。
  这正是本次清理的收益 —— 把「沉默的空白通行证」换成「真实的约束力」。
- 建议同时把 `--check-stale` 接入 CI 硬门（属 C 路 / CI 接线职责，
  **本任务未改 `scripts/run-quality-gates.mjs` / `scripts/ci/**` / `.github/workflows/**`**）。

**image-loading 侧**：`FILES` 附加清单当前 `declaredMissing = 0`，**无需清理**；
17 个「自动发现但未登记」的文件属预期状态（自动发现是覆盖面主口径），
如需登记可另行裁定。

---

## 六、交付说明

- 按任务书要求**未自行提交**（未执行 `git add` / `git commit` / `git checkout` /
  `git reset` / `git clean` / 任何 push）。
- 工作区变更仅限第二节列出的 5 个文件（+ `scripts/lib/` 新目录）。
  `git status` 中的 `M botmem` 为**本任务开始前既已存在**的变更，与本任务无关。
- 本报告为 `docs/reports/` 下**唯一新增**文件，未改动任何已有 `docs/**` 文件。

### 交接给主管 / C 路的事项

1. **裁定**：是否删除上述 11 条腐化豁免（建议：可安全删除，实测无立即违规）。
2. **CI 接线**（C 路）：把 `--check-stale` 接入硬门，
   使「豁免腐化」从「靠人记得清理」变成「CI 自动拦」。
   注意：接线前需先清理完现有 11 条，否则该门禁会立即红。
3. **`scripts/lib/guard-stale.mjs`** 是共享库，后续其他守卫脚本
   （如 `check-enum-param` / `check-i18n-keys` 等若有豁免清单）可直接复用。
