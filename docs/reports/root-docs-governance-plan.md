# 根目录文档治理方案（root-docs governance plan）

> **本方案只做「清单与安全评估」，本次未移动任何文件。**
> 根目录 `*.md` 的实际批量迁移动作须由主管审阅本方案后分批执行，每批单独提交、可 `git revert`。
>
> - 生成日期：2026-12-13
> - 事实源：`AGENTS.md` 铁律、`README.md` §「🔁 多副本同步」、`docs/reports/README.md` 归档约定、`docs/INDEX.md` 收录规则
> - 统计口径：`find . -maxdepth 1 -name '*.md'`（**仅仓库根层级**，不含 `docs/`、`archive/`、子项目目录）
> - 引用扫描范围：仓库内全部 `*.md`（排除 `node_modules/`、`.next/`、`exports/`、`backups/`、`archive/`、`.git/`、`botmem/`、`7zi-frontend/`、`7zi-backend/`）

---

## 1. 背景与结论摘要

仓库根目录当前有 **504** 个 `*.md` 文件，与两处已成文约定冲突：

1. `README.md`（第 22 行）与 `docs/reports/README.md` 声明：**根目录不再放 `T*_报告.md`，新报告一律写入 `docs/reports/`**；
2. `docs/INDEX.md` §「📏 文档收录规则」把 `docs/*.md` 定为 L4 散落文档，由自动清单兜底 —— 根目录这些流水账**本就不在索引体系内**。

**结论：根目录 504 个 `*.md` 中，仅 15 个属于应留在根目录的现行核心 / 工作区元数据；其余 489 个都应迁出。**
本方案给出逐条建议目标路径与「可安全移动 / 需人工确认」标注，并给出分批执行步骤与回滚方式。

---

## 2. 分类统计

| 类别 | 数量 | 占比 | 判定依据 | 建议去向 |
|---|---:|---:|---|---|
| A 现行核心/工作区元数据 | 15 | 3.0% | 现行入口文档与 OpenClaw 工作区元数据（README/AGENTS/API/ARCHITECTURE/CHANGELOG/SECURITY 等 + SOUL/TOOLS/USER/IDENTITY/MEMORY/HEARTBEAT） | （留在根目录） |
| B 任务报告 | 103 | 20.4% | `T<编号>_…` / `TASK_…` 形态的任务产出报告，按 `docs/reports/README.md` 命名规范应归入 `docs/reports/`。 | `docs/reports/` |
| C 规划/版本路线图 | 52 | 10.3% | ROADMAP / PLAN / 版本号形态的规划文档，建议归入独立 `docs/roadmaps/`。 | `docs/roadmaps/` |
| D 过程报告/任务产出 | 228 | 45.2% | 含日期或报告/审计/修复后缀的过程类文档，建议按年月归档进 `docs/reports/<YYYY-MM>/`。 | `docs/reports/<YYYY-MM>/` |
| E 其他技术文档 | 106 | 21.0% | 技术说明 / 架构 / 部署 / 测试 / 监控类文档，建议按主题前缀归入 `docs/<主题>/`。 | `docs/<主题>/` |
| **合计** | **504** | 100% | — | — |

### 2.1 Git 跟踪状态

| 状态 | 数量 | 说明 |
|---|---:|---|
| 已纳入 git 跟踪 | 454 | 可用 `git mv` 迁移，保留 `git log --follow` |
| 未跟踪 | 50 | 全部被 `.gitignore` 命中（`*_REPORT_*.md`、`*_PLAN_*.md`、`TASK_*.md` 等规则），**迁移前须先决定是否纳入版本控制** |
| 未跟踪且未被 ignore | 0 | 未跟踪的根文档均为 gitignore 命中产物；**仍不建议擅自纳管，先确认归属** |

### 2.2 移动安全性统计

| 标注 | 数量 | 判定规则 |
|---|---:|---|
| 🟢 可安全移动 | 208 | 仓内 **零** md 引用、**零** 代码/脚本引用、目标路径无同名冲突 |
| 🟡 需人工确认 | 296 | 被 md 引用 或 被代码/脚本引用 或 目标已存在同名文件 或 属现行核心 |

### 2.3 疑似重复双份（同名/近名）

经文件名归一化（去分隔符、去日期、去版本前缀）比对，根目录存在以下**疑似重复双份**组。它们**不是**严格意义上的重复文件，
多数是不同日期的迭代版本，**须人工判定保留哪一份**，不建议合并或删除：

| # | 组内文件 | 备注 |
|---|---|---|
| 1 | `API_DOCS_SYNC_REPORT_20260504.md` / `API_Docs_Sync_Report.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 2 | `API-SYNC-REPORT.md` / `API_SYNC_REPORT_20260329.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 3 | `ARCH_BACKEND_CONSOLIDATION_20261020.md` / `ARCH_BACKEND_CONSOLIDATION_20261021.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 4 | `ARCHITECTURE_REVIEW.md` / `ARCHITECTURE_REVIEW_20260328.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 5 | `BUNDLE_ANALYSIS_20260324.md` / `BUNDLE_ANALYSIS_20260326.md` / `BUNDLE_ANALYSIS_20261020.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 6 | `CHANGELOG_UPDATE_20260328.md` / `CHANGELOG_UPDATE_20260329.md` / `CHANGELOG_UPDATE_20260404.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 7 | `CLEANUP_REPORT_20261020.md` / `cleanup-report.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 8 | `DARK_MODE_IMPLEMENTATION_20260329.md` / `DARK_MODE_IMPLEMENTATION_20261021.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 9 | `DOCS_UPDATE_20260328.md` / `DOCS_UPDATE_20260329.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 10 | `HEALTH_CHECK_20260330.md` / `HEALTH_CHECK_20261019.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 11 | `I18N_FIX_REPORT_20260329.md` / `i18n-fix-report.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 12 | `NPM_VULNERABILITY_FIX_20261019.md` / `NPM_VULNERABILITY_FIX_20261020.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 13 | `SECURITY_AUDIT.md` / `SECURITY_AUDIT_20261019.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 14 | `SECURITY_FIXES_20260329.md` / `SECURITY_FIXES_20261021.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 15 | `TASK_V130_PLANNING_20260327.md` / `TASK_V130_PLANNING_20260328.md` | 人工判定保留份数；其余迁入 `docs/reports/` |
| 16 | `TEST_COVERAGE_ANALYSIS.md` / `TEST_COVERAGE_ANALYSIS_20261019.md` | 人工判定保留份数；其余迁入 `docs/reports/` |

此外，`T261_工作流执行器重复实现收敛.md` 与 `T261R_工作流执行器重复实现收敛.md` 经内容 6-gram 相似度实测为 **0.647**（其余两两组合均 < 0.6），
属「同一任务的 R 重做版」，建议**保留 R 版**、旧版迁 `docs/reports/` 并在文件头加一行指向。

**跨目录同名（根 vs `docs/`）**：根目录 `API.md`、`CHANGELOG.md`、`DEPLOYMENT.md`、`DEPLOYMENT-CHECKLIST.md`、`FEATURES.md`、`README.md`、`TESTING.md`、`i18n-fix-report.md` 在 `docs/` 下已有同名副本 —— 按 `docs/INDEX.md` 的 Canonical 定版规则，
`docs/` 侧为**归档副本**（已在文件头标注快照时间），根目录为**唯一现行版**，因此 `docs/` 侧应删除或改为指针，根目录侧**不动**。

---

## 3. 逐条建议清单

> 完整逐条清单（**附录 A**）共 504 行，字段：`文件 | 类别 | 目标路径 | 标注 | md 引用数 | git | 说明`。
> 下面先给**按类别的批量处置规则**（人可读、可执行），逐条明细见附录 A（机器可读、可脚本化）。

### 3.1 🟢 可安全移动（208 个）—— 目标路径按类别批量推导

| 目标目录 | 数量 |
|---|---:|
| `docs/reports/` | 58 |
| `docs/reports/2026-03/` | 43 |
| `docs/reports/2026-10/` | 23 |
| `docs/roadmaps/` | 23 |
| `docs/` | 9 |
| `docs/reports/2026-12/` | 8 |
| `docs/quality/` | 5 |
| `docs/reports/2026-04/` | 5 |
| `docs/deploy/` | 5 |
| `docs/testing/` | 5 |
| `docs/architecture/` | 4 |
| `docs/security/` | 3 |
| `docs/monitoring/` | 3 |
| `docs/reports/2026-05/` | 3 |
| `docs/marketing/` | 2 |
| `docs/websocket/` | 2 |
| `docs/workflow/` | 2 |
| `docs/releases/` | 1 |
| `docs/realtime-collab/` | 1 |
| `docs/dev/` | 1 |
| `docs/i18n/` | 1 |
| `docs/api/` | 1 |

### 3.2 🟡 需人工确认（296 个）—— 需先解除引用/裁决冲突

| 原因 | 数量 | 处理要求 |
|---|---:|---|
| 被 md 文档引用 | 281 | 先跑 `rg -F -l "<文件名>"` 列出引用点，逐个改为新路径（相对链接）后再移动 |
| 被代码/脚本引用 | 15 | **禁止移动**（会导致脚本/构建断裂）；如需移动须同步改引用方并单独提交 |

---

## 4. 分批执行步骤

> 约束（来自 `AGENTS.md` 铁律 + `docs/reports/README.md` §3）：迁移必须用 `git mv`；每批 ≤ 60 个文件；
> 每批一个独立 commit，便于 `git revert`；迁完刷新 `docs/INDEX.md` 自动区块。

| 批次 | 范围 | 数量 | 风险 | 前置条件 |
|---|---|---:|---|---|
| B0 | 准备：建目录骨架 + 快照基线 | 0 | 无 | 主管批准本方案 |
| B1 | 🟢 `TASK_*` / `T<编号>_*` 任务报告 → `docs/reports/` | 29 | 低 | 复核零引用 |
| B2 | 🟢 过程报告（含日期）→ `docs/reports/<YYYY-MM>/` | 111 | 低 | 复核零引用 |
| B3 | 🟢 规划/路线图 → `docs/roadmaps/`（新建目录） | 23 | 低 | 复核零引用 |
| B4 | 🟢 其他技术文档 → `docs/<主题>/`（新建多个目录） | 45 | 低 | 复核零引用 + 目录命名复核 |
| B5 | 🟡 需人工确认项：改引用 + 移动 | 296 | 中 | 逐条解除引用后 |
| B6 | 验收：INDEX 刷新 + 链接体检 + 根目录残留复核 | 0 | 低 | B1–B5 完成 |

### 4.1 B0：准备（不改文件）

```bash
cd /root/.openclaw/workspace

# 1) 记录基线（供回滚与复核比对）
git rev-parse HEAD                    # 记录基线 commit
find . -maxdepth 1 -name '*.md' | sort > /tmp/root-md-before.txt
wc -l /tmp/root-md-before.txt

# 2) 备份未提交改动（铁律 3）
git diff HEAD > /tmp/root-docs-backup-$(date +%Y%m%d-%H%M%S).patch
git ls-files --others --exclude-standard > /tmp/root-docs-untracked-$(date +%Y%m%d).txt
```

### 4.2 B1–B4：安全批次（每批一个 commit）

```bash
# 以 B1 为例，B2–B4 同理，只换文件清单与目标目录
git mv TASK_V130_PLANNING_20260327.md docs/reports/
# ... 其余文件同理 ...

# 迁移后刷新索引自动区块并校验
node scripts/gen-docs-index.mjs --write
node scripts/gen-docs-index.mjs --check   # 必须 exit 0

# 提交（本任务不代主管提交；此处为建议命令）
git add -A docs/reports docs/roadmaps docs/INDEX.md
git commit -m "docs(archive): 根目录文档第 1 批归档 → docs/reports/（保留 git 历史）"
```

### 4.3 B5：需人工确认批次

```bash
F=某文件.md

# 1) 列出全部引用点
rg -F -l "$F" --glob '!node_modules' --glob '!.next' .

# 2) 逐个把引用改为新路径（相对链接从引用方所在目录算起），改完复扫应为 0

# 3) 目标已存在同名 → 按轮次后缀改名，禁 -f 覆盖
git mv "$F" "docs/reports/${F%.md}_R200.md"

# 4) 刷新索引 + 校验 + 单独提交
node scripts/gen-docs-index.mjs --write && node scripts/gen-docs-index.mjs --check
git commit -m "docs(archive): 根目录文档第 5 批（解除引用后归档）"
```

### 4.4 B6：验收清单

- [ ] `node scripts/gen-docs-index.mjs --check` → `exit 0`
- [ ] 根目录 `*.md` 数量 = 15（现行核心）+ 待裁决项
- [ ] 全仓 markdown 相对链接无 404（逐条核对 `./xxx.md` 目标存在）
- [ ] 代码/脚本中的文档路径引用全部命中（`rg -F -l -f <根目录旧文件名清单> --glob '!*.md'`）
- [ ] `docs/INDEX.md` 自动区块与磁盘一致
- [ ] `git log --follow` 可追溯（抽查 3 个迁移文件）

### 4.5 回滚方式

| 场景 | 回滚命令 | 说明 |
|---|---|---|
| 单批迁移后立即回滚 | `git revert --no-edit <该批 commit>` | **推荐**：生成反向提交，历史不重写，符合「禁 force push」 |
| 尚未提交时回滚 | `git checkout <基线 commit> -- <路径>` | 避免 `reset --hard`；确需重置时先确认无他人在制品并已备份 |
| 误删文件 | `git checkout <基线 commit> -- <路径>` | 未跟踪文件需靠 §4.1 的补丁备份恢复 |
| 索引漂移 | `git checkout <基线 commit> -- docs/INDEX.md && node scripts/gen-docs-index.mjs --write` | 重建自动区块 |

**备份前置**：见 §4.1 —— 每批迁移前先 `git diff HEAD > patch` 并存档未跟踪文件清单。

---

## 5. 风险与遗留项

| 风险 | 说明 | 缓解 |
|---|---|---|
| 相对链接断裂 | 文档间大量相对链接，移动后 `./x.md` 指向失效 | 逐条改引用；B5 批次专治 |
| 索引漂移 | `docs/INDEX.md` 自动区块与磁盘不一致，CI 门禁红 | 每批后 `--write` + `--check` |
| 覆盖既有文件 | `docs/reports/` 已有同名 | 按轮次后缀改名，禁 `-f` |
| 未跟踪文件误纳管 | 50 个未跟踪根文档均为 gitignore 命中产物（`*_REPORT_*.md`、`*_PLAN_*.md`、`TASK_*.md`） | 本方案不动它们；如要迁移须先决定是否 `git add -f` 纳管 |
| 被忽略文件丢失 | 同上 50 个，`git mv` 会失败 | 改用普通 `mv` + 手工 `git add -f`，或先补 `.gitignore` 例外 |
| 子模块边界 | `botmem/` 是独立子模块，其 `AGENTS.md` 不在主仓跟踪范围 | 主仓侧改动须在 `botmem` 仓内另行提交 |
| CI 门禁 | `scripts/gen-docs-index.mjs --check` 是 CI 校验项 | 迁移动作必须与索引刷新同批提交 |

**遗留项**：

1. `docs/DEV-TASKS-2026-12-10.md:184` 仍含失效脚本名 `pull_robust.py` —— 属**历史任务记录**，按任务单要求**不改**；建议后续文档巡检统一加一条「历史快照，脚本已废弃」横幅，而非改写原文。
2. `docs/` 侧 8 个同名副本仍与根目录并存 —— 属「归档副本」，本方案未处理，建议单开一题。
3. 根目录 `reports/` 目录（历史存量，冻结）尚有存量文件，`docs/reports/README.md` 记载其为「只进不出」；本方案未纳入迁移范围。

---

## 附录 A：逐条建议清单（504 条）

字段：`file,category,target,status,md_refs,git,note`；`status` 取值 `SAFE`（可安全移动）/ `MANUAL`（需人工确认）；`category` 取值 A–E 见 §2。

```csv
file,category,target,status,md_refs,git,note
7zi-financial-analysis-report.md,E,docs/7zi-financial-analysis-report.md,MANUAL,3,tracked,技术说明类，移入 docs/ 归类; 被 3 个 md 文档引用
A2A_PROTOCOL_V2_IMPLEMENTATION.md,E,docs/A2A_PROTOCOL_V2_IMPLEMENTATION.md,MANUAL,8,tracked,技术说明类，移入 docs/ 归类; 被代码/脚本引用
A2A_REGISTRY_TEST_PLAN.md,C,docs/roadmaps/A2A_REGISTRY_TEST_PLAN.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
AGENTS.md,A,(留在根目录),MANUAL,105,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
AGENT_LEARNING_ARCHITECTURE.md,E,docs/agents-scheduler/AGENT_LEARNING_ARCHITECTURE.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
AGENT_MEMORY_ARCHITECTURE.md,E,docs/agents-scheduler/AGENT_MEMORY_ARCHITECTURE.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
AGENT_SCHEDULER_CLI.md,E,docs/agents-scheduler/AGENT_SCHEDULER_CLI.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
AGENT_TRANSFORMATION_ROADMAP.md,C,docs/roadmaps/AGENT_TRANSFORMATION_ROADMAP.md,MANUAL,4,tracked,规划 / 版本路线图类; 被 4 个 md 文档引用
AGENT_WORLD_EXPERT_v150_ANALYSIS.md,D,docs/reports/AGENT_WORLD_EXPERT_v150_ANALYSIS.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
AGENT_WORLD_STRATEGY_v200.md,E,docs/agents-scheduler/AGENT_WORLD_STRATEGY_v200.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
AI_AGENT_TRENDS_ANALYSIS_2026.md,D,docs/reports/2026/AI_AGENT_TRENDS_ANALYSIS_2026.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
AI_API_RESEARCH_20261021.md,D,docs/reports/2026-10/AI_API_RESEARCH_20261021.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
ALERTING_SYSTEM_SUMMARY.md,D,docs/reports/ALERTING_SYSTEM_SUMMARY.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
ANALYTICS_API_TEST_REPORT_20261020.md,D,docs/reports/2026-10/ANALYTICS_API_TEST_REPORT_20261020.md,MANUAL,1,untracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
ANALYTICS_REALTIME_METRICS.md,E,docs/ANALYTICS_REALTIME_METRICS.md,MANUAL,3,tracked,技术说明类，移入 docs/ 归类; 被 3 个 md 文档引用
API-SUPPLEMENT-PART2.md,E,docs/api/API-SUPPLEMENT-PART2.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
API-SUPPLEMENT.md,E,docs/api/API-SUPPLEMENT.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
API-SYNC-COMPLETE.md,E,docs/api/API-SYNC-COMPLETE.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
API-SYNC-REPORT.md,E,docs/api/API-SYNC-REPORT.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
API.md,A,(留在根目录),MANUAL,143,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
API_ARCHITECTURE_ANALYSIS.md,D,docs/reports/API_ARCHITECTURE_ANALYSIS.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
API_DOCS_SYNC_REPORT_20260504.md,D,docs/reports/2026-05/API_DOCS_SYNC_REPORT_20260504.md,MANUAL,3,untracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
API_DOC_GAP_ANALYSIS.md,D,docs/reports/API_DOC_GAP_ANALYSIS.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
API_Docs_Sync_Report.md,E,docs/api/API_Docs_Sync_Report.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
API_EMAIL_ROUTE.md,E,docs/api/API_EMAIL_ROUTE.md,MANUAL,10,tracked,技术说明类，移入 docs/ 归类; 被 10 个 md 文档引用
API_ERROR_HANDLING_IMPROVEMENTS.md,E,docs/api/API_ERROR_HANDLING_IMPROVEMENTS.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
API_PERMISSION_AUDIT_20260326.md,D,docs/reports/2026-03/API_PERMISSION_AUDIT_20260326.md,MANUAL,4,tracked,过程报告/任务产出，按年月归档; 被 4 个 md 文档引用
API_RATE_LIMITING_V112_REPORT.md,D,docs/reports/API_RATE_LIMITING_V112_REPORT.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
API_RATE_LIMITING_V112_SUMMARY.md,D,docs/reports/API_RATE_LIMITING_V112_SUMMARY.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
API_ROUTE_AUDIT.md,D,docs/reports/API_ROUTE_AUDIT.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
API_SYNC_REPORT_20260329.md,D,docs/reports/2026-03/API_SYNC_REPORT_20260329.md,MANUAL,3,untracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
API_TEST_IMPROVEMENT_20260326.md,D,docs/reports/2026-03/API_TEST_IMPROVEMENT_20260326.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
ARCHITECTURE_ANALYSIS.md,D,docs/reports/ARCHITECTURE_ANALYSIS.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
ARCHITECTURE_DEPENDENCY_ANALYSIS_20260330.md,D,docs/reports/2026-03/ARCHITECTURE_DEPENDENCY_ANALYSIS_20260330.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
ARCHITECTURE_HEALTH_0504.md,D,docs/reports/ARCHITECTURE_HEALTH_0504.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
ARCHITECTURE_HEALTH_0507.md,D,docs/reports/ARCHITECTURE_HEALTH_0507.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
ARCHITECTURE_HEALTH_REPORT_20260419.md,D,docs/reports/2026-04/ARCHITECTURE_HEALTH_REPORT_20260419.md,MANUAL,2,untracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
ARCHITECTURE_IMPROVEMENT_PLAN.md,C,docs/roadmaps/ARCHITECTURE_IMPROVEMENT_PLAN.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
ARCHITECTURE_IMPROVEMENT_PLAN_P0.md,C,docs/roadmaps/ARCHITECTURE_IMPROVEMENT_PLAN_P0.md,MANUAL,5,untracked,规划 / 版本路线图类; 被 5 个 md 文档引用
ARCHITECTURE_QUICK_REF.md,E,docs/architecture/ARCHITECTURE_QUICK_REF.md,MANUAL,8,tracked,技术说明类，移入 docs/ 归类; 被 8 个 md 文档引用
ARCHITECTURE_REVIEW.md,D,docs/reports/ARCHITECTURE_REVIEW.md,MANUAL,9,tracked,过程报告/任务产出，按年月归档; 被 9 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
ARCHITECTURE_REVIEW_20260328.md,D,docs/reports/2026-03/ARCHITECTURE_REVIEW_20260328.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
ARCHITECTURE_REVIEW_v1140_20260408.md,D,docs/reports/2026-04/ARCHITECTURE_REVIEW_v1140_20260408.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
ARCHITECTURE_REVIEW_v2.md,E,docs/architecture/ARCHITECTURE_REVIEW_v2.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
ARCHITECTURE_V110_ANALYSIS.md,D,docs/reports/ARCHITECTURE_V110_ANALYSIS.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
ARCHITECTURE_V111_DESIGN.md,E,docs/architecture/ARCHITECTURE_V111_DESIGN.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
ARCHITECTURE_V150_IMPROVEMENT_PLAN.md,C,docs/roadmaps/ARCHITECTURE_V150_IMPROVEMENT_PLAN.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
ARCHITECTURE_V2_DETAILED_20260414.md,D,docs/reports/2026-04/ARCHITECTURE_V2_DETAILED_20260414.md,MANUAL,4,tracked,过程报告/任务产出，按年月归档; 被 4 个 md 文档引用
ARCHITECTURE_WEBSOCKET_REFACTOR_20260413.md,D,docs/reports/2026-04/ARCHITECTURE_WEBSOCKET_REFACTOR_20260413.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
ARCHITECTURE_v140_DESIGN.md,E,docs/architecture/ARCHITECTURE_v140_DESIGN.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
ARCH_BACKEND_CONSOLIDATION_20261020.md,D,docs/reports/2026-10/ARCH_BACKEND_CONSOLIDATION_20261020.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
ARCH_BACKEND_CONSOLIDATION_20261021.md,D,docs/reports/2026-10/ARCH_BACKEND_CONSOLIDATION_20261021.md,MANUAL,8,tracked,过程报告/任务产出，按年月归档; 被 8 个 md 文档引用
ARCH_BACKEND_CONSOLIDATION_PLAN_20261020.md,C,docs/roadmaps/ARCH_BACKEND_CONSOLIDATION_PLAN_20261020.md,MANUAL,3,untracked,规划 / 版本路线图类; 被 3 个 md 文档引用
ARCH_HEALTH_20261020.md,D,docs/reports/2026-10/ARCH_HEALTH_20261020.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
AUTH_MIDDLEWARE_FIX_20260330.md,D,docs/reports/2026-03/AUTH_MIDDLEWARE_FIX_20260330.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
AUTH_SERVICE_ANALYSIS.md,D,docs/reports/AUTH_SERVICE_ANALYSIS.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
AUTH_SYSTEM_README.md,E,docs/security/AUTH_SYSTEM_README.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
AUTH_TEST_FIX_20260329.md,D,docs/reports/2026-03/AUTH_TEST_FIX_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
BOOKING_E2E_TEST_PLAN_20261021.md,C,docs/roadmaps/BOOKING_E2E_TEST_PLAN_20261021.md,MANUAL,1,untracked,规划 / 版本路线图类; 被 1 个 md 文档引用
BOT5_HEALTH_CHECK.md,D,docs/reports/BOT5_HEALTH_CHECK.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
BUGFIX_PERMISSION_MIGRATION_20260330.md,D,docs/reports/2026-03/BUGFIX_PERMISSION_MIGRATION_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
BUGFIX_REVIEW_20260330.md,D,docs/reports/2026-03/BUGFIX_REVIEW_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
BUGFIX_SUGGESTIONS.md,E,docs/quality/BUGFIX_SUGGESTIONS.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
BUGFIX_TESTS_2026-03-24.md,D,docs/reports/2026-03/BUGFIX_TESTS_2026-03-24.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
BUGFIX_TODOS_20260329.md,D,docs/reports/2026-03/BUGFIX_TODOS_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
BUILD_TEST_STATUS_v1140_20260408.md,D,docs/reports/2026-04/BUILD_TEST_STATUS_v1140_20260408.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
BULL_QUEUE_TEST_CASES.md,E,docs/BULL_QUEUE_TEST_CASES.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
BUNDLE_ANALYSIS_20260324.md,D,docs/reports/2026-03/BUNDLE_ANALYSIS_20260324.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
BUNDLE_ANALYSIS_20260326.md,D,docs/reports/2026-03/BUNDLE_ANALYSIS_20260326.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
BUNDLE_ANALYSIS_20261020.md,D,docs/reports/2026-10/BUNDLE_ANALYSIS_20261020.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
BUNDLE_VERIFICATION_20260326.md,D,docs/reports/2026-03/BUNDLE_VERIFICATION_20260326.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
CHANGELOG.md,A,(留在根目录),MANUAL,198,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
CHANGELOG_SYNC_REPORT_20260329.md,D,docs/reports/2026-03/CHANGELOG_SYNC_REPORT_20260329.md,MANUAL,1,untracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
CHANGELOG_UPDATE_20260328.md,D,docs/reports/2026-03/CHANGELOG_UPDATE_20260328.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
CHANGELOG_UPDATE_20260329.md,D,docs/reports/2026-03/CHANGELOG_UPDATE_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
CHANGELOG_UPDATE_20260404.md,D,docs/reports/2026-04/CHANGELOG_UPDATE_20260404.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
CHANGELOG_v140_DRAFT.md,E,docs/releases/CHANGELOG_v140_DRAFT.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
CI-GATE-REGISTRY.md,E,docs/CI-GATE-REGISTRY.md,MANUAL,3,tracked,技术说明类，移入 docs/ 归类; 被代码/脚本引用
CIRCULAR_DEPENDENCIES.md,E,docs/quality/CIRCULAR_DEPENDENCIES.md,MANUAL,9,tracked,技术说明类，移入 docs/ 归类; 被 9 个 md 文档引用
CIRCULAR_DEPENDENCY_VERIFICATION_20260329.md,D,docs/reports/2026-03/CIRCULAR_DEPENDENCY_VERIFICATION_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
CLEANUP_RECOMMENDATIONS.md,E,docs/quality/CLEANUP_RECOMMENDATIONS.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
CLEANUP_REPORT_20261020.md,D,docs/reports/2026-10/CLEANUP_REPORT_20261020.md,MANUAL,1,untracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
CODE_OPT_CLEANUP_20260330_NIGHT.md,D,docs/reports/2026-03/CODE_OPT_CLEANUP_20260330_NIGHT.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
CODE_OPT_REPORT_20261020.md,D,docs/reports/2026-10/CODE_OPT_REPORT_20261020.md,MANUAL,1,untracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
CODE_OPT_SUGGESTIONS.md,E,docs/quality/CODE_OPT_SUGGESTIONS.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
CODE_QUALITY_REPORT_20261208.md,D,docs/reports/2026-12/CODE_QUALITY_REPORT_20261208.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
CODE_QUALITY_REVIEW_0504.md,D,docs/reports/CODE_QUALITY_REVIEW_0504.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
CODE_REVIEW_0511_EVENING.md,D,docs/reports/CODE_REVIEW_0511_EVENING.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
CODE_REVIEW_7ZI_COMPONENTS_20261211.md,D,docs/reports/2026-12/CODE_REVIEW_7ZI_COMPONENTS_20261211.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
CODE_SPLITTING_VERIFICATION.md,D,docs/reports/CODE_SPLITTING_VERIFICATION.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
COLLABORATION_SYSTEM_DESIGN.md,E,docs/realtime-collab/COLLABORATION_SYSTEM_DESIGN.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
COMPONENT_TEST_COVERAGE.md,E,docs/COMPONENT_TEST_COVERAGE.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
CONTENT_STRATEGY_0505_EVENING.md,D,docs/reports/CONTENT_STRATEGY_0505_EVENING.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
CONTRIBUTING.md,A,(留在根目录),MANUAL,26,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被 26 个 md 文档引用
COST_ANALYSIS_v1.4.0.md,C,docs/roadmaps/COST_ANALYSIS_v1.4.0.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
COST_BENEFIT_ANALYSIS_v140.md,E,docs/COST_BENEFIT_ANALYSIS_v140.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
CRON_CLEANUP_0511.md,D,docs/reports/CRON_CLEANUP_0511.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
CRON_DEV_TASK_REPORT_20260403.md,D,docs/reports/2026-04/CRON_DEV_TASK_REPORT_20260403.md,MANUAL,1,untracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
CSP_HEADER_DESIGN_20261020.md,D,docs/reports/2026-10/CSP_HEADER_DESIGN_20261020.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DARK_MODE_DESIGN_20261021.md,D,docs/reports/2026-10/DARK_MODE_DESIGN_20261021.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
DARK_MODE_IMPLEMENTATION_20260329.md,D,docs/reports/2026-03/DARK_MODE_IMPLEMENTATION_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DARK_MODE_IMPLEMENTATION_20261021.md,D,docs/reports/2026-10/DARK_MODE_IMPLEMENTATION_20261021.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
DB_SERVICES_RECOVERY_20261019.md,D,docs/reports/2026-10/DB_SERVICES_RECOVERY_20261019.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DEAD_CODE_CLEANUP_v190.md,E,docs/quality/DEAD_CODE_CLEANUP_v190.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
DEAD_CODE_CLEANUP_v191.md,E,docs/quality/DEAD_CODE_CLEANUP_v191.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
DECISION_PENDING_20261024.md,D,docs/reports/2026-10/DECISION_PENDING_20261024.md,MANUAL,9,tracked,过程报告/任务产出，按年月归档; 被 9 个 md 文档引用
DEPENDENCY_HEALTH_0504.md,D,docs/reports/DEPENDENCY_HEALTH_0504.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
DEPENDENCY_HEALTH_0507.md,D,docs/reports/DEPENDENCY_HEALTH_0507.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
DEPENDENCY_HEALTH_0511_EVENING.md,D,docs/reports/DEPENDENCY_HEALTH_0511_EVENING.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
DEPENDENCY_OPTIMIZATION_20261020.md,D,docs/reports/2026-10/DEPENDENCY_OPTIMIZATION_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DEPLOYMENT-CHECKLIST.md,E,docs/reports/DEPLOYMENT-CHECKLIST.md,MANUAL,8,tracked,docs/ 下已有同名副本，需先比对差异并决定保留哪一份; 被 8 个 md 文档引用
DEPLOYMENT.md,A,(留在根目录),MANUAL,86,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被 86 个 md 文档引用
DEPLOYMENT_GUIDE.md,D,docs/reports/DEPLOYMENT_GUIDE.md,MANUAL,10,tracked,过程报告/任务产出，按年月归档; 被 10 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
DEPLOYMENT_QUICK_REF.md,E,docs/deploy/DEPLOYMENT_QUICK_REF.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
DEPLOYMENT_REPORT_v180.md,E,docs/deploy/DEPLOYMENT_REPORT_v180.md,MANUAL,1,untracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
DEPLOYMENT_TASK_COMPLETION.md,E,docs/deploy/DEPLOYMENT_TASK_COMPLETION.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
DEPLOY_AGENT_SCHEDULER.md,E,docs/deploy/DEPLOY_AGENT_SCHEDULER.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
DEPLOY_IMPROVEMENTS.md,E,docs/deploy/DEPLOY_IMPROVEMENTS.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
DEPLOY_RESULT_2026-03-22.md,D,docs/reports/2026-03/DEPLOY_RESULT_2026-03-22.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DEVELOPMENT_TASK_GENERATOR_0506.md,D,docs/reports/DEVELOPMENT_TASK_GENERATOR_0506.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
DEV_TASKS_20261107_0110_R92.md,D,docs/reports/2026-11/DEV_TASKS_20261107_0110_R92.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
DEV_TASKS_20261209_0009_R98.md,D,docs/reports/2026-12/DEV_TASKS_20261209_0009_R98.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
DEV_TASKS_20261209_0020_R99.md,D,docs/reports/2026-12/DEV_TASKS_20261209_0020_R99.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DEV_TASKS_20261209_0613_R100.md,D,docs/reports/2026-12/DEV_TASKS_20261209_0613_R100.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DEV_TASKS_20261209_0625_R101.md,D,docs/reports/2026-12/DEV_TASKS_20261209_0625_R101.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DEV_TASKS_20261209_0647_R102.md,D,docs/reports/2026-12/DEV_TASKS_20261209_0647_R102.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DEV_TASKS_20261209_2004_R111.md,D,docs/reports/2026-12/DEV_TASKS_20261209_2004_R111.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DEV_TASKS_20261210_0629_R132_CODEOPT.md,D,docs/reports/2026-12/DEV_TASKS_20261210_0629_R132_CODEOPT.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DEV_TASKS_20261210_0629_R132_DOCS.md,D,docs/reports/2026-12/DEV_TASKS_20261210_0629_R132_DOCS.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
DEV_TASKS_20261211_1613_R169.md,D,docs/reports/2026-12/DEV_TASKS_20261211_1613_R169.md,MANUAL,6,tracked,过程报告/任务产出，按年月归档; 被 6 个 md 文档引用
DEV_TASKS_20261212_0014_R171.md,D,docs/reports/2026-12/DEV_TASKS_20261212_0014_R171.md,MANUAL,7,tracked,过程报告/任务产出，按年月归档; 被 7 个 md 文档引用
DEV_TASKS_20261212_0134_R172.md,D,docs/reports/2026-12/DEV_TASKS_20261212_0134_R172.md,MANUAL,7,tracked,过程报告/任务产出，按年月归档; 被 7 个 md 文档引用
DEV_TASKS_20261213_1014_R179.md,D,docs/reports/2026-12/DEV_TASKS_20261213_1014_R179.md,MANUAL,4,tracked,过程报告/任务产出，按年月归档; 被 4 个 md 文档引用
DEV_TASK_TEST_TIMEOUT_FIX_20261020.md,D,docs/reports/2026-10/DEV_TASK_TEST_TIMEOUT_FIX_20261020.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
DEV_TASK_TEST_TIMEOUT_FIX_20261020_NIGHT.md,D,docs/reports/2026-10/DEV_TASK_TEST_TIMEOUT_FIX_20261020_NIGHT.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
DISK_CLEANUP_20261019.md,D,docs/reports/2026-10/DISK_CLEANUP_20261019.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DOCKER_CLEANUP_v150.md,E,docs/deploy/DOCKER_CLEANUP_v150.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
DOCKER_HEALTH_0512.md,D,docs/reports/DOCKER_HEALTH_0512.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
DOCKER_PRODUCTION_VERIFICATION_20260328.md,D,docs/reports/2026-03/DOCKER_PRODUCTION_VERIFICATION_20260328.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DOCKER_QUICK_REF.md,E,docs/deploy/DOCKER_QUICK_REF.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
DOCS_AUDIT_REPORT_0512.md,D,docs/reports/DOCS_AUDIT_REPORT_0512.md,MANUAL,1,untracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
DOCS_SYNC_20260329.md,D,docs/reports/2026-03/DOCS_SYNC_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DOCS_SYNC_20260330_FINAL.md,D,docs/reports/2026-03/DOCS_SYNC_20260330_FINAL.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DOCS_SYNC_SUMMARY_20260329.md,D,docs/reports/2026-03/DOCS_SYNC_SUMMARY_20260329.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
DOCS_SYNC_V160_REPORT_20260401.md,D,docs/reports/2026-04/DOCS_SYNC_V160_REPORT_20260401.md,MANUAL,1,untracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
DOCS_SYNC_v150_20260330.md,D,docs/reports/2026-03/DOCS_SYNC_v150_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DOCS_UPDATE_20260328.md,D,docs/reports/2026-03/DOCS_UPDATE_20260328.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DOCS_UPDATE_20260329.md,D,docs/reports/2026-03/DOCS_UPDATE_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DOCS_V140_UPDATE_SUMMARY.md,D,docs/reports/DOCS_V140_UPDATE_SUMMARY.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
DOCS_WS_API_UPDATE_20260329.md,D,docs/reports/2026-03/DOCS_WS_API_UPDATE_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
DOCUMENTATION_REVIEW.md,D,docs/reports/DOCUMENTATION_REVIEW.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
DOCUMENTATION_UPDATE_V1.4.0.md,C,docs/roadmaps/DOCUMENTATION_UPDATE_V1.4.0.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
DOC_VERSION_UPDATE.md,D,docs/reports/DOC_VERSION_UPDATE.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
DUPLICATE_CODE_CLEANUP_20260329.md,D,docs/reports/2026-03/DUPLICATE_CODE_CLEANUP_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
Docker_Image_Optimization_Report.md,E,docs/deploy/Docker_Image_Optimization_Report.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
Docker_Optimization_Executive_Summary.md,E,docs/deploy/Docker_Optimization_Executive_Summary.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
E2E_IMPLEMENTATION_SUMMARY.md,D,docs/reports/E2E_IMPLEMENTATION_SUMMARY.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
E2E_QUICK_START.md,E,docs/testing/E2E_QUICK_START.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
E2E_TEST_GUIDE.md,D,docs/reports/E2E_TEST_GUIDE.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
ENTERPRISE_REPORTING_SYSTEM_TECHNICAL_SPECIFICATION_v113.md,E,docs/ENTERPRISE_REPORTING_SYSTEM_TECHNICAL_SPECIFICATION_v113.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
ENV_CONFIG_SECURITY.md,E,docs/deploy/ENV_CONFIG_SECURITY.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
ERROR_BOUNDARY_FIX_20260329.md,D,docs/reports/2026-03/ERROR_BOUNDARY_FIX_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
ERROR_HANDLING_AUDIT_20260329.md,D,docs/reports/2026-03/ERROR_HANDLING_AUDIT_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
ERROR_HANDLING_FIX_20260329.md,D,docs/reports/2026-03/ERROR_HANDLING_FIX_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
ERROR_HANDLING_LOGGING_REVIEW.md,D,docs/reports/ERROR_HANDLING_LOGGING_REVIEW.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
ERROR_HANDLING_QUICK_FIX.md,D,docs/reports/ERROR_HANDLING_QUICK_FIX.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
ERROR_HANDLING_REVIEW_SUMMARY.md,D,docs/reports/ERROR_HANDLING_REVIEW_SUMMARY.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
EVOMAP_HEARTBEAT_FIX.md,D,docs/reports/EVOMAP_HEARTBEAT_FIX.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
EVOMAP_INTEGRATION_PLAN.md,C,docs/roadmaps/EVOMAP_INTEGRATION_PLAN.md,MANUAL,2,tracked,规划 / 版本路线图类; 被 2 个 md 文档引用
EXCELJS_MIGRATION_ANALYSIS.md,D,docs/reports/EXCELJS_MIGRATION_ANALYSIS.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
EXECUTOR_LIB_CLEANUP_20260330.md,D,docs/reports/2026-03/EXECUTOR_LIB_CLEANUP_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
EXECUTOR_REPORT_DATABASE_QUERY_CACHE.md,E,docs/EXECUTOR_REPORT_DATABASE_QUERY_CACHE.md,MANUAL,1,untracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
FEATURES.md,A,(留在根目录),MANUAL,8,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被 8 个 md 文档引用
FINANCIAL_ANALYSIS.md,D,docs/reports/FINANCIAL_ANALYSIS.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
FIX_TYPESCRIPT_0505_EVENING.md,D,docs/reports/FIX_TYPESCRIPT_0505_EVENING.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
FRONTEND_UI_REVIEW.md,D,docs/reports/FRONTEND_UI_REVIEW.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
GITHUB-API-TEST-FIX.md,E,docs/dev/GITHUB-API-TEST-FIX.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
GIT_CLEANUP_20260328.md,D,docs/reports/2026-03/GIT_CLEANUP_20260328.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
GIT_COMMIT_PLAN_V130.md,C,docs/roadmaps/GIT_COMMIT_PLAN_V130.md,SAFE,0,untracked,规划 / 版本路线图类
GIT_HISTORY_ANALYSIS.md,D,docs/reports/GIT_HISTORY_ANALYSIS.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
GIT_STATUS_0504.md,D,docs/reports/GIT_STATUS_0504.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
GOOD_SERVICE_FIX.md,D,docs/reports/GOOD_SERVICE_FIX.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
HEALTH_API_DIAGNOSTIC_20260330.md,D,docs/reports/2026-03/HEALTH_API_DIAGNOSTIC_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
HEALTH_CHECK_20260330.md,D,docs/reports/2026-03/HEALTH_CHECK_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
HEALTH_CHECK_20261019.md,D,docs/reports/2026-10/HEALTH_CHECK_20261019.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
HEALTH_CHECK_v130.md,E,docs/monitoring/HEALTH_CHECK_v130.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
HEARTBEAT.md,A,(留在根目录),MANUAL,178,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
I18N_COMPLETION_20260326.md,D,docs/reports/2026-03/I18N_COMPLETION_20260326.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
I18N_EXPANSION_PLAN.md,C,docs/roadmaps/I18N_EXPANSION_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
I18N_EXPANSION_PROGRESS_20260326.md,D,docs/reports/2026-03/I18N_EXPANSION_PROGRESS_20260326.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
I18N_FIXES_20260329.md,D,docs/reports/2026-03/I18N_FIXES_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
I18N_FIX_20260329.md,D,docs/reports/2026-03/I18N_FIX_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
I18N_FIX_REPORT_20260329.md,D,docs/reports/2026-03/I18N_FIX_REPORT_20260329.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
I18N_PHASE2_COMPLETION_20260328.md,D,docs/reports/2026-03/I18N_PHASE2_COMPLETION_20260328.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
I18N_PHASE2_EXECUTION_PLAN.md,C,docs/roadmaps/I18N_PHASE2_EXECUTION_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
I18N_PHASE2_PROGRESS.md,E,docs/i18n/I18N_PHASE2_PROGRESS.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
I18N_PROGRESS_REVIEW.md,D,docs/reports/I18N_PROGRESS_REVIEW.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
IDENTITY.md,A,(留在根目录),MANUAL,7,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
INFRA_HOSTS_HARDENING_20261021.md,D,docs/reports/2026-10/INFRA_HOSTS_HARDENING_20261021.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
INFRA_TAILWIND_FIX_20261021.md,D,docs/reports/2026-10/INFRA_TAILWIND_FIX_20261021.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
JAPANESE_I18N_FIX.md,D,docs/reports/JAPANESE_I18N_FIX.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
LIB_AGENTS_REFACTOR_ANALYSIS.md,D,docs/reports/LIB_AGENTS_REFACTOR_ANALYSIS.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
LIB_AGENTS_REFACTOR_EXECUTION.md,E,docs/LIB_AGENTS_REFACTOR_EXECUTION.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
LIB_AGENTS_REFACTOR_SUMMARY.md,D,docs/reports/LIB_AGENTS_REFACTOR_SUMMARY.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
LIB_AGENTS_TEST_COVERAGE_20260330.md,D,docs/reports/2026-03/LIB_AGENTS_TEST_COVERAGE_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
LIB_LAYER_REFACTOR_ANALYSIS_20260330.md,D,docs/reports/2026-03/LIB_LAYER_REFACTOR_ANALYSIS_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
LIB_REFACTOR_PLAN.md,C,docs/roadmaps/LIB_REFACTOR_PLAN.md,MANUAL,7,tracked,规划 / 版本路线图类; 被 7 个 md 文档引用
LOGGING_HEALTH_CHECK.md,D,docs/reports/LOGGING_HEALTH_CHECK.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
MARKETING_CONTENT.md,E,docs/marketing/MARKETING_CONTENT.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
MARKETING_CONTENT_V140_UPDATE.md,D,docs/reports/MARKETING_CONTENT_V140_UPDATE.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
MEDIA_CONTENT_STRATEGY.md,E,docs/marketing/MEDIA_CONTENT_STRATEGY.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
MEMORY.md,A,(留在根目录),MANUAL,179,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
MEMORY_NEXT16_REVALIDATE_20260413.md,D,docs/reports/2026-04/MEMORY_NEXT16_REVALIDATE_20260413.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
MICROSERVICE_PHASE1_PLAN.md,C,docs/roadmaps/MICROSERVICE_PHASE1_PLAN.md,MANUAL,2,tracked,规划 / 版本路线图类; 被 2 个 md 文档引用
MISSING_COMMIT_MIGRATION.md,E,docs/MISSING_COMMIT_MIGRATION.md,MANUAL,3,tracked,技术说明类，移入 docs/ 归类; 被 3 个 md 文档引用
MOBILE_FIX_COMPLETION_SUMMARY.md,D,docs/reports/MOBILE_FIX_COMPLETION_SUMMARY.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
MONITORING_SETUP.md,E,docs/monitoring/MONITORING_SETUP.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
MULTI_AGENT_SCHEDULING_RESEARCH.md,E,docs/architecture/MULTI_AGENT_SCHEDULING_RESEARCH.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
MULTI_TENANT_IMPLEMENTATION_REPORT.md,D,docs/reports/MULTI_TENANT_IMPLEMENTATION_REPORT.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
MULTI_TENANT_README.md,E,docs/architecture/MULTI_TENANT_README.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
NEXTJS16_MIGRATION_STATUS.md,D,docs/reports/NEXTJS16_MIGRATION_STATUS.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
NEXTJS_UPGRADE_PLAN.md,C,docs/roadmaps/NEXTJS_UPGRADE_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
NEXT_ITERATION_PLAN.md,C,docs/roadmaps/NEXT_ITERATION_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
NEXT_VERSION_PLAN.md,C,docs/roadmaps/NEXT_VERSION_PLAN.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
NGINX_CONFIG_CLEANUP_20261020.md,D,docs/reports/2026-10/NGINX_CONFIG_CLEANUP_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
NPLUS1_FIX_PATCH.md,E,docs/quality/NPLUS1_FIX_PATCH.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
NPM_SECURITY_FIX_20261021.md,D,docs/reports/2026-10/NPM_SECURITY_FIX_20261021.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
NPM_VULNERABILITY_FIX_20261019.md,D,docs/reports/2026-10/NPM_VULNERABILITY_FIX_20261019.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
NPM_VULNERABILITY_FIX_20261020.md,D,docs/reports/2026-10/NPM_VULNERABILITY_FIX_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
NPM_VULN_FIX_20261020.md,D,docs/reports/2026-10/NPM_VULN_FIX_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
OPS_HEALTH_20261020.md,D,docs/reports/2026-10/OPS_HEALTH_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
P0-3_EMAIL_API_ROUTE_20261021.md,D,docs/reports/2026-10/P0-3_EMAIL_API_ROUTE_20261021.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
P1-2_P1-3_DEPENDENCY_AUDIT_20261021.md,D,docs/reports/2026-10/P1-2_P1-3_DEPENDENCY_AUDIT_20261021.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
P1-5_TODO_AUDIT_20261021.md,D,docs/reports/2026-10/P1-5_TODO_AUDIT_20261021.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
P1-7_WEBSOCKET_TESTS_20261021.md,D,docs/reports/2026-10/P1-7_WEBSOCKET_TESTS_20261021.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
PERFORMANCE_ANALYSIS_2026-03-24.md,D,docs/reports/2026-03/PERFORMANCE_ANALYSIS_2026-03-24.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
PERFORMANCE_BUNDLE_ANALYSIS.md,D,docs/reports/PERFORMANCE_BUNDLE_ANALYSIS.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
PERFORMANCE_MONITORING_IMPLEMENTATION_20260326.md,D,docs/reports/2026-03/PERFORMANCE_MONITORING_IMPLEMENTATION_20260326.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
PERFORMANCE_MONITORING_UPGRADE_20260329.md,D,docs/reports/2026-03/PERFORMANCE_MONITORING_UPGRADE_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
PERFORMANCE_OPT_0505_EVENING.md,D,docs/reports/PERFORMANCE_OPT_0505_EVENING.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
PERFORMANCE_OPT_20260329.md,D,docs/reports/2026-03/PERFORMANCE_OPT_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
PERFORMANCE_ROOT_CAUSE_TESTS_20260329.md,D,docs/reports/2026-03/PERFORMANCE_ROOT_CAUSE_TESTS_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
PERMISSION_CONTEXT_MIGRATION_COMPLETED.md,E,docs/security/PERMISSION_CONTEXT_MIGRATION_COMPLETED.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
PERMISSION_CONTEXT_MIGRATION_CONFIRMATION.md,E,docs/security/PERMISSION_CONTEXT_MIGRATION_CONFIRMATION.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
PHASE1_PROGRESS.md,E,docs/PHASE1_PROGRESS.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
PROD-HEALTH-REPORT-2026-04-19.md,E,docs/monitoring/PROD-HEALTH-REPORT-2026-04-19.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
PRODUCTION_DEPLOYMENT_CHECKLIST_v140.md,E,docs/monitoring/PRODUCTION_DEPLOYMENT_CHECKLIST_v140.md,MANUAL,1,untracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
PRODUCTION_HEALTH_CHECK_20260326.md,D,docs/reports/2026-03/PRODUCTION_HEALTH_CHECK_20260326.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
PRODUCTION_HEALTH_CHECK_V2.md,E,docs/monitoring/PRODUCTION_HEALTH_CHECK_V2.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
PRODUCTION_HEALTH_CHECK_V3.md,E,docs/monitoring/PRODUCTION_HEALTH_CHECK_V3.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
PROD_HEALTH_CHECK.md,D,docs/reports/PROD_HEALTH_CHECK.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
QUICK_START.md,E,docs/QUICK_START.md,MANUAL,8,tracked,技术说明类，移入 docs/ 归类; 被代码/脚本引用
R161_执行汇总.md,E,docs/R161_执行汇总.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
RATE_LIMITING_IMPLEMENTATION.md,E,docs/api/RATE_LIMITING_IMPLEMENTATION.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
REACT_PERF_OPTIMIZATION_20261021.md,D,docs/reports/2026-10/REACT_PERF_OPTIMIZATION_20261021.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
README.md,A,(留在根目录),MANUAL,313,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
README_UPDATE_20260329.md,D,docs/reports/2026-03/README_UPDATE_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
README_UPDATE_RECOMMENDATION_20260329.md,D,docs/reports/2026-03/README_UPDATE_RECOMMENDATION_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
README_UPDATE_REPORT_20261020.md,D,docs/reports/2026-10/README_UPDATE_REPORT_20261020.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
README_UPDATE_v190.md,E,docs/README_UPDATE_v190.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
REGRESSION_TEST_PLAN_v1.5.0.md,C,docs/roadmaps/REGRESSION_TEST_PLAN_v1.5.0.md,SAFE,0,untracked,规划 / 版本路线图类
RELEASE_NOTES_v1.4.0.md,C,docs/roadmaps/RELEASE_NOTES_v1.4.0.md,MANUAL,9,tracked,规划 / 版本路线图类; 被 9 个 md 文档引用
RELEASE_SUMMARY_v180.md,E,docs/releases/RELEASE_SUMMARY_v180.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
REPORT_API_PERFORMANCE_ANALYSIS_20261021.md,D,docs/reports/2026-10/REPORT_API_PERFORMANCE_ANALYSIS_20261021.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
REPORT_API_TYPES_AUDIT_v113_20260405.md,D,docs/reports/2026-04/REPORT_API_TYPES_AUDIT_v113_20260405.md,MANUAL,0,untracked,过程报告/任务产出，按年月归档; 被代码/脚本引用
ROADMAP_v1.14.0.md,C,docs/roadmaps/ROADMAP_v1.14.0.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
ROADMAP_v1.5.0.md,C,docs/roadmaps/ROADMAP_v1.5.0.md,MANUAL,12,tracked,规划 / 版本路线图类; 被 12 个 md 文档引用
ROADMAP_v1.5.0_RESEARCH.md,C,docs/roadmaps/ROADMAP_v1.5.0_RESEARCH.md,SAFE,0,tracked,规划 / 版本路线图类
ROOMS_API_FIX_20261020.md,D,docs/reports/2026-10/ROOMS_API_FIX_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
ROOMS_API_VALIDATION_FIX_20261020.md,D,docs/reports/2026-10/ROOMS_API_VALIDATION_FIX_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
ROOM_SYSTEM_UI_20260331.md,D,docs/reports/2026-03/ROOM_SYSTEM_UI_20260331.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
SCHEDULER_BENCHMARK_PLAN.md,C,docs/roadmaps/SCHEDULER_BENCHMARK_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
SCHEDULER_DASHBOARD_INTEGRATION.md,E,docs/agents-scheduler/SCHEDULER_DASHBOARD_INTEGRATION.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
SCHEDULER_DOCKER_DEPLOY.md,E,docs/agents-scheduler/SCHEDULER_DOCKER_DEPLOY.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
SCHEDULER_INTEGRATION_SUMMARY.md,D,docs/reports/SCHEDULER_INTEGRATION_SUMMARY.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
SCHEDULER_SCALABILITY_PLAN.md,C,docs/roadmaps/SCHEDULER_SCALABILITY_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
SCHEDULER_STATE_20261209_0012.md,D,docs/reports/2026-12/SCHEDULER_STATE_20261209_0012.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SCHEDULER_STATE_20261209_0022_R99.md,D,docs/reports/2026-12/SCHEDULER_STATE_20261209_0022_R99.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SCHEDULER_STATE_20261209_0615_R100.md,D,docs/reports/2026-12/SCHEDULER_STATE_20261209_0615_R100.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
SCHEDULER_STATE_20261209_0625_R101.md,D,docs/reports/2026-12/SCHEDULER_STATE_20261209_0625_R101.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SCHEDULER_STATE_20261209_0647_R102.md,D,docs/reports/2026-12/SCHEDULER_STATE_20261209_0647_R102.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SCHEDULER_STATE_20261209_2004_R111.md,D,docs/reports/2026-12/SCHEDULER_STATE_20261209_2004_R111.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SECURITY.md,A,(留在根目录),MANUAL,8,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被 8 个 md 文档引用
SECURITY_AUDIT.md,D,docs/reports/SECURITY_AUDIT.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
SECURITY_AUDIT_20261019.md,D,docs/reports/2026-10/SECURITY_AUDIT_20261019.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
SECURITY_AUDIT_REPORT_20260329.md,D,docs/reports/2026-03/SECURITY_AUDIT_REPORT_20260329.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
SECURITY_AUDIT_ROUND2_20261021.md,D,docs/reports/2026-10/SECURITY_AUDIT_ROUND2_20261021.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
SECURITY_AUTOMATION_PLAN_20260401.md,C,docs/roadmaps/SECURITY_AUTOMATION_PLAN_20260401.md,SAFE,0,untracked,规划 / 版本路线图类
SECURITY_DEPENDENCY_REPORT_20260331.md,D,docs/reports/2026-03/SECURITY_DEPENDENCY_REPORT_20260331.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
SECURITY_FIXES_20260329.md,D,docs/reports/2026-03/SECURITY_FIXES_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SECURITY_FIXES_20261021.md,D,docs/reports/2026-10/SECURITY_FIXES_20261021.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
SECURITY_FIXES_APPLIED.md,E,docs/security/SECURITY_FIXES_APPLIED.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
SECURITY_FIXES_v1.2.1.md,C,docs/roadmaps/SECURITY_FIXES_v1.2.1.md,MANUAL,2,tracked,规划 / 版本路线图类; 被 2 个 md 文档引用
SECURITY_FIXES_v1.3.0.md,C,docs/roadmaps/SECURITY_FIXES_v1.3.0.md,SAFE,0,tracked,规划 / 版本路线图类
SECURITY_FIX_0505_EVENING.md,D,docs/reports/SECURITY_FIX_0505_EVENING.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
SECURITY_FIX_SUMMARY.md,D,docs/reports/SECURITY_FIX_SUMMARY.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
SECURITY_HARDENING_20260329.md,D,docs/reports/2026-03/SECURITY_HARDENING_20260329.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
SECURITY_REVIEW_2026-03-24.md,D,docs/reports/2026-03/SECURITY_REVIEW_2026-03-24.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SECURITY_STATUS_REVIEW_20260412.md,D,docs/reports/2026-04/SECURITY_STATUS_REVIEW_20260412.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SECURITY_TEST_RESULTS.md,E,docs/security/SECURITY_TEST_RESULTS.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
SEO_AND_PROMOTION_STRATEGY_REPORT_COMPLETE.md,E,docs/marketing/SEO_AND_PROMOTION_STRATEGY_REPORT_COMPLETE.md,SAFE,0,untracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
SEO_PROMOTION_REVIEW_20260412.md,D,docs/reports/2026-04/SEO_PROMOTION_REVIEW_20260412.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SERVER_ACTIONS_ASYNC_FIX_20260329.md,D,docs/reports/2026-03/SERVER_ACTIONS_ASYNC_FIX_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SERVER_HEALTH_v150_CHECK.md,D,docs/reports/SERVER_HEALTH_v150_CHECK.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
SERVER_SECURITY_CHECK_20260330.md,D,docs/reports/2026-03/SERVER_SECURITY_CHECK_20260330.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SOUL.md,A,(留在根目录),MANUAL,10,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
SPANISH_UI_FIX_20260329.md,D,docs/reports/2026-03/SPANISH_UI_FIX_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SPRINT3_PLAN_v150.md,C,docs/roadmaps/SPRINT3_PLAN_v150.md,SAFE,0,untracked,规划 / 版本路线图类
SPRINT4_PLAN_v150_DRAFT.md,C,docs/roadmaps/SPRINT4_PLAN_v150_DRAFT.md,MANUAL,1,untracked,规划 / 版本路线图类; 被 1 个 md 文档引用
SPRINT_2_PLAN.md,C,docs/roadmaps/SPRINT_2_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
SSL_DOMAIN_ANALYSIS_20261020.md,D,docs/reports/2026-10/SSL_DOMAIN_ANALYSIS_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SSL_RENEWAL_20261019.md,D,docs/reports/2026-10/SSL_RENEWAL_20261019.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
SSL_RENEWAL_REPORT_20261021.md,D,docs/reports/2026-10/SSL_RENEWAL_REPORT_20261021.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
STAGE_REPORT_20261023.md,D,docs/reports/2026-10/STAGE_REPORT_20261023.md,MANUAL,3,untracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
STRATEGIC_ROADMAP_v150.md,C,docs/roadmaps/STRATEGIC_ROADMAP_v150.md,MANUAL,2,tracked,规划 / 版本路线图类; 被 2 个 md 文档引用
SYSTEM_HEALTH_20261020_AM.md,D,docs/reports/2026-10/SYSTEM_HEALTH_20261020_AM.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
SYSTEM_HEALTH_REPORT_20261020.md,D,docs/reports/2026-10/SYSTEM_HEALTH_REPORT_20261020.md,MANUAL,2,untracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
T100_SECURITY_TESTS.md,B,docs/reports/T100_SECURITY_TESTS.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T101_FRONTEND_TREE_SSOT.md,B,docs/reports/T101_FRONTEND_TREE_SSOT.md,MANUAL,8,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 8 个 md 文档引用
T101_HYGIENE_SSOT.md,B,docs/reports/T101_HYGIENE_SSOT.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T103_AUTH_TEST_FIX.md,B,docs/reports/T103_AUTH_TEST_FIX.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T112_CI_GATE.md,B,docs/reports/T112_CI_GATE.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T115_DOCS_SYNC.md,B,docs/reports/T115_DOCS_SYNC.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T119_CLAWMESH_HEARTBEAT_FIX.md,B,docs/reports/T119_CLAWMESH_HEARTBEAT_FIX.md,MANUAL,5,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 5 个 md 文档引用
T121_DOCS_SYNC.md,B,docs/reports/T121_DOCS_SYNC.md,MANUAL,4,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 4 个 md 文档引用
T122_ANALYTICS_RECONCILE.md,B,docs/reports/T122_ANALYTICS_RECONCILE.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T123_WORKFLOW_API_TESTS.md,B,docs/reports/T123_WORKFLOW_API_TESTS.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T130_TYPES_ESLINT_FIX.md,B,docs/reports/T130_TYPES_ESLINT_FIX.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T132_DOCS_CONSISTENCY.md,B,docs/reports/T132_DOCS_CONSISTENCY.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T135_DEPLOY_READINESS.md,B,docs/reports/T135_DEPLOY_READINESS.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T141_BACKEND_CONSOLIDATION_AUDIT.md,B,docs/reports/T141_BACKEND_CONSOLIDATION_AUDIT.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T161_TS_FIX_MCP_20261026.md,B,docs/reports/T161_TS_FIX_MCP_20261026.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T196_DEPLOY_READINESS_20261027.md,B,docs/reports/T196_DEPLOY_READINESS_20261027.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T209_TS_FIX_ROOM_20261027.md,B,docs/reports/T209_TS_FIX_ROOM_20261027.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T210_TS_FIX_DB_20261027.md,B,docs/reports/T210_TS_FIX_DB_20261027.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T211_TS_FIX_MISC_20261027.md,B,docs/reports/T211_TS_FIX_MISC_20261027.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T212_CORS_LINT_20261027.md,B,docs/reports/T212_CORS_LINT_20261027.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T217_ESLINT_CLEANUP_20261028.md,B,docs/reports/T217_ESLINT_CLEANUP_20261028.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T220_CHANGELOG_AUDIT_20261028.md,B,docs/reports/T220_CHANGELOG_AUDIT_20261028.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T239_quality_gate_audit.md,B,docs/reports/T239_quality_gate_audit.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T240_tech_debt_audit.md,B,docs/reports/T240_tech_debt_audit.md,MANUAL,6,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 6 个 md 文档引用
T249_导出接口接真实数据库.md,B,docs/reports/T249_导出接口接真实数据库.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T250_子任务自动重试.md,B,docs/reports/T250_子任务自动重试.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T251_加密服务测试与缺陷修复.md,B,docs/reports/T251_加密服务测试与缺陷修复.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T252_子任务自动重试测试收尾.md,B,docs/reports/T252_子任务自动重试测试收尾.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T253_导出接口接真实数据库.md,B,docs/reports/T253_导出接口接真实数据库.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T254_加密服务测试与密钥轮换.md,B,docs/reports/T254_加密服务测试与密钥轮换.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T259_审计日志测试补齐与缺陷修复.md,B,docs/reports/T259_审计日志测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T260R_智能体核心仓库重复实现收敛.md,B,docs/reports/T260R_智能体核心仓库重复实现收敛.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T260_智能体核心仓库重复实现收敛.md,B,docs/reports/T260_智能体核心仓库重复实现收敛.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T261R_工作流执行器重复实现收敛.md,B,docs/reports/T261R_工作流执行器重复实现收敛.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T261_工作流执行器重复实现收敛.md,B,docs/reports/T261_工作流执行器重复实现收敛.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T262_计费服务测试补齐与缺陷修复.md,B,docs/reports/T262_计费服务测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T263_配置中心测试补齐与缺陷修复.md,B,docs/reports/T263_配置中心测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T264_协同编辑双栈审计与缺陷修复.md,B,docs/reports/T264_协同编辑双栈审计与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T265_A2A协议层测试补齐与缺陷修复.md,B,docs/reports/T265_A2A协议层测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T266_经济系统测试补齐与缺陷修复.md,B,docs/reports/T266_经济系统测试补齐与缺陷修复.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T267_插件系统测试补齐与缺陷修复.md,B,docs/reports/T267_插件系统测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T268_消息队列测试补齐与缺陷修复.md,B,docs/reports/T268_消息队列测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T269_健康监控与日志聚合测试补齐.md,B,docs/reports/T269_健康监控与日志聚合测试补齐.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T270_链路追踪与可观测性测试补齐.md,B,docs/reports/T270_链路追踪与可观测性测试补齐.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T271R_计费服务测试补齐重做.md,B,docs/reports/T271R_计费服务测试补齐重做.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T271_计费服务测试补齐与缺陷修复.md,B,docs/reports/T271_计费服务测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T272R_限流仪表板失败用例修复.md,B,docs/reports/T272R_限流仪表板失败用例修复.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T272_限流仪表板数据库层测试补齐与缺陷修复.md,B,docs/reports/T272_限流仪表板数据库层测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T273_统一错误体系测试补齐与缺陷修复.md,B,docs/reports/T273_统一错误体系测试补齐与缺陷修复.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T274R_经济系统信用分测试修复.md,B,docs/reports/T274R_经济系统信用分测试修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T274_经济系统测试收尾与缺陷修复.md,B,docs/reports/T274_经济系统测试收尾与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T275R_日志聚合失败用例修复.md,B,docs/reports/T275R_日志聚合失败用例修复.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T275_日志聚合缺陷修复与测试补齐.md,B,docs/reports/T275_日志聚合缺陷修复与测试补齐.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T276R_插件系统失败用例修复.md,B,docs/reports/T276R_插件系统失败用例修复.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T276_插件系统失败用例修复与测试补齐.md,B,docs/reports/T276_插件系统失败用例修复与测试补齐.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T277R_可观测性缺陷修复与测试补齐.md,B,docs/reports/T277R_可观测性缺陷修复与测试补齐.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T277_可观测性链路测试补齐与缺陷修复.md,B,docs/reports/T277_可观测性链路测试补齐与缺陷修复.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T292_反馈反垃圾测试补齐与缺陷修复.md,B,docs/reports/T292_反馈反垃圾测试补齐与缺陷修复.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T31_BACKEND_CONSOLIDATION_PLAN_20261022.md,B,docs/reports/T31_BACKEND_CONSOLIDATION_PLAN_20261022.md,MANUAL,2,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T35_BACKEND_LINT_GATE_20261022.md,B,docs/reports/T35_BACKEND_LINT_GATE_20261022.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T3_DOCS_SYNC_20261021.md,B,docs/reports/T3_DOCS_SYNC_20261021.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T47_BACKEND_CI_COVERAGE_UUID_20261023.md,B,docs/reports/T47_BACKEND_CI_COVERAGE_UUID_20261023.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T635_性能P1-analytics-dashboard组件报告.md,B,docs/reports/T635_性能P1-analytics-dashboard组件报告.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T666_utils去重报告.md,B,docs/reports/T666_utils去重报告.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T68_BACKEND_LINT_CLEANUP_20261023.md,B,docs/reports/T68_BACKEND_LINT_CLEANUP_20261023.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T70_BACKEND_FIXES.md,B,docs/reports/T70_BACKEND_FIXES.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T71_BACKEND_LINT_CLEANUP.md,B,docs/reports/T71_BACKEND_LINT_CLEANUP.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T72_FRONTEND_LINT_CLEANUP.md,B,docs/reports/T72_FRONTEND_LINT_CLEANUP.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T75_BACKEND_LINT_WARNINGS.md,B,docs/reports/T75_BACKEND_LINT_WARNINGS.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T76_ERROR_REPORTING_TESTS.md,B,docs/reports/T76_ERROR_REPORTING_TESTS.md,MANUAL,5,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 5 个 md 文档引用
T79_DOCS_SYNC.md,B,docs/reports/T79_DOCS_SYNC.md,MANUAL,3,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 3 个 md 文档引用
T7_SMS_CHANNEL_TEST_20261021.md,B,docs/reports/T7_SMS_CHANNEL_TEST_20261021.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T81_DEPLOY_READINESS.md,B,docs/reports/T81_DEPLOY_READINESS.md,MANUAL,7,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 7 个 md 文档引用
T82_COLLAB_CLIENT_FIX.md,B,docs/reports/T82_COLLAB_CLIENT_FIX.md,MANUAL,4,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 4 个 md 文档引用
T85_FRONTEND_TEST_AUDIT.md,B,docs/reports/T85_FRONTEND_TEST_AUDIT.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T86_DOCS_SYNC.md,B,docs/reports/T86_DOCS_SYNC.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T90_DEPLOY_HEALTHCHECK_FIX.md,B,docs/reports/T90_DEPLOY_HEALTHCHECK_FIX.md,MANUAL,4,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被代码/脚本引用
T910-R174_报告_文档索引登记.md,E,docs/T910-R174_报告_文档索引登记.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
T911-R174_报告_CSRF安全核查.md,E,docs/T911-R174_报告_CSRF安全核查.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
T914_报告_测试覆盖缺口分析_R174.md,B,docs/reports/T914_报告_测试覆盖缺口分析_R174.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T915_报告_代码质量抽样审计_R174.md,B,docs/reports/T915_报告_代码质量抽样审计_R174.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T91_PRODUCTION_TOPOLOGY.md,B,docs/reports/T91_PRODUCTION_TOPOLOGY.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T920_报告_contact-import-API测试.md,B,docs/reports/T920_报告_contact-import-API测试.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T921_报告_测试卫生清理.md,B,docs/reports/T921_报告_测试卫生清理.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T922_报告_collab-types类型修复.md,B,docs/reports/T922_报告_collab-types类型修复.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T923_报告_死控件清理.md,B,docs/reports/T923_报告_死控件清理.md,SAFE,0,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
T924_报告_插件类型建模.md,B,docs/reports/T924_报告_插件类型建模.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
T957_报告.md,B,docs/reports/T957_报告.md,MANUAL,4,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 4 个 md 文档引用
T958_报告.md,B,docs/reports/T958_报告.md,MANUAL,4,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 4 个 md 文档引用
T959_报告.md,B,docs/reports/T959_报告.md,MANUAL,4,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 4 个 md 文档引用
T97_FRONTEND_TREE_DEDUP_AUDIT.md,B,docs/reports/T97_FRONTEND_TREE_DEDUP_AUDIT.md,MANUAL,5,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 5 个 md 文档引用
T98_STATE_TASKS_JSON_NOISE.md,B,docs/reports/T98_STATE_TASKS_JSON_NOISE.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
T99_AUTH_TIMING_FIX.md,B,docs/reports/T99_AUTH_TIMING_FIX.md,MANUAL,2,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
TAILWIND_V4_P0_FIX_20261021.md,D,docs/reports/2026-10/TAILWIND_V4_P0_FIX_20261021.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
TASK_1_API_DOCS_20260327.md,B,docs/reports/TASK_1_API_DOCS_20260327.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
TASK_2_TEST_COVERAGE_20260327.md,B,docs/reports/TASK_2_TEST_COVERAGE_20260327.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
TASK_3_CODE_CLEANUP_20260327.md,B,docs/reports/TASK_3_CODE_CLEANUP_20260327.md,MANUAL,1,tracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
TASK_BUGFIX_MEETINGROOM_20260327.md,B,docs/reports/TASK_BUGFIX_MEETINGROOM_20260327.md,SAFE,0,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
TASK_CACHE_API_TESTS_20260327.md,B,docs/reports/TASK_CACHE_API_TESTS_20260327.md,SAFE,0,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
TASK_CSS_AUDIT_20260327.md,B,docs/reports/TASK_CSS_AUDIT_20260327.md,MANUAL,1,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
TASK_DOCS_CHANGELOG_20260327.md,B,docs/reports/TASK_DOCS_CHANGELOG_20260327.md,SAFE,0,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
TASK_OPT_PERF_20260327.md,B,docs/reports/TASK_OPT_PERF_20260327.md,SAFE,0,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
TASK_TEST_RESULTS_CLEANUP_20260327.md,B,docs/reports/TASK_TEST_RESULTS_CLEANUP_20260327.md,MANUAL,1,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
TASK_TURBOPACK_INTEGRATION_20260328.md,B,docs/reports/TASK_TURBOPACK_INTEGRATION_20260328.md,MANUAL,2,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 2 个 md 文档引用
TASK_V130_PLANNING_20260327.md,B,docs/reports/TASK_V130_PLANNING_20260327.md,MANUAL,1,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/; 被 1 个 md 文档引用
TASK_V130_PLANNING_20260328.md,B,docs/reports/TASK_V130_PLANNING_20260328.md,SAFE,0,untracked,任务报告类，按 docs/reports/README.md 约定应入 docs/reports/
TECH_DEBT_ANALYSIS_v1.5.0.md,C,docs/roadmaps/TECH_DEBT_ANALYSIS_v1.5.0.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
TECH_DEBT_CLEANUP_PLAN.md,C,docs/roadmaps/TECH_DEBT_CLEANUP_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
TECH_DEBT_REVIEW_20261021.md,D,docs/reports/2026-10/TECH_DEBT_REVIEW_20261021.md,MANUAL,3,tracked,过程报告/任务产出，按年月归档; 被 3 个 md 文档引用
TEST-FAILURE-ANALYSIS.md,E,docs/testing/TEST-FAILURE-ANALYSIS.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
TEST-FIXES-2026-03-24.md,E,docs/testing/TEST-FIXES-2026-03-24.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
TESTING.md,A,(留在根目录),MANUAL,27,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被 27 个 md 文档引用
TESTING_GUIDE.md,D,docs/reports/TESTING_GUIDE.md,MANUAL,27,tracked,过程报告/任务产出，按年月归档; 被 27 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
TESTING_REPORT_v1.4.0_PERFORMANCE_MONITORING.md,C,docs/roadmaps/TESTING_REPORT_v1.4.0_PERFORMANCE_MONITORING.md,MANUAL,2,untracked,规划 / 版本路线图类; 被 2 个 md 文档引用
TEST_COVERAGE_ANALYSIS.md,D,docs/reports/TEST_COVERAGE_ANALYSIS.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
TEST_COVERAGE_ANALYSIS_20261019.md,D,docs/reports/2026-10/TEST_COVERAGE_ANALYSIS_20261019.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
TEST_COVERAGE_ANALYSIS_v2.md,E,docs/testing/TEST_COVERAGE_ANALYSIS_v2.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
TEST_COVERAGE_IMPROVEMENT_PLAN.md,C,docs/roadmaps/TEST_COVERAGE_IMPROVEMENT_PLAN.md,MANUAL,2,tracked,规划 / 版本路线图类; 被 2 个 md 文档引用
TEST_COVERAGE_V2.md,E,docs/testing/TEST_COVERAGE_V2.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
TEST_COVERAGE_v190.md,E,docs/testing/TEST_COVERAGE_v190.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
TEST_FIX_PROGRESS.md,E,docs/testing/TEST_FIX_PROGRESS.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
TEST_HEALTH_0511.md,D,docs/reports/TEST_HEALTH_0511.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
TEST_HEALTH_0511_EVENING.md,D,docs/reports/TEST_HEALTH_0511_EVENING.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
TEST_HEALTH_20261020.md,D,docs/reports/2026-10/TEST_HEALTH_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
TEST_PERFORMANCE_ANALYSIS.md,D,docs/reports/TEST_PERFORMANCE_ANALYSIS.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
TEST_TIMEOUT_FIX_20261020.md,D,docs/reports/2026-10/TEST_TIMEOUT_FIX_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
TODOS_UPDATE_20261020.md,D,docs/reports/2026-10/TODOS_UPDATE_20261020.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
TOMORROWS_PLAN_20261020.md,C,docs/roadmaps/TOMORROWS_PLAN_20261020.md,SAFE,0,untracked,规划 / 版本路线图类
TOOLS.md,A,(留在根目录),MANUAL,20,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
TROUBLESHOOTING.md,E,docs/TROUBLESHOOTING.md,MANUAL,5,tracked,技术说明类，移入 docs/ 归类; 被 5 个 md 文档引用
TS_FIX_PLAN.md,C,docs/roadmaps/TS_FIX_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
TS_TEST_FIX_REPORT_20261020.md,D,docs/reports/2026-10/TS_TEST_FIX_REPORT_20261020.md,SAFE,0,untracked,过程报告/任务产出，按年月归档
TURBOPACK_CONFIG_MIGRATION_20260328.md,D,docs/reports/2026-03/TURBOPACK_CONFIG_MIGRATION_20260328.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
TURBOPACK_IMPLEMENTATION_SUMMARY.md,D,docs/reports/TURBOPACK_IMPLEMENTATION_SUMMARY.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
TURBOPACK_MIGRATION_ASSESSMENT.md,E,docs/migration/TURBOPACK_MIGRATION_ASSESSMENT.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
TURBOPACK_PRODUCTION_IMPLEMENTATION_20260328.md,D,docs/reports/2026-03/TURBOPACK_PRODUCTION_IMPLEMENTATION_20260328.md,MANUAL,2,tracked,过程报告/任务产出，按年月归档; 被 2 个 md 文档引用
TURBOPACK_RESEARCH_20260328.md,D,docs/reports/2026-03/TURBOPACK_RESEARCH_20260328.md,MANUAL,6,tracked,过程报告/任务产出，按年月归档; 被 6 个 md 文档引用
TYPESCRIPT_STRICT_MIGRATION_PLAN.md,C,docs/roadmaps/TYPESCRIPT_STRICT_MIGRATION_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
UNDICI_SECURITY_FIX_20260329.md,D,docs/reports/2026-03/UNDICI_SECURITY_FIX_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
UPGRADE_NEXT15.md,E,docs/migration/UPGRADE_NEXT15.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
USER.md,A,(留在根目录),MANUAL,9,tracked,现行核心 / OpenClaw 工作区元数据，根路径是工具与脚本的约定位置; 被代码/脚本引用
USER_EXPERIENCE_REPORT_v150.md,E,docs/USER_EXPERIENCE_REPORT_v150.md,MANUAL,1,untracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
USER_FEEDBACK_ANALYSIS_v140.md,E,docs/USER_FEEDBACK_ANALYSIS_v140.md,MANUAL,4,tracked,技术说明类，移入 docs/ 归类; 被 4 个 md 文档引用
UX_AUDIT_v180.md,E,docs/UX_AUDIT_v180.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
V1.1.0_ROADMAP.md,C,docs/roadmaps/V1.1.0_ROADMAP.md,SAFE,0,tracked,规划 / 版本路线图类
V1.2.0_ROADMAP.md,C,docs/roadmaps/V1.2.0_ROADMAP.md,SAFE,0,tracked,规划 / 版本路线图类
V130_PROMOTION_PLAN.md,C,docs/roadmaps/V130_PROMOTION_PLAN.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
VERSION_PLAN_v1.12.2.md,C,docs/roadmaps/VERSION_PLAN_v1.12.2.md,SAFE,0,untracked,规划 / 版本路线图类
VITEST_UPDATE_20260329.md,D,docs/reports/2026-03/VITEST_UPDATE_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
WEBOSOCKET_TEST_FIX_PLAN.md,C,docs/roadmaps/WEBOSOCKET_TEST_FIX_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
WEBSOCKET_COMPRESSION_V112_QUICKSTART.md,E,docs/websocket/WEBSOCKET_COMPRESSION_V112_QUICKSTART.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
WEBSOCKET_RECONNECT_IMPROVEMENTS.md,E,docs/websocket/WEBSOCKET_RECONNECT_IMPROVEMENTS.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
WEBSOCKET_STABILITY.md,E,docs/websocket/WEBSOCKET_STABILITY.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
WEBSOCKET_VERIFICATION_CHECKLIST.md,E,docs/websocket/WEBSOCKET_VERIFICATION_CHECKLIST.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
WORKFLOW_HEALTH_CHECK.md,D,docs/reports/WORKFLOW_HEALTH_CHECK.md,SAFE,0,tracked,过程报告/任务产出，按年月归档; 无日期，归入 docs/reports/ 顶层
WORKFLOW_ORCHESTRATOR_ARCHITECTURE.md,E,docs/workflow/WORKFLOW_ORCHESTRATOR_ARCHITECTURE.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
WORKFLOW_VERSION_HISTORY_IMPLEMENTATION.md,E,docs/workflow/WORKFLOW_VERSION_HISTORY_IMPLEMENTATION.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
WS_WEBSOCKET_REFACTOR_PLAN.md,C,docs/roadmaps/WS_WEBSOCKET_REFACTOR_PLAN.md,SAFE,0,tracked,规划 / 版本路线图类
XLSX_REPLACEMENT_20260329.md,D,docs/reports/2026-03/XLSX_REPLACEMENT_20260329.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
ZUSTAND_MIGRATION_GUIDE.md,D,docs/reports/ZUSTAND_MIGRATION_GUIDE.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用; 无日期，归入 docs/reports/ 顶层
agent-landscape-2026-05-04.md,D,docs/reports/2026-05/agent-landscape-2026-05-04.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
cleanup-report.md,E,docs/quality/cleanup-report.md,MANUAL,3,tracked,技术说明类，移入 docs/ 归类; 被 3 个 md 文档引用
code-review-2026-05-04.md,D,docs/reports/2026-05/code-review-2026-05-04.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
deployment-check-2026-05-04.md,D,docs/reports/2026-05/deployment-check-2026-05-04.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
duplicates-summary.md,E,docs/duplicates-summary.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
error-handling-completion-summary.md,E,docs/api/error-handling-completion-summary.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
error-handling.md,E,docs/api/error-handling.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
eslint-fix-report.md,E,docs/eslint-fix-report.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
evomap-integration-report-0419.md,E,docs/evomap-integration-report-0419.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
github-issues.md,E,docs/dev/github-issues.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
i18n-fix-report.md,E,docs/reports/i18n-fix-report.md,MANUAL,3,tracked,docs/ 下已有同名副本，需先比对差异并决定保留哪一份; 被 3 个 md 文档引用
multi-model-cost-optimization-2026-12-11.md,D,docs/reports/2026-12/multi-model-cost-optimization-2026-12-11.md,SAFE,0,tracked,过程报告/任务产出，按年月归档
route-fix-2026-05-04.md,D,docs/reports/2026-05/route-fix-2026-05-04.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
seo-audit-2026-05-04.md,D,docs/reports/2026-05/seo-audit-2026-05-04.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
server-health-2026-05-04.md,D,docs/reports/2026-05/server-health-2026-05-04.md,MANUAL,1,tracked,过程报告/任务产出，按年月归档; 被 1 个 md 文档引用
test-coverage-enhancement-report.md,E,docs/testing/test-coverage-enhancement-report.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
test-coverage-summary.md,E,docs/testing/test-coverage-summary.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
test-fix-summary.md,E,docs/testing/test-fix-summary.md,MANUAL,1,tracked,技术说明类，移入 docs/ 归类; 被 1 个 md 文档引用
test-status-report.md,E,docs/testing/test-status-report.md,MANUAL,2,tracked,技术说明类，移入 docs/ 归类; 被 2 个 md 文档引用
unused-code-analysis-report.md,E,docs/unused-code-analysis-report.md,SAFE,0,tracked,技术说明类，移入 docs/ 归类; 按主题前缀归类
v1.13.0_ROADMAP_PREVIEW.md,C,docs/roadmaps/v1.13.0_ROADMAP_PREVIEW.md,MANUAL,3,tracked,规划 / 版本路线图类; 被 3 个 md 文档引用
v1.7.0_IMPLEMENTATION_PLAN_DETAILED.md,C,docs/roadmaps/v1.7.0_IMPLEMENTATION_PLAN_DETAILED.md,SAFE,0,untracked,规划 / 版本路线图类
v110_AI_ENHANCEMENT_ROADMAP.md,C,docs/roadmaps/v110_AI_ENHANCEMENT_ROADMAP.md,MANUAL,8,tracked,规划 / 版本路线图类; 被 8 个 md 文档引用
v111_ROADMAP.md,C,docs/roadmaps/v111_ROADMAP.md,MANUAL,4,tracked,规划 / 版本路线图类; 被 4 个 md 文档引用
v130_ROADMAP_COMPLETION.md,C,docs/roadmaps/v130_ROADMAP_COMPLETION.md,MANUAL,1,tracked,规划 / 版本路线图类; 被 1 个 md 文档引用
v130_ROADMAP_DRAFT.md,C,docs/roadmaps/v130_ROADMAP_DRAFT.md,MANUAL,2,tracked,规划 / 版本路线图类; 被 2 个 md 文档引用
v190_ROADMAP.md,C,docs/roadmaps/v190_ROADMAP.md,MANUAL,4,tracked,规划 / 版本路线图类; 被 4 个 md 文档引用
```

---

## 附录 B：本方案的复算方法

```bash
# 根目录 *.md 总数
find . -maxdepth 1 -name '*.md' | wc -l

# 已跟踪的根目录 md 数量
git -c core.quotepath=false ls-files | grep -E '^[^/]+\.md$' | wc -l   # 454（注意关 quote.escape 中文名）

# 未跟踪且被 ignore 的根文档
git ls-files --others --exclude-standard | grep -E '^[^/]+\.md$' | wc -l   # 0：未跟踪的根文档全部被 gitignore 命中

# 单文件引用点扫描
rg -F -l '某文件.md' --glob '!node_modules' --glob '!.next' .

# 索引一致性
node scripts/gen-docs-index.mjs --check
```

> 附录 B 命令于 2026-12-13 在 `/root/.openclaw/workspace`（`main` @ `26b873ba2d`）实跑，输出与本文一致。