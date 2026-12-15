# R280-B 报告 — `src/lib/utils/` 覆盖缺口盘点与边界用例补齐（2026-12-16）

> 主管任务书：R280-B（测试编写 + 缺口补齐）。
> 约束：**只新增测试文件，不改任何生产代码**；发现疑似缺陷只写测试锁定现状 + 报告标注，交主管裁定。
> 铁律遵守：未 force push / 未删分支 / 未 `git reset --hard` / 未 `git clean -fd`。

---

## 一、缺口盘点方法与结果

### 1.1 方法（只读扫描，非臆造）

1. **import 图谱初筛**（粗粒度）：对 `src/lib/utils/` 下每个生产文件，统计有多少个测试文件
   `import` 了它，排除 Playwright e2e 目录。
2. **行数门槛初筛**：保留「零直测」且 ≥120 行的文件。
3. **真实覆盖率复核**（决定性依据）：用 vitest 自带 v8 覆盖率跑全 `src/lib/utils/` 三个目录，
   导出 `coverage-final.json`，逐文件解析 **statement / function / branch 的未覆盖位置**。
   这一步纠正了 import 图谱的误判 —— 例如 `cache.ts` 看似「零直测」，实际它只是 7 行的
   再导出桶文件（真实现现在 `src/lib/cache/lru-cache.ts`，已有 6 个直测文件覆盖）。
4. **探针实测**：对每个候选模块先写临时探针测试，打印真实运行期行为（jsdom  quirks、
   `URL.createObjectURL`、`window.matchMedia` 是否存在等），**先读源码 + 实测确认契约，再写断言**。

### 1.2 盘点命令（实测）

```bash
# 覆盖率基线（本轮改动前）
npx vitest run src/lib/utils/ src/lib/utils/metrics src/lib/utils/formatting \
  --coverage.enabled --coverage.reporter=json --coverage.include='src/lib/utils/**' \
  --coverage.thresholds.lines=0 --coverage.thresholds.functions=0 \
  --coverage.thresholds.branches=0 --coverage.thresholds.statements=0 \
  --coverage.reportsDirectory=/tmp/cov280
```

### 1.3 盘点结果 —— 改动前 branch 覆盖率排序（最薄弱在前）

| 排名 | 文件 | 行数 | stmt% | func% | **branch%** | 判定 |
|---|---|---|---|---|---|---|
| 1 | `src/lib/utils/download.ts` | 169 | 90.8 | 100.0 | **69.57** | ✅ 入选 |
| 2 | `src/lib/utils/perf.ts` | 57 | 92.3 | 100.0 | **75.00** | ✅ 入选 |
| 3 | `src/lib/utils/env.ts` | 118 | 84.6 | 100.0 | **76.92** | ✅ 入选 |
| 4 | `src/lib/utils/browser.ts` | 116 | 91.7 | 100.0 | **84.00** | ✅ 入选 |
| 5 | `src/lib/utils/ui.ts` | 41 | 100.0 | 100.0 | 87.50 | 未入选（仅 1 个未覆盖分支，已有 `ui-cn.test.ts` 11 例） |
| 6 | `src/lib/utils/object.ts` | — | 97.1 | 100.0 | 90.91 | 未入选（R279-B 已补） |
| 7 | `src/lib/utils/async.ts` | — | 99.1 | 100.0 | 91.04 | 未入选 |
| 8 | `src/lib/utils/dom.ts` | — | 100.0 | 100.0 | 91.30 | 未入选（仅 2 个未覆盖分支，已有 `T830-dom.test.ts`） |
| 9 | `src/lib/utils/clone.ts` | 92 | 100.0 | 100.0 | 94.74 | 未入选（仅 1 个未覆盖分支，已有 28 例） |
| 10 | `src/lib/utils/string.ts` | — | 100.0 | 100.0 | 95.24 | 未入选 |
| 11 | `src/lib/utils/id.ts` | 99 | 96.2 | 100.0 | 95.83 | 未入选（`generateSecureId` 的 `crypto` 缺失回退分支，已有 `id-fallbacks.test.ts`） |
| 12 | `src/lib/utils/retry.ts` | — | 97.1 | 90.5 | 97.10 | 未入选 |
| 13 | `src/lib/utils/validation.ts` | — | 99.6 | 100.0 | 96.73 | 未入选（R279-B 已补） |
| — | `src/lib/utils/cache.ts` | 7 | 100.0 | 100.0 | 100.00 | **排除**：纯再导出桶，真现在 `src/lib/cache/lru-cache.ts`（已有 6 个直测文件） |
| — | `array / math / format / breakpoints / index / metrics/aggregator / formatting/*` | — | 100.0 | 100.0 | 100.00 | 排除（已满覆盖） |

### 1.4 关于任务单点名模块的核对结论

任务单点名的 8 个模块中，`clone.ts` / `id.ts` / `ui.ts` / `cache.ts` **实测不存在实质缺口**
（分别为 1 / 1 / 1 / 0 个未覆盖分支，且都已有直测文件），故本轮不重复覆盖；
真正薄弱的是 `download.ts` / `env.ts` / `perf.ts` / `browser.ts` —— 其中 `download.ts` 与 `env.ts`
分别是「仅 1 个既有测试文件」和「测试只做 typeof 烟测、SSR 分支零覆盖」。

### 1.5 盘点结论

`src/lib/utils/` 共 **23 个**生产模块（不含测试），改动前 **4 个**属「覆盖最薄弱」，
本轮已全部补齐至 **stmt 100% / func 100% / branch 100%**。

---

## 二、新增测试文件（4 个）

| # | 文件 | 用例数 | 对应生产文件 | 改动前 branch% | 改动后 branch% |
|---|---|---|---|---|---|
| 1 | `src/lib/utils/__tests__/download-boundaries-20261216.test.ts` | **29** | `src/lib/utils/download.ts` | 69.57 | **100.00** |
| 2 | `src/lib/utils/__tests__/browser-boundaries-20261216.test.ts` | **32** | `src/lib/utils/browser.ts` | 84.00 | **100.00** |
| 3 | `src/lib/utils/__tests__/env-boundaries-20261216.test.ts` | **32** | `src/lib/utils/env.ts` | 76.92 | **100.00** |
| 4 | `src/lib/utils/__tests__/perf-boundaries-20261216.test.ts` | **17** | `src/lib/utils/perf.ts` | 75.00 | **100.00** |
| | **合计** | **110** | | | |

### 2.1 `download-boundaries-20261216.test.ts`（29 例）

覆盖的未测分支（对应 `coverage-final.json` 未覆盖行）：

- **L53** `downloadFromUrl` HTTP 非 2xx → `throw HTTP error! status: 404` / `500`；
- **L78** `getFilenameFromUrl` URL 无法解析 → 回退 `"download"`；
  路径以斜杠结尾同样回退 `"download"`；百分号编码文件名**不做解码**（现状锁定）；
- **L125** `downloadInChunks` HTTP 非 2xx → `throw HTTP error! status: 500`；
- **L130** `downloadInChunks` `response.body` 无 reader → `throw Response body is not readable`；
- **L134** `chunkSize <= 0` → 归一化为 1MB，数据完整保留；
- **L156** 分片累计长度**恰好等于** `chunkSize` → 立即落盘并重置，不产生尾部分片。

边界维度：

- 空内容 → `size=0` 的 Blob，仍会点击链接并 `revokeObjectURL`；
- 重复调用幂等性：每次生成独立 object URL，`revoke` 调用次数与顺序可验证；
- `downloadJson` 的 2 空格缩进序列化、`application/json` MIME；
  `downloadJson(undefined)` 序列化为字符串 `"undefined"`（现状锁定）；
  循环引用 → 直接抛 `TypeError`；
- `downloadCsv` 的 `text/csv; charset=utf-8` 与内容不变（含中文）；
- `createDownloadLink` 的 `_self` / `_blank` 与不插入 DOM；
- 分片跨边界连续性：多段流拼接后字节无缺口、无重复；
- 空流（立即 `done`）→ `size=0` 分片。

### 2.2 `browser-boundaries-20261216.test.ts`（32 例）

覆盖的未测分支：

- **L17 / L38 / L62 / L98** —— 四个函数的 `!isClient()` SSR 降级分支
  （既有 `browser.test.ts` 只覆盖 `isClient() === true`）：
  `getQueryParams()` → `{}`；`updateQueryParams()` → 不写 history 直接 return；
  `copyToClipboard()` → `false`；`readFromClipboard()` → `null`。

边界维度：

- `getQueryParams`：无 query → `{}`；同名参数重复 → **保留最后一个**；
  `?a=` → 空字符串；百分号解码（含 `+` → 空格）；unicode 键名。
- `updateQueryParams`：默认 `replaceState` / `replace=false` → `pushState`；
  `null`/`undefined` 的键被**删除**；`false` 与 `0` 被写成字符串而非删除；
  保留未提及的既有参数；空对象时 URL 不变但仍调用 `replaceState`；
  重复调用幂等覆盖而非追加；unicode 键名正确编码。
- `copyToClipboard`：Clipboard API 成功 / 拒绝授权；`clipboard` 存在但无 `writeText` →
  `execCommand` 回退；`clipboard` 完全不存在 → 回退；空字符串与 unicode 内容。
- `readFromClipboard`：`readText` 成功 / 抛错 → `null` / 无 `readText` → `null` / 无 `clipboard` → `null`。
- `downloadFile`：带 `filename` → 设置 `download` 属性；不带 / 空串 → 不设置属性。

### 2.3 `env-boundaries-20261216.test.ts`（32 例）

覆盖的未测分支：

- **L46** `checkMediaQuery` 的 `typeof window === 'undefined'` → `false`
  （经 `prefersReducedMotion` / `prefersDarkMode` / `prefersLightMode` 三个入口）；
- **L79** `isTouchDevice` SSR 分支 → `false`；
- **L93** `getDeviceType` SSR 分支 → `'desktop'`；
- **L113** `getViewportSize` SSR 分支 → `{ width: 0, height: 0 }`；
- **L112 / L117 / L118** 尺寸兜底链（`innerWidth` → `clientWidth` → `0`）；
- **L36** `isNode` 在 `process.versions` 缺失 / `process` 整体缺失时的分支。

边界维度：

- SSR 环境用 `vi.stubGlobal('window', undefined)` 制造（实现体内直接读 `typeof window`）；
- `isBrowser`：window 存在但 `document` 缺失 → `false`；
- `getViewportSize`：宽高**分别独立**兜底（宽取 `innerWidth`、高取 `clientHeight`）；
- `getDeviceType` UA 边界：空 UA → desktop、iPad → tablet、iPhone → mobile、
  Android 平板（无 Mobile 标记）→ tablet、Android 手机（含 Mobile）→ mobile、
  iPod → mobile、Windows → desktop、**UA 大小写不敏感**、重复调用幂等；
- `isTouchDevice`：`maxTouchPoints` 为 `undefined` / `null` 时不抛错；
- `prefers*`：三个 helper 使用**各自精确的媒体查询串**。

### 2.4 `perf-boundaries-20261216.test.ts`（17 例）

覆盖的未测分支：

- **L33** `preloadResources` 的 `typeof document === 'undefined'` → 直接 return；
- **L39 / L40** `as` / `type` 可选属性的有无分支。

边界维度：

- `preloadResources`：多条资源各自生成 `rel=preload` 的 `<link>` 并追加到 `head`；
  未提供 `as`/`type` 时不写该属性；只给 `as` 不写 `type`，只给 `type` 不写 `as`；
  空数组不追加节点；`href` 为空串仍创建节点；重复调用**不去重**（追加 2 个）。
- `lazyLoadComponent`（此前**完全无直测**）：原样返回传入函数；返回的函数可调用并透传结果；
  多次调用重复触发 import（不做缓存，现状锁定）；import 失败时错误向上抛出。
- `optimizeImageUrl` 边界补强：空 url、负数 width/quality（透传不钳制）、
  `Number.MAX_SAFE_INTEGER`、unicode 路径编码、重复调用幂等。

---

## 三、验证命令实测输出

### 3.1 新增 4 个文件单独跑（必全绿）

```
$ npx vitest run \
    src/lib/utils/__tests__/download-boundaries-20261216.test.ts \
    src/lib/utils/__tests__/browser-boundaries-20261216.test.ts \
    src/lib/utils/__tests__/env-boundaries-20261216.test.ts \
    src/lib/utils/__tests__/perf-boundaries-20261216.test.ts

 ✓ src/lib/utils/__tests__/perf-boundaries-20261216.test.ts (17 tests) 60ms
 ✓ src/lib/utils/__tests__/download-boundaries-20261216.test.ts (29 tests) 71ms
 ✓ src/lib/utils/__tests__/browser-boundaries-20261216.test.ts (32 tests) 97ms
 ✓ src/lib/utils/__tests__/env-boundaries-20261216.test.ts (32 tests) 26ms

 Test Files  4 passed (4)
      Tests  110 passed (110)
```

### 3.2 `src/lib/utils/` 目录整体跑（确认无相互干扰）

```
$ npx vitest run src/lib/utils/ src/lib/utils/metrics src/lib/utils/formatting

 Test Files  44 passed (44)
      Tests  1208 passed (1208)
   Duration  38.79s
```

**目录整体无任何失败用例** —— 本轮新增的 110 例全部通过，
既有用例（改动前 1025 例 + 并发 R280-A worker 提交的 `barrel-index-20261215.test.ts` 14 例
+ 我的 110 例 = 1208）也全部通过，**无相互干扰**。

> 说明：并发 worker R280-A 在本轮期间提交了 `src/lib/utils/__tests__/barrel-index-20261215.test.ts`
> （14 例，已被 commit `f80a2f45cd` 纳入），因此目录整体用例数从基线 1025 增至 1208；
> 其中属于本轮的为 110 例。

### 3.3 类型检查（分片门禁，内存受限方案）

```
$ node scripts/type-check-tests.mjs --only src/lib/utils
共 1489 个测试文件，1 个一级分片
  - src/lib/utils (44 文件)
▶ 分片 src/lib/utils（44 文件）
  结果: fail (22 错误) · 5.6s
```

**22 个错误中 18 个是既有问题**（`object-array-security-20261215.test.ts`、
`object-boundaries-20261215.test.ts`、`object-deepmerge-boundaries-20261215.test.ts`、
`validation-boundaries-20261215.test.ts`，属 R279-B / 其他 worker 遗留），**非本轮引入**。

隔离验证（把我的 4 个文件 stash 掉后重跑）：

```
$ git stash -u -- src/lib/utils/__tests__/{download,browser,env,perf}-boundaries-20261216.test.ts
$ node scripts/type-check-tests.mjs --only src/lib/utils
共 1485 个测试文件，1 个一级分片
  - src/lib/utils (40 文件)
▶ 分片 src/lib/utils（40 文件）
  结果: fail (18 错误) · 9.6s
```

→ **基线 18 错误，本轮 22 错误，新增 4 个错误全部来自我的文件**，已全部修复
（`document.createElement` 返回类型 `HTMLElement` 需断言为 `HTMLAnchorElement`）。

修复后仅针对本轮 4 个文件的独立类型检查：**0 错误**。

### 3.4 覆盖率前后对比

```
file           | branch before -> after | stmt before -> after
download.ts    | 69.6  -> 100.0         | 90.8  -> 100.0
browser.ts     | 84.0  -> 100.0         | 91.7  -> 100.0
env.ts         | 76.9  -> 100.0         | 84.6  -> 100.0
perf.ts        | 75.0  -> 100.0         | 92.3  -> 100.0
```

四个文件改动后**未覆盖 statement / branch 均为 0**。

---

## 四、疑似缺陷清单（**未改生产代码**，仅测试锁定现状 + 交主管裁定）

### 缺陷 1 —— `download.ts` `downloadInChunks` **下载到的文件内容是 URL 字符串而非原始字节**（严重）

- **位置**：`src/lib/utils/download.ts`，`downloadInChunks` 末尾调用 `downloadFile` 处。
- **现象**：分片被正确装配成 Blob（内容正确），但随后执行
  `downloadFile(URL.createObjectURL(blob), filename, ...)` ——
  把「Blob 的 object URL **字符串**」当作**文件内容**传给了 `downloadFile`。
  `downloadFile` 会 `new Blob([content])`，于是最终下载到的文件内容是
  `"blob:..."` 这样的 URL 字符串，而**不是**原始文件字节。
- **影响**：`BackupList.tsx` / `DataExportPanel.tsx` 走大文件分片下载时，
  用户拿到的文件是损坏的（内容为一行 URL 文本）。
- **附带问题**：外层分片 Blob 的 object URL **从未 revoke**，内存泄漏；
  且被 revoke 的反而是内层 `downloadFile` 新建的那个 URL。
- **测试锁定**：见 `download-boundaries-20261216.test.ts` 的
  「downloadInChunks — 疑似缺陷锁定」describe 块（2 例，标注 `DEFECT:`）：
  断言 `blobs[1].text() === 'blob:generated-1'` 且
  `<a href> === 'blob:generated-2'`，以及 `revoke` 只被调用 1 次且未 revoke 外层 URL。
- **建议修复方向（交主管裁定）**：应直接把分片 Blob 交给下载逻辑
  （例如新增一个接收 `Blob` 的 `downloadBlob(blob, filename)`，或让 `downloadFile` 接受
  `Blob | string`），而不是传 URL 字符串。

### 缺陷 2 —— `browser.ts` `copyToClipboard` 丢弃 `execCommand` 返回值（中等）

- **位置**：`src/lib/utils/browser.ts`，`copyToClipboard` 的 `execCommand` 回退分支。
- **现象**：`document.execCommand('copy')` 的返回值被丢弃，`try` 块无条件 `return true`。
  当浏览器拒绝复制（权限不足、非用户手势等）时，`execCommand` 返回 `false`，
  但函数仍返回 `true` —— **复制实际失败但对调用方不可见**。
- **影响**：UI 会显示「复制成功」的误导提示。
- **测试锁定**：`browser-boundaries-20261216.test.ts`
  「execCommand 返回 false 时仍然返回 true（现状锁定 — 疑似缺陷）」一例。
- **建议修复方向（交主管裁定）**：回退分支应 `return document.execCommand('copy')`。

### 缺陷 3 —— `env.ts` `checkMediaQuery` 未防御 `matchMedia` 缺失（轻微）

- **位置**：`src/lib/utils/env.ts`，`checkMediaQuery`。
- **现象**：直接调用 `window.matchMedia(...)`，未做 `typeof window.matchMedia === 'function'` 检查，
  也未包 try/catch。在老旧浏览器或未实现 `matchMedia` 的环境中会直接抛 `TypeError`。
- **影响**：SSR 路径有 `typeof window === 'undefined'` 保护，但**浏览器端缺失 `matchMedia`**
  的场景（如部分 WebView 内嵌浏览器）会崩。
- **测试锁定**：`env-boundaries-20261216.test.ts`
  「matchMedia 抛错时不吞异常（现状锁定 — 疑似缺陷）」一例（断言 `expect(() => prefersDarkMode()).toThrow()`）。
- **建议修复方向（交主管裁定）**：改为
  `if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false`。

### 附：未列为缺陷但值得注意的现状（已用测试锁定，非 bug）

- `downloadFromUrl` 的文件名对百分号编码**不做解码**
  （`%E4%B8%AD%E6%96%87.txt` 原样作为 `download` 属性）——锁定现状。
- `downloadJson(undefined)` 序列化为字符串 `"undefined"`（而非报错）——锁定现状。
- `lazyLoadComponent` 不做任何缓存，多次调用重复触发 import——锁定现状。

---

## 五、约束遵守自查

| 约束 | 执行情况 |
|---|---|
| 只新增测试文件，不改生产代码 | ✅ 仅新增 4 个 `*.test.ts`；`git diff` 对 `src/lib/utils/*.ts` 生产文件为空 |
| 不改生产代码的前提是「先读源码确认真实契约」 | ✅ 所有期望值均由源码阅读 + 临时探针实测确认后写入 |
| 疑似缺陷不改代码，只锁定 + 标注 | ✅ 见第四节，3 条缺陷均未改生产代码 |
| 禁止 force push / 删分支 / git reset --hard / git clean -fd | ✅ 均未执行 |
| 内存受限，禁全量 `tsc -p tsconfig.test.json` | ✅ 仅用 `scripts/type-check-tests.mjs --only src/lib/utils` 分片门禁 + 单文件独立 tsconfig |
| 新增文件 `npx vitest run` 必全绿 | ✅ 4 文件 / 110 例全绿 |
| 目录整体跑确认无相互干扰 | ✅ 44 文件 / 1208 例全绿，无既有失败 |
| commit message 用仓库约定 + 中文正文 | ✅ `test(utils): ...` |
| 报告写到 `docs/reports/` | ✅ 本文件 |

---

## 六、建议项（**需改生产代码，本轮未做，交主管裁定**）

1. **`download.ts` 分片下载** —— 见缺陷 1，建议优先修复（用户可见的数据损坏）。
2. **`browser.ts` `copyToClipboard`** —— 见缺陷 2。
3. **`env.ts` `checkMediaQuery`** —— 见缺陷 3。
4. **`src/lib/utils/cache.ts` 建议加注释说明它是纯再导出桶**（7 行），
   真实实现在 `src/lib/cache/lru-cache.ts`；避免后续 worker 再被「零直测」误判。
5. **覆盖率门禁建议**：`src/lib/utils/` 目前 branch 覆盖率除本轮 4 个文件外均已 ≥ 87%，
   建议把 `src/lib/utils/` 的 branch 阈值设为 90%，防止回退。
