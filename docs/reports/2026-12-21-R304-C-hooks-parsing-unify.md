# R304-C 报告 — `src/lib/sse/hooks.ts` 解析统一到 `parseSSEMessage`

> 执行者：R304-C subagent ｜ 主管：main ｜ 日期：2026-12-21
> 任务源：`DEV_TASKS_20261221_2013_R304.md` 「R304-C」章节

---

## 1. 根因

`src/lib/sse/hooks.ts` 的 `eventSource.onmessage` 直接 `JSON.parse(event.data)`，绕开了 R303
刚加固的统一解析层 `src/lib/sse/utils.ts#parseSSEMessage`，造成三处语义割裂：

1. **拿不到 `event:` / `id:` 字段** —— 浏览器只把 `data` 交给 `onmessage`，`event:` 走具名事件通道、
   `id:` 走 `lastEventId`，hook 层完全丢弃了这两类信息。
2. **不支持多行 `data:` 拼接** —— 浏览器把一帧内的多个 `data:` 字段用 `\n` 连接后再回调，
   `JSON.parse` 直接对拼接文本解析，多行裸字符串载荷（服务端 `formatSSEEvent` 对含换行的裸字符串
   就是按行输出多个 `data:` 字段）必然抛错，落回原始文本分支，语义与 `utils.ts` 不一致。
3. **注释行 / keep-alive 语义缺失** —— `utils.ts` 的 `parseSSEMessage` 按 WHATWG 规则跳过 `:` 开头的
   注释行，hook 侧却会把 `: ping` 当成一条普通消息投递出去。

同时，hook 侧没有具名事件（`event: metrics` / `event: status` / `event: error`）的订阅能力，
而 `src/app/api/stream/health/route.ts` 与 `analytics/route.ts` 正是用 `formatSSEEvent(data, 'metrics' | 'status' | 'error')`
发出的具名事件 —— 现有 hook 根本收不到。

---

## 2. 改动文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `src/lib/sse/hooks.ts` | 修改 | 解析统一 + 具名事件订阅 + 元信息回调 |
| `src/lib/sse/__tests__/R304-C-hooks-parsing.test.ts` | 新增 | 14 例新解析路径覆盖 |

**未触碰**（遵守硬约束）：`src/lib/sse/utils.ts`（只读依赖）、`sse-hooks.test.tsx`、
`sse-t697-coverage.test.tsx`、其他任何目录。未执行 `git add/commit/stash`。

### 2.1 `hooks.ts` 具体改法

- **统一入口**：新增内部函数 `parseSSEEvent(payload)`，内部把浏览器交付的 payload 还原成 SSE 帧
  （逐行补 `data: ` 前缀）后交给 `parseSSEMessage`；注释行（`:` 开头，keep-alive）在还原前先剔除。
  最终载荷语义与 `utils.ts` 完全一致。
- **保持对外返回结构不变**：`SSEState` 的 `state / isConnected / isLoading / error / data /
  disconnect / reconnect` 字段与 `useHealthSSE` 的 `health` 字段一字未改，**没有**把 `event` / `id`
  塞进返回对象（避免破坏既有消费方）。
- **新增可选能力（默认关闭 ⇒ 向后兼容）**：
  - `SSEOptions.eventTypes?: string[]` —— 订阅具名事件（`event: metrics` 等），通过
    `EventSource.addEventListener` 注册；`eventTypes` 为空/未传时行为与改动前完全相同。
  - `SSEOptions.onEvent?: (meta: SSEEventMeta) => void` —— 回调拿到 `{ event, id, data }`，
    其中 `id` 优先取解析出的 `id:` 字段，其次回落到原生 `lastEventId`。
  - 两个新选项放在 ref 里读取，**不进入 useEffect 依赖数组** ⇒ 改变它们不会重连，既有
    url/enabled 切换语义完全不变。
- **容错保持**：`parseSSEMessage` 内部 JSON 解析失败会回落原始文本；hook 侧额外区分
  「是 JSON」与「回落文本」，保证 `data: 0` / `data: false` 这类 falsy 载荷不会被误当作文本，
  同时非 JSON 载荷仍以原始多行文本回填 `data`（与旧行为一致）。

---

## 3. 验证（真实执行的命令与退出码）

```
$ NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/lib/sse
```
退出码 **0** ｜ 6 个测试文件 / **112 例全部通过**（基线 98 例 → 新增 14 例）

| 测试文件 | 用例数 | 结果 |
| --- | --- | --- |
| `sse-hooks.test.tsx`（既有，未改断言） | 8 | ✅ 全绿 |
| `sse-t697-coverage.test.tsx`（既有，未改断言） | 37 | ✅ 全绿 |
| `R303-A-sse-protocol.test.ts`（既有） | 25 | ✅ 全绿 |
| `sse.test.ts`（既有） | 12 | ✅ 全绿 |
| `sse-stream-extra.test.ts`（既有） | 16 | ✅ 全绿 |
| **`R304-C-hooks-parsing.test.ts`（新增）** | **14** | ✅ 全绿 |

新增用例覆盖（任务要求的 4 类 + 附加）：

- 多行 data 拼接：多行裸文本不被截断 / 跨行美化 JSON 被正确解析 / 拼接后非法 JSON 回落原文 /
  与 `parseSSEMessage` wire 语义对照一致 —— 4 例
- 注释行 / keep-alive：纯 `: ping` 不产生消息 / 注释与数据混排只取数据 —— 2 例
- 非法 JSON 容错 + falsy 载荷（`0` / `false`）语义正确 —— 3 例
- 事件类型分发：`onEvent` 元信息 / `eventTypes` 具名事件投递 / 未订阅具名事件不误投 /
  空 `eventTypes` 不注册监听 / 具名事件非法 JSON 容错 —— 5 例

```
$ npx eslint src/lib/sse/hooks.ts src/lib/sse/__tests__/R304-C-hooks-parsing.test.ts
```
退出码 **0**，0 error / 0 warning（测试文件命中仓库 eslint ignore 规则，仅一条 ignore 提示，非错误）。

```
$ npx tsc -p tsconfig.r304c.tmp.json   # 临时 tsconfig，仅含自己目录的 3 个文件
```
退出码 **0**，无类型错误。**临时 tsconfig 已删除**（`rm -f tsconfig.r304c.tmp.json`）。

---

## 4. 遗留问题 / 越界需求

1. **`eventTypes` / `onEvent` 属于新增的可选对外契约**，默认关闭所以零破坏，但严格说扩展了
   `SSEOptions` 的公开类型。按任务第 3 条「对外契约不适合暴露时至少内部解析正确」的要求，
   我选择「新增可选字段 + 默认不改变行为」而不是改动既有返回结构。若主管认为不应扩展公开类型，
   可改为把 `eventTypes` / `onEvent` 移到内部私有 hook，成本很低（仅类型层面）。
2. **具名事件订阅依赖 `EventSource.addEventListener`** —— 真实浏览器支持，但本仓既有测试用的
   `FakeEventSource` 均未实现该方法（我做了 `typeof addEventListener === 'function'` 特性探测，
   缺失时静默跳过，不抛错）。既有测试全绿即验证了这一点。
3. **`id:` 字段优先级** —— 浏览器交付给 `onmessage` 的 `lastEventId` 与服务端 `id:` 字段可能不一致
   （浏览器会记住最后一帧的 id 并在重连时带 `Last-Event-ID` 头）。当前实现优先取帧内解析出的 `id:`，
   回落 `lastEventId`。若产品语义要求以 `lastEventId` 为准（重连续传场景），需主管确认后调整。
4. **越界需求：无。** 未修改 `utils.ts`、未修改任何既有测试断言、未触碰 `src/app/api/**`。
5. **未做真实浏览器联调** —— 仓库无 e2e 环境，`event.data` 的多行拼接行为按 WHATWG SSE 规范
   建模（浏览器把一帧多 `data:` 用 `\n` 连接、去尾换行）。若实际浏览器行为有差异（极罕见），
   需要真机验证才能发现。

---

## 5. 诚实性声明

- 所有验证命令均为**真实执行**，退出码与输出如实记录；未执行全量 `vitest run`、未执行全量 `tsc`。
- 新增测试的断言均为**新写的**，未删改 `sse-hooks.test.tsx` / `sse-t697-coverage.test.tsx` 任何一个断言
  （两文件本轮完全未修改）。
- 初次运行新测试时曾有 1 例红（我写的「跨行 JSON 字符串」用例前提错误：JSON 字符串内不允许裸换行），
  已修正为真实场景（跨行 JSON 对象）并新增一条覆盖「拼接后非法 JSON 回落原文」的用例，
  **未通过放宽断言让测试变绿**。
- 工作区仍存在其他 worker 的在制品（`HEARTBEAT.md`、`botmem`、`src/app/api/stream/**` 等），
  我未触碰、未 add。
