# Backup 域文档（`src/lib/backup/**`）

> **文档状态**：由 T319 子代理基于源码实测生成（2026-11-01）。
> 源码范围：`src/lib/backup/`（7 个文件 + `__tests__/`）。
> **标注约定**：✅ **当前实现事实** = 从源码读出、可直接依赖；⚠️ **待确认** = 与 T317（backup 域修复）相关的待回填点。

---

## 1. 模块定位与职责

Backup 域提供 SQLite 数据的**备份 / 恢复 / 导出 / 导入 / 定时调度**能力，配套压缩与加密工具。

| 文件 | 职责 |
|---|---|
| `backup-core.ts` | 核心备份：创建、列举、读取、删除、恢复、统计 |
| `manager.ts` | `BackupManager` 门面类（全部静态方法），把 core / scheduler / data-export / compression / encryption 聚合成一站式 API |
| `scheduler.ts` | 定时备份：计划 CRUD、cron 化 `calculateNextRun`、作业执行与历史 |
| `data-export.ts` | 数据导出/导入：JSON、CSV、SQL 格式的 export / import |
| `compression.ts` | 压缩：`gzip` / `brotli` / `deflate` / `none` |
| `encryption.ts` | 加密：`aes-256-gcm` / `aes-256-cbc` / `none`，另有密钥生成、密码哈希校验 |
| `types.ts` | 全部类型与 Zod 校验 schema |

**存储布局（实测，路径基于 `process.cwd()`）**：

| 路径 | 常量 | 内容 |
|---|---|---|
| `<cwd>/backups/` | `BACKUP_DIR`（`backup-core.ts:26`） | 备份数据文件（`.json` / `.gz` / `.br`） |
| `<cwd>/backups/events.json` | `EVENTS_FILE`（`backup-core.ts:27`） | 备份事件流水 |
| `<cwd>/backups/<id>.metadata.json` | 拼接生成 | 每次备份的元数据 |
| `<cwd>/exports/` | `EXPORT_DIR`（`data-export.ts:13`） | 导出文件（`.json`）与 CSV 目录（`export-<id>-<ts>/`） |
| `<cwd>/backups/schedules.json` | `SCHEDULES_FILE`（`scheduler.ts:20`） | 定时备份计划 |
| `<cwd>/backups/jobs.json` | `JOBS_FILE`（`scheduler.ts:21`） | 备份作业历史 |

> ✅ **重要事实**：实测全仓 `grep` 显示，`src/lib/backup/**` **没有任何生产代码 import 它**（`src/components/BackupList.tsx` 与 `DataExportPanel.tsx` 请求的是 `/api/backup`，但 `src/app/api/backup/` 路由**不存在**）。该模块目前是「已实现但未接线」状态。详见 §11 B-1。

---

## 2. 公开 API 签名表（实测）

### 2.1 `backup-core.ts` — 核心备份

| 导出 | 签名 |
|---|---|
| `listBackups` | `async listBackups(): Promise<BackupMetadata[]>` — 扫 `BACKUP_DIR`，同名 `.metadata.json` 存在才认为有效 |
| `createBackup` | `async createBackup(options?: { compression?: CompressionAlgorithm; encryption?: { algorithm: EncryptionAlgorithm; key: string }; tables?: string[]; userId?: string }): Promise<BackupMetadata>` |
| `getBackup` | `async getBackup(backupId: string): Promise<{ metadata: BackupMetadata; data: Record<string, unknown[]> } \| null>` |
| `deleteBackup` | `async deleteBackup(backupId: string, userId?: string): Promise<boolean>` |
| `restoreBackup` | `async restoreBackup(options: RestoreOptions & { userId?: string }): Promise<{ success: boolean; message: string; error?: string }>` |
| `getBackupStatistics` | `async getBackupStatistics(): Promise<BackupStatistics>` |

### 2.2 `manager.ts` — `BackupManager` 门面（全静态方法）

| 方法 | 签名 |
|---|---|
| `createBackup` | `(options?: { compression?; encryption?: { algorithm; key }; tables?; userId? }): Promise<BackupMetadata>` |
| `listBackups` | `(): Promise<BackupMetadata[]>` |
| `getBackup` | `(backupId: string): Promise<{ metadata; data } \| null>` |
| `deleteBackup` | `(backupId: string, userId?: string): Promise<boolean>` |
| `restoreBackup` | `(options: RestoreOptions & { userId?: string }): Promise<{ success; message; error? }>` |
| `getStatistics` | `(): Promise<BackupStatistics>` |
| `createSchedule` | `(config: Omit<BackupConfig, 'id'>): Promise<BackupConfig>` |
| `listSchedules` | `(): Promise<BackupConfig[]>` |
| `updateSchedule` | `(scheduleId: string, updates: Partial<BackupConfig>): Promise<BackupConfig \| null>` |
| `cancelSchedule` | `(scheduleId: string): Promise<boolean>` |
| `runScheduledBackups` | `(): Promise<BackupJob[]>` |
| `triggerBackup` | `(scheduleId: string): Promise<BackupJob \| null>` |
| `getJobs` | `(limit?: number): Promise<BackupJob[]>` |
| `exportData` | `(options: ExportOptions): Promise<{ filename; path; size }>` |
| `importData` | `(filename: string, options: ImportOptions): Promise<{ success; message; error?; importedRecords? }>` |
| `listExports` | `(): Promise<Array<{ filename; path; size; format }>>` |
| `deleteExport` | `(filename: string): Promise<boolean>` |
| `compress` / `decompress` | `(data: string, algorithm: CompressionAlgorithm): Promise<string>` |
| `encrypt` / `decrypt` | `(data: string, algorithm: EncryptionAlgorithm, key: string): Promise<string>` |
| `generateKey` | `(): string`（32 字节 hex） |
| `getHealthStatus` | `(): Promise<{ status: 'healthy' \| 'warning' \| 'error'; backups: BackupStatistics; schedules: { total; enabled; disabled }; lastScheduledRun?: string }>` |
| `quickBackup` | `(userId?: string): Promise<BackupMetadata>`（GZIP 压缩快捷入口） |
| `quickRestore` | `(backupId: string, userId?: string): Promise<{ success; message; error? }>`（`truncateTables: true`） |
| `getScheduleSummary` | `(): Promise<{ daily; weekly; monthly; manual }>` |

### 2.3 `scheduler.ts` — 定时备份

| 导出 | 签名 |
|---|---|
| `getScheduledBackups` | `async getScheduledBackups(): Promise<BackupConfig[]>`（读 `schedules.json`，读失败返回 `[]`） |
| `scheduleBackup` | `async scheduleBackup(config: Omit<BackupConfig, 'id'>): Promise<BackupConfig>`（自动生成 `uuidv4()` id 与 `nextRunAt`） |
| `cancelScheduledBackup` | `async cancelScheduledBackup(scheduleId: string): Promise<boolean>` |
| `updateBackupSchedule` | `async updateBackupSchedule(scheduleId: string, updates: Partial<BackupConfig>): Promise<BackupConfig \| null>` |
| `runScheduledBackups` | `async runScheduledBackups(): Promise<BackupJob[]>`（只跑 `enabled` 且 `nextRunAt <= now` 的） |
| `getBackupJobs` | `async getBackupJobs(limit: number = 50): Promise<BackupJob[]>` |
| `getJobsForSchedule` | `async getJobsForSchedule(scheduleId: string): Promise<BackupJob[]>` |
| `triggerBackup` | `async triggerBackup(scheduleId: string): Promise<BackupJob \| null>`（手动立即执行） |

内部函数（未导出）：`calculateNextRun(frequency: BackupFrequency): string`、`saveSchedules`、`recordEvent`、`executeBackupSchedule`。

### 2.4 `data-export.ts` — 导出 / 导入

| 导出 | 签名 |
|---|---|
| `exportData` | `async exportData(options: ExportOptions): Promise<{ filename: string; path: string; size: number }>` |
| `exportToCSV` | `async exportToCSV(options: ExportOptions): Promise<{ filename: string; path: string; size: number }>` |
| `importData` | `async importData(filename: string, options: ImportOptions): Promise<{ success: boolean; message: string; error?: string; importedRecords?: number }>` |
| `importFromCSV` | `async importFromCSV(directory: string, options: ImportOptions): Promise<{ success; message; error?; importedRecords? }>` |
| `listExports` | `async listExports(): Promise<Array<{ filename; path; size; format }>>` |
| `deleteExport` | `async deleteExport(filename: string): Promise<boolean>` |

### 2.5 `compression.ts`

| 导出 | 签名 |
|---|---|
| `compressBackup` | `async compressBackup(data: string, algorithm: CompressionAlgorithm): Promise<string>`（gzip level 9；返回 base64） |
| `decompressBackup` | `async decompressBackup(data: string, algorithm: CompressionAlgorithm): Promise<string>` |
| `calculateCompressionRatio` | `(originalSize: number, compressedSize: number): number`（百分比；`originalSize === 0` 返回 0） |
| `estimateCompressedSize` | `(originalSize: number, algorithm: CompressionAlgorithm): number`（估算系数：none 1.0 / gzip 0.3 / brotli 0.25 / deflate 0.35） |

### 2.6 `encryption.ts`

| 导出 | 签名 |
|---|---|
| `encryptBackup` | `async encryptBackup(data: string, algorithm: EncryptionAlgorithm, password: string): Promise<string>`（16B salt + 16B IV + 密文，base64） |
| `decryptBackup` | `async decryptBackup(encryptedData: string, algorithm: EncryptionAlgorithm, password: string): Promise<string>` |
| `generateEncryptionKey` | `(): string`（`randomBytes(32).toString('hex')`） |
| `validateEncryptionKey` | `(key: string): boolean`（正则 `/^[0-9a-f]{64}$/i`） |
| `hashPassword` | `async hashPassword(password: string): Promise<{ hash: string; salt: string }>` |
| `verifyPassword` | `async verifyPassword(password: string, hash: string, salt: string): Promise<boolean>` |

### 2.7 `types.ts` — 类型与校验

| 导出 | 说明 |
|---|---|
| `BackupFrequency` | 枚举：`DAILY / WEEKLY / MONTHLY / MANUAL` |
| `BackupStatus` | 枚举：`PENDING / RUNNING / COMPLETED / FAILED / CANCELLED` |
| `CompressionAlgorithm` | 枚举：`NONE / GZIP / BROTLI / DEFLATE` |
| `EncryptionAlgorithm` | 枚举：`NONE / AES256GCM / AES256CBC` |
| `ExportFormat` | 枚举：`JSON / CSV / SQL` |
| `BackupEventType` | 枚举：`BACKUP_CREATED / BACKUP_DELETED / BACKUP_RESTORED / BACKUP_FAILED / SCHEDULE_CREATED / SCHEDULE_DELETED / EXPORT_COMPLETED / IMPORT_COMPLETED` |
| `BackupMetadata` | `{ id; filename; createdAt; size; compression; encryption; tables?; recordCount; userId?; checksum? }` |
| `BackupConfig` | `{ id; name; frequency; retentionDays; compression; encryption; encryptionKey?; enabled; tables?; schedule?; lastRunAt?; nextRunAt?; notificationEnabled }` |
| `BackupJob` | `{ id; configId; scheduledAt; status; startedAt?; completedAt?; error?; backupId? }` |
| `ExportOptions` | `{ format: ExportFormat; tables?; includeMetadata?; compress?; encryption?: { algorithm; key } }` |
| `ImportOptions` | `{ format: ExportFormat; truncateTables?; skipErrors?; dryRun? }` |
| `RestoreOptions` | `{ backupId: string; encryptionKey?; truncateTables?; skipErrors?; dryRun? }` |
| `BackupStatistics` | `{ totalBackups; totalSizeInBytes; totalSizeInMB; totalRecords; averageBackupSize; ... }` |
| `BackupNotification` | 通知配置 |
| `BackupEvent` | `{ type: BackupEventType; timestamp: string; data: { backupId?; scheduleId?; jobId?; userId?; metadata? } }` |
| **Zod schemas** | `BackupConfigSchema`（`name` 1-100 字符、`retentionDays` 1-3650 整数）、`RestoreOptionsSchema`（`truncateTables/skipErrors/dryRun` 默认 false）、`ExportOptionsSchema`（`includeMetadata` 默认 true、`compress` 默认 false） |

---

## 3. 数据流 / 调用关系

```
                       ┌─────────────── 写路径 ───────────────┐
   createBackup(opts)  → getDatabase() ─▶ SELECT name FROM sqlite_master
                       → 逐表 SELECT * ─▶ 打包 JSON
                       → compressBackup()   (gzip/brotli/deflate)
                       → encryptBackup()    (aes-256-gcm/cbc)
                       → 写 <backups>/<id>[.gz|.br]
                       → 写 <backups>/<id>.metadata.json
                       → recordEvent(BACKUP_CREATED) → <backups>/events.json
```

```
                       ┌─────────────── 读/恢复路径 ──────────┐
   listBackups()       → 扫 BACKUP_DIR，找 *.metadata.json
   getBackup(id)       → 读 metadata → 读数据文件 → decrypt → decompress → JSON.parse
   restoreBackup(opts) → decrypt(需 encryptionKey) → decompress → 逐表 DELETE/INSERT
                       → recordEvent(BACKUP_RESTORED)
   deleteBackup(id)    → 删数据文件 + metadata → recordEvent(BACKUP_DELETED)
```

```
                       ┌─────────── 定时路径 ───────────┐
   scheduleBackup(cfg) → schedules.json + calculateNextRun(frequency)
   runScheduledBackups() → 过滤 enabled && nextRunAt<=now
                        → executeBackupSchedule() → createBackup()
                        → jobs.json 记录 BackupJob
   triggerBackup(id)   → 立即执行一次，返回 BackupJob
```

```
                       ┌─────────── 导出/导入路径 ───────────┐
   exportData(opts)    → getDatabase() → 逐表 SELECT → JSON → <exports>/export-<id>-<ts>.json
   exportToCSV(opts)   → 逐表写 CSV 到 <exports>/export-<id>-<ts>/ + manifest.json
   importData(file)    → 读 JSON → 校验 format/tables → INSERT
   importFromCSV(dir)  → 读 manifest.json → 逐表 CSV → INSERT
```

**依赖**：`getDatabase()` / `getDatabaseSize()`（`src/lib/db/connection.ts`）、`uuidv4()`、`logger`（`src/lib/logger`）、`fs` / `path` / `zlib` / `crypto`。

---

## 4. 配置项与常量

| 项 | 值 | 位置 |
|---|---|---|
| `BACKUP_DIR` | `path.join(process.cwd(), 'backups')` | `backup-core.ts:26` |
| `EVENTS_FILE` | `<BACKUP_DIR>/events.json` | `backup-core.ts:27` |
| `EXPORT_DIR` | `path.join(process.cwd(), 'exports')` | `data-export.ts:13` |
| `SCHEDULES_FILE` | `<cwd>/backups/schedules.json` | `scheduler.ts:20` |
| `JOBS_FILE` | `<cwd>/backups/jobs.json` | `scheduler.ts:21` |
| gzip 压缩级别 | `createGzip({ level: 9 })` | `compression.ts:36` |
| salt 长度 | `randomBytes(16)` | `encryption.ts:33` |
| IV 长度 | `randomBytes(16)` | `encryption.ts:34` |
| 密钥长度 | `randomBytes(32)` → 64 hex 字符 | `encryption.ts:129` |
| `calculateNextRun` DAILY | 次日 02:00 | `scheduler.ts:165` |
| `calculateNextRun` WEEKLY | +7 天 02:00 | `scheduler.ts:170` |
| `calculateNextRun` MONTHLY | +1 月 02:00 | `scheduler.ts:174` |
| `getBackupJobs` 默认 limit | `50` | `scheduler.ts:392` |
| `BackupConfigSchema.retentionDays` | `1..3650` 整数 | `types.ts:176` |
| `BackupConfigSchema.name` | `1..100` 字符 | `types.ts:175` |

---

## 5. 环境变量

✅ **backup 域自身不读取任何环境变量。** 全部路径来自 `process.cwd()`，不可通过 env 配置。间接依赖：

| 变量 | 读取位置 | 默认值 | 说明 |
|---|---|---|---|
| `DATABASE_PATH` | `src/lib/db/connection.ts:55` | `/tmp/7zi-database.sqlite` | 备份的数据源 SQLite 路径 |
| `NODE_ENV` | `src/lib/db/connection.ts:60,73` | — | `test` 用内存库 |

⚠️ 见 §10 #BK-3：备份/导出目录目前**无法**通过 env 定制，多实例部署会互相覆盖。

---

## 6. 错误码与异常语义

### 6.1 结构化错误码（实测，全部为字符串字面量）

✅ backup 域用**字符串错误码**（`{ success: false, error: 'XXX' }`）而非异常：

| 错误码 | 出现位置 | 语义 |
|---|---|---|
| `BACKUP_NOT_FOUND` | `backup-core.ts` / `data-export.ts` | 备份文件或元数据不存在 |
| `ENCRYPTED_BACKUP_NO_KEY` | `backup-core.ts`（`getBackup` / `restoreBackup`） | 备份已加密但未提供 `encryptionKey` |
| `INVALID_FORMAT` | `data-export.ts`（`importData`） | 导入文件的 `format` 字段不合法 |
| `INVALID_MANIFEST` | `data-export.ts`（`importFromCSV`） | CSV 目录的 `manifest.json` 缺失或非法 |
| `UNSUPPORTED_FORMAT` | `data-export.ts` | 不支持的导出/导入格式 |

### 6.2 返回式失败（不抛异常）

| 场景 | 返回 |
|---|---|
| `getBackup` 备份不存在 | `null` |
| `getBackup` 备份已加密无密钥 | `{ success: false, error: 'ENCRYPTED_BACKUP_NO_KEY' }` 形态的失败对象 |
| `deleteBackup` 不存在 | `false` |
| `cancelScheduledBackup` 不存在 | `false` |
| `updateBackupSchedule` 不存在 | `null` |
| `getScheduledBackups` 读文件失败 | `[]` |
| `restoreBackup` 失败 | `{ success: false, message: string, error?: string }` |
| `importData` / `importFromCSV` 失败 | `{ success: false, message, error?, importedRecords? }` |

### 6.3 抛异常的场景

✅ `backup-core.ts`、`data-export.ts`、`scheduler.ts` 内部把异常 catch 后转成结构化失败；但以下情况会**向上抛**：
- `getDatabase()` 抛出的数据库连接错误（未在 try 内）；
- `scheduleBackup` / `runScheduledBackups` 中 `createBackup` 的非预期异常（部分路径无 try 包裹）；
- `manager.ts` 是纯转发，异常原样透传。

---

## 7. 测试覆盖现状与运行方式

✅ **测试文件与用例数（实测 `it(`/`test(` 计数）**

| 测试文件 | 用例数 | 覆盖对象 |
|---|---|---|
| `src/lib/backup/__tests__/backup-core.test.ts` | 21 | `backup-core.ts` |
| `src/lib/backup/__tests__/compression.test.ts` | 23 | `compression.ts` |
| `src/lib/backup/__tests__/data-export.test.ts` | 21 | `data-export.ts` |
| `src/lib/backup/__tests__/scheduler.test.ts` | 18 | `scheduler.ts` |
| **小计** | **83** | |

**未覆盖**（实测无对应测试文件）：
- `src/lib/backup/encryption.ts` — ❌ **无任何测试**（含 `hashPassword` / `verifyPassword` / `encryptBackup` / `decryptBackup` 全部加密路径）
- `src/lib/backup/manager.ts` — ❌ 无测试
- `src/lib/backup/types.ts`（Zod schemas）— ❌ 无测试

**运行方式（仓库根目录执行）**：

```bash
# 只跑 backup 域
npx vitest run src/lib/backup

# 单文件
npx vitest run src/lib/backup/__tests__/scheduler.test.ts

# 覆盖率
npx vitest run --coverage src/lib/backup
```

> ⚠️ **待确认 #BK-1**：上表为 T319 快照时刻静态计数，非实跑通过率。T317 正在修 backup 域失败用例（任务书点名 `backup-core` / `data-export` / `scheduler` / `manager`），完成后需回填。

---

## 8. 常见问题（FAQ）

**Q1：这个模块上线了吗？**
✅ **没有接线**。实测 `src/lib/backup/**` 没有任何生产代码 import；`src/components/BackupList.tsx` 和 `DataExportPanel.tsx` 调用 `/api/backup`，但 `src/app/api/backup/` **目录不存在**。真正在用的导出导入走的是 `src/lib/data-import-export.ts` + `/api/data/export`、`/api/data/import`。两者是两套独立实现。

**Q2：备份存在哪？怎么加密？**
✅ 存在 `process.cwd()/backups/`。`createBackup({ encryption: { algorithm, key } })` 时用 `encryptBackup`（AES-256-GCM/CBC，16B salt + 16B IV + 密文，base64 输出）。⚠️ **恢复时必须重新提供 `encryptionKey`**，否则返回 `ENCRYPTED_BACKUP_NO_KEY`。

**Q3：`getBackup` 能读加密备份吗？**
✅ 能读，但**必须提供密钥**。而 `getBackup(backupId)` 的签名**没有 key 参数**——它只能读未加密备份。加密备份的读取路径是 `restoreBackup(options)`（`options.encryptionKey`）。⚠️ 见 §11 B-2。

**Q4：`retentionDays` 会自动清理旧备份吗？**
✅ 不会自动清理。`BackupConfig.retentionDays` 只被记录在配置里；`runScheduledBackups` 不会删除超期备份，也没有 `cleanupExpiredBackups` 函数。需手动 `deleteBackup`。

**Q5：`calculateNextRun` 支持 cron 表达式吗？**
✅ 不支持。`BackupConfig.schedule` 字段存在（注释写 "Cron-like schedule"），但 `calculateNextRun` 只按 `frequency` 枚举（daily/weekly/monthly）推算下次时间，**`schedule` 字段实际未被使用**。⚠️ 见 §11 B-3。

**Q6：`estimateCompressedSize` 准吗？**
✅ 是**粗略估算**，基于固定比率（gzip 0.3 / brotli 0.25 / deflate 0.35），不反映真实内容。

**Q7：`verifyPassword` 的哈希安全吗？**
✅ 使用 `crypto.scrypt`（`generateKey` 内部）+ 随机 16B salt，等价性靠 `===` 字符串比较。⚠️ 非 `timingSafeEqual`，存在理论上的时序侧信道；且未做内存硬化（scrypt 参数未显式调优）。见 §11 B-4。

**Q8：多个实例共享代码目录会互相覆盖备份吗？**
✅ 会。所有路径基于 `process.cwd()`，无实例隔离、无锁机制。并发 `createBackup` 可能产生同名文件竞争。

---

## 9. 相关源文件路径索引

```
src/lib/backup/backup-core.ts      # 核心备份 CRUD + 统计
src/lib/backup/manager.ts          # BackupManager 静态门面
src/lib/backup/scheduler.ts        # 定时备份
src/lib/backup/data-export.ts      # 导出/导入
src/lib/backup/compression.ts      # 压缩
src/lib/backup/encryption.ts       # 加密 + 密码哈希
src/lib/backup/types.ts            # 类型 + Zod schema
src/lib/backup/__tests__/          # 4 个测试文件
src/lib/db/connection.ts           # getDatabase / getDatabaseSize
src/lib/logger/                    # logger
src/components/BackupList.tsx      # UI（调 /api/backup，路由缺失）
src/components/DataExportPanel.tsx # UI（调 /api/backup，路由缺失）
```

**相关但独立的两套实现（易混淆）**：
- `src/lib/data-import-export.ts` + `src/app/api/data/export/`、`src/app/api/data/import/` — **实际在用**
- `src/app/api/export/`、`src/app/api/import/` — 另一套异步导出/导入（含 `jobs/`、`sync/`、`async/`）

**已有相关文档（历史，可能过期）**：
- `docs/BACKUP-POLICY.md` — 描述的是 **OpenClaw 工作区目录备份**（`/root/.backup/`、`backup.sh`），与本模块的**数据库备份**是两回事，不要混用。

---

## 10. ⚠️ 待确认（T317 修复后需回填）

| # | 待确认点 | 说明 |
|---|---|---|
| BK-1 | **用例数与通过率** | §7 为静态计数；T317 完成后回填实跑数字。 |
| BK-2 | **`manager.ts` 是否纳入修复范围** | T317 任务书点名 `backup-core` / `data-export` / `scheduler` / `manager`，需确认 manager 是否有行为变更。 |
| BK-3 | **目录路径是否支持 env 定制** | 当前硬编码 `process.cwd()`。若 T317 新增 `BACKUP_DIR` / `EXPORT_DIR` env，需回填 §4/§5。 |
| BK-4 | **`encryption.ts` 无测试** | 是否补测试由 T317 决定；若补，需回填 §7。 |
| BK-5 | **`/api/backup` 路由缺失** | `BackupList.tsx` 依赖的路由不存在。T317 是否补路由（从而真正接线本模块）需确认；若补，需回填 §3 数据流与 §9。 |
| BK-6 | **`schedule` 字段未生效** | 若 T317 实现真正 cron，需回填 §4 与 FAQ Q5。 |
| BK-7 | **错误码是否统一为常量枚举** | 当前是散落的字符串字面量，若 T317 抽成枚举需回填 §6.1。 |
| BK-8 | **`src/lib/data-import-export.ts` 是否并入本域** | 两套导出实现并存，是否收敛需主管决定。 |

---

## 11. 需源码修复清单（发现但未改动）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| B-1 | 全域 | `src/lib/backup/**` 完全未被引用；UI 依赖的 `/api/backup` 路由不存在 → 前端功能 404 | 补 `src/app/api/backup/**` 路由，或把 UI 切到 `/api/data/export` |
| B-2 | `backup-core.ts:283` | `getBackup(backupId)` 无法传 `encryptionKey`，加密备份不可读 | 增加可选 `encryptionKey` 参数 |
| B-3 | `scheduler.ts:161` | `BackupConfig.schedule`（cron 字符串）被定义但从未使用，`calculateNextRun` 只认枚举 | 实现 cron 解析，或删除该字段 |
| B-4 | `encryption.ts:156` | `verifyPassword` 用 `===` 比较哈希，且 `hashPassword` 未做内存硬化参数调优 | 改用 `crypto.timingSafeEqual` + 显式 scrypt cost |
| B-5 | `backup-core.ts` / `scheduler.ts` | 无文件锁，多进程/多实例并发写同一 `schedules.json` / `events.json` 会丢数据 | 加文件锁或改用 SQLite 存调度表 |
| B-6 | `scheduler.ts` | `retentionDays` 完全未被使用，超期备份永不自动清理 | 实现 `cleanupExpiredBackups()` 并在 `runScheduledBackups` 后调用 |
| B-7 | `types.ts` | `ExportFormat` 含 `SQL`，但 `data-export.ts` 未实现 SQL 导出分支 | 实现或移除该枚举值 |
| B-8 | `backup-core.ts:396` | 恢复加密备份时 `encryptionKey` 传错会静默失败或抛底层 crypto 错误 | 捕获并转成明确错误码 |

> 以上均未改动源码，交由 T317 或主管处理。
