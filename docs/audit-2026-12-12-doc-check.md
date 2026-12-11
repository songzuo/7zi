# 文档更新检查报告 — 2026-12-12（任务3）

工作区：`/root/.openclaw/workspace`
检查对象：`README.md`（2361 行）、`docs/INDEX.md`（1012 行）与实际目录/脚本的一致性。

## 检查前状态（git status，未丢弃任何改动）

```
 M T908_报告.md
 M T909_报告.md
 M src/app/api/auth/token/route.ts
 M src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts
 M src/lib/api/validation.ts
 M src/lib/backup/types.ts
 M src/lib/multi-agent/protocol.ts
 M src/lib/services/__tests__/notification-service.edge-cases.test.ts
 M src/lib/websocket/handlers/__tests__/doc-handlers.test.ts
 M src/lib/websocket/handlers/__tests__/helpers.ts
 M src/lib/websocket/handlers/__tests__/message-handlers.test.ts
 M src/lib/websocket/handlers/__tests__/room-handlers.test.ts
?? DEV_TASKS_20261212_0014_R171.md
?? DEV_TASKS_20261212_0134_R172.md
?? T906_报告.md
?? T907_报告.md
```

以上均为其他 worker 在制品，本检查不触碰、不暂存、不提交。

## 检查项与结果

| # | 检查项 | 方法 | 结果 |
|---|--------|------|------|
| 1 | Markdown 相对链接存在性 | Python 脚本解析全部 `[..](..)`，URL 解码后按文档所在目录验证 `Path.exists()` | README：80 链接（61 本地全存在 / 19 外部），**0 失效**；INDEX：191 链接全为本地，**0 失效** |
| 2 | INDEX 与磁盘漂移 | `node scripts/gen-docs-index.mjs --check` | ✅ 输出「✓ docs/INDEX.md 自动区块与磁盘现状一致」（exit 0） |
| 3 | `docs/*.md`（顶层）条目完整性 | 顶层全部 `.md` 文件名是否出现在 INDEX | **0 缺失**（顶层全部已被索引） |
| 4 | `docs/reports/`、`docs/process/` 等子目录逐文件条目 | 同上（共 731 个 `docs/**/*.md` 中 360 个未逐文件列出） | 按 `scripts/gen-docs-index.mjs` 设计：报告/过程类目录只列目录条目与数量、不逐文件展开（如脚本第 18 行注释），**属既定策略，非漂移**；`--check` 已验证自动区块一致 |
| 5 | README 命令与 `package.json` scripts 对照 | 提取 `npm run X` 与根/子项目 scripts 比对 | README 中「根目录不存在」的 6 个脚本（`storybook`/`build-storybook` 在 `7zi-frontend/`，`start:websocket`/`start:workflow`/`test:websocket`/`test:workflow` 在 `7zi-backend/`）均已在原文注明「在子项目目录内执行（根 package.json 无这些脚本）」，且子项目 `package.json` 实测确有这些脚本（`7zi-frontend` 有 `storybook`/`build-storybook`；`7zi-backend` 有 `start:websocket`/`start:workflow`/`test:websocket`/`test:workflow`）— **描述与实际一致，非错误**。根 `package.json` 另有 32 个脚本未在 README 逐一列出（`benchmark*`、`build:analyze*` 变体、`test:v191*`、`test:e2e:*` 变体等），README 有「常用命令」表覆盖主要入口，属可接受的选择性列示 |
| 6 | Docker Compose 文件引用 | `glob docker-compose*.yml` + README 引用核对 | 根目录实有 `docker-compose{,.dev,.staging,.zero-downtime}.yml`；README 引用的 `docker-compose.prod.yml` 均明确标注为 `7zi-frontend/docker-compose.prod.yml`（实测存在）并注明「根目录无 `docker-compose.prod.yml`」— **无错误引用** |
| 7 | 关键路径存在性 | 逐个验证 README/INDEX 点名的文件 | 全部存在：`docs/QUALITY-GATES.md`、`docs/ci-cd.md`、`docs/api/openapi.yaml`、`monitoring/README.md`、`prisma/README.md`、`scripts/gen-docs-index.mjs`、`.nvmrc`（内容 `22`，与 README「Node 22」一致） |
| 8 | 反引号路径写法 | 提取 `` `docs/...` ``、`` `src/...` `` 等 73 个路径验证 | 唯一「不存在」项为 `src/lib/middleware/{api-performance,security}.ts` 花括号简写，展开后两文件实测均存在 — **误报** |
| 9 | 版本口径 | 根 `package.json` vs README 徽章/INDEX | 一致：均为 `1.14.4`（`package.json` name=`7zi-frontend`，version=`1.14.4`），与 README/INDEX 首部声明相符；R160–R171 成果标注为未发布，口径自洽 |

## 修正

**修正：仅 1 处自动区块刷新。** `README.md` 未改动；`docs/INDEX.md` 仅通过官方脚本 `node scripts/gen-docs-index.mjs --write` 刷新自动清单区块（734→735 个文件，新增本报告条目 `audit-2026-12-12-doc-check.md` ⚠️未跟踪），手动正文未动。刷新后 `--check` 复检通过（exit 0）。其余结论不变：
- 无失效链接；
- 无缺失条目（顶层 docs 全索引，子目录按既定聚合策略）；
- 无命令描述与实际不符（子项目脚本均已在文中注明所属目录）；
- INDEX 自动区块在检查开始时经官方脚本 `--check` 验证一致；本报告落盘后自动清单由 734 增至 735 触发漂移，已 `--write` 刷新并复检一致（见上方「修正」）。

## 剩余问题（非阻断，供后续轮次参考）

1. **未跟踪的新任务文件未入索引**：`DEV_TASKS_20261212_0134_R172.md`、`DEV_TASKS_20261212_0014_R171.md`、`T906_报告.md`、`T907_报告.md` 尚在工作区未跟踪状态；待其所属 worker 提交后，建议再跑 `node scripts/gen-docs-index.mjs --check` 确认自动区块是否需 `--write`（本检查不代为收编他人在制品）。
2. **子目录文档可发现性**：`docs/reports/` 等共 360 个文件未逐文件列于 INDEX（仅目录级条目）。这是 `gen-docs-index.mjs` 的既定策略（第 18 行注释），如需逐文件可检索，应改脚本策略而非手动往 INDEX 加条目（手动条目会被自动区块覆盖/冲突）。
3. **README 未逐一列出全部根脚本**：根 `package.json` 有 32 个脚本未进 README「常用命令」表（如 `test:v191*`、`build:analyze*`）。当前选择性列示可接受；若后续轮次补全，应以 `package.json` 为准逐项核对，不宜凭记忆增补。

## 验证命令（可复现）

```bash
cd /root/.openclaw/workspace
git status --short
node scripts/gen-docs-index.mjs --check   # 期望：✓ 自动区块与磁盘现状一致
```

链接验证逻辑：解析两文件全部 Markdown 链接，跳过 `http(s)://`/`mailto:`/纯锚点，URL 解码后相对文档目录校验路径存在。
