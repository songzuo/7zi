# 报告归档约定（docs/reports/）

> 本文件是 `docs/reports/` 的**归档规范入口**。自 R187-D 起，根目录不再放置 `T*_报告.md`；
> 所有任务报告一律写入本目录。

## 1. 唯一归档目录

| 目录 | 状态 | 说明 |
|---|---|---|
| `docs/reports/` | ✅ **唯一归档目录** | 新报告一律写这里；已被 `scripts/gen-docs-index.mjs` 纳入自动索引 |
| 仓库根目录 | ❌ **冻结** | 不再新增 `T*_报告.md`（R187-D 已把存量 280 篇迁入本目录） |
| `reports/`（根） | ⚠️ 历史存量，冻结 | 只进不出；见 `docs/reports/R186-D-repo-governance.md` §4 的后续批次规划 |
| `docs/process/task-reports/` | 过程流水账 | 过程类记录仍放这里，与本目录（正式报告）职责不同 |

治理依据：`docs/reports/R186-D-repo-governance.md` §4；执行记录：`docs/reports/R187-D-reports-archive-migration.md`。

## 2. 命名规范

### 2.1 任务编号报告（主力格式）

```
T<编号>_<主题>_报告.md
```

- `T<编号>`：三位任务号，仓库内全局唯一（历史最大约 `T939`，新任务续号）。
- `_<主题>_`：中文主题词，简洁自解释。
- `_报告.md`：固定后缀。

示例：`T895_报告.md`、`T685_工作流执行器覆盖补齐_报告.md`、`T640_权限与多租户覆盖补齐_报告.md`。

### 2.2 轮次报告（子代理审计/开发轮次）

```
R<轮次>-<字母>-<主题>.md
```

示例：`R186-D-repo-governance.md`、`R187-D-reports-archive-migration.md`。轮次号 + 字母标识派单角色
（A=方案/审计、B=实现、C=校验/收尾、D=治理等，以派单书为准）。

### 2.3 轮次后缀规则（冲突消解）

当目标目录下**已存在同名文件**时，禁止覆盖，按以下优先级处理：

1. **轮次后缀**：`T939_报告.md` → `T939_报告_R186.md`（在扩展名前插入 `_<轮次号>`）。
2. 仍冲突则追加主题区分：`T939_报告_R186-修订版.md`。
3. 任何情况下都**不得**用 `git mv -f` 覆盖已存在的历史报告；改名映射必须记入当轮报告的「改名映射表」。

## 3. 迁移规范

- 报告迁移**必须使用 `git mv`**，保留文件历史（`git log --follow` 可追溯）。
- 迁移后必须运行 `node scripts/gen-docs-index.mjs --write` 刷新 `docs/INDEX.md` 自动区块，
  再跑 `--check` 确认 `exit 0`；CI 亦以此校验索引漂移。
- 分批提交（建议每批 ≤ 60 个文件），每批一个独立 commit，便于回滚。

## 4. 校验命令

```bash
# 索引一致性校验（CI 门禁）
node scripts/gen-docs-index.mjs --check

# 刷新 INDEX 自动区块
node scripts/gen-docs-index.mjs --write
```

## 5. 轮次报告索引

本区块按轮次列出各派单（cron/主管）的报告占位，以便主管收尾时统一核对。

### R288（2026-12-19，cron `de175e7e-7729-45c0-a48f-252540f24741` 08:13 触发）

| 报告文件 | 主题 | 负责路 | 状态 | 关联任务书 |
|---|---|---|---|---|
| `docs/reports/2026-12-19-R288-A-auth-service-fix.md` | auth/service.ts expiresAt 类型修复 | A 路 Bug 修复 | 占位 | `DEV_TASKS_20261219_0813_R288.md` |
| `docs/reports/2026-12-19-R288-B-idempotency-middleware-tests.md` | with-idempotency-key 中间件测试 | B 路 测试编写 | 占位 | `DEV_TASKS_20261219_0813_R288.md` |
| `docs/reports/2026-12-19-R288-C-docs-update.md` | 文档更新（本任务书 + 报告索引） | C 路 文档更新 | 占位 | `DEV_TASKS_20261219_0813_R288.md` |

