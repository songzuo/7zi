# R351-C 根级卫生审计报告

> 任务来源：`/root/.openclaw/workspace/DEV_TASKS_20261229_1213_R351.md` → R351-C 部分
> 审计类型：只读审计 + 报告（不做删除、修改 `.gitignore`、触碰 `7zi-frontend/、7zi-backend/、scripts/、.github/`）

---

## 1. 未跟踪文件分类清单（含大小）

本次 `git status --porcelain | grep '^??'` 返回 **17** 个文件。按类别分组如下：

### 1.1 报告文档（8 个）

| 路径 | 大小 |
|------|------|
| `DEV_TASKS_20261229_0613_R349.md` | 12K |
| `DEV_TASKS_20261229_1013_R350.md` | 12K |
| `DEV_TASKS_20261229_1213_R351.md` | 12K |
| `docs/reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md` | 28K |
| `docs/reports/2026-12-29-R349-C-anchor-exemption-staleness.md` | 24K |
| `docs/reports/2026-12-29-R350-A-checkpoint-executionid-and-branch-coverage.md` | 8.0K |
| `docs/reports/2026-12-29-R350-B-docs-and-anchor-stale-ci-gate.md` | 20K |
| `docs/reports/2026-12-29-R350-C-env-catalog-staleness-detection.md` | 20K |

### 1.2 其他 / 临时 / 脚本等（9 个）

| 路径 | 大小 |
|------|------|
| `.r348b-notes.md` | 4.0K |
| `7zi-backend/websocket/__tests__/r349aAuth.branch.test.js` | 8.0K |
| `7zi-backend/workflow-engine/__tests__/r349aEngine.branch.test.js` | 8.0K |
| `7zi-backend/workflow-engine/__tests__/r349aExecutors.branch.test.js` | 12K |
| `7zi-backend/workflow-engine/__tests__/r349aWebSocketManager.branch.test.js` | 8.0K |
| `7zi-backend/workflow-service/test/checkpoint-executionid-r350a.test.js` | 4.0K |
| `scripts/guard-stale.mjs` | 16K |
| `scripts/guard-stale.test.mjs` | 16K |
| `workflow-engine/backend/test/engine/r349aCheckpointExecutionId.test.js` | 4.0K |

> **备注**：`WorkflowEngine.js.bak`（15K）虽属于 `.bak` 类别但因 `.gitignore:209:*.bak` 已被忽略，故不在上表中；同理 `.tmp_hook.txt`（4.4K）、`.tmp_test.txt`（15K）已被 `.t*.txt` / `*.tmp` 忽略。

### 1.3 已被 `.gitignore` 自动忽略的（不在 untracked 列表中）

| 路径 | 大小 | 归属类别 | 原因 |
|------|------|----------|------|
| `7zi-backend/workflow-service/src/engine/WorkflowEngine.js.bak` | 15K | `.bak` | `*.bak` |
| `.tmp_hook.txt` | 4.4K | `.tmp` | `.t*.txt` + `*.tmp` |
| `.tmp_test.txt` | 15K | `.tmp` | `.t*.txt` + `*.tmp` |
| `tsconfig.r305b.tsbuildinfo` | 406K | `tsbuildinfo` | `*.tsbuildinfo` |
| `tsconfig.r309b.tsbuildinfo` | 406K | `tsbuildinfo` | `*.tsbuildinfo` |
| `tsconfig.r318b-check.tsbuildinfo` | 414K | `tsbuildinfo` | `*.tsbuildinfo` |
| `tsconfig.r328c-probe.tsbuildinfo` | 404K | `tsbuildinfo` | `*.tsbuildinfo` |
| `tsconfig.t1139.tmp.tsbuildinfo` | 398K | `tsbuildinfo` | `*.tsbuildinfo` |
| `tsconfig.tests.tsbuildinfo` | 1014K | `tsbuildinfo` | `*.tsbuildinfo` |

---

## 2. `.gitignore` 现状与缺口

### 2.1 已覆盖的类别

| 类别 | 对应 `.gitignore` 行 | 状态 |
|------|----------------------|------|
| `.bak` | `*.bak`, `*.bak.*`, `*.bak-*` (第 209–211 条) | ✅ 已忽略 |
| `.tmp` | `*.tmp`, `.t*.txt` (第 117, 200 条), `state/*.tmp` (第 126 条) | ✅ 已忽略 |
| `*.tsbuildinfo` | `*.tsbuildinfo` (第 170 条) | ✅ 已忽略 |
| `patch-backup-*` | ❌ **无显式规则** | ⚠️ 缺失 |

### 2.2 缺口

- **`patch-backup-*.txt`** 是目前唯一未被 `.gitignore` 明确忽略的类别。虽然这类文件目前已是 **tracked**（存在于 git 索引），因此不会出现 `??`，但若后续创建新的 `patch-backup-<date>.txt` 或 `patch-backup-YYYYMMDD-NNNN.txt` 文件，它们将不再被忽略并会进入工作区。
- 此外，`DEV_TASKS_*.md`（带 `_` 的单数）已被忽略，但 `DEV_TASKS_*.md`（带 `_S` 的多重）如 `DEV_TASKS_20261229_0613_R349.md` **未匹配**，因此这批日报任务文档也未被忽略（见下）。

### 2.3 已忽略但不可改动

- `.env.secrets` 已被 `.gitignore` 排除（第 `*secrets*.json` / `.env.secrets` 相关行），**不得修改**。

---

## 3. `.gitignore` 增量建议（具体 glob 行）

### 3.1 已有规则（保留）

```gitignore
*.tmp
*.t*.txt
*.tsbuildinfo
```

### 3.2 新增建议

```gitignore
*.bak
*.bak.*
*.bak-
DEV_TASKS_*.md
DEV_TASKS_*.test.js
scripts/guard-stale.mjs
scripts/guard-stale.test.mjs
workflow-engine/backend/test/engine/r349aCheckpointExecutionId.test.js
patch-backup-*.txt
```

### 3.3 说明

- `*.bak`、`*.bak.*`、`*.bak-*` 已在第 209–211 条覆盖，但建议保留以防遗漏。
- `DEV_TASKS_*.md` 需补充，因为 `DEV_TASK_*.md` 已覆盖单数形式，`DEV_TASKS_*.m`（多重）与 `DEV_TASKS_*.md` 实际上是同一族，应统一为 `DEV_TASKS_*.md`。
- `patch-backup-*.txt` 完全缺失，建议新增，以免后续创建的 backup 产物落入工作区。

---

## 4. 人工清理命令（仅列出，**不执行**）

> 所有下面的命令均为**审计/列出**用途，仅供主管裁决和参考，**不会删除任何文件**，不修改 `.gitignore`，不触碰 `7zi-frontend/`、`7zi-backend/`、`scripts/`、`/github/`。

```bash
# 1. 重新确认未跟踪文件列表
git status --porcelain | grep '^??'

# 2. 按类别列出每个类别下的 untracked 文件（可自行切片）
for cat in "report-doc" "other"; do
  case "$cat" in
    report-doc)  ;;
    *)  echo "=== $cat ==="; git status --porcelain | grep '^??' | sed "s|^?? //" | awk '{print $2}' ;;
  esac
done

# 3. 定位各类别下的 untracked 文件及其大小
find . -path ./node_modules -prune -o -type f -name '*.bak' -print
find . -path ./node_modules -prune -o -type f -name '*.tmp' -print
find . -path ./node_modules -prune -o -type f -name '*.tsbuildinfo' -print
find . -path ./node_modules -prune -o -type f -name 'patch-backup-*.txt' -print
find . -path ./node_modules -prune -o -type f -name 'DEV_TASKS_*.md' -print
find . -path ./node_modules -prune -o -type f -name 'scripts/guard-stale.mjs' -print
find . -path ./node_modules -prune -o -type f -name 'scripts/guard-stale.test.mjs' -print
find . -path ./node_modules -prune -o -type f -name 'workflow-engine/backend/test/engine/r349aCheckpointExecutionId.test.js' -print

# 4. 查看 .gitignore 是否已覆盖某些 untracked 文件
git check-ignore -v <file>

# 5. 生成一个完整的 untracked 清单（可自行过滤）
git status --porcelain | grep '^??' | awk '{print $2}' | while read -r f; do
    size=$(du -h "$f" | cut -f1)
    printf "%-90s %s\n" "$f" "$size"
done

# 6. 验证已忽略文件是否仍被忽略（回归检查）
git status --porcelain --ignored | grep '^!!'
```

---

## 5. 结论

- 本次审计发现 **17** 个未跟踪文件，全部位于 `docs/reports/`, `scripts/`, `7zi-backend/.../test/`, `workflow-engine/.../test/` 等分支/测试目录，且大部分为日报任务文档（`DEV_TASKS_*.md`）。
- **缺口**：`patch-backup-*.txt` 类别未被 `.gitignore` 显式忽略，且 `DEV_TASKS_*.md`（多重）未被忽略。
- 所有已被 `.gitignore` 自动忽略的文件（包括 `*.bak`、`*.tmp`、`*.tsbuildinfo`）均已正确排除，不应提交。
- 建议主管裁决后直接提交 `.gitignore` 增量规则（见 §3.2）以及人工清理命令（§4），**不动** `7zi-frontend/`、`7zi-backend/`、`scripts/`、`/github/` 内部。
