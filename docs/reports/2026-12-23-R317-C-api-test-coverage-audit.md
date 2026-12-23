# R317-C 报告：API 路由契约测试覆盖审计工具（`scripts/audit-api-test-coverage.mjs`）

> 日期：2026-12-23（Asia/Shanghai）
> 任务书：`DEV_TASKS_20261223_2213_R317.md` → R317-C「新功能开发 + 文档更新 + 测试编写」
> 交付物：`scripts/audit-api-test-coverage.mjs`、`scripts/audit-api-test-coverage.test.mjs`、`docs/INDEX.md`（登记）、`CHANGELOG.md`（追加）、本报告
> 版本口径不变：根 `package.json` = **1.14.4**（唯一事实源），**本轮未 bump 版本号**。

---

## 1. 背景与缺口

主管在 R317 任务书中定位的**缺口 3**：「缺少『零测试路由』的自动审计能力」。

此前每次排查零测试路由都要临时写 shell 脚本枚举（一次性的、不可复现的、不可进 CI 的），
仓库内没有可持续回归的审计器，也没有 CI 门禁能阻止新路由零测试入场。

R317-C 交付一个**只读**审计器，把这件事固化为可复现的工具 + CI 门禁：

- 扫描两处路由根：`src/app/api/**`（后端根仓）与 `7zi-frontend/src/app/api/**`（前端子应用）；
- 对每个 `route.ts` 判定是否具备契约测试；
- 输出总数 / 已覆盖数 / 零测试清单（按子树分组），支持 JSON / Markdown / CI 门禁三种消费方式。

---

## 2. 脚本用法

```
node scripts/audit-api-test-coverage.mjs [选项]

选项:
  (默认)      人类可读文本输出（总数 / 已覆盖 / 零测试清单，按子树分组）
  --json      机器可读 JSON 输出（stdout）
  --markdown  Markdown 报告输出（stdout）
  --out <f>   Markdown 报告写入文件 <f>（隐含 --markdown）
  --check     CI 门禁模式：存在零测试路由时打印清单并以 exit 1 结束
  --root <d>  指定仓库根目录（默认：当前工作目录）
  -h, --help  显示本帮助

退出码:
  0  全部路由均具备契约测试（--check 门禁通过）/ 非 --check 模式正常完成
  1  存在零测试路由（仅 --check 模式）
  2  用法错误 / 运行错误（根目录不存在、输出文件不可写等）
```

### 2.1 判定口径

一个路由「具备契约测试」当且仅当满足以下之一（**同级** = 与 `route.ts` 同目录）：

- **A.** 同级存在 `__tests__/` 目录，且其中（递归）至少含一个 `*.test.ts` / `*.spec.ts` 文件；
- **B.** 同级存在 `route.test.ts` 文件。

### 2.2 扫描范围与排除

- 只认 `route.ts`（Next.js 路由入口约定；两处路由根均为 TS 实现，故不认 `route.js` / `route.tsx`）；
- 排除目录：`node_modules`、`.git`、`.next`、`dist`、`out`、`coverage`、`build`；
- 排除 `__tests__/**` 内部（Next.js 不会把 `__tests__` 内的 `route.ts` 当作路由入口）。

### 2.3 刻意收窄的局限（宁红勿绿）

1. **父级共享 `__tests__` 不算覆盖** —— 口径保守，只认同级，避免「一个测试目录覆盖一片路由」的伪覆盖；
2. **不解析测试内容** —— 仅按文件名与目录约定判定存在性，不校验用例是否真的打到了该路由；
3. **只认 `route.ts`** —— 若将来引入 JS 实现路由需扩口径；
4. `__tests__/` 存在但里面没有 `*.test.ts` / `*.spec.ts`（例如只有 helper）→ 判为**未覆盖**，并在 `detail` 字段注明。

---

## 3. 自测结果

自测文件：`scripts/audit-api-test-coverage.test.mjs`（21 例）
框架：`node:test` + `node:assert/strict`，零新增依赖（沿用 `scripts/check-numeric-parse.test.mjs` 范式）。
**样本仓库建在系统临时目录（`os.tmpdir()`），完全不依赖真实仓库当前状态** —— 真实仓会随其它 worker（R317-A/B）的在制品变化，依赖它会让自测不可复现。

实测命令与原始输出：

```
$ node --test scripts/audit-api-test-coverage.test.mjs
...
1..21
# tests 21
# suites 0
# pass 21
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 3040.531342
```

覆盖点（逐条）：

| 类别 | 用例要点 |
| --- | --- |
| 判定逻辑 | `__tests__` 含 `.test.ts` → 覆盖；含 `.spec.ts` → 覆盖；同级 `route.test.ts` → 覆盖（`via=sibling-test-file`）；`__tests__` 内只有 helper → **不覆盖**；无测试 → 不覆盖；父级共享 `__tests__` → 不覆盖 |
| 扫描范围 | 排除 `__tests__` 内部、`node_modules`、`notroute.ts`、`route.js`；只收 `route.ts` |
| 计数 | 样本仓库（后端 4 路由 + 前端 2 路由）→ 总数 6 / 已覆盖 3 / 零测试 3；按路由根分别校验（后端 4/2、前端 2/1）；空仓库 → 0/0/0 且 `ok=true` |
| 分组 | 零测试清单按子树首段分组（后端 `c/`、`d/`；前端 `g/`），空仓库无分组 |
| 输出结构 | `--json` 结构含 `ok`/`exitCode`/`totals`/`roots`/`uncovered`/`uncoveredByGroup`，`uncovered` 每项键集合固定；`--markdown --out` 落盘内容含总数表格与清单条目 |
| 退出码 | `--check` 有零测试 → exit 1 且 stdout 含清单；`--check` 全覆盖 → exit 0；非 `--check` 有零测试 → exit 0；`--help` → exit 0；未知参数 / 根目录不存在 → exit 2 |
| 参数解析 | 各开关、`--root`/`--root=`、`--out`/`--out=`、`--out` 隐含 `--markdown`、缺参报错 |

---

## 4. 对真实仓库的审计结论（实测）

### 4.1 文本输出（默认模式）

实测命令：

```
$ cd /root/.openclaw/workspace && node scripts/audit-api-test-coverage.mjs
```

原始输出（**快照时间 2026-12-23 22:23 CST**；R317-A/B 并行在制品会持续改变计数，重复执行请以本命令实测为准）：

```
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 159｜零测试 37（覆盖率 81.1%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 106，零测试 32
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 53，零测试 5
零测试路由清单（按子树分组）：
  [后端根仓 src/app/api]
    - a2a/ （3）
        · a2a/queue/route.ts
        · a2a/registry/[id]/route.ts
        · a2a/registry/route.ts
    - audit/ （1）
        · audit/logs/[id]/route.ts
    - auth/ （3）
        · auth/audit-logs/route.ts
        · auth/me/route.ts
        · auth/refresh/route.ts
    - export/ （2）
        · export/async/route.ts
        · export/jobs/[jobId]/route.ts
    - import/ （1）
        · import/[taskId]/route.ts
    - issues/ （4）
        · issues/[number]/assignees/route.ts
        · issues/[number]/labels/route.ts
        · issues/[number]/route.ts
        · issues/[number]/state/route.ts
    - performance/ （2）
        · performance/alerts/route.ts
        · performance/report/route.ts
    - rca/ （3）
        · rca/analyze/[incidentId]/route.ts
        · rca/knowledge/route.ts
        · rca/propagation/[incidentId]/route.ts
    - reports/ （3）
        · reports/custom/route.ts
        · reports/generate/route.ts
        · reports/templates/route.ts
    - search/ （3）
        · search/autocomplete/route.ts
        · search/history/route.ts
        · search/v2/route.ts
    - v2/ （6）
        · v2/permissions/[permissionId]/route.ts
        · v2/permissions/assign-role/route.ts
        · v2/permissions/audit/export/route.ts
        · v2/permissions/audit/route.ts
        · v2/permissions/remove-role/route.ts
        · v2/permissions/user/[id]/route.ts
    - workflow/ （1）
        · workflow/[id]/versions/settings/route.ts
  [前端子应用 7zi-frontend/src/app/api]
    - ai/ （1）
        · ai/conversations/[id]/archive/route.ts
    - analytics/ （1）
        · analytics/anomalies/route.ts
    - notifications/ （1）
        · notifications/socket/route.ts
    - rooms/ （2）
        · rooms/[id]/members/[memberId]/role/route.ts
        · rooms/[id]/members/[memberId]/route.ts
```

退出码：`0`（默认模式为报告模式，非门禁模式）。

> **计数会随 R317-A/B 推进而下降**（实测观察：22:21 快照 = 38 个零测试 / 覆盖 158；
> 22:23 快照 = 37 / 159；22:26 快照 = 33 / 163 —— 前端已被 R317-B 补到只剩 **1** 个零测试路由）。
> 引用本报告数字时须注明快照时间；需要冻结基线请在 R317-A/B 合入后重跑本命令。

### 4.2 `--check`（CI 门禁）

```
$ node scripts/audit-api-test-coverage.mjs --check
... （同上零测试清单）
$ echo $?
1
```

→ 退出码 **1**，符合约定「存在零测试路由（仅 --check 模式）」。清单已打印到 stdout，便于 CI 日志定位。

### 4.3 `--json`（机器可读，节选头部）

```
$ node scripts/audit-api-test-coverage.mjs --json
{
  "ok": false,
  "exitCode": 1,
  "root": "/root/.openclaw/workspace",
  "generatedAt": "<ISO 时间戳>",
  "totals": {
    "routes": 196,
    "covered": 159,
    "uncovered": 37,
    "coverageRate": 0.8112
  },
  "roots": [
    { "id": "backend",  "label": "后端根仓",   "relRoot": "src/app/api",             "exists": true, "total": 138, "covered": 106, "uncovered": 32 },
    { "id": "frontend", "label": "前端子应用", "relRoot": "7zi-frontend/src/app/api", "exists": true, "total": 58,  "covered": 53,  "uncovered": 5 }
  ],
  "uncovered": [ ... 37 项，每项含 root/route/routeRelToRoot/group/covered/via/detail ... ],
  "uncoveredByGroup": { "backend": { ... }, "frontend": { ... } }
}
```

### 4.3b `--markdown`（报告落盘）

```
$ node scripts/audit-api-test-coverage.mjs --markdown --out /tmp/audit-final.md
✓ 已写入 /tmp/audit-final.md
```

Markdown 结构：总览指标表 → 分路由根表格 → 零测试清单（按子树分组的三级列表）。

### 4.4 结论摘要

| 指标 | 后端根仓 `src/app/api` | 前端子应用 `7zi-frontend/src/app/api` | 合计 |
| --- | --- | --- | --- |
| 路由总数 | 138 | 58 | **196** |
| 已覆盖 | 106 | 53 | **159** |
| 零测试 | 32 | 5 | **37** |
| 覆盖率 | 76.8% | 91.4% | **81.1%** |

**37 个零测试路由**（按子树分组，完整清单见 §4.1 原始输出）：

- 后端 32 个：`a2a/`×3、`audit/`×1、`auth/`×3、`export/`×2、`import/`×1、`issues/`×4、`performance/`×2、`rca/`×3、`reports/`×3、`search/`×3、`v2/`×6、`workflow/`×1
- 前端 5 个：`ai/`×1、`analytics/`×1、`notifications/`×1、`rooms/`×2

与任务书基线（主管手工枚举：**后端称 28 个、前端 7 个**）的**逐条比对**（脚本对拍，非目测）：

对拍命令（把工具输出与任务书清单做集合差）：

```
$ node scripts/audit-api-test-coverage.mjs --json | node -e "…集合差…"
mine 32 task 32
in task not mine: []
in mine not task: []
frontend mine: [ 'ai/conversations/[id]/archive', 'analytics/anomalies', 'notifications/socket',
                 'rooms/[id]/members/[memberId]', 'rooms/[id]/members/[memberId]/role' ]
```

结论：

| 差异 | 原因 |
| --- | --- |
| **后端 32 条与任务书清单逐条完全一致**（差集双向为空） | 任务书正文写「28 个」，但其**清单实际列出 32 条**（`issues/[number]` 系 4 条、`v2/permissions` 系 6 条，原文按行计为 28 是漏计）。工具测得 32 条 = 任务书清单的 32 条，**无一条误报、也无一条漏报** |
| 前端 5 条（较任务书少 2 条） | `agents/learning/[agentId]` 与 `ai/chat/stream` 已在 R317-B 在制品中补上同级 `__tests__/route.test.ts`（实测两处均已存在），故不再计入零测试 |
| 任务书前端清单的 7 条 → 实测 5 条 | 差额恰为上述 2 条被 R317-B 覆盖的路由 |

> 复核方式：`node scripts/audit-api-test-coverage.mjs --json` 的 `uncovered` 数组，逐条与 `DEV_TASKS_20261223_2213_R317.md` §缺口 1 / §缺口 2 的清单做**集合双向差**（脚本对拍，见上），后端差集双向为空。详见 §6 待裁决项 D1。

---

## 5. 改动文件清单

| 文件 | 性质 | 说明 |
| --- | --- | --- |
| `scripts/audit-api-test-coverage.mjs` | 新增 | 审计器主脚本（只读扫描，无副作用） |
| `scripts/audit-api-test-coverage.test.mjs` | 新增 | 自测 21 例（`node:test`，临时目录样本仓库） |
| `docs/INDEX.md` | 修改 | 登记新脚本（测试与开发章节新增「仓库脚本」小节）与本报告（新增「R317 增量」节）；`node scripts/gen-docs-index.mjs --check` → **exit 0** |
| `CHANGELOG.md` | 修改 | **仅追加**本轮条目（未重写、未删除既有内容） |
| `docs/reports/2026-12-23-R317-C-api-test-coverage-audit.md` | 新增 | 本报告 |

**未触碰**（遵守独占范围）：`src/**`、`7zi-frontend/**`、`docs/API-ENDPOINTS.md`、`DEV_TASKS_*`、其它 `docs/**` 与根 `README.md`。
**未执行**任何 git 写操作（无 `add` / `commit` / `stash` / `reset` / `checkout`）。

---

## 6. 待裁决缺陷清单

本轮为**纯工具开发**，未改任何业务实现，故**无实现缺陷**。以下是需主管裁决的**口径/流程类事项**：

### D1 —— 前端零测试数 5 ≠ 主管手工 7：确认差额归属

- 实测（22:23 快照）：前端零测试 5 个，**不含** `agents/learning/[agentId]` 与 `ai/chat/stream`。
- 原因：这两处的同级 `__tests__/route.test.ts` 已存在（R317-B 并行在制品，实测已落盘）。
- 待裁决：**是否把 R317-A/B 的在制品纳入本轮审计基线**。本报告数值系「在制品已在磁盘上」时的实测值，会随 R317-A/B 推进继续下降；若需冻结任务书基线（后端清单 32 条 / 前端清单 7 条），建议在 R317-A/B 合入后重跑一次并以该值为准。
- 附注：**任务书正文写「后端 28 个」，但其清单实际列出 32 条**（`issues/[number]` 系 4 条、`v2/permissions` 系 6 条）—— 工具对拍显示后端 32 条与任务书清单**双向差集为空**，即口径一致、无误报；仅正文计数与清单行数不自洽，属任务书笔误。

### D2 —— 零测试口径是否需要「父级共享 `__tests__`」豁免

- 现口径：**只认同级**，父级 `__tests__` 不算覆盖（保守，宁红勿绿）。
- 影响：若某些子树约定把测试统一放在一层 `__tests__` 里，会被计为未覆盖。
- 待裁决：保持保守口径（推荐，当前仓内无此形态），还是增加可配置豁免。

### D3 —— 是否把 `--check` 接入 CI 流水线

- 本轮**未改任何 CI 配置**（`package.json` / `.github/**` 均在独占范围外）。
- 待裁决：是否在下一轮把 `node scripts/audit-api-test-coverage.mjs --check` 挂到 CI 步骤。
  **注意**：当前仓内仍有 37 个零测试路由（22:23 快照），直接接入会**立刻红灯**；建议先由 R317-A/B 清零大部分，再以「基线豁免清单」方式接入。

### D4 —— 前端探针垃圾（`__probe*.test.ts`）不在本工具判定范围内

- `7zi-frontend/src/app/api/__probe*.test.ts` 是**根级**测试文件，不在任何路由的同级 `__tests__/` 内，也不叫 `route.test.ts`，因此**既不构成覆盖、也不构成零测试条目**。
- 待裁决：是否需要一个独立的「探针/临时测试文件」扫描器（属另一任务，本轮不做）。

---

## 6.1 文档索引一致性（实测）

```
$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
$ echo $?
0
```

> 口径提醒：`gen-docs-index.mjs` 的自动区块**只收 Git 已跟踪文件**（`git ls-files --cached`，T1010 修正），
> 故本轮新增的未跟踪报告 `docs/reports/2026-12-23-R317-C-api-test-coverage-audit.md` **不进自动区块**，
> `--check` 无需回灌即通过；待该报告入库后，若自动区块因此漂移，需再跑一次
> `node scripts/gen-docs-index.mjs --write` 并复验 `--check`（**由主管统一提交时处理**）。

---

## 7. 复现命令汇总

```bash
cd /root/.openclaw/workspace

# 自测
node --test scripts/audit-api-test-coverage.test.mjs

# 审计（默认文本）
node scripts/audit-api-test-coverage.mjs

# 审计（JSON，机器可读）
node scripts/audit-api-test-coverage.mjs --json

# 审计（Markdown 报告）
node scripts/audit-api-test-coverage.mjs --markdown --out docs/reports/tmp-audit.md

# CI 门禁（有零测试路由 → exit 1）
node scripts/audit-api-test-coverage.mjs --check; echo "exit=$?"

# 帮助
node scripts/audit-api-test-coverage.mjs --help

# 文档索引一致性
node scripts/gen-docs-index.mjs --check
```
