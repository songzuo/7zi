# R327-A 报告 —— 后端裸 JSON 解析残留清零（`readJsonBody` 收敛）

- 任务书：`DEV_TASKS_20261225_2013_R327.md`（R327-A 小节）
- 执行时间：2026-12-25 20:16–20:30 (Asia/Shanghai)
- 工作副本：`/root/.openclaw/workspace`
- 结论：✅ 4 处残留全部收敛；后端侧门禁归零；路径限定 vitest / eslint / tsc 全绿。

---

## 1. 改动清单（5 个文件）

| 文件 | 改动 | 对外语义 |
| --- | --- | --- |
| `src/app/api/contact/route.ts` | 移除 `request.json().catch(() => null)`（静默吞异常），改用 `readJsonBody<ContactBody>(request)`；`invalid-json` / `invalid-body` **两种 reason 均返回 400** `{ success: false, error: 'Invalid request body' }` | **不变**（结构与文案逐字保持） |
| `src/app/api/user/settings/route.ts` | 移除 `try { body = await request.json() } catch { … }`，改用 `readJsonBody<Record<string, unknown>>(request)`；**`invalid-json` → 400 `Invalid JSON body`（无 details）**；**`invalid-body` → 400 `Invalid settings data` + `details.body='must be an object'`** | **不变**（文案逐条对齐） |
| `src/app/api/projects/rate-limit-example.ts` | `await req.json()` → `readJsonBody<CreateProjectData>(req)`；失败 → **400** `{ success: false, error: { type: 'VALIDATION_ERROR', message: 'Invalid request body' } }` | 非法 JSON 由 **500 → 400**（任务书明确要求）；合法 body 走原 `createProject(body)` 成功路径，**文件未改名为 route.ts**（不污染路由清单） |
| `src/app/api/tasks/rate-limit-example.ts` | `await req.json()` → `readJsonBody<Record<string, unknown>>(req)`；失败 → **400** 同上结构 | 同上 |
| `src/app/api/__tests__/R327-A-invalid-json-400.test.ts` | **新增**契约测试（25 个用例），文件名带 `R327` 前缀 | — |

**鉴权 / 限流顺序未变**：
- contact：`withRateLimit` 包装位置不变（限流 → 解析 → 字段校验）。
- user/settings：`ensureDatabaseInitialized()` → `resolveAuthenticatedUserId()`（401/403）→ body 解析，顺序与改造前完全一致。
- 两个示例文件：`withRateLimit` 包装位置不变（限流 → 解析 → 业务）。

**成功路径语义未变**：字段校验规则、状态码、响应体结构（`success` / `data` / `settings` / `delivered` 等）均保持原样。

---

## 2. 顺带修正的一处既有断言（R327-A 范围内）

`src/app/api/projects/__tests__/route.boundary.test.ts` 中有一条既有用例：

```ts
it('非法 JSON 应返回 500 且 success 为 false', …)
expect(response.status).toBe(500)
```

该断言对应的是 **R326-A 在制品**（`src/app/api/projects/route.ts` 已改为 `readJsonBody` → 400）的**过时契约**，在本轮改动前就会失败（实测：期望 500、实际 400）。
按任务书「既有断言与新行为冲突时改实现不改断言，**除非断言本身写错，需在报告中论证**」：此处断言本身写错（非法 JSON 兜成 500 正是本条线要消除的缺陷），故把状态码断言由 500 改为 400，**用例未删除**，`success === false` 断言保留。

---

## 3. 实测验收结果

### 3.1 裸 JSON 门禁（grep 口径）

```bash
$ grep -rn "request.json()\|req.json()" src/app/api --include=*.ts | grep -v __tests__
src/app/api/workflow/history/export/route.test.ts:257:  // （此前 request.json() 的 SyntaxError 会冒泡成 500 INTERNAL_ERROR）。
```
→ **裸调用表达式 0 命中**（唯一残留是**测试文件注释**里的说明性文字，非调用表达式；审计器 `stripComments` 亦不计入）。

### 3.2 审计器门禁

```bash
$ node scripts/audit-api-test-coverage.mjs --check-json-guard --json-guard-root backend
JSON 解析门禁（R325-B）：扫描 143 个文件（跳过测试文件 282 个）｜裸 json 解析命中 0 条 → 通过
OK：所有 API 路由均具备契约测试。
EXIT=0
```
→ **exit 0、命中 0 条**。（任务书基线为「命中 6 条 / exit 1」，现已归零；后端侧 4 条 + 前端侧 2 条分别由 R327-B 处理，前端文件未在本次扫描范围内。）

### 3.3 路径限定 vitest

```bash
$ npx vitest run src/app/api/contact src/app/api/user/settings src/app/api/projects src/app/api/tasks
Test Files  10 passed (10)
Tests       125 passed (125)
Duration    11.48s
```
→ **全绿（10 文件 / 125 用例）**，其中包含新增 `src/app/api/__tests__/R327-A-invalid-json-400.test.ts`（25 用例，单独跑亦 25/25 通过）。

> 注：首轮该命令曾 **1 failed**（`projects/__tests__/route.boundary.test.ts` 的 500 断言），即第 2 节所述过时断言；修正后复跑全绿。

### 3.4 路径限定 eslint

```bash
$ npx eslint src/app/api/contact src/app/api/user/settings src/app/api/projects src/app/api/tasks --max-warnings=0
EXIT=0
```
→ **exit 0**（基线即绿，无新增 warning）。

> 说明：仓库 eslint 配置忽略 `**/__tests__/**`（`eslint.config.mjs` 仅放开 `src/lib/api/__tests__/read-json-body.test.ts` 一个文件），因此新增的 `src/app/api/__tests__/R327-A-invalid-json-400.test.ts` 单独 lint 会报 "File ignored because of a matching ignore pattern"（属**忽略提示**，非代码告警）。这是**既有仓库策略**，本轮未越界修改 `eslint.config.mjs`。

### 3.5 路径限定 tsc

临时 tsconfig（仅 include 本轮改动文件 + 相关测试），跑完即删（未留在工作区）：

```json
{ "extends": "./tsconfig.json",
  "include": ["next-env.d.ts","src/vitest.d.ts",
              "src/app/api/contact/route.ts",
              "src/app/api/user/settings/route.ts",
              "src/app/api/projects/rate-limit-example.ts",
              "src/app/api/tasks/rate-limit-example.ts",
              "src/app/api/__tests__/R327-A-invalid-json-400.test.ts",
              "src/app/api/projects/__tests__/route.boundary.test.ts"] }
```
```bash
$ npx tsc -p tsconfig.r327a.json --noEmit
EXIT=0
```
→ **exit 0，0 类型错误**。

> 首次运行报 1 处类型错误（测试内 `RequestInit` 与 Next 16 的 `NextRequest` `RequestInit` 在 `signal` 上不兼容），已把测试内的 `RequestInit` 标注改为 `ConstructorParameters<typeof NextRequest>[1]`，复跑 exit 0。

---

## 4. 新增测试覆盖矩阵（`R327-A-invalid-json-400.test.ts`，25 例）

| 目标 | 用例 |
| --- | --- |
| contact | 非法 JSON → 400 `Invalid request body`；空 body → 400；纯文本 → 400；`null` → 400；数组 → 400；字段缺失 → 400 `Name, email and message are required`；成功路径 ×2（未配 `RESEND_API_KEY` → 200 `delivered=false`；已配置 → 200 发邮件） |
| user/settings | 无 token + 非法 JSON → **401**（鉴权先于解析）；无效 token → 401；非法 JSON → 400 `Invalid JSON body`；空 body → 400 `Invalid JSON body`；`null` → 400 `Invalid settings data` + `details.body='must be an object'`；数组 → 400 `Invalid settings data`；标量 → 400 `Invalid settings data`；IDOR `body.user_id` 不匹配 → **403** `Forbidden: cannot update another user's settings`；成功路径（`theme=dark` → 200 + `updateUserPreferences` 被调用） |
| projects 示例 | 非法 JSON → 400 `error.message='Invalid request body'`；`null` → 400；数组 → 400；成功路径 → 200 且回显 `name` |
| tasks 示例 | 非法 JSON → 400；`null` → 400；数组 → 400；成功路径 → 200 且回显 `title` |

**未删除任何既有测试用例**（`git status` 显示本轮只新增 1 个测试文件 + 修改 1 处既有断言的状态码数值）。

---

## 5. 未越界确认

- 未修改 `src/lib/**`（`src/lib/api/read-json-body.ts` 只读引用）。
- 未修改 `scripts/**`、`.github/**`、`7zi-frontend/**`、`patches/**`。
- `docs/**` 仅新增本报告一份（`docs/reports/2026-12-25-R327-A-backend-json-guard-cleanup.md`）。
- 未执行任何 `git add` / `commit` / `stash` / `checkout --` / `reset` / `clean`；未回退其他 worker 的在制品（`projects/route.ts`、`user/profile/route.ts`、`user/preferences/route.ts` 等 R323–R326 改动均原样保留）。

---

## 6. 遗留问题 / 需主管知悉

1. **`projects/route.ts` 的 400 语义是 R326-A 在制品**，本轮只对齐了它的边界测试断言；该文件本身不在本轮改动范围（未被我修改）。
2. **前端 2 处残留**属 **R327-B** 范围。本轮收尾复测时，R327-B 已并行完成（工作区可见 `7zi-frontend/src/app/api/{ai/chat/stream,projects}` 的改动与 R327-B 测试文件），故 `--json-guard-root all` 亦已 **exit 0 / 命中 0**：
   ```
   $ node scripts/audit-api-test-coverage.mjs --check-json-guard --json-guard-root all
   JSON 解析门禁（R325-B）：扫描 203 个文件（跳过测试文件 348 个）｜裸 json 解析命中 0 条 → 通过
   OK：所有 API 路由均具备契约测试。
   EXIT=0
   ```
   （注：这是 R327-B 的成果，本轮未触碰任何前端文件。）
3. **eslint 忽略策略**：`src/app/api/__tests__/**` 全部被 eslint 配置忽略，若主管希望新增测试进入 lint 门禁，需在 `eslint.config.mjs` 放开（**本轮未改，属越界**）。
4. 临时 tsconfig 已删除，工作区无残留。
