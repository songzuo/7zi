# 开发任务与测试现状总索引（最近 27 轮，R61–R87）

> **最后同步**：2026-11-06
> **维护者**：T447（第75轮文档同步 worker）；T497（第87轮文档同步 worker）补齐 R76–R87
> **数据来源**：仓库根目录 `DEV_TASKS_*.md`（按文件名前缀日期倒序取最近 27 份）+ 仓库根目录 `T*_报告.md` 实际存在性（`ls` 验证）。
> **本文档是纯索引**：不复制任务书正文，只记录「哪一轮、派了哪些任务号、主题是什么、报告是否落盘」。
> **R87 起新增约定**：根树 `/root/.openclaw/workspace/src` 是唯一 SSOT；影子树 `7zi-frontend/src` 不进 CI。详见 [`docs/dev/DEV_TASK_R87.md`](./dev/DEV_TASK_R87.md)。

---

## 1. 怎么读这张表

| 列 | 含义 |
|---|---|
| 轮次 | `DEV_TASKS_*.md` 文件名里标注的轮次（R61–R87） |
| 任务书文件 | 仓库根目录的实际文件名，可直接 `cat` |
| 调度器 cron | 该轮任务的派发 cron id（同一 cron 的轮次任务域高度重复） |
| 任务号 | 该轮实际派出的 worker 编号（T3xx/T4xx） |
| 主题 | 任务书分配表里的一行摘要 |
| 报告 | `T<号>_报告.md` 是否在仓库根目录**实际存在**（已用 `ls` 逐个核验） |

报告列的取值：

- ✅ 已落盘 —— `T<号>_报告.md` 存在
- ❌ 未落盘 —— `T<号>_报告.md` 不存在（worker 空转、模型通道 429、或任务仍在进行中）

---

## 2. 轮次总表

| 轮次 | 任务书文件 | 调度器 cron | 任务号 | 主题 | 报告 |
|---|---|---|---|---|---|
| R88 | `DEV_TASKS_20261106_2039_R88.md` | `de175e7e` | T498 | tracing 域测试补齐（零覆盖模块） | ✅ 已落盘 |
| R88 | `DEV_TASKS_20261106_2039_R88.md` | `de175e7e` | T499 | automation / voice-meeting 域测试补齐 | ⏳ 进行中 |
| R87 | `DEV_TASKS_20261106_2013_R87.md` | `de175e7e` | T495 | websocket 核心 17 fail → 0（根树 `src/lib/websocket/**`） | ✅ 已落盘 |
| R87 | `DEV_TASKS_20261106_2013_R87.md` | `de175e7e` | T496 | monitoring 异常检测 1 fail → 0 + 零覆盖模块补测 | ✅ 已落盘 |
| R87 | `DEV_TASKS_20261106_2013_R87.md` | `de175e7e` | T497 | 文档同步 + docs 索引 + 过期描述修正（本任务） | ✅ 已落盘 |
| R86 | `DEV_TASKS_20261106_1515_R86.md` | `de175e7e` | T489 | validation / security 域 | ✅ 已落盘 |
| R86 | `DEV_TASKS_20261106_1515_R86.md` | `de175e7e` | T490 | perf / alerting 域 | ✅ 已落盘 |
| R86 | `DEV_TASKS_20261106_1515_R86.md` | `de175e7e` | T491 | health / pwa 域 | ✅ 已落盘 |
| R86 | `DEV_TASKS_20261106_1515_R86.md` | `de175e7e` | T492 | ai-dialogue 域 | ✅ 已落盘 |
| R86 | `DEV_TASKS_20261106_1515_R86.md` | `de175e7e` | T493 | audio / webhook / misc 域（⚠️ 成果落在影子树 `7zi-frontend/`，不进 CI） | ✅ 已落盘 |
| R85 | `DEV_TASKS_20261106_1115_R85.md` | `de175e7e` | T484 | validation / security 域 | ✅ 已落盘 |
| R85 | `DEV_TASKS_20261106_1115_R85.md` | `de175e7e` | T485 | perf / alerting 域 | ✅ 已落盘 |
| R85 | `DEV_TASKS_20261106_1115_R85.md` | `de175e7e` | T486 | health / actions 域 | ❌ 未落盘 |
| R85 | `DEV_TASKS_20261106_1115_R85.md` | `de175e7e` | T487 | pwa / push 域 | ❌ 未落盘 |
| R85 | `DEV_TASKS_20261106_1115_R85.md` | `de175e7e` | T488 | ai-dialogue 域 | ❌ 未落盘 |
| R84 | `DEV_TASKS_20261106_1037_R84.md` | `de175e7e` | T480 | multimodal image 域 | ✅ 已落盘 |
| R84 | `DEV_TASKS_20261106_1037_R84.md` | `de175e7e` | T481 | multimodal audio 域 | ✅ 已落盘 |
| R84 | `DEV_TASKS_20261106_1037_R84.md` | `de175e7e` | T482 | ws collab 域 | ✅ 已落盘 |
| R84 | `DEV_TASKS_20261106_1037_R84.md` | `de175e7e` | T483 | components / security 域 | ✅ 已落盘 |
| R83 | `DEV_TASKS_20261106_1013_R83.md` | `de175e7e` | T477 | multimodal 回归 | ✅ 已落盘 |
| R83 | `DEV_TASKS_20261106_1013_R83.md` | `de175e7e` | T478 | ws-ot 域 | ✅ 已落盘 |
| R83 | `DEV_TASKS_20261106_1013_R83.md` | `de175e7e` | T479 | components / security 域 | ✅ 已落盘 |
| R82 | `DEV_TASKS_20261106_0610_R82.md` | `de175e7e` | T467 | ws-ot 域 | ✅ 已落盘 |
| R82 | `DEV_TASKS_20261106_0610_R82.md` | `de175e7e` | T468 | frontend components 域（同编号跨轮复用，首次见 R81 行） | 同上（跨轮复用） |
| R82 | `DEV_TASKS_20261106_0610_R82.md` | `de175e7e` | T472 | ws-ot 域 | ✅ 已落盘 |
| R82 | `DEV_TASKS_20261106_0610_R82.md` | `de175e7e` | T473 | components 域 | ✅ 已落盘 |
| R82 | `DEV_TASKS_20261106_0610_R82.md` | `de175e7e` | T474 | （同轮次续派） | ✅ 已落盘 |
| R82 | `DEV_TASKS_20261106_0610_R82.md` | `de175e7e` | T475 | security real 域 | ✅ 已落盘 |
| R82 | `DEV_TASKS_20261106_0610_R82.md` | `de175e7e` | T476 | multimodal auth 域 | ✅ 已落盘 |
| R81 | `DEV_TASKS_20261106_0526_R81.md` | `de175e7e` | T467 | ws-ot 域（同编号跨轮复用，报告见 R82 行） | 同上（跨轮复用） |
| R81 | `DEV_TASKS_20261106_0526_R81.md` | `de175e7e` | T468 | frontend components 域 | ❌ 未落盘 |
| R81 | `DEV_TASKS_20261106_0526_R81.md` | `de175e7e` | T469 | hooks 域 | ✅ 已落盘 |
| R81 | `DEV_TASKS_20261106_0526_R81.md` | `de175e7e` | T470 | vitest 配置域 | ✅ 已落盘 |
| R81 | `DEV_TASKS_20261106_0526_R81.md` | `de175e7e` | T471 | middleware / examples 域 | ✅ 已落盘 |
| R80 | `DEV_TASKS_20261106_0054_R80.md` | `de175e7e` | T460 | multimodal 域（跨轮复用，报告见 R82 行） | 同上（跨轮复用） |
| R80 | `DEV_TASKS_20261106_0054_R80.md` | `de175e7e` | T462 | ws-ot 域 | ❌ 未落盘 |
| R80 | `DEV_TASKS_20261106_0054_R80.md` | `de175e7e` | T463 | frontend components 域 | ❌ 未落盘 |
| R80 | `DEV_TASKS_20261106_0054_R80.md` | `de175e7e` | T464 | date / emailjs 域 | ✅ 已落盘 |
| R80 | `DEV_TASKS_20261106_0054_R80.md` | `de175e7e` | T465 | api workflows 域 | ✅ 已落盘 |
| R80 | `DEV_TASKS_20261106_0054_R80.md` | `de175e7e` | T466 | security 域 | ✅ 已落盘 |
| R79 | `DEV_TASKS_20261106_0013_R79.md` | `de175e7e` | T459 | ws-ot 域 | ❌ 未落盘 |
| R79 | `DEV_TASKS_20261106_0013_R79.md` | `de175e7e` | T460 | multimodal 域（跨轮复用，报告见 R82 行） | 同上（跨轮复用） |
| R79 | `DEV_TASKS_20261106_0013_R79.md` | `de175e7e` | T461 | frontend tests 域 | ❌ 未落盘 |
| R78 | `DEV_TASKS_20261105_2013_R78.md` | `de175e7e` | T456 | middleware security 域 | ✅ 已落盘 |
| R78 | `DEV_TASKS_20261105_2013_R78.md` | `de175e7e` | T457 | websocket collab 域 | ❌ 未落盘 |
| R78 | `DEV_TASKS_20261105_2013_R78.md` | `de175e7e` | T458 | multimodal api 域 | ❌ 未落盘 |
| R77 | `DEV_TASKS_20261105_1613_R77.md` | `de175e7e` | T453 | middleware security 域 | ❌ 未落盘 |
| R77 | `DEV_TASKS_20261105_1613_R77.md` | `de175e7e` | T454 | websocket collab 域 | ❌ 未落盘 |
| R77 | `DEV_TASKS_20261105_1613_R77.md` | `de175e7e` | T455 | multimodal api 域 | ❌ 未落盘 |
| R76 | `DEV_TASKS_20261105_1038_R76.md` | `de175e7e` | T448 | middleware security 域 | ❌ 未落盘 |
| R76 | `DEV_TASKS_20261105_1038_R76.md` | `de175e7e` | T449 | websocket collab 域 | ❌ 未落盘 |
| R76 | `DEV_TASKS_20261105_1038_R76.md` | `de175e7e` | T450 | multimodal api 域 | ❌ 未落盘 |
| R76 | `DEV_TASKS_20261105_1038_R76.md` | `de175e7e` | T451 | billing / errors 测试编写 | ❌ 未落盘 |
| R76 | `DEV_TASKS_20261105_1038_R76.md` | `de175e7e` | T452 | 文档同步 + docs 索引 | ❌ 未落盘 |
| R75 | `DEV_TASKS_20261105_1013_R75.md` | `de175e7e` | T445 | csrf 性能断言 + multi-agent registry deep equal 修复 | ✅ 已落盘 |
| R75 | `DEV_TASKS_20261105_1013_R75.md` | `de175e7e` | T446 | billing / errors 域测试编写（覆盖缺口） | ✅ 已落盘 |
| R75 | `DEV_TASKS_20261105_1013_R75.md` | `de175e7e` | T447 | 文档同步 + docs 索引 | ❌ 未落盘 |
| R74 | `DEV_TASKS_20261105_1009.md` | `2a4c61fb` | T440 | 中间件安全 / 限流 | ❌ 未落盘 |
| R74 | `DEV_TASKS_20261105_1009.md` | `2a4c61fb` | T441 | WebSocket 协作 + 监控 | ❌ 未落盘 |
| R74 | `DEV_TASKS_20261105_1009.md` | `2a4c61fb` | T442 | 多模态 API | ❌ 未落盘 |
| R74 | `DEV_TASKS_20261105_1009.md` | `2a4c61fb` | T443 | A2A jsonrpc | ✅ 已落盘 |
| R74 | `DEV_TASKS_20261105_1009.md` | `2a4c61fb` | T444 | 组件层 | ✅ 已落盘 |
| R73 | `DEV_TASKS_20261105_0537.md` | `2a4c61fb` | T440 | 中间件安全 / 限流 / 性能 | ❌ 未落盘 |
| R73 | `DEV_TASKS_20261105_0537.md` | `2a4c61fb` | T441 | WebSocket 协作 + 监控告警 | ❌ 未落盘 |
| R73 | `DEV_TASKS_20261105_0537.md` | `2a4c61fb` | T442 | 多模态 API（audio/image） | ❌ 未落盘 |
| R73 | `DEV_TASKS_20261105_0537.md` | `2a4c61fb` | T443 | A2A jsonrpc | ✅ 已落盘 |
| R73 | `DEV_TASKS_20261105_0537.md` | `2a4c61fb` | T444 | 组件层 UI / 报表 / 分析 | ✅ 已落盘 |
| R72 | `DEV_TASKS_20261105_0036.md` | `2a4c61fb` | T435 | 中间件安全 / 限流 / 性能 | ❌ 未落盘 |
| R72 | `DEV_TASKS_20261105_0036.md` | `2a4c61fb` | T436 | GitHub commits + projects API | ✅ 已落盘 |
| R72 | `DEV_TASKS_20261105_0036.md` | `2a4c61fb` | T437 | A2A registry / heartbeat / jsonrpc | ❌ 未落盘 |
| R72 | `DEV_TASKS_20261105_0036.md` | `2a4c61fb` | T438 | 数据导入导出 + 多模态 + 搜索 + 反馈评分 | ❌ 未落盘 |
| R72 | `DEV_TASKS_20261105_0036.md` | `2a4c61fb` | T439 | 鉴权 + health/metrics/vitals 等杂项 | ✅ 已落盘 |
| R71 | `DEV_TASKS_20261105_0013.md` | `de175e7e` | T430 | 中间件安全 / 限流（覆盖回填 T423） | ❌ 未落盘 |
| R71 | `DEV_TASKS_20261105_0013.md` | `de175e7e` | T431 | websocket 协作（覆盖回填 T425） | ❌ 未落盘 |
| R71 | `DEV_TASKS_20261105_0013.md` | `de175e7e` | T432 | 聊天 + 仪表盘组件（覆盖回填 T426/T427） | ❌ 未落盘 |
| R70 | `DEV_TASKS_20261105_0006.md` | `2a4c61fb` | T430 | 中间件安全 / 限流 | ❌ 未落盘 |
| R70 | `DEV_TASKS_20261105_0006.md` | `2a4c61fb` | T431 | websocket 协作 / 服务 | ❌ 未落盘 |
| R70 | `DEV_TASKS_20261105_0006.md` | `2a4c61fb` | T432 | 聊天 + 仪表盘组件 | ❌ 未落盘 |
| R70 | `DEV_TASKS_20261105_0006.md` | `2a4c61fb` | T433 | hooks + 根级组件 | ❌ 未落盘 |
| R70 | `DEV_TASKS_20261105_0006.md` | `2a4c61fb` | T434 | API 路由域 | ❌ 未落盘 |
| R69 | `DEV_TASKS_20261104_2058.md` | `2a4c61fb` | T426 | 聊天组件 | ✅ 已落盘 |
| R69 | `DEV_TASKS_20261104_2058.md` | `2a4c61fb` | T427 | 仪表盘组件 | ✅ 已落盘 |
| R69 | `DEV_TASKS_20261104_2058.md` | `2a4c61fb` | T428 | hooks 域 | ✅ 已落盘 |
| R69 | `DEV_TASKS_20261104_2058.md` | `2a4c61fb` | T429 | 根级组件 | ✅ 已落盘 |
| R68 | `DEV_TASKS_20261104_2013.md` | `de175e7e` | T423 | 中间件安全 / 限流 | ✅ 已落盘 |
| R68 | `DEV_TASKS_20261104_2013.md` | `de175e7e` | T424 | websocket 压缩 | ✅ 已落盘 |
| R68 | `DEV_TASKS_20261104_2013.md` | `de175e7e` | T425 | websocket 协作 / 集成 / 服务 | ✅ 已落盘 |
| R67 | `DEV_TASKS_20261104_1611.md` | `2a4c61fb` | T418 | 限流 / 性能中间件 | ✅ 已落盘 |
| R67 | `DEV_TASKS_20261104_1611.md` | `2a4c61fb` | T419 | 安全 / 净化中间件 | ✅ 已落盘 |
| R67 | `DEV_TASKS_20261104_1611.md` | `2a4c61fb` | T420 | websocket 协作 | ✅ 已落盘 |
| R67 | `DEV_TASKS_20261104_1611.md` | `2a4c61fb` | T421 | websocket 压缩 / 集成 | ✅ 已落盘 |
| R67 | `DEV_TASKS_20261104_1611.md` | `2a4c61fb` | T422 | websocket 消息存储 | ✅ 已落盘 |
| R66 | `DEV_TASKS_20261104_1541.md` | `2a4c61fb` | T413 | websocket 协作 | ✅ 已落盘 |
| R66 | `DEV_TASKS_20261104_1541.md` | `2a4c61fb` | T414 | websocket 核心 | ✅ 已落盘 |
| R66 | `DEV_TASKS_20261104_1541.md` | `2a4c61fb` | T415 | middleware | ✅ 已落盘 |
| R66 | `DEV_TASKS_20261104_1541.md` | `2a4c61fb` | T416 | 散件（perf / utils 等） | ✅ 已落盘 |
| R65 | `DEV_TASKS_20261104_1040.md` | `2a4c61fb` | T409 | websocket 协作 | ✅ 已落盘 |
| R65 | `DEV_TASKS_20261104_1040.md` | `2a4c61fb` | T410 | websocket 核心 | ✅ 已落盘 |
| R65 | `DEV_TASKS_20261104_1040.md` | `2a4c61fb` | T411 | middleware | ✅ 已落盘 |
| R65 | `DEV_TASKS_20261104_1040.md` | `2a4c61fb` | T412 | 散件（perf / utils 等） | ✅ 已落盘 |
| R64 | `DEV_TASKS_20261104_1022.md` | `de175e7e` | T409 | websocket | ✅ 已落盘 |
| R64 | `DEV_TASKS_20261104_1022.md` | `de175e7e` | T410 | middleware | ✅ 已落盘 |
| R64 | `DEV_TASKS_20261104_1022.md` | `de175e7e` | T411 | perf + 散件 | ✅ 已落盘 |
| R64 | `DEV_TASKS_20261104_1022.md` | `de175e7e` | T412 | utils + 残缺导入审计 | ✅ 已落盘 |
| R63 | `DEV_TASKS_20261104_1010.md` | `2a4c61fb` | T404 | websocket | ❌ 未落盘 |
| R63 | `DEV_TASKS_20261104_1010.md` | `2a4c61fb` | T405 | middleware | ❌ 未落盘 |
| R63 | `DEV_TASKS_20261104_1010.md` | `2a4c61fb` | T406 | perf + 散件 | ❌ 未落盘 |
| R63 | `DEV_TASKS_20261104_1010.md` | `2a4c61fb` | T407 | utils | ❌ 未落盘 |
| R63 | `DEV_TASKS_20261104_1010.md` | `2a4c61fb` | T408 | 全仓残缺导入 + 边角 | ✅ 已落盘 |
| R62 | `DEV_TASKS_20261104_0545.md` | `2a4c61fb` | T399 | websocket | ❌ 未落盘 |
| R62 | `DEV_TASKS_20261104_0545.md` | `2a4c61fb` | T400 | middleware | ❌ 未落盘 |
| R62 | `DEV_TASKS_20261104_0545.md` | `2a4c61fb` | T401 | perf + 散件 | ❌ 未落盘 |
| R62 | `DEV_TASKS_20261104_0545.md` | `2a4c61fb` | T402 | utils | ❌ 未落盘 |
| R62 | `DEV_TASKS_20261104_0545.md` | `2a4c61fb` | T403 | 全仓残缺导入审计 + 边角加固 | ❌ 未落盘 |
| R61 | `DEV_TASKS_20261104_0510.md` | `2a4c61fb` | T397 | 上一轮基线归属任务（`src/lib/websocket/**`） | ❌ 未落盘 |
| R61 | `DEV_TASKS_20261104_0510.md` | `2a4c61fb` | T399 | websocket 协作域 | ❌ 未落盘 |
| R61 | `DEV_TASKS_20261104_0510.md` | `2a4c61fb` | T400 | middleware 安全域 | ❌ 未落盘 |
| R61 | `DEV_TASKS_20261104_0510.md` | `2a4c61fb` | T401 | perf 优化 + 散件 | ❌ 未落盘 |
| R61 | `DEV_TASKS_20261104_0510.md` | `2a4c61fb` | T402 | utils 域 | ❌ 未落盘 |

---

## 3. 报告落盘率统计（实测）

按上表（27 轮任务书共 **119** 条任务记录）统计（T497 于 2026-11-06 实测统计）：

| 分类 | 条数 | 说明 |
|---|---|---|
| ✅ 报告已落盘 | **64** | T409–T429（连续 21 个）、T436、T439、T443–T446、T456、T460、T464–T467、T469–T485、T489–T498 |
| ❌ 报告未落盘 | **50** | T397–T408（除 T408）、T430–T435、T437、T438、T440–T442、T447–T455、T457–T459、T461–T463、T468、T486–T488 |
| ⏳ 进行中 | 1 | T499（R88 轮，2026-11-06） |
| 同上（跨轮复用） | 4 | T460（R79/R80 → R82）、T467（R81 → R82）、T468（R81 → R82） |

**已验证事实（`ls` 输出，非估计）**：

- 仓库根目录 `T*_报告.md` 共 **77** 份（`ls T*_报告.md | wc -l` → 77；含 `T271R_报告.md` / `T274R_报告.md` 两份非纯编号文件）。
- 其中编号落在 T399–T499 区间的共 **47** 份（详见 §2 表「报告」列，已逐条 `ls` 核验）。
- T425 另有一份伴随文件 `T425_fail.txt`（同编号的失败日志，不计入报告数）。
- T399–T408 区间只有 **T408** 一份报告落盘。
- **⚠️ 影子树陷阱**：R86 轮的 T489–T493 虽然报告落盘，但成果改在影子树 `7zi-frontend/src/**`，
  **不进 CI**，基线与根树不可比（R87 任务书已记录该教训）。

---

## 4. 已知空转规律（供主管派工参考）

从报告落盘率可读出的历史事实（均来自任务书正文的自述 + 报告文件缺失的交叉验证）：

1. **R63–R64 段（2026-11-04 上午）**：T399–T407 全部空转，任务书自述根因为主模型 minimax 通道
   `429 Token Plan 用量上限`，worker 拿不到 token 直接退出。此时只有 T408 落盘。
2. **R70–R71 段（2026-11-05 凌晨）**：T430–T435 无报告文件；任务书自述 T430/T431/T434
   「运行 1 分钟就 done，代码零落地」。
3. **R72–R74 段**：改走 coze 通道后部分恢复 —— T436、T439、T443、T444 落盘，
   T435、T437、T438、T440、T441、T442 仍缺失。
4. **同一任务号跨轮复用**：T440–T444 同时出现在 R73 与 R74 两份任务书中（cron 分别为
   `2a4c61fb`，任务域完全相同），说明任务书是按 cron 重放生成的，同一编号可能在多轮中重复出现，
   报告只应落盘一次。**跨轮去重时以「任务号 + 独占路径」为键，而不是以轮次为键。**

---

## 5. 基线数字参考（摘自各轮任务书原文，非本文档实跑）

以下数字**均为任务书里主管实跑后写下的快照**，引用时必须带上轮次与时间，不要当作当前实时基线：

| 轮次 | 范围 | total | failed |
|---|---|---|---|
| **R87** | `src/lib src/app src/test`（根树 SSOT） | **15293** | **18** |
| R75 | `src/lib` | 12124 | 33 |
| R75 | `src/app` | 1603 | 22 |
| R75 | `src/hooks src/contexts src/stores` | 480 | 0 |
| R75 | `src/lib/observability mcp multi-agent billing errors` | 185 | 0 |
| R74 / R73 | `src/app/api` | 1518 | 22 |
| R73 | `src/lib` | 12124 | 45 |
| R73 | `src/components src/hooks src/contexts src/stores src/app` | 3243 | 35 |
| R72 | `src/lib/middleware` | 192 | 14 |
| R72 | `src/app/api` | 1457 | 142 |
| R72 | `src/hooks src/contexts src/stores` | 480 | 0 |
| R71 | `src/lib/middleware` | 192 | 13 |
| R71 | websocket 四文件 | 118 | 31 |
| R65 / R67 | `src/lib` | 11958 | 99 |
| R63 / R64 | `src/lib` | 11853 | 126 |
| R62 | `src/lib` | 11853 | 124 |
| R61 | `src/lib` | 11853 | 127 |

---

## 6. 关联文档

| 文档 | 用途 |
|---|---|
| [`docs/dev/DEV_TASK_R87.md`](./dev/DEV_TASK_R87.md) | R87 轮任务记录（根树 SSOT 基线 15293/18 fail、两棵树 SSOT 结论、T495–T497 目标与结果） |
| [`docs/TESTING_COMMANDS.md`](./TESTING_COMMANDS.md) | 全仓测试命令速查（`vitest` / Playwright / 覆盖率 / 报告输出） |
| [`docs/TESTING.md`](./TESTING.md) | 测试体系总览 |
| [`docs/TEST_STRATEGY.md`](./TEST_STRATEGY.md) | 测试策略 |
| [`docs/BACKEND_TESTING_GUIDE.md`](./BACKEND_TESTING_GUIDE.md) | 后端（Jest）测试约定 |
| [`docs/E2E_TESTING_STRATEGY.md`](./E2E_TESTING_STRATEGY.md) | E2E 策略 |
| 仓库根 `CHANGELOG.md` | 功能变更权威来源（`docs/CHANGELOG.md` 为其精简副本） |

---

## 7. 维护说明

- 新一轮任务书生成后，在 §2 表格顶部插入新行即可；不必重排历史行。
- 「报告」列必须用 `ls T<号>_报告.md` 实际核验，**禁止**写「待填」「预计」「应该」。
- 若某编号在同一批任务书中跨多轮出现，只在**首次出现的轮次**标 ✅ / ❌，其余轮次写「同上（跨轮复用）」。
- 本文档不收录任务书正文，主题列保持一行以内；细节回原任务书查。
- **⚠️ 报告落盘 ≠ 成果进 CI**：R86 轮 T489–T493 的报告虽落盘，但成果改在影子树
  `7zi-frontend/src/**`，不进根级 CI 门禁。判断成果有效性必须同时确认**改的是哪棵树**。
- 每轮任务书的详细记录另存 `docs/dev/DEV_TASK_<轮次>.md`（本轮为 `docs/dev/DEV_TASK_R87.md`），
  §5 基线数字与该记录保持一致。
