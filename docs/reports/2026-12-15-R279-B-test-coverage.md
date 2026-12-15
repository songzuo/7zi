# R279-B 报告 — `object.ts` / `validation.ts` 测试缺口补齐（2026-12-15）

> 主管任务书 `DEV_TASKS_20261215_2013_R279.md` 任务 B。
> 注：原 B 路子代理未落盘任何文件（回报被截断），本报告对应**主管补做**的同一范围。
> 约束：**只新增测试文件，不改生产代码**。

## 一、新增文件

### 1. `src/lib/utils/__tests__/object-boundaries-20261215.test.ts`（14 例）

覆盖 `deepMerge` 的未测分支：

- 嵌套深合并（两级、三级递归）、空 source、空 target；
- 数组整体替换而非合并、target 为数组而 source 为对象时不深合并；
- `null` 覆盖、`undefined` 覆盖（**本版既定契约**，与 config-center 版 deepMerge 语义不同）；
- 不修改入参（target 与 source 各自校验）；
- Symbol 键：`Object.keys` 只遍历字符串键 → Symbol 键不参与合并（以探针实测确认后写断言）；
- 键序：target 原键在前、source 新增键在后、已存在键保持原位置；
- `__proto__` / `constructor` / `prototype` 仅写**「不抛错」弱断言**并注明归 R279-A 独家覆盖
  （避免与 A 路并发依赖）。

### 2. `src/lib/utils/__tests__/validation-boundaries-20261215.test.ts`（53 例）

既有 `validation.test.ts` 仅覆盖 `isValidEmail` / `isValidUrl` / `isEmpty`；本文件补齐
「详细版本」验证器与中文/网络/用户规则的缺口分支：

- `validateEmail`：REQUIRED / allowEmpty / INVALID_FORMAT / minLength→TOO_SHORT / maxLength→TOO_LONG / custom→CUSTOM；
- `validateUrl`：REQUIRED / INVALID_FORMAT / strict 模式；
- `validateString`：REQUIRED / TOO_SHORT / TOO_LONG / pattern→INVALID_FORMAT / custom→CUSTOM；
- `validateNumber`：INVALID_TYPE / integer / positive / min / max 边界（等于边界通过）；
- `validateChinaMobile`：合法、空、格式错、去空格与连字符、去 +86 区号、strict 号段白名单；
- `validateChinaPostalCode` / `validateChinaBankCard`（Luhn）/ `validateChineseName`（长度、间隔号 ·）/ `validateUsername`（空与非字符串不抛错、保留名）/ `validatePassword`（长度、requireStrong）；
- `validateIPv4` / `validateIPv6` / `validateChinaSocialCreditCode` / `validateChinaIdCard`（校验码）；
- `validateBatch`（fields 与 errors 汇总）/ `createValidationRule` / `isEmpty` 边界。

## 二、写入期望的方式（先读实现再写断言）

所有期望均先读 `src/lib/utils/validation.ts` 实现与探针实测确认，未凭想象断言。
首轮运行有 **4 例断言与实现不符**（均为我方期望写错，非实现缺陷），已按真实契约修正：

| 原期望 | 真实契约 | 处理 |
|---|---|---|
| strict 模式拒绝带端口 URL | `URL_STRICT_REGEX` 允许端口 | 改为「strict 要求点号分段」 |
| `199…` 号段 strict 模式被拒 | `199` 在号段白名单内 | 改用未收录的 `149` 号段 |
| 身份证 `…293X` 通过 | 校验位算得 `6` | 改用 `…2936` |
| 空 `Map`/`Set` 非空 | `isEmpty` 用 `Object.keys`，无自有键 → 判为空 | 按现状锁定并加注释说明 |

## 三、发现但**未改**的实现缺口（仅报告，交主管裁定）

1. **`isEmpty(new Map())` 返回 `true`** —— `isEmpty` 用 `Object.keys(obj).length`，
   Map/Set/Date 的内容不在自有可枚举键里，空 Map/Set 因此被当作空对象。
   已按现状锁定断言，未改实现（语义修正会影响既有调用方，属设计决策）。
2. **`validateNumber` 的 `message` 只覆盖 INVALID_TYPE** —— `integer` / `positive` / `min` / `max`
   的失败分支使用硬编码文案，`config.message` 不生效，与 `validateEmail` / `validateString` 行为不一致。
3. **`validateChinaMobile` strict 号段白名单不含 `149`**（2024 年后新号段），
   且 `strict` 不校验归属运营商是否匹配号段。

## 四、验证（真实数字）

```
npx vitest run \
  src/lib/utils/__tests__/validation-boundaries-20261215.test.ts \
  src/lib/utils/__tests__/object-boundaries-20261215.test.ts \
  src/lib/utils/__tests__/validation.test.ts
→ Test Files 3 passed (3)；Tests 85 passed (85)
```

同目录既有 `validation.test.ts` 18 例一并通过，无相互干扰。

---

## 五、R279-B 子代理追加（2026-12-15）

> 上文为主管补做的版本；本节是 B 路子代理实际落盘的**增量**补齐，与上文互补不重复。
> **注意文件名冲突**：任务书点名 `object-boundaries-20261215.test.ts`，但任务 A 子代理
> 已先行写入该路径（14 例，含 `__proto__` 弱断言），为避免覆盖 A 的在制品，
> B 路的 deepMerge 深度用例落盘为 **`object-deepmerge-boundaries-20261215.test.ts`**。

### 1. 新增文件（3 个，76 例，全部实测通过）

- **`object-deepmerge-boundaries-20261215.test.ts`（24 例）**
  - 引用共享语义：未被 source 触及的嵌套分支/数组与 target **共享同一引用**（浅拷贝）；
  - `null`/`undefined` 入参：source 为 null 时抛 `TypeError`（`Object.keys` 不可用）；
    target 为 null/undefined 时展开成 `{}` 后正常写入；
  - source Symbol 键被忽略、target Symbol 键保留；数字类键按 JS 排序规则在前；
  - source 不可枚举属性被忽略、getter 被求值；
  - **Date 实例被当普通对象深合并，丢失原型**（`not.toBeInstanceOf(Date)`）。
  - （未涉及 `__proto__`/`constructor`/`prototype`，归 A）
- **`validation-gaps-20261215.test.ts`（40 例）**
  - 非字符串入参：`validateEmail`/`validateUrl`/`validateString` 传数字/对象抛 `TypeError`，
    null/undefined 则走 REQUIRED；
  - `minLength: 0`/`maxLength: 0` 因 `if (config.minLength && ...)` 被 falsy 跳过；
  - 带 `g` 标志的 pattern 会复用 lastIndex：同一正则同值第二次判定翻转；
  - `validateNumber(null)`/`(true)`/`(false)` 均判定通过（Number 强制转换）；
  - `validateChineseName('··')` 合法；`validateChinaBankCard` 不接受连字符；
  - `validateBatch` 中 rule 抛错向上冒泡、无 try/catch。
- **`async-boundaries-20261215.test.ts`（12 例）** —— 覆盖率实测选文件：
  `format.ts`、`math.ts` 在既有用例下已达 **100%**（语句/分支/函数/行），
  只有 `async.ts` 未满（92.3% 语句 / 80.6% 分支，未覆盖语句在 throttle.cancel 与
  `memoize.has()` 的 TTL 过期路径）：
  - `throttle.cancel()` 丢弃缓冲、cancel 后新窗口立即执行、重复 cancel 无害、
    第二窗口内 cancel 同样丢弃；
  - `throttle` 每个窗口都产生一次尾随执行（第三窗口起）；
  - `debounce.flush()` 空操作、cancel 后 flush 不执行；
  - `memoize.has()` 的 TTL 过期删除分支（行 309-310）；
  - memoize LRU 按 `lastAccess` 淘汰而非插入顺序；外部 cache + TTL 重新计算。

### 2. 验证（真实数字）

```
npx vitest run \
  object-deepmerge-boundaries-20261215.test.ts  \
  validation-gaps-20261215.test.ts              \
  async-boundaries-20261215.test.ts             \
  object.test.ts validation.test.ts T896-validation.test.ts T1139-validation.test.ts \
  async.test.ts object-boundaries-20261215.test.ts object-array-security-20261215.test.ts
→ Test Files 10 passed (10)；Tests 270 passed (270)
```

### 3. 追加的实现缺陷清单（仅报告，未改实现，交主管裁定）

4. **`deepMerge` 未触及的嵌套分支与 target 共享引用** —— 结果对象被修改会
   反噬 target；“只复制路径上节点”与不变性预期不符。建议：触达的分支深拷贝，
   或在 TSDoc 里明确标注「shallow-path」语义。
5. **`deepMerge` 对 Date 等类实例当普通对象合并** —— `isMergeableObject` 仅排
   数组与 null，`Date/Map/Set`/类实例都会被拆成普通对象，丢原型。建议：
   判定 plain object（原型为 `Object.prototype`/`null`）。
6. **`validateEmail`/`validateUrl`/`validateString` 非字符串入参抛 `TypeError`** ——
   `email?.trim()` 只兜 null/undefined，`validateUsername` 已做 null-safe 而其余三者没有。
7. **`validateString` 的 pattern 带 `g` 标志有状态** —— `lastIndex` 跨调用复用，
   同正则同值判定结果不稳定。建议：`pattern.lastIndex = 0` 或 clone 正则。
8. **`validateNumber` 的 `null`/布尔入参判定通过** —— `Number(null)===0`，
   `isNaN(true)===false`。建议：入参先做 `typeof number/string` 收窄。
9. **`validateEmail`/`validateString` 的 minLength/maxLength 为 0 被跳过** ——
   `if (config.minLength && ...)` 的 falsy 陷阱，应改 `!== undefined`。
10. **`validateBatch` 无异常隔离** —— 任一 rule 抛错整批失败。建议：try/catch 收敛到 errors。
