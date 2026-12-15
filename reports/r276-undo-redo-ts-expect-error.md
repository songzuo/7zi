# R276 — `src/lib/undo-redo/middleware.ts` `@ts-expect-error` 集群分析报告

**日期**: 2026-12-15
**任务**: R276（子代理），原计划"逐条删掉 10 处 `@ts-expect-error`"
**结论**: **未提交任何代码改动**（按主代理指令收尾）。本文件为**问题定性 + 后续真修复方案**。
**生产文件状态**: `src/lib/undo-redo/middleware.ts` **保持原样，diff 为空**，10 处 `@ts-expect-error` 全部仍在。

---

## 0. 本轮实际动作

| 动作 | 结果 |
|---|---|
| 删除探针文件 `src/hooks/__probe.test.ts` | ✅ 已删除 |
| 删除探针目录 `.probe-r275A/` | ✅ 已删除 |
| 修改 `src/lib/undo-redo/middleware.ts` | ❌ 未改动（已回滚至干净状态，`git diff --stat` 为空） |
| `npx tsc --noEmit`（主配置，当前代码） | ✅ exit 0 |
| `npx vitest run src/lib/undo-redo/` | ✅ 5 文件 / **157 用例全部通过** |
| commit / push | ❌ 无 |

### 关键复现结论（供后续单直接采信）

"裸摘除 10 处 `@ts-expect-error` 注释"会得到 **9 个真实类型错误**（`tsc --noEmit --incremental false` 实测）：

```
middleware.ts(137,18): error TS2345: Argument of type 'Get<Mutate<StoreApi<T>, Mps>, "setState", never>'
  is not assignable to parameter of type
  'Get<Mutate<StoreApi<T>, [...Mps, ["zustand/undo-redo", never]]>, "setState", never>'.
middleware.ts(232,11): error TS2769: No overload matches this call.
middleware.ts(262,11): error TS2769: No overload matches this call.
middleware.ts(362,15): error TS2556: A spread argument must either have a tuple type or be passed to a rest parameter.
middleware.ts(369,13): error TS2556: (同上)
middleware.ts(375,13): error TS2556: (同上)
middleware.ts(382,13): error TS2556: (同上)
middleware.ts(387,11): error TS2556: (同上)
middleware.ts(419,21): error TS2345: Argument of type '(...args: unknown[]) => void'
  is not assignable to parameter of type
  'Get<Mutate<StoreApi<T>, [...Mps, ["zustand/undo-redo", never]]>, "setState", never>'.
```

（行号为"摘除注释后"的行号，对应原文件 137 / 233 / 264 / 365 / 373 / 380 / 388 / 394 / 428。）

**因此这不是"加个断言"能解决的活儿** —— 它要求重做整个 middleware 的类型建模。下面逐条定性。

---

## 1. 根因：为什么这个 middleware 的 `set` 是"不可用类型"

### 1.1 当前的类型骨架

```ts
type UndoRedoImpl = <
  T,
  Mps extends [StoreMutatorIdentifier, unknown][] = [],
  Mcs extends [StoreMutatorIdentifier, unknown][] = [],
>(
  f: StateCreator<T, [...Mps, ['zustand/undo-redo', never]], Mcs>,
  config?: UndoRedoMiddlewareConfig<T>
) => StateCreator<T, Mps, [['zustand/undo-redo', never], ...Mcs]>

export const undoRedoImpl: UndoRedoImpl = (f, config = {}) => { ... }
```

关键问题：**实现体直接用"公开的复杂泛型签名"做上下文类型（contextual typing）**。

于是在 `return (set, get, api) => { ... }` 内部，`set` 的类型被推导为：

```ts
Get<Mutate<StoreApi<T>, [...Mps, ['zustand/undo-redo', never]]>, 'setState', never>
```

其中：
- `Mps` 是**未决的泛型元组参数**；
- `Mutate<S, Ms>` 是递归条件类型（`Ms extends [] ? S : Ms extends [[infer Mi, infer Ma], ...infer Mrs] ? ... : never`）；
- `Get<K extends keyof T ? T[K] : F>` 在 `Mutate<...>` 尚未坍缩时，`keyof Mutate<...>` 同样未决。

结果：`set` 落到 TS 手里是一个**延迟求值（deferred）的条件/索引类型**，它既不是具体的 `SetStateInternal<T>`，也拿不到 `.call`/`.apply` 的签名元信息。所有报错都由这一个根因派生。

### 1.2 Zustand v5 官方是怎么绕开的（可直接抄的范式）

zustand v5.1.0 自带的 `persist` middleware 的关键写法（`node_modules/zustand/middleware/persist.d.ts` / 官方源码）：

```ts
// 1) 实现体用【简单】签名：Mis/Mos 都是空元组，Mutate 立刻坍缩为 StoreApi<T>
type PersistImpl = <T>(
  storeInitializer: StateCreator<T, [], []>,
  options: PersistOptions<T, T>,
) => StateCreator<T, [], []>

// 2) 实现体内部拿到的 set 就是一个【具体的】SetStateInternal<T>
//    => set(...(args as Parameters<typeof set>)) 合法
// 3) 在导出边界一次性把【简单】类型抬升为【公开复杂】类型
export const persist = persistImpl as unknown as Persist
```

`devtools` / `redux` 同理：实现体简单、边界 `as unknown as` 抬升。

> **这正是本文件应该采用的建模方案**。当前 `undoRedoImpl` 反其道而行 —— 实现体直接顶着公开复杂类型写，等于把 zustand 自己刻意规避的未决泛型全揽了下来。

---

## 2. 逐条定性（10 处）

### A 类：初始 state 与历史快照（4 处）— `TS2345` / `TS2769`

| 原行号 | 代码 | 真实类型问题 |
|---|---|---|
| **137** | `present: f(set, get, api)` | `f` 的形参类型是 `StateCreator<T, [...Mps, ['zustand/undo-redo', never]], Mcs>`，其 `set` 形参为 `Get<Mutate<StoreApi<T>, [...Mps, ['zustand/undo-redo', never]]>, 'setState', never>`；而当前作用域的 `set` 来自 `StateCreator<T, [...Mps, ...], Mcs>`，少了最后一段 mutator ⇒ **两个 `Mutate` 结果不同，类型不可赋值**（TS2345）。<br>注释写的"unknown to T"是**误判**：真正的原因不是 T 未知，而是 **mutator 链不一致**（少了 `'zustand/undo-redo'` 一段）。 |
| **233** | `set(previous)` | `previous` 来自 `history.past`，而 `history` 声明为 `HistoryState`（默认 `T = unknown`）⇒ `previous: unknown`。`set` 是 `SetStateInternal<T>` 的**重载联合**（两个 `_(...)` 签名），`unknown` 既不匹配 `T | Partial<T> | {...}` 也不匹配 `T | {...}` ⇒ **重载解析失败**（TS2769）。 |
| **264** | `set(next)` | 同上，`next: unknown`。 |
| **394 附近** | `set(imported.present)`（无 expect-error，但同源） | `imported: HistoryState` ⇒ `present: unknown`，同一问题。 |

**正解**：
- `history` 改成 `HistoryState<T>`（泛型化），`past`/`present`/`future` 全部是 `T`；
- `T` 收窄为 `T extends object`（`HistoryState<T>` 的快照要 spread、要 `Partial<T>`、`object` 约束能让 `Partial<T>` / 展开语义成立）；
- `set(previous)` 在 `T extends object` 下匹配 `Partial<T>` 重载 ⇒ TS2769 消失。

### B 类：`set(...args)` 展开（5 处）— `TS2556`

| 原行号 | 场景 |
|---|---|
| **365** | 动作被 `excludeActionTypes` 排除 → 直接透传 |
| **373** | `shouldRecordAction` 返回 false → 直接透传 |
| **380** | 正在 undo/redo 中 → 直接透传 |
| **388** | `skipNextPush` → 直接透传 |
| **394** | 正常应用变更（主路径） |

**真实类型问题**：`set` 的类型 `SetStateInternal<T>` 是

```ts
type SetStateInternal<T> = {
  _(partial: T | Partial<T> | { _(state: T): T | Partial<T> }['_'], replace?: false): void
  _(state: T | { _(state: T): T }['_'], replace: true): void
}['_']
```

即**两个重载签名的联合**，不是"带 rest 参数的单一函数"。展开 `unknown[]` 进去时，TS 要求目标形参是 **tuple 类型或 rest 参数**，重载联合两者都不是 ⇒ **TS2556**。

这 5 处是**同构**的，可以一次性根治。

**正解（zustand 官方同款）**：

```ts
set(...(args as Parameters<typeof set>))
```

`Parameters<typeof set>` 在重载类型上取**最后一个重载**的形参元组 `(state: T | { _(state: T): T }, replace: true)`，于是展开调用能匹配上重载 #2。**运行时无差异**（只是把 `replace` 的存在性在类型层面"说谎"成 `true`，实际转发的是原始 args）。

> ⚠️ 但 `Parameters<typeof set>` 只在 `set` 是**具体函数类型**时可用。当前 `set` 是延迟条件类型，`typeof set` 不满足 `Parameters` 的约束 `(...args: any) => any` ⇒ 直接照抄会再报错。**所以 B 类的修复必须以 A 类/根因的修复为前提**（先把实现体签名换成 `StateCreator<T, [], []>` 简单形式，让 `set` 坍缩成 `SetStateInternal<T>`）。

### C 类：最终 store 创建（1 处）— `TS2345`

| 原行号 | 代码 |
|---|---|
| **428**（427 是残留的重复注释行） | `const store = f(wrappedSet, get, api)` |

**真实类型问题**：`wrappedSet` 声明为 `(...args: unknown[]) => void`。而 `f` 期望的 `set` 形参是 `Get<Mutate<StoreApi<T>, [...Mps, ['zustand/undo-redo', never]]>, 'setState', never>`，即具体的重载联合类型。**一个 rest-`unknown[]` 的函数类型无法赋给重载联合** ⇒ TS2345。

注意：这跟"最终 store 创建"（注释里写的）**不是一回事** —— 注释把自己的真实问题写错了。这其实是"**传给下游 initializer 的 wrapped set 签名不兼容**"。

**正解（两条路，推荐第 1 条）**：

1. **让 `wrappedSet` 保持 `SetStateInternal<T>` 的形状**，而不是 `(...args: unknown[]) => void`：
   ```ts
   const wrappedSet = ((...args: unknown[]) => { /* 原有逻辑 */ }) as SetStateInternal<T>
   ```
   这样 `f(wrappedSet, get, api)` 天然通过，且**只需 1 个显式 `as`**（不是 `@ts-expect-error`）。
   若连这一个 `as` 都不想留，可让 `wrappedSet` 直接按重载实现（两条 `_(...)` 重载），但内部逻辑共享要靠私有实现函数 + 重载签名转发，收益不大、复杂度上升。
2. 退一步：`f(wrappedSet as never, get, api)` —— 但这只是把断言换个地方，**不建议**。

### D 类：连带需要处理的隐性 `as never` / `as unknown` 洞（不在 10 处之内，但属同一批）

真修复时应一并清理，否则"清干净了"只是表面：

| 位置 | 代码 | 问题 |
|---|---|---|
| `_syncDerivedState` | `set({...prev, canUndo, ...} as never)` | `as never` 是"类型逃逸口"，直接绕过 `SetStateInternal<T>` 校验。应收窄为 `Partial<T>`（在 `T extends object` 下可行）。 |
| `rawSet` | `set(partial as never)` | 同上。`rawSet` 的入参 `Record<string, unknown>` 与 `Partial<T>` 不兼容。 |
| `shouldRecordAction` | `fullConfig.shouldRecordAction(actionForFilter, currentState as never)` | `config` 是 `UndoRedoMiddlewareConfig<T>` ⇒ 第二参应为 `T`；`currentState` 来自 `stripDerived` ⇒ `Record<string, unknown>`。`as never` 绕过了 `T` 的检查。 |
| `getHistorySnapshot` | `present: history.present ? ({ ...(history.present as object) } as unknown) : undefined` | 返回类型是 `HistoryState`（`unknown`），一旦泛型化为 `HistoryState<T>` 这段可简化。 |
| `stripDerived` | `state as Record<string, unknown>` | 内部辅助，可保留（`unknown` → `Record` 需要断言），但应加显式类型守卫替代裸断言。 |
| `enhancedStore` | `as typeof store & UndoRedoStoreActions` | 结尾整体断言。可用 `Write<>`/`satisfies` 逐步收窄。 |

---

## 3. 推荐的真修复方案（下一步单开）

### 步骤 1：拆分"实现类型"与"公开类型"（zustand persist 范式）—— **关键一步**

```ts
// 公开类型：保留 Mps/Mcs 以支持与其他 middleware 组合
type UndoRedoPublic = <
  T,
  Mps extends [StoreMutatorIdentifier, unknown][] = [],
  Mcs extends [StoreMutatorIdentifier, unknown][] = [],
>(
  f: StateCreator<T, [...Mps, ['zustand/undo-redo', never]], Mcs>,
  config?: UndoRedoMiddlewareConfig<T>
) => StateCreator<T, Mps, [['zustand/undo-redo', never], ...Mcs]>

// 实现类型：Mis/Mos 全部收敛为 []，让 Mutate 立刻坍缩
type UndoRedoImpl = <T extends object>(
  f: StateCreator<T, [], []>,
  config?: UndoRedoMiddlewareConfig<T>,
) => StateCreator<T, [], []>

export const undoRedoImpl: UndoRedoImpl = (f, config = {}) => (set, get, api) => { ... }

// 边界一次性抬升（zustand persist 同款，官方认可）
export const undoRedo = undoRedoImpl as unknown as UndoRedoPublic
```

**收益**：实现体内 `set` 变成**具体的** `SetStateInternal<T>` ⇒ B 类 TS2556 全部可解、C 类 TS2345 可解、A 类 TS2345（mutator 链不一致）可解。

**风险**：公开类型从 `StateCreator<T, [...Mps, ['zustand/undo-redo', never]], Mcs>` 抬升后，调用方 `create<X>()(undoRedo(devtools(...)))` 的推导结果**可能与现状不完全一致** ⇒ 必须跑全量 `tsc` + 全量 vitest 验证，必要时给 `undoRedo` 补一个重载保住原推导。

### 步骤 2：泛型化历史栈

```ts
const history: HistoryState<T> = { past: [], present: f(set, get, api), future: [], ... }
```

配合 `T extends object`，`set(previous)` / `set(next)` 自动匹配 `Partial<T>` 重载。

### 步骤 3：`set(...args)` 透传改用官方写法

```ts
set(...(args as Parameters<typeof set>))
```

### 步骤 4：`wrappedSet` 对齐 `SetStateInternal<T>`

```ts
const wrappedSet = ((...args: unknown[]) => { /* 逻辑不变 */ }) as SetStateInternal<T>
```

### 步骤 5：清理 `as never` 洞

`rawSet` / `_syncDerivedState` / `shouldRecordAction` 的入参改为 `Partial<T>` / `T`，必要时引入**显式类型守卫**（如 `isPlainObject(v): v is Record<string, unknown>`）替代裸 `as`。

### 步骤 6：收尾检查

- `npx tsc --noEmit`（主配置）与 `npx tsc --noEmit -p tsconfig.test.json` 均 exit 0
- `npx vitest run src/lib/undo-redo/` ⇒ 期望 157/157 通过（当前基线已确认为 157 通过）
- `grep -c "@ts-expect-error" src/lib/undo-redo/middleware.ts` ⇒ **0**
- `eslint src/lib/undo-redo/middleware.ts` ⇒ 无 `@typescript-eslint/ban-ts-comment` 告警

---

## 4. 验收标准（供后续单自检）

| 项 | 目标 |
|---|---|
| `@ts-expect-error` 数量 | 10 → **0**（`@ts-ignore` 计数同样必须为 0） |
| 保留的显式 `as` 断言 | ≤ 1（`wrappedSet as SetStateInternal<T>`），且需注释说明 |
| `tsc --noEmit` | exit 0（**必须 `--incremental false` 复跑**，否则增量缓存可能假绿） |
| `tsc --noEmit -p tsconfig.test.json` | exit 0 |
| `vitest run src/lib/undo-redo/` | 157/157 通过（当前已确认基线全绿） |
| 运行时行为 | 零回退：undo/redo 同步性、派生字段 `canUndo/canRedo/*Count` 实时刷新、`shouldRecordAction` / `excludeActionTypes` / `getActionType` 过滤语义、T698 持久化恢复合并语义，全部保持 |

---

## 5. 一句话总结

这 10 处 `@ts-expect-error` **不是 10 个独立的小洞，而是同一个根因的 10 个投影**：`undoRedoImpl` 的**实现体**顶着**公开的复杂泛型签名**（`Mps`/`Mcs` 未决 ⇒ `Mutate` 不坍缩 ⇒ `set` 是延迟条件类型）来写，导致 (a) mutator 链不一致、(b) `unknown` 历史快照、(c) 重载联合不能展开、(d) wrapped set 签名不兼容。真修复必须先**把实现类型与公开类型拆开**（zustand `persist` 官方范式），再逐类消除 —— 不存在"逐条加断言"路径。
