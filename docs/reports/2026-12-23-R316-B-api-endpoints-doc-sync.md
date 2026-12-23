# R316-B 报告：docs/API-ENDPOINTS.md 与源码路由同步（R315-A 新增 /api/projects/[id] 漏记修复）

> 任务：R316-B（DEV_TASKS_20261223_2013_R316.md）
> 执行人：R316-B 文档工程师（subagent）
> 日期：2026-12-23
> 独占范围：`docs/API-ENDPOINTS.md`（仅此一个）+ 本报告
> 未触碰：`src/**`、`7zi-frontend/**`、`docs/INDEX.md`、`CHANGELOG.md`、其他 docs 文件

---

## 0. 结论速览

| 项 | 结果 |
| --- | --- |
| 改动前一致性测试 | **5 failed / 7 passed (12)** |
| 改动后一致性测试 | **12 passed (12)** ✅ |
| `node scripts/gen-docs-index.mjs --check` | **✓ 通过**（无需 `--write` 回灌 `docs/INDEX.md`） |
| 源码复算 | `files 138 methods 243 {"POST":77,"OPTIONS":6,"GET":107,"DELETE":28,"PUT":14,"PATCH":9,"HEAD":2}` — 与文档新值**逐项一致** |
| 改动文件 | `docs/API-ENDPOINTS.md`（+32 / −15 行，8 处 hunk）+ 本报告 |

---

## 1. 改动前的红灯原文

命令：

```bash
cd /root/.openclaw/workspace
npx vitest run src/test/docs/__tests__/api-endpoints-consistency.test.ts
```

原始输出（节选，逐条 failed）：

```
 ❯ src/test/docs/__tests__/api-endpoints-consistency.test.ts [12 tests | 5 failed] 520ms
   ✓ 前提条件：文档与路由目录都存在 4ms
   ✓ ① 防过期条目：文档中的每个端点都有真实 route.ts 2ms
   ✓ ②a 防漏记（族级）：每个路由族都必须在某个 By Category 小节里被声明 4ms
   × ②b 防漏记（文件级）：每个 route.ts 都必须在文档中出现 32ms
   × ②c 防漏记（索引级）：每个 route.ts 都必须逐条出现在 Quick Reference 表格里 13ms
   × ②d 防漏记（归属级）：每个 route.ts 必须被某个 By Category 小节收录 22ms
   ✓ ②e 数字自洽：每个 By Category 小节标题声明的路由文件数 / 方法数与源码一致 134ms
   × ③ 数字自洽：Total Count 小节声明的总数与源码统计一致 60ms
   ✓ ③b 数字自洽：Quick Reference 里声明的方法数与源码一致 193ms
   × ④ 覆盖率：文档必须覆盖 100% 的路由文件 12ms
   ✓ ⑤ 稳定性：文档端点集合非空且无重复声明矛盾 8ms
   ✓ ⑥ 白名单纪律：例外白名单必须为空且每条都有理由 1ms

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯ Failed Tests 5 ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

 FAIL  ②b 防漏记（文件级）：每个 route.ts 都必须在文档中出现
AssertionError: 以下 route.ts 未出现在 docs/API-ENDPOINTS.md（Quick Reference 或 By Category）：: expected [ Array(1) ] to deeply equal []
- Expected
+ Received
- []
+ [
+   "/api/projects/[id]  (src/app/api/projects/[id]/route.ts)",
+ ]

 ❯ src/test/docs/__tests__/api-endpoints-consistency.test.ts:296:7

 FAIL  ②c 防漏记（索引级）：每个 route.ts 都必须逐条出现在 Quick Reference 表格里
AssertionError: 以下 route.ts 未出现在 docs/API-ENDPOINTS.md 的 Quick Reference 表格中：: expected [ Array(1) ] to deeply equal []
- Expected
+ Received
- []
+ [
+   "/api/projects/[id]  (src/app/api/projects/[id]/route.ts)",
+ ]

 ❯ src/test/docs/__tests__/api-endpoints-consistency.test.ts:310:7

 FAIL  ②d 防漏记（归属级）：每个 route.ts 必须被某个 By Category 小节收录
AssertionError: 以下 route.ts 未出现在任何 By Category 小节中：: expected [ Array(1) ] to deeply equal []
- Expected
+ Received
- []
+ [
+   "/api/projects/[id]  (src/app/api/projects/[id]/route.ts)",
+ ]

 ❯ src/test/docs/__tests__/api-endpoints-consistency.test.ts:325:7

 FAIL  ③ 数字自洽：Total Count 小节声明的总数与源码统计一致
AssertionError: Total Routes 必须等于实际 route.ts 数量: expected 137 to be 138 // Object.is equality
- Expected
+ Received
- 138
+ 137

 ❯ src/test/docs/__tests__/api-endpoints-consistency.test.ts:378:71

 FAIL  ④ 覆盖率：文档必须覆盖 100% 的路由文件
AssertionError: 文档只覆盖了 137/138 个路由文件: expected 137 to be 138 // Object.is equality
- Expected
+ Received
- 138
+ 137

 ❯ src/test/docs/__tests__/api-endpoints-consistency.test.ts:443:7

 Test Files  1 failed (1)
      Tests  5 failed | 7 passed (12)
```

**根因**：R315-A 新增了 `src/app/api/projects/[id]/route.ts`（导出 `GET` + `DELETE`），
但 `docs/API-ENDPOINTS.md` 的 Quick Reference 表、By Category「Projects」小节、
Total Count 三个位置都没有登记它；总数字段仍停留在 R311-C 时的 137 / 241。

---

## 2. 每一处改动的 before → after 对照

行号为**改动后**行号（`git diff` hunk 头亦已标注原行号）。

### 2.1 文档头（第 4 行）

| | 内容 |
| --- | --- |
| **Before** | `**最后更新**: 2026-12-23 — R311-C 扩写：本文档已从「仅覆盖 50 个路由文件 / 81 个方法（36%）」扩写为 **覆盖全部 137 个路由文件 / 241 个导出方法（100%）**；Quick Reference / By Category 逐族补齐（30 个路由族小节），并新增动态路由族一致性测试（漏记任一路由族即测试变红）。` |
| **After** | `**最后更新**: 2026-12-23 — R311-C 扩写：……扩写为 **覆盖全部 138 个路由文件 / 243 个导出方法（100%）**；……R316-B 补记 R315-A 新增的 \`/api/projects/[id]\`（GET / DELETE），总数同步为 138 路由文件 / 243 方法。` |

### 2.2 Quick Reference 表（第 95–96 行）

| | 内容 |
| --- | --- |
| **Before** | `\| \`/api/projects\` \| GET, POST \| 项目列表 / 创建项目 \| Bearer (proxy) \|` |
| **After** | `\| \`/api/projects\` \| GET, POST \| 项目列表 / 创建项目 \| Bearer (route + proxy) + 权限 \|`<br>`\| \`/api/projects/[id]\` \| GET, DELETE \| 项目详情 / 删除项目 \| Bearer (route) + 权限 \|` |

- 新行**紧跟在 `/api/projects` 之后**，符合表格的路径字母序。
- `/api/projects` 的鉴权列由 `Bearer (proxy)` 修正为 `Bearer (route + proxy) + 权限`：
  该路由**实际**在路由层调用了 `requireBearerAuth(request)`（`src/app/api/projects/route.ts` 第 48、93 行），
  旧文案「路由层不鉴权」已与源码不符。

### 2.3 Auth 列图例补一条（第 177–184 行）

`## Quick Reference` 的鉴权列有专门的「Auth 列图例」小节，本次引入的
`Bearer (route) + 权限` 口径此前没有对应条目（图例里只有 `Bearer (route + proxy)` / `Bearer (proxy)` 等），
故补一条：

| | 内容 |
| --- | --- |
| **Before** | （无此条目） |
| **After** | `- **Bearer (route) + 权限** — 路由层显式调用 \`requireBearerAuth()\`（\`src/lib/auth/require-bearer.ts\`）做认证门禁（缺失 / 非 Bearer 前缀 / token 无效 → \`401\`），**再叠加**业务权限点判定（缺该权限点 → \`403\`）。\`/api/projects/**\` 即此口径：\`GET\` 需 \`project:read\`、\`POST\` 需 \`project:create\`、\`DELETE\` 需 \`project:manage\`（判定见 \`src/lib/projects/service.ts\`）。与「Bearer (route + proxy)」的差别：路由层已自守门禁，**不依赖** proxy 兜底来挡未认证请求（proxy 对未列入 \`PUBLIC_API_PATHS\` / \`ROUTE_MANAGED_API_PREFIXES\` 的路径仍有全局 JWT 兜底）。` |

### 2.4 By Category · Projects 小节（第 514–528 行）

| | 内容 |
| --- | --- |
| **Before**（标题） | `### Projects (1 route file / 2 methods)` |
| **After**（标题） | `### Projects (2 route files / 4 methods)` |

| | 内容 |
| --- | --- |
| **Before**（正文） | `项目管理。路由层不鉴权，门禁来自 proxy 兜底。` |
| **After**（正文） | `项目管理。两个路由文件**均在路由层自行鉴权**：均调用 \`requireBearerAuth(request)\`（缺少或无效的 \`Authorization: Bearer <token>\` → \`401\`），并按权限点做二次门禁（无权限 → \`403\`）：`<br>`- \`/api/projects\`：\`GET\` 需 \`project:read\`（返回列表，每项带 \`isOwner\` 归属标记）；\`POST\` 需 \`project:create\`（body 经 Zod 校验，名称首尾空白自动去除，成功返回 \`201\`）。`<br>`- \`/api/projects/[id]\`：\`GET\` 需 \`project:read\`（按 id 查单条，返回记录 + \`isOwner\`，查无此项目 → \`404\`）；\`DELETE\` 需 \`project:manage\`（删除成功返回 \`{ success: true, data: { message: 'Project deleted successfully' } }\`，查无此项目 → \`404\`）。`<br>`由于路由层已自守门禁，这两个路由不再依赖 proxy 兜底来挡未认证请求（proxy 层对未列入 \`PUBLIC_API_PATHS\` / \`ROUTE_MANAGED_API_PREFIXES\` 的路径仍有全局 JWT 兜底）。` |

**权限点逐条核对（源码依据）**：

| 端点 | 权限点 | 源码位置 |
| --- | --- | --- |
| `GET /api/projects` | `project:read` | `src/lib/projects/service.ts:40`（`listProjectsService`） |
| `POST /api/projects` | `project:create` | `src/lib/projects/service.ts:59`（`createProjectService`） |
| `GET /api/projects/[id]` | `project:read` | `src/lib/projects/service.ts:27`（`getProjectService`） |
| `DELETE /api/projects/[id]` | `project:manage` | `src/lib/projects/service.ts:72`（`deleteProjectService`） |

（`src/lib/projects/service.ts` 为 R316-A 在制品，本任务**只读不改**。）

| | 内容 |
| --- | --- |
| **Before**（表格） | `\| GET, POST \| \`/api/projects\` \| 项目列表 / 创建项目 \| Bearer (proxy) \| \`src/app/api/projects/route.ts\` \|` |
| **After**（表格） | `\| GET, POST \| \`/api/projects\` \| 项目列表 / 创建项目 \| Bearer (route + proxy) + 权限 \| \`src/app/api/projects/route.ts\` \|`<br>`\| GET, DELETE \| \`/api/projects/[id]\` \| 项目详情 / 删除项目 \| Bearer (route) + 权限 \| \`src/app/api/projects/[id]/route.ts\` \|` |

### 2.5 Total Count 小节（第 893–912 行）

| 位置 | Before | After |
| --- | --- | --- |
| 小节引言（L885） | `> 以下数字为 **R311-C 于 2026-12-23** 依源码重新统计：\`src/app/api/**/route.ts\` 共 **137** 个路由文件，物理一级模块目录 **43** 个` | `> 以下数字为 **R311-C 于 2026-12-23** 依源码重新统计，**R316-B 于 2026-12-23** 补记 \`/api/projects/[id]\` 后复核：\`src/app/api/**/route.ts\` 共 **138** 个路由文件，物理一级模块目录 **43** 个` |
| L890 | `> **覆盖全部 137 个路由文件 / 241 个导出方法（100%）**——` | `> **覆盖全部 138 个路由文件 / 243 个导出方法（100%）**——` |
| L895 | `- **Total Routes**: 137 route files under \`src/app/api/\`` | `- **Total Routes**: 138 route files under \`src/app/api/\`` |
| L897 | `- **Total Methods**: 241 exported HTTP handlers（GET 106 / POST 77 / PUT 14 / PATCH 9 / DELETE 27 / HEAD 2 / OPTIONS 6）` | `- **Total Methods**: 243 exported HTTP handlers（GET 107 / POST 77 / PUT 14 / PATCH 9 / DELETE 28 / HEAD 2 / OPTIONS 6）` |
| L898 | `- **Protocols**: REST (137 route files), SSE (...), WebSocket (...), JSON-RPC (1)` | `- **Protocols**: REST (138 route files), SSE (...), WebSocket (...), JSON-RPC (1)` |
| L905（统计口径段） | `> - **本文档覆盖率 = 100%**（R311-C 起）：137 个路由文件中每一个都有对应的方法 / 路径 / 说明 / 鉴权条目。` | `> - **本文档覆盖率 = 100%**（R311-C 起）：138 个路由文件中每一个都有对应的方法 / 路径 / 说明 / 鉴权条目。` |

`API Modules`（43）、`API Modules` 括注（42 个含 route.ts + `websocket/` 仅含 `__tests__`）**保持不变** —— 实测 `src/app/api/` 一级目录 43 个，
`websocket/` 确实只含 `__tests__/` 无 `route.ts`，新增的 `[id]/` 是 `projects/` 下的**二级**目录，不影响一级模块计数。

### 2.6 File Structure 树（第 1043–1045 行）

| | 内容 |
| --- | --- |
| **Before** | `├── projects/ (route.ts)` |
| **After** | `├── projects/`<br>`│   ├── [id]/ (route.ts)`<br>`│   └── route.ts` |

### 2.7 File Structure 树脚注（第 1131–1133 行）

| | 内容 |
| --- | --- |
| **Before** | `> 以上为 \`src/app/api/\` 下**全部** 137 个 \`route.ts\` 的实际文件布局（2026-12-23 核对）。`<br>`> \`src/app/api/\` 下物理一级目录共 43 个（其中 42 个含 route.ts，1 个仅含 \`__tests__\`：\`websocket/\`）、137 个 \`route.ts\`；`<br>`> 本树与本文档 Quick Reference / By Category 两表逐条对应（137 / 137，100% 覆盖）。` |
| **After** | `> 以上为 \`src/app/api/\` 下**全部** 138 个 \`route.ts\` 的实际文件布局（2026-12-23 核对，R316-B 更新）。`<br>`> \`src/app/api/\` 下物理一级目录共 43 个（其中 42 个含 route.ts，1 个仅含 \`__tests__\`：\`websocket/\`）、138 个 \`route.ts\`；`<br>`> 本树与本文档 Quick Reference / By Category 两表逐条对应（138 / 138，100% 覆盖）。` |

---

## 3. 源码复算脚本实测输出

命令：

```bash
cd /root/.openclaw/workspace && node -e "
const {readdirSync,statSync,readFileSync}=require('fs');const path=require('path');
const API='src/app/api';const V=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'];
function walk(d){let o=[];for(const e of readdirSync(d).sort()){const f=path.join(d,e);const s=statSync(f);if(s.isDirectory())o=o.concat(walk(f));else if(e==='route.ts')o.push(f)}return o}
const files=walk(API);let t=0;const c={};
for(const f of files){const s=readFileSync(f,'utf8');for(const v of V){const r=new RegExp('export\\s+(?:async\\s+)?function\\s+'+v+'\\b');const k=new RegExp('export\\s+const\\s+'+v+'\\s*=');const x=new RegExp('export\\s*\\{[^}]*\\b'+v+'\\b[^}]*\\}');if(r.test(s)||k.test(s)||x.test(s)){t++;c[v]=(c[v]||0)+1}}}
console.log('files',files.length,'methods',t,JSON.stringify(c))"
```

实测输出（改动后）：

```
files 138 methods 243 {"POST":77,"OPTIONS":6,"GET":107,"DELETE":28,"PUT":14,"PATCH":9,"HEAD":2}
```

**与文档新值逐项对照**：

| 维度 | 源码实测 | 文档新值 | 一致 |
| --- | --- | --- | --- |
| 路由文件数 | 138 | Total Routes: 138 | ✅ |
| 方法总数 | 243 | Total Methods: 243 | ✅ |
| GET | 107 | GET 107 | ✅ |
| POST | 77 | POST 77 | ✅ |
| PUT | 14 | PUT 14 | ✅ |
| PATCH | 9 | PATCH 9 | ✅ |
| DELETE | 28 | DELETE 28 | ✅ |
| HEAD | 2 | HEAD 2 | ✅ |
| OPTIONS | 6 | OPTIONS 6 | ✅ |

增量来源核实：`src/app/api/projects/[id]/route.ts` 导出 `export async function GET` + `export async function DELETE`
→ 恰好 +1 文件、+1 GET、+1 DELETE，与 `137→138` / `GET 106→107` / `DELETE 27→28` 完全吻合。

---

## 4. 验证命令实测输出

### 4.1 一致性测试

```bash
cd /root/.openclaw/workspace
npx vitest run src/test/docs/__tests__/api-endpoints-consistency.test.ts
```

```
 ✓ src/test/docs/__tests__/api-endpoints-consistency.test.ts [12 tests] 210ms

 Test Files  1 passed (1)
      Tests  12 passed (12)
   Start at  20:32:36
   Duration  5.40s (transform 951ms, setup 1.41s, collect 0ms, tests 210ms, environment 2.96s)
```

**逐文件前后用例数对比**：

| 文件 | 改动前 | 改动后 |
| --- | --- | --- |
| `src/test/docs/__tests__/api-endpoints-consistency.test.ts` | 5 failed / 7 passed (12) | **12 passed (12)** ✅ |

（无删除、无跳过、无放宽断言；仅改文档，未触碰测试文件本身。）

### 4.2 文档索引自洽检查

```bash
cd /root/.openclaw/workspace
node scripts/gen-docs-index.mjs --check
```

```
✓ docs/INDEX.md 自动区块与磁盘现状一致
```

exit code = 0，**通过**。

> **未触发 `--write` 回灌**：`docs/INDEX.md` 的自动区块只收录 docs 目录的**条目索引**，
> 不嵌入 `docs/API-ENDPOINTS.md` 的正文内容，因此本次正文改动不影响索引区块。
> **本任务未修改 `docs/INDEX.md`**（按任务书要求，该文件由主管另行处理）。
>
> 补充说明：`git diff docs/INDEX.md` 目前有一处差异（文件数 1184→1191、reports 550→557），
> 但 `docs/INDEX.md` 的 mtime 是 **14:21**（早于本任务 20:28 开工），系**主管先前**的回灌在制品，
> **非本任务产生**。另据 `scripts/gen-docs-index.mjs` 注释（口径：只收 git **已跟踪** 文件），
> 本报告与 R316-A 报告等**未跟踪**新文件不进自动区块，故当前 `--check` 仍为绿；
> 若主管后续 `git add` 这些报告文件，需重跑 `node scripts/gen-docs-index.mjs --write`（该动作属主管范围）。

---

## 5. 遗留问题（本任务范围外，**未擅自改动**，报告给主管裁决）

### 5.1 【中】`## File Structure` 树并未逐条列出全部 138 个 `route.ts`（R311-C 遗留）

- 现象：树里以 `(route.ts)` 标注的条目共 **108** 个，而源码实际有 **138** 个 `route.ts`。
  差额来自 30 个「**父目录与末级目录合并标注**」的情况，例如：
  - `a2a/registry/` 树里只画到 `a2a/registry/[id]/heartbeat/ (route.ts)`，但实际还有 `a2a/registry/route.ts` 与 `a2a/registry/[id]/route.ts`；
  - `workflow/[id]/` 树里只画到 `workflow/[id]/executions/[execId]/cancel/ (route.ts)` 等末级，
    但实际还有 `workflow/route.ts`、`workflow/[id]/route.ts`、`workflow/[id]/executions/route.ts`、
    `workflow/[id]/executions/[execId]/route.ts`、`workflow/[id]/versions/route.ts`、`workflow/[id]/versions/[versionId]/route.ts` 等；
  - 同类还有 `admin/rate-limit/rules/`、`audit/logs/`、`backup/`、`export/jobs/`、`feedback/`、`health/`、
    `import/`、`issues/[number]/`、`notifications/`、`projects/`、`ratings/`、`rbac/roles/`、`search/`、
    `v1/tenants/`、`v2/permissions/` 等 **30 个**父目录。
- 影响：树脚注宣称「本树与 Quick Reference / By Category 两表逐条对应（138 / 138，100% 覆盖）」，
  这句就**树本身**而言是不准确的（两张**表**确实是 138/138 逐条对应，树不是）。
  一致性测试**不检查**该树（测试只解析 Quick Reference 表 + By Category 小节），所以不影响绿灯。
- 建议裁决：① 把树改成逐条列出全部 138 个（最忠实，但树会变长约 30 行）；
  或 ② 把树脚注的措辞从「本树与两张表逐条对应」改为「本树为**节选**视图（108 个末级节点），
  完整清单见 Quick Reference / By Category 两表（138 / 138）」。
- 本任务**只**改了 `projects/` 这一处（因为它是本次新增路由的落点），**未**动其余 29 处，也**未**改脚注措辞 —— 超出 R316-B 的「同步 projects 子项」范围。

### 5.2 【低】`/api/projects` 的鉴权列此前被记为 `Bearer (proxy)`（已在本次修正）

- 旧文案声称 projects 路由层不鉴权，实际 `src/app/api/projects/route.ts` 第 48 行（GET）与第 93 行（POST）
  都调用了 `requireBearerAuth(request)`。已在本次一并改正（Quick Reference + By Category 两处）。
- 备注：`src/lib/projects/**` 是 R316-A 的在制品，本任务在 R316-A 完成后复核时确认了权限点，
  若 R316-A 后续再改动鉴权语义，本节文案需同步复核。

### 5.3 【低】文档头与文末 `Last updated` 的版本标记口径不一致

- 文档头（第 4 行）已加 R316-B 说明，但文末（第 1132 行）仍是 `**Last updated**: 2026-12-23 (R310-C · ...)`。
- 这是 R311-C 就存在的历史遗留（文档头已写 R311-C、文末仍写 R310-C），**非本次引入**。
- 建议顺带统一为 R316-B（属纯文案，不影响测试）。

### 5.4 【低】未发现其它与源码不符的路由统计数字

- `grep -n "137\|241" docs/API-ENDPOINTS.md` 改动后**零命中**（原 5 处全部为路由统计，已逐条改正）。
- `API Modules: 43`（含 `websocket/` 仅测试目录的括注）、`JSON-RPC (1)` 等其余统计项经复核**与源码一致**，未改动。

---

## 6. 变更清单（for 主管统一提交）

```
docs/API-ENDPOINTS.md                              | 47 ++++++++++++++++++++++++---------------  (+32 / -15)
docs/reports/2026-12-23-R316-B-api-endpoints-doc-sync.md                            (新增)
```

按通用约束，**未执行** `git add` / `git commit` / `git stash` / `git reset` / `git checkout --`。
