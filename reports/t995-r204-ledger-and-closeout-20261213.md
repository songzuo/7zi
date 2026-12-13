# T995 — R204 台账与 T988–T992 收口状态核对报告（纯文档）

- **任务单**：`docs/dev-task-20261213-R204-T993-995.md` § T995
- **执行时间**：2026-12-13 22:16–22:2x (Asia/Shanghai)
- **工作目录**：`/root/.openclaw/workspace`（`main` @ `81e0d6bab2` 起，核对期间无新提交）
- **类型**：文档更新（只改 `docs/INDEX.md` 人工段 + 由脚本重生成自动区块计数；未改 `src/**`；未执行任何 git commit/push/stash）

---

## 1. 改动文件清单

| # | 文件 | 类型 | 说明 |
|---|---|---|---|
| 1 | `docs/INDEX.md` | 修改 | 新增「R204 增量」登记段（R203 段之后、台账框架节之前）；头部「最后更新」口径同步为 R204 登记中；自动区块计数经脚本订正为 1081/4 并新增 R204 派单文件条目 |
| 2 | `reports/t995-r204-ledger-and-closeout-20261213.md` | 新增 | 本报告 |

未改动：`src/**`、根目录文档、既有报告均未触碰；未读取/输出任何 `.env*` 明文；`package.json` version 未动（仍 v1.14.4）。

---

## 2. `git status --porcelain` 全量核对与分类（2026-12-13 22:16–22:20 实测）

`git status --porcelain` 共 **22 行**（8 个已修改 + 14 个未跟踪条目；未跟踪目录展开后共 9 个测试文件）。逐项分类如下：

### 2.1 T988 在制品（未提交，勿丢弃/覆盖）— 8 modified + 8 个单测

已修改（`git diff --stat`：8 文件，169 insertions / 37 deletions）：

- `src/app/api/analytics/metrics/route.ts`
- `src/app/api/export/jobs/route.ts`
- `src/app/api/feedback/route.ts`
- `src/app/api/rate-limit/route.ts`
- `src/app/api/ratings/route.ts`
- `src/app/api/tasks/route.ts`
- `src/app/api/vitals/route.ts`
- `src/app/api/web-vitals/route.ts`

未跟踪单测（各路由目录 `__tests__/T988-pagination.test.ts`，共 8 个）：

- `src/app/api/analytics/metrics/__tests__/T988-pagination.test.ts`
- `src/app/api/export/jobs/__tests__/T988-pagination.test.ts`
- `src/app/api/feedback/__tests__/T988-pagination.test.ts`
- `src/app/api/rate-limit/__tests__/T988-pagination.test.ts`
- `src/app/api/ratings/__tests__/T988-pagination.test.ts`
- `src/app/api/tasks/__tests__/T988-pagination.test.ts`
- `src/app/api/vitals/__tests__/T988-pagination.test.ts`
- `src/app/api/web-vitals/__tests__/T988-pagination.test.ts`

### 2.2 T989 契约测试（未提交）— 1 个

- `src/lib/api/__tests__/pagination-contract.test.ts`（纯函数表驱动契约；任务单第 2 项路由级契约未落地，归 T994）

### 2.3 T990/T991 报告与入库状态

| 项 | 磁盘存在 | git 跟踪 | 入库证据 |
|---|---|---|---|
| `reports/t991-sync-spec-ingest-and-root-docs-plan-20261213.md` | 是（21:40） | **是** | `7b50a6ad73 docs(T991): 入库同步规范仓内自举版与根目录文档治理方案`；`81e0d6bab2 docs: 订正索引未跟踪计数（T991 已入库）` |
| `reports/t990-secret-placeholder-verification-20261213.md` | 是（21:40） | **否（被忽略）** | `git check-ignore -v` 命中 `.gitignore:231:*secret*`；`git status --porcelain --ignored` 显示 `!!`；`git ls-files` 无此文件，`git log` 无此文件历史 |

> ⚠️ **口径订正**：R204 任务单称「T990/T991 报告已存在，T991 内容已入库」，易被读作两者均已入库。实测只有 T991 已入库；T990 报告因文件名含 `secret` 命中忽略规则 `*secret*`（`.gitignore:231`）而**未被跟踪、也不出现在 porcelain 未跟踪列表中**。主管统一提交时若需入库，须显式 `git add -f` 并先评估该忽略规则意图（防误提交真实密钥文件），本任务不擅自处理。

### 2.4 本轮 R204 新增（T993/T994 产物：核对期间陆续落盘，报告均未到）

初核（22:16）时 T993/T994 产物尚不存在；收尾终检（22:21）时并行任务已落盘代码与测试文件，但两份报告仍不存在（`ls reports/t993* reports/t994*` 均报 No such file）。状态仍记「进行中/待回填」，以各任务报告落盘为准：

- `reports/t993-remaining-numeric-parse-migration-20261213.md` — 不存在（进行中/待回填）
- `reports/t994-pagination-route-contract-tests-20261213.md` — 不存在（进行中/待回填）
- 已落盘（`git status` 终检新增，非本任务改动）：`M src/app/api/export/sync/route.ts`、`M src/app/api/import/preview/route.ts`、`M src/app/api/multimodal/image/route.ts`、`M src/lib/api/pagination.ts`，及未跟踪 `src/app/api/__tests__/pagination-routes-contract.test.ts`（T994）、`src/app/api/export/sync/__tests__/sync-pagination-T993.test.ts`、`src/app/api/import/preview/__tests__/preview-maxrows-T993.test.ts`、`src/app/api/multimodal/image/__tests__/image-numeric-T993.test.ts`（T993）
- `docs/dev-task-20261213-R204-T993-995.md` — 存在且未跟踪（自动清单 +1 的来源）

### 2.5 派单文件与其他未跟踪（4 个 docs + 1 个 memory）

- `docs/dev-task-20261213-R199-T985-986-987.md`（未跟踪）
- `docs/dev-task-20261213-R200-T988-991.md`（未跟踪）
- `docs/dev-task-20261213-R201-T992.md`（未跟踪）
- `docs/dev-task-20261213-R204-T993-995.md`（未跟踪，本轮新增）
- `memory/2026-12-13-heartbeat-2117.md`（未跟踪，他人在制品，未动）

### 2.6 分类计数汇总

| 分类 | modified | 未跟踪条目（porcelain 行） | 展开文件数 |
|---|---:|---:|---:|
| T988 在制品（路由代码） | 8 | 0 | 8 |
| T988 在制品（路由单测） | 0 | 2（目录行） | 8 |
| T989 契约测试 | 0 | 1 | 1 |
| R204 新增（T993/T994 代码+测试） | 4（终检时） | 4（终检时，含 multimodal 目录内既有 1 文件） | 8（终检时；报告未落盘） |
| 派单/其他文档 | 0 | 5 | 5 |
| **合计** | **8** | **14** | **22 文件 / 22 porcelain 行一致** |

补充：T990 报告被忽略未计入上表（`!!` 状态，共 1 个被忽略文件）。

---

## 3. T990 / T991 结论摘要（仅提炼处置状态，不全文转抄）

### 3.1 T990 — 高风险疑似密钥占位符核查（只读）

- **处置状态**：无确认的完整可用凭据，**无须轮换项**；13 个命中中 11 个为占位符/示例/误报、2 个为截断的 OpenSSH 片段（不足以认证），历史核查（含 botmem 子模块、`.env.production` 历史 blob 聚合统计）未发现完整私钥体。
- **条件遗留**：仅当 2 个截断片段的来源私钥曾在仓外完整共享时才需轮换，取决于仓外知识，本报告无法单独证伪/证实。
- **建议（非紧急，未在本任务执行）**：删除/替换两处文档中的 Base64 头片段；不对占位符项清史。
- **入库状态**：见 §2.3 —— 文件被 `.gitignore` 的 `*secret*` 规则忽略，**尚未纳入 git 跟踪**（与任务单行文口径需订正）。

### 3.2 T991 — 同步规范入仓 + 根文档治理方案

- **处置状态**：已完成并**已入库**（`7b50a6ad73` + 索引计数订正 `81e0d6bab2`）。仓内自举版 `docs/同步规范-多副本.md` 与治理方案 `docs/reports/root-docs-governance-plan.md` 均已跟踪；根目录 504 个 `*.md` 仅出方案、未移动任何文件。
- **遗留项**：`botmem/AGENTS.md` 改动需在 botmem 子模块仓内另行提交；`docs/DEV-TASKS-2026-12-10.md:184` 历史记录中的 `pull_robust.py` 字样按要求保留原样；实际迁移前须重跑引用扫描。

---

## 4. T992 状态

- **任务单**：`docs/dev-task-20261213-R201-T992.md`（存在，1677 字节，未跟踪）。
- **报告缺失实证**（2026-12-13 实测）：

```console
$ ls -la reports/t992*
ls: cannot access 'reports/t992*': No such file or directory
```

- **与 T993 的关系**：T992 预扫范围内的 3 个真实残留点（`multimodal/image`、`export/sync`、`import/preview` 裸数值解析）已由 T993 承接迁移；T992 全仓剩余清单仍待其补完或归入 R205，本任务不代为补造。

---

## 5. `docs/INDEX.md` 改动位置说明

文件：`docs/INDEX.md`（最终 diff：1 文件，12 insertions / 2 deletions）。自动生成区块（`AUTO-DOCS-INDEX:START/END`）的**结构未手改**，计数与条目变化全部由 `node scripts/gen-docs-index.mjs --write` 重生成（与历次计数订正提交 `81e0d6bab2`/`26b873ba2d` 的做法一致）。

1. **头部「最后更新」行**（第 3 行）：由 R203 口径更新为 R204 登记口径，明示「T993/T994/T995 进行中/待回填」，版本口径仍为 v1.14.4、未 bump。
2. **自动区块统计行**（脚本重生成）：`1080 … 其中 3 个尚未纳入 git 跟踪` → **`1081 … 其中 4 个尚未纳入 git 跟踪`**（新增条目：`dev-task-20261213-R204-T993-995.md` ⚠️未跟踪；生成日期仍为 2026-12-13）。
3. **文末未跟踪三项核对结论**（对应任务单要求订正项）：`dev-task-20261213-R199-T985-986-987.md`、`dev-task-20261213-R200-T988-991.md`、`dev-task-20261213-R201-T992.md` 三项经 `git ls-files --error-unmatch` 与脚本 `--json` 双重复核，**仍为「文件存在且未跟踪」，⚠️标记属实，无须摘除**；真正需订正的是总数（3→4）与清单条目（新增 R204 派单文件一行）。该结论已写入下方 R204 段的收口订正条目，含核对日期 2026-12-13。
4. **新增「R204 增量」段**（位于「R203 增量」段之后、「2026-12-13 本轮任务台账框架（T969/T970/T971）」节之前，与台账节相邻）：登记 T993（代码迁移，约定报告 `reports/t993-remaining-numeric-parse-migration-20261213.md`）、T994（路由级契约测试，约定报告 `reports/t994-pagination-route-contract-tests-20261213.md`）、T995（本报告路径），三项状态均如实写「进行中/待回填」；并登记 T988/T989 在制品未提交、T991 已入库、T990 被忽略未跟踪、T992 无报告等收口状态订正。

---

## 6. `--check` 验证输出（真实结果）

改前（R204 派单文件已落盘、自动区块未刷新，必然漂移）：

```console
$ node scripts/gen-docs-index.mjs --check
✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write
EXIT=1
```

脚本口径复核（`--json`）：`total=1081`，`totalUntracked=[R199, R200, R201, R204 四个派单文件]`，与 `git status` 实证一致。

改后：

```console
$ node scripts/gen-docs-index.mjs --write
✓ 已更新 docs/INDEX.md（1081 个文件）
WRITE_EXIT=0

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
CHECK_EXIT=0
```

说明：`--write` 仅重写自动区块内的清单/计数/条目，人工段落（含新 R204 段）不被覆盖；此为脚本既定设计（脚本头注释明示「手工维护的正文不会被脚本覆盖」）。

---

## 7. 主管统一提交建议分组（文案草案，本任务不执行任何 git 操作）

按「代码 / 测试 / 文档台账」分 commit 的建议（执行前须等 T993/T994 落盘并回填台账状态，建议届时另行更新 INDEX 的 R204 段状态后再提交文档组）：

**组 1 — T988 代码（8 个路由）**

```text
feat(api): 迁移 8 个路由到统一分页解析模块（T988）

analytics/metrics、export/jobs、feedback、rate-limit、
ratings、tasks、vitals、web-vitals 改用 src/lib/api/pagination.ts
有界解析，消除裸 parseInt 的 NaN/前缀语义泄漏。
主管实跑 9 个测试文件 242/242 通过（任务单记录）。
```

**组 2 — 测试（T988 路由单测 + T989 纯函数契约）**

```text
test(api): 补齐分页迁移路由单测与纯函数契约测试（T988/T989）

新增 8 个 T988-pagination.test.ts 与
src/lib/api/__tests__/pagination-contract.test.ts（表驱动）。
```

**组 3 — 文档台账（派单文件 + INDEX + 本报告；待 T993/T994 回填后执行）**

```text
docs: 登记 R204 台账并订正索引未跟踪计数（T995）

INDEX 新增 R204 增量段（T993/T994/T995 进行中/待回填），
自动清单刷新至 1081/4；新增 t995 收口核对报告。
备注：reports/t990-*.md 被 .gitignore *secret* 规则忽略，
如需入库须另行 git add -f 并评估规则意图。
```

**组 4 — 视 T993/T994 落盘情况追加**

```text
feat(api): 迁移剩余 3 个裸数值解析路由到统一分页模块（T993）
test(api): 新增路由级分页契约测试（T994）
```

提交前提醒：`src/**` 的 8 个在制品与 9 个测试文件在提交前应再跑一次 `git status --porcelain` 确认无并发 worker 新增改动混入；派单文件（R199/R200/R201/R204）是否随文档组一并入库由主管决定。

---

## 8. 遗留项

1. T993/T994 代码与测试已于核对期间落盘（见 §2.4 终检），但两份报告尚未落盘；报告到达后需回填 INDEX「R204 增量」段状态（由「进行中/待回填」改为实际结论），本报告不代填。另注意 T993 终检显示 `src/lib/api/pagination.ts` 有改动（+29 行），该文件在 T993 任务单中为「确需新增纯 helper 时先写报告说明理由」类，其报告需载明依据，主管提交前请复核。
2. T990 报告被 `.gitignore:231 *secret*` 忽略：是否豁免入库、是否调整忽略规则，由主管定夺（注意该规则疑似为防密钥文件误提交，不宜轻拆）。
3. T992 报告仍缺失，全仓裸数值解析剩余清单待补完或 R205 承接。
4. `memory/2026-12-13-heartbeat-2117.md` 为他人未跟踪文件，本任务未动、未登记入 INDEX（不在 docs 自动清单范围内）。
