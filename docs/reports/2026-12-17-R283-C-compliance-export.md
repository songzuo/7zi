# R283 任务 C 报告 — 审计日志导出安全加固 & 新增导出文档

- 执行者：R283-C 子代理
- 日期：2026-12-17
- 范围：`src/lib/audit-log/compliance-service.ts`（改）+ `src/lib/audit-log/__tests__/compliance-service-r283.test.ts`（新增）+ `docs/AUDIT_LOG_EXPORT.md`（新增）
- 只读区：`src/lib/audit-log/` 下其他文件（含 `export-service.ts`）**未改动**
- 未执行 `git commit`（由主管统一提交）

---

## 1. 改动概览

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `src/lib/audit-log/compliance-service.ts` | 修改 | CSV 统一转义 + 公式注入防护 + 路径收敛 + 新增 `exportReport()` 统一入口 |
| `src/lib/audit-log/__tests__/compliance-service-r283.test.ts` | 新增 | 24 条回归用例 |
| `docs/AUDIT_LOG_EXPORT.md` | 新增 | 导出能力文档 |

备份：`/tmp/R283-C-backup/compliance-service.ts`；补丁：`/tmp/R283-C.patch`（改前生成）。

---

## 2. 实测确认的缺陷（先实测再改）

### 2.1 CSV 公式注入（OWASP CSV Injection）

**实测**：旧实现只对 `message` 列做引号包裹（`"${message.replace(/"/g,'""')}"`），
其余 11 列（`id` / `username` / `resource.id` 等）直接裸拼。构造
`id: "=cmd|'/c calc'!A1"` 写出的 CSV 里该单元格就是 `=cmd|'/c calc'!A1`，
在 Excel/Numbers 里双击即被当公式执行。

**修复**（`escapeCsvCell()`，三步统一处理所有单元格）：
1. 值以 `= + - @ \t \r` 开头 → 前置单引号 `'`（公式注入防护）；
2. 值中的 `\r\n` / `\r` / `\n` → 字面量 `\r\n` / `\r` / `\n`（防行结构错乱）；
3. 含 `,` 或 `"` 的字段 → 双引号包裹，内部 `"` 双写成 `""`。

### 2.2 CSV 行结构被换行破坏

**实测**：旧实现 `event.message` 含 `\n` 时，该事件在 CSV 里被拆成两行，
行数与事件数对不上。

**修复**：换行统一转义为字面量（见 2.1 第 2 步）。回归用例断言
`content.split('\n').length === 2`（表头 + 1 行）。

### 2.3 输出路径未收敛（路径穿越）

**实测**：旧实现 `exportAsJson/exportAsCsv` 直接把 `outputPath` 交给
`fs.mkdir(dirname)` + `fs.writeFile`。实测传入
`${tmpDir}/../../etc/pwn.json` 后，**文件确实被写到了 `/etc/pwn.json`**
（测试期间产生，已手动清理 `/etc/pwn.json`、`/etc/pwn.csv`、`/evil.json`）。

**修复**：新增 `resolveExportPath()`，与 R282-A `export-service.ts` 的
`resolveOutputPath` 同思路，三层收敛：
1. 拒绝含 NUL 字节的路径；
2. 拒绝任何含 `..` 路径段的路径（`/` 或 `\` 分隔）；
3. 构造时传入 `exportBaseDir` 时，最终路径必须落在该目录内
   （`path.relative` 判断，跨目录 / 绝对路径均拒绝）。

未显式传 `outputPath` 时，自动生成到导出基目录：默认 `process.cwd()/exports/`，
指定了 `exportBaseDir` 则用该目录。

### 2.4 就地改写入参

**实测/确认**：`sanitizeReport()` 早已返回新对象（历史修复），CSV 导出路径
（`exportAsCsv`）**不存在**对入参 report 的写操作 —— 它只读 `report.events`。
本次新增用例把这条作为回归断言固定下来（JSON + CSV 各一条）。

### 2.5 向后兼容

既有 `src/lib/audit-log/__tests__/compliance-service.test.ts`（31 例）与
`T813-compliance-service.test.ts` 的导出断言全部保持通过 —— 旧用例期望的
`"say ""hi"""`（引号双写）与 `,,,`（空列）语义在新转义逻辑下不变。

---

## 3. 新功能：`exportReport()` 统一导出入口

```ts
export interface AuditComplianceExportOptions {
  format: 'json' | 'csv';
  outputPath?: string;   // 省略则自动生成到导出基目录
  fileName?: string;     // 自动生成文件名时的基名
}

public async exportReport(
  report: ComplianceReport,
  options: AuditComplianceExportOptions
): Promise<string>
```

行为：
- `format` 支持 `json` / `csv`，CSV 复用修好的转义逻辑；
- 路径做与底层方法一致的收敛校验；
- 目录不存在时**自动创建**；
- 返回**真实落盘路径**（绝对路径，不是请求路径）；
- 失败时抛错且**带具体原因**：
  `Failed to export compliance report as csv to <path>: <原始原因>`；
- 不支持格式 / 缺 format 也有明确报错。

同时新增构造参数 `exportBaseDir?: string`（可选），用于设定导出基目录白名单。

---

## 4. 验证结果

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 目标用例 | `npx vitest run src/lib/audit-log/__tests__/compliance-service.test.ts src/lib/audit-log/__tests__/compliance-service-r283.test.ts` | ✅ **55 passed**（31 既有 + 24 新增） |
| 目录全量 | `npx vitest run src/lib/audit-log/` | ✅ **21 files / 718 tests passed** |
| 类型检查（基线，改前） | `node scripts/type-check-tests.mjs --only src/lib/audit-log` | 6 错误（T812 / T813 / T844 / file-storage-factory，**均为既有文件**） |
| 类型检查（改后） | 同上 | **6 错误，与基线持平**，新增测试文件零错误 |
| Lint | `npx eslint src/lib/audit-log/compliance-service.ts` | ✅ 0 error |

新增用例覆盖：公式注入（`=` / `+` / `-` / `@` / `\t` / `\r`）、非 message 列受保护、
普通值不误伤、逗号/引号转义、换行与 CRLF 转义、路径穿越（JSON / CSV / exportReport）、
NUL 字节、基目录白名单内外、`exportReport` 的 json/csv/自动建目录/默认基目录/
`fileName`/非法格式/写盘失败、不改写入参（JSON + CSV）。

> 注：基线 6 个类型错误全部落在本次**只读区**文件里，本次未触碰。

---

## 5. 自检（`git status --short`）

本次仅产生：

```
 M src/lib/audit-log/compliance-service.ts
?? docs/AUDIT_LOG_EXPORT.md
?? src/lib/audit-log/__tests__/compliance-service-r283.test.ts
```

其余 `M` / `??` 均为他人在制品，未触碰；未执行 `git commit`；
未改 `docs/INDEX.md` / `README.md` / `HEARTBEAT.md`。

---

## 6. 文档

`docs/AUDIT_LOG_EXPORT.md` 含：能力总览（两套服务 / 三个入口对照表）、CSV 转义与
公式注入防护（含转义前后示例表）、路径收敛与安全边界（三层校验 + 使用建议）、
`exportReport()` 代码示例与返回值说明、常见错误与排查表、相关文件索引。
