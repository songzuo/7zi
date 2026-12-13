# T969 代码优化 — 静态扫描与低风险落地（2026-12-13）

## 基线
- 执行前 `git status --short`：仅 `M package.json` / `M pnpm-lock.yaml`（他 worker 在制品，本任务未动）
  与未跟踪 `cron-reports/`、`state/scheduler-state-20261213-*.md`（本任务改为仅加忽略规则，未删文件）。
- 参考既有只读扫描脚本（提交 `38d0f2bb67`）：`scripts/maintenance/dep-drift-table.mjs`、
  `dep-usage-scan.mjs`、`workspace-hygiene.mjs`，均 `node --check` 通过。

## 扫描发现
1. **大文件**：被跟踪体积大头在子模块 `botmem`（约 353M 含其 `.git` pack）及 `botmem/docs/reports`
   （约 14M）——属子模块/记忆仓内容，不在本仓优化范围。根仓非 botmem 跟踪大文件无异常；
   `state/tasks.archive.json`（约 1.1M）已在 `.gitignore` 明确例外要求入库追溯，不动。
   `logs/` 约 133M（含 95M 的 `bot6_scheduler.log.1`）已由 `.gitignore:22 /logs/` 忽略，未入库，
   仅本地磁盘问题，本轮只记录不执行轮转/删除（需运维确认保留期）。
2. **重复脚本**：`scripts/` 下同名仅一组——`fix-unused-imports.js`（活跃版，硬编码文件清单）
   与 `scripts/archive/fix-unused-imports.js`（通用正则版）。两者校验和不同、非简单复制。
   归档版 `PROJECT_DIR` 硬编码 `/root/.openclaw/workspace/7zi-project`（当前副本无此路径，
   直接运行失效/误扫），且 `scripts/archive/` 被 `.gitignore:91 **/archive/` 忽略、整目录未入库
   （`git ls-files scripts/archive/` 为空），故其处置不影响可提交内容。
3. **TODO/FIXME**：`src`+`scripts` 扫描总量极低，最高单文件 3 处且多在测试里，无明显死代码热点。
4. **运行态噪音未忽略**：`cron-reports/`（构建/审计/prettier 输出，约 300K）与
   `state/scheduler-state-20261213-*.md`（scheduler 每小时快照）此前无忽略规则，一直出现在
   `git status` 未跟踪列表，与既有 `state/tasks.json`、`state/*.runtime.json` 同类。

## 本轮落地改动（2 处，均低风险）
1. `.gitignore`（可提交部分）：在既有 OpenClaw 运行时状态区块新增两条窄规则
   `state/scheduler-state-*.md` 与 `cron-reports/`。仅忽略生成态文件，不删任何文件；
   既有例外 `!state/tasks.archive.json` 保留且验证仍生效。
2. `scripts/archive/fix-unused-imports.js`（本地注释，未入库）：文件头加 `@deprecated` 说明——
   同名重复、硬编码失效路径、复用前须改 `PROJECT_DIR` 并备份。仅注释，无逻辑变更。

未选：删重复脚本（需确认保留哪版）、清 `logs/` 轮转、动 `package.json`/`pnpm-lock.yaml`
（禁区+有他 worker 在制品）。

## 验证结果
- `node --check`：`scripts/fix-unused-imports.js`、`scripts/archive/fix-unused-imports.js`、
  `scripts/maintenance/dep-drift-table.mjs`、`dep-usage-scan.mjs`、`workspace-hygiene.mjs` 全部通过。
- `git check-ignore -v`：`cron-reports/build-report.md` → `.gitignore:129`；
  `state/scheduler-state-20261213-0604.md` → `.gitignore:128`；
  `state/tasks.archive.json` 未被忽略（例外正常）；`logs/bot6_scheduler.log` → `:22 /logs/`。
- 改后 `git status --short`：上述目标文件已从未跟踪列表消失；禁区 `M package.json`、
  `M pnpm-lock.yaml` 以及并行 worker 的 `docs/INDEX.md` 等改动均未触碰（以实际 status 为准）。

## 风险与建议
- 风险低：`.gitignore` 为纯追加窄规则；不涉及跟踪文件删除/重命名，无 lockfile/依赖变更。
- 建议提交：仅提交 `.gitignore` 一处（+ 本报告），归档脚本注释因目录被忽略不会入库。
  提交前请主代理复核并行 worker 改动，避免混提 `docs/INDEX.md`/`package.json`/`pnpm-lock.yaml`。
- 后续可选：① logs 保留期与轮转策略（运维）；② 归档脚本去留（确认后删目录或改名以消除重名告警）。
