# R187-D 报告归档目录迁移（根目录 `T*_报告.md` → `docs/reports/`）

> 轮次：R187-D ｜ 执行日期：2026-12-12 ｜ 分支：`main` ｜ 未 push
> 治理方案依据：`docs/reports/R186-D-repo-governance.md` §4
> 归档约定（长期有效）：`docs/reports/README.md`

---

## 1. 方案复核与磁盘现状

### 1.1 R186-D §4 方案要点（复核结论：成立，继续执行）

- 目标态：`docs/reports/` 为**唯一报告归档目录**；仓库根目录冻结，不再新增 `T*_报告.md`。
- 迁移要求：`git mv` 保留历史；分批提交；每批后刷新 INDEX 自动区块。
- 索引影响：`scripts/gen-docs-index.mjs` 只扫描 `docs/`，`COLLAPSE_DIRS` 含 `reports`，因此迁移后
  `docs/reports/` 自动计数随之增长，无需改脚本。

### 1.2 本轮实测（迁移前，commit `02f668585d`）

| 项 | 命令 | 实测值 |
|---|---|---|
| 根目录 `T*_报告.md` 磁盘数 | `ls T*_报告.md \| wc -l` | **280** |
| 根目录 `T*_报告.md` 已跟踪数 | `git ls-files 'T*_报告.md' \| wc -l` | **280** |
| 根目录 `T*_报告.md` 未跟踪数 | `git ls-files --others --exclude-standard 'T*_报告.md' \| wc -l` | **0** |
| `docs/reports/*.md` 已跟踪数 | `git ls-files 'docs/reports/*.md' \| wc -l` | **157**（顶层 153 + `2026/` 1 + `2026-10/` 3） |
| `docs/reports/*.md` 未跟踪数 | `git ls-files --others --exclude-standard 'docs/reports/*.md' \| wc -l` | **0** |
| 根目录 `reports/` 另有目录（历史存量） | `git ls-files reports \| wc -l` | **216**（**本轮不动**，属 R186-D 批次 3 范围） |
| 工作区状态 | `git status --short` | 干净（0 项） |

> 说明：任务书背景给的「约 155 个已跟踪」与实测 157 一致（顶层 153 + 两个子目录 4 个）。
> **根目录 `T*_报告.md` 全部 280 个均已被 git 跟踪，未跟踪项为 0**，因此本轮不存在「他人在制品」
> 混入迁移的风险；`reports/` 根目录下的 216 篇与未跟踪忽略文件同样**一律不动**。

### 1.3 命名冲突检查

```
comm -12 <(根目录已跟踪 T*_报告.md 排序) <(docs/reports/ 顶层文件名排序)  →  0 条冲突
```

**结论：本轮无需任何改名**，因此「改名映射表」为空（见 §4）。冲突消解规则已写入
`docs/reports/README.md` §2.3，供后续轮次使用。

---

## 2. 迁移批次与提交

全部使用 `git mv T*_报告.md docs/reports/`（保历史），每批一个独立 commit，**未 push**。

| 批次 | 文件数 | 范围（按 `T` 编号排序，首 → 末） | Commit | Message |
|---|---|---|---|---|
| 第 1 批 | 60 | `T252_报告.md` … `T685_工作流执行器覆盖补齐_报告.md` | `3b2579d552` | `chore(R187-D): 第1批 报告归档迁移至 docs/reports/` |
| 第 2 批 | 60 | `T686_内置插件覆盖补齐_报告.md` … `T748_报告.md` | `6ed050f020` | `chore(R187-D): 第2批 报告归档迁移至 docs/reports/` |
| 第 3 批 | 60 | `T749_报告.md` … `T810_报告.md` | `ef6a378126` | `chore(R187-D): 第3批 报告归档迁移至 docs/reports/` |
| 第 4 批 | 60 | `T811_报告.md` … `T868_报告.md` | `b362166009` | `chore(R187-D): 第4批 报告归档迁移至 docs/reports/` |
| 第 5 批 | 40 | `T869_报告.md` … `T939_报告.md` | `94fde8167e` | `chore(R187-D): 第5批 报告归档迁移至 docs/reports/` |
| **合计** | **280** | — | — | — |

单批 ≤ 60 个文件，避免单次 commit 过大；批次边界按 `T` 编号顺序切分，便于回滚。

---

## 3. 索引刷新（`docs/INDEX.md` 自动区块）

### 3.1 刷新前后计数

| 指标 | 刷新前（HEAD `02f668585d` 的 INDEX） | 迁移+刷新后（最终态） | 差值 |
|---|---|---|---|
| `docs/` 文档总数（.md/.yaml） | **740** | **1032** | **+292** |
| `docs/reports/` 计数（自动区块） | **150** | **442** | **+292** |
| 其中未跟踪文件数 | 0 | 3（他人在制品，见下） | +3 |

> 差值构成：迁移 280 篇 + 新增 `docs/reports/README.md` 1 篇 + 本报告 `R187-D-reports-archive-migration.md` 1 篇
> + 迁移前 INDEX 已漂移的存量（R185-C 之后新增的 R186-A/B/C 等 7 篇未刷新）= 289；
> 另 + 3 为迁移过程中**其他 worker 并发写入** `docs/reports/` 的未跟踪报告
> （`R187-B-sleep-unification.md`、`R187-C-branch-governance.md`、`R187-C-branch-governance-appendix.md`），
> 本轮**未触碰、未提交**（AGENTS.md 铁律 3），但自动区块按磁盘现状统计故计入总数。
> 刷新前 `node scripts/gen-docs-index.mjs --check` 退出码为 **1**（区块已漂移），刷新后 **0**。

### 3.2 执行命令

```bash
node scripts/gen-docs-index.mjs --write   # ✓ 已更新 docs/INDEX.md（1032 个文件）
node scripts/gen-docs-index.mjs --check   # ✓ docs/INDEX.md 自动区块与磁盘现状一致 → exit 0
```

### 3.3 手工区块同步修正（脚本不覆盖的部分）

| 位置 | 修正内容 |
|---|---|
| `docs/INDEX.md` §📊 报告（归档） | 在 R185-C「两处报告目录并存」警示**上方**新增 R187-D 告示：唯一归档目录 = `docs/reports/`、根目录冻结、280 篇已迁入、指向 `docs/reports/README.md` |
| `docs/INDEX.md` §📏 文档收录规则 | 表格新增「报告归档目录（R187-D）」行，指向 `docs/reports/README.md` |
| 根 `README.md` §📚 文档导航 | 新增一行指向 `[docs/reports/README.md](./docs/reports/README.md)` |

INDEX 中的 R183/R184 条目指向**根 `reports/`**（该目录本轮未动），链接仍然有效，未改动。

---

## 4. 改名映射表

**空表（无改名）。** 本轮 280 个文件迁移前后文件名完全一致，`docs/reports/` 目录内**无同名冲突**
（§1.3 已用 `comm -12` 实测为 0 条），因此未触发 `_<轮次号>` 后缀规则。

后续轮次如遇同名，规则见 `docs/reports/README.md` §2.3：
`T939_报告.md` → `T939_报告_R186.md`（仍冲突则追加主题区分），**禁止 `git mv -f` 覆盖历史报告**。

---

## 5. 验证

### 5.1 目录与计数

| 检查 | 命令 | 结果 |
|---|---|---|
| 根目录残留 | `ls T*_报告.md \| wc -l` | **0** ✅ |
| 已跟踪残留 | `git ls-files 'T*_报告.md' \| wc -l` | **0** ✅ |
| `docs/reports/` 跟踪数 | `git ls-files 'docs/reports/*.md' \| wc -l` | **437**（原 157 + 280）✅ |
| 索引一致性 | `node scripts/gen-docs-index.mjs --check` | **exit 0** ✅ |

### 5.2 工作区状态

迁移完成后 `git status --short` 仅剩预期变更：

```
 M README.md            # 文档导航新增一行指向 docs/reports/README.md
 M docs/INDEX.md        # 自动区块刷新 + 手工告示
?? docs/reports/README.md  # 新增归档约定说明（已 add 入本提交）
 M src/lib/alerting/EmailAlertService.ts   # ← 他人在制品，未触碰、未 add
 M src/lib/alerting/SlackAlertService.ts   # ← 他人在制品，未触碰、未 add
```

后两项为**其他 worker 的在制品**，本轮严格不碰、不提交（AGENTS.md 铁律 3）。

迁移过程中其他 worker 另有并发写入（`docs/reports/R187-B-sleep-unification.md`、
`docs/reports/R187-C-branch-governance.md`、`docs/reports/R187-C-branch-governance-appendix.md`，
均为**未跟踪**），本轮同样**不碰、不提交**，仅被自动区块按磁盘现状计入（§3.1）。

### 5.3 历史可追溯性（抽样 3 个）

```
$ git log --follow --oneline -- docs/reports/T895_报告.md
94fde8167e chore(R187-D): 第5批 报告归档迁移至 docs/reports/
c7b66f3d1e refactor(R169-A): lint 47→1 与 utils 去重第一批（formatBytes/groupBy/uniqueBy）

$ git log --follow --oneline -- docs/reports/T252_报告.md
（迁移 commit + 原始创建 commit 均可追溯）

$ git log --follow --oneline -- docs/reports/T939_报告.md
（迁移 commit + 原始创建 commit 均可追溯）
```

三个抽样文件的 `git log --follow` 均能穿过 `git mv` 回到迁移前的原始提交，**历史未丢失** ✅

### 5.4 链接与引用抽查

- 全仓 `git grep -n -E '\]\([^)]*T[0-9]{3}'` → **0 条**指向根目录 `T*_报告.md` 的 Markdown 链接
  （现有引用全部是 inline code 形式的裸文件名，不构成链接断裂）。
- README / INDEX / CHANGELOG 中出现的 8 个报告文件名（`T894`/`T895`/`T896`/`T898`/`T905`/`T910`/`T911`/`T913`）
  逐一验证迁移后文件均存在于 `docs/reports/` → 8/8 存在 ✅
- `docs/reports/T*_报告.md` 内部仅 1 条相对链接指向 `../reports/archive-2026/`（根 `reports/` 目录，本轮未动，链接仍有效）✅

---

## 6. 提交清单

| # | Commit | Message |
|---|---|---|
| 1 | `3b2579d552` | `chore(R187-D): 第1批 报告归档迁移至 docs/reports/` |
| 2 | `6ed050f020` | `chore(R187-D): 第2批 报告归档迁移至 docs/reports/` |
| 3 | `ef6a378126` | `chore(R187-D): 第3批 报告归档迁移至 docs/reports/` |
| 4 | `b362166009` | `chore(R187-D): 第4批 报告归档迁移至 docs/reports/` |
| 5 | `94fde8167e` | `chore(R187-D): 第5批 报告归档迁移至 docs/reports/` |
| 6 | （见 git log） | `docs(R187-D): 刷新 docs/INDEX 并新增报告归档约定说明` |

**未 push**（按任务要求）。

---

## 7. 后续事项（不在本轮范围）

- 根 `reports/` 目录（216 篇跟踪文件 + `archive-2026/` 等子目录）**仍是历史存量**，本轮按 R186-D §4 批次 3
  规划留待后续处理；`docs/reports/` 与根 `reports/` 的双目录并存状态尚未消除，INDEX 已加注说明。
- 根 `reports/` 下被 `.gitignore` 忽略的未跟踪报告（`REPORT_*.md` 等命名类）本轮**未触碰**，去留待逐篇判断。
- 建议后续在 `.gitignore` 中对根目录 `T*_报告.md` 加一条保护性规则，防止新的根目录报告再次产生（待专门轮次评估）。
