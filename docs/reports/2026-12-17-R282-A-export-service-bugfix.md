# R282-A 修复报告 —— 审计日志导出服务 Bug 修复

- **任务书**：`DEV_TASKS_20261217_0013_R282.md` → 任务 A（Bug 修复路）
- **执行者**：R282-A
- **日期**：2026-12-17
- **基线 HEAD**：`8acba4fa28`
- **修改文件（仅限授权范围）**：
  - `M src/lib/audit-log/export-service.ts`
  - `?? src/lib/audit-log/__tests__/export-service-r282.test.ts`（新增）
- **未触碰**：`src/lib/audit-log/storage/*`、既有 `export-service.test.ts`、`docs/INDEX.md`、`README.md`、`HEARTBEAT.md`、`botmem`
- **未执行** `git commit`（按铁律交由主管统一提交）；已备份 `/tmp/R282-A.patch` + `/tmp/R282-A-backup/`

---

## 一、验证方法

所有结论均**先写临时探针实测**，再动手修。探针文件在修复完成后已删除（`__probe_r282.test.ts` / `__probe2_r282.test.ts` / `__probe3_r282.test.ts` / `__probe4_r282.test.ts`）。

探针方式：临时 vitest 文件直接调用 `AuditExportService`，打印真实返回值 / 文件内容 / 落盘路径；对修改前后各跑一次同一探针做对比。

---

## 二、缺陷清单（逐条：现象 / 证据 / 修法 / 回归验证）

### 缺陷 1 —— CSV 公式注入（OWASP CSV Injection）✅ 确属缺陷

**现象**
导出的 CSV 中，用户可控字段（`message` / `username` / `email` / `userId` / `request.path` / `resource.name` 等）若以 `=` `+` `-` `@` 开头，会被 Excel / Numbers 直接当公式执行（如 `=cmd|calc` → RCE 载荷执行面）。

**证据（修复前实测输出）**
```
ID,Timestamp,Level,Category,Action,Status,Severity,Message,User ID,Username,Email,...
evt-1,2026-01-01T00:00:00.000Z,info,user,create,success,low,"=cmd|calc",u1,@SUM(1),***@***,...
```
`message` 为 `=cmd|calc`、`username` 为 `@SUM(1)` —— **原样落地，无任何中和**。

**修法**
新增私有方法 `csvField(value)`，作为**唯一**的 CSV 字段序列化出口，替换原先「只给 message/tags 手写引号、其余字段直接拼接」的写法：

1. 公式注入防护：字段去掉前导空白后若以 `= + - @` 开头，或以 `\t` / `\r` 开头，前置单引号 `'` 中和；
2. RFC 4180 转义：含 `,` `"` `\n` `\r` 的字段用 `"` 包裹，内部 `"` → `""`。

所有 19 个字段统一走 `csvField()`。

**回归验证**
- 新增用例 `CSV 公式注入防护 > 以 = + - @ 开头的字段应被加前缀中和` —— 断言输出含 `'=cmd|calc` / `'@SUM(1)` / `'+1-1` / `'-2+3`，且不出现裸露的 `=` / `@` 起始列；
- 新增用例 `普通值不应被加前缀`（确认不误伤正常值）；
- 修复后实测输出（探针 4）：
  ```
  COLS: [..., "'=cmd|calc", "u1", "'@SUM(1)", "***@***", "'-2+3", ...]
  ```

---

### 缺陷 2 —— 输出路径未收敛（路径穿越）✅ 确属缺陷

**现象**
`options.outputPath` 被直接拼进 `fs.mkdir` / `fs.writeFile`，可写出到任意可写目录（如 `/etc/cron.d/`）。

**证据（修复前实测）**
```
outputPath = <tmpDir>/../escaped.json
→ TRAVERSAL OK -> /tmp/escaped.json
→ exists escaped: true
```
（用 `path.join` 构造时 `..` 会被规范化掉，但用字符串拼接/相对路径时**真实穿越成功**，`../` 段确实落到父目录。）

**修法**
新增 `resolveOutputPath(options)`，export 流程改为 `const outputPath = this.resolveOutputPath(options)`，三层收敛：

1. 拒绝含 `\0`（NUL 字节）的路径；
2. 拒绝任何含 `..` 路径段的路径（`raw.split(/[\\/]+/)` 后检查）；
3. 构造器新增可选第三参 `exportBaseDir`：一旦指定，最终 `path.resolve()` 结果必须落在该目录内（用 `path.relative` 判定），否则抛错。

默认路径（未传 `outputPath`）走 `path.resolve(generateOutputPath())`，仍是 `./logs/audit/exports/audit-export-<ts>.<ext>`，行为不变。

**回归验证**
- `含 .. 的 outputPath 应被拒绝` → 抛 `path traversal is not allowed`，且父目录无落地文件；
- `相对路径穿越写法应被拒绝` → `../../etc/evil.json` 被拒；
- `含 NUL 字节的 outputPath 应被拒绝`；
- `指定 exportBaseDir 时，越界路径应被拒绝`（越界抛 `must be inside`，目录内合法路径放行）；
- `合法路径仍可正常导出（向后兼容）`；
- 修复后探针 3 实测：
  ```
  BLOCKED /tmp/p3-xxx/../escaped.json -> Invalid outputPath: path traversal is not allowed
  BLOCKED ../../etc/escaped.json     -> Invalid outputPath: path traversal is not allowed
  BLOCKED /tmp/p3-xxx/sub/../x.json   -> Invalid outputPath: path traversal is not allowed
  ALLOWED /tmp/p3-xxx/ok.json        -> /tmp/p3-xxx/ok.json
  ```

---

### 缺陷 3 —— CSV 解析丢行（引号内含换行）✅ 确属缺陷

**现象**
`parseCsv` 用 `content.trim().split('\n')` 按**物理行**切分，字段内含换行（RFC 4180 允许引号内多行）时，一条事件被拆成多行 → 事件错位 / 丢行。

**证据（修复前实测）**
CSV：
```
ID,Timestamp,Level,Category,Action,Status,Severity,Message
evt-1,2026-01-01T00:00:00.000Z,info,user,create,success,low,"line1
line2"
```
结果：
```
MULTILINE RESULT {"imported":1,"skipped":0,"failed":1,"errors":[{"line":3,"error":"Invalid event structure"}]}
writeBatch: [{ id:'evt-1', message:'line1' }]   ← message 被截断成 'line1'，且凭空多出 1 条 failed
```
即：**内容被截断 + 虚假 failed 计数 + 错误行号指向物理行**。

**修法**
新增 `splitCsvRows(content)`：全文本扫描、跟踪 `inQuotes` 状态，只在引号外遇到 `\n` / `\r` 时才断行；`""` 视为转义双引号整体吃掉；兼容 `\r\n`；末尾空行剔除。
`parseCsv` 改用 `splitCsvRows()`，并跳过表头前的空行。

**回归验证**
- `多行字段应被解析为单个事件，且不算失败` → `imported=1, failed=0, errors=[]`，且 `message === 'line1\nline2'`；
- `导出后再导入应能还原多行 message（往返一致）`；
- `多条记录中仅一条含换行时，其余记录不应错位` → 两条都正确解析，id 顺序 `[evt-a, evt-b]`；
- 修复后探针 1 实测：
  ```
  MULTILINE RESULT {"imported":1,"skipped":0,"failed":0,"errors":[]}
  writeBatch: [{ id:'evt-1', message:'line1\nline2' }]
  ```

---

### 缺陷 4 —— 重复检测语义：批内重复未去重 ✅ 确属缺陷

**现象**
`!options.overwrite` 分支只查 `storage.getById`（跨批重复），**同一批文件内部**的重复 ID 会原样写入存储。

**证据（修复前实测）**
文件含两条 `id='dup'`：
```
DUP RESULT {"imported":2,"skipped":0,"failed":0}
writeBatch calls: 1, ids = ["dup","dup"]
```
重复事件被写入两次。

**修法**
判重改为两层：
1. **批内去重**：`seenIds` 集合，同 id 的后续条目 `skipped++` 且不进入写入集合；
2. **跨批去重**：沿用 `storage.getById`，命中则 `skipped++` 且过滤掉。

`overwrite: true` 语义不变（完全不去重）。

**回归验证**
- `同一文件内的重复 ID 应被去重（只写一条，其余计 skipped）` → `imported=1, skipped=1`，writeBatch 只收到 1 条；
- `存储中已存在的 ID 应被跳过且不写入` → `skipped=1, imported=0`，`writeBatch` 未被调用；
- `overwrite=true 时不去重` → `imported=1, skipped=0`；
- 修复后探针 1 实测：`DUP RESULT {"imported":1,"skipped":1,"failed":0}`，writeBatch ids = `["dup"]`。

---

### 缺陷 5 —— skipInvalid 与 errors 抑制不一致 ✅ 确属缺陷

**现象**
`skipInvalid` 语义在各处不一致：

- `parseJson` / `parseCsv` 中结构非法 → `failed++` 且**受 skipInvalid 控制**（正确）；
- **签名校验失败**（`import()` 中 `handler.verify(event)` 分支）→ `failed++` **但无条件 push errors**，skipInvalid 失效；
- **没有配置 signatureHandler** → `failed += events.length` 且**无条件 push errors**，skipInvalid 失效；
- **JSON 整体解析失败**（`JSON.parse` 抛错）→ `catch` 里直接 `return []`，**一条都不计 failed**，调用方看到 `imported=0, failed=0, errors=[]`，完全无法区分「文件空」与「文件损坏」。

**证据（修复前实测）**
```
SKIPINVALID RESULT {"imported":0,"skipped":0,"failed":1,"errors":[]}      ← 结构非法路径
NO SKIP RESULT      {"imported":0,"skipped":0,"failed":1,"errors":[{...}]}
BAD JSON RESULT     {"imported":0,"skipped":0,"failed":0,"errors":[]}      ← 损坏文件 failed=0！
```
签名路径的实测（探针未覆盖 errors 抑制分支，结合源码逐行核对：签名分支两处 push 均无 `skipInvalid` 判断）。

**修法**
统一语义：**`failed` 永远计数，`errors` 明细受 `skipInvalid` 抑制**。

1. 签名校验失败分支 → `failed++`，`errors.push` 包在 `if (!options?.skipInvalid)` 内；
2. 无 handler 分支 → `failed += events.length`，`errors.push` 同样受 skipInvalid 控制；
3. `parseJson` 的 catch → `result.failed++`，并按 skipInvalid 决定是否 push 明细。

**回归验证**
- `skipInvalid=true 时失败计数正确但抑制错误明细` → `failed=1, errors=[]`；
- `skipInvalid=false 时失败计数与错误明细一致` → `failed=1, errors.length=1`；
- `签名校验失败的事件应计入 failed 且不写入` → `failed=1, imported=0`，`errors[0].error` 含 `Signature verification failed`，`writeBatch` 未调用；
- `skipInvalid=true 时签名失败也应抑制错误明细但保留 failed` → `failed=1, errors=[]`；
- `JSON 完全无法解析时应计入 failed` → `failed=1, errors.length=1`；
- **既有 `export-service.test.ts` 全部断言仍成立**（其 `expect(result.errors?.[0]?.error).toContain('no signature handler')` 用例走的是 `skipInvalid` 未开启分支 → errors 仍写入；`toContain('Signature verification failed')` 同理）。

---

### 缺陷 6 —— 附带发现：压缩导出返回的路径不存在 ✅ 确属缺陷

**现象**
`export()` 无论是否压缩都返回原始 `outputPath`。压缩时实际落盘的是 `<outputPath>.gz`，返回的路径**并不存在**。

**证据（源码 + 实测）**
`exportAsJson`：`finalPath = outputPath.endsWith('.gz') ? outputPath : `${outputPath}.gz``；而 `export()` 只 `return outputPath`。
探针实测目录内容为 `['o.csv.gz']`，而返回值为 `o.csv`。

**修法**
`exportAsJson` / `exportAsCsv` / `exportAsXlsx` 返回值改为 `Promise<string>`，返回**真实落盘路径**；`export()` 用 `finalPath` 承接并返回。

**回归验证**
- `compress=true 时返回的路径应是真实存在的 .gz 文件` → `result === '<out>.gz'` 且文件存在。

---

### 缺陷 7 —— 附带发现：`xlsx` + `compress` 直接崩溃 ✅ 确属缺陷

**现象**
`exportAsXlsx` 先 `exportAsCsv(events, csvPath, compress)`。压缩时 CSV 落到 `<csvPath>.gz`，但随后仍执行 `fs.rename(csvPath, outputPath)` —— 源文件 `.csv` 不存在 → ENOENT 抛出，**整个导出失败**。

**证据（修复前实测）**
```
XLSX COMPRESS FAIL -> Error: ENOENT: no such file or directory, rename '/tmp/probe2-1hc6iv/o.csv' -> '/tmp/probe2-1hc6iv/o.xlsx' [ 'o.csv.gz' ]
```

**修法**
`exportAsXlsx` 按实际产物路径 rename：
```ts
const producedPath = compress || csvPath.endsWith('.gz') ? `${csvPath}.gz` : csvPath;
if (producedPath !== outputPath) await fs.rename(producedPath, outputPath);
```
另把 `.replace('.xlsx', '.csv')` 改为 `.replace(/\.xlsx$/, '.csv')`（避免路径中间出现 `.xlsx` 时替换错位）。

**回归验证**
- `xlsx + compress 不应因 rename 不存在的 .csv 而崩溃` → 返回 `outputPath` 且文件存在；
- `xlsx 不压缩时仍可导出`。

---

### 缺陷 8 —— 附带发现：CSV 字段未按 RFC 4180 转义导致列错位 ✅ 确属缺陷

**现象**
原实现只给 `message` / `tags` 手写引号包裹，其余 17 个字段直接 `join(',')`。字段内含逗号时会把一行拆成两列。

**证据（修复前实测）**
```
evt-1,...,a,b,x,q"z,,     ← resource.type="a,b" 把 Resource Type / Resource ID 两列冲掉；
                              resource.name='q"z' 的引号也未转义
```
同时 `tags` 用 `join(',')` 又用引号包裹 —— 双重逗号语义混乱。

**修法**
统一由 `csvField()` 处理（见缺陷 1）：含 `,` `"` `\n` `\r` 一律引号包裹 + 双写引号。

**回归验证**
- `含逗号/引号的字段应按 RFC4180 转义（修复列错位）` → 输出含 `"a,b"` 与 `"q""z"`。

---

## 三、向后兼容性

| 项 | 结论 |
|---|---|
| 既有 `src/lib/audit-log/__tests__/export-service.test.ts` | **8/8 全绿**，断言未被打破 |
| 公开 API 签名 | `export()` / `import()` 签名不变；`exportAsJson/Csv/Xlsx` 为 `private`，返回值类型变更不影响外部 |
| 构造器 | 新增**可选**第三参 `exportBaseDir`，旧的两参调用（`audit-log.ts:75`）完全兼容 |
| 默认导出路径 | 未传 `outputPath` 时仍为 `./logs/audit/exports/audit-export-<ts>.<ext>` |
| `export()` 返回值 | 非压缩时与旧行为一致（等于 `outputPath`）；仅压缩场景从「返回不存在的路径」修正为「返回真实路径」——属修复，非破坏 |
| `audit-log.ts` 调用方 | `src/lib/audit-log/audit-log.ts:527` 直接透传 `export()` 返回值，无需改动 |

---

## 四、测试结果

### 4.1 新增测试文件 `src/lib/audit-log/__tests__/export-service-r282.test.ts`（22 个用例）

| describe | 用例数 |
|---|---|
| CSV 公式注入防护 | 3 |
| 输出路径收敛（防路径穿越） | 5 |
| CSV 解析：引号内含换行 | 3 |
| 重复检测 | 3 |
| skipInvalid 与 failed 计数 | 5 |
| 压缩与 xlsx 导出 | 3 |
| **合计** | **22** |

### 4.2 vitest

```
$ npx vitest run src/lib/audit-log/__tests__/export-service.test.ts \
                  src/lib/audit-log/__tests__/export-service-r282.test.ts
 Test Files  2 passed (2)
      Tests  30 passed (30)
```

```
$ npx vitest run src/lib/audit-log/
 Test Files  20 passed (20)
      Tests  694 passed (694)
```
（改动前该目录为 19 个文件 / 672 个用例；新增 1 文件 22 用例后为 20 文件 / 694 用例，**全绿，无回归**。）

### 4.3 类型检查（分片，内存受限）

命令：`node scripts/type-check-tests.mjs --only src/lib/audit-log`

| | 错误数 | 涉及文件 |
|---|---|---|
| **改动前基线** | **6** | `T812-analytics-service.test.ts`(1)、`T813-compliance-service.test.ts`(3)、`T844-audit-signature.test.ts`(1)、`storage/__tests__/file-storage-factory.test.ts`(1) |
| **改动后** | **6** | 同上，完全一致 |

**结论：错误数未增加（6 → 6），且 `export-service.ts` 与新增测试文件均无类型错误。**
基线错误全部位于本路禁改区（既有测试文件），与本次改动无关。

> 注：按任务书内存铁律，**未执行**全量 `tsc -p tsconfig.test.json`（已证 OOM）。

---

## 五、最终代码改动清单（`src/lib/audit-log/export-service.ts`）

| 位置 | 改动 |
|---|---|
| 构造器 | 新增可选参数 `exportBaseDir?: string` |
| `export()` | 输出路径改走 `resolveOutputPath()`；返回真实落盘路径 `finalPath` |
| `exportAsJson` / `exportAsCsv` / `exportAsXlsx` | 返回类型 `Promise<void>` → `Promise<string>`；xlsx 按实际产物 rename |
| 新增 `csvField()` | RFC 4180 转义 + CSV 公式注入中和（唯一字段序列化出口） |
| 新增 `splitCsvRows()` | 引号感知的逻辑行切分（支持引号内换行） |
| `parseCsv()` | 改用 `splitCsvRows()`；跳过表头前空行 |
| `parseJson()` catch | 解析失败计入 `failed` 并按 skipInvalid 抑制明细 |
| `import()` 判重 | 批内去重 + 跨批去重两层 |
| `import()` 签名分支 | `errors.push` 受 `skipInvalid` 控制（2 处） |
| 新增 `resolveOutputPath()` | NUL / `..` / baseDir 三层路径收敛 |

`git diff --stat`：1 file changed, 231 insertions(+), 52 deletions(-)

---

## 六、备份与自检

```bash
git diff HEAD -- src/lib/audit-log/export-service.ts > /tmp/R282-A.patch
mkdir -p /tmp/R282-A-backup
git show HEAD:src/lib/audit-log/export-service.ts > /tmp/R282-A-backup/export-service.ts
cp src/lib/audit-log/__tests__/export-service-r282.test.ts /tmp/R282-A-backup/
```

`git status --short`（本路相关）：
```
 M src/lib/audit-log/export-service.ts
?? src/lib/audit-log/__tests__/export-service-r282.test.ts
```
其余变更均为**其他并行 worker 的在制品**（`src/lib/utils/*`、`src/lib/audit-log/storage/__tests__/file-storage-r282.test.ts`、`docs/reports/2026-12-17-R282-B-file-storage-tests.md`、`HEARTBEAT.md` / `README.md` / `botmem` / `docs/INDEX.md` 等），**本路未触碰**。

**未执行 `git commit`**（按任务书铁律交由主管统一按路提交）。
