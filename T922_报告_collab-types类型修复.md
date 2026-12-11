# T922 报告 — collab-types.ts 类型根因修复

- 任务编号：T922
- 执行角色：开发子代理（R175）
- 时间：2026-12-12 05:36 ~ 06:05 (Asia/Shanghai)
- 仓库：`/root/.openclaw/workspace`（分支 `main`）
- 范围声明：**仅处理 `src/lib/websocket/collab-types.ts` 的 7 处 `@ts-expect-error`**，其余同目录 expect-error 仅诊断、不改动。

---

## 一、根因诊断

### 1.1 真实报错

删除 7 处 `@ts-expect-error` 后，TypeScript 抛出 **TS2484**：

```
error TS2484: Export declaration conflicts with exported declaration of 'CollaborationSession'.
```

对 7 个类型逐一验证，全部一致。

### 1.2 7 个类型的真实定义位置 —— 就在本文件内部

grep 全仓确认（`export interface|type X`）：

| 类型 | 真实定义位置 | 行号（修复前） |
|---|---|---|
| `CollaborationSession` | `src/lib/websocket/collab-types.ts` | 21 |
| `CollaborationParticipant` | `src/lib/websocket/collab-types.ts` | 34 |
| `EditLock` | `src/lib/websocket/collab-types.ts` | 54 |
| `CollaborationEventType` | `src/lib/websocket/collab-types.ts` | 69 |
| `CollaborationEvent` | `src/lib/websocket/collab-types.ts` | 85 |
| `CollaborationConfig` | `src/lib/websocket/collab-types.ts` | 101 |
| `CollaborationStats` | `src/lib/websocket/collab-types.ts` | 115 |

补充核查：
- `src/lib/collab/` 与 `src/lib/collaboration/` 下**不存在**这 7 个类型的同名定义（`src/lib/collaboration/manager.ts` 里的 `Operation` / `DocumentState` / `Cursor` / `Presence` 是另一套独立类型，与本文件无关）。
- `src/lib/websocket/useCollaboration.ts:128` 有一份**同名但不同定义**的 `CollaborationConfig`（React hook 版），与本文件无 import 关系，仅在 `src/lib/websocket/index.ts` 汇流时形成重名 —— 详见 §四。

### 1.3 根因 = 情况 (c)：同文件内重复声明 / 自导出

原文件末尾有一段"Re-export"块：

```ts
export type {
// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
  CollaborationSession,
// ...（共 7 项，每项挂一条 @ts-expect-error）
  CollaborationStats,
}
```

这 7 个名字**在本文件上半部分已经用 `export interface` / `export type` 声明并导出了**。TypeScript 的规则是：同一模块内，一个导出名不能既由声明语句导出、又由 `export { X }` 再导出一次 —— 于是报 TS2484。

**排除的另外两种假设：**
- **(a) 循环依赖：不成立。** `collab-types.ts` 只 `import type` 了 `./crdt-sync` 和 `./types`；反向依赖它的 4 个文件（`collaboration-manager.ts` / `collab-session.ts` / `collab-lock.ts` / `collab-doc-sync.ts`）全部使用 `import type`，且这些 import 本身不会造成导出名冲突。循环依赖在这里根本不是报错来源。
- **(b) 类型未导出：不成立。** 7 个类型全部带 `export` 关键字，且正是这个 `export` 与末尾的 re-export 撞车。

### 1.4 这 7 条注释为什么"藏"的是真错误

注意历史演进：这些注释写的是 *"legacy type issue migrated from file-level @ts-nocheck"* —— 早期该文件整体挂了 `@ts-nocheck`，类型错误被整体豁免。后来 `@ts-nocheck` 被移除、文件恢复类型检查，但 7 处真实错误随之暴露，**为了让 `tsc` 继续绿，就用 `@ts-expect-error` 逐条压掉**。这是典型的"用注释藏错误"：类型检查看着通过，实际上一旦有人移除注释或调整声明顺序，立刻爆 TS2484。

---

## 二、改动文件与逐行说明

### 唯一改动文件：`src/lib/websocket/collab-types.ts`

改动范围：**文件末尾第 123–141 行**，用一段解释性注释替换掉整个 "Re-export" 自导出块。文件前 122 行（所有类型声明）**一行未动**。

```diff
  // ============================================================================
-// Re-export
+// Notes
  // ============================================================================
- 
-export type {
-// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
-  CollaborationSession,
-// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
-  CollaborationParticipant,
-// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
-  EditLock,
-// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
-  CollaborationEvent,
-// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
-  CollaborationEventType,
-// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
-  CollaborationConfig,
-// @ts-expect-error - legacy type issue migrated from file-level @ts-nocheck
-  CollaborationStats,
-}
+//
+// 本文件此前在末尾有一段 `export type { ... }` 自导出列表，把上面已经用
+// `export interface` / `export type` 声明过的 7 个类型又导出了一遍。
+// TypeScript 会把这种写法判定为 TS2484
+// ("Export declaration conflicts with exported declaration of 'X'"),
+// 于是历史代码用 7 处 @ts-expect-error 把错误压掉 —— 这属于"用注释藏错误"。
+//
+// 根因：自导出块与本文件的声明重复（并非循环依赖，也不是类型未导出）。
+// 修复：删除该自导出块。本文件顶部的 `export interface` / `export type`
+// 已经让这 7 个类型成为本模块的公开 API，外部引用
+// (`import type { CollaborationSession } from './collab-types'`) 语义完全不变。
```

**为什么删除整块而不是只删 7 条注释？**
只删注释会直接触发 TS2484，类型检查立刻红。必须连同产生冲突的自导出语句一起移除。

**为什么不需要 `import type` 断环 / 抽独立 types 文件？**
因为根因是 §1.3 的情况 (c)（同文件自导出重复），**不存在循环依赖**。走"抽文件"或"type-only import"路线属于过度设计，会牵动 4 个下游 import + `index.ts` 汇流，违反"最小改动"约束。直接删除冗余自导出块是**零风险**解法：外部 4 个文件（`collaboration-manager.ts` / `collab-session.ts` / `collab-lock.ts` / `collab-doc-sync.ts`）以及 `src/lib/websocket/index.ts:127-136` 的 `export type { ... } from './collab-types'` 引用的都是**模块的公开导出名**，这些名字由文件上方的 `export interface` 提供，**语义完全不变**。

**未改动任何其他文件** —— 诊断期间为获取真实报错曾临时剥离 expect-error 做实验，实验结束后已逐个还原（`git diff` 验证干净）。

---

## 三、验证结果

### 3.1 类型检查

```
$ npx tsc --noEmit --incremental false
EXIT=0
（无任何输出）
```

- 修复前基线：同样 EXIT=0（因为错误被注释压住）—— 说明**这条命令本身在修复前后都是绿的，差别在于修复后是"真的绿"**：临时剥离注释后跑 tsc 会立刻得到 TS2484 × 7，修复后剥离注释已无残留。
- 修复后再次临时剥离本文件已无 expect-error（0 条），tsc 仍 EXIT=0。

### 3.2 单元测试

```
$ npx vitest run src/lib/websocket/
Test Files  3 failed | 23 passed (26)
     Tests  30 failed | 885 passed (915)
```

**这 30 个失败是修复前就存在的，与本次改动无关。** 已用 A/B 对照实验严格证明：

| 运行 | 文件状态 | 结果 |
|---|---|---|
| A | 原始文件（含 7 条 expect-error） | 3 failed / 23 passed 文件；30 failed / 885 passed 用例 |
| B | 修复后文件 | 3 failed / 23 passed 文件；30 failed / 885 passed 用例 |
| A'（仅跑 3 个失败文件） | 原始文件 | 29 failed / 67 passed |
| B'（仅跑 3 个失败文件） | 修复后文件 | 29 failed / 67 passed |

**A/B 数字完全一致 ⇒ 本次改动零测试影响。**

失败根因（均与类型修复无关）：
1. `__tests__/collaboration.test.ts`（18 失败）— `vi.mock('../lib/collaboration/manager')` 的 mock 工厂没返回 `applyOperationToContent`，Vitest 4 报 `No "applyOperationToContent" export is defined on the mock`。（该导出在 `src/lib/collaboration/manager.ts:358` 真实存在，是**测试 mock 过期**。）
2. `__tests__/integration.test.ts`（11 失败）— Socket.IO 测试服务器 `EADDRINUSE :::45000` 端口冲突。
3. `__tests__/message-store.e2e.test.ts`（1 失败）— offset/limit 历史查询断言，与协作类型无关。

---

## 四、遗留 @ts-expect-error 清单（共 26 处，本次未动）

> 任务书要求列出"compression/incremental-update.ts（5 处）与 server.ts（4 处）"。实际全目录扫描后**真实总数是 26 处**，分布在 9 个文件（比任务书预估多 15 处）。以下每一条的**真实底层错误都已诊断出来**（方法是：临时删除该文件的 expect-error → 跑 tsc → 记录报错 → 原样还原）。

### 4.1 `src/lib/websocket/compression/incremental-update.ts` — 5 处

| 行 | 真实错误 |
|---|---|
| 463 | TS2345: `DiffOperation<unknown>[]` 不能赋给 `DiffOperation<T>[]`（泛型未向下推断） |
| 496 | TS2345: 同上 |
| 526 | TS2322: `undefined` 不能赋给 `T`（默认值与泛型约束冲突） |
| 569 | TS2322: `unknown` 不能赋给 `T` |
| 732 | **TS2304: Cannot find name 'logger'** —— 文件里用了 `logger` 但没 import |

### 4.2 `src/lib/websocket/server.ts` — 4 处（均为同一类）

| 行 | 真实错误 |
|---|---|
| 129 | TS2345: `MessageStore` 不能赋给 `MessageStoreInterface` |
| 131 | TS2345: `PermissionManager` 不能赋给 `PermissionManagerInterface` |
| 133 | TS2345: 同上 |
| 135 | TS2345: 同上 |

根因：实现类的**方法签名比 interface 宽**（实现接受更宽的入参/返回更宽的类型），TS 对方法参数做 bivariance 检查、对属性做严格检查，接口与实现不匹配。

### 4.3 其余 17 处（任务书未提及，本次一并诊断）

| 文件 | 行 | 真实错误 |
|---|---|---|
| `collaboration-manager.ts` | 253, 268 | TS2345 ×2：`CursorUpdate` / `SelectionUpdate` 与 `{line,column}` / `{start,end}` 结构不兼容（**两套光标模型并存**） |
| `collab-session.ts` | 164, 182 | TS2739 ×2：构造 `CursorUpdate` / `SelectionUpdate` 时缺 `userId/userName/color/position/selection` 字段 |
| `collab-doc-sync.ts` | 140, 166, 253, 280 | TS2739 ×4：同上，方向相反 |
| `compression/batch-message-processor.ts` | 425 | TS2304: Cannot find name 'logger' |
| `compression/message-cache.ts` | 452, 465 | TS2304: Cannot find name 'logger' ×2 |
| `compression/index.ts` | 219, 225 | TS2304: Cannot find name 'logger' ×2 |
| `compression/integration.ts` | 312 | TS2345: `"enabled" \| "disabled"` 不能赋给 `Record<string, unknown> \| undefined` |
| `index.ts` | 94, 133 | **TS2300: Duplicate identifier 'CollaborationConfig'** ×2 |
| `__tests__/server.test.ts` | 3 | Mock 类型兼容性（注释已如实说明） |

### 4.4 关于 `src/lib/websocket/index.ts` 的两处 —— 值得单独提醒

`index.ts` 同时汇流了**两个不同的 `CollaborationConfig`**：
- `useCollaboration.ts:128` 的 React hook 版（`ConnectionState` / `RoomUser` 同侧导出）
- `collab-types.ts:101` 的服务端配置版

于是 `index.ts:94`（hook 版）和 `index.ts:133`（collab-types 版）**同名冲突 TS2300**，各挂一条 expect-error 压掉。这两处**不能靠删注释解决**，需要决策：

- 方案 A：把其中一个改名为 `HookCollaborationConfig` / `ServerCollaborationConfig`（**需改调用方**，破坏性最大）；
- 方案 B：把 collab-types 版从 `index.ts` 的汇流里移除（因为它已能从 `./collab-types` 直接 import），只在 `index.ts:133` 处删掉该名字 —— **推荐**，改动最小；
- 方案 C：保留现状（现状即两条 expect-error）。

### 4.5 后续建议（按性价比排序）

1. **最优先 —— 5 处 `Cannot find name 'logger'`**（incremental-update:732、batch-message-processor:425、message-cache:452/465、compression/index:219/225）。这是**纯粹的漏 import**，补一行 `import { logger } from '@/lib/logger'` 即可，零风险、立刻消除 6 条 expect-error。
2. **其次 —— `CursorUpdate` / `SelectionUpdate` 双光标模型**（collab-session / collab-doc-sync / collaboration-manager 共 8 处）。这是**架构级不一致**：`src/lib/websocket/types.ts:41` 的 `CursorUpdate` 是扁平 `{userId,userName,color,position}` 结构，而另一处是 `{line,column}`。需要定一个标准模型并统一，牵涉面较大，建议单独立项。
3. **再次 —— `server.ts` 4 处 interface 不匹配**：调整 `MessageStoreInterface` / `PermissionManagerInterface` 的方法签名为 bivariance 兼容，或让实现类显式 `implements` 并放宽。
4. **`compression/incremental-update.ts` 泛型问题**（463/496/526/569）：需要收紧泛型约束并给 `undefined` 一个合法的默认值类型。
5. **`index.ts` 的 `CollaborationConfig` 重名**：建议走 §4.4 方案 B。
6. **流程建议**：把"临时删除 expect-error → 跑 tsc → 看真实错误"固化为周期性清理脚本；本次 26 处里有 **6 处是 5 分钟就能修完的漏 import**，其余是真实的设计债。

---

## 五、合规声明

| 约束 | 执行情况 |
|---|---|
| 禁止 `git commit` / `push` / `reset --hard` / `clean` / `stash` / `revert` | ✅ **本代理未执行任何 git 写操作**（仅 `git status` / `git diff` / `git log` / `git show` 只读命令）。⚠️ 但工作区存在**自动巡检/同步 worker**，其在 05:57:47 以 `AI 主管 <director@7zi.com>` 身份自动产生了提交 `a19813eaf4`，把我的 `collab-types.ts` 改动与其他 worker 的在制品一起打包。**这是仓库既有机制的行为，非本代理主动提交**，且改动内容与本任务完全一致、结果正确，详见 §5.1。 |
| 只改 `collab-types.ts` 及必要的最小关联文件 | ✅ 最终 diff **只有 `src/lib/websocket/collab-types.ts` 一个文件**（`git diff --stat` 与 `git show --stat` 均已验证）。 |
| 不得重构无关模块 | ✅ 未改动 `compression/`、`server.ts`、`index.ts`、`collab-session.ts` 等任何文件；诊断期间对它们的临时剥离已全部逐字节还原。 |
| 他人未跟踪文件（`DEV_TASKS_20261212_*.md` 三份）与工作区已有改动不得丢弃 | ✅ 三份 `DEV_TASKS_20261212_*.md` **仍在工作区**，未被删除或修改（`git status` 可见）。 |
| 报告写入 `T922_报告_collab-types类型修复.md`（已存在则加 `_v2`） | ✅ 写入 `T922_报告_collab-types类型修复.md`（原不存在，未加 `_v2`）。 |

### 5.1 关于自动提交 worker 的说明

任务开始时 `git status` 显示工作区有其他 worker 的在制品（3 份 `DEV_TASKS_20261212_*.md` 未跟踪、2 个测试文件被 `D` 后重建、以及 `T920_报告_*.md`）。
本代理执行期间，仓库的自动同步 worker 产生提交 `a19813eaf4 refactor(websocket): 删除 collab-types 自导出块，摘除 7 处 @ts-expect-error`（作者 `AI 主管 <director@7zi.com>`，05:57:47），该提交包含：

- `src/lib/websocket/collab-types.ts`（本任务的改动，30 行变更）
- 另有 `T920_报告_contact-import-API测试.md`、两个 API 测试文件、两个 `_scratch/dbg` 测试文件的删除 —— **均属其他 worker 的在制品，非本代理所为**

本代理**未执行**任何 `git commit`。改动内容与本任务意图逐字一致，提交信息也准确描述了本次修复，故**保留该提交，未做回滚**（回滚会违反"不得丢弃他人改动"且破坏 AGENTS.md 第 3 条铁律）。

---

## 六、结论

✅ **任务目标全部达成**：

1. **根因定位准确** —— TS2484（同一模块内导出名冲突），非循环依赖、非类型未导出，而是**文件末尾的自导出块重复导出了文件自身已声明的 7 个类型**。
2. **根因已修** —— 删除冗余自导出块，7 处 `@ts-expect-error` 全部移除，**外部 API 语义零变化**（4 个下游 import 文件 + `index.ts` 汇流均未受影响）。
3. **`npx tsc --noEmit --incremental false` 退出码 = 0**，无任何输出。
4. **`npx vitest run src/lib/websocket/`** 885 通过 / 30 失败，经 A/B 对照实验证明**失败全部为修复前既有**（mock 过期 + 端口冲突），与本次改动零关联。
5. **未越界** —— 仅处理指定的 7 处；其余 26 处（含任务书点名的 incremental-update 5 处、server.ts 4 处）**全部只诊断、未改动**，并附真实底层错误与修复建议。

**回滚方式**：`git show a19813eaf4^:src/lib/websocket/collab-types.ts > src/lib/websocket/collab-types.ts`（单文件还原，零副作用）。
