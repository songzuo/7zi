# 任务3【测试编写 + 文档更新】（2026-12-09）

## 约束遵守

- 只新建文件：`scripts/dev-task-health-summary.test.mjs`、`docs/dev-tasks/2026-12-09-task3-tests-and-docs.md`。
- 未修改任何已修改文件，未 discard/reset，未 commit/push。
- `7zi-frontend/src/core/utils/utils.ts` 在 `git status` 中为已修改（M），按任务指示避开。

## 测试选择与说明

初查时并行脚本 `scripts/dev-task-health-summary.mjs` 尚未生成，因此先按回退方案针对现有未修改的纯工具模块编写测试：

- `src/lib/utils/math.ts` — `git status` 干净、无 I/O，Node 22 可直接 `import` TS：测 `clamp`/`mapRange`/`lerp`。
- `src/lib/utils/format.ts` — 同上：测 `formatFileSize`/`formatNumber`。

随后并行脚本已生成，测试已同步强化：第一个用例实际运行 `node scripts/dev-task-health-summary.mjs --json`，断言 JSON 合法且字段符合实际输出：`generatedAt`（ISO 时间）、`repoRoot`、`node.version`、`system.hostname/cpuCount`、`memory.totalBytes/usedPercent`、`disk.totalBytes/usedPercent`、`git.isGitRepo/branch/totalChanged/modified/untracked`。

## 实际运行记录

### 1) 新测试

命令：`node --test scripts/dev-task-health-summary.test.mjs`

结果：**5 pass / 0 fail / 0 skipped**（exit 0）

- ok 1 dev-task-health-summary --json 输出合法且包含预期字段
- ok 2 math.clamp 边界行为
- ok 3 math.mapRange / lerp 线性映射
- ok 4 format.formatFileSize 常见单位与非法输入
- ok 5 format.formatNumber 千分位与负数/小数

附：脚本 `--json` 抽样字段（2026-12-09T10:18:57Z）：`git.totalChanged=584, modified=210, untracked=373`，`disk.usedPercent=74.1`，`memory.usedPercent=44.4`。

### 2) 现有相关测试（仅运行，未修改）

命令：`npx vitest run src/lib/utils-core.test.ts src/lib/validation/validators.test.ts`

结果：**Test Files 1 failed | 1 passed (2)；Tests 1 failed | 135 passed (136)**，Duration 7.53s。

唯一失败（既有在制品问题，非本次引入）：

- `src/lib/utils-core.test.ts:38` `createAppError > should create error with message only`
  - 期望 `error.statusCode` 为 `undefined`，实际 `500`（`AssertionError: expected 500 to be undefined`）。

## 待补覆盖建议清单

1. **修复/对齐上述 1 个失败用例**：确认 `createAppError` 无 statusCode 时应默认 500 还是留 undefined，并同步实现或断言（该文件属他人在制品，本任务未动）。
2. **`src/lib/utils/*` 其余纯模块**：`array.ts`、`async.ts`（debounce/throttle 需 fake timers）、`id.ts`、`clone.ts`、`validation.ts`、 `src/lib/validation/helpers.ts|form-validator.ts` 目前仅有零星覆盖，建议批量补 `node:test`/vitest 表驱动用例。
3. **`scripts/dev-task-health-summary.mjs` 边界**：非 git 目录、`--json` 之外无参数模式、stat 失败回退路径；建议增加 `--json` 快照结构测试（已含基础字段断言，可进一步锁定类型）。
4. **脚本类工具**：`scripts/check-bundle-size.mjs`、`check-i18n-keys.mjs`（均为未修改纯脚本）无自动化测试，建议以子进程 + 临时目录夹具补冒烟测试。
5. **已修改文件恢复后补测**：`7zi-frontend/src/core/utils/utils.ts` 等待其在制品落地后，再补 `cn/deepClone` 等用例，避免与在制品冲突。
