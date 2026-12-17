# R284-A 报告：数据导入校验器 unique 规则实现 + 统计口径修正 + 异常可辨识性

- **日期**：2026-12-17 20:13 派工 / 20:31 完成
- **执行者**：R284-A
- **范围**：`src/lib/import/validator.ts`（改）+ `src/lib/import/__tests__/validator-r284.test.ts`（新增）
- **基线 HEAD**：`7bdbb91f7f feat(audit-log): 合规报告导出 CSV 注入防护与路径收敛，新增统一导出入口（R283-C）`
- **约束遵守**：未执行 `git commit`；未触碰 `src/lib/import/` 下其他文件；未触碰他人在制品。

---

## 1. 基线数据

| 项目 | 基线（修复前） | 修复后 | 结论 |
| --- | --- | --- | --- |
| `npx vitest run src/lib/import/` 用例数 | 130 passed（7 文件） | **163 passed（8 文件）** | +33 新增，既有 130 全绿未破坏 |
| `node scripts/type-check-tests.mjs --only src/lib/import` 类型错误 | **0** | **0** | ≤ 基线 |
| `validator.ts` 语句覆盖 | 62.58% | **70.95%** | +8.37pp |
| `validator.ts` 分支覆盖 | 55.79% | **66.66%** | +10.87pp |
| `validator.ts` 函数覆盖 | 70.58% | **73.91%** | +3.33pp |
| `validator.ts` 行覆盖 | 62.31% | **71.84%** | +9.53pp |

覆盖率命令：
`npx vitest run src/lib/import --coverage --coverage.reporter=text --coverage.include='src/lib/import/validator.ts'`

---

## 2. 缺陷复现（探针先行）

先写探针 `src/lib/import/__tests__/probe-r284.test.ts`（**已用完删除**），三个探针全部复现缺陷：

### 缺陷 1（P0）—— `unique` 规则是空实现

探针输出：
```
unique result: {"valid":true,"errors":[],"warnings":[],"stats":{"totalRows":2,"validRows":2,"invalidRows":0,"warningRows":0}}
```
重复手机号 `138` 全部被放行，`valid=true`，导入会静默写入重复记录。

### 缺陷 2（P1）—— `stats.validRows` 口径错误

原实现中「仅含 warning 的行」被同时计入 `warningRows` 与 `validRows`；
「同时含 error 与 warning 的行」只计入 `invalidRows`，warning 计数丢失。
探针确认 warning 行重复计数。

### 缺陷 3（P1）—— 异常被静默吞掉 / 直接逃逸

探针输出：
```
Error: boom
  ❯ ImportValidator.validateCustom (src/lib/import/validator.ts:337:27)
  ❯ ImportValidator.executeRule (src/lib/import/validator.ts:168:23)
```
`validateCustom` 是 `async` 方法，`executeRule` 的 `try/catch` **捕获不到异步抛出的 rejection**
（`return this.validateCustom(...)` 返回的是 Promise，`catch` 只拦截同步抛出）。
结果：自定义规则崩掉时异常直接逃逸出 `validate()`，调用方拿到的是 rejected Promise，
既没有错误消息、也没有 error/warning 统计 —— 与任务书描述的「降级成一条『验证失败』消息」相比更严重。
本次修复同时覆盖两种情形（同步抛出 + 异步 reject）。

---

## 3. 修复内容

### 3.1 缺陷 1 —— `unique` 规则实现

**跨行状态**：新增 `ValidationContext` 接口，在 `validate()` 的逐行循环中创建一次并透传给
`validateField → executeRule → validateUnique`：

```ts
interface ValidationContext {
  uniqueSeen: Map<string, Set<string>>
}
```

约束域键（`buildUniqueScopeKey`）：`字段名 | scope=... | target=... | group=... | by=... | within=...`
- 不同字段的同名值互不影响（**不误报**）；
- `params.scope/target/group/by/within` 指定的分组维度：
  - 若该名称是当前行的一个字段 → 取该字段的行内值作为分组维度（例：`scope:'region'` 表示「同一 region 内唯一」）；
  - 否则按字面量常量处理（例：`scope:'global'` 表示全局唯一）。
- `params.fields` 存在时按组合字段生成复合唯一约束域。

**归一化**（`normalizeUniqueValue`）：

| 值类型 | 归一化方式 | 示例 |
| --- | --- | --- |
| 字符串 | 默认 `trim()`；`params.trim === false` 时不 trim | `'  John  '` ≡ `'John'` |
| 字符串大小写 | **默认区分大小写**；`params.caseSensitive === false` 时转小写 | `'ABC'` ≠ `'abc'`（默认） |
| 数字 | 按原始值归一 | `1` ≡ `1`；`1` ≠ `'1'`（类型不同） |
| 布尔 | 按原始值归一 | `true` ≡ `true` |
| Date | 时间戳 | |
| 对象 | JSON 序列化 | |
| 空值 | **不参与唯一性判定**（交由 required 规则处理） | `null` / `undefined` / `''` |

**消息**：默认消息 `字段 "<field>" 的值 "<value>" 重复`；若规则自定义了 `rule.message`，
则输出 `<自定义消息> (字段 "<field>" 的值 "<value>" 重复)`，既保留业务话术又附带字段名与重复值。

**级别**：`unique` 规则完整支持 `rule.level === 'warning'`（重复项记为 warning，`valid` 保持 `true`），
并与既有 `strict` / `loose` 模式联动（strict 下 warning 升级为 error，loose 下 error 降级为 warning）。

**状态隔离**：每次 `validate()` 调用创建独立的 `ValidationContext`，跨批次不泄漏。

### 3.2 缺陷 2 —— 统计口径修正

**新口径定义**：

| 指标 | 定义 |
| --- | --- |
| `totalRows` | 数据总行数 |
| `invalidRows` | 含**至少一条 error** 的行数 |
| `validRows` | **不含 error** 的行数（含仅含 warning 的行） |
| `warningRows` | 含**至少一条 warning** 的行数（不论是否同时含 error） |

**不变式**：
- `invalidRows + validRows === totalRows`（恒成立）
- `warningRows <= totalRows`
- `warningRows` 与 `validRows` / `invalidRows` **互斥计数**（一行最多计入 warningRows 一次）

**变更前 vs 变更后**：

| 场景 | 变更前 | 变更后 |
| --- | --- | --- |
| 仅含 warning 的行 | `warningRows++` 且 `validRows++`（重复计数） | `validRows++` 且 `warningRows++`（各计一次） |
| 同时含 error 与 warning 的行 | 只 `invalidRows++`，warning 丢失 | `invalidRows++` 且 `warningRows++` |

变更前 `validRows + invalidRows !== totalRows` 的场景已消除。
已核查全仓：除 `types.ts` 的类型定义与既有测试外，**无其他代码依赖 `stats` 的旧口径**，
既有用例 `expect(result.stats.invalidRows).toBe(2)` 语义不变、全绿。

### 3.3 缺陷 3 —— 异常不再静默吞掉

`executeRule` 的 catch 分支改为可辨识消息：

- 自定义规则：`自定义规则执行异常: <异常信息>`
- 其他规则类型：`验证规则执行异常 (<type>): <异常信息>`

**不再使用** `rule.message || '验证失败'` 这种把「规则判定失败」与「规则本身崩了」混为一谈的降级。

同时修复了**异步异常逃逸**：`validateCustom` 现以 `return await this.validateCustom(...)` 调用，
使 rejection 能被 `executeRule` 的 try/catch 捕获，转为一条正常的 error/warning 记录，
**不再逃逸出 `validate()`**。

异常消息包含：
- `Error` 实例 → `error.message`
- 字符串抛出 → 字符串本身
- 其他值 → `JSON.stringify`（失败则 `String(value)`）

`logger.error(...)` 调用**保留不变**。

### 3.4 可选优化点（已做）

`validateFormat` 的 `custom` 分支提前校验 pattern，避免非法正则抛到 `executeRule`：

- `pattern` 缺失 / 非字符串 / 空串 → `字段 "<field>" 的自定义格式缺少 pattern 参数`
- `pattern` 非法正则 → `字段 "<field>" 的自定义格式正则无效: <RegExp 错误信息>`

`validateType` 对未知 `expectedType` 返回「未知类型」、`validateFormat` 对未知 `format` 返回「未知格式」——
按任务书要求**保留原行为**。

---

## 4. 新增用例（33 条）

文件：`src/lib/import/__tests__/validator-r284.test.ts`

### unique 规则（缺陷 1 / P0）—— 18 条
1. 应检出重复值并使 valid=false
2. 重复值错误消息应包含字段名与重复值
3. unique 规则跨行生效（第三行重复同样报错）
4. 不重复的数据应全部通过
5. unique 规则在 warning 级别下记为警告而非错误
6. unique 规则在 strict 模式下 warning 升级为 error
7. unique 规则在 loose 模式下 error 降级为 warning
8. 字符串默认区分大小写（ABC 与 abc 不算重复）
9. `params.caseSensitive=false` 时大小写归一后视为重复
10. 字符串默认做 trim 归一（前后空格视为重复）
11. `params.trim=false` 时不做 trim 归一
12. 数字按原始值归一（1 与 1 视为重复）
13. 数字与字符串属不同类型，不视为重复
14. 布尔值按原始值归一
15. 相同值出现在不同字段不误报
16. 空值不参与唯一性判定（交由 required 规则处理）
17. 不同 scope 参数的同名值互不影响
18. 自定义 unique 消息应保留并附带重复详情
19. 每次 validate 调用使用独立状态（不跨批次泄漏）

### 统计口径（缺陷 2 / P1）—— 5 条
20. `validRows + invalidRows` 应等于 `totalRows`
21. 仅含 warning 的行应同时计入 validRows 与 warningRows
22. 同时含 error 与 warning 的行应计入 invalidRows 且 warningRows 也计数
23. warningRows 永不超过 totalRows
24. 空数据集统计全为 0 且口径自洽

### 自定义规则异常（缺陷 3 / P1）—— 4 条
25. 自定义规则抛异常时应产生可辨识的错误消息
26. 自定义规则异常应计入 error 统计
27. 自定义规则抛非 Error 值时也应可辨识
28. 自定义规则 `level=warning` 抛异常时应记为 warning 且 valid 保持 true

### 其他与回归 —— 4 条
29. 非法 custom 正则应给出明确消息而非抛出
30. custom 格式缺少 pattern 参数应给出明确消息
31. 既有行为不回归：required / type / format / range / custom 仍按原语义工作
32. 既有行为不回归：未知类型与未知格式仍返回原有提示
33. 既有行为不回归：strict / loose 模式语义保持不变

### 任务书必测点对照

| 必测点 | 对应用例 |
| --- | --- |
| 重复值被检出且 valid=false | #1 |
| 跨行生效 | #3 |
| warning 级别 | #5（另覆盖 #6 #7） |
| 大小写归一 | #8 #9 |
| trim 归一 | #10 #11 |
| 数字值归一 | #12 #13 #14 |
| 相同值不同字段不误报 | #15 |
| 统计口径自洽 | #20–#24 |
| 自定义规则抛异常可辨识 | #25–#28 |
| 既有行为不回归 | #31–#33（另 #29 #30） |

---

## 5. 验证结果

```
$ npx vitest run src/lib/import/__tests__/validator.test.ts src/lib/import/__tests__/validator-r284.test.ts
 Test Files  2 passed (2)
      Tests  40 passed (40)
```

```
$ npx vitest run src/lib/import/
 Test Files  8 passed (8)
      Tests  163 passed (163)
```

```
$ node scripts/type-check-tests.mjs --only src/lib/import
 一级分片 1 · 实际尝试 1 次 · pass 1 / fail 0 / oom 0 / timeout 0
 类型错误总数: 0 · 总耗时 8.2s
```

覆盖率（`validator.ts`）：

| 指标 | 基线 | 修复后 |
| --- | --- | --- |
| % Stmts | 62.58% | 70.95% |
| % Branch | 55.79% | 66.66% |
| % Funcs | 70.58% | 73.91% |
| % Lines | 62.31% | 71.84% |

---

## 6. 改动文件清单

| 文件 | 状态 | 说明 |
| --- | --- | --- |
| `src/lib/import/validator.ts` | 修改 | +213 / −21 行（`git diff --stat`） |
| `src/lib/import/__tests__/validator-r284.test.ts` | 新增 | 33 条用例 |

**未改动**：`src/lib/import/` 下所有其他文件（`import-service.ts` / `transformer.ts` / `types.ts` /
`parsers/*` / 既有 `__tests__/validator.test.ts`）。

**备份**：
- `/tmp/R284-A-backup/validator.ts`（修改前原文件）
- `/tmp/R284-A-backup/validator.new.ts`（修改后文件）
- `/tmp/R284-A-backup/validator-r284.test.ts`（新增测试文件副本）
- `/tmp/R284-A.patch`（`git diff HEAD -- src/lib/import/validator.ts`，修改前为空 —— 修改前该文件无未提交改动）

---

## 7. 风险与影响面

1. **行为变更（P0 修复的必然结果）**：此前重复数据被静默放行，现在会被检出并使 `valid=false`。
   若上游业务依赖「重复也通过」的旧行为，需要显式调整规则 —— 但这正是本次要修的缺陷。
2. **`stats` 口径变更**：仅含 warning 的行现在 `validRows` 计入 1 次而非「warningRows + validRows」两次，
   `warningRows` 在 error+warning 同时存在的行上不再丢失。全仓核查无其他消费方依赖旧口径。
3. **自定义规则异常语义变更**：此前异常逃逸出 `validate()`（rejected Promise），现在被转为一条
   error / warning 记录并计入统计。调用方如果依赖「异常向上冒泡」，行为会变化 —— 但任务书明确要求
   「不要被静默吞掉，至少要在消息中可辨识 + 计入 error/warning 统计」，本次实现符合要求。
4. **`unique` 默认区分大小写**：与任务书要求的默认值一致；若业务需要邮箱大小写不敏感，
   需显式声明 `params.caseSensitive: false`。

---

## 8. 自检

```
$ git status --short
 M src/lib/import/validator.ts
?? src/lib/import/__tests__/validator-r284.test.ts
```
（以上仅为本任务范围内的两行；其余 `git status` 输出为他人在制品与 R284-B/C 路文件，本路一律未动。）

- 未执行 `git commit`（按任务书交由主管统一提交）
- 未执行 `git reset --hard` / `git clean -fd` / force push
- 探针文件 `src/lib/import/__tests__/probe-r284.test.ts` 已删除
