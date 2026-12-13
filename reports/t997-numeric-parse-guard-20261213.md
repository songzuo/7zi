# T997 — 全仓裸数值解析守卫脚本（只读扫描器）

- 任务单：`docs/dev-task-20261213-R205-T996-999.md` § T997
- 日期：2026-12-13
- 结论：新增只读守卫脚本 + 16 例单测；实跑当前工作区 **扫描 132 个路由文件，无未豁免命中（退出码 0）**，仅 3 处白名单豁免命中（health 的 env 解析、github 两处上游响应头解析，均已逐项写明理由）。
- 纪律：动手前对 3 个目标路径执行 `git status --porcelain`，**全部干净**（无重叠）；仅新增 3 个文件（脚本 + 测试 + 本报告），未改任何既有文件；未执行 git commit/push/stash；未读 `.env.*` 明文；未挂 CI 配置。

## 1. 新增文件清单

| 文件 | 说明 |
| --- | --- |
| `scripts/check-numeric-parse.mjs`（357 行） | 只读扫描器（无副作用），导出纯函数（`scanContent` / `stripLine` / `collectRouteFiles` / `runCheck` / `parseArgs` / `formatHuman` / `formatJson` + 常量 `ALLOWLIST` / `AUTO_EXEMPT_FILES`），可被单测直接 import。 |
| `scripts/check-numeric-parse.test.mjs`（262 行） | 16 例测试，`node --test` 风格照 `scripts/env-scan-catalog.test.mjs`（仅 node:test + node:assert/strict + 临时 fixture + 子进程跑 CLI）。 |
| `reports/t997-numeric-parse-guard-20261213.md` | 本报告。 |

## 2. 脚本用法

```
node scripts/check-numeric-parse.mjs [--json|--check] [--root <dir>]
```

| 参数 | 含义 |
| --- | --- |
| （默认） | 人类可读输出：按文件分组列 `file:line:col kind( … excerpt`，尾部列豁免命中及理由 |
| `--json` | JSON 输出 `{ ok, exitCode, root, scannedFiles, violations[], exempt[] }` |
| `--check` | `--json` 的别名（任务单要求），供 CI 卡口直接以退出码判定 |
| `--root <dir>` / `--root=<dir>` | 仓库根目录（默认当前工作目录），单测 fixture 用 |

退出码：无未豁免命中 **0**；有未豁免命中 **1**；参数错误/根目录不存在 **2**。

扫描范围：`src/app/api/**/route.ts` 与 `src/lib/**/route*.ts`，排除 `__tests__`、`*.test.*`、`*.spec.*`、`node_modules` 等目录。检测 `parseInt(` / `parseFloat(`（含 `Number.parseInt(` / `Number.parseFloat(` 形式，词边界过滤 `parseBoundedIntParam` / `parseIntParamStrict` 等 helper 名）。

豁免分三层（优先级由高到低）：

1. **`pagination.ts` 本体**：实现文件在 `src/lib/api/` 且文件名不匹配 `route*.ts`，天然不在扫描范围内；另以 `paginationLib` 常量兜底（若将来被纳入扫描，整文件豁免）。单测以 `overrides.paginationLib` 定向验证该分支。
2. **T988/T993 已处理文件自动豁免**（常量 `AUTO_EXEMPT_FILES`，11 文件）：T988 的 8 文件（`analytics/metrics`、`feedback`、`ratings`、`tasks`、`export/jobs`、`vitals`、`rate-limit`、`web-vitals`）+ T993 的 3 文件（`export/sync`、`import/preview`、`multimodal/image`）。这些文件仍被扫描，命中只记入 `exempt` 不计退出码（防迁移回退时可从豁免清单看出）。
3. **ALLOWLIST 逐项锚点豁免**：每项含 `file` + `anchor`（行内容字面量）+ `reason`（具体理由）。

## 3. 误报排除与局限（简单词法过滤，非完整 AST）

`stripLine` 逐行剥离后做正则扫描：行内 `//` 注释、块注释（跨行状态跟踪）、§ 单/双引号字符串字面量整体置空、模板字符串字面量部分置空但 **`${…}` 插值内代码保留**（否则 github 两处 `${new Date(parseInt(…))}` 会漏报——开发中确实出现过首版漏报，已修复并补回归测试）。

局限：

- 正则字面量内含 `//` 或 `/*` 时可能误判（全仓 route 文件未见此类用法）。
- 模板插值嵌套按花括号深度计数，极深嵌套/插值内再嵌模板字符串可能误判（倾向假阳性，不漏报真实调用）。
- 仅识别字面量调用 `parseInt(` / `parseFloat(`，动态别名（`const p = parseInt; p(x)`）不在检测范围。
- 跨行调用（函数名与 `(` 分行等极端写法）不识别。

## 4. 实跑（当前工作区，2026-12-13）

### 4.1 默认模式

命令：`node scripts/check-numeric-parse.mjs`；退出码 **0**。

```
numeric-parse guard: scanned 132 route file(s) under /root/.openclaw/workspace
OK: no unexempted bare parseInt(/parseFloat( hits.
Exempted hits (3):
  src/app/api/github/commits/route.ts:120 parseInt( … [白名单：与 github/issues/route.ts 同型：解析上游 GitHub API 响应头 x-ratelimit-reset（Unix 秒），非客户端入参，仅用于错误文案展示，已有三元判空守卫包裹。] ? `GitHub API rate limit exceeded. Reset at ${new Date(parseInt(rateLimitReset) * 1000).toISOString()}`
  src/app/api/github/issues/route.ts:134 parseInt( … [白名单：T997 实测：解析的是上游 GitHub API 响应头 x-ratelimit-reset（上游系统返回的时间戳字符串，非本服务 searchParams/params/body 入参），仅用于错误文案中展示重置时间，且已被三元判空守卫（rateLimitReset ? … : 通用文案）包裹；NaN 风险面为上游协议异常而非客户端可控输入。] ? `GitHub API rate limit exceeded. Reset at ${new Date(parseInt(rateLimitReset) * 1000).toISOString()}`
  src/app/api/health/route.ts:71 parseInt( … [白名单：T997 实测：解析的是运维环境变量 HEALTH_MEMORY_LIMIT_MB（env 非客户端入参），且调用前已用 /^\d+$/ 对整串做锚定校验 + isSafeInteger 兜底回退 512，不属于 searchParams/params/body 客户端数值解析，不适用 pagination helper（该 helper 以客户端缺失/非法回退默认值的语义定义，env 校验更严）。] const parsed = Number.parseInt(trimmed, 10)
```

### 4.2 `--json` 模式

命令：`node scripts/check-numeric-parse.mjs --json`；退出码 **0**。

```json
{
  "ok": true,
  "exitCode": 0,
  "root": "/root/.openclaw/workspace",
  "scannedFiles": 132,
  "violations": [],
  "exempt": [
    {
      "file": "src/app/api/github/commits/route.ts",
      "line": 120,
      "column": 70,
      "kind": "parseInt",
      "excerpt": "? `GitHub API rate limit exceeded. Reset at ${new Date(parseInt(rateLimitReset) * 1000).toISOString()}`",
      "exemptReason": "白名单：与 github/issues/route.ts 同型：解析上游 GitHub API 响应头 x-ratelimit-reset（Unix 秒），非客户端入参，仅用于错误文案展示，已有三元判空守卫包裹。"
    },
    {
      "file": "src/app/api/github/issues/route.ts",
      "line": 134,
      "column": 70,
      "kind": "parseInt",
      "excerpt": "? `GitHub API rate limit exceeded. Reset at ${new Date(parseInt(rateLimitReset) * 1000).toISOString()}`",
      "exemptReason": "白名单：T997 实测：解析的是上游 GitHub API 响应头 x-ratelimit-reset（上游系统返回的时间戳字符串，非本服务 searchParams/params/body 入参），仅用于错误文案中展示重置时间，且已被三元判空守卫（rateLimitReset ? … : 通用文案）包裹；NaN 风险面为上游协议异常而非客户端可控输入。"
    },
    {
      "file": "src/app/api/health/route.ts",
      "line": 71,
      "column": 18,
      "kind": "parseInt",
      "excerpt": "const parsed = Number.parseInt(trimmed, 10)",
      "exemptReason": "白名单：T997 实测：解析的是运维环境变量 HEALTH_MEMORY_LIMIT_MB（env 非客户端入参），且调用前已用 /^\\d+$/ 对整串做锚定校验 + isSafeInteger 兜底回退 512，不属于 searchParams/params/body 客户端数值解析，不适用 pagination helper（该 helper 以客户端缺失/非法回退默认值的语义定义，env 校验更严）。"
    }
  ]
}
```

### 4.3 `--check` 别名

命令：`node scripts/check-numeric-parse.mjs --check`；退出码 **0**，输出与 `--json` 同构（`ok:true, exitCode:0, violations:[]`）。

### 4.4 命中结论对照任务单预期

- 预扫（`rg 'parseInt(|parseFloat(' src/app/api --glob '**/route.ts'`）全仓仅余：health 1 处（`Number.parseInt`，env）、github 2 处（上游响应头）、`vitals/route.ts:123` 与 `web-vitals/route.ts:278` 两处**注释提及**。
- 与任务单预期一致：T988/T993 未提交迁移在当前工作区版本中**已无未豁免命中**——11 个已处理文件自动豁免、2 处注释提及被词法过滤排除；剩余 3 处真实命中均为非客户端入参解析（env / 上游响应头），已入 ALLOWLIST 并逐项写明理由（见 §2）。若主管认为这 3 处也应迁移（如 github 响应头建议改 `Number()` + `Number.isInteger` 校验以屏蔽上游协议异常），属下一轮排期，本轮不改业务代码。
- 扫描文件数 132 = `src/app/api/**/route.ts` 129 + `src/lib/**/route*.ts` 3（`prefetch/route-prefetcher.ts`、`audit/route-guards.ts`、`ai/router.ts`；`ai/__tests__/router.test.ts` 已排除）。

## 5. 测试（真实数字）

命令：`node --test scripts/check-numeric-parse.test.mjs`

真实结果：**16 例全过（pass 16 / fail 0）**。

覆盖任务单要求的 5 类验证，全部以临时 fixture（`fs.mkdtempSync`）隔离：

| # | 用例 | 类别 |
| --- | --- | --- |
| 1 | 裸 `parseInt(`/`parseFloat(` 命中，`Number.parseInt`/`Number.parseFloat` 同样命中 | 裸命中 |
| 2 | `parseBoundedIntParam`/`parseIntParamStrict`/`parseFloatParamStrict`/`parseBoundedFloatParam` 不命中 | helper 不命中 |
| 3 | 行内注释、块注释（跨行）、单/双引号/普通模板字面量里的提及不命中；真实代码仍命中 | 注释提及不命中 |
| 4 | 模板字符串 `${…}` 插值内真实调用命中、纯字面量不命中（github 形态回归） | 插值回归 |
| 5 | `stripLine` 单元：注释剥离、块注释跨行、字符串置空 | 单元 |
| 6 | `runCheck` 未豁免命中 → `violations` 非空、`ok=false` | 未豁免 |
| 7 | `runCheck` 白名单锚点命中 → `exempt` 收录、`ok=true` | 白名单不报错 |
| 8 | `runCheck` T988 文件自动豁免 | 自动豁免 |
| 9 | `runCheck` pagination 本体豁免分支（overrides 定向） | 本体豁免 |
| 10 | 扫描范围：排除 `__tests__`/非 route 文件，`src/lib/**/route*.ts` 纳入 | 范围 |
| 11 | `ALLOWLIST` 每项含 file/anchor/reason 且文件真实存在 | 白名单结构 |
| 12 | CLI 有命中退出码 1 + 默认分组输出 | 退出码 |
| 13 | CLI 无命中 `--json`/`--check` 均退出 0 且 JSON `ok=true` | 退出码 |
| 14 | CLI `--json` 有命中时 `exitCode=1`、`violations` 结构完整（5 键） | 结构 |
| 15 | CLI 未知参数退出码 2 | 退出码 |
| 16 | `parseArgs` 别名/两种 `--root` 写法/缺参报错 | 参数 |

开发中踩实的两个真实问题（如实记录，均已当场修复重跑）：

1. 首版 `stripLine` 将整个模板字符串（含 `${…}` 插值）一并置空，导致 github 两处真实调用漏报（实跑只见 1 处豁免）——修复为插值内代码保留扫描（见 §3），补第 4 例回归测试转为 16 例。
2. 测试辅助 `runCli` 初版误将 `execFileSync` 成功返回值当对象解构（`out.stdout` 为 undefined），第 13 例 JSON.parse 失败——系测试自身笔误，已修正为直接返回字符串后全绿。

## 6. 遗留项

1. **CI 挂载未做**（按任务单禁令）：是否写入 CI 配置（pre-commit / GitHub Actions 等）由主管统一提交时决定。脚本已支持 `--check` + 退出码 1，接入时一行命令即可。
2. **3 处白名单命中为「豁免」而非「已迁移」**：health 的 env 解析已有锚定正则兜底，风险可接受；github 两处解析上游响应头，建议下一轮改 `Number()` + 有限性校验（任务单口径外，本轮不改）。
3. **扫描器局限**（§3）：正则字面量含 `//`、动态别名、跨行调用不在覆盖范围；若后续要收紧，需改 AST 方案（不在本轮范围）。
4. **未提交状态**：3 个新增文件当前均为 `??`（未跟踪），等主管统一提交；未执行任何 git 写操作。
