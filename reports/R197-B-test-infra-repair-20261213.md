# R197-B 测试基础设施断裂修复（2026-12-13）

## 目标

修复「测试文件根本无法 load（解析/导入/mocking 断裂）」类失败——这类文件在关闭原因上与
业务断言失败不同类：它们在运行前即整套件失败，因此实际断言漂移被掩盖。

## 修复项（按族）

| 族 | 文件 | 修复 |
|---|---|---|
| 类属性误写 `this.x: T = ...` | `tests/api/__tests__/websocket.integration.test.ts` | 改为合法赋值 `this.x = ... as T`（解析错误 TS1005×3） |
| 数组字面量误写 `{...}` + `};` 闭合 | `tests/integration/alert-system-edge-cases.test.ts` | 开闭均改为 `[...]`（原代码用对象字面量初始化声明为数组的类型） |
| 文件尾部被截断 | `alert-system-edge-cases.test.ts`（末尾 `for (let i =`） | 补全 “multiple aggregations” 用例：聚合开、窗口 300，同指标+严重度连发 5 次 `sendAlert` 后 `getAlerts()` 为 1 条 |
| 文件尾部残留孤儿闭合 | `tests/websocket/v150-regression.test.ts` | 删除 1355–1359 行杂散 `});` 与裸 `;`（创建时即带入） |
| 缺 `)` | `tests/workflow/concurrency.test.ts` | `Promise.all([...])` 补全闭合 |
| Jest→Vitest 漏迁移 | `src/lib/workflow/__tests__/dsl.test.ts` | `@jest/globals` → `vitest` 导入 |
| 相对路径少一层 | `KnowledgeLattice3D.test.tsx`、`web-vitals-db.test.js`、`cache-manager.test.ts`、`query-optimizations.test.ts` | 统一上溯至 `src/`（模块均存在） |
| 全局 mock 缺导出 | `tests/setup/vi-mocks.ts`（`collaboration/manager` mock） | 补 `applyOperationToContent`（忠实移植真实实现） |
| 局部 mock 缺导出 | `tests/api/__tests__/tasks.route.test.ts`（`@/lib/errors` mock） | 补 `createValidationErrorResponse`（400 校验响应） |
| next/cache 非 spy | `tests/app/actions/revalidate.test.ts` | 以 ESM `import { revalidatePath } from 'next/cache'` 取 mock，并补漏导入的 `beforeEach` |
| 孤儿测试（目标从未存在） | `tests/api/__tests__/rooms.route.test.ts`（557 行） | **删除**：其目标 `src/app/api/rooms/route.ts` 在本仓全部历史中从未被跟踪 |
| 运行时依赖未声明 | `package.json` / `pnpm-lock.yaml` | 新增 `js-yaml@4.3.3`（4 行最小改动）。此前 `js-yaml` 仅存在于 pnpm store 的传递依赖中，`require.resolve('js-yaml')` = MODULE_NOT_FOUND。`src/lib/workflow/dsl.ts` 引用它且带 `@ts-expect-error` 变通注释。用 `--frozen-lockfile` 验证锁文件自洽，避免 `pnpm add` 重解析把 `@rollup/plugin-terser` 的 rollup peer 从 4.70.0 降级到 2.80.0 |

## 验证结果

- **解决（基础设施）**：`dsl`、`revalidate`、`cache-manager`、`query-optimizations`、`websocket.integration`、`v150-regression`、`concurrency` —— 均已可 load 并运行。
- **暴露下一层存量断言漂移**（非本批引入，报告里单独跟踪）：
  - `v150-regression`：room 加入/离开、权限、离线队列相关断言；
  - `revalidate`：`revalidateTag('posts')` 在 max-cache-profile 路径上的预期与实现不一致（3 例）；
  - `dsl`：YAML 节点类型校验、节点配置转换（2 例）；
  - `concurrency`：并发失败计数 1 例；
  - `cache-manager`：`getOrSet` 返回 `undefined` 边界 1 例；
  - `KnowledgeLattice3D`：渲染断言 2 例。
- **未解决（需单独立项）**：`tests/integration/alert-system-edge-cases.test.ts` 指向主树已删除的
  `7zi-frontend/src/lib/performance-monitoring/alerting/*` 副本树。主树等价模块是
  `src/lib/performance/alerting/*`，但符号覆盖不全（缺 `DEFAULT_ALERTING_CONFIG`、
  `WebhookChannel`、`TelegramChannel` 等），且 API 形状不同——需要逐文件映射、不能机械替换。

## 对 R196-E 基线报告的修正

`reports/R196-E-vitest-baseline-20261213.md` 将根因归为「401 分类 ~315+ 次，首因」。
复盘后订正：失败是**异质**的。按文件主导原因统计：状态码错位 30、布尔断言 17、长度/计数 15、
`vi.fn` 未调用 10、mock 缺函数 7、降级此类 20+。401 仅在部分文件内有效（约 1 个文件以 401 为主因），
其余 401 断言多为桩实现 / 断言契约漂移的结果而非根因本身。
基线数字（171 / 1197）不变；根因优先级建议改为：**(1) 基础设施断裂（本批）→ (2) 断言契约漂移逐域处理 → (3) 桩实现补齐**。
