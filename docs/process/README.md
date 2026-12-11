# docs/process/ — 过程文档归档区（T614 建立，2026-12-09）

## 约定

- **禁止**在仓库根目录直接散落 worker 过程文档（`DEV_TASKS_*.md`、`SCHEDULER_STATE_*.md`、`T<数字>*_报告.md` 等）。
- 过程文档一律写入 `docs/process/` 下对应子目录：
  - `docs/process/dev-tasks/` — 调度器派发的 DEV_TASKS
  - `docs/process/scheduler-state/` — SCHEDULER_STATE 快照
  - `docs/process/task-reports/` — 各任务（T###）报告
- 根目录只允许保留「最近在飞」的少数过程文档：DEV_TASKS 最近 10 个、SCHEDULER_STATE 最近 5 个（由清理脚本维护）。
- 临时文件（`.scratch-*.mjs`、`*_fail.txt`、`.baseline/`、`*_notes.md`、`*_fails.md`、`*_dbg*.test.ts`、`.bak` 快照、`__pycache__`）**禁止入库**，已被 `.gitignore` 忽略；需要留存时进 `archive/<日期>-root-hygiene/`（tar 备份，不入库）。

## 清理脚本（防复发）

```bash
bash tools/cleanup-root-junk.sh           # 干跑：只打印拟动作
bash tools/cleanup-root-junk.sh --apply    # 真执行：先 tar 备份到 archive/<日期>-root-hygiene/，再逐文件 mv/rm
```

脚本只处理**未跟踪**文件（`git ls-files --others`），绝不修改已跟踪文件，绝不用 `git clean`。

## 2026-12-09（T614）首轮清理

- 备份：`archive/2026-12-09-t614/temp-junk-2026-12-09.tar.gz`、`archive/2026-12-09-t614/process-docs-2026-12-09.tar.gz`
- 归档：DEV_TASKS 56 个 → `docs/process/dev-tasks/`；SCHEDULER_STATE 9 个 → `docs/process/scheduler-state/`；T 任务报告 151 个 → `docs/process/task-reports/`
- 删除（已备份）：`.scratch-*.mjs` ×2、`.baseline/`（9 文件）、`*_fail*.txt` 相关 4 个、`t394_f.txt`、`T394_fails.md`、`T430_notes.md`、`HEARTBEAT.md.bak-2026-12-09-prealign`、`tools/*.bak.20261112` ×2、`state/tasks.json.corrupt.20261112.bak`、`monitoring/docker-compose.yml.bak.20261106`、`tools/__pycache__/*.pyc` ×2、误放在根目录的 `t563-normal-operation.test.ts`（实为 `src/lib/workflow/__tests__/` 的测试，已备份至 archive，待主代理决定落位）

> 注：本目录下文档是否 commit 由主代理决定（T614 只落地工作区）。
