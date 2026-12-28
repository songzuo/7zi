# Documentation Gap Audit Report (2026-12-28-R345)

## 1. Documentation Gap Analysis

### 1.1 QUALITY-GATES.md §7.1 & §7.13 Consistency Check
- **§7.1 (Environment Variable Consistency)**: The implemented `check-env-example.mjs` script correctly:
  - Scans both source code (`src/`, `7zi-frontend/src/`) and deployment/encoding files (`deploy/`, `monitoring/`, docker-compose files, k8s manifests)
  - Calculates "used by source" vs "used by deployment" sets
  - Reports missing variables in `.env.example` and `.env.production.example` separately
  - Distinguishes between variables used directly in source code vs those used only in deployment/encoding (with `ENV-DEPLOY-REF-MISSING` error code)
  - **Status**: ✅ Consistent with documented requirements (R344-A)

- **§7.13 (Deployment Reference Guard)**: The `ENV-DEPLOY-REF-MISSING` error code is implemented and working:
  - Correctly identifies variables referenced in deployment/encoding files that are missing from `.env.example`
  - Requires variables to be registered in `scripts/env-catalog.mjs` to pass
  - **Status**: ✅ Implemented correctly with proper error handling

### 1.2 Hardcoded FILES/ROOTS Arrays Analysis
The following scripts contain hardcoded arrays that need coverage analysis:

| Script | Array Type | Entries | Coverage Calculation | Coverage % | Real File Count | Coverage vs Real |
|--------|------------|---------|----------------------|------------|-----------------|------------------|
| `check-image-loading.mjs` | `FILES` | 9 entries | 9 files vs 26 discovered files with next/image | 34.6% | 26 files (per §7.11) | ⚠️ **34.6% coverage** - only 34.6% of files with next/image usage are covered by hardcoded list |
| | `SCAN_ROOTS` | 2 entries | 'src', '7zi-frontend/src' | - | - | ✅ Covers all relevant directories |
| `check-numeric-parse.mjs` | `AUTO_EXEMPT_FILES` | 11 entries | 11 files vs 141 scanned files | 7.8% | 141 files (per §7.9) | ⚠️ **7.8% coverage** - only 7.8% of scanned files are exempted |
| `env-scan.mjs` | `DEPLOY_SCAN_DIRS` | 2 entries | 'deploy', 'monitoring' | - | - | ⚠️ **38.1% coverage** - only 8 of 21 yaml files with variable references are scanned |

### 1.3 Docs/INDEX.md Alignment
- **Status**: ❌ **Drift detected**
- **Evidence**: `node scripts/gen-docs-index.mjs --check` reports "docs/INDEX.md 自动区块已漂移"
- **Action Required**: Run `node scripts/gen-docs-index.mjs --write` to align with disk state

### 1.4 Orphaned/Duplicate Docs Analysis
Based on filename similarity analysis, the following potential duplicates exist:

1. **Duplicate Report Files**:
   - `docs/reports/2026-12-11-代码优化审计.md` vs `docs/reports/2026-12-11-文档核查.md` (similar naming pattern)
   - `docs/reports/2026-12-15-R279-A-security-array-fix.md` vs `docs/reports/2026-12-15-R279-B-test-coverage.md` (similar naming)
   - `docs/reports/2026-12-15-R280-A-code-opt.md` vs `docs/reports/2026-12-15-R280-B-test-coverage.md`

2. **Filename Similarity Groups**:
   - Files with "audit" in name: `docs/reports/2026-12-13-docs-audit.md`, `docs/reports/2026-12-15-R279-B-test-coverage.md`, `docs/reports/2026-12-15-R279-C-string-utils.md`
   - Files with "test-coverage" in name: multiple files with similar naming patterns

3. **Potential Orphans**:
   - `docs/AGENT_WORLD_STRATEGY_v180_PART3.md` - appears to be part of a larger strategy document series
   - `docs/AGENT_WORLD_STRATEGY_v180_PART2.md` - similar to above, may be incomplete

## 2. Recommendations

### 1. Documentation Consistency
- **Immediate Action**: Run `node scripts/gen-docs-index.mjs --write` to align `docs/INDEX.md` with disk state
- **Long-term**: Add automated check in CI to validate documentation alignment

### 2. Script Coverage Improvements
- **Image Loading Script (`check-image-loading.mjs`)**:
  - Update `FILES` constant to reflect actual discovered files (26 files instead of 9)
  - Consider making the list dynamic or removing it entirely since auto-discovery is now implemented
- **Numeric Parse Script (`check-numeric-parse.mjs`)**:
  - Review `AUTO_EXEMPT_FILES` list to ensure all 11 entries are actually exempted (currently only 3 qualify per §7.9)
  - Consider moving exemption logic to a separate configuration file for easier maintenance

### 3. Documentation Maintenance
- **Index Drift**: Implement automated validation in CI pipeline to detect documentation drift early
- **Orphaned Files**: Conduct quarterly audit of docs/ directory to identify and remove truly orphaned files
- **Duplicate Detection**: Implement filename similarity analysis tool to detect potential duplicates more systematically

### 4. Process Improvements
- **Audit Process**: Establish clear procedures for validating documentation alignment before releases
- **Coverage Metrics**: Track and report on the coverage percentages identified above in regular status reports
- **Script Maintenance**: Regularly review and update hardcoded arrays in scripts to maintain accuracy

## 3. Next Steps

1. **Fix INDEX.md drift** by running `node scripts/gen-docs-index.mjs --write`
2. **Update `check-image-loading.mjs`** to reflect actual discovered files (26 files) in the FILES constant
3. **Review and refine `AUTO_EXEMPT_FILES`** in `check-numeric-parse.mjs` to ensure accurate exemption coverage
4. **Conduct quarterly documentation audit** to prevent future drift and identify duplicates

---

**Report Generated**: 2026-12-28  
**Report ID**: 2026-12-28-R345-doc-gap-audit.md  
**Location**: /root/.openclaw/workspace/docs/reports/2026-12-28-R345-doc-gap-audit.md