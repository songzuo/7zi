# R342-C — 文档更新（漂移收口）：QUALITY-GATES 与执行器对齐

> **任务**：消除「文档写 15 道、执行器跑 21 道」的静默漂移，让 `docs/QUALITY-GATES.md`
> 的成文口径与 `scripts/run-quality-gates.mjs` 的真实执行一致。
>
> **改动范围**：`docs/QUALITY-GATES.md` / `docs/INDEX.md`（本报告文件之外**未改任何其他文件**）。
>
> **日期**：2026-12-28 ｜ **执行器版本**：R341-C（21 项清单 / 17 项默认子集）｜ **基线**：R341-C 报告 `docs/reports/2026-12-27-R341-C-gate-inventory-alignment.md`

---

## 0. 一句话结论

| 项 | 改前 | 改后 |
| --- | ---- | ---- |
| 手册「十五道质量门禁」 | 「十五道」 | 「**21 道**质量门禁（默认安全子集 **17 道**，另 4 道需 `--all`）」 |
| 一览表行数 | 15 行 | **21 行**（原 1–15 编号语义不变，新增 16–21） |
| §7 章节 | 7.1–7.8 | 7.1–7.13（**新增 7.9 / 7.10 / 7.11 / 7.12 / 7.13**） |
| §8 参数表「默认子集」 | 13 道 | **17 道** |
| §8 参数表「`--all` 清单项」 | 17 条 | **21 条** |
| §8 收口复核清单示例 | 13 道 | **17 道** |
| 一览表 ↔ 执行器 id 映射 | 无 | **新增对照表**（21 行，逐行给出 gate id / 默认子集 / 手册章节） |
| `docs/INDEX.md` | 漂移（1213 篇） | 已 `--write` 同步（**1225 篇**），`--check` exit 0 |

**对账结论：文档写 21 道 ↔ 执行器实测 21 项；默认子集文档写 17 道 ↔ 执行器实测 17 项。一致，漂移收口。**

---

## 1. 门禁计数对账表（文档 vs 执行器）

### 1.1 执行器实测（唯一事实源）

```
$ node scripts/run-quality-gates.mjs --list --json | python3 -c "..."
total gates: 21
default: 17
unregistered: 17
  type-check False memory
  circular-deps True none
  lint True none
  unit-tests False memory
  bundle-size False build
  zero-direct-test False manual
  env-example-consistency True none
  env-examples-generated True none
  env-doc-table True none
  openapi-paths-generator True none
  openapi-lint True none
  openapi-sync True none
  ci-gate-registry True none
  docs-index True none
  api-test-coverage True none
  script-units-node True none
  script-units-vitest True none
  numeric-parse-guard True none
  i18n-keys-audit True none
  image-loading-guard True none
  pwa-validation True none
```

### 1.2 对账表

| 口径 | 文档（改后） | 执行器（实测） | 一致？ |
| ---- | ------------ | -------------- | ------ |
| 门禁总数 | **21**（第 7 行「21 道质量门禁」；一览表 21 行） | **21**（`GATES` 数组长度 21） | ✅ |
| 默认安全子集 | **17**（第 7 行括注；§8 参数表「当前 17 道」；收口复核清单「17 道」） | **17**（`default: true` 计数 17） | ✅ |
| 需 `--all` | **4** | **4**（`default: false`：`type-check` / `unit-tests` / `bundle-size` / `zero-direct-test`） | ✅ |
| 逐条映射 | §8「一览表 ↔ 执行器门禁 id 对照」21 行 | 上述 21 个 id | ✅ 21/21 全覆盖 |
| 豁免检查器（未收录为门禁） | §8「关键口径」写明「当前 **17 个**」 | `unregisteredCheckers` = **17** | ✅ |

### 1.3 一览表行号 ↔ gate id 映射（已写入 §8）

| 行 | gate id | 行 | gate id |
| -- | ------- | -- | ------- |
| 1 | `type-check` | 12 | `docs-index` |
| 2 | `circular-deps` | 13 | `api-test-coverage` |
| 3 | `lint` | 14 | `script-units-node` |
| 4 | `unit-tests` | 15 | `env-doc-table` |
| 5 | `bundle-size` | 16 | `env-examples-generated` |
| 6 | `zero-direct-test` | 17 | `script-units-vitest` |
| 7 | `env-example-consistency` | 18 | `numeric-parse-guard` |
| 8 | `openapi-sync` | 19 | `i18n-keys-audit` |
| 9 | `openapi-lint` | 20 | `image-loading-guard` |
| 10 | `openapi-paths-generator` | 21 | `pwa-validation` |
| 11 | `ci-gate-registry` | | |

> **原 1–15 的编号语义保持不变**：1=类型检查、2=循环依赖、3=lint、4=单元测试、5=bundle size、
> 6=零直测选点、7=环境变量示例一致性、8=OpenAPI 契约同步、9=OpenAPI 规范 lint、
> 10=OpenAPI 路径生成器、11=CI 门禁注册表、12=文档索引一致性、13=API 路由契约测试覆盖、
> 14=脚本单测层(node:test)、15=环境变量总表同步。
>
> **新增 16–21 的取法说明**（写在 §8 对照表上方，避免读者误以为是「凭空多出来的门禁」）：
> - 16 = `env-examples-generated`、17 = `script-units-vitest` —— 把原先**折叠在**第 7、14 行里的
>   两条门禁**单列**出来（一览表此前覆盖不到执行器的这两个 id）；第 7、14 行**内容与编号不变**。
> - 18–21 = R341-C 收录的 4 道新门禁（脚本早已成文成码、此前执行器**从未收录** → 静默漏跑）。

---

## 2. 文档 diff 摘要

### 2.1 `docs/QUALITY-GATES.md`

| 位置 | 改动 |
| ---- | ---- |
| 第 7 行 | 「**十五道**质量门禁（见下方「一览表」第 1–15 行）」→「**21 道**质量门禁（见下方「一览表」第 1–21 行；默认安全子集 **17 道**，另 4 道需 `--all`）」；并新增一段**计数口径**说明（21 行 ↔ `GATES` 21 项一一对应；历史「十五道」已漂移，R342-C 起以本文为准） |
| 第 9 行 | 「已计入十五道之内」→「已计入 21 道之内」 |
| 一览表 | 15 行 → **21 行**：原 1–15 行**逐字保留**；新增 16（环境变量示例生成物同步）、17（脚本单测层·Vitest 子集）、18（裸数值解析守卫）、19（i18n key 静态审计）、20（next/image 加载属性守卫）、21（PWA 资产校验）；表后新增「📌 第 16–21 行是 R341-C / R342-C 期间补齐的部分」说明块 |
| §7 标题 | 「CI 脚本门禁层（一览表第 7–15 行详解）」→「（一览表第 7–21 行详解）」 |
| §7.9–§7.12 | **新增 4 节**（详见 §3） |
| §7.13 | **新增 1 节**「部署编排层环境变量引用守卫」（详见 §4） |
| §8 开头 | 「前面 15 道门禁此前没有统一入口」保留为历史叙述；**新增**「📌 计数已对齐（R342-C）：清单 21 项 / 默认 17 项 / 4 项需 `--all`」提示块 |
| §8 | **新增**「一览表 ↔ 执行器门禁 id 对照（R342-C 新增）」21 行映射表 |
| §8「清单结构」表 | **新增** `failSemantics` 字段说明（R341-C 起新增字段） |
| §8「关键口径」 | **新增 2 条**：「已写但没人跑不允许静默发生（R341-C，豁免清单当前 17 个）」、「文档与执行器的计数必须一致（R342-C）」 |
| §8 收口复核清单 | 示例「默认安全子集（13 道）」→「（17 道）」；**新增 4 个复跑项**（示例生成物同步 / 裸数值解析守卫 / i18n key 静态审计 / next/image 守卫 / PWA 资产校验） |

### 2.2 `docs/INDEX.md`

由 `node scripts/gen-docs-index.mjs --write` 生成式同步（**本路唯一允许的生成式改动**）：

| 区块 | 改前 | 改后 |
| ---- | ---- | ---- |
| 自动清单统计 | **1213** 个文档文件 / 生成日期 2026-12-26 | **1225** 个文档文件 / 生成日期 2026-12-28 |
| `reports/` 计数 | 578 篇 | **590** 篇 |
| 「本轮对既有文档的校正」备注段 | 4 处「⚠️ 数字**待**校正」占位标记 | 4 处「⚠️ 数字**占位**」标记（脚本侧既有措辞修正，与本路改动无关，属生成区块的既有内容同步） |

> ⚠️ 说明：`docs/INDEX.md` 的 diff 里除「统计数字」外的条目措辞变化来自**生成脚本自身的既有内容**，
> `--write` 会整体重写自动区块 —— 这是任务书允许的唯一生成式改动，**未手工编辑任何一行**。

---

## 3. 新增章节清单

### 3.1 §7.9 裸数值解析守卫（`numeric-parse-guard`）

- **命令**：`node scripts/check-numeric-parse.mjs --json`（等价 `--only numeric-parse-guard`）
- **期望结果**：exit 0；JSON 含 `ok: true` / `exitCode: 0` / `scannedFiles: 141` / `violations: []`；`exempt[]` **3 条**白名单豁免（`github/commits/route.ts`、`github/issues/route.ts`、`health/route.ts`）
- **常见假阳性与口径**：扫描范围仅「路由文件」（`src/app/api/**/route.ts` + `src/lib/**/route*.ts`）；白名单命中不计失败；脚本是**词法过滤非完整 AST**（模板插值仍扫、正则含 `//` 可能误判、动态别名不覆盖）；`AUTO_EXEMPT_FILES` 会漂移
- **出问题怎么查**：读 `violations[]` → 判断是否客户端入参 → 是则改用 `src/lib/api/pagination.ts` helper，否则走 `ALLOWLIST` **逐项锚点 + 具体理由**豁免 → 复跑

### 3.2 §7.10 i18n key 静态审计（`i18n-keys-audit`）

- **命令**：`node scripts/check-i18n-keys.mjs`
- **期望结果**：exit 0，末行「**没有新增缺失 key。**」；实测扫到 **232** 处 `t('…')` 调用、`en.json` 缺失 **39** 处；基线 `.github/i18n-missing-baseline.json` **147** 条、其中 **108** 条已不再缺失
- **常见假阳性与口径**：**只看「新增」不看「全量」**（基线内缺失只打印不计失败，判定看退出码）；`--all` 不判失败；`--update` **会写基线文件**、收口时不要随手跑；基准语言 `en`，比对语言 7 种；**命名空间漂移是真正目标**，单测因 mock `useTranslations` 常假绿
- **出问题怎么查**：只看「新增缺失」段落 → 在 `en.json` 确认是「挂错命名空间」还是「真缺」 → 修组件 key 或补 catalog → 复跑

### 3.3 §7.11 next/image 加载属性守卫（`image-loading-guard`）

- **命令**：`node scripts/check-image-loading.mjs`
- **期望结果**：exit 0，末行 `checked=10 failures=0`；检查点为**固定 10 个文件**（§7.11 正文已逐个列出）
- **常见假阳性与口径**：`priority` 豁免 lazy/decoding/sizes（**不豁免 alt**）；`fill` 豁免 width/height；`sizes` 必须**含 `"{width}px"`** 才算过；这是**检查点清单不是全仓扫描**（新页面不在 `FILES` 里就不看）；`failures` 计的是**标签数**不是文件数
- **出问题怎么查**：脚本逐条 `FAIL <file>: <Image …> → missing …` → 逐标签补属性（`sizes` 按 `width` 像素写）→ 复跑

### 3.4 §7.12 PWA 资产校验（`pwa-validation`）

- **命令**：`node scripts/validate-pwa.js`
- **期望结果**：exit 0，`TOTAL: 19/19 checks passed`；分组实测 `MANIFEST 4/4` / `SERVICEWORKER 4/4` / `ICONS 5/5` / `OFFLINE 1/1` / `COMPONENTS 2/2` / `METATAGS 3/3`
- **常见假阳性与口径**：尾段「Browser PWA Support Information」（Safari limited / 生产需 HTTPS）是**提示不参与判定**；只校验静态资产、**不启动服务不跑 Lighthouse**；两个 PWA 组件按名匹配，删改即红
- **出问题怎么查**：先看哪一组未满 → 按组定位（manifest 字段 / `sw.js` 三监听 / icons / `src/app/offline/page.tsx` / 两个组件 / `layout.tsx` meta）→ 复跑

### 3.5 §7.13 部署编排层环境变量引用守卫（`ENV-DEPLOY-REF-MISSING`）

- **错误码语义**：`ENV-DEPLOY-REF-MISSING`（编排引用但 `.env.example` 缺失 → 非 0 退出码报红）与 `ENV-UNDECLARED`（源码引用但未登记 catalog）**区分开**
- **判定集合**：`usedBySource ∪ usedByDeployment`
- **输出分开统计**：`ℹ .env.example 中有 N 个变量未被源码直接引用（其中 M 个被部署编排消费，属预期保留项）`
- **扫描范围**：`deploy/**/*.{yml,yaml}`、`monitoring/**/*.{yml,yaml}`、根 + `deploy/` + `monitoring/` 的 `docker-compose*.yml`、`k8s-auth-deployment.yaml`
- **解析形态**：`${VAR}` / `${VAR:-default}` / `${VAR-default}` → 只取变量名；compose `- NAME=` → 取 `NAME`
- **排除规则**：注释行（行首 `#` 与行内 ` #` 之后）中的引用**不算**；`.env` / `.env.production` / `.env.secrets` 等真实值文件**绝不读取**
- **常见假阳性与口径**：注释里的 `${VAR}` 不算引用；默认值不是变量名；`LEGACY_ONLY` ≠ 无用项（禁止删除）；修法是**补示例不是删编排引用**；仓库真实编排变量必须全绿（列出 `SESSION_SECRET` / `ALERTMANAGER_*` 等）
- **出问题怎么查**：跑 `check-env-example` 看 `ENV-DEPLOY-REF-MISSING` 条目（变量名 + 编排文件 + 行号）→ 确认非注释/非默认值 → 登记 catalog → `generate-env-examples --write` → 或加**显式白名单常量 + 逐条理由** → 复跑

> ⚠️ **§7.13 口径状态标注（重要）**：
> 本节按 **R341 文档 §7.8 已对外承诺的口径**成文（任务书允许）。
> **同批并行的 R342-A 正在实现该功能**（`collectDeploymentEnvRefs` 落地 + 门禁接线 + 单测补齐），
> 落地后**需按实现实测校准**本节。
>
> 2026-12-28 本路实测现状（写入 §7.13 正文）：
> `node scripts/check-env-example.mjs` → **exit 0**，但输出仍是**旧的单一口径**
> 「ℹ .env.example 中有 **22** 个变量当前未被源码直接引用（保留项）」，
> **尚未**出现「其中 M 个被部署编排消费」的分开统计，也**尚未**出现 `ENV-DEPLOY-REF-MISSING` 错误码
> ⇒ 该守卫**代码层面尚未落地**，§7.13 目前是**承诺口径**而非**实测口径**。

---

## 4. 验收命令输出（全部实跑）

### 4.1 `node scripts/gen-docs-index.mjs --write` → `--check`

```
$ node scripts/gen-docs-index.mjs --write
✓ 已更新 docs/INDEX.md（1225 个文件）
WRITE_EXIT=0

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
CHECK_EXIT=0
```

### 4.2 `node scripts/run-quality-gates.mjs --list` → 真实门禁计数

```
$ node scripts/run-quality-gates.mjs --list
门禁清单：
  type-check               需 --all    类型检查（tsc --noEmit）
                           └─ 跳过原因：全量 tsc 在本机 7.8GiB 内存下有 OOM 风险（R267-D 已证），默认跳过；请带 NODE_OPTIONS=--max-old-space-size=8192 手工跑
  circular-deps            默认         循环依赖（madge --circular）
  lint                     默认         lint（eslint src，errors=0 / warnings≤6）
  unit-tests               需 --all    单元测试全量（vitest run）
                           └─ 跳过原因：全量 vitest 需大内存（本机 7.8GiB 存在 OOM 风险），默认跳过；请分片 npx vitest run <dir> 手工跑
  bundle-size              需 --all    bundle size（三档阈值）
                           └─ 跳过原因：需要先 npm run build 产出 .next/build-manifest.json，缺产物会「Chunks exist but no eager chunks were collected」假红；默认跳过
  zero-direct-test         需 --all    零直测选点（v3 口径）
                           └─ 跳过原因：仓库内无自动化脚本（v3 口径需人工/一次性扫描），默认跳过；按 §6.1 规则现场重扫
  env-example-consistency  默认         环境变量示例一致性（check-env-example）
  env-examples-generated   默认         环境变量示例生成物同步（generate-env-examples --check）
  env-doc-table            默认         环境变量总表同步（gen-env-doc-table --check）
  openapi-paths-generator  默认         OpenAPI 路径生成器自洽（generate-openapi-paths --check）
  openapi-lint             默认         OpenAPI 规范 lint（openapi-lint --strict）
  openapi-sync             默认         OpenAPI 契约同步（openapi-sync --strict）
  ci-gate-registry         默认         CI 门禁注册表零漂移（gate-registry-check）
  docs-index               默认         文档索引一致性（gen-docs-index --check）
  api-test-coverage        默认         API 路由契约测试覆盖（audit-api-test-coverage --check）
  script-units-node        默认         脚本单测层 · node:test 子集（磁盘实测分层）
  script-units-vitest      默认         脚本单测层 · Vitest 子集（vitest run）
  numeric-parse-guard      默认         裸数值解析守卫（check-numeric-parse --json）
                           └─ 失败语义：退出码 1 = 扫描 src/app/api/**/route.ts 与 src/lib/**/route*.ts 命中未豁免的裸 parseInt/parseFloat（未走 pagination.ts helper）→ 门禁红；退出码 2 = 参数错误/根目录不存在 → 门禁红；退出码 0 = 无未豁免命中（白名单命中不计失败）
  i18n-keys-audit          默认         i18n key 静态审计（check-i18n-keys）
                           └─ 失败语义：退出码非 0 = 相对 .github/i18n-missing-baseline.json 基线**新增**了缺失 i18n key（基线内的历史缺失不算失败）→ 门禁红；退出码 0 = 无新增缺失
  image-loading-guard      默认         next/image 加载属性守卫（check-image-loading）
                           └─ 失败语义：退出码 1 = 检查点文件里的 <Image> 标签缺 alt / width+height / loading="lazy" / decoding="async" / sizes → 门禁红；退出码 0 = checked>0 且 failures=0
  pwa-validation           默认         PWA 资产校验（validate-pwa）
                           └─ 失败语义：退出码 1 = manifest / service worker / icons / offline 页 / PWA 组件 / meta 标签任一必需检查项缺失 → 门禁红；退出码 0 = 全部必需项通过
```

**计数：21 条清单项、其中 17 条「默认」。** 与文档写死的「21 道 / 默认 17 道」**完全一致**。

### 4.3 `node scripts/ci/gate-registry-check.cjs` → exit 0

```
$ node scripts/ci/gate-registry-check.cjs
=== CI Gate Registry Check ===
Total continue-on-error lines found: 36
=== Summary ===
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0
✅ All continue-on-error occurrences are properly registered.
EXIT=0
```

### 4.4 补充实测（§7.9–§7.12 四道新门禁单跑）

```
$ node scripts/run-quality-gates.mjs --only numeric-parse-guard,i18n-keys-audit,image-loading-guard,pwa-validation
门禁 id                    状态    耗时        标题
numeric-parse-guard      PASS  507ms     裸数值解析守卫（check-numeric-parse --json）
i18n-keys-audit          PASS  334ms     i18n key 静态审计（check-i18n-keys）
image-loading-guard      PASS  158ms     next/image 加载属性守卫（check-image-loading）
pwa-validation           PASS  168ms     PWA 资产校验（validate-pwa）

汇总：共 4 道，通过 4，失败 0，跳过 0
EXIT=0
```

各门禁逐条实跑的关键输出（写入 §7.9–§7.12 正文）：

```
$ node scripts/check-numeric-parse.mjs --json
{ "ok": true, "exitCode": 0, "scannedFiles": 141, "violations": [],
  "exempt": [ github/commits/route.ts, github/issues/route.ts, health/route.ts ] }   # 3 条

$ node scripts/check-i18n-keys.mjs
扫到 232 处 t('…') 字面量调用，en.json 里缺失 39 处
基线里有 108 条已经不再缺失（可以 --update 缩基线）：
没有新增缺失 key。                                                         EXIT=0

$ node scripts/check-image-loading.mjs
OK   src/components/rating/ReviewItem.tsx: <Image …>
…（10 行 OK）
checked=10 failures=0                                                     EXIT=0

$ node scripts/validate-pwa.js
MANIFEST 4/4 · SERVICEWORKER 4/4 · ICONS 5/5 · OFFLINE 1/1 · COMPONENTS 2/2 · METATAGS 3/3
TOTAL: 19/19 checks passed
🎉 All PWA validation checks passed!                                     EXIT=0
```

### 4.5 一览表行数自检

```
$ awk '/^## 一览表/,/^> ⚠️ \*\*第 14 行/' docs/QUALITY-GATES.md | grep -cE '^\| [0-9]+ \|'
21
```

---

## 5. 铁律与约束核对

| 约束 | 结果 |
| ---- | ---- |
| 只改 `docs/QUALITY-GATES.md` + `docs/INDEX.md` + 自己的报告 | ✅ `git diff --stat` 仅 2 个 docs 文件 + 本报告新增 |
| 禁止 `git commit` / `git add` / `git reset` / `git clean` / `checkout` | ✅ 全程未执行任何写操作 git 命令 |
| 不改 `scripts/**`（只读） | ✅ 只读引用（`--list` / `--only` 调用） |
| 不改 `docs/api/openapi.yaml` / `CHANGELOG.md` / `README.md` | ✅ 未触碰 |
| 零新增依赖 | ✅ 未改 `package.json` / lockfile，纯文档改动 |
| 不编造实测数字 | ✅ §7.9–§7.13 / §8 的全部数字均来自本轮实跑输出或 R341-C 报告 |
| 不手工编辑生成产物（`.env.example` 等） | ✅ 未触碰（工作区里 `.env.example` 的 modified 状态是**其他 worker 的在制品**，本路未动） |
| 保留并行 worker 的在制品 | ✅ 工作区 26 modified + 65 untracked 一律保留、未清理 |

---

## 6. 遗留问题 / 需上游处理

1. **§7.13 尚未有实测口径** —— R342-A 实现 `collectDeploymentEnvRefs` 并接线后，
   §7.13 的「分开统计输出形态」「扫描范围细节」「注释排除规则」需**按实现实测校准**。
   当前 §7.13 已在正文顶部用 ⚠️ 标注「按 R341 §7.8 承诺口径成文，待 R342-A 实现实测校准」，
   并写明 2026-12-28 实测现状（`check-env-example` exit 0、输出仍是旧的单一口径、尚无 `ENV-DEPLOY-REF-MISSING` 码）。
2. **`script-units-node` 门禁当前为红**（R342-A 收口前的已知状态）：
   `scripts/env-scan.test.mjs` 依赖尚未实现的 `collectDeploymentEnvRefs` 导出 → 模块加载即 SyntaxError。
   本路为纯文档路，未触碰 `scripts/**`，该红灯由 R342-A 负责转绿。
3. **本轮未跑全量 `node scripts/run-quality-gates.mjs`**（约 9 分钟，且按铁律 #11 不宜反复全量跑）：
   验收改用 `--list`（取计数）+ `--only <4 道新门禁>`（取实测）+ `gate-registry-check` + `gen-docs-index --check`。
   主管收口时建议在全量跑完后再回看 §7.9–§7.12 的期望结果是否仍成立。
4. **`docs/INDEX.md` 的统计数（1225 篇）会随其它 worker 的报告继续增长** —— 若收口前有新增报告，
   需**再跑一次** `node scripts/gen-docs-index.mjs --write`（本路无权改他人报告，故不在本轮预写）。
5. **`§7.11` 的检查点清单是硬编码的 10 个文件** —— 新增图片场景需把文件加进
   `scripts/check-image-loading.mjs` 的 `FILES`（属 `scripts/**` 范围，需另开任务书），本路只做文档口径提示。

---

## 7. 变更文件清单

| 文件 | 变更 |
| ---- | ---- |
| `docs/QUALITY-GATES.md` | 计数 15 → **21**（默认 17）；一览表 15 → **21 行**（原 1–15 不变 + 新增 16–21）；新增 **§7.9 / §7.10 / §7.11 / §7.12 / §7.13**；§8 新增「一览表 ↔ 执行器 id 对照」表 + `failSemantics` 字段 + 2 条关键口径；参数表 13/17 → **17/21**；收口复核清单同步 + 新增 5 个复跑项 |
| `docs/INDEX.md` | 由 `gen-docs-index.mjs --write` **生成式**同步（统计 1213 → **1225**、`reports/` 578 → **590**、生成日期 2026-12-28）；`--check` exit 0 |
| `docs/reports/2026-12-28-R342-C-quality-gates-doc-alignment.md` | 本报告（新增） |

**未改动**：`scripts/**`（全部只读）、`docs/api/openapi.yaml`、`CHANGELOG.md`、`README.md`、
`package.json`、lockfile、`.env.example` / `.env.production.example`。
