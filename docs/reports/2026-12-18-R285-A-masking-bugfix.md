# R285-A 报告 —— 数据脱敏服务 masking.ts 四处脱敏失效/信息泄露修复

- 路线：R285-A（Bug 修复）
- 日期：2026-12-18
- 基线 HEAD：`44dade1259 feat(backup): 新增 verifyBackupIntegrity 备份完整性校验并补文档（R284-C）`
- 改动范围（严格限定，未越界）：
  - `src/lib/security/masking.ts`（修改）
  - `src/lib/security/__tests__/masking.test.ts`（修改，更新 KNOWN DEFECT 旧断言）
  - `src/lib/security/__tests__/masking-r285.test.ts`（新增）
- 未执行 `git commit`（按任务书交主管统一提交）。
- 备份：`/tmp/R285-A-backup/{masking.ts,masking.test.ts}`；补丁：`/tmp/R285-A.patch`（含新增文件全文）。

---

## 1. 复现探针（修复前实测）

探针脚本 `/tmp/R285-A-probe.mts`（`npx tsx` 直接调用生产实现），修复前输出：

```
D1 id18: "110***********01199001011234"  28   // 输入 18 位，输出 28 位
D1 id15: "110********01199001011"         22   // 输入 15 位，输出 22 位
D2 p13:  "138****5678901"                      // 13 位：中间 6 位泄露
D2 p10:  "1381234567"                          // 10 位：整串原样返回
D3 addr: "北京市***"                            // 只保留到第一个"市"
D4 mail: "a@b.com"                             // 一个掩码都没有
```

四个缺陷全部确认可复现。

---

## 2. 根因与修法

### 缺陷 1（P0）`maskIdCard` 输出长度错误且泄露出生日期
- **根因**：正则 `/(\d{3})\d+?(\d{4})/` 中 `\d+?` 是**惰性**匹配，只吞掉 1 位数字；
  而替换串里 `'*'.repeat(idCard.length - 7)` 按**整个输入长度**计算 —— 两边位数对不上，
  于是输出比原文更长，且正则未覆盖的中间 14 位（含出生日期 `19900101`）被**原样保留**在输出里。
- **修法**：改为纯字符串切片，不再依赖正则：
  - 长度 18 → 前 3 + `*`×11 + 后 4（总长仍为 18）
  - 长度 15 → 前 3 + `*`×8 + 后 4（总长仍为 15）
  - 其他长度（< 8 或非 18/15）→ 保持"直接返回原值"的既有兜底行为

### 缺陷 2（P0）`maskPhone` 对非 11 位号码完全放行
- **根因**：正则硬编码 `(\d{3})\d{4}(\d{4})` 只匹配恰好 11 位；10 位又因 `length < 7` 兜底判定不成立而被原样返回。
- **修法**：长度 ≥ 7 且**纯数字**的串一律脱敏为「前 3 + `*`×(len-7) + 后 4」，总长与输入一致；
  长度 < 7 或含非数字字符 → 原样返回（既有兜底）。

### 缺陷 3（P1）`maskAddress` 只匹配到第一个"市/区/县"
- **根因**：正则 `^(.+?[市区县])` 惰性匹配到**第一个**"市"即停止。
- **修法**：先收集所有 `省/市/区/县` 标记位置并排序，最多保留**第 3 个**标记（省+市+区三级），
  级别不足时按实际级数保留（`浙江省` → `浙江省***`）；完全无标记时保留"前 6 字符 + `***`"兜底；
  过短地址（< 6 字符）原样返回。

### 缺陷 4（P1）`maskEmail` 对单字符用户名不产生任何掩码
- **根因**：`username[0] + '*'.repeat(Math.min(username.length - 1, 3))`，长度 1 时 `repeat(0)` → 无掩码。
- **修法**：用户名长度为 1 → 整段掩码（`*@domain`）；长度 ≥ 2 → 保留首字符 + `min(len-1, 3)` 掩码
  （与既有 `example@domain.com -> e***@domain.com` 一致）；域名不脱敏。

---

## 3. 修复前后行为对比

| 输入 | 修复前 | 修复后 |
|------|--------|--------|
| `maskIdCard('110101199001011234')` | `110***********01199001011234`（28，泄露 19900101） | `110***********1234`（18） |
| `maskIdCard('110101199001011')` | `110********01199001011`（22） | `110********1011`（15） |
| `maskIdCard('1234567890123456')` | 原样（16 位不匹配正则，原样返回） | 原样（保持兜底） |
| `maskPhone('13812345678')` | `138****5678` | `138****5678`（不变） |
| `maskPhone('13812345678901')` | `138****5678901`（泄露中间 6 位） | `138*******8901`（14，总长不变） |
| `maskPhone('1381234567')` | `1381234567`（完全放行） | `138***4567` |
| `maskPhone('13812345678a')` | `138****5678`（正则部分匹配，反而脱敏了尾部） | `13812345678a`（含非数字 → 放行） |
| `maskAddress('北京市朝阳区望京街道')` | `北京市***` | `北京市朝阳区***` |
| `maskAddress('浙江省杭州市西湖区文一西路')` | `浙江省***` | `浙江省杭州市西湖区***` |
| `maskAddress('浙江省')` | `浙江***` | `浙江省***` |
| `maskAddress('某某某某某某某某某某某某')` | `某某某某某某***` | `某某某某某某***`（不变） |
| `maskEmail('a@b.com')` | `a@b.com` | `*@b.com` |
| `maskEmail('ab@b.com')` | `a*@b.com` | `a*@b.com`（不变） |
| `maskEmail('example@domain.com')` | `e***@domain.com` | `e***@domain.com`（不变） |
| `maskBankCard / maskName / maskPassword / maskApiKey / maskCreditCard` | — | 全部不变 |
| `autoMask / maskByType / maskObject / maskArray / deepMask / isMasked` | — | 对外契约不变 |

---

## 4. `masking.test.ts` 旧断言 → 新断言（逐条）

| # | 位置 | 旧断言 | 新断言 |
|---|------|--------|--------|
| 1 | `masks id cards keeping first 3 digits and the trailing 4` | `expect(masked.length).toBeGreaterThan('110101199001011234'.length)`（把"输出比输入长"当成期望） | `expect(masked).toBe('110***********1234')` + `expect(masked.length).toBe('110101199001011234'.length)` + `expect(masked).not.toContain('19900101')` |
| 2 | `masks addresses keeping the province/city/district prefix` | `expect(masked.startsWith('北京市')).toBe(true)`（只要求到第一个"市"） | `expect(masked).toBe('北京市朝阳区***')`（其余 `startsWith`/`toContain('*')`/`not.toContain('望京')` 断言保留） |
| 3 | `masks selected object fields only` | `expect(masked.email).toBe('a@b.com')` | `expect(masked.email).toBe('*@b.com')` |
| 4 | `deep masks nested structures` | `expect(result.list[0].email).toBe('x@y.com')` | `expect(result.list[0].email).toBe('*@y.com')` |

其余 21 条既有断言未改动，全部继续通过。

---

## 5. `getMaskingRules()` 同步更新

| 类型 | 旧 description / example | 新 description / example |
|------|-------------------------|-------------------------|
| `phone` | `'保留前3后4位'` / `'138****5678'` | `'保留前3后4位（长度≥7的纯数字串；不足7位或含非数字字符则原样返回）'` / `'138****5678'`（不变） |
| `email` | `'保留首字符和域名'` / `'e***@domain.com'` | `'保留首字符和域名（用户名至少掩码1位；域名不脱敏）'` / `'e***@domain.com'`（不变） |
| `idCard` | `'保留前3后4位'` / `'110***********1234'` | `'保留前3后4位（仅18位/15位生效，总长不变；其余长度原样返回）'` / `'110***********1234'`（不变，且现在与实现真实输出一致） |
| `address` | `'保留省市区'` / `'北京市朝阳区***'` | `'最多保留省/市/区三级行政前缀，其余掩码；无法识别时保留前6字符'` / `'北京市朝阳区***'`（不变，且现在与实现真实输出一致） |

> 注：`bankCard` / `creditCard` 的示例串是 16 位卡号口径（`************1234`），实现本身未改动，故保持原样；
> 新增测试用 16 位卡号对齐该示例。

---

## 6. 新增测试 `masking-r285.test.ts`

共 **35 条**用例（分 7 个 describe：缺陷 1 / 缺陷 2 / 缺陷 3 / 缺陷 4 / 其他行为不变 / 分派与回归），覆盖：

- 身份证：18 位掩码位数与总长、15 位掩码位数与总长、**中间 14 位原文不残留**（`not.toContain(source.slice(3,17))` / `not.toContain('19900101')`）、16/17 位兜底、过短与空值
- 手机号：14 位与 13 位脱敏且中间不泄露、10 位脱敏、7 位边界、11 位不变、含字母/连字符放行、长度 < 7 放行
- 地址：三级、四级（最多 3 级）、一级、无行政标记兜底、过短原样
- 邮箱：单字符、双字符、长用户名、域名不脱敏、无 `@`、用户名部分为空
- 行为不变：maskBankCard / maskCreditCard / maskName / maskPassword / maskApiKey
- 回归：autoMask 四类自动识别 + 不匹配放行 + 显式类型分派、maskByType 未知类型、maskObject 非字符串字段不脱敏、deepMask 嵌套与原始值透传、getMaskingRules 示例与真实输出一致、isMasked

---

## 7. 验证结果

| 命令 | 结果 |
|------|------|
| `npx vitest run src/lib/security/__tests__/masking.test.ts src/lib/security/__tests__/masking-r285.test.ts` | **2 files / 60 tests 全绿**（masking.test.ts 25 条 + masking-r285.test.ts 35 条） |
| `npx vitest run src/lib/security/` | **22 files / 697 tests 全绿**（既有未被破坏） |
| `npx vitest run src/lib/tenant/__tests__/tenant.test.ts`（下游消费方回归） | 27 tests 全绿 |
| `node scripts/type-check-tests.mjs --only src/lib/security`（修复后） | **类型错误数 = 1** |
| 同上（**基线**：临时还原原始 masking.ts / masking.test.ts 并移走新增测试后复跑） | **类型错误数 = 1** |
| `git commit` | 未执行（按任务书交主管） |

> 类型检查错误明细：唯一 1 个错误位于 `src/lib/security/__tests__/T844-encryption.test.ts`（他人文件，**非本路引入**，
> 修复前后完全一致，属基线遗留）。本路三个文件（masking.ts / masking.test.ts / masking-r285.test.ts）**零类型错误**。
> 分片方式按任务书要求使用 `scripts/type-check-tests.mjs --only src/lib/security`，未跑全量 `tsc -p tsconfig.test.json`。

---

## 8. 遗留说明（未修，已确认但属本任务书边界外）

- `maskBankCard` 的 `getMaskingRules().bankCard.example` 是 16 位卡号示例，与文档头注释里的 19 位示例
  （`6222021234567890123 -> ************0123`）口径不同。实现行为本身正确（保留后 4 位），
  任务书明确要求 maskBankCard 行为保持不变，故未改。
- `maskAddress` 的"前 6 字符"兜底在地址恰好 6 个行政标记字符时可能被误判为有标记（如 `市区县市区县`），
  属极端输入，未做额外处理。

---

## 9. 变更清单

```
M  src/lib/security/masking.ts                       (+74 / -30)
M  src/lib/security/__tests__/masking.test.ts        (4 条 KNOWN DEFECT 断言更新)
?? src/lib/security/__tests__/masking-r285.test.ts   (新增, 35 条用例)
```

其他文件（`src/lib/security/` 下 `audit.ts` / `audit-redaction.ts` / `audit-redaction-r285.test.ts` 等）
为 R285-B/C 路在制品，本路**未触碰**。
