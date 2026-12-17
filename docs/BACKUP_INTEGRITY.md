# 备份完整性校验（verifyBackupIntegrity）

> R284-C 新增能力。文档对应源码：`src/lib/backup/backup-core.ts`，导出入口：`src/lib/backup/index.ts`。

## 1. 能力总览

`verifyBackupIntegrity()` 对指定备份**重算 sha256 校验和**并与元数据中记录的校验和比对，
用于在恢复之前确认备份本体**没有被篡改或损坏**。

函数**从不抛异常**：所有失败场景（备份不存在、加密备份、文件损坏、校验和不匹配）
都转换成结构化的 `BackupIntegrityResult` 返回，`valid=false` + `reason` 说明原因。

### 函数签名

```ts
export async function verifyBackupIntegrity(backupId: string): Promise<BackupIntegrityResult>
```

### 参数

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `backupId` | `string` | 备份 id（即 `createBackup()` 返回的 `metadata.id`，uuid v4）。不是文件名；文件名由 id 派生（`<id>.json` / `<id>.json.gz` / `<id>.json.br`）。 |

### 返回值 `BackupIntegrityResult`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `valid` | `boolean` | 备份本体是否与创建时的校验和一致。`true` 表示可以放心恢复。 |
| `checksumExpected` | `string` | 元数据中记录的期望校验和（sha256 hex，64 位）。备份不存在时为 `''`。 |
| `checksumActual` | `string` | 本次按 `createBackup()` 口径重算出来的校验和（sha256 hex）。备份不存在/读取失败时为 `''`。 |
| `sizeInBytes` | `number` | 备份文件在磁盘上的实际字节数（`fs.stat().size`）。备份不存在时为 `0`。 |
| `reason?` | `string` | 校验失败原因。仅在 `valid=false` 时出现；`valid=true` 时为 `undefined`。 |

### 失败原因一览（`reason` 的取值）

| 场景 | `reason` 文本 |
| --- | --- |
| 备份不存在 | `备份不存在: <id>` |
| 备份列表读取失败 | `读取备份列表失败: <msg>` |
| 备份文件丢失 | `备份文件不存在: <filename> (<msg>)` |
| 加密备份（无密钥） | `加密备份需要密钥，无法校验 (加密算法: <alg>)` |
| 文件读取失败 | `备份文件读取失败: <msg>` |
| 解压失败 | `备份文件解压失败，文件可能已损坏: <msg>` |
| JSON 解析失败 | `备份文件损坏，JSON 解析失败: <msg>` |
| 缺少 metadata | `备份文件损坏，缺少 metadata 字段` |
| 元数据缺 checksum | `备份元数据缺少校验和，无法验证完整性` |
| 备份体内 checksum 与元数据不一致 | `备份体内的校验和与元数据不一致: <a> != <b>` |
| 校验和不匹配 | `校验和不匹配: 期望 <expected>, 实际 <actual>` |

## 2. 校验和的计算口径（关键）

这是最容易踩坑的地方。`createBackup()` 计算校验和的**准确顺序**是：

```ts
// 1) 组装 backup 对象（metadata.checksum 初始为 ''，sizeInBytes/sizeInMB 初始为 0）
const backup = { metadata, data: backupData, _system: {...} }

// 2) 序列化并写盘
let content = JSON.stringify(backup, null, 2)
content = await compressBackup(content, compression)   // 可选
content = await encryptBackup(content, alg, key)       // 可选
await fs.writeFile(filePath, content, 'utf-8')

// 3) 写盘之后才回填大小
const stats = await fs.stat(filePath)
metadata.sizeInBytes = stats.size
metadata.sizeInMB = stats.size / (1024 * 1024)

// 4) 再算校验和（注意：metadata 与 backup.metadata 是同一个对象引用！）
metadata.checksum = createHash('sha256')
  .update(JSON.stringify(backup, null, 2))
  .digest('hex')
```

由此推出**两个必须复刻的细节**：

1. **`metadata.checksum` 在被哈希的字节流里恒为 `''`** —— 因为第 4 步的赋值发生在
   `JSON.stringify` 求值**之后**（右侧先求值，左侧再赋值）。
2. **`metadata.sizeInBytes` / `metadata.sizeInMB` 在被哈希的字节流里是「写盘后的真实文件大小」** ——
   因为第 3 步已经回填了它们，而 `backup.metadata` 与 `metadata` 是同一个对象。

而**磁盘上备份体里保存的 `metadata.sizeInBytes` 仍然是 `0`** —— 那是第 2 步写盘那一刻的值。
所以直接从文件里读出的 body 再算一遍哈希，**永远对不上**。

### 可复现的复算代码片段

```ts
import { createHash } from 'crypto'
import fs from 'fs/promises'
import { decompressBackup } from '@/lib/backup/compression'

async function recomputeChecksum(filePath: string, compression: 'none' | 'gzip' | 'brotli') {
  let content = await fs.readFile(filePath, 'utf-8')
  if (compression !== 'none') {
    content = await decompressBackup(content, compression)
  }
  const body = JSON.parse(content)
  const stats = await fs.stat(filePath)

  // 复刻 createBackup() 的口径
  const recomputed = {
    ...body,
    metadata: {
      ...body.metadata,
      checksum: '',                                   // ① 恒为 ''
      sizeInBytes: stats.size,                       // ② 写盘后的真实大小
      sizeInMB: stats.size / (1024 * 1024),          // ③ 同上
    },
  }

  return createHash('sha256')
    .update(JSON.stringify(recomputed, null, 2))     // ④ 缩进 2 的 JSON
    .digest('hex')
}
```

`verifyBackupIntegrity()` 内部做的就是上面这段（外加路径解析、加密判定、错误转 reason）。

> ⚠️ 另外两个必须一致的点：序列化必须是 `JSON.stringify(x, null, 2)`（缩进 2），
> 键顺序必须与写盘时一致（JS 对象键序是插入序，所以要**展开原对象再覆盖 metadata**，
> 不能凭空构造一个新对象，否则字段顺序会变，哈希必不一致）。

## 3. 加密备份的边界

`createBackup()` 支持 `encryption: { algorithm, key }`（`aes-256-gcm` / `aes-256-cbc`）。
加密发生在压缩之后，因此**磁盘上的备份体是密文**。

`verifyBackupIntegrity()` 的签名**不接受密钥参数**，因此：

- 检测到 `metadata.encryption !== 'none'` 时，直接返回
  `valid=false`，`reason='加密备份需要密钥，无法校验 (加密算法: <alg>)'`；
- **不会**返回 `valid=true`，也**不会**用密文去算一个必然不匹配的哈希 ——
  那样只会给出误导性的「校验和不匹配」。

加密备份要真正验证完整性，请走 `restoreBackup({ backupId, encryptionKey })`：
解密成功本身就是最强的完整性验证（`aes-256-gcm` 带 auth tag，密文被改动会解密失败）。
如需在使用前先做一次「文件是否完整」的粗筛，可对备份文件本身做 sha256 并与外部记录比对。

## 4. 使用示例

```ts
import { verifyBackupIntegrity, restoreBackup } from '@/lib/backup'

// 恢复前先验完整性
const check = await verifyBackupIntegrity(backupId)

if (!check.valid) {
  console.warn(`备份 ${backupId} 校验未通过：${check.reason}`)
  // 期望 vs 实际，方便排障
  console.warn({ expected: check.checksumExpected, actual: check.checksumActual })
  return
}

const res = await restoreBackup({ backupId, encryptionKey })
console.log(res.success)
```

批量体检（例行巡检）：

```ts
import { listBackups, verifyBackupIntegrity } from '@/lib/backup'

for (const b of await listBackups()) {
  const r = await verifyBackupIntegrity(b.id)
  if (!r.valid) {
    logger.warn(`备份 ${b.id} (${b.filename}) 完整性校验失败：${r.reason}`)
  }
}
```

## 5. 与 listBackups / getBackup / restoreBackup 的关系

| API | 职责 | 是否校验完整性 |
| --- | --- | --- |
| `listBackups()` | 列出备份（读侧车元数据，缺失时回退读备份体头部）。**只做元数据形状校验**（id/createdAt/recordCounts/tables），不校验内容。 | ❌ |
| `getBackup(id)` | 读取备份载荷（表数据 + `_system`）。解压后 `JSON.parse`，**解析失败返回 `null`（不抛）**，但内容被改动过它察觉不到。 | ❌ |
| `restoreBackup(opts)` | 真正把数据写回数据库。会解密（缺密钥直接失败）、会解压、会检查 `metadata.tables` 是否是数组（损坏归档返回 `BACKUP_CORRUPTED`）。 | ⚠️ 部分（结构层） |
| `verifyBackupIntegrity(id)` | 重算 sha256 与元数据比对，**内容级**完整性校验。 | ✅ |

**谁该在什么时候调它**

- **恢复之前**（`restoreBackup` 之前调）：确认备份本体没被改过，避免把被污染的数据灌进库。
- **定期巡检**：定时批量跑 `listBackups()` → 逐个 `verifyBackupIntegrity()`，
  失败的备份应当告警并考虑清理/重建。
- **备份产出之后**：紧接着自检一次，确认写盘过程没有截断/损坏（配合 `checksum` 落库）。
- **不需要调的场景**：加密备份的无密钥体检（会直接返回「需要密钥」）、
  以及「只想看看有哪些备份」（用 `listBackups`）。

三者不互斥：`listBackups` 负责「有哪些」，`verifyBackupIntegrity` 负责「内容对不对」，
`restoreBackup` 负责「写回去」。

## 6. 常见错误与排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `reason='备份不存在: <id>'` | id 写错；备份已删除；`BACKUP_DIR` 指向了别的目录 | 用 `listBackups()` 确认 id 与目录 |
| `reason` 含 `JSON 解析失败` | 备份体被截断或写坏 | 重建备份；检查磁盘剩余空间 |
| `reason` 含 `解压失败` | 压缩层损坏（gzip/brotli） | 重建备份 |
| `reason` 含 `校验和不匹配` | 备份体内容与创建时不一致（被改过） | 视为不可信，**不要恢复**；查谁改的 |
| `reason` 含 `缺少 metadata` | 备份体结构被破坏 | 重建备份 |
| `reason` 含 `缺少校验和` | 侧车元数据里 `checksum` 为空（老版本备份或元数据被清空） | 无法验证；重建备份 |
| `reason='加密备份需要密钥，无法校验'` | 备份是加密的 | 改用 `restoreBackup({ encryptionKey })`；或对密文文件做外部 sha256 |
| 明明没改却报不匹配 | 复算口径不一致（缩进不是 2、`sizeInBytes` 用了文件里那个 0、字段顺序变了） | 对照本文第 2 节逐项核对 |

## 7. 相关文件

| 文件 | 说明 |
| --- | --- |
| `src/lib/backup/backup-core.ts` | `verifyBackupIntegrity()` / `BackupIntegrityResult` 实现 |
| `src/lib/backup/index.ts` | 对外导出 |
| `src/lib/backup/__tests__/backup-integrity-r284.test.ts` | 用例（正常 / 篡改 / 损坏 / 不存在 / 加密 / 压缩） |
| `src/lib/backup/paths.ts` | 备份目录解析（`BACKUP_DIR` 可覆盖） |
| `src/lib/backup/compression.ts` | gzip / brotli / deflate 解压 |
