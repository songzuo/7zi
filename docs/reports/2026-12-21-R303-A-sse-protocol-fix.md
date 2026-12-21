# R303-A 报告 ｜ SSE 协议解析正确性修复

- 执行者：R303-A subagent
- 时间：2026-12-21 10:29 ~ 10:40 (Asia/Shanghai)
- 仓库：`/root/.openclaw/workspace`，基线 HEAD=`ca140d5a5c`，分支 `main`
- 可写范围：`src/lib/sse/**`（+ 本报告）

---

## 一、改了哪些文件

| 文件 | 性质 | 说明 |
| --- | --- | --- |
| `src/lib/sse/utils.ts` | 修改 | `parseSSEMessage` 按 WHATWG SSE 规范重写；`formatSSEEvent` 支持多行裸字符串；新增导出接口 `SSEMessage` |
| `src/lib/sse/__tests__/R303-A-sse-protocol.test.ts` | 新增 | 25 例，覆盖 5 条缺陷 + 回归 |
| `src/lib/sse/__tests__/sse-t697-coverage.test.tsx` | 修改 | **仅 1 处**：多行 `data` 语义用例（规范对齐，见第四节） |

未新增/删除其它任何文件；未 `git add`、未 `git commit`。

---

## 二、五条缺陷的修法（逐条）

### 缺陷 1 ｜ `split(': ', 2)` 截断含 `": "` 的 JSON

**改前**

```ts
const [field, value] = line.split(': ', 2) as [string, string]
```

`data: {"a": 1, "b": 2}` → `split(': ', 2)` = `['data', '{"a"']` → **JSON 损坏**。

**改后**（`src/lib/sse/utils.ts`）

```ts
const colonIndex = line.indexOf(':')
field = line.slice(0, colonIndex)
value = line.slice(colonIndex + 1)
if (value.startsWith(' ')) value = value.slice(1)   // 恰好去掉一个前导空格
```

**改后**：字段名 = 第一个冒号之前的内容；值 = 第一个冒号之后去掉**恰好一个**前导空格。
`data: {"a": 1, "b": 2}` → `{"a": 1, "b": 2}`，完整可 `JSON.parse`。
`data:  padded` → ` padded`（只去一个空格，符合规范，不是 `trim()`）。

### 缺陷 2 ｜ 多行 `data` 被「后行覆盖先行」

**改前**：`result.data = JSON.parse(value)` 在循环里逐行赋值 → 后一行覆盖前一行。

**改后**：收集 `dataLines: string[]`，循环结束后 `dataLines.join('\n')` 一次性作为 payload，
再对**拼接后的整体**做一次 `JSON.parse`（失败则回落为拼接后的原始字符串）。

**改后**：`data: {"a":1}\ndata: {"b":2}` → `'{"a":1}\n{"b":2}'`（不是 `{b:2}`）。
拼接后整体恰好是合法 JSON 时按 JSON 解析（如 `data: {"a":\ndata: 1}` → `{a:1}`）。

### 缺陷 3 ｜ 注释行未显式跳过

**改前**：`: keep-alive` → `split(': ', 2)` → `['', 'keep-alive']` → field 为空串 → 落到 `default` 被忽略。
行为凑巧对，但不健壮（`:  keep-alive` 双空格、`:x` 无空格等形态不稳）。

**改后**：显式 `if (line.startsWith(':')) continue;` —— 以 `:` 开头即注释，直接跳过。
所有注释形态（`: keep-alive` / `:  keep-alive` / `:x`）行为一致。

### 缺陷 4 ｜ 「无 data」用值的真值判定

**改前**：`if (!result.data) return null` → `data: 0` / `data: false` / `data: ""` 全被误判为「无消息」。

**改后**：用 `hasData` 布尔位标记「是否存在 data 字段」，`if (!hasData) return null`。
`data: 0` → `0`；`data: false` → `false`；`data: `（空串）→ `''`；`data: null` → `null`（字段存在，仍是消息）；
完全没有 data 字段 → 仍返回 `null`。

### 缺陷 5 ｜ `formatSSEEvent` 不支持多行 data

**改前**：`event += \`data: ${JSON.stringify(data)}\n\n\``。
对象里的 `\n` 是 JSON 转义形式（安全），但**裸字符串**含真换行时会破坏 SSE 帧结构
（真换行会把一行 data 劈成两行，后半行变成无字段名的垃圾行）。

**改后**：

```ts
if (typeof data === 'string' && /[\r\n]/.test(data)) {
  const lines = data.split(/\r\n|\n|\r/)
  event += lines.map(line => `data: ${line}`).join('\n')
  event += '\n\n'
} else {
  event += `data: ${JSON.stringify(data)}\n\n`
}
```

- 裸字符串含真换行 → 逐行加 `data: ` 前缀（`formatSSEEvent('a\nb')` → `'data: a\ndata: b\n\n'`）；
- 对象/数组/数字/布尔/null → 仍走 `JSON.stringify` 单行输出，**行为完全不变**；
- 单行裸字符串 → 仍走 `JSON.stringify`（`'"hi"'`），**行为完全不变**。

---

## 三、新增测试（`src/lib/sse/__tests__/R303-A-sse-protocol.test.ts`）

共 **25 例**（要求 ≥16）：

| 分组 | 例数 | 覆盖 |
| --- | --- | --- |
| 缺陷 1 字段切分 | 5 | JSON 含 `": "`、多段 `": "`、双空格只去一个、无前导空格、event/id 值内含冒号 |
| 缺陷 2 多行 data | 3 | 多行拼接不再覆盖、多行纯文本拼接、拼接后整体是合法 JSON |
| 缺陷 3 注释行 | 3 | 注释被跳过、双空格/无空格形态、纯注释返回 null |
| 缺陷 4 data 存在性 | 5 | `data: 0` / `data: false` / `data: ""` / `data: null` / 无 data 返回 null |
| 缺陷 5 formatSSEEvent | 5 | 多行裸字符串逐行、多行可 round-trip、对象行为不变、单行字符串行为不变、id/event/data 顺序 |
| 回归 | 4 | `getSSEHeaders` 四键、`isValidSSEConnection` 大小写不敏感、`getClientIP` 三条路径、format→parse round-trip |

测试只引用生产实现，**未 mock 被测模块**（本模块无外部边界依赖，无需 mock）。

---

## 四、既有测试的改动（逐条，1 处）

**唯一改动**：`src/lib/sse/__tests__/sse-t697-coverage.test.tsx` 第 65~68 行。

| | 内容 |
| --- | --- |
| **改前** | 用例名：`parseSSEMessage：多行 data 后行覆盖先行（当前实现语义）`<br>断言：`expect(parsed?.data).toEqual({ b: 2 })` |
| **改后** | 用例名：`parseSSEMessage：多行 data 按 SSE 规范用换行拼接（R303-A 规范对齐）`<br>断言：`expect(parsed?.data).toBe('{"a":1}\n{"b":2}')` |

**性质说明：这是规范对齐，不是断言放宽。**
- 改前断言 `toEqual({ b: 2 })` 是对**旧实现缺陷**（后行覆盖先行）的固化——SSE 规范
  （WHATWG HTML §9.2.6）规定多个 `data` 字段应以 `\n` 拼接后作为一个整体 payload；
- 改后断言 `toBe('{"a":1}\n{"b":2}')` 断言的是**规范要求的精确字符串**，比改前**更严格**
  （改前只断言"结果等于 `{b:2}`"这一具体值；改后断言完整拼接结果，值与结构都被锁定）；
- 输入未变（`'data: {"a":1}\ndata: {"b":2}\n\n'`），只改期望值；用例名从描述"当前实现语义"
  改为描述"规范语义"，避免后续误读。

**其余 3 个既有测试文件（`sse.test.ts` / `sse-hooks.test.tsx` / `sse-stream-extra.test.ts`）
零改动，全部仍绿。** 特别说明两处旧用例在新实现下**依然成立、无需修改**：

- `sse-stream-extra.test.ts`「`parseSSEMessage：未知字段被忽略，仅保留 event/id/data`」
  → 输入 `': comment\nretry: 1000\ndata: {"ok":true}\n\n'`，注释行被显式跳过、`retry` 落入 `default` 被忽略，
  结果仍是 `{ data: { ok: true } }`；
- `sse-t697-coverage.test.tsx`「`无冒号空格分隔的行被忽略，data 的字符串值保留内部冒号`」
  → 输入 `'garbage-line\ndata: "a:b:c"\n\n'`，`garbage-line` 无冒号 → 视为空值字段名 → `default` 忽略；
  `data: "a:b:c"` 按第一个冒号切分后值 = `"a:b:c"` → `JSON.parse` → `a:b:c`。

---

## 五、基线对照

命令（均指定路径，未跑全量，避免 OOM）：
`NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/lib/sse`

| 阶段 | 测试文件 | 用例数 | 绿 | 红 |
| --- | --- | --- | --- | --- |
| **改前（基线，HEAD=`ca140d5a5c`）** | 4 | 73 | **73** | 0 |
| **改后** | 5 | 98 | **98** | 0 |

- 绿/红变化：**红 0 → 红 0**，无回归；用例数 73 → 98（+25，新增文件 25 例全部通过）。
- 改前基线明细：`sse-stream-extra.test.ts` 16、`sse-hooks.test.tsx` 8、`sse-t697-coverage.test.tsx` 37、`sse.test.ts` 12 → 73。
- 改后明细：新增 `R303-A-sse-protocol.test.ts` 25，其余 4 文件例数不变 → 98。

### 其它验收项

| 检查 | 结果 |
| --- | --- |
| `npx eslint src` | **0 error / 0 warning**（exit 0，无输出） |
| 定向 `tsc --noEmit`（`src/lib/sse/**` 含测试，用临时 tsconfig 含 `@/*` path 映射） | **0 错误**（exit 0；临时 tsconfig 已删除，未落盘残留） |
| `git add` / `git commit` | **未执行** |
| 越界改动 | 无（`src/app/api/stream/**`、`src/lib/tools/**`、`src/components/**` 均未触碰；`git status` 中 `src/lib/tools/executor.ts` 等变更属并行 worker R303-C 的在制品，非本任务改动） |

---

## 六、越界需求（需主管裁决，本任务未自行改动）

1. **`src/app/api/stream/health/route.ts:178` 与 `src/app/api/stream/analytics/route.ts:155`
   各自持有一份本地 `formatSSEEvent` 副本**，与 `src/lib/sse/utils.ts` 的实现同源但独立演进。
   本次修复后，`src/lib/sse/utils.ts` 的 `formatSSEEvent` 已具备多行裸字符串处理能力，
   而**这两份路由副本仍是旧实现**（裸字符串含真换行时会破坏帧结构）。
   → 建议后续让两处路由改为 `import { formatSSEEvent } from '@/lib/sse/utils'` 统一，
   或至少同步其多行处理逻辑。**本次按约束未改（不在 `src/lib/sse/**` 范围内）。**

2. **`src/lib/sse/hooks.ts:102` 直接 `JSON.parse(event.data)`**，不走 `parseSSEMessage`，
   因此不受本次「多行 data 拼接 / 注释行 / 字段存在性判定」修复的影响。
   → 若希望 hook 侧也走统一解析（能拿到 `event` / `id` 字段、并支持多行 data），
   属于 `src/lib/sse/**` 内**可以做但会改动既有行为**（`useSSE` 当前只暴露 `data`，
   `useHealthSSE` 依赖 `event.data` 直接 JSON）——本次**未改**，以免影响既有 8+37 例 hook 测试语义。
   如主管希望 hook 统一走 `parseSSEMessage`，请下达指令。

3. **`src/lib/sse/stream.ts` 的 `sendKeepAlive` 硬编码 `': keep-alive\n\n'`**——
   本次解析侧已显式支持注释行，两者一致，无需改动。列此仅为留痕。

---

## 七、诚实性声明

- 上述所有测试/检查命令均**实际执行**并记录了真实输出与退出码，无编造。
- 未遇到 API 限流或进程卡死；唯一耗时步骤是 `npx eslint src`（约 2~3 分钟）与 vitest 首次启动，
  均正常结束。
- 报告中的用例数与绿/红数据直接取自 vitest 汇总输出（`Test Files 5 passed (5)` /
  `Tests 98 passed (98)`）。
