# T-DISPATCH-2 验证报告：workflow executors 分支测试 T985

> 任务：验证 `src/lib/workflow/executors/__tests__/T985-executors-branches.test.ts`
> 工作区：`/root/.openclaw/workspace`
> 日期：2026-12-13
> 结论：**PASS（57/57，两遍全绿）**，无需任何源代码修复，未改动被测文件。

## 1. 被验对象

| 项 | 路径 | 状态 |
|---|---|---|
| 测试文件 | `src/lib/workflow/executors/__tests__/T985-executors-branches.test.ts` | 未跟踪（`??`），553 行，57 个 `it` 用例 |
| 被测代码 | `src/lib/workflow/executors/{start,end,condition,parallel,wait,agent}-executor.ts`、`registry.ts` | 已跟踪，无改动 |
| 历史报告 | `T985_报告.md`（仓库根目录） | 未跟踪（`??`），20095 字节，见 §4 归档建议 |

测试覆盖的 7 个 describe 块：StartNodeExecutor、EndNodeExecutor、ConditionNodeExecutor、ParallelNodeExecutor、WaitNodeExecutor、AgentNodeExecutor、NodeExecutorRegistry。断言钉住当前真实行为（含已记录的怪癖：Start/End 浅拷贝共享嵌套引用、Condition 语法错误回退 false 且 catch 不可达、Parallel logs 浅拷贝、Wait `duration=0` falsy 怪癖、Agent `timeout` 为延迟上限语义）。

亲自核对了 start/end/condition/parallel/wait/agent/registry 七个源文件，确认测试断言与源实现一致（如 condition 的 `label`/`branch` 双字段、wait 的负时长校验、agent 的 `__FORCE_FAIL__` 哨兵、`min(timeout ?? 100, 100)` 延迟，均与测试预期吻合）。

## 2. 运行命令与结果

限定单一测试文件，项目标准命令（`pnpm` + vitest，见 `package.json` 的 `test:run`）：

```bash
pnpm vitest run src/lib/workflow/executors/__tests__/T985-executors-branches.test.ts
```

结果（连跑两遍，均 exit 0）：

| 遍数 | Test Files | Tests | 结果 | 耗时(tests) |
|---|---|---|---|---|
| 第 1 遍 | 1 passed (1) | 57 passed (57) | 绿，exit 0 | 563ms |
| 第 2 遍 | 1 passed (1) | 57 passed (57) | 绿，exit 0 | 523ms |

原始输出摘要（第 2 遍）：

```
 RUN  v4.1.12 /root/.openclaw/workspace
 ✓ src/lib/workflow/executors/__tests__/T985-executors-branches.test.ts (57 tests) 523ms
 Test Files  1 passed (1)
      Tests  57 passed (57)
   Start at  16:39:54
EXIT_CODE:0
```

与根目录 `T985_报告.md` §3.1 记录的「主仓 57 passed，两遍全绿」一致；本次为独立复跑确认。

## 3. 失败与修复

- **失败：无。** 57/57 全部通过，无失败用例。
- **修改清单：无。** 未修改 `src/lib/workflow/executors/` 内任何源文件（`git diff --name-only -- src/lib/workflow/executors` 为空），未改动测试文件本身，未触碰 permutations/permissions 相关文件、`AGENTS.md`、`globals.css`（`AGENTS.md` 的已有修改为他方在制品，本任务未动）。
- 未执行任何 `git reset/clean/stash`，未跑全量测试套件，仅定向运行该单一文件两遍。

## 4. 根目录 `T985_报告.md` 归档检查

按 `docs/reports/README.md` 约定：

- `docs/reports/` 是唯一归档目录（「自 R187-D 起，根目录不再放置 `T*_报告.md`」，根目录为冻结状态）；
- 命名规范 §2.1：`T<编号>_<主题>_报告.md`，示例即 `T895_报告.md`、`T685_工作流执行器覆盖补齐_报告.md`。

**判断：`T985_报告.md` 应归档至 `docs/reports/`。** 它是典型的任务编号报告，命名本身符合 §2.1 格式，问题仅在于位置（根目录存量未迁移）。目前 `docs/reports/` 下不存在 T985 报告，未跟踪文件 `git ls-files` 中无 T985 记录，故不存在同名冲突（§2.3 轮次后缀消解不适用）。

建议迁移方式（本任务仅建议、不执行删除/移动）：

```bash
git mv "T985_报告.md" "docs/reports/T985_报告.md"   # 或 add 后 mv，因当前未跟踪需先 git add
node scripts/gen-docs-index.mjs --write
node scripts/gen-docs-index.mjs --check            # 确认 exit 0
```

注意：该文件当前未被 git 跟踪，`git mv` 前需先 `git add`；迁移须保留历史（`git log --follow` 可追溯），并刷新 `docs/INDEX.md` 自动索引区块。原文件位置请在迁移提交中保留改名映射记录。

## 5. 结论

| 项 | 结果 |
|---|---|
| 测试文件 | `src/lib/workflow/executors/__tests__/T985-executors-branches.test.ts` |
| 用例数 | 57 |
| 第 1 遍 | 57 passed，exit 0 |
| 第 2 遍 | 57 passed，exit 0 |
| 失败详情 | 无 |
| 源代码修改 | 无（executors 范围内外均未改） |
| `T985_报告.md` 归档 | 应按约定迁入 `docs/reports/T985_报告.md`（仅建议，未执行） |
| 本报告 | `docs/reports/T-DISPATCH-2-workflow-t985-verify-20261213.md` |
