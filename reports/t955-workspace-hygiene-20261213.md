# 工作区体检报告 - 2026-12-13 (T955)

生成时间: 2026/12/13 14:56:46
工作区: `/root/.openclaw/workspace`
总追踪文件数 reference (git ls-files): 约 9783–9858

## 1. 磁盘占用 Top 目录/文件（A2 报告已知值）

| 路径 | 大小 | 备注 |
|------|------|------|
| 7zi-frontend/node_modules | 5.0G | 双份安装（前端） |
| node_modules | 4.6G | 双份安装（根） |
| .next | 909M | 根构建产物 |
| .git | 725M | 版本历史 |
| 7zi-frontend/.next | 438M | 前端构建产物 |
| .git.backup | 410M | 未追踪 — 第二份 git 备份 |
| botmem | 344M |  |
| workflow-engine | 312M |  |
| logs | 132M |  |
| 7zi-frontend (excl. node_modules/.next) 整体约 | 5.4G 整体 | 含 node_modules 5.0G |

两大头合计：`7zi-frontend/node_modules 5.0G + 根 node_modules 4.6G` = 9.6G 双份安装。

## 2. 未追踪大文件清单（>1MB，git ls-files 之外）

无（git ls-files --others 扫描未发现 >1MB 的未追踪文件）

显式检查的根目录 tar.gz（均被 .gitignore 的 *.tar.gz 忽略，git ls-files --others 不显示，但磁盘上存在）：

| 文件 | 大小 | 状态 |
|------|------|------|
| deploy-20260323-151833.tar.gz | 11 MB | 已忽略（磁盘存在） |
| deploy-minimal.tar.gz | 10.27 MB | 已忽略（磁盘存在） |

## 3. 根目录平铺 .md 计数

根目录顶层共 **504** 个 .md 文件，其中报告型命名（DEV_TASKS_/T*/审计报告等）约 **98** 个。

（G3 报告口径：根 *.md 共 642 份，其中 614 份在 README/INDEX 无引用）

## 4. docs/ 孤儿报告计数

docs/ 下 .md 总计（递归）: 1045
INDEX.md 提取的引用数（链接+反引号）: 220
判定孤儿数量（未被 INDEX 提及，粗略估算）: 873

（G3 报告口径：docs/**/*.md 1041 份中 642 份为孤儿，未被 INDEX 正文引用。）

孤儿示例（前 10）:

- docs/AGENT_LEARNING_IMPLEMENTATION_REPORT.md
- docs/AGENT_LEARNING_OPTIMIZATION.md
- docs/AGENT_WORLD_STRATEGY_v180.md
- docs/AGENT_WORLD_STRATEGY_v180_COMPLETE.md
- docs/AGENT_WORLD_STRATEGY_v180_PART2.md
- docs/AGENT_WORLD_STRATEGY_v180_PART3.md
- docs/AGENT_WORLD_STRATEGY_v180_SUMMARY.md
- docs/AGENT_WORLD_V200_IMPLEMENTATION_PLAN.md
- docs/AI-AGENT-INTEGRATION.md
- docs/API-UPDATES-NEEDED.md

## 5. 重复脚本名统计（scripts/）

scripts/ 下文件总数: 106

| 脚本名 | 出现次数 | 路径 |
|--------|----------|------|
| fix-unused-imports.js | 2 | scripts/archive/fix-unused-imports.js, scripts/fix-unused-imports.js |

## 6. 误命名文件检测（根目录 + scripts/ 浅层）

### 根目录

无。

### scripts/ 递归（深度 ≤3)

无。

## 7. 处置方案（三档）

### 7.1 可安全执行

- **字面误名 backup-$(date ...).tar.gz (86B)** — 建议: `rm (literal filename)` — 内容仅 86B 文本 "Backup created on $(date)..."，不是真备份
- **archive/deploy-bundles-2026-03/deploy-20260323-151833.tar.gz (11MB)** — 建议: `archived` — T979 已归档至 archive/deploy-bundles-2026-03/，勿再建议删除
- **archive/deploy-bundles-2026-03/deploy-minimal.tar.gz (10.7MB)** — 建议: `archived` — T979 已归档至 archive/deploy-bundles-2026-03/，勿再建议删除
- **未追踪构建产物 (.next, dist, test-results 等)** — 建议: `rm -rf` — 可再生，.gitignore 已忽略

### 7.2 需主人批准

- **.git.backup (410M)，未追踪** — 建议: `移出仓外 / 删除前主人确认` — 第二份 git 备份，可能含未合并历史
- **根双份 node_modules (9.6G 总)** — 建议: `主人定 SSOT 后删一份` — 根 vs 7zi-frontend 依赖漂移，删错会影响构建
- **根 .md 642 份批量归档** — 建议: `git mv 到 docs/reports/archive/（分批）` — 批量移动会与其他 worker 冲突，需先备份
- **docs/ 孤儿 642 份** — 建议: `分批归档或加横幅` — 需逐批核实引用关系

### 7.3 需保留

- 历史审计报告（有归档价值的，如安全审计 v1.2, ARCH v1.5）→ 归档到 docs/reports/archive/ 保留
- 重要日志（logs/）保留最近 3 个月，过期轮转删除需主人批
- 备份 tar.gz 如核实为真实备份内容（见下节误名文件特别核实）则重命名保留

## 8. 归档方案（计划，未执行）

### 8.1 目标目录结构

```
docs/reports/archive/
  2026/
  2025/
  pre-2025/
README.md  # 归档说明与索引规则
```

### 8.2 迁移规则

1. 根目录 `DEV_TASKS_*.md` / `T*_*.md` / `审计报告*.md` → 按文件名中的日期归入 `docs/reports/archive/YYYY/MM/`（无日期则入 `pre-2025/`）
2. docs/ 下孤儿报告（未被 INDEX 提及）→ 同上规则迁移，保留原 basename 不变以避免引用断裂未被发现。
3. 有归档价值的历史审计保留在 `docs/reports/archive/retained/` 并在 INDEX.md 加索引条目。

### 8.3 保留规则

- 保留: 安全审计、架构决策 (ADR)、版本发布说明、性能基线
- 可删 (经主人批准后): 重复的例行 DEV_TASKS_ 流水（内容已汇总入 CHANGELOG 的）
- 需保留原样: 仍被 README/INDEX 引用的现行文档留在原位，不迁移

### 8.4 git mv 分批顺序（执行时）

1. 先备份: `git diff HEAD > /tmp/t955-pre-archive.patch` + 分支 `archive-local-YYYYMMDD`
2. 按年份批次: 2025 → 2026H1 → 2026H2，每批一个 commit，commit 信息含文件数与规则说明
3. 每批后跑 `node scripts/gen-docs-index.mjs --check` 验证 INDEX 不漂移
4. 同步铁律: 本地改动先提交到留档分支，再 ff-only 合入上游；冲突以上游为准

## 9. 特别核实：backup-$(date '+%Y%m%d%H%M%S').tar.gz 误名文件

见报告正文 §10（本脚本仅做检测，内容核实结论由 T955 人工只读检查给出）。

## 10. 核实结论（人工只读检查结论，2026-12-13）

### 10.1 文件位置与名义

- 路径: `/root/.openclaw/workspace/backup-$(date '+%Y%m%d%H%M%S').tar.gz`（字面文件名含未展开的 `$(date ...)`）
- 大小: **86 字节**
- file 类型: `ASCII text, with no line terminators`
- `tar -tzf` 结果: `gzip: stdin: not in gzip format` — 不是 gzip/tar 归档

### 10.2 内容（hex + 文本）

```
Backup created on $(date): $(date '+%Y%m%d%H%M%S') - local workspace state before sync
```

即：某脚本/命令用单引号包裹了 `$(date ...)` 导致未展开，文件名和文件内容里都留下了字面 `$(date)`。它不是一个备份文件，只是一个 86B 的记事文本。

### 10.3 结论 — **可安全删除，无需保留**

- 不是真备份：86B 纯文本，无任何归档内容（tar -tzf 失败已证）
- 误名产物：shell 未展开模板导致字面命名，属污染文件
- 无时间戳价值：内容里的时间模板同样未展开，无溯源价值
- 建议: `rm 'backup-$(date '+%Y%m%d%H%M%S').tar.gz'`（单引号 literal）。
- 本轮按纪律未执行删除，仅给出结论，留主人批后执行。

---
_由 `scripts/maintenance/workspace-hygiene.mjs` 生成。本轮未移动/删除任何文件。_
