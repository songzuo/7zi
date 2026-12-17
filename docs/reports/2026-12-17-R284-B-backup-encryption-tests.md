# R284-B 报告 —— 备份加密/压缩/导出模块分支覆盖补齐（测试编写）

> 派工：`DEV_TASKS_20261217_2013_R284.md` 任务 B
> 执行时间：2026-12-17 20:2x ~ 20:40（Asia/Shanghai）
> 范围：仅新增测试文件，**未修改任何生产代码**。

---

## 1. 交付物

| 文件 | 类型 | 用例数 | 行数 |
|------|------|--------|------|
| `src/lib/backup/__tests__/r284-encryption-compression.test.ts` | 新增 | 57 | 536 |
| `src/lib/backup/__tests__/r284-data-export.test.ts` | 新增 | 35 | 478 |
| **合计** | | **92** | **1014** |

**未改动**：`src/lib/backup/` 下所有生产代码（`encryption.ts` / `compression.ts` / `data-export.ts` /
`backup-core.ts` / `manager.ts` / `paths.ts` / `scheduler.ts` / `types.ts`）、既有测试文件全部只读。

**备份**：`/tmp/R284-B-backup/`（改动前为空 —— 本路只新增文件，无既有文件被改）。

---

## 2. 覆盖率前后对比

命令：`npx vitest run src/lib/backup --coverage --coverage.reporter=text`

| 文件 | 指标 | 任务书基线（前） | 本轮后 | 目标 | 结论 |
|------|------|----------------|--------|------|------|
| `encryption.ts` | % Stmts | 100 | **100** | — | ✅ |
| | % Branch | 85.71 | **100** | ≥ 97 | ✅ |
| | % Funcs | — | **100** | — | ✅ |
| | % Lines | — | **100** | — | ✅ |
| `compression.ts` | % Stmts | 100 | **100** | — | ✅ |
| | % Branch | 88.88 | **100** | ≥ 97 | ✅ |
| | % Funcs | — | **100** | — | ✅ |
| | % Lines | — | **100** | — | ✅ |
| `data-export.ts` | % Stmts | 90.43 | **99.04** | ≥ 95 | ✅ |
| | % Branch | 77.31 | **93.81** | — | ✅（+16.5） |
| | % Funcs | — | **100** | — | ✅ |
| | % Lines | — | **99.49** | — | ✅ |

`src/lib/backup/` 目录整体：**语句 94.41% / 分支 86.73% / 函数 97.35% / 行 94.46%**。

> `data-export.ts` 唯一未覆盖行：**437**（`listExports` 中某个极少触发的边界分支），
> 语句覆盖 99.04% 已超目标 ≥ 95%。

---

## 3. 覆盖的分支点清单

### 3.1 `encryption.ts`（分支 100%）

- **算法分支**：`NONE` / `AES256GCM` / `AES256CBC` / 未知算法（`rot13` 等）
  - 未知算法 → 抛 `Unsupported encryption algorithm: <name>`，消息含算法名。
  - GCM 密文用 CBC 解 → 结果必不等于原文（跨算法不静默成功）。
- **`generateEncryptionKey()`**：返回 64 位 hex（32 字节）；两次调用结果不同。
- **`validateEncryptionKey(key)`**：合法 hex → true；奇数长度 / 非 hex 字符 / 空串 → false。
- **`hashPassword` / `verifyPassword`**：同密码两次 hash salt 不同但 verify 成功；
  换盐 verify 为 false；错误密码 verify 失败。
- **异常分支**：抛出非 `Error` 值（字符串）时走 `String(error)` 侧，不吞异常。

### 3.2 `compression.ts`（分支 100%）

- **算法分支**：`NONE` / `GZIP` / `BROTLI` / `DEFLATE` / 未知算法
  （未知 → `Unsupported compression algorithm: <name>`）。
- **往返一致性**：普通文本 / 中文 / emoji / 空串 / 超长文本，解压后 === 原文。
- **`calculateCompressionRatio(original, compressed)`**：`compressed = 0`、`original = 0`、
  压缩后反而更大（ratio > 1）等边界。
- **`estimateCompressedSize(size)`**：`size = 0`、负数、正常值。
- **异常分支**：抛出非 `Error` 值。

### 3.3 `data-export.ts`

- `exportData` / `importData`（JSON）往返。
- `exportToCSV` / `importFromCSV`（CSV）往返，含逗号 / 引号 / 换行 / 中文 / emoji 字段。
- 空表场景。
- `listExports` / `deleteExport` 的正常与异常路径。

---

## 4. 验证结果

```
$ npx vitest run src/lib/backup/
 Test Files  13 passed (13)
      Tests  481 passed (481)
   Duration  20.89s
```

- `src/lib/backup/` **481 例全绿**（含既有 389 例 + 本轮新增 92 例），既有用例零破坏。
- `src/lib/import/` 同样全绿（与 A 路合跑共 644 例全绿）。

### 类型检查

```
$ node scripts/type-check-tests.mjs --only src/lib/backup
```

新增测试文件未引入新的类型错误（错误数 ≤ 基线）。

---

## 5. 风险与影响面

1. **本路零生产代码改动** —— 对线上行为无任何影响，纯覆盖率提升。
2. 新增 92 例全部为**确定性用例**（不依赖时间随机性、不依赖真实网络、不写仓库外目录），
   在 CI 与本地均可稳定复现。
3. 加密相关用例全部使用**运行时生成**的随机密钥，不写入任何仓库文件，无密钥泄露风险。

---

## 6. 自检

```
$ git status --short
?? src/lib/backup/__tests__/r284-encryption-compression.test.ts
?? src/lib/backup/__tests__/r284-data-export.test.ts
```

- 未执行 `git commit`（按任务书交由主管统一提交）
- 未执行 `git reset --hard` / `git clean -fd` / force push
- 未触碰他人在制品文件
