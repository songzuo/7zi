# R196-G TypeScript 全量类型基线（诊断与低风险修复）

> 复跑口径：`NODE_OPTIONS=--max-old-space-size=4096 npx tsc -p tsconfig.json --noEmit --incremental false`
> 以及 `npx tsc --noEmit -p tsconfig.test.json`（仓库已有该配置）。
> 本文件只记录已经实测的结果；没有为了消错引入 `any`/`@ts-ignore`/`@ts-expect-error`，也没有修改断言、产品逻辑或 tsconfig。

## 1. 结论

| 配置 | 基线错误 | 本次结束时 | 变化 |
|---|---:|---:|---:|
| `tsconfig.json`（生产/应用源码；`npm run type-check` 所用配置） | **0** | **0** | 0 |
| `tsconfig.test.json`（测试源码） | **692 个错误，160 个文件** | **594 个错误，149 个文件** | **-98 个错误**（-14.2%） |

说明：

1. 主配置在本次动手前后都是 **0 错误**。重新跑 `npm run type-check`（即 `tsc --noEmit`）退出码为 0。
2. 测试配置的 692 个基线错误全部位于测试文件；没有错误归属到非测试 `src/` 源文件。
3. 因此 A 类“生产源码真实类型错误”为 **0**。测试配置中的非测试源码文件仅因被测试导入而参与检查，但基线和最终输出中错误路径均没有非测试源码路径。
4. 以下按任务定义分类：
   - **A 类：0**（主配置 0，非测试源码路径 0）。
   - **B 类：基线 679 个，剩余 581 个**（全部为测试源码中的类型问题）。
   - **C 类：13 个** `TS2307 Cannot find module ...`，见 §4。

合计基线为 692（A=0、B=679、C=13）；剩余为 594（A=0、B=581、C=13）。其中最终文件数含跳过的 plugins 文件按其基线 4 个错误保留在内。

> 报告中的“剩余 594”是 `tsconfig.test.json` 的最终实测值，不是估算值。

## 2. 修复明细（-98）

所有被修改文件在改动前均未出现在工作树既有修改列表中（例外见 §5）。未修改 `tsconfig.json`、`tsconfig.test.json`、CI、依赖清单或他人在制品。

### 2.1 A 类真实源码缺陷：通知服务 `read` 必填问题（11 个测试错误消除）

文件：`src/lib/services/notification.ts`

原签名：

```ts
Omit<Notification, 'id' | 'createdAt'> & { read?: boolean }
```

`Notification.read` 本身是必填的 `boolean`，`Omit` 没有把它从必填类型中移除；后面的 `& { read?: boolean }` 也不能把已有必填属性改成可选。服务实现运行时会把缺省值写入 `read: false`，所以这是类型意图与运行时行为不一致，而不是测试写错。

修复为：

```ts
Omit<Notification, 'id' | 'createdAt' | 'read'> & { read?: boolean }
```

定向测试配置复验：`src/lib/services/__tests__/notification-service.regression.test.ts` 从 11 个错误降为 0。

### 2.2 `NODE_ENV` 只读声明冲突（实际消除 29 个 TS2540；另见第 3 节错误码表）

根因：Next.js 的全局环境类型声明把 `process.env.NODE_ENV` 表示为只读字面量联合。测试需要按用例切换 `development`/`production`/`test`（部分用例还会用 `staging`/`qa-unknown` 覆盖未知环境分支），在测试代码中直接赋值会得到 `TS2540`；删除只读属性会得到 `TS2704`。

新增测试辅助：`src/lib/testing/env.ts`

- `writableEnv()` 返回同一个 `process.env` 对象，但类型收窄为 `Record<string, string | undefined>`；没有复制对象，也没有 `any`/`unknown` 双重断言。
- `setNodeEnv`/`captureNodeEnv` 是带恢复语义的辅助 API；本次既有测试主要使用 `writableEnv()`，以保持原有保存/恢复代码不变。

实际改造的测试文件（只把 NODE_ENV 的写入/删除改走该可写视图，读取仍可读 `process.env.NODE_ENV`）：

- `src/lib/__tests__/T841-global-error-handlers.test.ts`
- `src/lib/__tests__/T881-error-handler.test.ts`
- `src/lib/db/__tests__/T825-db-index-unified.test.ts`
- `src/lib/db/__tests__/query-cache-modules.test.ts`
- `src/lib/logger/__tests__/T190-logger-sanitize-array-circular.test.ts`
- `src/lib/monitoring/__tests__/sentry-test-utils.test.ts`
- `src/lib/react-compiler/__tests__/config-extra.test.ts`
- `src/app/api/a2a/jsonrpc/__tests__/route.test.ts`：同时删除三处现成 `@ts-expect-error`，改为可写 env 视图；没有新增任何豁免指令。

### 2.3 t734 工作流版本接口测试夹具（50 个错误消除）

文件：`src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts`

原问题：

1. 参数帮助函数返回 `Promise<Record<string,string>>`，而各路由的 `RouteParams` 要求具体必填键；字面量对象因此无法被证明满足对应路由参数形状。
2. 请求体对象与 DOM `RequestInit`/`BodyInit` 的交叉类型冲突，并且 DOM `RequestInit` 与 Next.js `NextRequest` 构造参数类型不一致。

修复：

- 参数帮助函数改为泛型 `<T extends Record<string,string>>(o: T)`，保留每个调用点的字面量键集合。
- 请求初始化参数类型改为 `ConstructorParameters<typeof NextRequest>[1]` 去除 `body` 后再交集 `{ body?: unknown }`；内部仍只做 JSON 序列化，并用 `Headers` 构造请求头。
- 该文件原本就已有 60 个运行时测试失败；改动前后均失败 60/60，失败内容与路由期望（401 vs 404）一致，未由本次类型修改引入。该文件无类型错误残留，但运行时失败需要另行处理，本次不归因于类型修复。

### 2.4 其他明确、局部的测试类型注解修复（5 个错误消除）

- `src/components/__tests__/T775EmptyStateDataExportBackup.test.tsx`：`JSX.Element` 改为 `React.JSX.Element`，消除 React 19 已移除的全局 `JSX` 命名空间引用。
- `src/i18n/__tests__/request.test.ts`：导入路径 `../request.ts` 改为 `../request`，消除 `TS5097`。
- `src/lib/cache/distributed/__tests__/T878-RedisClusterClient.test.ts`：给已在运行时使用的 `rawGetSet` 状态补上显式布尔字段，删除两处 `h.state as unknown as { rawGetSet?: boolean }`；该文件其余 7 个构造器 mock 签名错误未动。
- `src/lib/rate-limit/__tests__/storage.test.ts`：删除 `FakeRedis` 中从未赋值/读取、却触发 `strictPropertyInitialization` 的幽灵 `getStats` 字段；没有给测试对象补造运行时方法。

## 3. 基线与剩余分布

### 3.1 按错误码

| 错误码 | 基线 | 剩余 | 变化 | 说明 |
|---|---:|---:|---:|---|
| TS2345 | 183 | 131 | -52 | 参数类型不匹配；含 t734 的 45 个、通知的 11 个及 RequestInit 交叉问题。未修部分主要是测试夹具、mock 与真实签名不一致，不能靠放宽类型安全地批量消除。 |
| TS2322 | 55 | 51 | -4 | 类型不可赋值；t734 的 BodyInit 相关 4 个已消除。 |
| TS2493 | 43 | 43 | 0 | 元组越界访问集中在 mock 调用记录；需要逐一核对夹具签名和断言意图。 |
| TS2339 | 35 | 35 | 0 | 属性不存在；需要判断是测试笔误还是真实 API 漂移。 |
| TS2540 | 33 | 4 | -29 | `NODE_ENV` 只读赋值已在非 plugins 范围解决；剩余 4 个位于跳过的 plugins 测试文件。 |
| TS2349 | 32 | 32 | 0 | 表达式不可调用；常见于 mock 构造器/函数签名与调用方式不一致。 |
| TS2532 | 29 | 29 | 0 | 对象可能为 undefined，需要逐点补窄化/可选链。 |
| TS18048 | 28 | 28 | 0 | 变量可能为 undefined。 |
| TS2739 | 23 | 23 | 0 | 对象字面量缺少目标类型属性。 |
| TS2353 | 22 | 17 | -5 | 多余属性；t734 的 5 个对象字面量错误已随 `BodyInit` 修复消除。 |
| TS7006 | 22 | 22 | 0 | 隐式 any；需逐一根据回调上下文补真实类型，不能统一填 `unknown` 糊过去。其余隐式 any 未在本轮处理。 |
| TS18046 | 21 | 21 | 0 | `unknown` 类型值需要窄化。 |
| TS2558 | 18 | 18 | 0 | 泛型实参数量不符（包括 memo 包装的泛型组件、缓存类泛型等）；需要改源码导出签名或测试导入方式，不能只改调用点。 |
| TS2554 | 17 | 17 | 0 | 实参数量不符。 |
| TS2786 | 13 | 13 | 0 | JSX 组件返回类型/组件类型问题，集中在错误边界测试夹具组件。 |
| TS2307 | 13 | 13 | 0 | C 类模块解析，见 §4。 |
| TS2344 | 13 | 13 | 0 | 泛型约束/类型参数不匹配。 |
| TS2352 | 10 | 10 | 0 | 有意转换不安全；需要逐处判断是测试夹具替换还是断言转换。 |
| TS2741 | 9 | 9 | 0 | 缺少必填属性。 |
| TS2559 | 9 | 9 | 0 | 接口无公共属性/不可用类型形态。 |
| TS2769 | 7 | 7 | 0 | 无匹配重载。 |
| TS2749 | 7 | 7 | 0 | 把值当类型使用；需要导入类型或 `typeof`，但涉及构造器/实例类型语义，本轮未批量处理。 |
| TS2348 | 6 | 6 | 0 | 值不是可调用/可构造类型。 |
| TS2722 | 5 | 5 | 0 | 可能为 undefined 的值被调用。 |
| TS2704 | 4 | 4 | 0 | 删除只读属性错误仍存在于被跳过的 plugins 测试文件；本次未修改该文件。 |
| TS18047 | 4 | 4 | 0 | 可能为 null 的值需要窄化。 |
| TS2790 | 4 | 4 | 0 | `delete` 操作符作用于不可选属性。 |
| TS7053 | 4 | 4 | 0 | 索引类型不安全。 |
| TS2503 | 3 | 2 | -1 | 全局 JSX 命名空间缺失；已修 1 处，剩余 2 处未动。 |
| TS2578 | 3 | 3 | 0 | 未使用的 `@ts-expect-error`；未删除，因为删除指令可能改变覆盖意图且不在低风险范围内。 |
| TS2737 | 3 | 3 | 0 | 目标低于 ES2020 时 BigInt 字面量不可用，属于配置/目标版本问题（C 类管理）。 |
| TS2635 | 2 | 2 | 0 | 类型参数不适用于任何签名。 |
| TS2698 | 2 | 2 | 0 | 展开仅允许来自对象类型。 |
| TS2538 | 2 | 2 | 0 | switch/literal 比较类型问题。 |
| TS5097 | 1 | 0 | -1 | `.ts` 扩展已移除。 |
| TS2551 | 1 | 0 | -1 | `rawGetSet` 已补真实字段。 |
| TS2367 | 1 | 1 | 0 | 无重叠比较。 |
| TS2740 | 1 | 1 | 0 | 数组/元组类型不匹配。 |
| TS2459 | 1 | 1 | 0 | 模块本地声明未导出；需要决定改导出还是改导入源。 |
| TS2564 | 1 | 0 | -1 | 幽灵字段已删。 |
| TS2347 | 1 | 1 | 0 | 未重新断言的非限定导入。 |
| TS2351 | 1 | 1 | 0 | 表达式不可构造。 |

### 3.2 剩余错误最多的文件

| 剩余错误 | 文件 |
|---:|---|
| 22 | `src/lib/mcp/__tests__/mcp-registry-coverage.test.ts` |
| 19 | `src/lib/rate-limiting-gateway/__tests__/memory-adapter.test.ts` |
| 18 | `src/lib/db/query-builder/__tests__/query-executor-cache.test.ts` |
| 18 | `src/lib/middleware/__tests__/T834-api-error-logging.test.ts` |
| 17 | `src/components/Collaboration/RemoteCursor/__tests__/T926-remote-cursor.test.tsx` |
| 17 | `src/lib/health-monitor/__tests__/t681-health-a.test.ts` |
| 17 | `src/lib/keyboard-shortcuts/t654-keyboard-shortcuts.test.ts` |
| 15 | `src/lib/auth/__tests__/middleware-rbac-coverage.test.ts` |
| 14 | `src/lib/export/utils/__tests__/field-helpers.test.ts` |
| 13 | `src/components/__tests__/T773ErrorBoundaryWrapper.test.tsx` |
| 13 | `src/lib/monitoring/__tests__/T814-memory-optimizer.test.ts` |
| 13 | `src/lib/t729-lib-utils-coverage.test.ts` |

这些文件中的错误大多不是单点笔误，而是测试夹具模拟的 API 形状已与当前源码类型不一致。需要逐文件核对被测 API 与断言意图后修复，不能用批量 `any`、删除断言或放宽配置掩盖。

## 4. C 类（模块解析 / 第三方或配置问题）：13 个，未擅自安装依赖或改配置

`TS2307` 明细：

- `src/components/ai-report/__tests__/ReportExporter.test.tsx`：`Cannot find module '../../types'`
- `src/lib/log-aggregator/search/__tests__/T816-search-api.test.ts`：`Cannot find module '../../../types.js'`
- `src/lib/permissions/__tests__/repository-init-guard.test.ts`：`Cannot find module '../repository?retry-case'`
- `src/lib/t729-lib-utils-coverage.test.ts`（9 个）：`./pricing`、`./detail-view`、`./list-price`、`./currency-rates`（2）、`./currency`、`./cj-tracking`、`./cj-detail`、`./cj-data`、`./shop-db`

处理建议（交主代理决定）：

1. `t729` 的相对模块看起来已不存在或被移动；应先由文件所有者确认是恢复模块、改导入路径为当前真实路径，还是删除已失效测试。不要为了让 `tsc` 变绿而新建空模块。
2. `types` / `types.js` 需要确认导出文件是否迁移、大小写或扩展名是否应改为当前路径。
3. `../repository?retry-case` 是带查询串的测试导入；TS 模块解析不识别查询串，需由测试所有者改为 Vitest 支持的代码路径或模块 mock 注册方式。不要通过改 tsconfig 的模块解析规则绕过。
4. `TS2737`（BigInt 字面量目标版本）和 `TS2558` 中部分泛型签名问题涉及编译目标/库版本配置；本任务按要求没有改 `tsconfig` 或依赖。若确要处理，应另开配置变更评审，并同时验证 Node/Next/React 版本兼容性。

## 5. 跳过的文件与原因

### 5.1 按工人边界跳过（工作树既有在制品）

以下文件/目录在开始前已被其他 worker 修改或为未跟踪在制品，本次没有编辑、暂存、stash、commit 或删除：

- `src/app/sitemap.ts`
- `src/lib/seo/metadata.ts`
- `src/lib/plugins/**`（含 `PluginSandbox.ts`、`config.ts`、`marketplace/PluginValidator.ts` 及相应测试）
- `scripts/**`
- `next-env.d.ts`
- `tests/smoke-20261212.py`
- 未跟踪的 `src/lib/backup/__tests__/R193B-*.test.ts`、`src/lib/plugins/__tests__/T962-plugin-validator-fix.test.ts`、`src/test/seo/T961-sitemap-locale.test.ts` 等

注意：`src/lib/plugins/__tests__/plugin-config-t558.test.ts` 初次复核时也不在已修改列表中，但因位于正由其他 worker 持续修改的 `src/lib/plugins/**` 范围内，复核时已恢复原样并计入“剩余 4 个”而非修复数，避免与对方工作冲突。

### 5.2 已知但未修的原因

- 剩余 594 的构成已在 §3 全列。
- t734 的运行时 60 个失败是既有行为（改动前后一致），不是本轮类型修复引入的问题；已在 §2.3 说明，不把运行时失败误报为类型收敛成果。
- `SearchFilter` 的 memo 泛型擦除（4 个 TS2558）和 `MemoryAwareLRUCache` 的双泛型签名（13 个 TS2558）需要改动已导出源码的公开类型形状。虽然不改运行时行为，但可能影响所有调用点；本轮只报告，不在低风险范围内强行改导出签名。
- 三个未使用的 `@ts-expect-error`（TS2578）没有删除：删除指令本身表面上安全，但需确认原作者为何添加；本任务要求不新增豁免，也避免顺手改动他人测试意图。
- 大量 TS2345/TS2339/TS2493/TS2349 是真实的测试夹具漂移。逐个修复需要理解被测 API 的当前签名和断言目的；用批量强制类型或删断言会破坏测试价值。

## 6. CI 结论

CI 的 `typecheck` job（`.github/workflows/ci.yml`）只运行：

```yaml
- name: TypeScript 检查
  run: npm run type-check
```

`package.json` 中 `type-check` 是 `tsc --noEmit`，使用默认 `tsconfig.json`；该配置排除测试文件。实测返回 0 错误、退出码 0。

因此：

- **剩余 594 个 `tsconfig.test.json` 错误不阻塞当前 CI 的 typecheck job。**
- 若将来把 CI 改为运行 `npm run type-check:test`，当前测试配置会失败；那是一次需要单独评审的 CI 策略变更，不应在本任务中直接开启。
- `tsc -p tsconfig.test.json` 的退出码为 2（有错误时 TypeScript 的常规退出码），这与 CI 未运行该配置并不矛盾。

## 7. 本次验证

- `npm run type-check`：通过，0 错误。
- `npx tsc --noEmit -p tsconfig.test.json`：基线 692 → 最终 594（-98）。
- 定向运行已改测试文件：
  - `src/i18n/__tests__/request.test.ts`：10 passed
  - `src/lib/cache/distributed/__tests__/T878-RedisClusterClient.test.ts`：48 passed
  - `src/components/__tests__/T775EmptyStateDataExportBackup.test.tsx`：44 passed
  - `src/lib/rate-limit/__tests__/storage.test.ts`：23 passed
  - 合计 125 passed
- NODE_ENV 相关文件定向类型检查无错误；此前全量运行显示这些文件在类型层面已清零（其中 `src/app/api/a2a/jsonrpc/__tests__/route.test.ts` 基线本身就没有类型错误，本次只是删除了原有豁免指令并替换实现）。
- t734 定向运行时测试改动前后均为 60 failed（既有失败，非本轮引入），类型错误已清零。

## 8. 提交文件清单（仅本任务文件）

本次应提交的路径：

- `src/lib/services/notification.ts`
- `src/lib/testing/env.ts`（新增）
- `src/app/api/a2a/jsonrpc/__tests__/route.test.ts`
- `src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts`
- `src/components/__tests__/T775EmptyStateDataExportBackup.test.tsx`
- `src/i18n/__tests__/request.test.ts`
- `src/lib/__tests__/T841-global-error-handlers.test.ts`
- `src/lib/__tests__/T881-error-handler.test.ts`
- `src/lib/cache/distributed/__tests__/T878-RedisClusterClient.test.ts`
- `src/lib/db/__tests__/T825-db-index-unified.test.ts`
- `src/lib/db/__tests__/query-cache-modules.test.ts`
- `src/lib/logger/__tests__/T190-logger-sanitize-array-circular.test.ts`
- `src/lib/monitoring/__tests__/sentry-test-utils.test.ts`
- `src/lib/rate-limit/__tests__/storage.test.ts`
- `src/lib/react-compiler/__tests__/config-extra.test.ts`
- `docs/reports/R196-G-typescript-baseline.md`（本报告）

临时文件 `tsconfig.gtmp.json`、`scripts/.r196g-tc.sh` 不提交，提交前删除。
