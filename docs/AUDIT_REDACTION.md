# 审计日志敏感字段自动脱敏（audit-redaction）

> 状态：R285-C 新增能力。**默认关闭**，接入 `AuditService` 不改变任何既有行为。
> 代码：`src/lib/security/audit-redaction.ts`　测试：`src/lib/security/__tests__/audit-redaction-r285.test.ts`

---

## 1. 能力总览

### 1.1 为什么需要

`AuditService.log()` 过去把 `oldValue` / `newValue` / `metadata` **原样** `JSON.stringify` 落库。
业务对象里只要带手机号、邮箱、身份证、银行卡，**明文 PII 就会进入审计表**，
而审计表往往是长期保留、权限较宽、还会被导出 CSV/JSON 的存储 —— 等于复制了一份明文 PII 副本。

本模块提供**面向落库存储**的不可逆遮蔽：在写入审计表之前，按**字段名语义**自动遮蔽敏感值。

### 1.2 函数签名

```ts
export interface RedactionResult {
  value: unknown       // 脱敏后的值（与输入同构）
  redacted: boolean    // 是否发生过任何脱敏
  redactedKeys: string[] // 被脱敏的字段路径，如 'user.phone'、'items.0.email'
}

export function redactAuditValue(
  value: unknown,
  options?: { maxDepth?: number; maskChar?: string }
): RedactionResult
```

### 1.3 参数与返回值

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `value` | `unknown` | — | 待脱敏的值，支持对象 / 数组 / 基本类型 |
| `options.maxDepth` | `number` | `6` | 递归深度上限；超限的值替换为 `'[TRUNCATED]'` |
| `options.maskChar` | `string` | `'*'` | 掩码字符；空串/非法值回落为 `'*'` |

| 返回字段 | 类型 | 说明 |
|---|---|---|
| `value` | `unknown` | 脱敏后的新值；**输入对象永不被修改** |
| `redacted` | `boolean` | 是否命中过任何敏感字段 |
| `redactedKeys` | `string[]` | 被脱敏字段的**点分路径**（数组元素用数字下标） |

### 1.4 其他导出

| 导出 | 说明 |
|---|---|
| `SENSITIVE_FIELD_NAMES` | 敏感字段名白名单（只读数组，小写形式） |
| `isSensitiveKey(key)` | 判定单个 key 是否敏感 |
| `maskSensitiveString(value, maskChar?)` | 单个字符串的遮蔽口径 |
| `REDACTED_MARKER` / `TRUNCATED_MARKER` / `CIRCULAR_MARKER` | 三种标记常量 |
| `DEFAULT_MAX_DEPTH` | 默认深度上限 `6` |

---

## 2. 敏感字段清单与匹配规则

**匹配方式：key 语义白名单 —— 大小写不敏感 + 子串匹配。**
不靠正则去猜"值像不像敏感数据"，因为那样会误伤正常业务内容。

| 字段名（白名单） | 匹配示例 | 脱敏后的样子 |
|---|---|---|
| `password` | `password`、`userPassword` | `'p******'`（保留首字符） |
| `passwd` | `passwd`、`Passwd` | `'a****'` |
| `pwd` | `pwd`、`pwdHash` | `'x**'` |
| `secret` | `secret`、`clientSecret` | `'s*****'` |
| `token` | `token`、`refreshToken`、`accessToken` | `'a**'` |
| `apiKey` / `api_key` | `apiKey`、`API_KEY`、`userApiKey` | `'k*****'` |
| `authorization` | `authorization`、`Authorization` | `'B******'` |
| `phone` | `phone`、`userPhoneNumber` | `'1**********'` |
| `mobile` | `mobile`、`userMobile` | `'1**********'` |
| `tel` | `tel`、`telephone` | `'t********'` |
| `email` | `email`、`userEmail` | `'u********'` |
| `idCard` / `id_card` / `idcard` | `idCard`、`id_card`、`ID_CARD` | `'1***************'` |
| `ssn` | `ssn`、`userSsn` | `'1*********'` |
| `bankCard` / `bank_card` | `bankCard`、`bank_card` | `'4***************'` |
| `creditCard` | `creditCard`、`credit_card` | `'4***************'` |
| `address` | `address`、`homeAddress` | `'北******'` |

### 2.1 脱敏口径

**字符串值** —— 保留**首 1 字符**，其余全部替换为掩码字符：

```
'13812345678'  →  '1**********'   // 11 位 → 1 + 10 掩码
'a'            →  '*'             // 长度 ≤ 1 时整体掩码
''             →  '*'
```

> 选「保留首字符」而非「全部掩码」的理由：保留首位 1 个字符后，仍能分辨字段是否为空、
> 是否是同一个账号（首位相同），对排障价值足够；但**不足以还原**任何真实号码。
> 掩码字符可通过 `options.maskChar` 定制。

**非字符串值** —— 一律替换为 `'[REDACTED]'`，**绝不泄漏原值**：

| 原值类型 | 处理 |
|---|---|
| `number` | `'[REDACTED]'` |
| `boolean` | `'[REDACTED]'` |
| `null` / `undefined` | `'[REDACTED]'` |
| 对象 | `'[REDACTED]'`（整体替换，不递归） |
| 数组 | `'[REDACTED]'`（整体替换，不递归） |

---

## 3. 深度上限与截断语义

- 默认 `maxDepth = 6`；顶层对象算第 0 层。
- 当递归进入的深度 **> maxDepth** 时，该位置的值（无论是什么）整体替换为 `'[TRUNCATED]'`，
  停止继续下钻 —— 既防止深层嵌套导致的栈/内存问题，也防止超深结构绕过字段语义判断。
- 截断是**结构性的**：被截断位置以下的内容完全不落库。

```
{ a: { b: { c: { d: { e: { f: { g: 'deep' } } } } } } }
                                   ↑ 深度 7 > 6 → '[TRUNCATED]'
```

---

## 4. 循环引用与健壮性

- 用 `WeakSet` 维护**当前递归路径**上的对象；再次遇到同一对象 → 该位置替换为 `'[CIRCULAR]'`。
- 因为登记在**进入时添加、退出时移除**（路径作用域），**共享引用**（同一个对象被两个字段引用）
  不会被误判为循环 —— 只有真正的环才会被标记。
- `Date` 实例原样复制（返回新 `Date`），不参与字段名匹配。
- `function` / `symbol` 值 → `'[REDACTED]'`。
- **任何异常都不抛出**：整个函数体包在 try/catch 中，最坏情况退化为
  `{ value: '[REDACTED]', redacted: true, redactedKeys: [] }`。
  审计写入永远不会因为脱敏而崩掉。

---

## 5. 在 `AuditService` 上开启

### 5.1 默认关闭（零行为变更）

```ts
import { AuditService } from '@/lib/security/audit'

const svc = new AuditService()          // 等价于 new AuditService({ enabled: false })
```

**不开启时**，`log()` 写入 `old_value` / `new_value` / `metadata` 的内容与接入前**逐字节一致**，
SQL 语句、返回值结构、`AuditLog` 接口、既有测试行为**全部不变**。

### 5.2 开启

```ts
import { AuditService } from '@/lib/security/audit'

const svc = new AuditService({
  enabled: true,     // 默认 false
  maxDepth: 6,       // 可选，默认 6
  maskChar: '*',     // 可选，默认 '*'
})

await svc.log({
  tenantId: 't1',
  action: 'update',
  resourceType: 'user',
  oldValue: { phone: '13812345678' },
  newValue: { password: 'p@ssw0rd' },
  metadata: { email: 'a@b.com', via: 'console' },
})
```

落库结果：

```jsonc
// old_value
{ "phone": "1**********" }
// new_value
{ "password": "p*******" }
// metadata
{ "email": "a******", "via": "console", "__redacted": true }
```

### 5.3 `__redacted` 标记

开启后，只要 `metadata` 存在，落库的 metadata 会额外带上 `__redacted: true`。
标记 key 用双下划线前缀 `__redacted`，避免与业务字段冲突（也避开本模块的敏感字段白名单）。

用途：下游读取审计表时能快速判断"这一条 metadata 已被脱敏处理过"，
而不必逐字段比对。注意：**开启脱敏后 metadata 一定带该标记，即使 metadata 里没有敏感字段**
—— 这是"该条记录经过了脱敏管线"的处理声明，而不是"确实改动了内容"的声明。

### 5.4 构造函数签名

```ts
export interface AuditRedactionOptions {
  enabled?: boolean   // 默认 false
  maxDepth?: number   // 默认 6
  maskChar?: string   // 默认 '*'
}

constructor(private readonly redaction: AuditRedactionOptions = {})
```

单例 `auditService` 仍是 `new AuditService()`，即**默认关闭**。若要全局开启，
需要显式替换单例或在业务侧注入一个开启脱敏的实例 —— 本模块刻意不做隐式全局开关，
以免"某天突然审计数据变了"这类不可预期的行为变更。

---

## 6. 与 `src/lib/security/masking.ts` 的关系与分工

两者都叫"脱敏"，但**面向的场景和口径完全不同**：

| 维度 | `masking.ts` | `audit-redaction.ts`（本模块） |
|---|---|---|
| 面向 | **用户展示**（页面 / 导出给客户看的报表） | **落库存储**（审计表的长期副本） |
| 可逆性 | 部分可逆（保留前 3 后 4，便于人工核对） | **不可逆**（不保留足以还原的片段） |
| 识别方式 | 按**值**判断类型（`autoMask` 靠正则识别手机号/邮箱等） | 按 **key 语义**判断（字段名白名单），不猜值 |
| 命中范围 | 单个值 / 对象的一层字段 / 任意深度（`deepMask`） | 任意深度递归，带深度上限 |
| 输出 | 保留可读片段（`138****5678`） | 保留首 1 字符（`1**********`）或整体 `'[REDACTED]'` |
| 失败模式 | 兜底返回原值 | 永不抛异常，最坏退化 `'[REDACTED]'` |

**为什么口径必须不同**：

1. `masking.ts` 的产物要给**人**看 —— 客服要核对"是不是这个号"，保留前 3 后 4 有实际价值。
2. 审计表的产物是**数据** —— 它是明文 PII 的第二份长期副本。按"最小必要"原则，
   存储侧应该保留**尽可能少**的信息；「不依赖展示时再脱敏」是合规基线。
3. `masking.ts` 的 `autoMask` 靠正则猜值，猜错就会漏（漏 = 明文入库）；
   本模块靠字段名白名单，**命中与否是确定的**，且宁可多遮（子串匹配）也不漏。

**推荐组合用法**：
审计表落库用 `audit-redaction`；把审计内容展示给用户时，仍可再走一次 `masking`
（展示层二次遮蔽），但注意两者口径不同，叠加后会更严。

---

## 7. 常见错误与排查

| 现象 | 可能原因 | 排查 / 处理 |
|---|---|---|
| 明明是手机号却没被脱敏 | 字段名不在白名单（如 `contact`、`msisdn`） | 在 `SENSITIVE_FIELD_NAMES` 增加对应项；**不要**改成正则猜值 |
| 明明是普通字段却被脱敏 | 子串误命中（如 `telemetry` 含 `tel`；`passwordHint` 含 `password`） | 换一个更精确的字段名，或把该字段挪出审计落库范围 |
| 落库里出现 `'[TRUNCATED]'` | 嵌套深度超过 `maxDepth` | 调大 `maxDepth`，或把深层数据拆成多条审计记录 |
| 落库里出现 `'[CIRCULAR]'` | 数据结构真的成环 | 检查上游对象构造逻辑；审计落库前通常应该先转成纯 JSON 快照 |
| 落库里出现 `'[REDACTED]'` 但期望是掩码 | 该字段的值不是字符串（number/boolean/对象/数组/null） | 属预期行为 —— 非字符串值一律整体标记，不泄漏原值 |
| metadata 里没有 `__redacted` 标记 | 脱敏没开（`enabled` 未设为 `true`） | 检查构造 `AuditService` 时是否传了 `{ enabled: true }` |
| metadata 里没有 `__redacted` 标记 | `metadata` 本身为 `undefined` | 只有 `metadata` 存在时才会写入标记 |
| 开了脱敏但数据没变 | 敏感值在 `oldValue`/`newValue` 顶层且本身是 falsy（`0`/`''`/`false`） | 既有行为：`oldValue` 为 falsy 时本就写 `null`（未在本模块改动） |
| 脱敏后字段顺序/结构变了 | 正常 —— 返回的是新对象，键顺序保持插入顺序 | 若依赖引用相等，请改用值比较 |

---

## 8. 合规口径

1. **明文 PII 不落审计表。** 审计表是长期保留的存储副本，属于 PII 的第二次沉淀。
   本模块确保常见敏感字段在写入前已被遮蔽。
2. **不可逆遮蔽。** 与展示层脱敏不同，落库侧不保留可人工还原的片段，
   避免"审计表 + 数据库"两份明文。
3. **默认关闭的取舍。** 默认关闭是为了零行为变更（不破坏既有链路与测试）；
   生产环境接入需**显式开启**，并纳入上线检查项。
4. **不可作为唯一防线。** 本模块按 key 语义脱敏，对**命名不规范**的字段无法识别
   （例如把手机号叫 `contactInfo`）。它不替代"上游就不该把 PII 塞进业务对象"的规范。
5. **建议配合**：
   - 审计表本身的访问控制与保留期（`AuditService.cleanup()` 已提供保留天数控件）；
   - 落库前对**已知敏感字段名**在业务侧统一收敛；
   - 需要可检索的 PII 时，走专门的加密存储（见 `src/lib/security/encryption.ts`）而非审计表。
