# R285-C 报告 —— 审计日志敏感字段自动脱敏（audit-redaction）

- **日期**：2026-12-18
- **路别**：C（新增功能 + 文档）
- **基线 HEAD**：`44dade1259 feat(backup): 新增 verifyBackupIntegrity 备份完整性校验并补文档（R284-C）`
- **分支**：`main`（**未 commit**，按任务书交主管统一提交）

---

## 1. 交付物清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/lib/security/audit-redaction.ts` | **新增** | 脱敏核心模块（`redactAuditValue` 等导出） |
| `src/lib/security/__tests__/audit-redaction-r285.test.ts` | **新增** | 测试文件，**35 条用例** |
| `src/lib/security/audit.ts` | **最小改动** | 仅接入 `redactAuditValue`，默认关闭、零行为变更 |
| `docs/AUDIT_REDACTION.md` | **新增** | 能力文档 |
| `docs/reports/2026-12-18-R285-C-audit-redaction.md` | **新增** | 本报告 |

**未触碰**（只读区已遵守）：`src/lib/security/masking.ts`（A 路）、
`src/lib/security/encryption.ts`（B 路）、`src/lib/security/__tests__/audit.test.ts`、
`src/lib/security/` 下其余所有文件、`docs/INDEX.md`、`README.md`、`HEARTBEAT.md`、
`src/lib/common.ts`、`src/lib/timing.ts`、`src/lib/utils/format.ts`、`src/lib/backup/**`。

**备份**：`/tmp/R285-C-backup/audit.ts`（改动前原文件）；
**patch**：`/tmp/R285-C.patch`（`git diff HEAD -- src/lib/security/audit.ts`，3108 字节）。

---

## 2. API 设计与脱敏口径

### 2.1 对外 API

```ts
export interface RedactionResult {
  value: unknown        // 脱敏后的值（与输入同构）
  redacted: boolean     // 是否发生过任何脱敏
  redactedKeys: string[] // 被脱敏字段的路径，如 'user.phone'、'items.0.email'
}

export function redactAuditValue(
  value: unknown,
  options?: { maxDepth?: number; maskChar?: string }
): RedactionResult
```

其他导出：`SENSITIVE_FIELD_NAMES`（只读白名单）、`isSensitiveKey(key)`、
`maskSensitiveString(value, maskChar?)`、`REDACTED_MARKER` / `TRUNCATED_MARKER` /
`CIRCULAR_MARKER`、`DEFAULT_MAX_DEPTH = 6`。

### 2.2 敏感字段白名单（大小写不敏感 + **子串**匹配）

任务书要求的字段名全部覆盖（`SENSITIVE_FIELD_NAMES` 中以小写形式存储）：

- 凭证类：`password`、`passwd`、`pwd`、`secret`、`token`、`apikey`、`api_key`、`authorization`
- 联系方式：`phone`、`mobile`、`tel`、`email`
- 身份标识：`idcard`、`id_card`、`ssn`
- 金融：`bankcard`、`bank_card`、`creditcard`
- 地址：`address`

匹配为 `key.toLowerCase().includes(name)` —— 即 `userMobile`、`refreshToken`、
`customer_phone_number`、`ID_CARD` 均命中。

### 2.3 脱敏口径（**本报告口径声明**）

**字符串值 —— 保留首 1 字符 + 掩码×(len-1)；长度 ≤ 1 时整体掩码：**

```
'13812345678' → '1**********'
'a'           → '*'
''            → '*'
```

选择「保留首字符」而非「全部掩码」的理由：保留 1 个字符后仍可判断字段是否为空 /
是否同一账号，对排障足够；不足以还原任何真实号码。掩码字符可经 `options.maskChar` 定制。

**非字符串值 —— 一律替换为 `'[REDACTED]'`，绝不泄漏原值：**

| 原值类型 | 结果 |
|---|---|
| `number` / `boolean` | `'[REDACTED]'` |
| `null` / `undefined` | `'[REDACTED]'` |
| 对象 / 数组 | `'[REDACTED]'`（整体替换，不递归） |
| `function` / `symbol` | `'[REDACTED]'` |

### 2.4 递归 / 深度 / 循环引用

- 递归处理嵌套对象与数组；顶层为第 0 层。
- `depth > maxDepth`（默认 6）→ 该位置整体替换为 `'[TRUNCATED]'`，停止下钻。
- 循环引用用 `WeakSet` 检出 → 该位置标记 `'[CIRCULAR]'`。
  `WeakSet` 采用**路径作用域**（进入时 add、退出时 delete），
  因此**共享引用**（同一对象被多字段引用）不会被误判为循环 —— 已有专门用例断言。
- `Date` 实例复制为新 `Date`，不参与 key 匹配。
- **任何异常都不抛出**：函数体整体 try/catch，最坏退化
  `{ value: '[REDACTED]', redacted: true, redactedKeys: [] }`。
- **不修改输入**：始终返回新对象/新数组（有用例断言源对象未被 mutate）。

---

## 3. `AuditService` 接入（默认关闭、零行为变更）

```ts
export interface AuditRedactionOptions {
  enabled?: boolean   // 默认 false
  maxDepth?: number   // 默认 6
  maskChar?: string   // 默认 '*'
}

constructor(private readonly redaction: AuditRedactionOptions = {})
```

- `enabled !== true` 时：`log()` 写入 `old_value` / `new_value` / `metadata` 的内容
  与接入前**逐字节一致**；SQL 语句、返回值结构、`AuditLog` 接口、既有测试全部不变。
- `enabled === true` 时：`oldValue` / `newValue` / `metadata` 在 `JSON.stringify` **之前**
  走 `redactAuditValue`；`metadata` 额外写入 `__redacted: true`
  （双下划线前缀，避开业务字段与敏感字段白名单）。
- `log()` 的**返回值结构未变**（仍返回原始 `params.oldValue` 等，未脱敏 —— 返回值是调用方
  内存中的原始数据，只有**落库内容**被脱敏）。已用「返回对象 key 集合」断言固定该契约。
- 单例 `auditService` 仍是 `new AuditService()`，即默认关闭；刻意**不提供隐式全局开关**，
  避免"某天审计数据突然变了"这类不可预期的行为变更。

### 已记录但未修的既有行为（属他路范围或需裁决）

- `log()` 中 `oldValue` / `newValue` 用的是 **truthy 判断**
  （`params.oldValue ? JSON.stringify(...) : null`），
  因此 `oldValue` 为 `0` / `''` / `false` 时落库为 `null`。
  这是**接入前就存在**的行为，本路**未修改**（改了会破坏既有测试契约）。
  开启脱敏后该行为同样保留（已有用例断言）。已记入报告供主管裁决。

---

## 4. 验证结果

### 4.1 新增测试

```
npx vitest run src/lib/security/__tests__/audit-redaction-r285.test.ts
→ Test Files 1 passed (1)
→ Tests      35 passed (35)
```

**35 条用例**（任务书要求 ≥ 16），分组：

| 分组 | 条数 | 覆盖点 |
|---|---|---|
| 敏感字段白名单 | 5 | 任务书全部字段名覆盖、逐个命中、非敏感字段不命中、大小写不敏感、子串匹配 |
| 字符串值遮蔽口径 | 5 | 保留首字符、长度 ≤ 1 全掩码、`maskSensitiveString`、自定义 `maskChar`、明文原文不出现在结果中 |
| 非字符串值 | 3 | number/boolean、null、对象/数组 → 均替换为 `'[REDACTED]'` 且不泄漏原值 |
| 递归与结构 | 6 | 嵌套对象路径、数组元素路径、顶层数组、无敏感字段时 `redacted=false`、非对象输入原样返回 |
| 深度上限与截断 | 4 | 默认 6 层超限截断、自定义 `maxDepth`、`maxDepth=0`、上限内仍脱敏 |
| 循环引用与健壮性 | 4 | 对象自引用、数组自引用、共享引用不误判、Date 不抛异常 |
| 不修改输入 | 3 | 源对象不变、源数组不变、返回新对象（引用不同） |
| AuditService 接入 | 6 | 默认关闭零行为变更、显式 `enabled:false`、开启后三字段脱敏 + `__redacted` 标记、无敏感字段也带标记、返回值结构不变、falsy oldValue 行为不变 |

### 4.2 全量 security 目录（既有不得破坏）

```
npx vitest run src/lib/security/
→ Test Files  22 passed (22)
→ Tests       697 passed (697)
```

其中只读区 `src/lib/security/__tests__/audit.test.ts` **14 条全部继续通过**。

### 4.3 类型检查（分片，避免 OOM）

```
node scripts/type-check-tests.mjs --only src/lib/security
```

| 阶段 | 错误数 | 错误文件 |
|---|---|---|
| 基线（回退本路改动后实测） | **1** | `src/lib/security/__tests__/T844-encryption.test.ts`（TS2351，**与本路无关**） |
| 本路改动后 | **1** | 同上同一文件同一错误 |

**错误数 1 ≤ 基线 1 —— 未引入任何新的类型错误。**
基线是用「把 `audit.ts` 还原 + 移除新增文件后重跑」的方式**实测**得到的，不是估算。

> 注：`T844-encryption.test.ts` 的既有错误属于 B 路只读区文件，本路未修改。

---

## 5. 文档

`docs/AUDIT_REDACTION.md` 含 8 节：

1. 能力总览（函数签名、参数表、返回值表、其他导出表）
2. 敏感字段清单（表格：字段名 → 匹配示例 → 脱敏后的样子）+ 脱敏口径（字符串 / 非字符串）
3. 深度上限与截断语义（含示例图）
4. 循环引用与健壮性（WeakSet 路径作用域、共享引用不误判、永不抛异常）
5. 如何在 `AuditService` 上开启（代码片段、落库结果示例、`__redacted` 标记语义、构造函数签名、默认关闭说明）
6. 与 `src/lib/security/masking.ts` 的关系与分工（对比表 + 口径不同的理由 + 组合用法建议）
7. 常见错误与排查表（10 条）
8. 合规口径说明（明文 PII 不落审计表 / 不可逆遮蔽 / 默认关闭的取舍 / 不作为唯一防线 / 建议配合措施）

---

## 6. 越界自检

```
git status --short  →  仅本路 3 个文件 + 文档 + 本报告
```

本路**未修改**任何其他 worker 的在制品文件；**未执行 `git commit`**；
**未执行** `git reset --hard` / `git clean` / force push；
备份与 patch 已按任务书要求落到 `/tmp/R285-C-backup/` 与 `/tmp/R285-C.patch`。

---

## 7. 结论

C 路任务完成：

- ✅ 新增 `audit-redaction.ts`（纯函数、无副作用、无 I/O）
- ✅ 新增测试 35 条，**全绿**
- ✅ `src/lib/security/` 全量 **697/697 全绿**，只读区 `audit.test.ts` 未被破坏
- ✅ 类型检查错误数 **1 = 基线 1**，无新增
- ✅ 文档 `docs/AUDIT_REDACTION.md` 完成
- ✅ 未越界、未 commit、备份/patch 齐备
