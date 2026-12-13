# T971 文档更新报告（2026-12-13）

## 基线

- 工作目录：`/root/.openclaw/workspace`
- 开始时 `git status --short`：`M package.json`、`M pnpm-lock.yaml`，未跟踪 `cron-reports/`、`state/scheduler-state-20261213-{0604,1004,1104}.md`。
  以上均为他人在制品，本任务未触碰、未回滚；未修改 `package.json` / `pnpm-lock.yaml`。
- 既有校验：`node scripts/gen-docs-index.mjs --check` 在改动前通过（`✓ 自动区块与磁盘现状一致`）。

## 扫描范围与方法

- 文件：根 `README.md`、`docs/INDEX.md`、`docs/README.md`（三者均存在）。
- 方法：脚本扫描 Markdown 相对链接 `[...](...)`（跳过 `http(s)://`、`mailto:`、`#锚点-only`、`tel:`、`data:`），
  解码 URL、剥离 `#fragment` 后按源文件所在目录解析并检查路径是否存在。
- 结果：**相对链接共 339 条，失效 0 条**（README.md 55 条、docs/INDEX.md 233 条、docs/README.md 51 条；以脚本逐条输出口径计）。

## 修复

- 失效链接需要修复数：**0**。三份索引的全部相对链接目标在当前工作副本均存在，故未改动任何既有链接路径，
  未臆造或新建被链接的文档内容。
- 同步刷新：本报告新增后运行 `node scripts/gen-docs-index.mjs --write` 刷新 `docs/INDEX.md` 自动清单区块
  （docs 文档计数 +1，为本报告自身），并以 `--check` 复核一致。
  - 注：自动清单为脚本生成区（含约 400 行路径清单），刷新后请以 `git diff --stat` 复核；若与计数外的漂移出现，
    应属脚本按磁盘现状的正常同步，而非手工改写。

## 索引任务台账补记

在 `docs/INDEX.md` 现有增量区（R203 段之后、v1.14.4 已发布段之前）按现有 `####` 增量格式追加：

> #### 2026-12-13 本轮任务台账框架（T969 / T970 / T971）

- T969、T970：仅登记为 2026-12-13 本轮三项任务框架，**未代拟标题、范围、报告路径或完成状态**
  （扫描时 `git log`、三份索引及 `docs/reports/` 均无 T969/T970 的已入库信息，不臆造）。
- T971：登记校验范围与本报告链接。

## 剩余待确认

1. **T969 / T970 的标题、验收标准与产物报告路径**：待对应任务完成后由主代理回填台账；本轮不代拟。
2. **自动清单计数刷新内容**：`--write` 后自动区块变更行数以提交前 `git diff` 为准复核（预期仅计数与本报告条目，
   若出现额外漂移需另行确认是他方新增文档所致）。
3. **锚点 `#fragment` 合法性**：本轮脚本只校验文件存在性，未校验锚点是否在目标文件中真实存在
   （如 `docs/INDEX.md` 的 `../README.md#-快速开始…`）；如需深检，建议另行派单在渲染层核对锚点 slug。
4. **`docs/INDEX.md` 与 `docs/README.md` 内容重复**：两份文件链接各自有效，但职责重叠属既有状态，
   本轮未合并/删改；是否收敛以既有 R191-C/R197–R198 文档收口口径为准，待主代理确认。

## 未执行事项

- 未 `git commit`、未 push、未执行 force push / reset / clean。
- 未修改他方在制品（`package.json`、`pnpm-lock.yaml`、`cron-reports/`、`state/scheduler-state-*`）。

## 复核命令

```bash
git diff --stat
node scripts/gen-docs-index.mjs --check
```
