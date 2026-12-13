# T953 · CI 门禁软化治理报告

**生成时间**: 2026-12-13 10:40 (Asia/Shanghai)
**范围**: 根仓 `.github/workflows/` + `7zi-frontend/.github/workflows/` 全部 workflow
**产物**: `CI-GATE-REGISTRY.json`（SSOT）、`CI-GATE-REGISTRY.md`（自动生成台账）、`scripts/ci/*`

---

## 1. 执行摘要

本仓 CI 共有 **38 处 `continue-on-error: true`** 软门禁，分布在 **9 个 workflow 文件**。
全部条目已登记入台账，并由校验脚本 `scripts/ci/gate-registry-check.cjs` 与 workflow 实际状态逐条比对，
**当前 0 处漏登记**。

> 本轮**未改动任何 `continue-on-error` 取值**。收紧门禁会让流水线立即转红，属破坏性变更，
> 须经主人批准后逐条进行（见第 5 节路线图）。

---

## 2. 关键修正：统计口径此前失真

首次扫描得到的条目数是 **43**，与实际 **38** 相差 5。根因是解析器把**注释行**当成了真实门禁：

```yaml
# 所以：continue-on-error，红也只在 Step Summary 里留证，不判红流水线。
```

这类注释在 workflow 中有 5 处（`performance-audit.yml:272`、`security-scan-daily.yml:270` 等），
文本含 `continue-on-error: true` 字样，但并非门禁步骤。修正方式：在解析与校验两侧统一排除注释行。

此外，手工誊抄的 `CI-GATE-REGISTRY.md` 存在多处漂移（行号重复、序号跳号、条目数 43、job 名恒为 unknown），
已改为**由脚本从 JSON 单向生成**，杜绝人工誊抄失真。

### 修正前后对照

| 项 | 修正前 | 修正后 |
|---|---|---|
| 条目数 | 43（含 5 处注释误计） | **38**（与实际一致） |
| job 名 | 绝大多数 `unknown` | 精确到 job key（`lint` / `test-unit` / `secrets` …） |
| step 名 | 常被相邻 step 抢走 | 精确归属本 step |
| command | 常取到 block scalar 首行 `set -uo pipefail` | 取该 step 首个实质命令 |
| 台账来源 | 人工誊抄 | 脚本生成（JSON → MD） |
| 校验 | 无 | `ci:gate:check`，负向测试通过（注入假门禁 → exit 1） |

---

## 3. 分布明细

| Category | 数量 | 主要来源 |
|---|---|---|
| Unit Tests | 8 | `ci.yml` test-unit / test-nested-frontend、`tests.yml` |
| Other | 8 | 各 job 的产物上传 / 镜像构建等非判红步骤 |
| Code Quality (Lint) | 6 | `ci.yml` lint job（ESLint / format:check / typecheck） |
| Secret Scan | 5 | `security-scan-daily.yml`（Snyk / TruffleHog / gitleaks） |
| E2E Tests | 4 | `ci.yml` test-e2e、`tests.yml`、`v191-e2e-tests.yml` |
| Performance Audit | 4 | `performance-audit.yml`（Lighthouse） |
| Dependency Scan | 3 | `security-scan-daily.yml`、`security.yml`、`7zi-frontend/ci.yml` |
| **合计** | **38** | 9 个 workflow 文件 |

---

## 4. 使用方式

```bash
# 重新生成台账（JSON + MD）
pnpm run ci:gate:gen

# 校验台账与 workflow 实际状态一致（可进 CI）
pnpm run ci:gate:check
```

`ci:gate:check` 退出码语义：`0` = 全部登记且一致；`1` = 存在未登记或条目数不符，
输出具体 `文件:行号 (step 名)`，供补录时定位。

---

## 5. 收紧路线图（待主人批准后逐条执行）

> 原则：**一次只改一条**，每条改完必须观察一轮 CI 结果，确认未引入新的红。
> 软门禁的存在几乎都对应一段明确的历史原因（见各 workflow 就地注释），
> 收紧前须确认该原因是否已消除。

| 优先级 | 目标 | 条目 | 前置条件 |
|---|---|---|---|
| P1 | Code Quality：ESLint / format:check / typecheck | 6 | 先收敛 lint 范围至 `src/`（当前全仓扫含临时脚本，实测 410 errors / 1375 warnings 既有积压），见 `.github/KNOWN-TEST-FAILURES.md` |
| P2 | Dependency Scan：pnpm audit / npm audit | 3 | 确认当前无 high 级漏洞（`cron-reports/dependency-audit.md` 结论为无已知漏洞） |
| P3 | Secret Scan：TruffleHog / gitleaks / Snyk | 5 | 确认凭据全量轮换已完成，再把软门禁改硬 |
| P4 | Performance Audit：Lighthouse | 4 | 需先消除已知 runtimeError（i18n MISSING_MESSAGE 已修，需复测 NO_FCP 归零） |
| P5 | Unit / E2E Tests | 12 | 依赖 P1 完成；测试本身须先全绿 |

---

## 6. 遗留说明

- `other` 类 8 条多为「产物上传」「镜像构建」等步骤，即便失败也不应判红流水线，
  收紧价值低，建议长期保留软门禁。
- 7zi-frontend 子仓的 3 个 workflow 独立于根仓流水线，CI 推送策略不同，收紧时需分别评估。
