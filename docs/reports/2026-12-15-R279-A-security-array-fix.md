# R279-A 报告 — `src/lib/utils` 原型污染防护与 `omit` Symbol 键修复（2026-12-15）

> 背景：主管任务书 `DEV_TASKS_20261215_2013_R279.md` 任务 A。
> 注：原 A 路子代理未落盘任何改动（回报被截断在工作区外），本报告对应**主管补做**的同一范围实现。

## 一、缺陷与依据

### 缺陷 1：`deepMerge` 原型污染

- 位置：`src/lib/utils/object.ts`
- 原实现：`const result = { ...target }` 后 `result[key] = sourceValue`（key 取自 `Object.keys(source)`）。
- 风险：`__proto__` 在普通对象上是 `Object.prototype.__proto__` 的 **setter**，
  `result['__proto__'] = value` 会改写结果对象的原型链，而非写入一个普通自有属性；
  `constructor` / `prototype` 可能把恶意对象挂到构造器上，影响下游 `new` 调用。
- 修复：新增 `UNSAFE_KEYS`（`__proto__` / `constructor` / `prototype`）与 `isUnsafeKey()`，
  合并循环内 `if (isUnsafeKey(key)) continue` —— 这三个键**跳过、不写入结果对象**。
- 其余语义**完全不变**：仍保留本版「source 的 undefined 覆盖 target」的既定契约
  （与 `src/lib/config-center/index.ts` 的 deepMerge 语义不同，勿混用）；数组仍整体替换不深合并。

### 缺陷 2：`omit` 丢失 Symbol 键

- 位置：`src/lib/utils/array.ts`
- 原实现：`Object.keys(obj)` 只遍历自有可枚举**字符串**键 → Symbol 键被静默丢弃；
  且 `keys.length === 0` 时走 `{ ...obj }` 展开分支（会复制 Symbol 键），两个分支语义不一致。
- 修复：统一改为 `Reflect.ownKeys(obj)` 遍历，自有 Symbol 键与非枚举字符串键均保留，
  与 `deepClone` / `pick` 的键语义对齐；排除集合仍为 `Set<PropertyKey>`，因此
  **显式传入 Symbol 时也能被排除**。

## 二、测试同步更新

- `src/lib/utils/__tests__/array-boundaries-20261215.test.ts`（上一轮 worker 提交的 pinned 期望）
  原把「omit 丢 Symbol 键」锁成期望行为，与本次修复冲突 → 已同步翻转：
  - `non-empty omit retains symbol keys`：断言保留 Symbol 键；
  - 新增 `omit can drop a symbol key when it is explicitly excluded`；
  - 文件头注释同步说明该 pin 已被有意翻转。
- 新增 `src/lib/utils/__tests__/object-array-security-20261215.test.ts`（9 例）：
  原型污染 5 例（`__proto__` 不改写原型、`constructor`/`prototype` 被跳过、普通键不受影响、嵌套层级同样防护、不修改入参）
  + `omit` Symbol 4 例。

## 三、验证（真实数字）

```
npx vitest run \
  src/lib/utils/__tests__/object-array-security-20261215.test.ts \
  src/lib/utils/__tests__/array-boundaries-20261215.test.ts \
  src/lib/utils/__tests__/array.test.ts \
  src/lib/utils/__tests__/object.test.ts \
  src/lib/utils/__tests__/pure-utils.test.ts
→ Test Files 4 passed (4)；Tests 74 passed (74)
```

## 四、影响面与注意

- `omit` 现在会保留 Symbol 键与**非枚举**自有字符串键：若调用方依赖旧行为（丢弃 Symbol），
  结果对象会多出这些键。仓内已检索 `omit(` 调用点，均为普通 DTO 场景，无 Symbol 键依赖。
- `deepMerge` 跳过高危键后，源对象若**确实**以 `__proto__` 为业务键会丢失该键 —— 这是刻意的安全取舍。
- 未改 `pick` 的「经 `in` 守卫会拾取继承属性」既有语义（已被既有测试锁定，不在本次范围）。
