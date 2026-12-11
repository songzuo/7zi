# T285 — 限流仪表板（rate-limit-dashboard）LIKE 通配符缺陷修复与回归

## 背景
`src/lib/rate-limit-dashboard/`（1233 行）上一轮 T272R/T278 已修过一批问题
（snake_case→camelCase 映射缺失、审计日志 NOT NULL 崩溃、时间戳倒退），commit `5a370af523`。

主管本轮亲自跑出的真实基线：

```
FAIL  src/lib/rate-limit-dashboard/__tests__/regressions.test.ts
 Test Files  1 failed | 11 passed (12)   ← 与 plugins/economy/log-aggregator 合跑
      Tests  17 failed | 484 passed (501)
```

其中 17 个失败**全部集中在 `regressions.test.ts`**，典型报错：

```
AssertionError: expected [ { …(12) }, { …(12) } ] to have a length of 1 but got 2
 ❯ regressions.test.ts:457  expect(res.items).toHaveLength(1)
     （search: 'a_b' 命中了 'a_b rule' 之外的第二条记录）
```

```
AssertionError: expected [ { …(12) }, { …(12) } ] to have a length of 0
 ❯ regressions.test.ts:438  expect(res.items).toHaveLength(0)
     （search: '_' 被当成 LIKE 单字符通配符，命中全部记录）
```

**根因方向**：搜索条件直接拼进 SQL `LIKE '%...%'`，没有转义 `%` `_` 与 ESCAPE 子句，
用户搜索里的 `_` 被当成单字符通配符 → 匹配过宽 → 结果集错误。

## 独占路径
`src/lib/rate-limit-dashboard/**` —— 其他子代理不得触碰此路径。

## 目标
1. 定位并修复 **LIKE 通配符未转义** 缺陷：
   - 转义 `\` `%` `_` 三个字符，并在 SQL 里加 `ESCAPE '\'`
   - 参数化仍要保留（不要拼注入风险）
   - 检查该目录内**所有**拼 LIKE 的位置，一并修（不只 search 字段）
2. 逐条处理其余 16 个失败，贴真实报错，逐条写清根因与处理（改实现 or 更新过期断言）。
3. 补齐该目录其余 Repository / 服务的覆盖（aim: 目录内测试全绿，新增用例 ≥15 个），
   重点覆盖此前未测的 query、聚合、分页、排序路径。
4. `npx vitest run src/lib/rate-limit-dashboard` 输出贴进报告。

## 铁律
- 禁止 `git add/commit/push/checkout/stash/reset`
- 禁止 `as any` / `@ts-ignore` / `@ts-expect-error` / `eslint-disable`
- 禁止改 lint / tsconfig / vitest 配置；`src/test/vi-mocks.ts` 已冻结
- 禁止改 `HEARTBEAT.md` / `state/**` / `memory/**` / `MEMORY.md` / `DEV_TASKS_*.md` / `T2*.md`
- 所有 shell 命令必须带 timeout
- 禁止弱化断言、禁止删用例、禁止 mock 到"什么都通过"
- 断言前先 grep 实现真实方法名与签名
- 收工前清理孤儿进程；收工前跑 `npx tsc --noEmit` 并贴结果
- **一次只发一个工具调用**

## 交付
报告文件 `T285_报告.md`（工作区根目录），含：17 个失败逐条根因与处理、LIKE 转义修复前后对照、新增用例清单、最终测试结果、`tsc --noEmit` 结果。
