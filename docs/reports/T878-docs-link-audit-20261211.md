# T878 文档索引与死链审计报告（2026-12-11）

> 审计对象：`docs/INDEX.md`（992 行）+ 根 `README.md`（2066 行）为索引基准；工作目录 `/root/.openclaw/workspace`，HEAD `eb4e0c1a17`。
> 方法：只读抽取相对路径链接 → 逐个 `os.path.exists` 核验；反向以 `docs/**` 全量清单（`node scripts/gen-docs-index.mjs --json` 口径：`.md/.yaml/.yml` 共 720）与 INDEX 正文 basename 命中比对；重复文档以同名文件、归一化词干分组、首个一级标题重复、文件大小四路交叉。未改代码、未 commit/push。
> 审计日期：2026-12-11（Asia/Shanghai）

## 统计总览

| 指标 | 数值 |
|---|---|
| `docs/INDEX.md` Markdown 相对链接（去重后） | 149，缺失 **0** |
| 根 `README.md` Markdown 相对链接（去重后） | 33，缺失 **0** |
| INDEX+README 合计相对链接出现次数 | 292 次（149+33 去重目标；INDEX 内重复引用 27 个目标，README 内 19 个） |
| `docs/` 文档文件总量（`.md/.yaml/.yml`） | **720**（`.md` 717 + yaml 3），其中未被 git 跟踪 **235** |
| `docs/` 顶层 `.md` 文件 | 301 |
| INDEX 自动区块（`AUTO-DOCS-INDEX`）条目 | 302 条（280 md + yaml），生成于 2026-12-10，头统计 716/231 |
| 脚本实时口径（`gen-docs-index.mjs --json`） | **720 / 未跟踪 235**（较自动区块 +4 文件、+4 未跟踪） |
| `node scripts/gen-docs-index.mjs --check` 结果 | **✗ 已漂移**（需 `--write`，本审计只读未执行写入） |
| INDEX 正文（手工区）点名的 docs 文件 basename | 366 / 720（50.8%） |
| INDEX+README 均未点名的 docs 文件 | **354 / 720（49.2%）**，详见「未收录清单」 |
| 中文文件名（非乱码，见下） | 151 个（`T*_报告.md` 等），乱码/mojibake 文件名 **0** |
| 完全相同内容（MD5）的重复文件组 | **0** 组（无字节级复制粘贴） |
| 同 basename 多处存放（不含各级 `README.md`） | 6 组，见「疑似可合并」 |

## 一、死链清单

### 1.1 Markdown 相对链接：零死链（硬结论）

INDEX 与 README 中全部相对路径 Markdown 链接均真实存在，无一失效。

| 来源 | 链接总出现 | 去重目标 | 存在 | 缺失 | 外链（http/https/mailto/#锚点，已剔除不计） |
|---|---|---|---|---|---|
| `docs/INDEX.md` | 204 | 149 | 149 | **0** | — |
| `README.md` | 88 | 33（相对） | 33 | **0** | 55（徽章/仓库/框架官网等） |

说明：校验时已做 URL 解码、去 `#anchor`/`?query`；INDEX 的 `./` 与 `../` 均按 `docs/` 为基准解析，README 的 `./docs/...`、`docs/...` 均按仓库根解析。两文件无共同相对目标字符串（基准不同），但解析后的绝对路径高度重叠（如 `docs/API.md`、`docs/api/websocket.md` 各被引用多次），属正常交叉引用。

### 1.2 非链接型路径引用中的「伪死链 / 误报」甄别

对两文件正文反引号与纯文本路径做宽松抽取后，INDEX 命中 8 个、README 命中 27 个表面缺失项。逐项核验后**全部不构成真死链**，分类如下（保留可追溯性，避免后续误删）：

| 来源 | 引用原文 | 判定 | 依据 |
|---|---|---|---|
| INDEX:17 | `search-filter.ts`（裸文件名） | 误报 | 完整路径在同句给出 `src/lib/search/**`，裸名为简写；文件在源码树存在 |
| INDEX:29 | `encryption.ts` / `manager.ts` | 误报 | 同句明示属 `src/lib/backup/**` 域，裸名简写 |
| INDEX:849 | `data-converter.test.ts`、`helpers.test.ts` | 误报 | 测试文件名简写，完整路径见 README 对应测试清单 |
| INDEX:418 | `docs/archive/` | 有意为之（反面示例） | 原文「**不要**新建 `docs/archive/`（该目录已不存在）」，是禁止项而非链接 |
| INDEX 全文 | `T###_报告.md`、`docs/*.md`、`.md/.yaml` | 模板/通配 | 命名规范占位符，非具体文件 |
| README:611 | `docs/V160_P0_IMPLEMENTATION_REPORT_20260331.md（原文已失效，待补）` | **已知失效，已自标** | 源码树 `docs/` 下确无此文件（仅 `.next/standalone/` 构建产物副本，untracked 且被 ignore，不计）；README 已自注「原文已失效，待补」，属已知待补缺口而非隐性死链，建议补写或删行 |
| README:1862/1866/1870 | `./bin/start-all.sh` 等 | 误报（相对目录基准） | 上文 L1856 明示 `cd 7zi-backend` 后再执行，实际路径 `7zi-backend/bin/start-*.sh` 三文件均存在 |
| README:1838 | `bin/start-workflow-service.sh`（目录树） | 误报 | 树根为 `workflow-service/`，实际 `7zi-backend/workflow-service/bin/start-workflow-service.sh` 存在 |
| README 其余 | `/api/email`、`websocket-service/`、`lib/`、npm 包名、`origin/main` 等 | 路由/目录简写/包名 | 非文件链接，属 API 路由、包名或截断简写，不计死链 |

**结论：可验证的真死链 = 1 处已知项（README:611 V160 报告，原文已自标失效待补）；Markdown 链接层死链 = 0。**

### 1.3 编码乱码文件名核查

`docs/` 下含非 ASCII 字符文件名共 **151** 个，全部为合法中文命名（以 `docs/process/task-reports/T*_报告.md` 为主，另有 `docs/技术栈升级建议报告.md` 等），无 `�`、无 mojibake（`Ã/â/锟`）文件名。此前担心的「编码乱码文件名」在本仓**未发现**——中文文件名经 `os.listdir` 与 git（`core.quotepath=false` 口径）均可正常解析。风险不在乱码，而在中文名不利于跨平台脚本与 URL 引用（建议新文件用 ASCII，存量不批量改名）。

## 二、未收录文档清单（反向检查）

口径：`docs/` 720 个文档文件中，basename 未在 `docs/INDEX.md` 正文出现者为「未逐篇收录」。需强调：**其中 353 个属 INDEX 明文的 L3「只列目录条目+数量，不逐文件硬塞」策略**（见 INDEX「文档收录规则」表），不算管理疏漏；真正漏网的仅 1 个顶层新文件。另有自动区块漂移 4 个文件，需跑脚本修复。

### 2.1 按目录计数

| 目录 | 文件数 | INDEX 正文点名 | 未逐篇点名 | git 未跟踪 | 说明 |
|---|---|---|---|---|---|
| `docs/` 顶层（`docs/*.md`+yaml） | 303 | 302 | **1** | 6 | 自动区块覆盖；漏 1 见 §2.3 |
| `docs/process/`（含子目录） | 218 | 1（仅 `README.md`） | **217** | 218（全部） | L3 流水账：`task-reports/` 152 + `dev-tasks/` 56 + `scheduler-state/` 9 + `README.md` 1 |
| `docs/reports/`（含子目录） | 139 | 3 | **136** | 7 | L3 归档：顶层 135 + `2026-10/` 3 + `2026/03/` 1；点名的 3 个见下 |
| `docs/dev-tasks/`（顶层，≠`process/dev-tasks/`） | 3 | 3 | 0 | 3（全部） | INDEX 已逐篇列出并标 ⚠️未跟踪 |
| 其余子目录（`adr/` 10、`api/` 8、`v1.8.0/` 11 等 15 目录） | 57 | 57 | 0 | 0 | L2 核心域，逐文件列出，收录完整 |
| **合计** | **720** | **366** | **354** | **235** | |

INDEX 正文点名的 `reports/` 3 篇（同名文件在顶层另有副本，见 §三）：`OPTIMIZATION_REPORT.md`、`SECURITY_AUDIT_REPORT.md`、`TEST_COVERAGE_REPORT.md`——但 INDEX 链接实际指向 `docs/` 顶层副本（`./OPTIMIZATION_REPORT.md` 等），`reports/` 内副本仅靠同 basename 被动命中，并非显式收录。

### 2.2 未逐篇收录构成（354 = 策略内 353 + 真漏网 1）

| 类别 | 数量 | 去向 | 性质 |
|---|---|---|---|
| `process/task-reports/T*_报告.md`（含 `T605_数据库迁移脚本_报告.md` 等中文长名） | 152 | `docs/process/task-reports/` | L3 策略内；范围 T271R~T606，含 3 个 <200B 空壳（`T410_报告.md` 96B、`T411_报告.md` 91B、`T412_报告.md` 109B，建议补正文或删除） |
| `process/dev-tasks/DEV_TASKS_*.md`（含 `_T337/_R75` 等后缀变体） | 56 | `docs/process/dev-tasks/` | L3 策略内；2026-10-30~11-07 高频流水账，与顶层 `dev-tasks/`（3 篇）易混淆，命名仅一字之差 |
| `process/scheduler-state/SCHEDULER_STATE_*.md` | 9 | `docs/process/scheduler-state/` | L3 策略内 |
| `reports/*_REPORT.md` 及各类审计报告 | 122（`_REPORT` 命名）/136（未点名总数） | `docs/reports/` | L3 策略内；余 14 篇为 `T671~T880` 审计类（见下未跟踪名单） |
| `docs/DEV-TASKS-2026-12-10.md` | **1** | `docs/` 顶层 | **真漏网**：2026-12-10 新增、未跟踪，自动区块（同日生成）未及收录，`--check` 漂移主因之一 |

### 2.3 自动区块漂移与计数失真（需维护者处理，本审计只报告不修复）

执行 `node scripts/gen-docs-index.mjs --check` 输出 `✗ 自动区块已漂移`。比对自动区块快照（2026-12-10，716/231）与实时口径（720/235）：

| 项 | INDEX 自动区块快照 | 实时磁盘 | 差额 |
|---|---|---|---|
| 文档总数 | 716 | 720 | +4 |
| 未跟踪数 | 231 | 235 | +4 |
| `reports/` 篇数（INDEX 手工区 L793 称） | 136 篇（4 未跟踪） | **139 篇（7 未跟踪）** | +3 篇 / +3 未跟踪 |
| `process/` 篇数（INDEX 手工区 L785 称） | 218 篇（218 未跟踪） | 218 篇（218 未跟踪） | **一致 ✓** |
| `dev-tasks/` 篇数（INDEX 手工区 L772 称） | 3 篇（3 未跟踪） | 3 篇（3 未跟踪） | **一致 ✓** |

`reports/` 新增未跟踪 7 篇中，INDEX 快照后新增 3 篇为 2026-12-11 审计流水（`T876-test-gap-scan-20261211.md`、`T877-api-auth-audit-20261211.md`、`T880-supply-chain-audit-20261211.md`），另 4 篇（`T671~T674`，2026-12-09）已在快照时漏计。顶层新增 `DEV-TASKS-2026-12-10.md`（13,687B，未跟踪）为第 4 个差额。修复方式：`node scripts/gen-docs-index.mjs --write` 后提交 INDEX；另 INDEX 手工区 L793 的「136 篇（4 个未跟踪）」为手写数字，脚本不会同步该行，建议改为引用自动区块或每轮巡检时人工对齐。

未跟踪文件全量 235 个构成：`process/` 218（整目录未入库，含全部流水账）+ `reports/` 7 + `docs/` 顶层 6（`DEV-TASKS-2026-12-10.md`、`DEV_TASK_INDEX.md`、`audit-api-openapi-diff-20261210.md`、`dev-task-20261209-bugs-docs.md`、`dev-task-20261209-opt.md`、`dev-task-20261209-tests.md`）+ `dev-tasks/` 3 + `dev/` 1。以上均属「在制品未提交」，非死链，但 `process/` 整目录 218 篇游离于 git 外是最大管理风险，与 AGENTS.md「未提交改动=在制品、不丢」铁律呼应：需由主仓决定整批入库 `--keep` 还是 `.gitignore` 排除，不宜无限期悬置。

## 三、疑似可合并的重复文档

字节级完全重复为 **0** 组；以下为同名/同主题多版本，建议按「保留最新权威版 + 其余加存档横幅或重定向」处理，**本审计不删除任何文件**。

| # | 主题组 | 文件（大小） | 重叠方式 | 处置建议 |
|---|---|---|---|---|
| 1 | 安全审计（5 版） | `docs/SECURITY_AUDIT_REPORT.md` 6,169B；`docs/SECURITY_AUDIT_v180.md` 7,423B；`docs/reports/SECURITY_AUDIT_REPORT.md` 4,303B；`docs/security-audit-0512.md` 5,801B；`docs/security-audit-2026-05-08.md` 7,010B | 同 basename 三处存放 + 大小写/日期变体；一级标题同为「安全审计报告」3 篇；内容日期各异（2026-04-24 等） | 定一篇现行版（建议 `SECURITY_AUDIT_v180.md` 为基线），其余移 `reports/archive-2026/` 并加注「已被 xx 取代」；INDEX 仅链接现行版 |
| 2 | 测试覆盖（2 版） | `docs/TEST_COVERAGE_REPORT.md` 4,584B；`docs/reports/TEST_COVERAGE_REPORT.md` 7,469B（另 `tests/api-integration/TEST_COVERAGE_REPORT.md`）。INDEX 链接指向第三处 | 同名三地，标题、时间均不同（母本 vs 副本关系不明） | 确认权威版后另两处删除或改为跳转页；避免 INDEX 链到非权威副本 |
| 3 | 优化报告（2 版） | `docs/OPTIMIZATION_REPORT.md` 13,413B（2026-03-06）；`docs/reports/OPTIMIZATION_REPORT.md` 8,536B（2026-03-23） | 同名两地，日期相近但体量差 57%，疑一为增补版 | 按日期保留 03-23 版为现行，03-06 版归档；或合并为单篇附变更记录 |
| 4 | 组件库主文档（2 版） | `docs/COMPONENTS-MAIN.md` 24,295B（2024-03 更新）；`docs/COMPONENTS-MAIN-UPDATED.md` 17,561B（2026-03-18） | 一级标题完全相同「7zi-frontend 组件库文档」；仅文件名差 `-UPDATED` | 以 UPDATED 为现行，MAIN 顶部加废止横幅并指向现行版；INDEX 已双链，建议收敛为单链 |
| 5 | 错误处理（3 版+） | `docs/ERROR-HANDLING.md` 10,408B；`docs/ERROR_HANDLING.md` 12,551B；`docs/ERROR_HANDLING_GUIDE.md` 24,942B（另 `ERROR-HANDLING` 系列共 6 文件） | 连字符 vs 下划线双轨 + Guide 版体量 2.4 倍，INDEX 三者全链 | 保留 `ERROR_HANDLING_GUIDE.md` 为权威，其余两篇改为存档/重定向；统一命名以 `_` 为准 |
| 6 | 智能体世界战略 v1.8.0（5 件套） | `AGENT_WORLD_STRATEGY_v180.md` 30,950B；`_COMPLETE.md` 91,762B；`_PART2.md` 36,057B；`_PART3.md` 24,983B；`_SUMMARY.md` 10,953B | 一级标题两篇相同；COMPLETE 疑为 PART1+2+3 的合订本（体量 ≈ 三册之和），SUMMARY 为摘要 | 明示关系：COMPLETE 为合订权威版，PART 分册标注「已合并入 COMPLETE」、SUMMARY 保留为导读；或删分册只留合订+摘要 |
| 7 | `PERFORMANCE_MONITORING`（2 版） | `docs/PERFORMANCE_MONITORING.md` 7,624B（英）；`docs/developer/PERFORMANCE_MONITORING.md` 30,531B（中） | 同名两地、中英双版、体量差 4 倍；INDEX 链接指向顶层英文版 | 定开发者版为现行权威，顶层版加横幅跳转；或英文版移至 `developer/` 并改名区分 |
| 8 | 可视化工作流编排设计（2 版） | `docs/visual-workflow-orchestrator-design.md` 36,114B（题 v1.8.0）；`docs/v1.7.0/visual-workflow-orchestrator-design.md` 66,875B（题 v1.7.0） | 同名两地、跨版本目录，版本号与目录互斥（顶层题 v1.8.0 却无版本目录） | 按版本目录归位：v1.7.0 版留版本目录，v1.8.0 版迁入新版目录或改名 `...-v180-design.md`，消除同名歧义 |
| 9 | 架构总览（4 版） | `ARCHITECTURE.md` 23,878B；`ARCHITECTURE-v190.md` 24,183B；`ARCHITECTURE_SUMMARY.md` 15,533B；`realtime-collab/ARCHITECTURE.md` 857B | 顶层三篇必交叉重叠；`realtime-collab/` 子版仅 857B 疑为存根 | 顶层保留现行 `ARCHITECTURE.md` + SUMMARY 导读，`-v190` 归档并注明取代关系；子目录 857B 存根合并回主文或改为一句话跳转 |
| 10 | i18n 修复报告（2 版） | `i18n-fix-report.md` 2,311B；`i18n-fix-report-final.md` 3,171B | 一级标题相同「i18n 翻译修复报告」，`-final` 疑为终版 | 留 FINAL，旧版归档（或合并附录），README/INDEX 只链终版 |
| 11 | 部署指南族（6 件） | `DEPLOYMENT.md`、`DEPLOYMENT-GUIDE.md`、`DEPLOYMENT-GUIDE-v2.md`、`DEPLOYMENT-CHECKLIST.md`、`DEPLOYMENT-CLUSTER.md`、`DEPLOYMENT-SUMMARY.md`（另根 `FINAL-DEPLOYMENT-GUIDE.md`） | GUIDE 与 GUIDE-v2 并存、SUMMARY 与正文并存 | 定 `DEPLOYMENT-GUIDE.md`（或 FINAL 版）为唯一入口，其余降为附录/归档；INDEX/README 现均直链 `DEPLOYMENT.md` + `DEPLOYMENT-GUIDE.md` 双入口，建议收敛 |
| 12 | 性能文档族（9 件） | `PERFORMANCE.md`、`PERFORMANCE_REPORT/AUDIT/OPTIMIZATION/...` 等 9 篇（顶层） | 系列膨胀：正文、报告、审计、预算、策略多线并行 | 不强行合一；建议在 INDEX 设「性能文档群」小节标主次：正文 1 篇为门户，其余标报告/历史性质 |

另注：各级目录 `README.md` 共 11 个（`docs/README.md` + 10 子目录）**不算重复**——均为该目录入口，应保留；问题仅在 `docs/process/README.md`（2,212B）未被 INDEX 链接（仅 basename 命中），建议在 INDEX `process/` 条目下补显式链接。

## 建议处置顺序（供主代理决策，本报告不执行修改）

1. 【阻断级】README:611 V160 报告已失效待补——补写该报告或删除该行，避免读者点空。
2. 【 routine 】运行 `node scripts/gen-docs-index.mjs --write` 消除自动区块漂移，并把 INDEX 手工区 `reports/` 计数（136/4）对齐为 139/7 或改为指向自动区块。
3. 【管理风险】`docs/process/` 218 篇整目录未跟踪——请主仓裁定整批入库或加入 `.gitignore`，并清理 `T410/T411/T412` 三个 <200B 空壳；顶层 6 个未跟踪新文件（`dev-task-20261209-*` 等）建议随 INFRA 批次一并入库。
4. 【去重】按 §三第 1–10 组逐组定权威版（优先 §三组 1/4/5/6），存档版加横幅而非直接删文件，并在 INDEX 收敛链接——每组处理后需复跑 `--check` 与链接校验。
5. 【命名】新文档禁用中文文件名与 `-UPDATED/-final` 后缀，用 `T<编号>-<英文主题>-<日期>.md` 规范，与 INDEX L3 规则对齐。

## 审计局限

裸文件名简写（如 `search-filter.ts`）的误报甄别依赖上下文人工判定；INDEX 手工区以外的通配/模板引用未计入死链；重复文档判定基于文件名、标题、大小与首段，未做全文语义 diff——第 1–12 组处置前应再由对应域负责人确认哪一版为现行权威。
