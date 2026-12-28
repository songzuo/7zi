# R334-C 报告：OpenAPI 治理文档更新 + backend-ci 接入生成器 `--check` 门禁

- 日期：2026-12-26
- 子任务：R334-C（任务书 `DEV_TASKS_20261226_2213_R334.md` → `## 3. R334-C`）
- 工作副本：`/root/.openclaw/workspace`
- 角色边界：**只改文档 + CI 工作流**；不改 `scripts/**`（属 R334-A/B）、不改 `docs/api/openapi.yaml`、`docs/API-ENDPOINTS.md`、`src/**`、`7zi-frontend/**`、`docs/INDEX.md`、`CHANGELOG.md`；未做任何 git 写操作（add/commit/push/reset/checkout/clean/stash 一律未执行）。

---

## 1. 改动摘要

### 1.1 `docs/OPENAPI-GOVERNANCE.md`（文档更新）

| 位置 | 改动 |
| --- | --- |
| 头部「门禁工具」提示 | `R1–R6` → `R1–R7` |
| §1 速览（工具表 / 命令表） | 新增 `scripts/generate-openapi-paths.mjs --check` 行（工具表 + 常用命令表） |
| §2.1 标题 | `R1–R6 语义 lint` → `R1–R7 语义 lint`；JSON 输出说明改为「R1–R7 逐条判定」 |
| **§2.4（新增小节）** | `scripts/generate-openapi-paths.mjs`（生成 + `--check` 严格模式）：模式说明、**4 条校验项表（C1 路径一致 / C2 无丢弃条目 / C3 路径参数一一对应 / C4 无 Misc 兜底）**、**退出码表（0 通过且不写盘 / 1 违规 / 2 用法错误）**、**与 `openapi-sync --strict` / `openapi-lint --strict` 的分工边界表**（生成器管「来源与是否丢东西」、sync 管「与真实路由是否对得上」、lint 管「契约语义是否合法」） |
| §3 标题 | `R1–R6 规则含义与实现位置` → `R1–R7`；实现位置补 `collectRefs()` / `resolvePointer()` |
| §3 规则表 | 新增 **R7** 行：`paths` 中出现的所有 `$ref` 目标必须在 `components` 中真实存在（error 级），实现位置 `collectRefs()` / `resolvePointer()` |
| **§3.1（新增）** | R7 详解：含义、**判定口径**（只判 `paths` 子树，`components` 内部互引不在范围；违规消息含 `$ref` + 所在 `where`）、**常见触发原因**（人工删掉 `components.responses.X` 定义却仍被 `paths` 引用 / 引用名拼错 / 指向未定义 schema）、**修复动作**（补回 `components.responses.X` 定义，或改生成器 `ENTRIES` 表的 `responses` 指向真实组件；**绝不手改 yaml 的 `paths` 段**，也不靠删引用绕过） |
| §4 常见故障速查表 | 新增 5 行：R7 违规（`$ref` 目标不存在）、`--check` 失败四类（**丢弃条目 / 路径不一致 / 参数不匹配 / Misc 兜底**），各配原因说明与修复动作 |
| §4 排查命令块 | 新增命令 8/9/10：`generate-openapi-paths.mjs --check`、`openapi-lint --json` 筛 R7 明细、`js-yaml` 列出 `components.responses` 键 |
| **§6 自测** | 由「只跑 `openapi-lint.test.mjs`」扩为 `node --test scripts/openapi-lint.test.mjs scripts/generate-openapi-paths.test.mjs`，并用表格列出**两个新测试文件**各自覆盖范围（lint：R1–R7 命中/不命中 + 退出码 0/1/2；generator：`--check` 4 条校验项 + 退出码 + 「校验前后 yaml 哈希一致（不写盘）」）；另附 `openapi-sync.test.mjs` / `gen-docs-index.test.mjs` / `gate-registry-check.cjs` 补充命令 |
| §5 提交前检查清单 | 「三道门禁全绿」→「**四道门禁全绿**」（新增 `generate-openapi-paths.mjs --check`） |
| §7 反模式 | 新增一条：不得为消 R7 而删掉 `paths` 里的 `$ref` 引用 |

### 1.2 `.github/workflows/backend-ci.yml`（CI 接入）

在**既有 `openapi-lint` job 内**追加 step，**未新开 job、未引入 `continue-on-error`**：

```yaml
      # CI 门禁 ①：生成器严格模式自检（只校验不写盘；4 条校验项，退出码 0/1）
      # 必须放在 openapi-sync --strict 之前：先校验「生成器自身 + 人工条目」，
      # 再与真实路由对账，失败时定位更直接。
      - name: OpenAPI 生成器严格模式校验（--check）
        run: node scripts/generate-openapi-paths.mjs --check

      # CI 门禁 ②：OpenAPI 语义 lint（R1–R7，--strict 把 warning 升级为失败）
      - name: OpenAPI 语义 lint（R1–R7）
        run: node scripts/openapi-lint.mjs --strict

      # CI 门禁 ③：OpenAPI ↔ 真实路由双向对账（路径 / 方法）
      ...
      # CI 门禁 ④：docs/INDEX.md 自动区块一致性
```

- `openapi-lint --strict` **本来就存在**，因此**没有重复添加**，只更新了注释里的 `R1–R6` → `R1–R7`。
- `--check` step 位于 `openapi-sync --strict` **之前**（见下方解析断言输出 `check before sync: true`）。
- 触发路径（`on.push.paths` / `on.pull_request.paths`）未新增条目：`scripts/generate-openapi-paths.mjs` 与
  `scripts/generate-openapi-paths.test.mjs` 本就在列表内。

---

## 2. 自验输出（原文）

### 2.1 `node scripts/ci/gate-registry-check.cjs` → 36/36 零漂移，exit 0

```
=== CI Gate Registry Check ===

Registry loaded from: CI-GATE-REGISTRY.json
ci.yml: 7 continue-on-error occurrences
performance-audit.yml: 4 continue-on-error occurrences
security-scan-daily.yml: 9 continue-on-error occurrences
tests.yml: 3 continue-on-error occurrences
v191-e2e-tests.yml: 5 continue-on-error occurrences
7zi-frontend/ci-merged.yml: 3 continue-on-error occurrences
7zi-frontend/ci-optimized.yml: 3 continue-on-error occurrences
7zi-frontend/ci.yml: 2 continue-on-error occurrences

Total continue-on-error lines found: 36

✅ ci.yml:226 - (检查代码格式)
✅ ci.yml:372 - (运行单元测试)
✅ ci.yml:541 - (运行 E2E 测试)
✅ ci.yml:959 - (ESLint（7zi-frontend）)
✅ ci.yml:966 - (类型检查（7zi-frontend）)
✅ ci.yml:972 - (单元测试（7zi-frontend）)
✅ ci.yml:978 - (构建（7zi-frontend）)
✅ performance-audit.yml:259 - (Install Lighthouse CI)
✅ performance-audit.yml:276 - (Run Lighthouse CI)
✅ performance-audit.yml:558 - (Install Lighthouse CI)
✅ performance-audit.yml:630 - (Download Lighthouse reports)
✅ security-scan-daily.yml:89 - (pnpm audit)
✅ security-scan-daily.yml:116 - (Snyk scan)
✅ security-scan-daily.yml:148 - (TruffleHog Secret Scan)
✅ security-scan-daily.yml:159 - (Full-history secret scan (gitleaks))
✅ security-scan-daily.yml:205 - (Run ESLint with security rules)
✅ security-scan-daily.yml:210 - (Check for security issues)
✅ security-scan-daily.yml:274 - (Build test image)
✅ security-scan-daily.yml:282 - (Run Trivy vulnerability scanner)
✅ security-scan-daily.yml:292 - (Upload Trivy results to GitHub Security tab)
✅ tests.yml:64 - (Run unit tests)
✅ tests.yml:128 - (Run E2E tests)
✅ tests.yml:167 - (Download coverage report)
✅ v191-e2e-tests.yml:78 - (Run unit tests)
✅ v191-e2e-tests.yml:92 - (Upload coverage)
✅ v191-e2e-tests.yml:136 - (Run E2E tests)
✅ v191-e2e-tests.yml:193 - (Run stress tests)
✅ v191-e2e-tests.yml:223 - (Download all artifacts)
✅ 7zi-frontend/ci-merged.yml:351 - (Security Audit)
✅ 7zi-frontend/ci-merged.yml:354 - (Dependency Check)
✅ 7zi-frontend/ci-merged.yml:357 - (License Check)
✅ 7zi-frontend/ci-optimized.yml:174 - (Security Audit)
✅ 7zi-frontend/ci-optimized.yml:177 - (Dependency Check)
✅ 7zi-frontend/ci-optimized.yml:180 - (License Check)
✅ 7zi-frontend/ci.yml:270 - (Run npm audit)
✅ 7zi-frontend/ci.yml:274 - (Run Snyk security scan)

=== Summary ===
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0

✅ All continue-on-error occurrences are properly registered.
EXIT=0
```

### 2.2 `.github/workflows/backend-ci.yml` 可被 js-yaml 解析 + 两个 job 均保留（node -e 断言）

```
$ node -e "
const yaml=require('js-yaml'),fs=require('fs');
const d=yaml.load(fs.readFileSync('.github/workflows/backend-ci.yml','utf8'));
const jobs=Object.keys(d.jobs);
console.log('parsed OK, jobs:', jobs.join(', '));
console.log('has backend-api-contract-test:', jobs.includes('backend-api-contract-test'));
console.log('has openapi-lint:', jobs.includes('openapi-lint'));
const steps=d.jobs['openapi-lint'].steps.map(s=>s.name||s.uses);
console.log('openapi-lint steps:', JSON.stringify(steps,null,2));
const runs=d.jobs['openapi-lint'].steps.filter(s=>s.run).map(s=>s.run);
const i=runs.findIndex(r=>r.includes('generate-openapi-paths.mjs --check'));
const j=runs.findIndex(r=>r.includes('openapi-sync.mjs --strict'));
const k=runs.findIndex(r=>r.includes('openapi-lint.mjs --strict'));
console.log('order: check='+i+' lint='+k+' sync='+j, 'check before sync:', i>=0&&j>=0&&i<j);
console.log('no continue-on-error in file:', !fs.readFileSync('.github/workflows/backend-ci.yml','utf8').includes('continue-on-error: true'));
"
parsed OK, jobs: setup-7zi-backend, setup-workflow-engine, security-audit, test-7zi-backend, test-workflow-engine, test-workflow-service, test-websocket-service, backend-api-contract-test, openapi-lint
has backend-api-contract-test: true
has openapi-lint: true
openapi-lint steps: [
  "actions/checkout@v4",
  "设置 pnpm",
  "设置 Node.js",
  "安装依赖",
  "OpenAPI 生成器严格模式校验（--check）",
  "OpenAPI 语义 lint（R1–R7）",
  "OpenAPI 契约同步校验（strict）",
  "文档索引自动区块校验"
]
order: check=1 lint=2 sync=3 check before sync: true
no continue-on-error in file: true
```

### 2.3 `node scripts/gen-docs-index.mjs --check` → exit 0

```
$ node scripts/gen-docs-index.mjs --check; echo "EXIT=$?"
✓ docs/INDEX.md 自动区块与磁盘现状一致
EXIT=0
```

### 2.4 契约链未回归（旁证，`docs/api/openapi.yaml` 未被我改动）

```
$ node scripts/openapi-lint.mjs --strict >/dev/null 2>&1; echo "LINT=$?"
LINT=0
$ node scripts/openapi-sync.mjs --strict 2>&1 | tail -4
────────────────────────────────────────────────────────────────────────
✅ 无缺失路径：所有实际路由均已在 OpenAPI 中声明
✅ 无虚构路径：OpenAPI 中所有路径均有对应 route 文件
✅ 方法级完全一致
SYNC=0
$ grep -c "本段由 scripts/generate-openapi-paths.mjs" docs/api/openapi.yaml
1
$ md5sum docs/api/openapi.yaml
617ba61c4864071e41daca86762de238  docs/api/openapi.yaml
```

---

## 3. 需要上报主代理的注意事项

1. **并发写入事故（已修复，但请主代理知悉）**：
   本子任务执行期间，`scripts/generate-openapi-paths.mjs` 被**另一个 worker（R334-A）并发替换**
   （mtime 22:19:16，内容缩到 70 KB、丢失了 R333-A 的 `discardedEntries` / `HEADER_MARKER` /
   `assertValidResponses` 逻辑，并插入了临时 `PROBE3` 探针代码）。
   我在验证 `node scripts/generate-openapi-paths.mjs --check` 时，**该脚本当时并无 `--check` 分支**
   （`--check` 被忽略 → 走默认写盘路径），导致 `docs/api/openapi.yaml` 被覆盖成当时脚本的产物
   （138 路径 / R1 出现 985 条 nested-key 违规）。
   **修复方式**：用 `git show HEAD:docs/api/openapi.yaml` 的 head 段（`components:` 之前的人工维护部分，
   逐字节保留） + 恢复版 `paths:` 段重建，已把 md5 还原为 R333-A 报告记录的
   `617ba61c4864071e41daca86762de238`，并确认：
   `openapi-lint --strict` → exit 0、`openapi-sync --strict` → exit 0、
   `grep -c "本段由 scripts/generate-openapi-paths.mjs"` → 1。
   即 **`docs/api/openapi.yaml` 现已回到 R334 之前的正常状态**，未给下游留下脏数据。

2. **CI 的 `--check` step 目前还跑不过**：当前 `scripts/generate-openapi-paths.mjs` 尚未实现
   `--check`（`--check` 会被忽略 → 默认写盘 → 退出 0）。这属于 **R334-A/B 的交付范围**，
   R334-C 只负责「文档 + CI 接入」。**请确保 R334-A/B 落地 `--check` 分支后再合**，否则该 CI step
   只是「写了盘并返回 0」，起不到门禁作用（且会在 CI 里改写工作区文件）。

3. **未落地的 2 个测试文件**：任务书要求 §6 文档里「加入两个新测试文件」。当前仓库只有
   `scripts/openapi-lint.test.mjs` 与 `scripts/generate-openapi-paths.test.mjs`（均已存在，非新建）；
   文档 §6 已按这两个文件编写覆盖范围说明。**若 R334-A/B 计划新增另外两个测试文件**，
   请告知文件名，我再同步更新 §6 表格。

4. 未执行任何 git 写操作；未触碰 `scripts/**`、`docs/api/openapi.yaml`（最终态与改动前一致）、
   `docs/API-ENDPOINTS.md`、`src/**`、`7zi-frontend/**`、`docs/INDEX.md`、`CHANGELOG.md`。
