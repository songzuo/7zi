# R337-A：scripts/performance-audit.mjs 缺陷修复报告

- 日期：2026-12-27
- 执行者：R337-A
- 范围：`scripts/performance-audit.mjs`（修复）、`scripts/performance-audit.test.mjs`（新建）、本报告（新建）
- 约束遵守：未执行任何 git 写操作（commit / add / checkout -- / reset / clean），未触碰铁律之外的任何文件。

---

## 1. 缺陷清单与复现证据

### 缺陷 1：`printResults()` 引用未定义变量 `result` → 非 CI 模式必定崩溃

**位置**：修复前 `scripts/performance-audit.mjs` 第 445/447 行（`printResults()` 尾部）：

```js
  // Warnings
  if (result.report?.runWarnings?.length) {          // ← result 在本函数作用域内根本不存在
    console.log('\n⚠️  Warnings:');
    for (const warning of result.report.runWarnings) {
      console.log(`  - ${warning}`);
    }
  }
```

**根因**：`printResults(results, options)` 的形参叫 `results`，函数体内从未声明 `result`。
该表达式在**任何**非 CI 模式下都会走到（`main()` 中 `args.ci === false` → 调 `printResults`），
因此脚本跑到打印阶段必然抛：

```
ReferenceError: result is not defined
    at printResults (scripts/performance-audit.mjs:445:15)
```

即：**非 CI 模式 100% 失败，且失败点恰好在所有成绩都算完之后** —— 表现为「跑完审计、打印时炸」，
CI 模式（`--ci` 走 `printJSON`）不受影响，所以长期没被发现。

**复现（修复前，用注入方式）**：

```js
import { printResults } from './scripts/performance-audit.mjs';
printResults({ timestamp: 'x', url: 'u', categories: {}, webVitals: {}, passed: true, failures: [] }, {});
// → ReferenceError: result is not defined
```

**修复方式**：

- 告警随 `processResults()` 的产物一起传下来：`output.runWarnings` 收集
  `lhr.runWarnings` 与 `result.report.runWarnings` 两个来源（Lighthouse 的告警挂在这两处之一）。
- `printResults()` 改为读 `results.runWarnings`（本函数作用域内真实存在的变量）。

### 缺陷 2：Web Vitals 阈值查表用缩写名 → 恒查不到 → 阈值门禁形同虚设

**位置**：修复前 `printResults()` 的 Web Vitals 打印块：

```js
  for (const [name, vital] of Object.entries(webVitals)) {
    const threshold = DEFAULT_THRESHOLDS[name.toLowerCase().replace(' ', '-')];
    const passed = !threshold || vital.value <= threshold;   // ← threshold 恒为 undefined → 恒 true
```

**根因**：键的两端命名空间不一致。

| | 键的样子 | 例子 |
|---|---|---|
| `webVitals` 的键 | Core Web Vitals **缩写** | `FCP` / `LCP` / `CLS` / `TBT` / `TTI` / `SI` |
| `DEFAULT_THRESHOLDS` 的键 | Lighthouse **audit id** | `first-contentful-paint` / `largest-contentful-paint` / `cumulative-layout-shift` |

`name.toLowerCase().replace(' ', '-')` 把 `FCP` 变成 `fcp`，而 `DEFAULT_THRESHOLDS` 里只有
`first-contentful-paint` —— **永远查不到**。`threshold` 恒为 `undefined` →
`passed = !threshold || ...` 恒为 `true` → **所有 Web Vitals 在打印时恒判通过（✅）**。

注意：`processResults()` 里的阈值判定本来是对的（它直接用 `DEFAULT_THRESHOLDS[auditKey]`），
所以 `results.failures` / `results.passed` 是对的；**唯独打印层的 ❌ 标记是假的** ——
两者自相矛盾：摘要说「N performance check(s) failed」，逐条列表里却全是 ✅。

**修复方式**：建立唯一事实来源 —— 缩写 ↔ audit id 双向映射表，阈值查表只走这张表。

```js
const VITAL_AUDIT_KEYS = {
  FCP: 'first-contentful-paint',
  LCP: 'largest-contentful-paint',
  CLS: 'cumulative-layout-shift',
  TBT: 'total-blocking-time',
  TTI: 'interactive',
  SI:  'speed-index',
  TTFB:'server-response-time',
};
const AUDIT_KEY_TO_VITAL = Object.fromEntries(
  Object.entries(VITAL_AUDIT_KEYS).map(([vital, auditKey]) => [auditKey, vital])
);
function getVitalThreshold(vitalName) {
  const auditKey = VITAL_AUDIT_KEYS[vitalName];
  if (!auditKey) return undefined;
  return DEFAULT_THRESHOLDS[auditKey];
}
```

- `processResults()`：删掉局部 `vitalMappings`，改用 `AUDIT_KEY_TO_VITAL` + `getVitalThreshold()`，
  并把 `threshold` / `passed` 一起写进 `output.webVitals[vitalName]`。
- `printResults()`：`const threshold = getVitalThreshold(name);`，并在行尾打印真实阈值
  （`❌ LCP: 9999ms (threshold: 2500ms)`），让「判定」与「依据」同屏可见。

### 缺陷 3：模块末尾无条件 `main()` → 被 import 时真跑 Lighthouse/Playwright

**位置**：修复前文件最后一行：`main();`

**根因**：ESM 模块顶层没有任何入口判定。`import './performance-audit.mjs'` 会立刻执行 `main()`，
进而 `runLighthouse()` → 动态 `import('playwright')` → 拉起 Chromium、访问目标 URL。
后果：

1. **无法单测**：任何 `import` 都会触发真实审计，测试进程被浏览器副作用污染。
2. **隐式副作用**：任何工具链（生成器、lint 规则、其它脚本）只要 import 到它就会真跑审计。

**修复方式**：改为「仅当直接作为入口执行时才跑 main()」的守护，与仓库既有写法一致
（`scripts/gen-env-doc-table.mjs:213`）：

```js
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
```

### 附带修复：CLS 取整把小数抹成 0

复核过程中发现的第三个同族缺陷：`processResults()` 对所有 vital 一律 `Math.round(audit.numericValue)`，
但 CLS 是**无量纲小数**（0.0097 / 0.11），取整后恒为 `0` —— 打印出来是 `CLS: 0`，
**看着像满分通过**，实际可能已超 0.1 阈值。修复：分数型保留 3 位小数（`0.11`），
判定仍使用未取整的 `numericValue`，避免「用展示值做门禁」。

---

## 2. 修复后的关键代码

```js
// processResults(): Web Vitals
for (const [auditKey, vitalName] of Object.entries(AUDIT_KEY_TO_VITAL)) {
  const audit = audits[auditKey];
  if (audit && audit.numericValue !== undefined) {
    const threshold = getVitalThreshold(vitalName);
    const unit = vitalName === 'CLS' ? 'score' : 'ms';
    const value = unit === 'score'
      ? Number(audit.numericValue.toFixed(3))
      : Math.round(audit.numericValue);

    output.webVitals[vitalName] = {
      value, unit, threshold,
      passed: threshold === undefined ? true : audit.numericValue <= threshold,
    };

    if (threshold !== undefined && audit.numericValue > threshold) {
      output.passed = false;
      output.failures.push({ type: 'webvital', name: vitalName, value, unit, threshold });
    }
  }
}

// printResults(): 警告块（原 ReferenceError 处）
const warnings = Array.isArray(results.runWarnings) ? results.runWarnings : [];
if (warnings.length) {
  console.log('\n⚠️  Warnings:');
  for (const warning of warnings) console.log(`  - ${warning}`);
}
```

---

## 3. CLI 契约（未变）

| 项 | 状态 |
|---|---|
| `--url=<url>` / `--ci` / `--threshold=<0-1>` / `--budget=<path>` / `--only=<cats>` / `--skip=<cats>` / `--help,-h` | 全部保留，解析行为不变 |
| 退出码 0（通过）/ 1（审计未过 或 非 CI 错误）/ 2（CI 模式错误） | 不变 |
| `--help` 输出 | 不变（实测 `node scripts/performance-audit.mjs --help` → exit 0） |
| CI 模式走 `printJSON`、非 CI 走 `printResults` | 不变 |

唯一的行为增强：`parseArgs()` 现在接受可选的 `argv` 形参（默认仍是 `process.argv.slice(2)`），
以便单测直接喂参数数组；CLI 调用方无感知。

---

## 4. 测试清单与实测输出

文件：`scripts/performance-audit.test.mjs`（新建）
技术栈：`node:test` + `node:assert/strict`，**零新增依赖**。

### 4.1 覆盖矩阵

| # | 分组 | 用例 | 覆盖缺陷 |
|---|---|---|---|
| 1 | parseArgs | 无参数默认值 | — |
| 2 | parseArgs | `--url=` | — |
| 3 | parseArgs | `--ci` | — |
| 4 | parseArgs | `--threshold=`（数字类型） | — |
| 5 | parseArgs | `--budget=` | — |
| 6 | parseArgs | `--only=` 逗号切分 | — |
| 7 | parseArgs | `--skip=` 逗号切分 | — |
| 8 | parseArgs | 多参数组合 | — |
| 9 | parseArgs | 未知参数被忽略 | — |
| 10 | processResults | 分类分数百分比 + rating | — |
| 11 | processResults | rating 三档边界（0.9 / 0.5） | — |
| 12 | processResults | 分类低于默认阈值 → category 型 failure | — |
| 13 | processResults | `options.threshold` 覆盖默认阈值 | — |
| 14 | processResults | 未登记分类回退 0.5 | — |
| 15 | processResults | 全达标 → `passed=true` / `failures=[]` | — |
| 16 | processResults | 空 categories/audits 不抛 | — |
| 17 | processResults | runWarnings 汇聚（lhr + report 两来源） | 缺陷 1 |
| 18 | 阈值映射 | `VITAL_AUDIT_KEYS` 全量映射 | 缺陷 2 |
| 19 | 阈值映射 | 反向索引与正向一致 | 缺陷 2 |
| 20 | 阈值映射 | `getVitalThreshold('FCP')` 等能查到真实阈值 | **缺陷 2（漏判回归）** |
| 21 | 阈值映射 | webVitals 键为缩写且每项带正确阈值 | **缺陷 2（漏判回归）** |
| 22 | 阈值映射 | **超阈值 Web Vital 必须判失败 + 生成 webvital failure** | **缺陷 2（漏判回归）** |
| 23 | 阈值映射 | 等于阈值算通过 / 2500.1 算失败（边界） | **缺陷 2（漏判回归）** |
| 24 | 阈值映射 | CLS 不被取整抹成 0 | 附带缺陷 |
| 25 | printResults | 打印通过结果不抛且输出分类 + Vitals | 缺陷 1 |
| 26 | printResults | **旧实现必炸的路径现在不抛** | **缺陷 1（回归）** |
| 27 | printResults | 警告行能打印出来 | 缺陷 1 |
| 28 | printResults | 无警告时不打印警告块 | 缺陷 1 |
| 29 | printResults | 失败清单（category + webvital） | — |
| 30 | printResults | **超阈值 Web Vital 打印为 ❌** | **缺陷 2（漏判回归）** |
| 31 | printResults | **打印必须显示真实阈值** | **缺陷 2（漏判回归）** |
| 32 | printResults | printJSON 输出是合法 JSON | — |
| 33 | 导入副作用 | **import 不触发 main()（子进程隔离验证）** | **缺陷 3（回归）** |
| 34 | 导入副作用 | 直接入口执行时 main() 仍被触发（`--help` 证据） | 缺陷 3 |

### 4.2 实测输出

```
$ node --test scripts/performance-audit.test.mjs
...
# tests 34
# suites 5
# pass 34
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 579.84924
```

逐条（节选）：

```
ok 1 - parseArgs：CLI 参数解析
  ok 1 - 无参数时返回默认值
  ok 2 - --url=<url>
  ok 3 - --ci 置位 ci=true
  ok 4 - --threshold=<score> 解析为数字
  ok 5 - --budget=<path>
  ok 6 - --only=<cats> 按逗号切分为数组
  ok 7 - --skip=<cats> 按逗号切分为数组
  ok 8 - 多个参数可组合
  ok 9 - 未知参数被忽略，不破坏其它解析
ok 2 - processResults：分类评分与 failures 生成
  ok 1 - 分类分数被转成百分比并带 rating
  ok 2 - rating 分档：>=0.9 good，>=0.5 needs-improvement，否则 poor
  ok 3 - 分类低于默认阈值 → passed=false 且生成 category 型 failure
  ok 4 - options.threshold 覆盖分类默认阈值
  ok 5 - 未登记的分类回退到 0.5 默认阈值
  ok 6 - 全部达标时 passed=true 且 failures 为空
  ok 7 - 空 categories / audits 不抛异常
  ok 8 - runWarnings 被收集到输出（来自 lhr 与 result.report 两个来源）
ok 3 - Web Vitals：缩写 ↔ audit id 阈值映射
  ok 1 - VITAL_AUDIT_KEYS 覆盖全部已登记 Core Web Vitals 缩写
  ok 2 - 反向索引与正向映射一致
  ok 3 - getVitalThreshold 用缩写能查到真实阈值（回归：缩写查表恒为 undefined）
  ok 4 - webVitals 的键是缩写，且每项都带上正确阈值
  ok 5 - 【阈值漏判回归】超出阈值的 Web Vital 必须被判定为失败
  ok 6 - 【阈值漏判回归】恰好等于阈值算通过，超过即失败
  ok 7 - CLS 是无量纲小数，取整会把它抹成 0（0.11 → 0 看着像满分）
ok 4 - printResults：打印阶段无 ReferenceError
  ok 1 - 打印通过结果不抛异常，且输出分类与 Web Vitals
  ok 2 - 【回归】旧实现引用未定义变量 `result`，此处必须不抛
  ok 3 - 警告行能被打印出来
  ok 4 - 没有警告时不打印警告块
  ok 5 - 失败时打印失败清单（category + webvital）
  ok 6 - 【阈值漏判回归】打印时超阈值 Web Vital 必须显示为不通过
  ok 7 - 【阈值漏判回归】打印时必须显示真实阈值（缩写查表会渲染不出阈值）
  ok 8 - printJSON 输出可被 JSON.parse 的合法 JSON
ok 5 - 模块导入副作用
  ok 1 - import 模块不会触发 main()（不启动 Lighthouse/Playwright）
  ok 2 - 直接以入口执行时 main() 会被触发（CLI 契约仍在）

# pass 34
# fail 0
```

语法检查：

```
$ node --check scripts/performance-audit.mjs      # → 0，无输出
$ node --check scripts/performance-audit.test.mjs  # → 0，无输出
```

CLI 契约实测：

```
$ node scripts/performance-audit.mjs --help
Performance Audit Script
...
Exit Codes:
  0 - All audits passed
  1 - One or more audits failed
  2 - Error occurred
$ echo $?
0
```

修复后打印实样（注入一份超预算的 LHR）：

```
📊 Performance Audit Results
============================================================
Target: https://7zi.com
Time: 2026-12-27T02:41:17.616Z

📈 Category Scores:
  ❌ performance: 40% (threshold: 0.8%) 🔴

⚡ Core Web Vitals:
  ❌ LCP: 3999ms (threshold: 2500ms)
  ❌ CLS: 0.11 (threshold: 0.1)

❌ 3 performance check(s) failed:
  - Category "performance": 40% (threshold: 80%)
  - LCP: 3999ms (threshold: 2500ms)
  - CLS: 0.11 (threshold: 0.1)

⚠️  Warnings:
  - w1
  - w2
```

### 4.3 变异测试（证明测试真能抓住回归）

把修复后的实现逐条改回缺陷形态，在 `/tmp` 副本上跑同一套测试，确认全部被击杀：

| 变异 | 注入的缺陷 | 结果 |
|---|---|---|
| M1 | 重新引入 `result.report?.runWarnings`（缺陷 1） | **fail 8** ✅ 击杀 |
| M2 | 打印层改回 `DEFAULT_THRESHOLDS[name.toLowerCase()...]`（缺陷 2 打印侧） | **fail 1** ✅ 击杀 |
| M3 | `getVitalThreshold` 改回按缩写查表（缺陷 2 判定侧） | **fail 8** ✅ 击杀 |
| M4 | 恢复无条件 `main();`（缺陷 3） | **fail 1**（整文件挂在 import 副作用上）✅ 击杀 |
| M5 | 丢掉 `lhr.runWarnings` 汇聚 | **fail 2** ✅ 击杀 |
| M6 | CLS 恢复取整成 0 | **fail 1** ✅ 击杀 |
| M7 | `processResults()` 去掉阈值比较 | **fail 3** ✅ 击杀 |
| M8 | 分类阈值忽略 `DEFAULT_THRESHOLDS` / `options.threshold` | **fail 2** ✅ 击杀 |

（变异在 `/tmp/mut` 副本上进行，未污染仓库工作区。）

---

## 5. 改动文件清单

| 文件 | 动作 | 说明 |
|---|---|---|
| `scripts/performance-audit.mjs` | 修改 | 修缺陷 1/2/3 + CLS 取整；新增 `VITAL_AUDIT_KEYS` / `AUDIT_KEY_TO_VITAL` / `getVitalThreshold()`；`parseArgs(argv?)` 可注入参数；入口守护；补充导出 `printResults` / `printJSON` / `loadBudget` / `getVitalThreshold` / 阈值常量 |
| `scripts/performance-audit.test.mjs` | 新建 | 34 个用例，`node:test` + `node:assert/strict`，零新增依赖 |
| `docs/reports/2026-12-27-R337-A-performance-audit-fix.md` | 新建 | 本报告 |

未触碰任何其它文件；未执行任何 git 写操作。

---

## 6. 遗留风险

1. **非 CI 模式下 `results.passed === false` 时退出码仍为 0。**
   `main()` 里只有 `args.ci` 为真时才 `process.exit(1)`；非 CI 且审计未过时，
   会打印失败清单后**正常退出 0**。这是修复前就有的行为，本次按「保持 CLI 契约不变」的要求未动。
   若要收紧，应把非 CI 的失败分支也判红 —— 属独立改动，需另行确认。

2. **`runLighthouse()` 里的 Lighthouse 端口推导不可靠。**
   `page.browser()?.wsEndpoint()?.split(':')[2]` 在 `page.close()` 之后再取，
   实际几乎恒定回落到默认 `9222`；且 `runBasicPerformanceCheck()` 返回的对象里
   `report: null`，其 `runWarnings` 只在 `lhr.runWarnings`（已由本次修复正确汇聚）。
   未在本轮深挖，因为无法在无浏览器环境下稳定复现。

3. **`runBasicPerformanceCheck()` 的 fallback 路径未被单测覆盖。**
   需要真实 Playwright + Chromium，本次零依赖约束下不覆盖。
   该路径产出的 `cumulative-layout-shift` / `total-blocking-time` 是估算值，
   接入真实阈值门禁后可能频繁判红 —— 上线前建议先跑一次真实基线。

4. **`--budget=<path>` 参数解析后未被使用。**
   `args.budgetPath` 在 `main()` 里从未传给 `loadBudget()`；`loadBudget()` 也从未被调用。
   预算是死参数（`.github/workflows/performance-audit.yml` 走的是 `lhci`，不依赖本脚本）。
   本次保持现状未改。

5. **CI 工作流并不调用本脚本。**
   `.github/workflows/performance-audit.yml` 直接用 `lhci collect/assert`，
   不会触发 `scripts/performance-audit.mjs`。因此本次修复**不会改变流水线判定**，
   收益主要在「本地/人工运行」与「脚本可测性」上。

6. **`--threshold` 只作用于分类分数，不作用于 Web Vitals。**
   CLI 帮助文本写的是 "Minimum score threshold for all categories"，语义上分类分数；
   Web Vitals 阈值固定取 `DEFAULT_THRESHOLDS`。若将来希望 `--threshold` 也覆盖 vitals，
   需先明确该参数的语义边界。

7. **`DEFAULT_THRESHOLDS` 中未登记 `speed-index` / `server-response-time` 阈值。**
   `SI` / `TTFB` 目前 `getVitalThreshold()` 返回 `undefined` → 恒判通过、不产生 failure。
   这是「无阈值即不判定」的既定语义（不是漏判），但若要卡 SI/TTFB 需要补阈值。
