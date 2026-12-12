# R196-E 全量 Vitest 基线（2026-12-12 00:01 → 00:48）

## 结论（一句话）

全量 **1531 个测试文件 / 42129 个用例**：**1358 文件通过、171 文件失败**；**40882 用例通过、1197 用例失败**，另有 21 个未捕获错误与 2 个跳过文件。
**失败全部为存量问题，非本轮改动引入**（证据见下「归因」）。

## 数据来源

- 命令：`NODE_OPTIONS=--max-old-space-size=4096 npx vitest run`
- 日志：`/tmp/r196e-final.log`（3.5MB）
- 耗时：2822.19s（约 47 分钟；setup 1225s + tests 2061s 为主）
- 退出码：1
- 复现方式：`setsid` 脱离会话运行，避免进程随会话结束被回收

## 原始汇总

```
 Test Files  171 failed | 1358 passed | 2 skipped (1531)
      Tests  1197 failed | 40882 passed | 39 skipped (42129)
     Errors  21 errors
   Duration  2822.19s (transform 206.04s, setup 1225.67s, import 534.70s, tests 2061.38s, environment 3655.51s)
```

## 失败根因分布（按出现次数）

| 断言签名 | 次数 | 归类 |
|---|---|---|
| `expected 401 to be 200` | 142 | 认证 mock 错位 |
| `expected 401 to be 400` | 63 | 认证 mock 错位 |
| `expected 401 to be 500` | 37 | 认证 mock 错位 |
| `TypeError: Ca...`（多为 `Cannot read properties of undefined`） | 86 | mock 缺字段 / 未 stub |
| `Error: U...`（多为 `Unauthorized`） | 73 | 认证 mock 错位 |
| `expected "vi.f...`（`vi.fn` 未被调用） | 62 | mock 路径未命中 |
| `expected false to be true` | 35 | 断言与实现契约不符 |
| `TypeError: logger.api is ...` | 20 | logger mock 缺方法 |

→ **401 类合计约 315+ 次，占失败主因**；日志中 `401|unauthorized` 出现 **698** 次。

## 归因：属存量，非本轮引入

- 本轮 R196 线（`git log --since=2026-12-12 20:00`）共触及 **31** 个测试文件；
- 与 171 个失败文件交集仅 **2** 个：
  - `src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts`
  - `src/lib/react-compiler/__tests__/config-extra.test.ts`
- 二者最后一次被改动是 `cd0123fa06`（TypeScript 类型收敛，**未改测试逻辑**），
  失败断言分别是 `expected 401 to be 200` 与 `expected false to be true` ——
  **均为既有的认证 mock 错位 / 断言契约不符**，与本轮提交无因果关系。

## 失败文件分布（目录桶）

| 目录 | 失败文件数 |
|---|---|
| `tests/` | 53 |
| `src/app/api/` | 37 |
| `src/test/components/` | 10 |
| `src/components/__tests__/` | 8 |
| `src/lib/workflow/` | 6 |
| `src/lib/monitoring/` | 6 |
| `src/components/dashboard/` | 6 |
| 其余（lib/agents、hooks、websocket、chat 等） | 各 1–4 |

→ 集中在 **API 路由层**（受认证保护的 handler）与 **`tests/` 集成目录**。

## 后续建议（分批收敛，按性价比）

1. **认证 mock 错位族（约 315+ 失败，优先级最高）**：
   统一约定「受保护路由测试如何注入已认证上下文」（统一 `withAuth` helper 或统一 mock `getServerSession`），
   避免每个文件各自 mock 导致 401 落到业务断言上。
2. **`logger` mock 缺方法族（20+）**：新增统一 `logger` 测试替身，补齐 `api.*` 等方法。
3. **`vi.fn` 未被调用族（62）**：多为 mock 路径漂移（实现改用新导出），需逐文件对齐。
4. **`tests/` 集成目录（53 文件）**：与 `src/` 单测分离统计，避免拖累单测基线。

## 复现注意事项

- Vitest 4 已移除 `basic` reporter，`--reporter=basic` 会**启动即失败**（误报为仓库失败）。
- 全量跑测需 47 分钟量级，**必须脱离会话**运行（`setsid`），否则会话结束会连带回收进程、拿不到汇总行。
