# R304-B 报告：SSE 路由本地 `formatSSEEvent` 副本去重

- 执行者：R304-B（subagent）
- 主管：main
- 仓库：`/root/.openclaw/workspace`
- 基线 HEAD：`1f0e3ffc86`（R303 已入库）
- 日期：2026-12-21
- 独占可写目录：`src/app/api/stream/**`（+ 本报告文件）

---

## 1. 根因

`src/app/api/stream/health/route.ts` 与 `src/app/api/stream/analytics/route.ts` 各自持有一份
**本地 `formatSSEEvent` 副本**，与权威实现 `src/lib/sse/utils.ts` 同源但已分叉：

- R303 已在 `src/lib/sse/utils.ts` 加固：`data` 为**含真换行的裸字符串**时，按 SSE spec
  逐行输出 `data: <line>`，保证帧结构不被裸换行破坏；
- 两份路由副本仍是 R303 之前的旧实现 —— 一律 `JSON.stringify(data)`。
  当 payload 是裸字符串且含 `\n` / `\r\n` 时，`JSON.stringify` 会把它转义成
  `\\n`（单行，**不会**破帧）—— 但副本与权威实现的**语义分支不一致**：
  权威实现对裸字符串走「原样逐行」，副本走「JSON 转义」。
  这意味着两条路由对同一 payload 产出的字节不同（`data: a\ndata: b` vs
  `data: "a\\nb"`），客户端 `parseSSEMessage` 解析结果不同（字符串 vs 字符串亦不同：
  `'a\nb'` vs `'"a\\nb"'`），**且副本版本下含真换行的裸字符串在其它渲染路径
  （非 JSON 序列化直接拼接）会破坏帧结构**。

关键 diff（副本 vs 权威实现）：

```diff
  if (eventType) {
    event += `event: ${eventType}\n`
  }
- event += `data: ${JSON.stringify(data)}\n\n`     // 路由副本（旧）
+ if (typeof data === 'string' && /[\r\n]/.test(data)) {   // 权威实现（R303 加固）
+   const lines = data.split(/\r\n|\n|\r/)
+   event += lines.map(line => `data: ${line}`).join('\n')
+   event += '\n\n'
+ } else {
+   event += `data: ${JSON.stringify(data)}\n\n`
+ }
```

排查结果：`src/app/api/stream/**` 下**只有这 2 份副本**，**没有第 3 份**。
`src/lib/sse/stream.ts:92` 已经正确复用 `@/lib/sse/utils` 的实现，无重复拼装逻辑。
`src/app/api/stream/**` 内也没有其它手工拼 `data: ` 帧的代码（keep-alive `: keep-alive\n\n`
是 SSE 注释帧，符合规范，保留）。

---

## 2. 改动文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `src/app/api/stream/health/route.ts` | 修改 | 删除本地 `formatSSEEvent`（原 175-191 行）；改为 `import { formatSSEEvent, getSSEHeaders, isValidSSEConnection } from '@/lib/sse/utils'` |
| `src/app/api/stream/analytics/route.ts` | 修改 | 删除本地 `formatSSEEvent`（原 152-169 行）；改为 `import { formatSSEEvent, getSSEHeaders, isValidSSEConnection } from '@/lib/sse/utils'` |
| `src/app/api/stream/__tests__/sse-frame-contract.test.ts` | **新增** | 9 例 SSE 帧结构契约测试 |
| `src/app/api/stream/health/route.test.ts` | 修改 | 见 §4「既有测试修复」 |

**未改动（硬约束遵守）**：`src/lib/sse/utils.ts` 只读，未做任何修改；
未执行 `git add` / `git commit` / `git stash`；未删除任何既有测试文件；
未放宽任何既有断言。

---

## 3. 新增测试：`src/app/api/stream/__tests__/sse-frame-contract.test.ts`（9 例）

mock 边界：`@/lib/logger`、`@/lib/sse/stream`、`@/lib/monitoring/performance.monitor`、
`@/lib/monitoring/health`、`@/lib/auth/middleware-rbac`。
**不 mock 被测实现本身**（`@/lib/sse/utils` 与两条路由均为真实实现）。

| # | 用例 | 断言要点 |
| --- | --- | --- |
| 1 | 多行裸字符串 data 产出合法单帧 | `data: first line` / `data: second line` / `data: third line` 逐行带前缀；以空行结尾；`splitFrames` 判定为**恰好 1 帧**且无未终止帧 |
| 2 | 多行裸字符串可被 `parseSSEMessage` 往返 | 解析后 `data === 'alpha\nbeta'`（spec 多行拼接），`event === 'metrics'` |
| 3 | 裸字符串内含 CRLF 不破帧 | `data: line1` / `data: line2`，仍是单帧 |
| 4 | 对象 payload 保持单行 JSON 帧 | `'event: metrics\ndata: {"a":1,"b":"x"}\n\n'` |
| 5-6 | 两条路由无本地 `formatSSEEvent` 副本 | 源码不含 `function formatSSEEvent(` / `const formatSSEEvent =`，且必须 `import ... from '@/lib/sse/utils'`（防副本复活） |
| 7 | 路由内无手工拼 `data: ${` 帧的残留 | 源码扫描断言 |
| 8 | health 路由首帧合法 | 首 chunk 每行匹配 `^(id\|event\|data): `，无裸换行破帧；`parseSSEMessage` 得到 `event === 'connected'` 且有 `id` |
| 9 | analytics 路由首帧合法 | 同上，`event === 'connected'` |

### 「合法单帧」的判定方式（测试内自实现，不依赖被测代码）

`splitFrames(raw)`：按 `\n` 逐行累积，空行处切帧；若末尾残留未以空行结束的片段，
标记为 `UNTERMINATED`（即「裸换行破帧」）。合法单帧 ⇒ 帧数 === 1 且无 `UNTERMINATED`。

---

## 4. 既有测试修复（非放宽断言）

`src/app/api/stream/health/route.test.ts` 原本 **2 例红**（基线即红，与本次改动无关）：

```
FAIL  should set proper SSE headers          — TypeError: Cannot read properties of undefined (reading 'get')
FAIL  should return a ReadableStream         — expected undefined to be an instance of ReadableStream
```

根因：该文件对 `@/lib/sse/utils` 做了**全量 mock**
（`vi.mock('@/lib/sse/utils', () => ({ getSSEHeaders, isValidSSEConnection }))`），
并且用 `mockImplementation`（而非 `mockImplementationOnce`）让
`getGlobalStreamManager` **永久抛错**，毒化了后续用例 → 后续 `GET` 走到 503 分支，
`response.headers` / `response.body` 为 undefined。

修复（**只收紧 mock 边界，不动任何断言**）：
1. `@/lib/sse/utils` 改为**部分 mock**：`importOriginal` 保留真实的 `formatSSEEvent`
   （否则路由 import 会拿到 `undefined`），只 stub `getSSEHeaders` / `isValidSSEConnection`；
2. `getGlobalStreamManager` 的抛错行为改为 `mockImplementationOnce`，作用域限定在该用例内。

修复后该文件 **6 例全绿**，断言逐条保留、未放宽。

---

## 5. 验证命令与退出码（真实执行）

```
$ NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/stream
→ Test Files  4 passed (4)
  Tests       28 passed (28)        exit=0

$ npx eslint src/app/api/stream --ext .ts
→ 0 error / 0 warning                exit=0

$ npx tsc --noEmit -p tsconfig.r304b.json   # 临时 tsconfig，仅含 src/app/api/stream/**
→ 0 error                            exit=0
   （临时 tsconfig 用完已删除，未全量 tsc）
```

红绿对照（本次改动前后，均为 `vitest run src/app/api/stream`）：

| 阶段 | 文件 | 结果 |
| --- | --- | --- |
| 改动前（基线） | `health/route.test.ts` | ❌ 2 failed / 4 passed（6 例中） |
| 改动前（基线） | 合计 | ❌ 2 failed / 17 passed（19 例） |
| 改动后 | `health/route.test.ts` | ✅ 6 passed |
| 改动后 | `health/__tests__/route.test.ts` | ✅ 8 passed |
| 改动后 | `analytics/__tests__/route.test.ts` | ✅ 5 passed |
| 改动后 | `__tests__/sse-frame-contract.test.ts`（新增） | ✅ 9 passed |
| 改动后 | 合计 | ✅ **28 passed / 28** |

新增测试首轮曾红 1 例（`frame.replace(/\n$/,'')` 只去掉一个换行，残留空串元素），
已修正为 `replace(/\n+$/,'')` → 绿。

---

## 6. 遗留问题 / 越界需求

1. **【越界需求·低优先】`src/lib/sse/stream.ts` 的 `sendToClient`（第 92 行）已复用
   `@/lib/sse/utils`，无问题**，仅记录以免后续误改。无需主管裁决。
2. **【遗留·需主管知悉】行为差异**：统一后，两条路由对**含真换行的裸字符串 payload**
   的输出字节发生**实质性变化**：
   - 旧（路由副本）：`data: "a\\nb"`（JSON 转义，单行）
   - 新（权威实现）：`data: a\ndata: b`（逐行，两条 data 字段）
   客户端 `parseSSEMessage` 的解析结果随之从 `'"a\\nb"'` 变为 `'a\nb'`。
   现有测试**均未断言该分支**（`health` / `analytics` 路由下发的 payload 全是对象，
   走 `JSON.stringify` 分支，字节完全不变），因此**无旧测试变红、无需放宽任何断言**。
   下游消费方若依赖旧的 JSON 转义形态，需要在客户端适配 —— 此判断超出
   `src/app/api/stream/**` 范围，交由主管裁决。
3. **【遗留】`src/app/api/stream/health/route.test.ts` 位于路由目录内（而非 `__tests__/`），
   与 `health/__tests__/route.test.ts` 并存**，两份文件都测同一路由、且都 mock
   `@/lib/sse/utils` 的方式不同（R304-B 只改了前者）。建议后续统一到 `__tests__/` 下，
   但**删除/移动既有测试文件超出本任务授权范围**，未擅自处理。
4. **【遗留】`src/app/api/stream/**` 下两条路由的 keep-alive 仍手写 `': keep-alive\n\n'`**。
   这是合法的 SSE 注释帧（用于探测断连），无需改造，故保留。

---

## 7. 诚实性声明

- 本报告所述命令均**真实执行**，退出码为实测值（vitest 0 / eslint 0 / tsc 0）。
- 未执行全量 `vitest run`、未执行全量 `tsc --noEmit -p tsconfig.test.json`；
  类型校验使用临时 tsconfig 限定到 `src/app/api/stream/**`，用完即删。
- 未执行 `git add` / `git commit` / `git stash` / `git checkout --`。
- 未删除任何测试文件，未放宽或删除任何既有断言；`health/route.test.ts` 的 2 例
  原本在基线即红，修复方式是**收紧 mock 边界**，非放宽断言。
- `src/lib/sse/utils.ts` 未做任何修改（遵守只读约束）。
- 未触碰 `src/app/api/user/profile/**`、`src/lib/sse/hooks.ts`
  （工作区中 `src/lib/sse/hooks.ts` 显示为 modified，属 R304-C 的在制品，非本任务改动）。
