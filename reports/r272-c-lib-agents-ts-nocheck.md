# R272-C lib/__tests__ + lib/agents @ts-nocheck 摘除

备份：`/tmp/r272-backup/C/`（13 原稿 + `git-diff-before.patch`/`git-status-before.txt`/`sha256.txt`）。sha256（节选全量见备份文件）：emailjs 3397b7e8…572a04、performance-optimization 374a9892…8969b、timing d9552092…4c0f8、T848 f61364f6…718a8、T845 4a4bb8d0…c44af、T835 b3d244ac…666c6、T836 25f7ef9a…eb7d、jsonrpc-uncovered 3d2161b6…0bef2、task-store bad93089…7842、agent-registry 4131db3a…72b3、executor-line202 be06f194…ae54、jsonrpc-handler b2deb3f8…90719、executor-edge 65f5122e…afa97。

每文件（7+6=13 摘除 `// @ts-nocheck` 各 1 行）错误分类与修复：
- T835(1)：unknown blob → `toMatchObject` 守卫；T836(0)、emailjs(0)、timing(1 void 真值判断→显式布尔断言)。
- T845(11)：mock.calls possibly-undefined → 新增带抛错守卫的 `lastQueryCall/findExecCall/lastExecSql` 助手（断言不变）。
- T848(5)：索引签名→`keyof` 数组；undefined/null url→集中 `as unknown as string` 并注 websocket-manager.ts:18 忽略入参。
- performance-optimization(6)：`querySelectorAll` 交叉 Mock 类型补 `mockReturnValue`；`mockWindow` 增 `IntersectionObserver` 字段，赋值处 `as unknown as typeof`。
- executor-edge/line202(各1)：`text.length`→`text?.length ?? 0`。
- jsonrpc-uncovered(14)/task-store(3)/jsonrpc-handler(1)：Part.kind/message 字面量加 `as const`；坏 parts:null 与坏 version 1.0 用单一 `as unknown as` 并注 types 行；三元 `as const`→显式联合类型。
- agent-registry(20，后增至含 nocheck 行5)：补必填 `lastHeartbeat`（types.ts:252），首例空 id 触发自动 UUID（agent-registry.ts register `agent.id || uuidv4()`）。
- 顺带修同分片既存错误（非 nocheck 文件，仍在本两目录内）：T1125(2) 补 FilterConfig.type/options；auth(1) handler 加参数类型；T1116(2) satisfies 补 timestamp；T904(2) 新增 `asMetadata` 助手注 types.ts:164；T1120(1) makeAgent 默认 role。

验收（实跑）：
1. `grep -rl "@ts-nocheck" src/lib/__tests__ src/lib/agents` → 0。
2. `node scripts/type-check-tests.mjs --only src/lib/__tests__ --check` → pass，0 错误（22.2s）；`--only src/lib/agents --check` → pass，0 错误（23.7s）。脚本 exit 经管道为 0，汇总 pass 1/fail 0。
3. `./node_modules/.bin/vitest run --retry=0 src/lib/__tests__ src/lib/agents` → 96 passed/4 failed 文件，3288 passed/28 failed 测试（3316，exit 1）。本批 18 文件单独复跑：18 passed，645 tests passed。本批外失败 4 文件 memory-leak/adaptive-learner-boundary/adaptive-learner-regression/agent-scoring；用 stash 回 HEAD 对其中 3 文件复跑（memory-leak+adaptive×2）：3 failed/21 failed，与全量一致，判定既存基线、无关本批（agent-scoring 未单独回 HEAD 复跑，列此存疑，属同簇 scheduler/core 文件未触碰）。

git diff --stat（仅本任务两目录 18 文件）：129 insertions(+), 98 deletions(-)。

声明：未 commit/push，未用 force/reset/clean；未改生产代码；未触碰 realtime/app/api/monitoring 等他目录；未新增 `as any`/`@ts-ignore`/`@ts-expect-error`，未删/弱化断言。
