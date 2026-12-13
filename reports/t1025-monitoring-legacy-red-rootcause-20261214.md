# T1025 — monitoring 存量红灯根因收口（2026-12-14）

> 范围：`src/lib/monitoring/__tests__/performance.monitor.test.ts`、
> `src/lib/monitoring/__tests__/performance.config.test.ts`。
> **未修改任何生产代码。**

## 1. `performance.monitor.test.ts`：整文件加载失败（49 个用例从未运行）

基线表现：`SyntaxError: Invalid or unexpected token`，`Test Files 1 failed`、`Tests no tests`
——不是断言失败，是**套件级加载失败**，该文件 49 个用例一个都没跑。

### 定位过程

1. `esbuild` 与 `oxc-parser` 都能解析该文件（`oxc errors: 0`），
   `vite.transformRequest` 也返回 OK —— 排除「语法确实写错」。
2. 关键一步：用 `vite.ssrLoadModule` 拿到运行时异常，并 dump 变换后的产物给
   `node --check`，定位到具体行：

   ```
   /tmp/transformed.mjs:603
       @trackApiPerformance("test-api") async testMethod() {
       ^
   SyntaxError: Invalid or unexpected token
   ```

### 根因

测试文件用了**旧式（legacy）装饰器**语法 `@trackApiPerformance('test-api')`。
`tsconfig.json` 里确实开了 `experimentalDecorators: true`，
但 **Vite 的 oxc 变换不读 tsconfig 的 `experimentalDecorators`**——
它按标准装饰器处理，产出的代码仍带 `@...` 语法，在运行时解析失败。

于是：**整个文件在加载期崩掉，49 个用例全部从未执行**，
`continue-on-error` 把它掩盖成「已知红灯」。

### 修复

装饰器本身就是 legacy 专用（`function (target, propertyKey, descriptor)` 形态），
标准装饰器根本调不起来。改为**按装饰器契约手动包装 descriptor**，
测的是同一份 `trackApiPerformance` 实现逻辑，不改实现、不弱化断言：

```ts
const original = async function () { return { result: 'success' } }
const descriptor = trackApiPerformance('test-api')(
  undefined,
  'testMethod',
  { value: original } as TypedPropertyDescriptor<(...args: unknown[]) => Promise<unknown>>
)
const service = { testMethod: descriptor.value as () => Promise<unknown> }
```

两处（成功路径 / 失败路径）同样处理。

## 2. `performance.config.test.ts`：2 例断言与现行契约不符

| 用例 | 根因 | 处置 |
|---|---|---|
| `shouldReport > should handle boundary cases` | 现行实现 `shouldReport(rate) === (Math.random() < rate)`，**严格小于**；旧用例断言 random 与 rate **相等**时为 true | 改为按严格小于断言：相等 → false，略小 → true |
| `Configuration Validation > should have valid sample rates` | 配置字段实名是 `tracesSampleRate` / `webVitalsSampleRate` / `customMetricsSampleRate`，旧用例解构 `traces` / `webVitals` / `customMetrics` → 均为 `undefined` | 改用真实字段名 |

两处都是**旧测试漂移**，不是生产缺陷。

## 3. 验证

```bash
$ npx vitest run src/lib/monitoring/__tests__/performance.config.test.ts \
                   src/lib/monitoring/__tests__/performance.monitor.test.ts
 Test Files  2 passed (2)
      Tests  122 passed (122)
```

`performance.monitor.test.ts` 从「0 个用例运行」变为 **49/49 全绿**。

## 4. 遗留与影响面

- 本文件的加载失败此前一直存在于基线（`8bd9ae8ed8` 之前的版本同样失败），
  属长期存量；本批首次让它真正跑起来。
- 全仓可能还有别的文件用 legacy 装饰器语法（tsconfig 开了 `experimentalDecorators`
  但 Vite 变换不认）。**本批未全仓扫描**——建议后续用
  `grep -rn "^\s*@[A-Za-z_]" src --include=*.ts --include=*.tsx` 定位，
  逐个改成标准装饰器或手动包装。
- `trackRenderPerformance` 是普通函数（非装饰器），不受影响。
