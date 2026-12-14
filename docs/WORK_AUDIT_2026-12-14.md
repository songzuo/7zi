# 工作树未提交改动审计 — 2026-12-14 (任务D)

> 只读审计，未 commit/push，未改大文件。工作目录 `/root/.openclaw/workspace`，分支 `main`，HEAD `73df5e2e2d docs(memory): 归档 R232 类型债第八批结果`。

## 总量

| 指标 | 值 |
|---|---|
| `git status --porcelain` 条目 | **699** |
| 已修改未暂存 ` M` | 662 |
| 未跟踪 `??` | 37 |
| 已暂存 `M ` | 0（`git diff --cached` 为空） |
| `git diff HEAD` | 662 files, **+21356 / -19470** |
| `git diff -w HEAD` | 607 files, +18023 / -16137（即约 55 文件纯空白/格式、约 3300 行插入为格式噪音） |

## 按一级/二级目录计数（porcelain 路径前两段）

| 目录 | 件数 | 说明 |
|---|---:|---|
| `7zi-frontend/src` | 627 | 绝对热点，见下钻 |
| `src/lib` (仓根副本) | 25 | 与上游仓双副本并存，含真实逻辑改动 |
| `7zi-backend/websocket` | 13 | lib 4 + tests 9 |
| `src/components` | 3 | ai-report/ReportExporter 等 |
| `7zi-backend/workflow-engine` | 3 | tests 2 + jest.config |
| `src/app` | 2 | api/multimodal/_auth.ts 等 |
| `7zi-frontend/e2e` | 2 | onboarding / pwa-offline |
| 根文件 | ~18 | HEARTBEAT.md、T11xx报告×11、DEV_TASKS×5、package.json、docs/INDEX.md、botmem、scripts/gen-docs-index.mjs、verify-websocket-stability.js |

### `7zi-frontend/src` 下钻（前两级再下钻）

`app/api` 63 · `components/WorkflowEditor` 56 · `components/ui` 28 · `lib/monitoring` 22 · `components/analytics` 22 · `lib/performance` 21 · `lib/audio` 20 · `lib/ai` 14 · `lib/workflow` 12 · `components/keyboard` 12 · `lib/validation` 10 · `lib/collab` 10 · `features/dashboard` 10 · `components/monitoring` 10 · `components/feedback` 10 · 其余 lib/theme 9、lib/alerting 9 等。

### 未跟踪文件（37，节选分类）

- 新测试：`src/lib/auth/__tests__/T1137*,T1139*`、`multi-agent/__tests__/T1133*,T1136*`、`monitoring/__tests__/T1130*,T1131*`、`undo-redo/__tests__/T1124*`、`agents/scheduler/.../T1125*`、`tenant/__tests__/T1127*`、`collab/utils/__tests__/`、`performance/alerting/channels/__tests__/`、`api/multimodal/__tests__/T1126*`、`components/ai-report/export/__tests__/`
- 新源码：`7zi-frontend/src/lib/performance/code-splitting.ts`、`optimizer.ts`、`7zi-frontend/src/components/pricing/`（整目录未跟踪）
- 报告/任务单：`DEV_TASKS_*_R223~R227.md` 5 份、`T1121~T1140_报告.md` 11 份（中文文件名）

## 热点文件（diff 行数 Top，numstat）

1. `HEARTBEAT.md` +386/0 — 纯新增巡检日志，易与权威源冲突
2. `7zi-frontend/src/lib/performance/root-cause-analysis/__tests__/analysis-rules.test.ts` +379/-73
3. `components/WorkflowEditor/stores/workflow-editor-store-v110.ts` +347/-353 — 大文件整体重排（等量增删，疑格式化）
4. `lib/offline/storage.ts` +326/-322、`lib/execution/useExecutionPersistence.ts` +262/-242、`lib/evomap/use-evomap.ts` +261/-210、`lib/alerting/__tests__/MultiChannelNotifications.test.ts` +258/-261 — 均为近等量替换，格式化/重排特征
5. 真实逻辑量较大：`lib/reporting/report-generator.ts` +184/-46、`lib/permissions.ts` +176/-25、`lib/permissions/constants.ts` +170/-24、`src/lib/multi-agent/index.ts` +125、`src/components/ai-report/export/ReportExporter.tsx` +195/-…（仓根 src）

## 抽查：`api/ai` + `api/alerts` 路由

路径：`7zi-frontend/src/app/api/ai`（chat、chat/stream、conversations、conversations/[id]、conversations/[id]/archive、suggestions）与 `7zi-frontend/src/app/api/alerts`（history、rules、rules/[id]），共 **12 文件，全部已修改**，合计 +259/-218（`-w` 后 +180/-139）。

**TODO/FIXME 抽查结果：零命中。**
- `grep -rn -E "TODO|FIXME|XXX|HACK|@ts-ignore|@ts-expect-error|eslint-disable"` 对两目录 → 无输出。
- 仓根 `src/app/api/ai|alerts` 目录不存在（该副本无此路由，以 `7zi-frontend/src/app/api` 为准）。

**改动性质（抽读 diff）：以格式化为主，无语义风险信号。**
- Prettier 风格重排：长条件拆行、import 拆行/合行、`Promise((resolve)=>)` → `Promise(resolve=>)`、函数签名合行。
- `alerts/rules/[id]/route.ts` 164 行变更为本组最大（`-w` 后 70 行），仍为重排为主，建议合并前单独过目其非空白 diff。
- 未见 mock/占位实现新增、未见 `throw not implemented`、未见密钥硬编码。

## 风险

1. **巨型未提交堆积（699 件）**：违反“小步提交”基线；662 文件全在工作区、零暂存，任何 worker 的 `reset/clean` 或自动同步都可能误伤在制品（见 AGENTS.md 铁律3）。应先 `git diff HEAD > patch` 备份。
2. **双副本结构混淆**：`7zi-frontend/src` 与仓根 `src/lib` 并存同名模块（如 multi-agent、auth），且有真实逻辑在仓根侧改动、`7zi-frontend` 侧多为格式化——提交前必须逐文件确认哪侧是权威，避免把格式化噪音与逻辑改动打成一锅。
3. **格式化 churn 掩盖真实变更**：约 55 文件纯空白、Top 热点多为等量增删；整仓提交将产生难以 review 的 21k 行 diff，后续 bisect/回滚成本高。
4. **未跟踪源码目录**：`components/pricing/`、`lib/performance/{code-splitting,optimizer}.ts` 若被其他在制品 import，漏提交将导致 CI/部署缺文件。
5. **报告文件泛滥**：根目录 16 份 T/DEV 报告未跟踪，中文文件名在部分工具链易转义出乱码路径（如已见 `\346\212\245...`）。
6. `botmem` 子模块/文件有 2 行改动、`package.json` +2 行——提交前确认是否为预期依赖变更，勿顺带入库。

## 下一步建议（不在本任务执行）

1. 立即备份：`git diff HEAD > /tmp/wip-20261214.patch`，未跟踪的源码目录与新测试先清单登记。
2. 按目录切分提交：① 纯格式化（`7zi-frontend` 侧）单独一提或直接与上游对齐；② 仓根 `src/lib` 真实逻辑（multi-agent、permissions、ReportExporter、tenant/auth、multimodal _auth）按模块逐个提，附测试；③ websocket/workflow-engine 后端单独成提。
3. `api/ai`、`api/alerts` 12 文件可合并为一个格式化提交；仅需人工复核 `alerts/rules/[id]/route.ts` 的 `-w` diff。
4. 未跟踪测试（T1124~T1139 系列）确认通过后随对应模块一起入库；`pricing/` 与 performance 两新文件确认引用关系后入库或删除。
5. 根目录报告类文件归入 `docs/reports/` 或按既有规范归档，勿长期躺在仓根未跟踪。
6. 全程遵守多副本同步规范：只快进、冲突以上游为准、本地独有进留档分支，不 force push。
