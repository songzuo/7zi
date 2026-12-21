# R303-C ｜ 工具执行器路径校验加固

- **任务书**：`DEV_TASKS_20261221_1013_R303.md` → 任务清单 → R303-C
- **执行者**：R303-C 子代理
- **可写范围**：`src/lib/tools/**`（+ 本报告）
- **基线 HEAD**：`ca140d5a5c`
- **完成时间**：2026-12-21 10:41 (Asia/Shanghai)
- **未执行**：`git add` / `git commit`（按通用约束第 8 条留给主管统一提交）

---

## 1. 改了哪些文件

| 文件 | 状态 | 说明 |
| --- | --- | --- |
| `src/lib/tools/executor.ts` | 修改 | 4 项修复（详见第 2 节） |
| `src/lib/tools/__tests__/R303-C-path-security.test.ts` | **新增** | 39 例新测试 |
| `src/lib/tools/README.md` | 修改 | 文档同步（安全语义 / 架构图 / 测试计数 / 返回值说明） |

未触碰 `src/lib/tools/**` 之外的任何生产代码。未删除任何既有测试文件，未放宽任何既有断言。

---

## 2. 修复明细

### 2.1 前缀校验绕过（任务书第 1 条）

**旧代码**（`executor.ts` `PathSecurity.validatePath`）：

```ts
const isAllowed = this.ALLOWED_BASE_DIRS.some(baseDir => {
  const resolved = path.resolve(baseDir, normalized)
  return resolved.startsWith(baseDir)   // ← 只比字符串前缀
})
```

复现（基线实测）：`baseDir='/tmp'`、入参 `/tmpfoo/x.txt` → `resolved='/tmpfoo/x.txt'`，
`startsWith('/tmp') === true` → **放行**。即 `/tmp` 的同前缀兄弟目录 `/tmpfoo` 可被读写。

**新代码**：

```ts
const isAllowed = this.ALLOWED_BASE_DIRS.some(baseDir => {
  const base = path.resolve(baseDir)
  const resolved = path.resolve(base, normalized)
  const baseWithSep = base.endsWith(path.sep) ? base : base + path.sep
  return resolved === base || resolved.startsWith(baseWithSep)  // ← 判定「在 baseDir 之内」
})
```

`base` 先 `path.resolve` 归一（避免 `cwd()` 尾部斜杠差异），再按 `base + sep` 做前缀，
并显式允许 `resolved === base`（baseDir 自身）。

### 2.2 非字符串入参崩溃（第 2 条）

`path.normalize(undefined)` 会抛 `The "path" argument must be of type string. Received undefined`。
旧签名 `validatePath(filePath: string)` 只是**类型层面**声明，运行时 `args.path` 完全可能是 `undefined`。

**新代码**：

- `PathSecurity.validatePath(filePath: unknown)`：入口先 `typeof filePath !== 'string'` 检查 →
  返回 `{ valid: false, error: 'Path must be a string, received undefined|null|number|object' }`；
  `path.normalize` 也包在 try/catch 里。
- `FileTools.readFile(filePath: unknown, ...)` / `writeFile(filePath: unknown, content: unknown)` /
  `listFiles(dirPath: unknown)`：签名放宽为 `unknown`，非字符串经由 `validatePath` 得到
  结构化的 `{ content:[{type:'text',text:'Security error: ...'}], isError:true }`，**不抛异常**。
  内部在校验通过后用 `safePath`/`safeDir` 局部变量收窄类型。
- `writeFile` 额外校验 `content` 必须为 string，否则返回结构化错误且**不写文件**。
- `CommandTools.validateCommand(command: unknown)` / `executeCommand(command: unknown, ...)`：
  同样对非字符串返回 `{ valid:false, error }` / `isError:true` 结果。

### 2.3 `ToolExecutor.execute` 运行时参数校验（第 3 条）

旧代码 `args.path as string` 等是**无检查的强制断言**：`read_file` 传 `{ path: 123 }` →
`path.normalize(123)` 抛 TypeError → 整个工具调用崩溃，而非返回结构化 `{ isError: true }`。

**新代码**：

- `ToolExecutor.execute(name, args)` 签名改为 `args: Record<string, unknown> | undefined | null`，
  内部 `const safeArgs = args ?? {}`（`undefined`/`null` 不再崩）。
- 新增三个私有辅助：`invalidArgs(message)`、`requireString(args, key)`、`optionalNumber(args, key)`。
- 各分支在入口做类型校验，非法参数统一返回：

  ```ts
  { content: [{ type: 'text', text: 'Invalid arguments: `path` must be a string, received number' }], isError: true }
  ```

- 覆盖的校验点：
  - `read_file`：`path` 必填 string；`offset`/`limit` 可选 number（有限值）
  - `write_file`：`path` + `content` 必填 string
  - `list_files`：`path` 必填 string
  - `exec_command`：`command` 必填 string；`workdir` 可选 string；`timeout` 可选 number
  - `web_search`：`query` 必填 string；`count` 可选 number
  - `web_fetch`：`url` 必填 string；`extractMode` 必须是 `'markdown' | 'text'`
  - `browser_control`：无强校验（占位实现，行为不变）
  - `default`（未知工具）：行为不变，仍返回 `Unknown tool: <name>`

**行为微调说明**：`read_file` 原来用 `args.offset ? {...} : undefined` 判断（`offset: 0` 会被当成未传）。
改为「只要 offset/limit 之一出现就传 options」，`offset: 0` 现在会显式传入 —— 由于
`FileTools.readFile` 内部 `options?.offset ? Math.max(1, offset)-1 : 0`，`offset: 0` 与不传的结果**完全一致**（起始行 0），无行为差异。

### 2.4 `BLOCKED_PATTERNS` 语义（第 4 条）

`BLOCKED_PATTERNS` **未做任何修改**（含 `/\.\./` 会拦掉 `a..b.txt` 这类合法文件名、
`/~/` 匹配任意 `~` 字符、`/\.ssh\//i`、`/\.aws\//i` 等），语义**保持不变**，
仅用新测试把当前行为**锁定**下来，避免后续被无意改坏。

一个实现细节（写入测试注释）：`BLOCKED_PATTERNS` 匹配的是**原始入参字符串**而非规范化后的路径，
所以 `path.join(tmp, '..', 'x')` 不会命中 `/\.\./`（join 已把它规范化掉），而字面量
`${tmp}/../x.txt` 才会命中。测试按实际语义书写。

### 2.5 `ALLOWED_BASE_DIRS` 调整

```ts
private static readonly ALLOWED_BASE_DIRS = [process.cwd(), os.tmpdir(), '/tmp']
```

- 原本硬编码 `'/tmp'`；CI 环境真实临时目录未必是 `/tmp`，故加入 `os.tmpdir()`。
- 保留 `'/tmp'` 以维持既有 `executor.test.ts` 的 `/tmp/test-file.txt` 语义与历史行为。
- **注意**：修复 2.1 之后，`/tmp` 的兄弟目录 `/tmpfoo` 已被拒绝，而 `/tmp` **本身**仍放行 ——
  这是「在 baseDir 之内」判定的正确结果。

---

## 3. 新增测试

`src/lib/tools/__tests__/R303-C-path-security.test.ts` —— **39 例**（任务书要求 ≥18 例），
分 4 个 describe：

| 分组 | 例数 | 覆盖 |
| --- | --- | --- |
| `R303-C-1 · validatePath 前缀绕过加固` | 8 | baseDir 自身/一级/深层子路径放行；**同前缀兄弟目录**（`${tmp}foo`、`${cwd}-evil`）拒绝；无关绝对路径拒绝；cwd 内路径放行；相对路径放行 |
| `R303-C-2 · 非字符串入参不得抛异常` | 9 | `validatePath(undefined/null/number/object/array)`；`readFile/writeFile/listFiles` 非字符串 path；`writeFile` 非字符串 content 且不落盘 |
| `R303-C-3 · ToolExecutor.execute 参数运行时校验` | 14 | `read_file` 数字/缺失/null path、非法 offset/limit；`write_file` 缺 content、数字 path；`list_files` 数字 path；`exec_command` 数字 command、非法 timeout；`web_search` 缺 query；`web_fetch` 非法 extractMode；合法参数回归；未知工具回归 |
| `R303-C-4 · BLOCKED_PATTERNS 现状锁定` | 8 | `a..b.txt` 被拦、`~` 被拦、`/etc/passwd`、`.ssh/`、`.aws/`、`..` 穿越；含 `..` 的文件**确实写不出去**（现状锁定）；普通文件名正常读写（回归） |

测试全部使用 `os.tmpdir()` 取真实临时目录（`const TMP_ROOT = path.resolve(os.tmpdir())`），
**未硬编码 `/tmp` 字符串**（`${TMP_ROOT}foo` 形式的兄弟目录是用变量拼出来的）。

---

## 4. 基线对照

测试命令（均指定路径，未跑全量）：

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/lib/tools
```

| 阶段 | 测试文件 | 例数 | 绿 | 红 |
| --- | --- | --- | --- | --- |
| **改前（基线）** | `executor.test.ts` | 34 | 34 | 0 |
| **改前（基线）** | `R303-C-path-security.test.ts`（新测试跑在**旧实现**上） | 39 | 17 | **22** |
| **改后** | `executor.test.ts` | 34 | 34 | 0 |
| **改后** | `R303-C-path-security.test.ts` | 39 | 39 | 0 |
| **改后** | 目录合计 | **73** | **73** | **0** |

**基线阶段的取证方式**：先用 `git checkout -- src/lib/tools/executor.ts` 还原旧实现、把新测试文件
临时放回仓库，单独跑新测试文件 → 得到 **22 红 / 17 绿**；随后恢复新实现再跑 → **39 全绿**。
旧实现下失败的 22 例正是 4 类缺陷的复现：

- 前缀绕过：2 例红（`${tmp}foo/x.txt`、`${cwd}-evil/x.txt` 被旧实现放行）
- 非字符串入参：9 例红（旧实现抛 TypeError）
- execute 参数校验：11 例红（旧实现抛异常或返回非结构化结果）

**结论**：新测试确实在「缺陷修复前红、修复后绿」，不是恒真断言；
既有 `executor.test.ts` 34 例**改前改后全绿**，未出现回归。

### 其他校验

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| ESLint | `npx eslint src` | **0 error / 1 warning**（warning 来自 `src/components/NotificationCenter/NotificationCenter.tsx:91` 的 `markAllNotice`，属 R303-B 范围，非本次改动） |
| TypeScript（定向） | `tsc --noEmit -p`（include=`src/lib/tools/**/*.ts`，types=`vitest/globals,node`） | **0 错误**（exit 0） |
| TypeScript（全量） | 未跑 —— 通用约束禁止全量 `tsc -p tsconfig.test.json`（内存 7.8GiB / 4 核） | — |

---

## 5. 越界需求（需要主管裁决，本次未做）

1. **`src/lib/mcp/**` 未接入 `ToolExecutor`**：全仓检索确认，`ToolExecutor` / `PathSecurity` /
   `FileTools` 目前**没有任何生产调用方**（只有 `src/lib/tools/__tests__/` 引用）。
   `src/lib/mcp/streaming.ts` 里另有独立的 `StreamingToolExecutor`。
   → 本次加固只作用于 `src/lib/tools` 模块本身；
   **若希望 MCP 路由真正走这套校验，需要在 `src/lib/mcp/**` 接线（属其他范围，本次未动）**。

2. **`ALLOWED_BASE_DIRS` 仍是硬编码常量**，无法通过环境变量配置（README 里「Recommendations」
   一节原本就建议过这一点）。若要支持 `ALLOWED_DIRS` env → 属本次目录内可做，但属**新增功能**
   而非缺陷修复，本次未做，留给主管裁决。

3. **`BLOCKED_PATTERNS` 过宽**（`/\.\./` 误伤 `a..b.txt`、`/~/` 误伤含 `~` 的普通路径）：
   按任务书明确要求**保持语义不变**，仅锁定现状。若后续要收窄，需另开任务。

4. **硬编码 `'/tmp'` 保留在 `ALLOWED_BASE_DIRS`**：既有 `executor.test.ts` 的
   `'should allow paths in /tmp directory'` 依赖它，且属于既有行为。若要彻底移除 `/tmp`
   硬编码（只留 `os.tmpdir()`），需同步修改既有测试 —— 通用约束第 3 条禁止放宽既有断言，
   故本次选择保留。

---

## 6. 诚实性说明

- 所有结论均以**落盘文件 + 实际测试输出**为准；基线对照的红/绿数据是真实跑出来的，
  不是推断。
- 全量 `tsc --noEmit -p tsconfig.json` **未跑**（按通用约束第 5/6 条与内存约束主动跳过），
  只做了 `src/lib/tools` 目录的定向类型检查。
- 未遇到 API 限流或卡死；eslint 全量扫描耗时约 1~2 分钟，vitest 每次约 4~7 秒。
- 报告中未使用任何未经实测的数字。
