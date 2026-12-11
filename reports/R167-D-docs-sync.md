# R167-D 文档与仓库同步审计（只读）

- 时间: 2026-12-11T12:12:45+08:00（审计执行窗口）
- 目录: `/root/.openclaw/workspace`
- 分支: `main`，HEAD `38f0c79a8e chore: 同步任务状态记录`
- 原则: 只读审计，遵循 AGENTS.md 同步铁律（不 force push / 不 reset --hard / 不 clean / 不丢未提交改动 / 同步只快进）。本报告为唯一写入，未修改 README/INDEX，未执行 `--write` 同步脚本。

## 1. Git 状态统计

| 项 | 值 |
|---|---|
| `git status --porcelain` | **0 行（工作区干净）** |
| 未跟踪（`ls-files --others --exclude-standard`） | 0 |
| 已跟踪文件总数 | 9572 |
| 已跟踪 `*.md` | 2677 |
| 已跟踪 `docs/*` 文件 | 732（其中 `docs/*.md` 569，含子目录） |
| Remote | `origin`/`7zi`/`ssh` → `songzuo/7zi`；另有 `botmem` |
| 最近提交 | `38f0c79a8e` 同步任务状态记录；`6eb7fb6f3e` test(settings)；`e6db6400fb` feat(settings) 接入等 |

被忽略项含 `.env.production`、`.env.secrets` 等（符合铁律 4：本地敏感文件不跟上游，本次未触碰）。

## 2. README.md 一致性

- Markdown 链接检查（脚本解析 `](...)`）：**本地链接 61 成功 / 0 断链，外链 28，锚点 0**。
- 文档导航表所列关键路径均存在：`ARCHITECTURE_QUICK_REF.md`、`docs/INDEX.md`、`docs/DEPLOYMENT-GUIDE.md`、`docs/DEPLOYMENT.md`、`docs/ci-cd.md`、`docs/api/openapi.yaml`、`monitoring/README.md`、`prisma/README.md`、`AGENTS.md`、`docs/DEVELOPER_GUIDE.md`、`docs/BACKEND_TESTING_GUIDE.md`、`docs/TYPE_ERROR_REMEDIATION_PLAYBOOK.md`、`API_EMAIL_ROUTE.md`、`CHANGELOG.md`。
- 结构提及的目录均存在：`7zi-frontend/`、`7zi-backend/`、`scripts/`、`monitoring/`、`prisma/`、`src/`。
- 版本徽章：README 为 **v1.14.4**，与根 `package.json` **1.14.4 一致** ✅。

## 3. docs/INDEX.md 一致性

- Markdown 链接检查：**本地链接 189 成功 / 0 断链** ✅（手工导航部分质量良好）。
- 自动清单漂移：`node scripts/gen-docs-index.mjs --check` → **exit 1，`✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write`** ⚠️
  - 说明 INDEX 手工区无断链，但 `AUTO-DOCS-INDEX` 自动区块与磁盘现状不一致。脚本设计为只更新自动区块、不覆盖手工正文；建议后续由主代理在确认 diff 后执行 `--write`（本次只读，未执行）。
- 版本口径不一致 ⚠️：INDEX 头部称「当前根 `package.json` 为 v1.14.2（与 README.md 徽章一致）」，实际 `package.json`=**1.14.4**，README 徽章=1.14.4。INDEX 该行已过时，需更正为 1.14.4，并核对「v1.15.0 规划中」表述。
- 未被 INDEX 提及的已跟踪 docs 文档：569 篇中 **212 篇未在 INDEX 正文出现**。抽样多为 `docs/process/dev-tasks/DEV_TASKS_*` 过程流水账——脚本规则本就对 `process/`、`reports/` 折叠只列目录与数量，故不等于缺陷；真正风险是自动区块漂移后折叠计数也失真，应以 `--check` 为准。
- 磁盘规模：根目录 1155 项（958 个 `.md` 文件）、`docs/` 326 项（301 个根层 `.md`）、`reports/` 119 项（117 个 `.md`）。根目录散落文档量极大，新增文档若不同步 INDEX/自动清单，漂移会持续累积。

## 4. 结论与建议（按优先级）

1. **P1 修复 INDEX 版本行**：`docs/INDEX.md` 头部 v1.14.2 → v1.14.4（与 package.json/README 对齐），消除「与徽章一致」的错误断言。
2. **P1 再生自动清单**：主代理审核后运行 `node scripts/gen-docs-index.mjs --write`，再 `--check` 确认 exit 0；将该检查纳入 CI/巡检，已有脚本与退出码支持。
3. **P2**：根目录近千份散落 `.md` 建议逐步收敛或至少确保自动清单覆盖（脚本已列根目录散落原则，见 INDEX 头注）；过程类文档维持折叠策略即可，无需逐篇入 INDEX。
4. **同步铁律遵守情况**：工作区干净、无未跟踪文件，本次未做任何 amend/reset/clean/push；后续修复提交应走快进同步，`.env.production` 继续 skip-worktree 不提交。

## 5. 审计方法

`git status --porcelain` 计数与分支/日志、`git ls-files` 统计、Python 解析两文件全部 Markdown 链接并逐个验存在、`scripts/gen-docs-index.mjs --check`（只读校验，未用 `--write`）、目录计数与 package.json 版本交叉核对。
