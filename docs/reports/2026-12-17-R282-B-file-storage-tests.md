# R282-B 报告 —— 审计日志「文件存储」直测补齐

- **任务书**：`DEV_TASKS_20261217_0013_R282.md` → 任务 B（测试编写）
- **执行日期**：2026-12-17
- **执行范围**：**只新增一个测试文件**，未改动任何生产代码 / 既有测试 / 文档索引
- **新增文件**：`src/lib/audit-log/storage/__tests__/file-storage-r282.test.ts`（51 个用例）

---

## 1. 目标与做法

`src/lib/audit-log/storage/file-storage.ts` 此前只被 `file-storage-factory.test.ts` 覆盖，而该文件
**把整个 `fs` 模块 mock 掉了**（`vi.mock('fs')`），等于没有验证真实的文件读写、gzip 编解码、
目录清理、缓冲落盘等行为。行覆盖率长期停在 ~54%，是审计日志模块最大的直测缺口。

本路做法：

1. **不 mock `fs`** —— 用 `fs.mkdtemp(path.join(os.tmpdir(), 'r282-b-audit-'))` 建真实临时目录作为
   `basePath`，`afterEach` 里 `fs.rm(tmpDir, { recursive: true, force: true })` 清理。
2. **只 mock 一个外来依赖** —— `cleanup()` 内部是 `await import('../config.js')`，
   动态 import 的模块无法用普通静态 spy 稳定替换，因此对 `../../config.js` 做
   `vi.mock`（工厂内 `vi.importActual` 保留真实导出，只替换 `getConfigManager`），
   让 `retentionDays` 可控，从而稳定构造「已过期 / 未过期」样本。
   **依据**：`file-storage.ts` 的 `cleanup()` 明确写为
   `(await import('../config.js')).getConfigManager().getConfig().retention.retentionDays`。
3. **先实测再断言** —— 所有期望值均先由临时探针脚本（`tmp-probe*.test.ts`，已删除）跑出真实返回形状，
   再写成断言；不凭源码想象写期望值。
4. **压缩默认关闭** —— 主体用例用 `compressionEnabled: false`，避免
   `.jsonl` 与 `.jsonl.gz` 双份文件干扰「文件数量/事件条数」类断言；
   压缩路径单独用一例锁定真实行为。

---

## 2. 覆盖的场景清单（共 51 个用例，13 组）

| # | 分组 | 场景 |
|---|------|------|
| 1 | 构造与目录 | 构造时创建 `basePath`（含多层嵌套路径）；空目录 `query` 返回空数组且 `totalPages=0`、`page=1`、`pageSize=50`；空目录 `getStats` 返回零值（`byCategory={}`、`byLevel={}`、`earliest/latest` 为 undefined） |
| 2 | 写入与缓冲 | `write` 写后未 `close()` 前不可见、`close()` 后可读回；`writeBatch` 多条全部读回；**缓冲未达阈值时 `close()` 会 flush 出事件**（实测：落盘文件 1 行且含事件 id）；`writeBatch` 达 100 条阈值自动落盘（无需 close）；逐条 `write` 累计 100 条同样自动落盘；`close()` **幂等**（连续调 3 次不报错、数据不丢） |
| 3 | getById | 写入后能按 id 读回（含 `user` 上下文）；不存在的 id 返回 `null` |
| 4 | query 过滤 | `levels` / `categories` / `actions` / `statuses` / `severities` / `userIds` / `resourceTypes` / `searchQuery`（大小写不敏感，命中 message+username+details） / `timeRange`（区间内、区间外各一例）；多条件为「与」关系 |
| 5 | query 排序 | 不传 `sort` → timestamp **倒序**；`timestamp` asc；`level` asc/desc（debug<info<warn<error<critical）；`severity` asc；`category` asc（字典序 admin<data<security） |
| 6 | query 分页 | 默认 `page=1/pageSize=50`；`page`/`pageSize` 切片（第 1/2/3 页）、`total` 为过滤后总数、`totalPages` 向上取整；超范围页返回空数组 |
| 7 | include* 开关 | 不传 → 保留 `details`/`changes`/`metadata`；显式 `includeDetails=false` 只裁 `details`；`includeChanges=false` 只裁 `changes`；`includeMetadata=false` 只裁 `metadata`；三者全 false 只留基础字段 |
| 8 | 删除 | `delete` 命中返回 `true` 且该事件不再可查询、`getById` 为 null；未命中返回 `false`；`deleteByFilter` 返回**实际删除条数**并落盘生效（按 level / 按 category 各一例）；无命中返回 `0` 且数据不变 |
| 9 | getStats | `totalEvents` / `storageSize` / `byCategory` / `byLevel` / `earliestEvent` / `latestEvent`；`storageSize` 等于磁盘上日志文件字节数之和（交叉校验） |
| 10 | cleanup | 删除超出 `retentionDays` 的事件、保留未过期事件、返回删除条数；**全部过期时整个日志文件被 unlink**；无过期事件时返回 0 且文件保留 |
| 11 | archive | 产出 `.jsonl.gz`（文件名形如 `audit-YYYY-MM-DDTHH-mm-ss-sssZ.jsonl.gz`，位于 `<basePath>/archive/`）、**原日志文件被删除**、归档内容 gunzip 后包含全部事件；归档后 query 不再统计到事件 |
| 12 | 容错读取 | 日志含非法 JSON 行 → 跳过坏行、其余事件照常返回；损坏的 `.gz` 文件 → 整个文件被忽略，不影响其它文件 |
| 13 | 已知行为（缺陷记录） | **开启压缩时 `delete` 实际不生效**（详见第 4 节） |

---

## 3. 覆盖率前后对比

命令（任务书指定）：

```bash
npx vitest run src/lib/audit-log/storage/ \
  --coverage.enabled --coverage.reporter=text \
  --coverage.include='src/lib/audit-log/storage/**' \
  --coverage.thresholds.lines=0 --coverage.thresholds.functions=0 \
  --coverage.thresholds.branches=0 --coverage.thresholds.statements=0
```

### `src/lib/audit-log/storage/file-storage.ts`

| 指标 | 改动前（基线） | 改动后 | 提升 |
|------|---------------|--------|------|
| **行覆盖率 (Lines)** | **54.18%** | **99.11%** | **+44.93 pp** |
| **分支覆盖率 (Branch)** | **49.28%** | **95.71%** | **+46.43 pp** |
| 语句 (Stmts) | 53.61% | 98.29% | +44.68 pp |
| 函数 (Funcs) | 56.41% | 92.30% | +35.89 pp |

改动前基线实测输出：

```
 file-storage.ts   |   53.61 |    49.28 |   56.41 |   54.18 | ...32-542,556-577
```

改动后实测输出：

```
 file-storage.ts   |   98.29 |    95.71 |    92.3 |   99.11 | 453-454
```

`storage/` 目录整体：行覆盖率 **71.05% → 97.41%**，分支 **66.87% → 86.99%**。

剩余未覆盖的 2 行（`file-storage.ts:453-454`）为定时 flush 回调里的
`console.error('Error flushing audit log buffer:', error)` 错误分支 —— 需要构造
「定时 flush 写盘失败」，属于对实现细节的强耦合，**本路不写**。

---

## 4. 实测发现的真实缺陷（已用测试锁定现状，未改生产代码）

### 缺陷 A：开启压缩时 `delete()` / `deleteByFilter()` 静默失效

- **现象**：`compressionEnabled = true`（**这是默认值**）时，
  `writeEventsToFile()` 把重写结果写到 `<file>.jsonl.gz`，但**原 `<file>.jsonl` 不删也不更新**。
  于是 `delete(id)` 返回 `true`，`getById(id)` 却**仍能查到该事件**；
  目录里同时存在 `.jsonl` 与 `.jsonl.gz` 两份、内容不一致的日志。
- **影响**：默认配置下审计日志的「删除」操作无效，等于没有实现 GDPR/审计留存删除要求。
- **本路处理**：按任务书「不改生产代码」，写成 `已知行为` 用例锁定当前真实表现
  （`expect(await storage.getById('dup-1')).not.toBeNull()`），供后续修复时翻转断言。
  **建议下一轮修复**：压缩开启时应直接重写原 `.jsonl`，或写 `.gz` 后删除源文件。

### 缺陷 B：`getLogFiles(timeRange)` 的按时间过滤是失效的（async 回调）

- **现象**：`logFiles.filter(async (file) => {...})` —— `filter` 不会等待 async 回调，
  返回的数组恒为「全部文件」（回调返回 Promise 永远 truthy）。
  `query()` 与 `deleteByFilter()` 传入 `timeRange` 时，**文件级过滤完全无效**。
- **影响**：目前事件级 `matchesFilter` 仍会按 `timeRange` 裁剪事件，所以**查询结果正确**，
  缺陷只影响性能（多读文件）而非正确性 —— 因此本轮未写成断言，留作后续优化项。

### 缺陷 C：`archive()` 会把归档目录名里的 `archive` 子串当作日志文件

- `archive()` 删除原始文件时用 `if (!file.includes('archive'))` 判断，但 `getLogFiles()`
  只返回 `basePath` 顶层的文件、不含 `archive/` 子目录里的内容，因此该判断实际无害。
  记录为阅读结论，**不作为缺陷**。

---

## 5. 验证记录

| 项 | 命令 | 结果 |
|----|------|------|
| 新增用例 | `npx vitest run src/lib/audit-log/storage/__tests__/file-storage-r282.test.ts` | ✅ **51 passed** |
| storage 目录全量 | `npx vitest run src/lib/audit-log/storage/` | ✅ **122 passed**（3 个文件全绿，既有 71 例未被破坏） |
| audit-log 全量 | `npx vitest run src/lib/audit-log/` | ✅ **679 passed**（21 个文件全绿） |
| 类型检查 | `node scripts/type-check-tests.mjs --only src/lib/audit-log` | **7 错误**，与改动前基线 **完全一致**（把新文件临时移走重跑仍为 7）→ 本文件**新增 0 个类型错误** |

> 类型检查的 7 个既有错误分布在 `T812-analytics-service.test.ts`、`T813-compliance-service.test.ts`、
> `T844-audit-signature.test.ts`、`export-service.ts`、`file-storage-factory.test.ts`，
> 均非本路引入，也未越界修改。

**未执行** `git commit`（遵任务书铁律，由主管统一提交）。
**未修改**任何生产代码、既有测试、`docs/INDEX.md`、`README.md`。

---

## 6. 自检（`git status --short`）

新增（未跟踪）：

```
?? src/lib/audit-log/storage/__tests__/file-storage-r282.test.ts
?? docs/reports/2026-12-17-R282-B-file-storage-tests.md
```

其余 `M` / `??` 条目均为他人在制品，本路未触碰。
