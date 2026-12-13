# T-DISPATCH-7 文档索引一致性审计报告

- **任务**: T-DISPATCH-7（文档索引一致性审计）
- **工作区**: `/root/.openclaw/workspace`（当前工作副本，规范见根 `AGENTS.md`）
- **审计对象**: 根 `README.md`、`docs/INDEX.md`（文档入口与完整索引）
- **审计时间**: 2026-12-13（本地时区 Asia/Shanghai）
- **审计范围**: 仅静态巡检——枚举 README/INDEX 的一级 Markdown 链接并核验目标存在性；比对根目录 `*.md` 数量与 INDEX 登记口径；运行官方校验脚本 `node scripts/gen-docs-index.mjs --check`。**未逐个打开链接正文**，未修改 `README.md` / `docs/INDEX.md`，未执行 git commit/push/reset，未读取 `.env.secrets`。

---

## 1. 结论摘要（TL;DR）

| 指标 | 结果 | 说明 |
|---|---|---|
| README 一级链接失效数 | **0 / 81**（本地 62 + 外部 19） | 全部本地目标存在 |
| INDEX 一级链接失效数 | **0 / 243** | 全部本地目标存在；含图片 0 |
| INDEX 文本提及的 `.md` 幽灵引用（校正后） | **3**（均非可点击链接失效） | 见 §3，均为历史改名/大小写显示/模式示例 |
| `gen-docs-index.mjs --check` | **漂移（exit 1）** | 自动区块头计数 1058 vs 脚本现算 1060，差 2 个未跟踪 dispatch 文件，见 §4 |
| 根目录 `*.md`（磁盘） | **504** 篇 | 其中 git 已跟踪 454 篇，50 篇被 `.gitignore` 排除（`*_REPORT_*.md` 等，见 §5） |
| 根目录文档在 INDEX 中登记（任意提及） | **21 / 504** | INDEX 明文规定根目录散落文档「不逐篇登记」，仅高价值表 9 篇；剩余 **483 篇未登记**属设计内行为，但口径需向读者讲清，见 §5 |
| INDEX 自动区块幽灵条目（已登记但脚本清单中不存在） | **0** | 自动区块列出的 375 个反引号文件全部仍存在 |

**一句话**：可点击链接零失效，索引主体健康；真实漂移只有两处——① 自动区块因新增的两个 dispatch 未跟踪文件落后 2 篇（计数与未跟踪数已过期）；② INDEX 正文第 441 行「1050 篇」为旧数，与自动头 1058、脚本实数 1060 三处不一致。

---

## 2. 一级链接存在性核查（README.md / docs/INDEX.md）

方法：Python 正则提取全部 `[text](target)`（含图片链接），剥离标题、`#anchor`、`?query` 并做 URL 解码；相对路径按引用文件所在目录解析（README 按仓库根、INDEX 按 `docs/`），用 `os.path.normpath` 归一化后判存。外链（http/https/mailto）与纯锚点单列，不判存。

### 2.1 README.md

- Markdown 链接总数 **81**：本地相对链接 **62**，外部链接 **19**，纯锚点 0。
- 本地失效 **0**，通过 **62**。
- 图片链接 8 条，均为外链徽章（shields.io / github actions badge），不在本地判存范围。

### 2.2 docs/INDEX.md

- Markdown 链接总数 **243**：本地相对链接 **243**，外部 0，纯锚点 0。
- 本地失效 **0**。其中手工导航区链接逐条命中（如 `adr/0001-...`、`api/ratings.md`、`reports/R185-C-...` 等），抽样与全量均一致。

> 注：本轮结论与 INDEX 自述的历次核查（2026-12-12「本地链接失效 0」）一致，未发现新增死链。失效链接数汇总口径：**软失效 0；文本提及层名义幽灵 3，见 §3。**

---

## 3. 「已登记但不存在」清单（文本提及层）

为回答「已登记但不存在的文件」，另对 INDEX 正文所有 `.md` 字面提及（反引号、纯文本路径，非仅可点击链接）做了存在性校正：优先按路径原文解析，不存在则在 `docs/<子目录>/`、`archive/`、`reports/`、`skills/*/` 下按文件名检索。初筛曾报 15 条，经目录上下文校正后仅剩 **3 条名义幽灵**，全部是非链接的历史叙述/示例，**不构成读者可达的死链**：

| # | INDEX 中出现的字面 | 实际状态 | 分级 | 建议 |
|---|---|---|---|---|
| 1 | `API-REFERENCE.md`（第 129 行括注「原 API-REFERENCE.md 已合并至此」） | 文件已不存在，现行文档为 `docs/api/API-DOCUMENTATION.md`；括注本身已说明合并 | ℹ️ 可保留（历史说明） | 可保留；若想零歧义，将括注改为「原 `API-REFERENCE.md` 已合并至本文件，现名 `API-DOCUMENTATION.md`」并去掉可误读为现存文件的写法 |
| 2 | `UX-ANALYSIS.md`（第 230 行显示名） | 磁盘真实文件为小写 `docs/ux-analysis.md`（链接目标正确，仅显示名大写） | ⚠️ 大小写不一致（显示层） | 将显示名改回 `ux-analysis.md` 与磁盘文件名一致，避免在大小写敏感文件系统上按名检索落空 |
| 3 | `2026-04-xx.md`（第 1178 行顶层目录表中 `memory/` 的模式示例） | 为日期模式占位符，非真实文件名 | ℹ️ 可保留（示例） | 可加「（如按月份归档的日志）」或保持原样；无需改链接 |

校正后已确认**存在**、初筛曾误报的典型项（供复核时勿再误判）：`0001-use-zustand-for-state-management.md` 等 ADR 9 篇均在 `docs/adr/` 下真实存在；`caching-design.md` 在 `docs/performance/` 下存在；`V140_PLANNING_20260329.md` 现归档于 `archive/reports-2026-10/`；泛用名 `SKILL.md` 在 `skills/*/SKILL.md` 多处存在。**自动区块幽灵为 0**：用脚本 `--json` 清单与 INDEX 自动区块反引号条目（375 个，含 `reports/`、`process/` 折叠目录的计数行）比对，声称文件全部仍在脚本清单内。

---

## 4. INDEX 自动区块漂移（本轮唯一真实漂移）

官方校验结果：

```text
$ node scripts/gen-docs-index.mjs --check
✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write
exit 1
```

脚本口径（`scripts/gen-docs-index.mjs` 的 `collect()`）：以 `git ls-files --cached --others --exclude-standard -- docs` 的 `.md/.yaml/.yml` 为准（已跟踪 + 未被忽略的未跟踪），磁盘被忽略文件不入清单。

| 口径 | 数值 | 说明 |
|---|---|---|
| INDEX 自动区块头（现登记） | **1058** 篇，未跟踪 **0** | 2026-12-13 生成 |
| 脚本现算（git listed） | **1060** 篇，未跟踪 **2** | 多出下列 2 篇 |
| 磁盘 `find docs -name '*.md'` | 1058 篇 `.md` | 与脚本 `.md` 部分一致 |
| 磁盘 `find docs (md+yaml+yml)` | **1061** | 比脚本多 1 篇被忽略文件 `docs/DEV_TASK_LOG_20261212.md`（`.gitignore` 的 `DEV_TASK_*.md`），按脚本设计正确排除 |
| INDEX 正文第 441 行 | **1050** 篇 | 2026-12-13 T1727 旧叙述数，现已落后 |

导致漂移的新增文件（均为未跟踪，`git status` 为 `?? docs/dispatch/`）：

1. `docs/dispatch/T-DISPATCH-5-backend-test-report.md`
2. `docs/dispatch/T-DISPATCH-8-security-sync-report.md`

自动区块各子目录计数除新增 `dispatch/` 目录外，其余 18 个目录与脚本现算一致（`reports/` 465、`process/` 218 等折叠计数亦一致）；非折叠目录漏登记恰好就是上述 2 篇，无其它漏项。

---

## 5. 根目录文档数量与 INDEX 登记一致性

### 5.1 数量对账

| 口径 | 数值 | 来源 |
|---|---|---|
| 根目录磁盘 `*.md` | **504** | `ls -1 *.md \| wc -l`（maxdepth 1） |
| 根目录 git 已跟踪 `*.md` | **454** | `git ls-files --cached -- '*.md'` 中无 `/` 者（注：默认 quotepath 会转义中文名，须加 `-c core.quotepath=false` 或按字节数统计，否则会误得 405） |
| 磁盘存在但未跟踪（被忽略） | **50** | 均命中 `.gitignore` 的 `*_REPORT_*.md`（第 139 行）、`*_PLAN_*.md`（141）、`DEV_TASK_*.md`（144）、`REPORT_*.md`（145）等规则，属本地过程流水账，**不应登记进共享 INDEX**（脚本注释亦有此设计说明） |
| INDEX 中任意位置提及的根文档 | **21 / 504** | 全文 basename 命中：高价值登记表 9 篇为子集，其余 12 篇散见导航/历史章节 |

INDEX 的收录规则（正文「📏 文档收录规则」）明确：L1 入口手工维护、L2 核心域逐文件、L3 报告只列目录+数量、**L4 根目录散落文档不逐篇登记**，每次新增据此刷新自动区块即可。因此 483 篇未登记中绝大多数是**设计内不登记**，不能简单判为「缺失」；真正需要处理的是高价值文档是否漏登。按文件名可读性粗筛，根目录仍有若干非流水账主题的已跟踪文档未被 INDEX 提及（如架构/安全/协议类），建议只补登这类（见 §7），其余 `*_REPORT_*`、`*_PLAN_*`、T 编号流水账维持不登记。

### 5.2 缺登记 Top 20（根目录已跟踪、未被 INDEX 提及，按文件名序）

> 完整未登记共 483 篇（已跟踪 433 + 被忽略的本地流水账 50）。下表只列已跟踪部分前 20，供决定补登优先级；被忽略的 50 篇见附注，不建议登记。

| # | 文件 | 类别粗判 |
|---|---|---|
| 1 | `7zi-financial-analysis-report.md` | 财务分析报告（主题报告，可能值得登记） |
| 2 | `A2A_REGISTRY_TEST_PLAN.md` | 测试计划/流水账 |
| 3 | `AGENT_LEARNING_ARCHITECTURE.md` | 架构设计（可能值得登记） |
| 4 | `AGENT_MEMORY_ARCHITECTURE.md` | 架构设计（可能值得登记） |
| 5 | `AGENT_SCHEDULER_CLI.md` | CLI 说明（可能值得登记） |
| 6 | `AGENT_TRANSFORMATION_ROADMAP.md` | 路线图 |
| 7 | `AGENT_WORLD_EXPERT_v150_ANALYSIS.md` | 分析报告（v150 历史稿） |
| 8 | `AGENT_WORLD_STRATEGY_v200.md` | 战略（v200，与 docs 内的 v180/v200 系列是否重复需确认） |
| 9 | `AI_AGENT_TRENDS_ANALYSIS_2026.md` | 趋势分析 |
| 10 | `AI_API_RESEARCH_20261021.md` | 研究稿 |
| 11 | `ALERTING_SYSTEM_SUMMARY.md` | 系统小结 |
| 12 | `ANALYTICS_REALTIME_METRICS.md` | 功能设计 |
| 13 | `API-SUPPLEMENT.md` | API 补充（可能与根 `API.md` 重叠，需确认是否为现行契约） |
| 14 | `API-SUPPLEMENT-PART2.md` | 同上 |
| 15 | `API-SYNC-COMPLETE.md` | 同步报告/流水账 |
| 16 | `API-SYNC-REPORT.md` | 同步报告/流水账 |
| 17 | `API_ARCHITECTURE_ANALYSIS.md` | 架构分析 |
| 18 | `API_DOC_GAP_ANALYSIS.md` | 差距分析 |
| 19 | `API_Docs_Sync_Report.md` | 同步报告（文件名大小写与同类文件不统一） |
| 20 | `API_ERROR_HANDLING_IMPROVEMENTS.md` | 改进行动记录 |

其余 413 篇已跟踪未登记不在此逐列：以 `ARCHITECTURE_*`、`AUTH_*`、`BUGFIX_*`、`CODE_*`、`DEPLOYMENT_*`、`SECURITY_*` 的日期版报告与 T 编号执行报告为主，与 INDEX「流水账不逐篇登记」规则一致，靠目录/文件名检索即可。另有 4 篇虽未被 INDEX 提及、但在 README 中出现（`DECISION_PENDING_20261024.md`、`DEV_TASKS_20261211_1613_R169.md`、`T76_ERROR_REPORTING_TESTS.md`、`T82_COLLAB_CLIENT_FIX.md`），若这两篇 T 报告已过期可考虑从 README 历史段撤下入口或保留为快照叙述，本轮不判失效（目标文件存在）。

被忽略未跟踪的 50 篇（`.gitignore` 排除，不登记、不入库，列此仅为对账完整）：`ANALYTICS_API_TEST_REPORT_20261020.md`、`API_DOCS_SYNC_REPORT_20260504.md`、`API_SYNC_REPORT_20260329.md`、`ARCHITECTURE_HEALTH_REPORT_20260419.md`、`ARCHITECTURE_IMPROVEMENT_PLAN_P0.md`、`ARCH_BACKEND_CONSOLIDATION_PLAN_20261020.md`、`BOOKING_E2E_TEST_PLAN_20261021.md`、`CHANGELOG_SYNC_REPORT_20260329.md`、`CLEANUP_REPORT_20261020.md`、`CODE_OPT_REPORT_20261020.md` 等（多为 `*_REPORT_*`/`*_PLAN_*`/`TASK_*` 流水账）。注意其中含中文名文件（如 `T249_导出接口接真实数据库.md` 等 T 系列），统计时须开启 `core.quotepath=false`，否则脚本与手工 `grep` 会得到不同总数（本轮曾复现 405 vs 454 的假漂移）。

---

## 6. 与 T-DISPATCH-4 的口径衔接

上一轮已订正「索引未跟踪计数」。本轮复核：自动区块头仍为「1058 篇，其中 0 个尚未跟踪」，其订正本身在生成时点正确，但 T-DISPATCH-5/8 两篇新报告未跟踪落地后即再次过期（实测未跟踪 2）。这不是 T-DISPATCH-4 订正错误，而是**未跟踪报告先行落盘、索引未随刷**的常态漂移。根目录层面同理：504 篇磁盘数包含 50 篇被忽略文件，若只对磁盘数而不分跟踪状态，会误判索引缺失 50 篇；正确口径是已跟踪 454 篇再按收录规则筛选。

---

## 7. 可操作的修复建议清单

> 本报告只提建议，不直接改 README/INDEX；以下按优先级给出可执行命令与预期结果，供主代理在确认后执行。所有命令均在仓库根执行，且须遵守 `AGENTS.md` 铁律（只快进、不丢未提交改动）。

### P0 — 消除自动区块漂移（必做，一条命令）

```bash
cd /root/.openclaw/workspace
node scripts/gen-docs-index.mjs --write   # 自动区块改为 1060 / 未跟踪 2，并新增 dispatch/ 条目
node scripts/gen-docs-index.mjs --check   # 预期：✓ 一致（exit 0）
```

注意：`--write` 只改自动区块标记之间的内容，不动手工正文；运行前先 `git diff -- docs/INDEX.md` 确认仅自动区块变化。当前工作区 `git status` 实际仅两篇 dispatch 未跟踪文件，运行不会丢失他人改动。

### P1 — 第 441 行旧数订正（与 P0 同批）

将「docs/ 下 1050 篇」更新为与自动区块头一致的数字，并在刷新时同步为 1060 篇（或改为不硬编码，写「以脚本自动清单为准」避免再漂移）。建议改法：

```text
> docs/ 下文档文件以脚本自动清单统计为准（见下方自动区块头计数，每次运行 --write 同步；本轮核对时点为 1060 篇，其余多为任务流水账）
```

### P1 — `UX-ANALYSIS.md` 显示名大小写

将 INDEX 第 230 行链接文案 `UX-ANALYSIS.md` 改为与磁盘一致的 `ux-analysis.md`（链接目标 `./ux-analysis.md` 不动）。一行修改，可与 P0 一并提交（同文件不同区块，需避免覆盖他人手工正文，改后 `git diff` 确认只两行）。

### P2 — 决定根目录高价值补登（人工判定，不批量塞）

仅从 §5.2 的 Top 20 中挑选「现行主题文档」（如 `AGENT_LEARNING_ARCHITECTURE.md`、`AGENT_MEMORY_ARCHITECTURE.md`、`AGENT_SCHEDULER_CLI.md`、`API-SUPPLEMENT.md` 若确为现行契约）补入「根目录高价值文档登记」表；日期版报告、同步报告一律不补。与根 `API.md`/`ARCHITECTURE.md` 重复的历史稿建议在登记时标注「历史稿，现行以根版为准」。判定前可先各 `head -20` 看首屏横幅，确认无「归档副本」标记再登记。

### P2 — dispatch 目录收录规则登记

`docs/dispatch/` 为巡检报告目录（本报告亦在其中）。建议在 INDEX 收录规则中补一行：dispatch 报告按 `T-DISPATCH-<编号>-<主题>.md` 命名，是否入自动清单取决于跟踪状态；若决定长期保留，应随报告一同 `git add` 并刷新自动区块（P0），否则后续每次巡检都会重复报漂移。

### P3 — 统计命令防中文文件名假漂移（可选）

巡检/CI 中凡用 `git ls-files -- '*.md'` 计数，统一加 `-c core.quotepath=false`，并以 `git ls-files --cached --others --exclude-standard` 为准；纯 `grep -E '^[^/]+\.md$'` 在未关 quotepath 时会漏计中文名文件（本轮实测 405 vs 真实 454）。

### 不建议做的事

- 不要把根目录 483 篇未登记文档逐篇硬塞进 INDEX 手工区——与现有 L1–L4 收录规则冲突，且会使索引每次被改写、失去稳定性。
- 不要为了「磁盘 504 = 索引 504」而把 50 篇被 `.gitignore` 排除的本地流水账写入共享索引（其它副本上不存在，必漂移）。
- 不要手工编辑自动区块（两个标记之间），一律走脚本 `--write`。

---

## 8. 复核命令（可重复）

```bash
cd /root/.openclaw/workspace
node scripts/gen-docs-index.mjs --check; echo exit:$?          # 本轮 exit 1（预期漂移）
node scripts/gen-docs-index.mjs --json | head -n 30            # total=1060, untracked=2
ls -1 *.md | wc -l                                              # 504
git -c core.quotepath=false ls-files --cached -- '*.md' | awk -F/ 'NF==1' | wc -l   # 454
find docs \( -name '*.md' -o -name '*.yaml' -o -name '*.yml' \) | wc -l              # 1061（含 1 篇被忽略 DEV_TASK_LOG）
git status --porcelain -- docs                               # ?? docs/dispatch/
```

## 9. 方法与局限

- 链接核查为全量枚举而非抽样（README 81 条、INDEX 243 条），但只判存在性，不打开正文核对语义、锚点章节名与外链可达性；外链 19 条（徽章/仓库）未做网络连通性测试。
- 「未登记」以 basename 全文命中判定：同名文件在 `docs/` 与根目录并存时（如 `API.md`/`CHANGELOG.md` 的归档副本）会互相遮蔽，可能高估登记率、低估缺登记数；根目录清单本身不受此影响。
- 本报告路径为 `docs/dispatch/T-DISPATCH-7-docs-index-report.md`，写盘后它自身会使下次 `--check` 再漂移 1 篇——这是预期内的（巡检产出即新文件），主代理执行 P0 时一并刷新即可。
