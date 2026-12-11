# T654 MCP 与快捷键反馈覆盖补齐 — 报告

- 任务：T654-mcp-keyboard-feedback-coverage
- 独占路径：`src/lib/mcp/**`、`src/lib/keyboard-shortcuts/**`、`src/lib/feedback/**`
- 工作目录：/root/.openclaw/workspace（根树 SSOT）
- 门禁口径：根树 `vitest.config.ts`
- 开始时间：2026-12-09 15:36 GMT+8；完成约 16:00（45 分钟盒内）
- 基线 JSON：/tmp/t654-base.json（域内实跑 235/235/0，60 suites）
- 最终 JSON：/tmp/t654-final3.json（域内实跑 302/302/0，76 suites）

## 结果摘要

| 项 | 数字 |
|---|---|
| 基线（实跑）| total 235 / pass 235 / fail 0（60 文件套件口径 suites）|
| 新增用例（实跑增量）| **67 条**（235 → 302，恰为 4 个新文件之和）|
| 最终域内实跑 | **total 302 / pass 302 / fail 0**（76 suites，EXIT=0）|
| 改动实现文件 | 6 个（见下「缺陷与根因」）|
| 新增测试文件 | 4 个（见下「用例清单」），既有测试文件零改动 |

## 用例清单（4 个新文件，67 条）

### 1. `src/lib/mcp/__tests__/t654-mcp-coverage.test.ts` — 19 条（实跑数字）

`describe` 结构：server.handleRequest 契约（9）/ http-transport Origin 与会话（4）/ resources list 过滤（3）/ prompts 与 tools 小面（3）；router 矩阵与错误码见下。

| # | 用例 | 类型 |
|---|---|---|
| 1 | id=0 被保真（此前 `id \|\| null` 吞 0） | 回归（缺陷 A） |
| 2 | string id 原样回显 | 契约 |
| 3 | tools/call 缺必填参数 → -32602 Invalid params，handler 不被调用 | 回归（缺陷 B） |
| 4 | tools/call 参数类型错误 → -32602 且指明字段 | 回归（缺陷 B） |
| 5 | tools/call 合法参数仍直达 handler 并回显 result | 契约 |
| 6 | 内置工具 read_file 缺 path → -32602（不再崩 fs 变 -32603） | 回归（缺陷 B） |
| 7 | tools/list 对自定义工具暴露 name/description | 契约 |
| 8 | 未知 jsonrpc 版本且 id=0：错误回执仍保真 id（-32600） | 回归（缺陷 A） |
| 9 | getMcpServer 单例身份稳定，mcpServer 与之同体 | 契约 |
| 10 | 拒绝 localhost.evil.com 前缀绕过 | 回归（缺陷 C） |
| 11 | 合法 localhost 变体仍放行（端口/路径/https/127.0.0.1） | 契约 |
| 12 | MCPSessionManager.createSession 返回唯一 id 且可查/删 | 契约 |
| 13 | parseMessage 对非对象 JSON 返回 null 而非抛错 | 错误返回 |
| 14 | list({uris}) 只返回命中 uri | 契约 |
| 15 | list({types}) 过滤不匹配类型返回空 | 契约 |
| 16 | list({tags}) 按标签过滤 | 契约 |
| 17 | MCPPromptsManager 对未知模板 compile 抛错 | 错误返回 |
| 18 | ToolRegistry.getByCategory 未知分类返回空数组 | 契约 |
| 19 | ToolRegistry.unregister 幂等：重复注销返回 false | 契约 |

### 2. `src/lib/keyboard-shortcuts/t654-keyboard-shortcuts.test.ts` — 20 条

`describe` 结构：ctrl/meta 主修饰键分组（5）/ 修饰键严格匹配与冲突（5）/ 批量启停与上下文（5）/ 配置层（5）。

| # | 用例 | 类型 |
|---|---|---|
| 1 | ctrl+meta 快捷键可由 Ctrl 单独触发 | 回归（缺陷 D） |
| 2 | ctrl+meta 快捷键可由 Cmd 单独触发 | 回归（缺陷 D） |
| 3 | 无修饰键时 ctrl 快捷键不触发 | 回归（缺陷 D） |
| 4 | 仅 meta 快捷键 Cmd/Ctrl 均可触发（主修饰键组） | 一致性（缺陷 D） |
| 5 | 普通按键按 Ctrl 时不触发 | 修饰键 |
| 6 | alt 要求不满足时不触发，满足后触发 | 修饰键 |
| 7 | shift mismatch：Shift+A 不触发无 shift 的小写键 | 修饰键 |
| 8 | 同键不同上下文互不覆盖 | 冲突 |
| 9 | 同 context 同键同修饰，先注册者胜出不双发 | 冲突 |
| 10 | 禁用后不触发、启用后恢复 | 生命周期 |
| 11 | disableAll 后全部默认快捷键 disabled | 批量 |
| 12 | enableAll 恢复全部默认快捷键（不死循环） | 批量 |
| 13 | setContext 相同上下文不重复通知 | 上下文 |
| 14 | Escape 在 INPUT 内仍触发、普通键忽略 | 输入隔离 |
| 15 | target 为 null（程序化派发）不抛 TypeError | 健壮性 |
| 16 | MODIFIER_KEYS 平台标签齐全 | 配置 |
| 17 | getShortcutDisplayText 组合修饰键顺序稳定 | 显示 |
| 18 | DEFAULT_SHORTCUTS id 全局唯一 | 冲突检测 |
| 19 | DEFAULT_SHORTCUTS 每条结构合法 | 配置 |
| 20 | importConfig 注册并切换上下文 | 配置 |

### 3. `src/lib/feedback/__tests__/t654-feedback-coverage.test.ts` — 22 条

`describe` 结构：helpers.parseDbTimestamp（5）/ extractCount·firstRow（6）/ notifications 计数与写入（11）。

| # | 用例 | 类型 |
|---|---|---|
| 1 | 带 +08:00 偏移按偏移解析（修复回归） | 回归（缺陷 E） |
| 2 | Z 后缀 ISO 按 UTC 解析 | 时间戳 |
| 3 | SQLite 格式按 UTC 解析 | 时间戳 |
| 4 | null/undefined/空串/垃圾值 → NaN 不抛 | 健壮性 |
| 5 | toSqliteUtcTimestamp 输出格式 | 格式化 |
| 6–11 | extractCount 空/对象形状/字符串数字 + firstRow 空集/首行 | 健壮性（缺陷 F） |
| 12–14 | getUnreadFeedbackNotificationCount 空集→0、对象形状、数组形状 | 回归（缺陷 F） |
| 15 | create 时按 SQLite UTC 格式写 created_at | 回归（缺陷 G） |
| 16 | create 时 db 抛错吞错不外抛 | 错误返回 |
| 17 | markAsRead 逐条 UPDATE + SQLite 时间格式 | 契约 |
| 18 | 空 ids 不执行任何 UPDATE | 边界 |
| 19 | markAll 按 recipient UPDATE | 契约 |
| 20 | getUnread 无关联反馈时 feedback=undefined | 映射 |
| 21 | notifyHighPriority 仅 high/urgent 触发 FLAGGED | 契约 |
| 22 | notifyFeedbackResolved 无 email 不发邮件不抛 | 契约 |

### 4. `src/lib/feedback/t654-storage.test.ts` — 6 条

| # | 用例 | 类型 |
|---|---|---|
| 1–2 | 允许/拒绝的 MIME（大小写、空串、php） | 校验 |
| 3 | 大小边界：0/上限通过，负数/NaN/超限拒绝 | 校验（缺陷 H） |
| 4 | getUploadConfig 返回 10MB 与允许清单 | 配置 |
| 5 | 按 MIME 而非用户文件名决定扩展名（x.html 不落 html） | 回归（缺陷 I） |
| 6 | uploadFile 拒绝非图片 MIME | 错误返回 |

## 最终实跑

```
npx vitest run src/lib/mcp src/lib/keyboard-shortcuts src/lib/feedback \
  --reporter=json --outputFile=/tmp/t654-final3.json
EXIT=0  total 302 / pass 302 / fail 0（76 suites）
基线 235 → 302，增量恰 67 = 4 个新文件用例数之和（19+20+22+6）
```

## 缺陷与根因（修复 6 个实现文件，均在独占域内；既有测试零改动）

### A. MCP `handleRequest`：`id || null` 吞 id=0 — `src/lib/mcp/server.ts`
JSON-RPC id 可为 0（及空串）；`request.id || null` 把合法 0 回执成 null。
改为 `request.id ?? null`。回归用例 #1、#8。

### B. MCP `tools/call` 从不校验参数 — `src/lib/mcp/server.ts`
`tool.handler(args)` 直传 args，声明的 `inputSchema`（zod）从未执行：
缺参/错型静默进 handler，表现为误导性的 -32603。新增 `safeParse` 校验，
失败返回 **-32602 Invalid params** 并指明字段路径，handler 不执行。
回归用例 #3、#4、#6。

### C. MCP Origin 前缀绕过 — `src/lib/mcp/http-transport.ts`
`origin.startsWith('http://localhost')` 同样放行 `http://localhost.evil.com`。
改为 `new URL(origin).hostname` 精确匹配 `localhost/127.0.0.1/::1`。
回归用例 #10（合法变体 #11 继续绿）。

### D. 快捷键 ctrl+meta 需双键同按 — `src/lib/keyboard-shortcuts/shortcut-manager.ts`
默认命令面板/编辑器快捷键声明 `ctrl:true, meta:true`（意图：Win=Ctrl、Mac=Cmd），
但 `matchesShortcut` 用「ctrl 或 meta」匹配后又追加「ctrl 必按且 meta 必按」，
导致 Ctrl+K 与 Cmd+K **两边都永不触发**。改为单一「主修饰键组」语义：
任一声明即由 Ctrl 或 Cmd 任一满足。回归用例 #1–#4。

### E. `parseDbTimestamp` 丢弃时区偏移 — `src/lib/feedback/helpers.ts`
zone 检测对象是重组后的 isoLike（偏移早已丢失），恒判「无 zone」→
`+08:00` 被当 UTC 解析，差 8 小时。改为对原始字符串检测并原样 `Date.parse`。
回归用例 feedback #1。

### F. 反馈未读计数在空集崩溃 — `src/lib/feedback/notifications.ts` + `helpers.ts`
`getUnreadFeedbackNotificationCount` 用 `rows[0].count`，空结果抛 TypeError
（正是 helpers.ts 文档记录的同类坑，anti-spam 已修但此处漏修）。
改用共享 `extractCount`；同时让 helpers.extractCount 兼容对象形状 `{count:N}`，
与 anti-spam 本地实现行为对齐（防假库/真库形状漂移）。
回归用例 feedback #6–#14。

### G. 通知写入 ISO 时间戳与表默认格式不一致 — `src/lib/feedback/notifications.ts`
schema 默认 `datetime('now')`（空格分隔 UTC），而 create/markAsRead 写入
`toISOString()`（T 分隔），与 helpers 文档所述窗口比较/排序坑同源。
三处写入统一改用既有但从未被调用的 `toSqliteUtcTimestamp()`。
回归用例 feedback #15、#17。

### H+I. 上传大小校验与扩展名信任 — `src/lib/feedback/storage.ts`
- `isAllowedFileSize` 接受负数与 NaN → 加 `Number.isFinite && >=0`。
- 存储扩展名取自用户文件名（`path.extname(file.name)`）：`x.html` 以
  image/png 类型上传会落到 `/uploads/feedback/<uuid>.html` 并以 HTML 提供
  （存储型 XSS）。改为按校验通过的 MIME 白名单映射扩展名。
回归用例 storage #3、#5。

## 反向验证（逐项：改坏 → 新用例变红 → 恢复备份 → 全量复跑绿）

| 验证项 | 改坏操作 | 结果（实跑）|
|---|---|---|
| D 键盘主修饰键 | 恢复「双键同按」语义 | 20 条中 **4 红**：#1 Ctrl 触发、#2 Cmd 触发、#3 无修饰不触发、#5 普通键 Ctrl 不触发 |
| A+B MCP server | 恢复 `id \|\| null` + 移除参数校验 | 19 条中 **5 红**：id=0 保真、-32602×3、id=0 错误回执 |
| C Origin | 恢复 `startsWith` 前缀匹配 | 19 条中 **1 红**：localhost.evil.com 绕过 |
| E 时间戳偏移 | 恢复对 isoLike 检测 zone | 22 条中 **1 红**：+08:00 偏移解析 |
| F 计数空集 | 恢复 `rows[0].count` 裸读 | 22 条中 **2 红**：空集返回 0、对象形状兼容 |
| H+I 存储 | 恢复文件名扩展名 | 6 条中 **1 红**：按 MIME 决定扩展名 |

恢复后复跑：域内 **302/302/0，EXIT=0**（/tmp/t654-final3.json）。

## 过程中核对的「不是我的改动」（防误判）

- `src/lib/mcp/auth.ts`、`prompts.ts`、`registry.ts`、`streaming.ts` 存在未提交 diff，
  属并行在制品（示例：registry.ts import() 缺 handler 时跳过别名，与本任务无关）。
  我未修改、未还原这些文件。
- 基线实跑（/tmp/t654-base.json）时套件已含他人新测试文件
  （auth.test.ts、tools.test.ts、mcp-registry-coverage.test.ts、mcp-server-coverage.test.ts；
  git 状态为未跟踪），302 − 235 = 67 与我新增 4 文件用例数严格相等，
  证明无他人增量混入我的计数。

## 遗留项 / 技术债（不在本任务修复，仅记录）

1. **MCP resources list 的 pattern 过滤仍疑似失效**：`list({pattern})` 用 glob 得到的
   文件系统路径与资源 `uri`（`file://…`）比对，命中率存疑。本轮仅用 uris/types/tags
   三条契约用例固化现有行为，未改 pattern 路径，建议后续单独核查。
2. **`createFeedbackNotification` 仍用硬编码 `admin` 接收者**（既有占位实现），
   非本轮范围。
3. **anti-spam 本地 extractCount 与 helpers 版重复实现**：本轮已让 helpers 版兼容
   两种形状，后续可让 anti-spam 直接导入 helpers 版收敛为单点（需改既有测试文件策略，故未动）。
4. **键盘同键不同 context 的全局胜出顺序**：`getActiveShortcuts` 返回 global 在前，
   同键同修饰时 global 先命中；现有默认表无此冲突，提高优先级属产品决策，未动
   （新文件用例 #9 已固化当前「不双发」行为）。
5. **`initializeDefaultTools` 非幂等**：在同一进程重复调用会因 ToolRegistry
   「已注册」抛错。既有测试用 fresh-module 隔离规避；真实调用方（cli.ts 单次调用）
   不受影响。建议后续加幂等守卫 + 用例，本轮时间盒内未做以守范围。
6. **storage 的 `deleteFile`** 仅按 basename 限定目录，仍可删除上传目录内任意文件；
   扩展名已修复后可达性下降，建议后续校验 uuid 命名模式。

## 变更文件清单

实现（6，均在独占域内）：
- `src/lib/mcp/server.ts`（A、B）
- `src/lib/mcp/http-transport.ts`（C）
- `src/lib/keyboard-shortcuts/shortcut-manager.ts`（D）
- `src/lib/feedback/helpers.ts`（E、F）
- `src/lib/feedback/notifications.ts`（F、G）
- `src/lib/feedback/storage.ts`（H、I）

测试（4 个新文件，既有测试零改动）：
- `src/lib/mcp/__tests__/t654-mcp-coverage.test.ts`
- `src/lib/keyboard-shortcuts/t654-keyboard-shortcuts.test.ts`
- `src/lib/feedback/__tests__/t654-feedback-coverage.test.ts`
- `src/lib/feedback/t654-storage.test.ts`

本报告：`T654_MCP与快捷键反馈覆盖补齐_报告.md`
