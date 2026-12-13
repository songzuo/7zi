# T1028 文档更新报告 — automation 引擎使用指南（2026-12-14）

## 一、改动清单（开头汇总）

| 类型 | 路径 | 说明 |
|---|---|---|
| 新增 | `docs/automation-engine-guide-20261214.md` | 基于真实实现 `src/lib/automation/automation-engine.impl.ts`（1358 行）编写的 Automation 引擎使用指南：概述、依赖注入契约、最小可运行示例、公开 API 一览、状态机与生命周期、动作类型表、21 条实测怪癖、测试现状 |
| 新增 | `reports/t1028-docs-automation-20261214.md` | 本报告 |

**未改动任何源码、测试、README、docs/INDEX.md、scripts/gen-docs-index.mjs。**
未执行 `git add/commit/push`，改动留在工作区待主管收口。

## 二、指南章节列表

`docs/automation-engine-guide-20261214.md` 共 7 章：

1. **概述** —— 规则/触发器/动作模型；强调 `AutomationEngineDependencies` 依赖注入为硬要求（未装配即动作明确失败，非模拟成功）
2. **最小可运行示例** —— new 实例 + 依赖注入 + 注册规则 + 手动触发 + 清理；事件触发与调度触发示例
3. **公开 API 一览** —— 8 个 public 方法表（`registerRule`/`unregisterRule`/`getRule`/`getAllRules`/`updateRuleStatus`/`triggerEvent`/`triggerRule`/`cleanup`）+ `RuleValidator` 7 个静态方法表
4. **状态机与生命周期** —— 规则状态流转图；`executeRule` 内部流程图（checkLimits → evaluateCondition → 动作链 → updateRuleStats）；条件评估语义
5. **动作类型与外部调用** —— 5 种动作的 config/依赖/失败情形对照表 + `call_api` 细节
6. **已知怪癖与边界** —— 21 条，全部标注源码行号
7. **测试现状** —— 三个直测文件及统一测试纪律

所有 API 签名、错误文案、行号均来自本次实读源码，无臆测；文中未出现的 API 说明其不存在。

## 三、README / docs 过时引用清单（只报告不改）

### 3.1 `docs/API.md` — Workspace Automation API 整段严重过时（**高优先级**）

位置：`docs/API.md:2634`–`:3001`，标题「Workspace Automation API (v1.12.x 新增)」。

| # | 问题 | 证据 |
|---|---|---|
| 1 | **所描述的 HTTP 端点全部不存在** | 文档列出 `POST /api/automations`、`GET /api/automations`、`PUT /api/automations/[id]`、`DELETE /api/automations/[id]`、`POST /api/automations/[id]/trigger`；实测 `src/app/api/` 下无 `automation`/`automations` 目录，仓库内亦无 `api/automations` 引用 |
| 2 | **路径本身无拼写残缺（已复查订正）** | 初稿曾疑 `DELETE /api/ automations` 残缺，实测 `docs/API.md:2878` 为 `DELETE /api/automations/[id]`、`:2903` 为 `POST /api/automations/[id]/trigger`，**文字正常**，此前判断有误，此处更正 |
| 3 | **中文标题无乱码（已复查订正）** | 初稿曾疑 `:2900` 标题乱码，实测 `docs/API.md:2901` 为「#### 触发规则」，**文字正常**，此前判断有误，此处更正 |
| 4 | **请求体 schema 与实现完全不符** | 文档 `AutomationRule`（`:2950`）用 `enabled`/`trigger`/`conditions[]`/`variables`/`AutomationAction.type: 'http'\|'email'\|'webhook'\|'script'\|'notification'`；真实 `AutomationRule` 用 `status`/`triggers[]`（`type: 'event'\|'schedule'\|'condition'\|'manual'`）/`condition`（单条字符串）/`metadata`/`actions[].type`（五选一：`execute_workflow`/`send_notification`/`call_api`/`transform_data`/`custom`） |
| 5 | **类型定义段落整体失真** | 文档的 `AutomationTrigger`/`AutomationCondition`/`AutomationAction`/`AutomationMetadata`（`:2962`–`:2984`）四个接口在实现中**均不存在**，字段名（`triggerCount`/`successCount`/`failureCount`/`lastTriggeredAt`）与实现（`metadata.executionCount`/`stats.totalExecutions`/`stats.successfulExecutions`/`stats.failedExecutions`/`metadata.lastExecutedAt`）完全不同 |
| 6 | **cron 语义描述错误** | 文档示例 `"cron": "0 2 * * *"` 暗示按 cron 表达式执行；真实实现 `calculateNextCronDelay`（`:779`）忽略 cron 串，固定 1 小时一次 |
| 7 | **未体现依赖注入契约** | R202 起未注入执行器/通知/自定义处理器时动作明确失败，文档仍按旧「动作执行引擎 ✅」描述 |
| 8 | **文档声称的「4 种触发」实为 3 种** | 文档 `AutomationTrigger.type` 只有 `schedule\|event\|manual`，实现有 4 种（多 `condition`） |

### 3.2 `README.md` — 结构性引用（**低优先级，可保留**）

| # | 位置 | 现状 | 判定 |
|---|---|---|---|
| 9 | `README.md:272` | `src/lib/automation/  # 自动化工作流引擎` | ✅ 路径存在 |
| 10 | `README.md:273` | `src/lib/automation/automation-engine.ts  # 规则引擎核心` | ⚠️ 路径存在但**职责描述偏差**：该文件现为纯 re-export 门面（仅注释 + 类型/类转发），真正实现在 `automation-engine.impl.ts`（1358 行）。建议注释改为「规则引擎门面（实现见 automation-engine.impl.ts）」 |
| 11 | `README.md:254` | 「规则引擎、4种触发器、5种动作、8个默认模板」 | ⚠️ 前两项与实现一致；**「8个默认模板」无对应实现**——`src/lib/automation/` 下仅 `automation-engine.impl.ts`、`automation-engine.ts`、`__tests__/`，无 `default-templates.ts`，全仓亦无 `defaultTemplates` 引用 |
| 12 | `README.md:279`–`:280` | 「以下路径在后续重构中已删除/合并」清单中列出 `src/lib/automation/default-templates.ts` 等 | ✅ **注记正确**，属历史订正说明，与第 11 项形成自洽矛盾：README 已声明该文件被删除，但功能表仍宣称「8个默认模板」 |

### 3.3 `docs/INDEX.md`

- 全文 automation 相关仅 `docs/INDEX.md:1027`–`:1033`（R202 增量段），描述「自动化引擎依赖注入 / 未注入时动作明确失败」——**与当前实现一致，无过时项**。
- 已实测 `node scripts/gen-docs-index.mjs --check` → `✓ docs/INDEX.md 自动区块与磁盘现状一致`（exit 0），**INDEX 无漂移，无需改**。
- 按任务纪律未运行 `--write`，未修改 `scripts/gen-docs-index.mjs`。

### 3.4 `docs/dev-task-20261209-opt.md`（历史任务书，非当前文档）

- `docs/dev-task-20261209-opt.md:58` 提到 `7zi-frontend/src/lib/automation/automation-engine.ts:993,1021,1110` 存在「工作流集成未完成、假成功」问题；该结论**已被 R202 修复**（现依赖注入后未注入即明确失败）。属历史任务书记录，不建议改动。

## 四、核对方法

- 实读 `src/lib/automation/automation-engine.impl.ts` 全文（类型、接口、两个类、单例）与 `src/lib/automation/automation-engine.ts` 门面。
- 用 `grep`/`awk` 逐条比对 README、docs/API.md、docs/INDEX.md 中 automation 相关段落与真实目录/导出。
- 用 `ls src/app/api/ | grep -i automation` 验证 API 端点不存在（退出码 1）。
- 复跑 `node scripts/gen-docs-index.mjs --check` 验证 INDEX 无漂移。

## 五、后续建议（未执行，需主人裁决）

1. **优先重写 `docs/API.md:2634`–`:3001`**：该段描述的 API 端点根本不存在，属于会误导使用者的硬错误。可选项：删除整段，或改写为「引擎内部 API 说明」并链到 `docs/automation-engine-guide-20261214.md`。
2. 修正 `README.md:273` 的「规则引擎核心」表述，指向实现文件。
3. 修正 `README.md:254` 的「8个默认模板」——实现中已无默认模板。
4. 上述三项均属文档改动，**本次按任务纪律只报告未改**，待主人批准后另派执行。

## 六、真实命令与输出

```
$ ls src/lib/automation/
__tests__
automation-engine.impl.ts
automation-engine.ts

$ grep -nE '^export |^  (public |private |protected )?[a-zA-Z_]+\(' src/lib/automation/automation-engine.impl.ts | head -120
（输出见指南第 3 节表格，逐条对应实现行号）

$ ls src/app/api/ | grep -i "automation\|automations"
exit=1        # 无匹配 → 端点不存在

$ ls src/lib/automation/default-templates.ts src/lib/automation/automation-hooks.ts src/lib/automation/automation-storage.ts
ls: cannot access 'src/lib/automation/default-templates.ts': No such file or directory
ls: cannot access 'src/lib/automation/automation-hooks.ts': No such file or directory
ls: cannot access 'src/lib/automation/automation-storage.ts': No such file or directory

$ grep -rn "defaultTemplates" --include=*.ts --include=*.tsx src/
（无输出）

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
exit=0
```
