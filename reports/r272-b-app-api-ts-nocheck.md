# R272-B src/app/api ts-nocheck 摘除

备份 `/tmp/r272-backup/B/`（13 原稿 + `git-diff-before.patch`/`git-status-before.txt`/`sha256.txt`，开工前落盘）。sha256 前8位：csp fb825806/demo be370cab/boundary fc89fd70/exp-t743 cf4a84bc/sync 1c549533/health 7b32b47e/prom 8085aa63/clear af2bd986/ratings b7e2ca31/rbac 3eec22f1/sentry 682f98d1/wf-run 9aee06da/wf-stream de60350b（全量见 sha256.txt）。

## 摘除与修复（各摘 1 行；首跑分片 68 错=目标43+非目标25，修后目标0）
- csp-violation(3)：vi.hoisted typed Sentry stub、body:unknown、vi.mocked+guarded call。
- demo/task-status(7)：typed TaskStatusUpdate mocks(hoisted)、stub requireBearerAuth ok（route.ts:14 门禁，断言不变）、GET(req)、?.[0]。
- export/sync(2)：it.each 元组类型标注。
- metrics/prometheus(9)：GET()→GET(new NextRequest)（route 签名要求）。
- ratings(5)：单点 `mockDb as unknown as DatabaseConnection`（引 connection.ts:229，注释：仅 queryRows/exec），余复用。
- rbac/roles(2)：RoleDefinition 真实体(Permission enum via importActual)、mockResolvedValue([])（repository.ts:119 Promise 返回）。
- sentry-test(1→4)：CaptureContextLike 类型守卫助手（typeof-object 后单点断言），清 .mock/.tags/.extra。
- workflow/stream(14)：Promise.race<Winner> 判别联合。
- boundary-t856、export/t743、health/live、performance/clear、workflow/run：摘行即 0 错。
新增行 grep `as any/@ts-ignore/@ts-expect-error` = none；未删/弱化断言。

## 验收实跑
1. `grep -rl "^// @ts-nocheck" src/app/api|wc -l` → **0**
2. `node scripts/type-check-tests.mjs --only src/app/api --check`：216 文件，**目标13文件 0 错**；分片总 25 错全在 17 非目标文件（既存），整分片 exit=fail 如实报（目标子集绿）。
3. vitest 目标13文件：`Test Files 2 failed|11 passed(13); Tests 38 failed|227 passed(265)`。38败全在 workflow run/stream。基线对比：还原其原稿复跑 → 同为 38 failed|3 passed(41)，证明既存(路由现401 vs 测试旧假设)，非本批引入。全量 src/app/api：252 failed(3576)，范围外既存。

## diff --stat
13 files changed, 83 insertions(+), 55 deletions(-)，仅 `src/app/api/**/*.test.ts`。

声明：未 commit/push；未改生产代码；未碰他目录（本报告+分片输出除外）。无停手文件；整分片不绿系非目标既存错，建议另单分片处理勿回退本批。
