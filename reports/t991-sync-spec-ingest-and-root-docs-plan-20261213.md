# T991 — 多副本同步规范入仓 + 清除失效脚本引用 + 根目录文档治理方案

- **任务单**：`docs/dev-task-20261213-R200-T988-991.md` § T991
- **执行人**：开发子代理（`agent:main:subagent:08c77694-…`，session label `t991-docs-governance`）
- **执行时间**：2026-12-13 21:2x – 21:4x (Asia/Shanghai)
- **工作目录**：`/root/.openclaw/workspace`（`main` @ `26b873ba2d`）
- **类型**：文档治理（新增规范 + 引用订正 + 治理方案，**未移动任何文件**）

---

## 1. 改动文件清单

| # | 文件 | 类型 | 说明 |
|---|---|---|---|
| 1 | `docs/同步规范-多副本.md` | **新增** | 仓内自举版多副本同步规范（全文重写，非原文镜像） |
| 2 | `docs/reports/root-docs-governance-plan.md` | **新增** | 根目录 504 个 `*.md` 的分类统计 + 逐条建议清单 + 分批执行与回滚方案（附录 A 为 504 行 CSV） |
| 3 | `AGENTS.md` | 修改 | 首段「动手前必读」指向仓内 `docs/同步规范-多副本.md`；`pull_robust.py` 引用改为通用表述 |
| 4 | `botmem/AGENTS.md` | 修改 | 同上（`botmem` 为独立子模块，改动须在 `botmem` 仓内另行提交） |
| 5 | `docs/INDEX.md` | 修改 | 登记 `docs/同步规范-多副本.md`（快速开始节 + 根目录高价值文档登记节）与 `docs/reports/root-docs-governance-plan.md`（报告归档节）；**自动区块已用 `--write` 重生成** |
| 6 | `reports/t991-sync-spec-ingest-and-root-docs-plan-20261213.md` | **新增** | 本报告 |

**未改动**（按任务单要求）：
- `docs/DEV-TASKS-2026-12-10.md:184` —— 历史任务记录，**保留原样**（其中 `pull_robust.py` 字样为历史快照，不改写原文；已在治理方案 §5 遗留项中登记）。
- `docs/dev-task-20261213-R200-T988-991.md` —— 本轮派单文件本身。
- 任何 `.env.*`、`package.json`（version 未动）。
- 未执行 `git commit` / `push` / `reset` / `clean` / `mv`。

---

## 2. 问题根因

### 2.1 首要必读指向仓外路径 → 服务器 / 新副本无法自举

原 `AGENTS.md` 首段：

```
> **动手前必读**：`E:/hong/plcworks/docs/同步规范-多副本.md`（多副本同步铁律；当前服务器工作副本为 `/root/.openclaw/workspace`）。
```

该路径是**本机 Windows** 上的仓外文件。服务器工作副本（`/root/.openclaw/workspace`）与新建副本都读不到它，
导致「动手前必读」在最需要它的场景下失效。实测确认服务器上不存在该路径：

```console
$ find / -maxdepth 3 -name "plcworks" 2>/dev/null
/data/plcworks

$ ls -la /data/plcworks
total 8
drwx------ 2 root root 4096 Nov  6 05:04 .
drwx------ 14 root root 4096 Nov 11 07:04 ..

$ ls /data/plcworks/docs      # 空目录，无 docs/
```

→ 结论：原文**不可达**，无法转载；仓内 `AGENTS.md` / `README.md` 中已成文的铁律是唯一可用事实源，
因此**新写**一份仓内版并在文首声明「依据仓内既有铁律重写，供服务器/新副本自举使用」。

### 2.2 失效脚本 `pull_robust.py` 仍被引用

`AGENTS.md:27` 与 `botmem/AGENTS.md:27` 都写着「用 `pull_robust.py` 分片 + md5 校验」。
该脚本**不在工作区**（`scripts/` 下亦无），新副本照抄即会踩空。处置：删除脚本名，保留
「`git bundle create` → `split` 分片 → `md5sum` 校验」这一**通用做法**，并补上可复制的完整命令。

### 2.3 根目录 504 个 `*.md` 与既有约定冲突

- `README.md:22` 与 `docs/reports/README.md`：「**根目录不再放 `T*_报告.md`**，新报告一律写入 `docs/reports/`」；
- `docs/INDEX.md` §「📏 文档收录规则」：`docs/*.md` 为 L4 散落文档，由自动清单兜底 —— 根目录的流水账**本就不在索引体系内**。

→ 处置：**只出方案不做迁移**（任务单明确要求），产出逐条建议清单 + 分批执行与回滚方案。

---

## 3. 交付物内容要点

### 3.1 `docs/同步规范-多副本.md`

文首明确声明：

> **本文件是依据仓内既有铁律重写的版本，供服务器 / 新副本自举使用。**
> 它**不是**任何仓外文件（如 `E:/hong/plcworks/docs/同步规范-多副本.md`）的镜像或转载，也不声称与原文逐字一致。

正文 7 节：副本拓扑（含 `origin`/`7zi`/`ssh`/`botmem` 四个 remote 别名实况）、5 条铁律、标准同步流程（含留档分支与 `.env.production` 复核）、通道现实 + 两种拉大仓做法（通用 `split`/`cat`/`md5sum`）、5 条已知坑、新副本自举清单、相关文档。

**事实来源（全部可在仓内核对）**：`AGENTS.md` 铁律与通道现实、`README.md` §「🔁 多副本同步」与 §「贡献与铁律」、
`docs/reports/R187-C-branch-governance.md`、`docs/cleanup-decision-2026-12-12.md`、
`git remote -v` 实测（`origin`/`7zi`/`ssh` → `songzuo/7zi`，`botmem` → `songzuo/botmem`）。
**未虚构任何原文内容，未编造原文件条款。**

### 3.2 `docs/reports/root-docs-governance-plan.md`

**分类统计**（口径：`find . -maxdepth 1 -name '*.md'` = **504**）：

| 类别 | 数量 | 占比 | 建议去向 |
|---|---:|---:|---|
| A 现行核心 / 工作区元数据 | 15 | 3.0% | （留在根目录） |
| B 任务报告（`T*_`/`TASK_*`） | 103 | 20.4% | `docs/reports/` |
| C 规划 / 版本路线图 | 52 | 10.3% | `docs/roadmaps/` |
| D 过程报告 / 任务产出 | 228 | 45.2% | `docs/reports/<YYYY-MM>/` |
| E 其他技术文档 | 106 | 21.0% | `docs/<主题>/` |
| **合计** | **504** | 100% | — |

**Git 跟踪状态**：已跟踪 454；未跟踪 50 且全部被 `.gitignore` 命中（`*_REPORT_*.md` / `*_PLAN_*.md` / `TASK_*.md` 等规则），属本地产物，**本方案一律不动**。

**安全性标注**：🟢 可安全移动 **208**（零 md 引用 + 零代码/脚本引用 + 无同名冲突）；🟡 需人工确认 **296**（被 md 引用 / 被代码脚本引用 / 目标已有同名 / 属现行核心）。
其中被**代码或脚本**引用的 15 个（含 `README.md`、`API.md`、`CHANGELOG.md`、`AGENTS.md`、`MEMORY.md`、`HEARTBEAT.md`、`IDENTITY.md`、`SOUL.md`、`TOOLS.md`、`USER.md`、`QUICK_START.md`、`CI-GATE-REGISTRY.md`、`A2A_PROTOCOL_V2_IMPLEMENTATION.md`、`REPORT_API_TYPES_AUDIT_v113_20260405.md`、`T90_DEPLOY_HEALTHCHECK_FIX.md`）标注为**禁止直接移动**。

**疑似重复双份**：文件名归一化比对出 **16 组**（见方案 §2.3）；内容 6-gram 相似度实测仅 `T261_工作流执行器重复实现收敛.md` ↔ `T261R_…` 达 **0.647**（其余两两 < 0.6），据此判定为「R 重做版」。跨目录同名（根 vs `docs/`）8 个，按 Canonical 定版规则根侧不动、`docs/` 侧为归档副本。

**逐条清单**：附录 A 为 **504 行 CSV**（`file,category,target,status,md_refs,git,note`），可直接脚本化执行。

**分批执行**（B0–B6）：B0 基线快照 → B1 任务报告 → B2 过程报告（按年月）→ B3 路线图 → B4 主题文档 → B5 人工确认批次 → B6 验收清单。
**回滚**：推荐 `git revert --no-edit <该批 commit>`（不重写历史、不 force push）；未提交时用 `git checkout <基线> -- <路径>`；索引漂移用 `git checkout <基线> -- docs/INDEX.md && node scripts/gen-docs-index.mjs --write`。

**实际未移动任何文件** —— 方案本身不含执行动作，只含执行指引。

---

## 4. 验证方式与实跑输出摘要

### 4.1 `pull_robust.py` 引用清零（除历史记录与派单文件）

```console
$ grep -rn "pull_robust" --include=*.md . | grep -v node_modules | grep -v '\.next'
./docs/dev-task-20261213-R200-T988-991.md:85:…（本轮派单文件，描述背景，非引用）
./docs/dev-task-20261213-R200-T988-991.md:89:…（本轮派单文件，描述背景，非引用）
./docs/DEV-TASKS-2026-12-10.md:184:  或服务器侧 `git bundle create` 后用 `pull_robust.py` 分片 + md5 校验。
./reports/g3-docs-consistency-20261213.md:16:…（历史巡检报告，记录当时的处置）
./reports/g3-docs-consistency-20261213.md:24:…（历史巡检报告，记录当时的处置）
```

→ `AGENTS.md` 与 `botmem/AGENTS.md` 中的失效脚本名**已清除**；`docs/DEV-TASKS-2026-12-10.md` 按任务单要求**保留原样**（历史快照），
两份 `reports/g3-*` 为历史巡检报告，同样不改写。

### 4.2 `AGENTS.md` 首段与通道现实节实跑核对

```console
$ sed -n 1,30p AGENTS.md
# AGENTS.md — 7zi（公司站 / SaaS 主仓）

> **动手前必读**：[`docs/同步规范-多副本.md`](./docs/同步规范-多副本.md)（多副本同步铁律的**仓内自举版**；当前服务器工作副本为 `/root/.openclaw/workspace`）。
...
- 拉大仓用 `git clone --depth 1 ssh://root@198.44.179.155/root/7zi-project`；
  或服务器侧 `git bundle create` 后分片（`split`）传输 + `md5sum` 校验（通用做法，
  不依赖任何特定脚本；仓内自举版全文见 [`docs/同步规范-多副本.md`](./docs/同步规范-多副本.md)）。
```

### 4.3 文档内部相对链接可达性

```console
$ for p in AGENTS.md README.md docs/INDEX.md docs/reports/R187-C-branch-governance.md \
    docs/cleanup-decision-2026-12-12.md docs/reports/root-docs-governance-plan.md docs/reports/README.md; do
    [ -f "$p" ] && echo "OK $p" || echo "MISSING $p"; done
OK AGENTS.md
OK README.md
OK docs/INDEX.md
OK docs/reports/R187-C-branch-governance.md
OK docs/cleanup-decision-2026-12-12.md
OK docs/reports/root-docs-governance-plan.md
OK docs/reports/README.md
```

### 4.4 统计口径复算（与治理方案附录 B 一致）

```console
$ find . -maxdepth 1 -name '*.md' | wc -l
504
$ git ls-files | grep -E '^[^/]+\.md$' | wc -l
454
$ git ls-files --others --exclude-standard | grep -cE '^[^/]+\.md$'  # 非 ignore 的未跟踪根文档
0
```

### 4.5 INDEX 一致性校验（**最终一致，exit 0**）

新增两个文件后自动区块必然漂移，故按任务单授权执行**一次** `--write`：

```console
$ node scripts/gen-docs-index.mjs --check
✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write
exit=1

$ node scripts/gen-docs-index.mjs --write
✓ 已更新 docs/INDEX.md（1079 个文件）

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
exit=0
```

`docs/INDEX.md` 自动区块统计从 **1076 → 1080**（新增 `同步规范-多副本.md`、`reports/root-docs-governance-plan.md`，
以及派单文件 `dev-task-20261213-R199-T985-986-987.md` / `dev-task-20261213-R200-T988-991.md` /
`dev-task-20261213-R201-T992.md` 进入统计），未跟踪计数 1 → 5。收尾前再跑一次 `--write` 时文件数仅 +1
（并发新增的 `dev-task-20261213-R201-T992.md`），内容与本任务改动无关，最终 `--check` 为 `exit 0`。

### 4.6 未做任何危险操作

```console
$ git status --porcelain        # 收尾时快照（另含并发任务文件，非本任务改动）
 M AGENTS.md
 M botmem                         (子模块内工作区改动；主仓侧显示为 submodule dirty)
 M docs/INDEX.md
 M src/app/api/analytics/metrics/route.ts   (并发 T988 在制品，非本任务)
 M src/app/api/export/jobs/route.ts         (并发 T988 在制品，非本任务)
 M src/app/api/feedback/route.ts            (并发 T988 在制品，非本任务)
 M src/app/api/rate-limit/route.ts          (并发 T988 在制品，非本任务)
 M src/app/api/ratings/route.ts             (并发 T988 在制品，非本任务)
 M src/app/api/tasks/route.ts               (并发 T988 在制品，非本任务)
 M src/app/api/vitals/route.ts              (并发 T988 在制品，非本任务)
 M src/app/api/web-vitals/route.ts          (并发 T988 在制品，非本任务)
?? docs/dev-task-20261213-R199-T985-986-987.md      (他人在制品，未动)
?? docs/dev-task-20261213-R200-T988-991.md          (派单文件，未动)
?? docs/dev-task-20261213-R201-T992.md            (并发任务派单文件，未动)
?? docs/reports/root-docs-governance-plan.md
?? "docs/同步规范-多副本.md"
?? memory/2026-12-13-heartbeat-2117.md              (他人在制品，未动)
?? reports/t991-sync-spec-ingest-and-root-docs-plan-20261213.md
```

全程未执行 `git commit` / `push` / `reset` / `clean` / `mv` / `rm`；未触碰 `.env.*` 与 `package.json`。
`botmem/` 为独立子模块（`.gitmodules` 声明 url = `https://github.com/songzuo/botmem.git`），
其 `AGENTS.md` 的改动**不在主仓跟踪范围**，须在 `botmem` 仓内另行提交。

---

## 5. 遗留项

1. `docs/DEV-TASKS-2026-12-10.md:184` 仍含 `pull_robust.py` 字样 —— 历史任务记录，按任务单要求**不改**；
   建议后续文档巡检统一加「历史快照，脚本已废弃」横幅，而非改写原文。
2. `botmem/AGENTS.md` 的改动需在 `botmem` 子模块仓内单独提交（本任务不代提交）。
3. `docs/` 侧 8 个与根目录同名的归档副本（`API.md` / `CHANGELOG.md` / `DEPLOYMENT.md` / `DEPLOYMENT-CHECKLIST.md` /
   `FEATURES.md` / `README.md` / `TESTING.md` / `i18n-fix-report.md`）仍在并存 —— 治理方案未纳入本批，建议单开一题。
4. 根目录 `reports/` 目录（历史存量，冻结，`docs/reports/README.md` 记为「只进不出」）未纳入迁移范围。
5. 治理方案的「🟢 可安全移动」结论基于 2026-12-13 的引用快照；**实际执行前必须重跑一次引用扫描**，因为
   其他 worker 会持续产生新提交与新引用。
6. 根目录 50 个未跟踪文档均为 gitignore 命中产物（已用 `git -c core.quotepath=false ls-files` 复核：454 跟踪 / 50 未跟踪，
   50 个均为 ignore 命中，无非 ignore 的未跟踪根文档；注意默认 `core.quotepath` 会转义中文名，统计时须关掉），**方案明确不动**；若主管决定纳管，需先决定是否 `git add -f`。
