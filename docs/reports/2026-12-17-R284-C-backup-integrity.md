# R284-C 报告 —— 备份完整性校验 verifyBackupIntegrity

- **任务**：R284-C（新功能 + 文档）
- **日期**：2026-12-17
- **仓库**：`/root/.openclaw/workspace`，分支 `main`
- **基线 HEAD**：`7bdbb91f7f feat(audit-log): 合规报告导出 CSV 注入防护与路径收敛，新增统一导出入口（R283-C）`
- **未提交**：本路**没有**执行 `git commit`（按任务书由主管统一提交）

## 1. 改动文件

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `src/lib/backup/backup-core.ts` | 修改 | 新增 `BackupIntegrityResult` 接口 + `verifyBackupIntegrity()` 实现 |
| `src/lib/backup/index.ts` | 修改（仅追加导出） | `export { verifyBackupIntegrity } from './backup-core'` + `export type { BackupIntegrityResult }` |
| `src/lib/backup/__tests__/backup-integrity-r284.test.ts` | 新增 | 22 条用例 |
| `docs/BACKUP_INTEGRITY.md` | 新增 | 能力总览 / 校验和口径 / 加密边界 / 使用示例 / 排查表 / 与其它 API 的关系 |
| `docs/reports/2026-12-17-R284-C-backup-integrity.md` | 新增 | 本报告 |

**未触碰**（只读区）：`encryption.ts` / `compression.ts` / `manager.ts` / `scheduler.ts` / `paths.ts` /
`types.ts` / `data-export.ts` / `src/lib/backup/__tests__/` 下既有测试；
未触碰 `docs/INDEX.md` / `README.md` / `HEARTBEAT.md`；
未触碰任务书列出的他人在制品（`7zi-frontend/next.config.ts`、`src/lib/common.ts` 等）。

## 2. 校验和口径 —— 先探针后实现

任务书点名的最大坑是校验和口径。**先写探针**（临时 `probe-r284.test.ts`，实现完成后已删除）
在真实 `createBackup()` 产物上比对两种候选口径，输出：

```
stored body metadata.sizeInBytes = 0
stored body metadata.checksum = ""
actual file size = 707
meta.sizeInBytes = 707
variantA (body 原样, 仅把 checksum 置空)          = 2a02e6...  false   ← 不匹配
variantB (再把 sizeInBytes/sizeInMB 置为文件实际大小) = d406ba...  true    ← 匹配
```

压缩（gzip）备份同样验证：`variantB` 仍为 `true`。

**结论（与实现一致）**：
- 磁盘上备份体里的 `metadata.sizeInBytes` 是 **0**（写盘那一刻的值）；
- 但被哈希的字节流里 `metadata.sizeInBytes/sizeInMB` 是**写盘后的真实文件大小**
  （`createBackup()` 里 `backup.metadata` 与 `metadata` 是同一个对象引用，第 3 步回填大小后
  第 4 步才 `JSON.stringify`）；
- 被哈希的字节流里 `metadata.checksum` 恒为 `''`（赋值发生在 `JSON.stringify` 求值之后）；
- 序列化必须是 `JSON.stringify(backup, null, 2)`（缩进 2），且键序须与写盘时一致
  → 实现里用 `{ ...parsed, metadata: {...} }` 展开原对象后覆盖 metadata，而不是重建对象。

复算代码片段已写进 `docs/BACKUP_INTEGRITY.md` 第 2 节。

## 3. 实现要点

`verifyBackupIntegrity(backupId)` 的执行链路：

1. `listBackups()` 定位备份 → 拿到 `metadata.filename`（与 `getBackup()` 相同的路径解析逻辑）。
   列表读取失败 → `valid=false, reason='读取备份列表失败: <msg>'`。
2. 找不到 → `valid=false, reason='备份不存在: <id>'`（**不抛异常**）。
3. `fs.stat()` 取真实大小（校验和口径依赖它）；文件丢失 → 明确 reason。
4. `metadata.encryption !== 'none'` → `valid=false,
   reason='加密备份需要密钥，无法校验 (加密算法: <alg>)'`。
   **不假装通过**，也不用密文去算一个必然不匹配的哈希。
5. 读文件 + 按 `metadata.compression` 解压（gzip/brotli/deflate）→ 失败转 reason。
6. `JSON.parse` → 失败转 reason（`备份文件损坏，JSON 解析失败: <msg>`）；
   解析成功但缺 `metadata` → `备份文件损坏，缺少 metadata 字段`。
7. 按上述口径重算 sha256：
   `JSON.stringify({ ...parsed, metadata: { ...parsed.metadata, checksum: '', sizeInBytes, sizeInMB } }, null, 2)`。
8. 比对：
   - `expected` 为空 → `备份元数据缺少校验和，无法验证完整性`；
   - 备份体内 `checksum` 非空且与元数据不一致 → 专门提示
     （正常备份体里 checksum 恒为 `''`，非空说明备份体本身被改过）；
   - `actual !== expected` → `校验和不匹配: 期望 <e>, 实际 <a>`。

**语义约定**：函数**从不 reject**，所有异常路径都 catch 后转成 `reason`，
并通过 `logger.error` 留痕（不吞异常：内部 catch 后转 reason + 记录日志）。

## 4. 用例（22 条，`src/lib/backup/__tests__/backup-integrity-r284.test.ts`）

| 分组 | 用例 | 覆盖点 |
| --- | --- | --- |
| 正常路径 | `r284c-valid` | 正常备份 `valid=true`、`reason` 为 `undefined` |
| | `r284c-fields` | 返回值 4 个字段齐备，`checksumExpected === checksumActual === meta.checksum`，为 64 位 hex |
| | `r284c-caliber` | 重算结果与手工按 createBackup 口径复算一致（口径回归） |
| | `r284c-size` | `sizeInBytes` 等于磁盘文件实际大小 |
| 篡改/损坏 | `r284c-tampered-data` | 改 `data` → `valid=false`，reason 含「校验和不匹配」，expected≠actual |
| | `r284c-tampered-checksum` | 改侧车元数据 checksum → `valid=false` |
| | `r284c-broken-json` | 文件写成非法 JSON → `valid=false` + reason 含「JSON 解析失败」 |
| | `r284c-missing-metadata` | 备份体删掉 metadata → `valid=false` + reason 含「缺少 metadata」 |
| | `r284c-empty-body` | 空文件 → `valid=false`，不抛 |
| 边界 | `r284c-not-exist` | 备份不存在 → reason 严格等于 `备份不存在: no-such-backup-id` |
| | `r284c-empty-id` | 空 id → `valid=false`，不抛 |
| | `r284c-deleted` | 删除后校验 → `valid=false` |
| | `r284c-encrypted` | GCM 加密 → reason 含「加密备份需要密钥」+ 算法名 |
| | `r284c-encrypted-cbc` | CBC 加密 → 同上 |
| 压缩 | `r284c-gzip` | gzip 备份 `valid=true`，actual === meta.checksum |
| | `r284c-brotli` | brotli 备份 `valid=true` |
| | `r284c-gzip-tampered` | gzip 内容被改后重压 → `valid=false` |
| | `r284c-gzip-broken` | gzip 内容损坏 → reason 含「解压失败」 |
| 关系 | `r284c-list` | 校验通过且能被 `listBackups` 列出（id 一致） |
| | `r284c-missing-checksum` | 侧车 checksum 为空 → reason 含「缺少校验和」，actual 仍是 64 位 hex |
| | `r284c-status-completed` | 新建备份 status=COMPLETED 且校验通过 |
| | `r284c-no-throw` | 恶意/超长/路径穿越 id 均 resolve 不 reject |

> 用例数 **22 ≥ 12**（任务书要求）。

## 5. 验证结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 新增用例 | `npx vitest run src/lib/backup/__tests__/backup-integrity-r284.test.ts` | ✅ **22 passed / 22**（5.8s） |
| 备份域全量 | `npx vitest run src/lib/backup/` | ✅ **11 files / 381 tests 全绿**（19.0s） |
| 类型检查 | `node scripts/type-check-tests.mjs --only src/lib/backup` | ✅ **pass · 0 类型错误 · 7.9s**（1 个分片，11 文件） |

- 既有备份域用例 **未破坏**（381 条全绿，含既有 359 条 + 本路 22 条）。
- 类型检查基线为 0 错误，本路改动后仍为 **0 错误**（≤ 基线）。
- 未执行全量 `tsc`（按任务书规避 OOM）。
- 未执行 `git commit` / `git reset --hard` / `git clean -fd` / force push。

### 覆盖率

本路新增的 `verifyBackupIntegrity()` 分支覆盖：正常路径、`备份不存在`、加密（GCM/CBC）、
JSON 损坏、缺 metadata、缺 checksum、解压失败、校验和不匹配、备份体内 checksum 不一致、
文件丢失、列表读取失败 —— **除 `读取备份列表失败`（需要 mock `listBackups` 抛错）外均有用例覆盖**。
未单独采集覆盖率数字（本轮基线由任务 B 负责统计，`--coverage` 会与并行任务抢同一份
`coverage/` 输出目录，故不在本路采集）。

## 6. 备份与安全

- 改动前已 `cp src/lib/backup/backup-core.ts src/lib/backup/index.ts /tmp/R284-C-backup/`；
- `git diff HEAD -- src/lib/backup/ > /tmp/R284-C.patch`（改动前为 0 行，说明本路开始时
  `src/lib/backup/` 是干净的，没有别人的在制品）；
- 探针文件 `probe-r284.test.ts` 在实现完成后已删除，未留在仓库里。

## 7. 自检（`git status --short`）

见下节「附：git status --short 输出」。

## 8. 后续建议（未做，供主管参考）

1. `restoreBackup` 目前没有内置完整性校验 —— 可以在 `restoreBackup` 里可选地调用
   `verifyBackupIntegrity`（加密备份跳过），把「校验不通过就别恢复」变成默认行为。
   （本路未改 `restoreBackup`，因为它不在允许改动的文件清单内。）
2. `getBackup()` 对 JSON 解析失败返回 `null`，调用方难以区分「不存在」和「已损坏」——
   可以考虑返回带 reason 的结构。
3. 加密备份支持带密钥校验：在 `verifyBackupIntegrity` 增加可选 `encryptionKey` 参数，
   解密后再算校验和，即可覆盖加密场景。

---

## 附：git status --short 输出（本路结束时）

```
 M src/lib/backup/backup-core.ts
 M src/lib/backup/index.ts
?? docs/BACKUP_INTEGRITY.md
?? docs/reports/2026-12-17-R284-C-backup-integrity.md
?? src/lib/backup/__tests__/backup-integrity-r284.test.ts
```

（其余 `M` / `??` 条目均为他人在制品，未触碰。）
