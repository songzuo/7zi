# T999 — enum-param 守卫设计稿与原型验证报告（2026-12-13）

> 任务单：`docs/dev-task-20261213-R205-T996-999.md` T999 节
> 落盘文件（3 个新增，未改任何既有文件）：
> - `docs/PAGINATION-GUARD-DESIGN.md`（设计稿，选 `docs/` 而非 `scripts/` 是因其为设计文档而非脚本注释；
>   与 `scripts/check-numeric-parse.mjs` 头部「局限」分工：本稿定义第二类规则的判定标准与白名单格式）
> - `scripts/check-enum-param.prototype.mjs`（原型，只验证判定逻辑，**不得挂 CI、不得当正式检查器**）
> - `reports/t999-enum-param-guard-design-20261213.md`（本报告）

## 1. 依据

- T997 已落地的 `scripts/check-numeric-parse.mjs`：只读借鉴其头部注释风格、
  退出码约定（命中 1 / 参数错误 2 / 干净 0）、`--json` 输出形状；
- T998 审计报告 `reports/t998-query-param-enum-audit-20261213.md` §8 的 6 条规则命名
  （ENUM-Q01 cast-as-enum ～ ENUM-Q06 valid-cases）与存量摸底基数（名单外 9 处强转读取点）。

## 2. 验证方式与实跑输出（真实结果）

```bash
$ node scripts/check-enum-param.prototype.mjs --self-test
PASS  无校验强转命中 ENUM-Q01
PASS  includes 守卫不命中
PASS  常量直用不命中（非读取点）
PASS  注释中的强转不命中
PASS  逗号枚举强转命中 ENUM-Q02
PASS  switch 守卫不命中
self-test: 6/6 passed
SELFTEST_EXIT:0
```

覆盖任务单要求的 4 类样例（无校验命中、includes 不命中、常量不命中、注释不命中），
另加 Q02 split 强转与 switch 守卫共 6 例。

开发中实测问题（已修并记入设计稿 §8）：

1. 字符串内容剥离使字面量联合 cast 匹配失败（`'    ' | '   ' | null`）：改为原文窗口取参数名 + cast 判定；
2. `.map(…)` 回调含右括号时 `[^)]*` 截断误判 Q02：改为跨括号非贪婪匹配；
3. 尾随 `\b` 误伤联合字面量末尾：去掉词界断言（仍要求 cast 在读取后 4 行窗口内）。
最终复跑 6/6 全绿。

## 3. 遗留项

1. **正式版未落地**（按任务单禁令）：原型词法级判定有 §8 三条局限（变量级绑定不判定、
   动态别名/跨行强转不覆盖、回调括号深度），正式版须 AST 化或更强词法 + 变量级数据流，
   并照 T997 风格补测试（临时 fixture + 子进程跑 CLI）；
2. **挂 CI 未做**（与 T997 同口径，待主管决定）；
3. **存量台账**：正式版先以 warn 跑全库生成台账（T998 名单外 9 处 + 名单内附注文件），逐单转 error；
4. **处置口径待拍板**：敏感端点 400 / 列表端点回落，见设计稿 §7（本轮仅建议，未定调）。

## 4. 与同轮任务关系

- T997（`check-numeric-parse.mjs`）已入库，本原型未修改该文件（仅只读借鉴风格）；
- T998 结论已全部回填设计稿 §2/§8（规则命名、存量基数、正例台账）；
- T1000（`auth/audit-logs` P0 三件套）已先行代码修复，不依赖本脚本，见 `reports/t1000-audit-logs-enum-fix-20261213.md`。
