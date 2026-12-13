# T1006 — T1005 遗留存量红灯收口（feedback / performance/report / ratings）（2026-12-13）

> 来源：`reports/t1005-enum-hardening-20261213.md` §3 遗留项 1/2。
> 原则：只修测试契约与隔离，不改生产鉴权、安全、限流或解析行为；
> 不通过放宽校验使测试变绿。

## 1. 改动清单（仅 3 个测试文件，无生产代码改动）

| 文件 | 修复 |
|---|---|
| `src/app/api/feedback/__tests__/route.test.ts` | 补 `detectSpam`、`resolveOptionalAuth` mock；列表查询补附件批量段返回值；POST 创建/图片用例补回读行；单条查询由对象改为数组行；PATCH 各用例补管理员 Bearer、存在性+回读两段行，并以 `mockResolvedValueOnce` 锁定普通用户 403；删除文件尾部并发误写残片，恢复合法结构。spam 用例由 CommonJS `require` 改为动态 import mocked 模块 |
| `src/app/api/performance/report/route.t746-coverage.test.ts` | 按同仓惯例 mock `requireBearerAuth` 成功，并新增未认证 401 锁定用例；其余空报表/period 用例在真实门控后继续断言原行为 |
| `src/app/api/ratings/__tests__/route.test.ts` | 新增 `resolveOptionalAuth`/`canAccessOwnedRecord` 的 token 映射 mock；5 处 `beforeEach` 由 `clearAllMocks` 改为 `resetAllMocks` 并重置 `queryRows/exec` 队列，消除 `mockReturnValueOnce` 残留与路由模块级 LRU 缓存跨用例污染 |

## 2. 验证方式与实跑输出（真实结果）

```bash
$ npx vitest run \
  src/app/api/feedback/__tests__/route.test.ts \
  src/app/api/performance/report/route.t746-coverage.test.ts \
  src/app/api/ratings/__tests__/route.test.ts
 Test Files  3 passed (3)
      Tests  66 passed (66)

$ pnpm run type-check
TSC_EXIT:0

$ git diff --check
# 无输出
```

分文件结果：feedback 27/27、performance/report 13/13、ratings 26/26。

## 3. 结论与遗留

- T1005 报告所称 feedback 13 例、performance/report 12 例存量红灯已清零；
- ratings 不再依赖修改生产代码：根因是测试隔离（once 队列 + 模块级缓存）与
  optional-auth mock 缺失，修复后 26/26 全绿；
- 工作区另有未跟踪巡检记录 `memory/2026-12-13-heartbeat-2117.md`，不在本单范围；
- `.github/KNOWN-TEST-FAILURES.md` 仍登记其它历史红灯，本单不扩大处理范围。
