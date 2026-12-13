# CI-GATE-REGISTRY.md

> 本文件由 `scripts/ci/generate-registry-md.cjs` 从 `CI-GATE-REGISTRY.json` 自动生成，
> 请勿手工编辑。JSON 由 `scripts/ci/generate-registry.cjs` 从 `.github/workflows/` 实际解析得出。
> 校验：`node scripts/ci/gate-registry-check.cjs`

## 1. 根仓 Workflow `continue-on-error` 明细

### ci.yml（8 处）

| #   | Line | Job                  | Step                     | Command                                                | Category            |
| --- | ---- | -------------------- | ------------------------ | ------------------------------------------------------ | ------------------- |
| 1   | 207  | lint                 | 运行 ESLint              | `pnpm run lint`                                        | Code Quality (Lint) |
| 2   | 222  | lint                 | 检查代码格式             | `pnpm run format:check`                                | Code Quality (Lint) |
| 3   | 356  | test-unit            | 运行单元测试             | `pnpm run test:run -- --shard=${{ matrix.shard }}/4`   | Unit Tests          |
| 4   | 525  | test-e2e             | 运行 E2E 测试            | `pnpm run test:e2e -- --project=${{ matrix.browser }}` | E2E Tests           |
| 5   | 940  | test-nested-frontend | ESLint（7zi-frontend）   | `pnpm run lint`                                        | Code Quality (Lint) |
| 6   | 947  | test-nested-frontend | 类型检查（7zi-frontend） | `pnpm run typecheck`                                   | Code Quality (Lint) |
| 7   | 953  | test-nested-frontend | 单元测试（7zi-frontend） | `pnpm run test`                                        | Unit Tests          |
| 8   | 959  | test-nested-frontend | 构建（7zi-frontend）     | `pnpm run build`                                       | Unit Tests          |

### performance-audit.yml（4 处）

| #   | Line | Job                | Step                        | Command                                                                             | Category          |
| --- | ---- | ------------------ | --------------------------- | ----------------------------------------------------------------------------------- | ----------------- |
| 1   | 259  | lighthouse-local   | Install Lighthouse CI       | `echo "target: @lhci/cli@${LHCI_VERSION}"`                                          | Performance Audit |
| 2   | 276  | lighthouse-local   | Run Lighthouse CI           | `( cd .next/standalone && exec env PORT=3000 HOSTNAME=127.0.0.1 node server.js ) &` | Performance Audit |
| 3   | 558  | lighthouse-staging | Install Lighthouse CI       | `echo "target: @lhci/cli@${LHCI_VERSION}"`                                          | Performance Audit |
| 4   | 630  | performance-budget | Download Lighthouse reports | `actions/download-artifact@v4`                                                      | Performance Audit |

### security-scan-daily.yml（9 处）

| #   | Line | Job          | Step                                        | Command                                                                     | Category            |
| --- | ---- | ------------ | ------------------------------------------- | --------------------------------------------------------------------------- | ------------------- |
| 1   | 89   | dependencies | pnpm audit                                  | `pnpm audit --audit-level=high > npm-audit.txt 2>&1`                        | Dependency Scan     |
| 2   | 116  | dependencies | Snyk scan                                   | `snyk/actions/node@master`                                                  | Secret Scan         |
| 3   | 148  | secrets      | TruffleHog Secret Scan                      | `trufflesecurity/trufflehog@main`                                           | Secret Scan         |
| 4   | 159  | secrets      | Full-history secret scan (gitleaks)         | `docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest \`             | Secret Scan         |
| 5   | 205  | code         | Run ESLint with security rules              | `pnpm run lint -- --format json --output-file eslint-report.json \|\| true` | Code Quality (Lint) |
| 6   | 210  | code         | Check for security issues                   | `if [ ! -s eslint-report.json ]; then`                                      | Code Quality (Lint) |
| 7   | 274  | container    | Build test image                            | `docker build -t 7zi-test:latest -f "${{ steps.df.outputs.file }}" .`       | Other               |
| 8   | 282  | container    | Run Trivy vulnerability scanner             | `aquasecurity/trivy-action@master`                                          | Secret Scan         |
| 9   | 292  | container    | Upload Trivy results to GitHub Security tab | `github/codeql-action/upload-sarif@v3`                                      | Other               |

### security.yml（1 处）

| #   | Line | Job              | Step           | Command                                         | Category        |
| --- | ---- | ---------------- | -------------- | ----------------------------------------------- | --------------- |
| 1   | 163  | dependency-audit | Run pnpm audit | `LEVEL="${{ inputs.audit_level \|\| 'high' }}"` | Dependency Scan |

### tests.yml（3 处）

| #   | Line | Job         | Step                     | Command                                                | Category   |
| --- | ---- | ----------- | ------------------------ | ------------------------------------------------------ | ---------- |
| 1   | 64   | unit-tests  | Run unit tests           | `pnpm run test:run -- --shard=${{ matrix.shard }}/4`   | Unit Tests |
| 2   | 128  | e2e-tests   | Run E2E tests            | `pnpm run test:e2e -- --project=${{ matrix.browser }}` | E2E Tests  |
| 3   | 167  | test-report | Download coverage report | `actions/download-artifact@v4`                         | Unit Tests |

### v191-e2e-tests.yml（5 处）

| #   | Line | Job          | Step                   | Command                                                                                  | Category   |
| --- | ---- | ------------ | ---------------------- | ---------------------------------------------------------------------------------------- | ---------- |
| 1   | 78   | unit-tests   | Run unit tests         | `pnpm run test:coverage`                                                                 | Unit Tests |
| 2   | 92   | unit-tests   | Upload coverage        | `codecov/codecov-action@v4`                                                              | Unit Tests |
| 3   | 136  | e2e-tests    | Run E2E tests          | `npx playwright test --config=playwright.v191.config.ts --project=${{ matrix.project }}` | E2E Tests  |
| 4   | 193  | stress-tests | Run stress tests       | `npx playwright test --config=playwright.v191.config.ts --project=stress-test`           | E2E Tests  |
| 5   | 223  | test-report  | Download all artifacts | `actions/download-artifact@v4`                                                           | Unit Tests |

## 2. 7zi-frontend 子仓 Workflow `continue-on-error` 明细

### ci-merged.yml（3 处）

| #   | Line | Job             | Step                | Command                      | Category |
| --- | ---- | --------------- | ------------------- | ---------------------------- | -------- |
| 1   | 351  | parallel-checks | Upload test results | `actions/upload-artifact@v4` | Other    |
| 2   | 354  | parallel-checks | Upload test results | `actions/upload-artifact@v4` | Other    |
| 3   | 357  | parallel-checks | Upload test results | `actions/upload-artifact@v4` | Other    |

### ci-optimized.yml（3 处）

| #   | Line | Job             | Step                   | Command                      | Category |
| --- | ---- | --------------- | ---------------------- | ---------------------------- | -------- |
| 1   | 174  | parallel-checks | Upload build artifacts | `actions/upload-artifact@v4` | Other    |
| 2   | 177  | parallel-checks | Upload build artifacts | `actions/upload-artifact@v4` | Other    |
| 3   | 180  | parallel-checks | Upload build artifacts | `actions/upload-artifact@v4` | Other    |

### ci.yml（2 处）

| #   | Line | Job           | Step                   | Command                            | Category        |
| --- | ---- | ------------- | ---------------------- | ---------------------------------- | --------------- |
| 1   | 270  | security-scan | Run npm audit          | `npm audit --audit-level=moderate` | Dependency Scan |
| 2   | 274  | security-scan | Run Snyk security scan | `snyk/actions/node@master`         | Secret Scan     |

## 3. 汇总

总计 `continue-on-error`：**38 处**（覆盖 9 个 workflow 文件）

| Category            | Count |
| ------------------- | ----- |
| Unit Tests          | 8     |
| Other               | 8     |
| Code Quality (Lint) | 6     |
| Secret Scan         | 5     |
| E2E Tests           | 4     |
| Performance Audit   | 4     |
| Dependency Scan     | 3     |

> 说明：统计口径为**去掉注释行后**的真实 `continue-on-error: true` 步骤。
> workflow 中大量注释在解释「为何此处软门禁」，其文本含 `continue-on-error` 字样但并非门禁步骤，已排除。

## 4. 治理路线

1. 台账（本文件）由脚本生成，杜绝人工誊抄漂移。
2. `scripts/ci/gate-registry-check.cjs` 在 CI 中校验台账与 workflow 实际状态一致。
3. 收紧需逐项评估：把软门禁改硬会让流水线立即转红，须经主人批准后逐条进行。
