# 代码优化审计报告 — 2026-12-12

- 工作区：`/root/.openclaw/workspace`
- 审计范围：`src/lib` 工具层快速扫描（只读为主，2 处低风险等价重构）
- 基线提交：`fc87ceef25 test: 收紧 export 与租户中间件测试类型契约`
- 约束遵守：未执行任何 `reset --hard` / `clean` / force 操作；未触碰工作区原有 12 个已修改文件与 4 个未跟踪文件（其他 worker 在制品）
- 改动前备份：`/tmp/audit-backup-20261212/{date.ts,common.ts}`（服务器临时目录，主仓无污染）

## 已实施的优化（2 处，均等价重构）

### 1. `src/lib/date.ts` — `formatTimeAgo` 魔法数字与重复除法

- 原代码：`60000 / 3600000 / 86400000` 三组魔法数字直接对同一 `diffMs` 重复整除三次。
- 改动：
  - 引入文件级常量 `MS_PER_MINUTE / MS_PER_HOUR / MS_PER_DAY`（定义在函数上方）。
  - 先以 `if (diffMs < MS_PER_MINUTE) return '刚刚'` 提前返回（覆盖原 `diffMins < 1` 分支，含未来日期负差值情形，结果严格一致），之后保证 `diffMs >= 0`，再由大单位向下推导 `diffDays → diffHours → diffMins`，避免三次独立大数除法。

### 2. `src/lib/common.ts` — `getTimeThreshold` / `formatDuration` 魔法数字

- 原代码：`60 * 1000`、`1000`、`60000` 散布在内联表达式中。
- 改动：引入 `MS_PER_MINUTE = 60_000`、`MS_PER_SECOND = 1_000` 并全量替换对应字面量，值与语义不变。

## 验证结果

| 项目 | 结果 |
| --- | --- |
| 等价性穷举（旧/新 `formatTimeAgo` 逻辑对比，含临界值 ±1ms 及 200,000 随机样本） | ✅ 全部一致（200,017 例） |
| `npx vitest run src/lib/date.test.ts src/lib/common.test.ts` | ✅ 2 文件 / **51 测试全过** |
| `npx tsc --noEmit --skipLibCheck src/lib/date.ts src/lib/common.ts` | ✅ 无报错 |
| `git diff --stat`（仅本次两文件） | `common.ts` +5/-4 左右量级，`date.ts` 小幅增删（见工作区 diff） |

未提交 git：改动已验证但保留在工作区供主代理 review 后决定提交（工作区还有其他 worker 的未提交改动，避免混杂）。

## 扫描发现但未改动的项（及原因）

1. **重复的 `sleep/delay` 私有方法遍布业务代码**（约 20+ 处 `new Promise(resolve => setTimeout(...))`，如 `SlackAlertService`、`EmailAlertService`、`HealthChecker`、`message-queue/consumers/consumer.ts` 等），而 `src/lib/utils/async.ts` 已有公共 `sleep()` 导出。
   - 未改原因：各处方法名称/可见性不一（`private` / `protected` / 公共 `PluginSDK.sleep`），且部分类被插件/外部以 `.sleep()` 接口调用；机械替换涉及多文件跨模块 import，属中风险批量变更，超出"小而低风险"边界。建议另行立项：统一转发到 `@/lib/utils/async` 的 `sleep`，逐文件跑对应单测。
2. **双 `memoize` API 外形相似但语义不等价**（`utils/async.ts` 同步缓存 vs `db/cache.ts` 异步专用）：`utils/async.ts` 内已有命名边界注释说明不可互换，本轮不动。
3. 大文件分布（供后续重构排期参考，非本次缺陷）：`src/lib/db/query-builder.ts`、`monitoring/optimized-anomaly-detector.ts`、`workflow/triggers.ts` 等均在千行以上，但无明确低风险切分点，不宜在审计中顺手大改。

## 风险与回滚

- 本次 2 处改动纯属常量提取与等价算术推导，无 API 签名变化、无行为变化。
- 回滚：直接以 `/tmp/audit-backup-20261212/` 中备份覆写两文件即可（或 `git diff` 反向应用）。
