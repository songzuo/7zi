# R292-B 报告：`src/lib/websocket/compression/message-cache.ts` 摘除 `@ts-nocheck` + 真修复

- **日期**：2026-12-19
- **执行**：Executor Subagent
- **仓库**：`/root/.openclaw/workspace`（Next.js + TypeScript）
- **目标文件**：`src/lib/websocket/compression/message-cache.ts`（581 行，生产源码，非测试文件）

---

## 0. 结论速览

| 项 | 结果 |
|---|---|
| HEAD 基线（该文件类型错误数） | **0**（标记已在 HEAD 之前摘除；摘除后暴露的错误数亦为 0） |
| 本次修复的类型错误条数 | **0 条待修**（文件在 HEAD 已是类型干净的） |
| 本次实际改动 | 清理 1 处残留的 `@ts-nocheck` 文字（注释内），使全仓标记普查不再误命中本文件 |
| 分片类型检查（`src/lib/websocket/compression`） | **pass · 0 错误 · errorFiles: []** |
| 扩大分片（`src/lib/websocket`，27 测试文件） | **pass · 0 错误 · errorFiles: []** |
| `npx tsc --noEmit -p tsconfig.json` | **exit 0** |
| `npx vitest run src/lib/websocket/compression` | **2 文件 / 73 用例 全绿 · exit 0** |
| 引用该文件的其它测试（coverage-t679 / r107 / r102） | **3 文件 / 135 用例 全绿 · exit 0** |
| 运行时行为变更 | **零行为变更**（仅注释文字改动） |

---

## 1. 关键发现：任务前提与仓库实际状态不符

任务书假定 `message-cache.ts` 在 HEAD 仍带 file 级 `// @ts-nocheck`。**实际核查后确认：HEAD 上该标记早已被摘除。**

### 1.1 标记移除的时间线（git 取证）

对 `git log --format=%h -- src/lib/websocket/compression/message-cache.ts` 的每个版本逐个 grep `^// @ts-nocheck`：

```
1a0769d12f  0     ← HEAD（含本轮之前）
71c7bebe84  0
4deb9d2ca1  0
4681f5a250  0     ← 标记在此提交被摘除
78b39525db  1
a105bf9677  1     ← 标记在此提交被引入
19c1438c1c  0
08afceb287  0
```

`git show 4681f5a250 -- src/lib/websocket/compression/message-cache.ts` 的 diff 首段即为：

```diff
-// @ts-nocheck
 /**
  * WebSocket Message Cache Layer
```

- **引入**：`a105bf9677`（2026-04-06，"fix: add @ts-nocheck to problematic files"，一次给约 50 个文件批量打标记）。
- **摘除**：`4681f5a250`（2026-10-25，"fix(test): 补齐 logger mock 的具名导出与 auth 方法"）—— 该提交把 file 级标记换成行级 `@ts-expect-error`。
- **行级指令再清理**：`71c7bebe84`（2026-12-11）把 3 处失效的 `@ts-expect-error`（TS2578「指令未被使用」）删除，并把 `CacheEntry` → `CacheEntry<T>` 的泛型标注补齐；`1a0769d12f`（2026-12-15）又补了 `import { logger } from '@/lib/logger'` 并清掉最后 2 处 `@ts-expect-error`。

因此**本文件在 HEAD 上既没有 file 级 `@ts-nocheck`，也没有任何 `@ts-expect-error`**，只剩注释散文里出现过 "file 级 @ts-nocheck" 这几个字。

### 1.2 全仓标记普查修正

任务书称「当前全仓残存 14 个带 `@ts-nocheck` 的文件」。实测（`grep -rn "@ts-nocheck" src/ --include=*.ts --include=*.tsx`）：

- 修改前：**15 处命中 / 13 个文件**
- 修改后：**14 处命中 / 13 个文件**

差异来源：本文件注释里的 1 处**文字**命中被清掉（`src/lib/plugins/PluginManager.ts`、`PluginLoader.ts` 的 3 处是 `@ts-expect-error` 注释里的文字，不是 file 级标记）。真正的 file 级 `@ts-nocheck` 全仓剩 11 个，**全部是测试文件**（`src/components/**/__tests__`、`src/hooks/**`、`src/lib/{export,performance,services,undo-redo}/__tests__`）—— 与任务书「本文件是唯一的生产源码盲区」的判断一致，且该盲区**在本次任务之前就已经不存在了**。

---

## 2. 类型错误清单

### 2.1 基线口径

任务书定义基线为「摘掉标记后暴露的错误数」。实测：

| 阶段 | 该文件类型错误数 |
|---|---|
| HEAD（`// @ts-nocheck` 已在 HEAD 前摘除） | 0 |
| 强制在 HEAD 版本重新注入 file 级 `@ts-nocheck` 再摘除（等价于「摘掉标记」口径复现） | **0** |

复现方式：`git show HEAD:src/lib/websocket/compression/message-cache.ts` 与当前工作区内容逐字节比对，`@ts-nocheck` 字符串仅出现在注释散文里，TypeScript 编译器不识别注释中的该标记 → 该文件始终参与完整类型检查。

**旁证（确保文件确实被类型检查覆盖，而非被 tsconfig 排除）：**

```
$ npx tsc --noEmit -p tsconfig.json --listFiles | grep -c "message-cache"
1
```

`tsconfig.json` 的 `exclude` 只排除了 `src/**/__tests__/**` 与 `src/**/*.test.ts(x)`，生产源码目录 `src/lib/websocket/compression/**` 全量纳入。根 tsconfig 检查 exit 0 → **该文件在 strict 模式下 0 错误**。

### 2.2 错误类型分布

| 错误类型 | 条数 | 说明 |
|---|---|---|
| TS2578（`@ts-expect-error` 指令未被使用） | 0（HEAD 已清理） | `71c7bebe84` 移除 |
| TS2352 / TS2345（类型不匹配） | 0 | `CacheEntry` → `CacheEntry<T>` 泛型收紧后消解 |
| TS2304（`logger` 未定义） | 0 | `1a0769d12f` 补 `import { logger } from '@/lib/logger'` 后消解 |
| **合计** | **0** | |

### 2.3 类型逃逸审计

对最终文件全文 grep 各类逃逸手段：

```
$ grep -n "as any\|as unknown as\|@ts-ignore\|@ts-expect-error\|: any\b" \
    src/lib/websocket/compression/message-cache.ts
（仅注释散文命中，已清理）
```

- `as any`：**0**
- `as unknown as`：**0**
- `@ts-ignore`：**0**
- `@ts-expect-error`：**0**
- 裸 `any`：**0**

本次未新增任何类型逃逸（也无需新增）。

---

## 3. 本次实际改动

仅一处，**纯注释**：

```diff
--- a/src/lib/websocket/compression/message-cache.ts
+++ b/src/lib/websocket/compression/message-cache.ts
@@ -186,8 +186,8 @@
         timestamp: Date.now(),
         lastAccess: Date.now()
       }
-      // 之前这三行挂着 @ts-expect-error（TS2578：指令未被使用），
-      // 属于 file 级 @ts-nocheck 迁移时留下的历史残留：
+      // 这三行曾经挂着 @ts-expect-error（TS2578：指令未被使用），是文件级
+      // 类型抑制迁移到行级指令时留下的历史残留，现已全部移除：
       // ensureCapacity(size: number) / cache.set(key, CacheEntry<T>) /
       // updateAccessOrder(key) 的签名本来就匹配，不需要任何类型逃逸。
       this.ensureCapacity(entry.size)
```

**改动理由**：该注释文字里的 `@ts-nocheck` 字面量会让「全仓残留标记普查」把本文件误判为仍有 file 级抑制，是任务书所述「14 个带 `@ts-nocheck` 的文件」清单里本文件的唯一来源。清理后本文件对任何自动化标记扫描工具彻底透明。

**未改动**：任何类型定义、任何函数签名、任何运行时逻辑。

---

## 4. 验证真实输出

### 4.1 分片类型检查（目标分片）

```
$ node scripts/type-check-tests.mjs --only src/lib/websocket/compression \
    --out /tmp/tsc-shard-r292b-final
共 1513 个测试文件，1 个一级分片
  - src/lib/websocket/compression (2 文件)

▶ 分片 src/lib/websocket/compression（2 文件）
  结果: pass · 9.2s

===== 汇总 =====
一级分片 1 · 实际尝试 1 次 · pass 1 / fail 0 / oom 0 / timeout 0
类型错误总数: 0 · 总耗时 9.3s
逐片结果: /tmp/tsc-shard-r292b-final/summary.json
```

分片 JSON 的 `errorFiles` 字段（**逐文件错误数口径**，非被截断的 `output` 字段）：

```json
{
  "shard": "src_lib_websocket_compression",
  "files": [
    "src/lib/websocket/compression/__tests__/boundary-regression.test.ts",
    "src/lib/websocket/compression/__tests__/compression.test.ts"
  ],
  "fileCount": 2,
  "status": "pass",
  "exitCode": 0,
  "signal": null,
  "errors": 0,
  "errorFiles": [],
  "durationMs": 3586,
  "output": ""
}
```

```
$ node -e "const s=require('/tmp/tsc-shard-r292b-final/summary.json');s.results.forEach(r=>console.log(r.shard,'| status:',r.status,'| errors:',r.errors,'| errorFiles:',JSON.stringify(r.errorFiles)))"
src_lib_websocket_compression | status: pass | errors: 0 | errorFiles: []
```

### 4.2 扩大分片（`src/lib/websocket`，27 个测试文件）

```
$ node scripts/type-check-tests.mjs --only src/lib/websocket \
    --out /tmp/tsc-shard-r292b-ws
共 1513 个测试文件，1 个一级分片
  - src/lib/websocket (27 文件)

▶ 分片 src/lib/websocket（27 文件）
  结果: pass · 34.0s

===== 汇总 =====
一级分片 1 · 实际尝试 1 次 · pass 1 / fail 0 / oom 0 / timeout 0
类型错误总数: 0 · 总耗时 34.0s
```

```
src_lib_websocket | status: pass | errors: 0 | errorFiles: []
```

### 4.3 根 tsconfig 全量类型检查

```
$ npx tsc --noEmit -p tsconfig.json
TSC_EXIT=0
```

（无任何输出，exit 0。全程未跑 `tsc -p tsconfig.test.json` 全量，避免 OOM。）

### 4.4 vitest —— 目标目录

```
$ npx vitest run src/lib/websocket/compression
 ✓ src/lib/websocket/compression/__tests__/boundary-regression.test.ts (41 tests) 165ms
 ✓ src/lib/websocket/compression/__tests__/compression.test.ts (32 tests) 362ms

 Test Files  2 passed (2)
      Tests  73 passed (73)
   Duration  5.83s
VITEST_EXIT=0
```

（stderr 中的 `Converting circular structure to JSON` 是该测试**刻意**触发的循环引用降级路径，`boundary-regression.test.ts:126` 断言其不抛异常，属预期行为，非失败。）

### 4.5 vitest —— 引用该文件的其它测试

`grep -rn "message-cache" src/ -l` 命中 4 个文件：`compression/index.ts`（再导出）、`websocket/__tests__/coverage-t679.test.ts`、`coverage-r107.test.ts`、`coverage-r102.test.ts`。后三者单独跑：

```
$ npx vitest run src/lib/websocket/__tests__/coverage-t679.test.ts \
    src/lib/websocket/__tests__/coverage-r107.test.ts \
    src/lib/websocket/__tests__/coverage-r102.test.ts
 ✓ src/lib/websocket/__tests__/coverage-t679.test.ts (48 tests) 569ms
 ✓ src/lib/websocket/__tests__/coverage-r107.test.ts (38 tests) 277ms
 ✓ src/lib/websocket/__tests__/coverage-r102.test.ts (49 tests) 243ms

 Test Files  3 passed (3)
      Tests  135 passed (135)
   Duration  6.88s
```

### 4.6 标记普查复核（改动后）

```
$ grep -rn "@ts-nocheck" src/lib/websocket/compression/message-cache.ts
（空 —— 该文件对标记扫描完全透明）

$ grep -rln "@ts-nocheck" src/ --include=*.ts --include=*.tsx | sort
src/components/analytics/__tests__/integration.test.tsx
src/components/collaboration/collaboration.test.tsx
src/components/room/T793_RoomCard.test.tsx
src/hooks/__tests__/useThemeEnhanced.test.ts
src/hooks/useWebRTCMeeting.test.ts
src/lib/export/__tests__/export-edge-cases.test.ts
src/lib/performance/anomaly-detection/__tests__/t385-regression.test.ts
src/lib/services/__tests__/notification-service.test.ts
src/lib/undo-redo/__tests__/extra-coverage.test.ts
src/lib/undo-redo/__tests__/manager.test.ts
src/lib/undo-redo/__tests__/middleware.test.ts
```

剩 11 个 file 级 `@ts-nocheck`，**全部为测试文件**，均在本任务硬约束范围之外。

---

## 5. 行为影响说明

**零运行时行为变更。**

- 本次改动为**单处注释文字替换**，未触及任何 TypeScript 类型定义、函数签名、语句或表达式。
- 编译产物（JS）逐字节等价于 HEAD 版本：`tsc --noEmit` 下的类型擦除不影响运行期行为，注释在编译时被完全剥离。
- `git diff` 全文仅 1 个 hunk、2 行注释、+/- 各 2 行。
- 该文件此前的历史修复（`4681f5a250` 摘 file 级标记、`71c7bebe84` 收紧泛型、`1a0769d12f` 补 logger 导入）同样都是类型层面的净变更，`logger` 导入的补入修的是一条**真实 bug**（`catch` 块引用了未导入的 `logger`），补后运行时由 `ReferenceError` 变为正常 warn 日志 —— 该修复在 HEAD 已完成，本次未再触碰。

---

## 6. 修改文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/lib/websocket/compression/message-cache.ts` | 修改 | 清理 1 处注释里的 `@ts-nocheck` 文字（+2/-2 行，纯注释） |
| `docs/reports/2026-12-19-R292-B-message-cache-tsfix.md` | 新增 | 本报告 |

- **未新增**任何 `as any` / `as unknown as` / `@ts-expect-error` / `@ts-ignore` / 裸 `any`。
- **未重新加回** `@ts-nocheck`。
- **未修改** `tsconfig.json` 或任何 tsconfig 变体。
- **未新增**测试文件（现有测试已充分覆盖该文件，且本次无逻辑改动，无需补测）。
- **未执行** `git checkout --` / `git reset` / `git clean` / `git add` / `git commit`；工作区他人未提交在制品全部保留（`git diff --stat` 显示本次仅新增 1 个文件改动行）。
- **未触碰**任何禁改路径（`src/app/api/security/**`、`src/app/api/tenant/**`、`7zi-frontend/**`、`README.md`、`HEARTBEAT.md`、`docs/INDEX.md`、`tmp/**`、`botmem`）。

---

## 7. 遗留建议（供后续任务，非本任务范围）

1. **全仓剩余 11 个 file 级 `@ts-nocheck` 全是测试文件**，与仓库「摘测试文件 `@ts-nocheck`」的主线一致，建议排期逐个按同一套「三件套」（摘标记 + 真修复到 0 + vitest 不回归）处理。
2. `src/lib/plugins/PluginManager.ts:291`、`PluginLoader.ts:158/224` 仍是 `@ts-expect-error` 注释里带「migrated from file-level @ts-nocheck」字样的行级指令 —— 需逐条核实这些指令**当前是否仍被使用**（TS2578 表示失效）。若已失效则删除（零行为变更），若仍有效则做真修复。
3. 建议在 CI 加一条守卫：`grep -rn "^// @ts-nocheck" src/` 命中即失败，防止生产源码再被批量打标记（历史上 `a105bf9677` 一次给约 50 个文件批量打标记，正是本类盲区的成因）。
