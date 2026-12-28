# OpenAPI 契约治理规范

> 适用范围：`docs/api/openapi.yaml`（OpenAPI 3 契约）及其**唯一生成源** `scripts/generate-openapi-paths.mjs`。
> 目的：把「YAML 能解析 ≠ 契约正确」这类结构损坏 / 元数据漂移问题，在 CI 里自动拦住，而不是靠人肉比对。
> 门禁工具：[`scripts/openapi-lint.mjs`](../scripts/openapi-lint.mjs)（R1–R7 语义 lint）。

---

## 1. 责任链：生成 → 校验 → 门禁 → 人工元数据

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ① 生成脚本（唯一事实源）                                                       │
│    scripts/generate-openapi-paths.mjs                                        │
│    · ENTRIES 表 = 人工维护的「路径 → source route.ts → 每方法契约」           │
│    · 自动发现：扫描 src/app/api/**/route.ts，产出无元数据的兜底条目            │
│    · 输出：docs/api/openapi.yaml（**产物，禁止手改**）                        │
└───────────────┬──────────────────────────────────────────────────────────────┘
                │ 生成
                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ ② 校验脚本（只读，双向）                                                      │
│    scripts/generate-openapi-paths.mjs --check → 生成器自检（4 项，见 2.4）      │
│    scripts/openapi-lint.mjs     → 语义 lint（R1–R7，见第 3 节）                │
│    scripts/openapi-sync.mjs     → OpenAPI ↔ 真实 route 文件双向对账（路径/方法）  │
│    scripts/gen-docs-index.mjs   → docs/INDEX.md 自动区块一致性（--check）        │
└───────────────┬──────────────────────────────────────────────────────────────┘
                │ 退出码
                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ ③ CI 门禁（.github/workflows/backend-ci.yml → job: openapi-lint）              │
│    node scripts/generate-openapi-paths.mjs --check # 生成器自检门禁（不写盘）    │
│    node scripts/openapi-lint.mjs --strict   # 语义门禁（warning 也算失败）      │
│    node scripts/openapi-sync.mjs --strict   # 路径/方法对账门禁                │
│    node scripts/gen-docs-index.mjs --check  # 文档索引门禁                    │
│    任一步非 0 → job 红 → 禁止合并                                            │
└───────────────┬──────────────────────────────────────────────────────────────┘
                │ 失败定位
                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ ④ 人工条目元数据（ENTRIES 表）                                                 │
│    修 ①的 ENTRIES 表 → 重跑 ① → 再跑 ②③ → 绿                                │
│    永远不要直接编辑 docs/api/openapi.yaml                                      │
└──────────────────────────────────────────────────────────────────────────────┘
```

**铁律**：`docs/api/openapi.yaml` 是**生成产物**。任何对契约的修改都必须回到
`scripts/generate-openapi-paths.mjs` 的 `ENTRIES` 表（或自动发现逻辑）里做，然后重新生成。
手改 yaml 会在下一次生成时被覆盖，并且在 CI 的 `openapi-lint` / `openapi-sync` 门禁里暴露。

---

## 2. 工具用法

### 2.1 `scripts/openapi-lint.mjs`（R1–R7 语义 lint，只读）

```bash
# 人类可读报告（默认文件：docs/api/openapi.yaml）；有 error 违规 → exit 1
node scripts/openapi-lint.mjs

# 指定文件（相对 --root 或仓库根）
node scripts/openapi-lint.mjs docs/api/openapi.yaml

# 结构化 JSON：含 stats / summary（R1–R7 逐条判定）/ rules / violations / ok
node scripts/openapi-lint.mjs --json

# 严格模式：warning 也升级为失败（CI 用）
node scripts/openapi-lint.mjs --strict

# 以其它目录为仓库根（x-source 相对路径的解析基准），测试 fixture 用
node scripts/openapi-lint.mjs --root /tmp/fixture /tmp/fixture/docs/api/openapi.yaml
```

退出码：

| 退出码 | 含义 |
| --- | --- |
| 0 | 无 error 违规（`--strict` 下亦无 warning） |
| 1 | 存在违规（error；`--strict` 下 warning 也算） |
| 2 | 用法错误 / 目标文件不存在 |

### 2.2 `scripts/openapi-sync.mjs`（OpenAPI ↔ 真实路由双向对账）

```bash
node scripts/openapi-sync.mjs            # 打印差异报告
node scripts/openapi-sync.mjs --strict   # 有差异 → exit 1（CI 用）
node scripts/openapi-sync.mjs --json     # 结构化输出
```

### 2.3 `scripts/gen-docs-index.mjs`（文档索引自动区块）

```bash
node scripts/gen-docs-index.mjs --write   # 写回 docs/INDEX.md 自动区块
node scripts/gen-docs-index.mjs --check   # CI 校验：区块与磁盘现状不一致 → exit 1
```

### 2.4 `scripts/generate-openapi-paths.mjs`（生成 + `--check` 严格模式）

生成器默认行为是**写盘**（重写 `docs/api/openapi.yaml` 的 `paths:` 段）。
`--check`（`--strict` 为同义别名）切换到**严格模式**：只校验、**绝不写盘**，
用于 CI 门禁 —— 校验前后 `docs/api/openapi.yaml` 的内容哈希必须完全一致。

```bash
# 默认：重新生成并写盘（人工改完 ENTRIES 表后跑）
node scripts/generate-openapi-paths.mjs

# 严格模式：只校验不写盘（CI 用）
node scripts/generate-openapi-paths.mjs --check
# 同义别名
node scripts/generate-openapi-paths.mjs --strict

# 只打印将要写入的内容，不落盘（调试用）
node scripts/generate-openapi-paths.mjs --dry-run
```

#### 4 条校验项

| # | 校验项 | 判定口径 | 典型失败原因 |
| --- | --- | --- | --- |
| **C1** | 人工条目路径 ↔ source 文件 ↔ `toOpenApiPath()` 基准输出三者一致 | ENTRIES 里写的 `path` 必须等于其 `source` 文件按 `toOpenApiPath()` 推导出的路径 | 目录改名（如 `[itemId]` → `[id]`）后 ENTRIES 里的路径没跟 |
| **C2** | **无人工条目被丢弃** | 生成器在路径匹配不上、source 文件也不存在时会丢弃该条目；`discardedEntries` 非空即违规 | ENTRIES 指向的 route 文件被删/移走 |
| **C3** | 路径占位符与 `parameters[in=path]` 一一对应 | 路径里的 `{xxx}` 必须有同名 `in: path` 参数；反向多出来的 `in: path` 参数同样违规 | 参数名与目录名不同步 |
| **C4** | 无 `tags: [Misc]` 兜底 operation | 每个 operation 必须有真实业务 tag | 该路由没有 ENTRIES 人工条目（只有自动发现的兜底模板） |

任一违规 → 打印**可定位清单**（路径 / operation / 原因）→ **exit 1**；
4 项全通过 → 打印通过清单 → **exit 0**。

#### 退出码

| 退出码 | 含义 |
| --- | --- |
| 0 | 4 条校验项全部通过，且**未写盘**（yaml 哈希不变） |
| 1 | 存在校验违规（打印可定位清单） |
| 2 | 用法错误 / 目标文件不存在 |

#### 与其它门禁的分工边界

| 工具 | 管什么 | 不管什么 |
| --- | --- | --- |
| `generate-openapi-paths.mjs --check` | **生成器自身 + 人工条目**：ENTRIES 与真实 route 目录是否对得上、有没有条目被悄悄丢弃、生成产物本身是否自洽 | 不判断契约与运行时路由是否一致，不判断文档语义 |
| `openapi-sync.mjs --strict` | **与真实路由对账**：yaml 里的路径 / 方法与 `src/app/api/**/route.ts` 的双向差异 | 不检查 ENTRIES 元数据质量 |
| `openapi-lint.mjs --strict` | **文档语义**：R1–R7（Response Object 合法性、路径重复、operationId 唯一、x-source 存在、路径参数一致、tags/summary 非兜底、`$ref` 目标存在） | 不重生成、不对账路由 |

一句话：**生成器管「我这份契约是怎么来的、有没有丢东西」，sync 管「它和真实路由对不对得上」，lint 管「这份契约本身语义合不合法」。**

---

## 3. R1–R7 规则含义与实现位置

规则表定义在 `scripts/openapi-lint.mjs` 的 `RULES` 常量中，实现分布在
`lintDocument()` / `isResponseObjectValid()` / `scanDuplicatePathKeys()` / `extractPathParams()` / `collectRefs()` + `resolvePointer()`。

| 规则 | 含义 | 判定口径 | 严重级别 | 实现位置 |
| --- | --- | --- | --- | --- |
| **R1** | `responses.<code>` 必须是合法 Response Object | 顶层是 `$ref` ✅；否则必须有非空 `description`；出现 `{ "<code>": {...} }` 嵌套 ❌ | error | `isResponseObjectValid()`；`lintDocument()` R1 段 |
| **R2** | `paths` 下同一路径不得重复定义 | 文本级扫描 `paths:` 段的顶层 key 重复；js-yaml 抛 `duplicated mapping key` 时同样归入 R2 | error | `scanDuplicatePathKeys()`；`run()` 的 YAML 解析失败分支 |
| **R3** | `operationId` 全局唯一 | 缺失/空串 → warning；重复出现 → error | warning / error | `lintDocument()` R3 段（`operationIds` Map） |
| **R4** | `x-source` 指向的 route 文件必须真实存在 | 以 `--root`（默认仓库根）为基准解析相对路径，`existsSync` 判定 | warning | `lintDocument()` R4 段 |
| **R5** | 路径参数与 `parameters[in=path]` 一一对应 | `{xxx}` 必须有同名 `in: path` 参数；反向多出来的 `in: path` 参数同样报错 | error | `extractPathParams()`；`lintDocument()` R5 段 |
| **R6** | 每个 operation 必须有 `tags` 与 `summary` | `tags` 非空且不得为自动兜底的 `Misc`；`summary` 非空字符串 | error | `lintDocument()` R6 段 |
| **R7** | `paths` 子树中出现的所有 `$ref` 目标必须在 `components` 中真实存在 | 用 `collectRefs()` 收集 `paths` 下全部 `$ref`（连带出现位置 `where`），再用 `resolvePointer(doc, ref)` 解析；`ok:false` → error，消息含 `$ref` 字符串 + 所在路径 | error | `collectRefs()` / `resolvePointer()`；`lintDocument()` R7 段 |

> **为什么 R6 要禁 `Misc`**：`Misc` 是自动发现兜底 tag 的默认值，出现即意味着该路由**没有人工条目元数据**，
> 属于契约降级（客户端拿不到业务语义）。

> **为什么 R4 只是 warning**：路由文件被重命名/移动时，OpenAPI 契约本身仍可用；
> 严格模式（CI）下 warning 依然会让 job 变红，等价于硬门禁。

### 3.1 R7 详解：`$ref` 目标存在性

| 项 | 说明 |
| --- | --- |
| **含义** | `paths` 下任何一处 `$ref`（`#/components/responses/X`、`#/components/schemas/X` 等）所指向的节点必须在 `components` 里**真实存在** |
| **判定口径** | 只判 `paths` 子树；`components` 内部互相引用（如 `responses.X` 引用 `schemas.Y`）**不在** R7 判定范围。违规消息必须带 `$ref` 字符串 + 所在 `where` 路径，便于直接定位到 yaml 行 |
| **常见触发原因** | 人工**删掉了 `components.responses.X` 的定义，却仍有 `paths` 里的 operation 引用它**（`docs/api/openapi.yaml` 的 `components:` 段是人工维护的 head 段，不受生成器覆盖）；其次是手写新 `$ref` 时拼错名字；再次是 `$ref` 指向了 `#/components/schemas/...` 但该 schema 尚未定义 |
| **修复动作** | ① 若缺失的响应是通用响应（`NotFound` / `Unauthorized` 等）→ 在 `docs/api/openapi.yaml` 的 `components.responses` 段补回定义；② 若引用来自人工条目 → 改 `scripts/generate-openapi-paths.mjs` 的 `ENTRIES` 表里该条目的 `responses`，让它指向真实存在的组件（或改用内联 Response Object）；③ 重新 `node scripts/generate-openapi-paths.mjs` 生成 → 再跑门禁。**绝不手改 `paths` 段**（那是生成产物），也**不靠删 `paths` 里的引用来绕过**（那会让契约缺语义） |

---

## 4. 人工条目的新增 / 修改标准动作

### 4.1 新增一条人工条目

1. 打开 `scripts/generate-openapi-paths.mjs`，定位 `const ENTRIES = [` 表。
2. 在对应业务分组的注释段下追加一条：

   ```js
   P('/v2/example/items/{itemId}', 'src/app/api/v2/example/items/[itemId]/route.ts', {
     get: {
       tags: ['Example'],
       summary: '查询单个条目',
       operationId: 'getV2ExampleItem',
       public: false,
       status: 'verified',
       responses: {
         200: { description: '成功', content: { 'application/json': { schema: { type: 'object' } } } },
         404: R.notFound,
       },
     },
   })
   ```

3. **路径参数名必须与真实 route 目录名一致**（`[itemId]` → `{itemId}`）；
   否则生成器会「丢弃无对应 route 文件的路径」，丢失方法语义并退化为 `Misc` tag（R5/R6 会报错）。
4. 重新生成：

   ```bash
   node scripts/generate-openapi-paths.mjs
   ```

5. 四道门禁全绿：

   ```bash
   node scripts/generate-openapi-paths.mjs --check   # 生成器自检（不写盘）
   node scripts/openapi-lint.mjs --strict
   node scripts/openapi-sync.mjs --strict
   node scripts/gen-docs-index.mjs --check
   ```

### 4.2 修改既有条目

- 只改 `ENTRIES` 表里对应的那一条 → 重新生成 → 跑门禁。**不要**直接编辑 `docs/api/openapi.yaml`。
- 改 `source`（route 文件路径）后必须确认文件真实存在，否则 R4 报警。
- 改路径模板参数名时，路径与 `parameters[in=path]` 必须同步改名，否则 R5 报错。
- 删条目 = 从 `ENTRIES` 表删除该行（生成器会重新自动发现它，但**失去**人工元数据 → tags 退化为 `Misc` → R6 报错）。

### 4.3 绝对禁止

- ❌ 手改 `docs/api/openapi.yaml`（生成产物，会被覆盖；CI 门禁也会暴露不一致）。
- ❌ 在 yaml 里加生成器不认识的自定义段落绕过 lint。
- ❌ 用 `continue-on-error` 绕过 CI 门禁（会被 `scripts/ci/gate-registry-check.cjs` 判定为漂移）。
- ❌ 为了消 R7 而删掉 `paths` 里的 `$ref` 引用 —— 应补回 `components` 定义或改 ENTRIES 表（见 3.1）。

---

## 5. 常见故障与排查命令

| 现象 | 根因 | 处理 |
| --- | --- | --- |
| R1：出现 `{ "<code>": {...} }` 嵌套 | 生成器把 `{ 401: R.badRequest }` 这类**字典**直接塞进 `responses` | 修 `ENTRIES` / 生成器里的响应构造，让 `responses.<code>` 顶层就是 Response Object |
| R2：YAML 解析直接失败，提示 `duplicated mapping key` | `paths` 下同一路径被定义两次 | 清理重复路径定义（多半是 ENTRIES 与自动发现撞了同一条） |
| R3：`operationId` 重复 | 两个 operation 复制粘贴了同一个 id | 为每个 operation 改成语义唯一的 id（如 `getV2ExampleItem`） |
| R4：`x-source` 指向的文件不存在 | route 文件被重命名/移动，但 ENTRIES 没跟 | 同步 ENTRIES 的 `source` 字段；确认真实路径 |
| R5：路径参数缺 `parameters[in=path]`（或反向多余） | 路径模板参数名与 route 目录名不一致 | 统一命名：目录 `[itemId]` → 路径 `{itemId}` → 参数 `name: itemId, in: path` |
| R6：tags 退化为 `Misc` / summary 为空 | 该路由没有人工条目（未被 ENTRIES 收录） | 在 ENTRIES 表补一条带 `tags` + `summary` 的条目 |
| R7：`$ref` 目标不存在（如 `#/components/responses/NotFound`） | 人工删了 `components.responses.X` 定义，却仍被 `paths` 引用；或引用名拼错 | 补回 `components.responses.X` 定义，或改 ENTRIES 里该条目的 `responses` 指向真实组件；**不手改 yaml 的 paths 段** |
| `generate-openapi-paths.mjs --check` 失败：**丢弃条目** | ENTRIES 指向的 route 文件被删/移走，路径与 source 都匹配不上（C2） | 按清单里的 `path` / `source` 找回或改名 route 文件；确属虚构端点则从 ENTRIES 表删掉该行 |
| `generate-openapi-paths.mjs --check` 失败：**路径不一致** | 目录改名（`[itemId]` → `[id]`）后 ENTRIES 里的路径没跟（C1） | 把 ENTRIES 的 path 改成 `toOpenApiPath(source)` 的输出（通常即目录名映射结果） |
| `generate-openapi-paths.mjs --check` 失败：**参数不匹配** | 路径占位符与 `parameters[in=path]` 名字不同步（C3） | 统一命名：目录 `[itemId]` → 路径 `{itemId}` → 参数 `name: itemId, in: path` |
| `generate-openapi-paths.mjs --check` 失败：**Misc 兜底** | 该路由没有人工条目元数据（C4，与 R6 同源） | 在 ENTRIES 表补一条带 `tags` + `summary` 的条目 |
| `openapi-sync --strict` 报路径/方法差异 | yaml 与真实 route 目录结构漂移 | 先重新生成 yaml，再看是缺 route 文件还是 ENTRIES 写错路径 |

排查命令速查：

```bash
# 1) 语义 lint（先看人类可读报告定位）
node scripts/openapi-lint.mjs

# 2) 机器可读：筛出某条规则的违规明细
node scripts/openapi-lint.mjs --json | node -e \
  "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(JSON.stringify(j.violations.filter(v=>v.rule==='R5'),null,2))})"

# 3) 路径 / 方法双向对账
node scripts/openapi-sync.mjs --strict

# 4) 文档索引自动区块一致性（新增 docs 文件后需 --write）
node scripts/gen-docs-index.mjs --check

# 5) 门禁注册表零漂移（确认没偷偷引入 continue-on-error）
node scripts/ci/gate-registry-check.cjs

# 6) 定位生成器里的具体条目
grep -n "'/v2/example/items" scripts/generate-openapi-paths.mjs

# 7) 确认 yaml 是生成产物、无手改残留（注释段应恒为 1 段）
grep -c "本段由 scripts/generate-openapi-paths.mjs" docs/api/openapi.yaml

# 8) 生成器严格模式自检（只校验不写盘；失败时打印可定位清单）
node scripts/generate-openapi-paths.mjs --check

# 9) R7 违规明细（筛出 $ref 目标不存在的具体引用与位置）
node scripts/openapi-lint.mjs --json | node -e \
  "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(JSON.stringify(j.violations.filter(v=>v.rule==='R7'),null,2))})"

# 10) 核对某个 $ref 目标在 components 里到底存不存在
node -e "const y=require('js-yaml'),fs=require('fs');const d=y.load(fs.readFileSync('docs/api/openapi.yaml','utf8'));console.log(Object.keys(d.components?.responses||{}))"
```

---

## 6. 自测

```bash
node --test scripts/openapi-lint.test.mjs scripts/generate-openapi-paths.test.mjs
```

两个测试文件均基于 `fs.mkdtempSync` 临时目录 fixture，**不依赖真实 `docs/api/openapi.yaml`**：

| 测试文件 | 覆盖范围 |
| --- | --- |
| `scripts/openapi-lint.test.mjs` | R1–R7 每条规则的「命中」与「不命中」（含 R7 的 `$ref` 目标缺失 fixture），以及 CLI 退出码（0/1/2）语义 |
| `scripts/generate-openapi-paths.test.mjs` | 生成器 `--check` 严格模式的 4 条校验项（路径不一致 / 丢弃条目 / 参数不匹配 / Misc 兜底）、退出码 0/1，以及「校验前后 yaml 哈希一致（不写盘）」 |

补充：契约链其它门禁的自测

```bash
node --test scripts/openapi-sync.test.mjs scripts/gen-docs-index.test.mjs
node scripts/ci/gate-registry-check.cjs   # 门禁注册表零漂移
```
