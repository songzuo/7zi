# 审计日志导出能力文档（R283-C）

> 适用范围：`src/lib/audit-log/compliance-service.ts`（合规报告导出）
> 以及 `src/lib/audit-log/export-service.ts`（审计日志导出，R282-A 加固）。

---

## 1. 能力总览

审计日志系统提供两套导出服务：

| 服务 | 类 | 入口方法 | 数据来源 | 格式 |
| --- | --- | --- | --- | --- |
| 审计日志导出 | `AuditExportService` | `export(options)` | 审计事件（可过滤、可压缩、可签名校验） | `json` / `csv` / `xlsx`（可 `.gz`） |
| 合规报告导出 | `AuditComplianceService` | `exportReport(report, options)`<br>`exportAsJson(report, path)`<br>`exportAsCsv(report, path)` | 合规报告（摘要 + 统计 + 趋势 + 事件明细） | `json` / `csv` |

### 合规报告导出的三个入口

| 方法 | 说明 | 返回值 |
| --- | --- | --- |
| `exportReport(report, { format, outputPath?, fileName? })` | **统一入口**（推荐）。一个方法同时支持 JSON / CSV，自动建目录、做路径收敛校验 | 真实落盘路径（绝对路径） |
| `exportAsJson(report, outputPath)` | 仅 JSON（底层方法，路径同样收敛） | 真实落盘路径（绝对路径） |
| `exportAsCsv(report, outputPath)` | 仅 CSV（底层方法，路径同样收敛） | 真实落盘路径（绝对路径） |

> 注意：`exportAsJson` / `exportAsCsv` 现在返回的是**解析后的绝对路径**，
> 而不是调用方传入的原始字符串（例如传相对路径 `./out.json` 时，返回的是 `<cwd>/out.json`）。

### 脱敏行为

- `report.config.includeSensitive === false`（默认）时，JSON 导出会脱敏
  `user.email`（保留首尾各 1 位，其余打码）与 `details` 中的敏感字段
  （`password` / `token` / `secret` / `apiKey` / `privateKey`，大小写不敏感、支持嵌套）。
- CSV 导出不包含邮箱与 `details` 明细，因此不涉及脱敏。
- 导出过程**不会就地改写**调用方传入的 `report` 对象（脱敏返回新对象）。

---

## 2. CSV 转义与公式注入防护

CSV 导出（`exportAsCsv` / `exportReport({ format: 'csv' })`）对**每一个单元格**
统一执行三步处理：

1. **公式注入防护（OWASP CSV Injection）**
   若值以 `=`, `+`, `-`, `@`, `\t`, `\r` 之一开头，则在前面加一个单引号 `'`。
   这样 Excel / Numbers / LibreOffice 会把它当**纯文本**，而不是执行公式。
   例如攻击者构造的事件 ID `=cmd|'/c calc'!A1` 会被写成 `'=cmd|'/c calc'!A1`。

2. **换行转义**
   值中的 `\r\n` / `\r` / `\n` 被替换为**字面量** `\r\n` / `\r` / `\n`，
   保证一条事件始终占一行 CSV，不会因为消息里带换行而撑乱行结构。

3. **字段包裹与引号双写**
   含 `,` 或 `"` 的字段用双引号包裹，字段内部的 `"` 双写成 `""`。
   这是标准 RFC 4180 的 CSV 转义。

> 历史问题：旧实现只对 `message` 列加引号，`username` / `id` / `resource.id`
> 等列是裸拼进去的 —— 既存在公式注入风险，也存在值里带逗号导致列错位的问题。
> 现在所有列走同一套转义逻辑。

### 转义后的示例

| 原始值 | CSV 单元格 |
| --- | --- |
| `normal` | `normal` |
| `=1+1` | `'=1+1` |
| `+SUM(A1)` | `'+SUM(A1)` |
| `@evil` | `'@evil` |
| `say "hi"` | `"say ""hi"""` |
| `a,b` | `"a,b"` |
| `line1\nline2` | `line1\nline2`（字面量反斜杠 n） |

---

## 3. 路径收敛与安全边界

合规报告导出的 `outputPath` 会被收敛（与 `AuditExportService` 的
`resolveOutputPath` 同一套思路），三层校验：

1. **拒绝 NUL 字节**：路径含 `\0` 直接抛错。
2. **拒绝 `..` 路径段**：任何一段是 `..`（分隔符 `/` 或 `\`）直接抛错，
   阻断 `../../etc/x` 这类路径穿越。
3. **基目录白名单**：构造服务时若传入 `exportBaseDir`，最终路径必须落在该目录内
   （用 `path.relative` 判断，跨目录 / 绝对路径均拒绝）。

未显式传 `outputPath` 时，文件自动生成到**导出基目录**：

- 默认：`process.cwd()/exports/`
- 构造时指定了 `exportBaseDir`：`<exportBaseDir>/`

自动生成的文件名形如 `compliance-report-2026-12-17T06-30-00-000Z.csv`
（ISO 时间戳，`:` / `.` 替换为 `-`）。

### 安全边界说明

- 目录会**自动创建**（`fs.mkdir(..., { recursive: true })`），但只在收敛后的路径下创建。
- 错误信息里会带具体原因（路径非法 / 目录创建失败 / 写盘失败），
  不会静默吞掉异常。
- 目录里放不放敏感数据由调用方负责 —— 合规报告默认脱敏，
  但 `includeSensitive: true` 时会导出原始邮箱与 `details` 明细，
  请把输出目录放在受控位置。

### 安全使用建议

```ts
// ✅ 推荐：显式指定基目录 + 显式文件名
const service = new AuditComplianceService(storage, '/var/lib/7zi/audit-exports');
const file = await service.exportReport(report, { format: 'csv', fileName: '2026-12.csv' });

// ✅ 也可以：显式相对路径（相对 cwd 解析）
const file = await service.exportReport(report, { format: 'json', outputPath: './exports/report.json' });

// ❌ 禁止：路径穿越
await service.exportReport(report, { format: 'json', outputPath: '../../etc/passwd' });
// → Error: Invalid outputPath: path traversal is not allowed (../../etc/passwd)
```

---

## 4. 新导出入口代码示例

```ts
import { AuditComplianceService } from '@/lib/audit-log/compliance-service.js';

const service = new AuditComplianceService(storage);
// 可选：第二个参数为导出基目录白名单
// const service = new AuditComplianceService(storage, '/var/lib/7zi/audit-exports');

// 1) 生成报告
const report = await service.generateReport({
  type: 'security_events',
  name: '安全事件审计报告',
  timeRange: { start, end },
  includeSummary: true,
  includeDetails: true,
  includeCharts: true,
  format: 'json',
});

// 2) 统一导出入口（CSV）
const csvPath = await service.exportReport(report, {
  format: 'csv',
  outputPath: './exports/security-2026-12.csv', // 省略则自动落到 <基目录>/compliance-report-<时间戳>.csv
});
// csvPath === '<cwd>/exports/security-2026-12.csv'（真实落盘路径，目录已自动创建）

// 3) 统一导出入口（JSON）
const jsonPath = await service.exportReport(report, {
  format: 'json',
  fileName: 'security-2026-12.json',
});
// jsonPath === '<基目录>/security-2026-12.json'

// 4) 旧的单格式方法依然可用
const legacyPath = await service.exportAsCsv(report, './exports/legacy.csv');
```

返回值：

| 返回 | 含义 |
| --- | --- |
| `Promise<string>` | 真实落盘路径（绝对路径，文件已写入） |

失败时（路径非法 / 目录创建失败 / 写盘失败）抛出 `Error`，消息形如：

```
Failed to export compliance report as csv to /abs/path/out.csv: EACCES: permission denied, open '/abs/path/out.csv'
```

---

## 5. 常见错误与排查

| 报错 / 现象 | 原因 | 处理 |
| --- | --- | --- |
| `Invalid outputPath: path traversal is not allowed (../../etc/x)` | 路径含 `..` 路径段，被安全收敛拦截 | 改成不带 `..` 的路径；若确实要写到别处，请改用构造参数 `exportBaseDir` |
| `Invalid outputPath: contains NUL byte` | 路径含 `\0` | 清理路径字符串 |
| `Invalid outputPath: must be inside <base> (got <raw>)` | 设置了 `exportBaseDir`，但目标路径在基目录之外 | 把目标路径移到基目录内 |
| `Unsupported export format: xlsx (expected json \| csv)` | 合规报告导出只支持 `json` / `csv` | 改用 `json` / `csv`；要 xlsx 请用 `AuditExportService.export()` |
| `Failed to export compliance report as csv to <path>: EACCES ...` | 目录权限不足 / 目标已存在且是目录 / 磁盘满 | 检查目录权限与磁盘空间；`fs.mkdir` 已自动建目录，权限不足需手动修 |
| `Failed to export compliance report as csv to <path>: EISDIR` | 目标路径是一个已存在的目录 | 换文件名 |
| CSV 用 Excel 打开后公式被当作文本显示（前面多了一个 `'`） | 这是**预期的**公式注入防护行为 | 需要还原时在读取端去掉前导 `'` |
| CSV 行数比事件数多 | 已修复：值内换行现在会被转义成字面量 `\n`，一条事件一行 | — |
| 导出的 JSON 里邮箱是 `j**n@example.com` | 默认脱敏（`includeSensitive` 未开启） | 需要原文请设 `includeSensitive: true` 并确保输出目录受控 |
| 导出后内存里的报告内容变了 | 已修复：脱敏返回新对象，不改写入参 | — |

---

## 6. 相关文件

| 文件 | 说明 |
| --- | --- |
| `src/lib/audit-log/compliance-service.ts` | 合规报告服务（含本次加固的导出实现） |
| `src/lib/audit-log/export-service.ts` | 审计日志导出服务（R282-A 已做路径收敛，本文件为只读区） |
| `src/lib/audit-log/__tests__/compliance-service-r283.test.ts` | 本次加固的回归测试 |
| `src/lib/audit-log/__tests__/compliance-service.test.ts` | 合规服务既有测试（保持向后兼容） |
| `src/lib/audit-log/__tests__/export-service-r282.test.ts` | R282-A 导出服务加固测试 |
