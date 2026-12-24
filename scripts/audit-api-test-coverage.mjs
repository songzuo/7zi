#!/usr/bin/env node
/**
 * audit-api-test-coverage.mjs — API 路由契约测试覆盖审计器（R317-C 新增，只读扫描器）。
 *
 * 扫描两处路由根：
 *   1. src/app/api/**               —— 后端根仓（主仓 App Router API）
 *   2. 7zi-frontend/src/app/api/**  —— 前端子应用
 *
 * 找出全部 route.ts（Next.js 路由入口约定），并对每个路由判定「是否具备契约测试」：
 *   A. 同级存在 __tests__/ 目录，且其中至少含一个 *.test.ts / *.spec.ts 文件（递归查找）；
 *   B. 同级存在 route*.test.ts / route*.spec.ts 文件（含 route.test.ts 标准命名，以及
 *      route.t746-coverage.test.ts / route.error-paths.test.ts / route.integration.test.ts /
 *      route.coverage.test.ts 等仓内实际存在的非标准命名）。
 *
 * 排除：node_modules / .git / .next / dist / coverage / __tests__ 目录内部（Next.js 里
 * __tests__ 内不会被当作路由入口）。
 *
 * 用法：
 *   node scripts/audit-api-test-coverage.mjs                 # 人类可读文本输出
 *   node scripts/audit-api-test-coverage.mjs --json          # 机器可读 JSON（stdout）
 *   node scripts/audit-api-test-coverage.mjs --markdown      # Markdown 报告（stdout）
 *   node scripts/audit-api-test-coverage.mjs --markdown --out <file>  # Markdown 写文件
 *   node scripts/audit-api-test-coverage.mjs --check          # CI 门禁：有零测试路由则 exit 1
 *   node scripts/audit-api-test-coverage.mjs --min-coverage 90   # 覆盖率阈值门禁（低于则 exit 1）
 *   node scripts/audit-api-test-coverage.mjs --check --min-coverage 90  # 两道门禁同时生效
 *   node scripts/audit-api-test-coverage.mjs --root <dir>     # 指定仓库根（自测用）
 *   node scripts/audit-api-test-coverage.mjs --list-baseline  # 生成基线文件内容（stdout）
 *   node scripts/audit-api-test-coverage.mjs --list-baseline --out <file>  # 生成基线文件
 *   node scripts/audit-api-test-coverage.mjs --check --baseline <file>     # 基线豁免门禁
 *
 * 退出码：
 *   0 —— 全部路由均有契约测试（--check 模式下即门禁通过）/ 正常完成（非 --check 模式）
 *       —— 或：覆盖率达标（--min-coverage 模式下阈值门禁通过）
 *   1 —— 存在零测试路由（**仅 --check 模式**）
 *       —— 或：覆盖率低于 --min-coverage 阈值（**仅 --min-coverage 模式**）
 *   2 —— 用法错误 / 运行错误（根目录不存在、输出文件不可写、阈值非法、基线文件
 *       缺失 / 基线文件格式非法等）
 *
 * 基线豁免（R320-C）：
 *   `--baseline <file>` —— 基线文件列出的**存量**零测试路由被豁免，不再计入
 *   零测试门禁失败；只对**基线之外的新增**零测试路由 exit 1。
 *   语义要点：
 *     - **默认 `--check` 严格性未被削弱**：不带 `--baseline` 时行为与 R319-C 完全一致；
 *     - 基线文件格式：每行一个路由标识 = `<root id> <路由相对路径>`，
 *       以 `#` 开头的行与空行视为注释/空行跳过；示例：
 *         # backend = src/app/api，frontend = 7zi-frontend/src/app/api
 *         backend c/route.ts
 *         frontend g/route.ts
 *     - 基线文件不存在 / 格式非法（root id 未知、缺路径、路径不合法等）→ **exit 2**；
 *     - 基线中指向「已覆盖 / 已不存在」路由的条目视为**过期条目（stale）**，
 *       仅提示、不报错（便于渐进清理）；
 *     - `--min-coverage` 阈值门禁**始终按全量覆盖率**计算，不受基线豁免影响
 *       （豁免只作用于「是否存在零测试路由」这一道门禁）；
 *       输出中会**额外**给出豁免后的覆盖率（仅供参考，不参与门禁判定）。
 *
 * 基线生成（R320-C）：
 *   `--list-baseline` —— 由当前审计结果生成基线文件内容（打印到 stdout，
 *   或用 `--out <file>` 落盘），便于维护基线。
 *
 * 局限（已知、刻意收窄，避免误报绿）：
 *   - 只认 route.ts（不认 route.js / route.tsx）——本仓两处路由根均为 TS 实现；
 *   - 只认「同级」测试目录/文件，父级共享 __tests__ 不算覆盖（口径保守，宁可误报红）；
 *   - 同级测试文件认 route*.test.ts / route*.spec.ts（含非标准命名，R318-C 口径变更）；
 *     同级不以 route 开头的测试文件（如 foo.test.ts）**不算**覆盖 —— 与路由入口无绑定关系；
 *   - 不解析测试内容，仅按文件名与目录约定判定存在性。
 *
 * 子树分组口径（R319-C）：
 *   - 「子树」= 路由相对**其所属路由根**的路径的第一段（动态段如 [id] 归入其所在段）。
 *     例：`src/app/api/v2/permissions/audit/route.ts` → 子树 `v2`；
 *   - 分组统计覆盖**全部**路由（不只是零测试路由），每个子树给出
 *     路由数 / 已覆盖 / 零测试 / 覆盖率；
 *   - 缺口排序：**子树零测试数降序 → 子树名升序**；子树内部按**路由相对路径升序**。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 扫描时跳过的目录名（生成物与依赖目录）。 */
export const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'out',
  'coverage',
  'build',
]);

/** 路由入口文件名（Next.js 约定）。 */
export const ROUTE_FILE = 'route.ts';

/** 测试目录名（与路由同级）。 */
export const TEST_DIR = '__tests__';

/** 与路由同级的标准测试文件名（优先命中）。 */
export const SIBLING_TEST_FILE = 'route.test.ts';

/**
 * 与路由同级的测试文件名模式（放宽口径，R318-C）。
 *
 * 仓内实际存在的同级命名不止 route.test.ts 一种，还包括：
 *   route.t746-coverage.test.ts / route.error-paths.test.ts /
 *   route.integration.test.ts / route.coverage.test.ts / route.spec.ts …
 * 原口径只认 route.test.ts，导致这些路由被误判为零测试（假红）。
 *
 * 匹配规则：文件名以 `route` 开头、以 `.test.ts` / `.spec.ts`（含 tsx 变体）结尾。
 * 注意：仍然**不认**父级共享 __tests__ 目录，口径保守性保持不变。
 */
export const SIBLING_TEST_FILE_RE = /^route.*\.(test|spec)\.tsx?$/;

/** 视为契约测试的文件名模式。 */
export const TEST_FILE_RE = /\.(test|spec)\.tsx?$/;

/** 两处路由根（相对仓库根）。 */
export const ROUTE_ROOTS = [
  { id: 'backend', label: '后端根仓', rel: 'src/app/api' },
  { id: 'frontend', label: '前端子应用', rel: '7zi-frontend/src/app/api' },
];

/** 归一化为 POSIX 相对路径。 */
function toPosix(p) {
  return p.split(path.sep).join('/');
}

/**
 * 递归收集目录下所有文件名（相对 base），用于判定 __tests__ 内是否有测试文件。
 */
function listFilesRecursive(dir, base = '') {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFilesRecursive(abs, rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/**
 * 判定某个路由目录（route.ts 所在目录）是否具备契约测试。
 * @param {string} routeDirAbs 路由目录绝对路径
 * @returns {{ covered: boolean, via: string|null, detail: string|null }}
 */
export function hasContractTest(routeDirAbs) {
  // B. 同级 route*.test.ts / route*.spec.ts（标准命名 route.test.ts 优先命中）
  const sibling = path.join(routeDirAbs, SIBLING_TEST_FILE);
  if (fs.existsSync(sibling) && fs.statSync(sibling).isFile()) {
    return { covered: true, via: 'sibling-test-file', detail: SIBLING_TEST_FILE };
  }
  let entries = [];
  try {
    entries = fs.readdirSync(routeDirAbs, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const siblingHits = entries
    .filter((e) => e.isFile() && SIBLING_TEST_FILE_RE.test(e.name))
    .map((e) => e.name)
    .sort();
  if (siblingHits.length > 0) {
    return {
      covered: true,
      via: 'sibling-test-file',
      detail: siblingHits.slice(0, 3).join(', ') + (siblingHits.length > 3 ? ` 等 ${siblingHits.length} 个` : ''),
    };
  }
  // A. 同级 __tests__/ 目录内含至少一个 *.test.ts / *.spec.ts
  const testDir = path.join(routeDirAbs, TEST_DIR);
  if (fs.existsSync(testDir) && fs.statSync(testDir).isDirectory()) {
    const files = listFilesRecursive(testDir);
    const hits = files.filter((f) => TEST_FILE_RE.test(path.basename(f)));
    if (hits.length > 0) {
      return {
        covered: true,
        via: 'tests-dir',
        detail: hits.slice(0, 3).join(', ') + (hits.length > 3 ? ` 等 ${hits.length} 个` : ''),
      };
    }
    return { covered: false, via: null, detail: `${TEST_DIR}/ 存在但无 *.test.ts / *.spec.ts` };
  }
  return { covered: false, via: null, detail: null };
}

/**
 * 收集一个路由根下的全部 route.ts（绝对路径）。
 */
export function collectRouteFiles(rootAbs) {
  const out = [];
  if (!fs.existsSync(rootAbs)) return out;
  const stack = [rootAbs];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        if (EXCLUDED_DIRS.has(e.name) || e.name === TEST_DIR) continue;
        stack.push(full);
      } else if (e.isFile() && e.name === ROUTE_FILE) {
        out.push(full);
      }
    }
  }
  return out.sort();
}

/**
 * 子树分组键：路由相对该路由根的路径的第一段（如 a2a/queue/route.ts → a2a）。
 */
export function groupKey(relToRoot) {
  const segs = relToRoot.split('/');
  return segs.length > 1 ? segs[0] : '(root)';
}

/**
 * 覆盖率阈值判定（R319-C）。
 *
 * 口径：阈值 n 为**百分比**（0 ≤ n ≤ 100，可带小数）；
 *   实测覆盖率 = totals.coverageRate × 100，coverageRate 已在 audit() 内按
 *   `Number((covered / total).toFixed(4))` 归一（与报告口径一致）；
 *   **恰好等于阈值 → 通过（>=）**，低于阈值 → 不通过。
 * 采用与报告同源的 coverageRate，避免「报告显示 90.0% 但门禁判不达标」的自相矛盾。
 *
 * @param {{ totals: { coverageRate: number } }} result audit() 结果
 * @param {number|null|undefined} minCoverage 阈值百分比；null/undefined 表示不启用阈值门禁
 * @returns {{ minCoverage: number|null, actualPercent: number, passed: boolean, failed: boolean }}
 */
export function evaluateThreshold(result, minCoverage) {
  const actualPercent = Number((result.totals.coverageRate * 100).toFixed(4));
  if (minCoverage === null || minCoverage === undefined) {
    return { minCoverage: null, actualPercent, passed: true, failed: false, exitCode: 0 };
  }
  const passed = actualPercent >= minCoverage;
  return { minCoverage, actualPercent, passed, failed: !passed, exitCode: passed ? 0 : 1 };
}

/**
 * 解析基线文件内容（R320-C）。
 *
 * 基线文件格式：每行一个路由标识 = `<root id> <路由相对路径>`；
 *   - 以 `#` 开头的行 → 注释，忽略；
 *   - 空行 / 仅空白 → 忽略；
 *   - 其余每行必须恰好是「两个空白分隔的字段」，否则格式非法；
 *   - 第 1 个字段必须是已知 root id（backend / frontend），否则格式非法；
 *   - 第 2 个字段是路由相对路径（相对该 root 的路由根，如 `c/route.ts`）；
 *     也接受带 root 前缀的写法（如 `src/app/api/c/route.ts`），会自动剥离前缀；
 *     必须是以 `route.ts` 结尾的相对 POSIX 路径，不含 `..`、非绝对路径。
 *
 * @param {string} content 基线文件原始文本
 * @returns {{ entries?: Array<{root: string, routeRelToRoot: string, key: string}>, error?: string }}
 */
export function parseBaseline(content) {
  const rootIds = new Set(ROUTE_ROOTS.map((r) => r.id));
  const rootRel = new Map(ROUTE_ROOTS.map((r) => [r.id, r.rel]));
  const entries = [];
  const seen = new Set();
  const lines = String(content).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;
    const fields = line.split(/\s+/);
    if (fields.length !== 2) {
      return { error: `基线文件第 ${i + 1} 行格式非法: ${line}（应为 "<root id> <路由相对路径>"）` };
    }
    const [rootId, rawPath] = fields;
    if (!rootIds.has(rootId)) {
      return {
        error: `基线文件第 ${i + 1} 行格式非法: 未知 root id "${rootId}"（可选：${[...rootIds].join(' / ')}）`,
      };
    }
    if (rawPath.includes('\\')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径须使用 POSIX 分隔符: ${rawPath}` };
    }
    if (rawPath.startsWith('/')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径须为相对路径: ${rawPath}` };
    }
    if (rawPath.split('/').some((seg) => seg === '..')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径不得包含 "..": ${rawPath}` };
    }
    const prefix = rootRel.get(rootId);
    let rel = rawPath;
    if (rel === prefix) rel = 'route.ts';
    else if (rel.startsWith(`${prefix}/`)) rel = rel.slice(prefix.length + 1);
    if (!rel.endsWith(ROUTE_FILE)) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径须以 ${ROUTE_FILE} 结尾: ${rawPath}` };
    }
    if (rel.split('/').some((seg) => seg === '')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径存在空段: ${rawPath}` };
    }
    const key = baselineKey(rootId, rel);
    if (seen.has(key)) continue; // 重复条目忽略（不报错）
    seen.add(key);
    entries.push({ root: rootId, routeRelToRoot: rel, key });
  }
  return { entries };
}

/**
 * 基线条目的唯一键：`<root id>::<路由相对路径>`。
 * @param {string} root root id
 * @param {string} routeRelToRoot 路由相对路径
 * @returns {string}
 */
export function baselineKey(root, routeRelToRoot) {
  return `${root}::${routeRelToRoot}`;
}

/**
 * 读取基线文件（R320-C）。文件不存在 / 读取失败 → 格式非法错误（exit 2）。
 * @param {string} file 基线文件绝对路径
 * @returns {{ file: string, entries: Array<{root: string, routeRelToRoot: string, key: string}> }|{ error: string }}
 */
export function loadBaseline(file) {
  if (!fs.existsSync(file)) {
    return { error: `基线文件不存在: ${file}` };
  }
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { error: `基线文件读取失败: ${file}（${e instanceof Error ? e.message : String(e)}）` };
  }
  const parsed = parseBaseline(content);
  if (parsed.error) return { error: parsed.error };
  return { file, entries: parsed.entries };
}

/**
 * 应用基线豁免（R320-C）。
 *
 * 语义：**只豁免基线内列出的存量零测试路由**；基线之外的新增零测试路由
 * 仍然计入失败（→ exit 1）。
 * 豁免**不影响** `--min-coverage` 阈值门禁（阈值按全量覆盖率计算）。
 *
 * @param {object} result audit() 结果
 * @param {{ file?: string, entries: Array<{root: string, routeRelToRoot: string, key: string}> }|null} baseline
 * @returns {object} 豁免结果
 */
export function applyBaseline(result, baseline) {
  const total = result.totals.routes;
  if (!baseline) {
    return {
      applied: false,
      baselineFile: null,
      baselineSize: 0,
      exemptCount: 0,
      failureCount: result.totals.uncovered,
      exempt: [],
      failures: result.uncovered,
      stale: [],
      coverageRateAll: result.totals.coverageRate,
      coverageRateExempt: result.totals.coverageRate,
    };
  }
  const keys = new Set(baseline.entries.map((e) => e.key));
  const exempt = [];
  const failures = [];
  for (const u of result.uncovered) {
    if (keys.has(baselineKey(u.root, u.routeRelToRoot))) exempt.push(u);
    else failures.push(u);
  }
  const matched = new Set(exempt.map((u) => baselineKey(u.root, u.routeRelToRoot)));
  const stale = baseline.entries
    .filter((e) => !matched.has(e.key))
    .map((e) => ({ root: e.root, routeRelToRoot: e.routeRelToRoot }));
  const coveredWithExempt = result.totals.covered + exempt.length;
  return {
    applied: true,
    baselineFile: baseline.file ?? null,
    baselineSize: baseline.entries.length,
    exemptCount: exempt.length,
    failureCount: failures.length,
    exempt,
    failures,
    stale,
    coverageRateAll: result.totals.coverageRate,
    coverageRateExempt: total === 0 ? 1 : Number((coveredWithExempt / total).toFixed(4)),
  };
}

/**
 * 生成基线文件内容（R320-C）。
 * 内容 = 当前全部零测试路由的 `<root id> <路由相对路径>` 清单（含注释头）。
 * @param {object} result audit() 结果
 * @returns {string}
 */
export function formatBaseline(result) {
  const L = [];
  L.push('# API 契约测试覆盖基线（R320-C 自动生成）');
  L.push('# 每行一个零测试路由标识：<root id> <路由相对路径>');
  L.push('# root id: backend = src/app/api，frontend = 7zi-frontend/src/app/api');
  L.push('# 用途：node scripts/audit-api-test-coverage.mjs --check --baseline <本文件>');
  L.push('#        → 基线内路由豁免，只对基线之外的新增零测试路由失败');
  for (const rt of ROUTE_ROOTS) {
    const items = result.uncovered.filter((u) => u.root === rt.id).map((u) => u.routeRelToRoot);
    if (items.length === 0) continue;
    L.push(`# --- ${rt.id}（${rt.rel}）---`);
    for (const item of items) L.push(`${rt.id} ${item}`);
  }
  return L.join('\n') + '\n';
}

/**
 * 执行审计。
 * @param {string} root 仓库根绝对路径
 * @returns 审计结果对象
 */
export function audit(root) {
  const roots = [];
  const routes = [];
  for (const r of ROUTE_ROOTS) {
    const abs = path.join(root, r.rel);
    const files = collectRouteFiles(abs);
    const verdicts = new Map();
    for (const f of files) verdicts.set(f, hasContractTest(path.dirname(f)));
    const covered = [...verdicts.values()].filter((v) => v.covered).length;
    roots.push({
      id: r.id,
      label: r.label,
      relRoot: r.rel,
      exists: fs.existsSync(abs),
      total: files.length,
      covered,
      uncovered: files.length - covered,
    });
    for (const f of files) {
      const rel = toPosix(path.relative(root, f));
      const relToRoot = toPosix(path.relative(abs, f));
      const verdict = verdicts.get(f);
      routes.push({
        root: r.id,
        route: rel,
        routeRelToRoot: relToRoot,
        group: groupKey(relToRoot),
        covered: verdict.covered,
        via: verdict.via,
        detail: verdict.detail,
      });
    }
  }
  routes.sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));

  const uncovered = routes.filter((r) => !r.covered);
  const uncoveredByRoot = {};
  for (const rt of roots) uncoveredByRoot[rt.id] = [];
  for (const u of uncovered) uncoveredByRoot[u.root].push(u);

  /**
   * 按子树分组的**全量**统计（R319-C）：覆盖全部路由，不只是零测试路由。
   * 每个子树给出 total / covered / uncovered / coverageRate。
   * 排序口径：零测试数降序 → 子树名升序（同名不可能重复，稳定）。
   */
  const statsByGroup = {};
  for (const rt of roots) {
    const buckets = new Map();
    for (const r of routes) {
      if (r.root !== rt.id) continue;
      if (!buckets.has(r.group)) {
        buckets.set(r.group, { group: r.group, root: rt.id, total: 0, covered: 0, uncovered: 0, uncoveredRoutes: [] });
      }
      const b = buckets.get(r.group);
      b.total += 1;
      if (r.covered) {
        b.covered += 1;
      } else {
        b.uncovered += 1;
        b.uncoveredRoutes.push(r.routeRelToRoot);
      }
    }
    const list = [...buckets.values()];
    for (const b of list) {
      b.coverageRate = b.total === 0 ? 1 : Number((b.covered / b.total).toFixed(4));
      // 子树内部零测试路由按相对路径升序（缺口明细排序）
      b.uncoveredRoutes.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    }
    list.sort((a, b) => {
      if (a.uncovered !== b.uncovered) return b.uncovered - a.uncovered; // 零测试多的排前面
      return a.group < b.group ? -1 : a.group > b.group ? 1 : 0;
    });
    statsByGroup[rt.id] = list;
  }

  /**
   * 零测试路由按子树分组（R318-C 原有口径，键结构保持不变）。
   * 排序口径本轮升级为：**子树零测试数降序 → 子树名升序**；
   * 组内零测试路由按**相对路径升序**（原来依赖 routes 已排序，等价但显式化）。
   */
  const uncoveredByGroup = {};
  for (const rt of roots) {
    const groups = new Map();
    for (const u of uncoveredByRoot[rt.id]) {
      if (!groups.has(u.group)) groups.set(u.group, []);
      groups.get(u.group).push(u.routeRelToRoot);
    }
    const entries = [...groups.entries()].map(([g, items]) => [g, items.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))]);
    entries.sort((a, b) => {
      if (a[1].length !== b[1].length) return b[1].length - a[1].length; // 缺口多的排前面
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    uncoveredByGroup[rt.id] = Object.fromEntries(entries);
  }

  const total = routes.length;
  const coveredCount = total - uncovered.length;
  return {
    root,
    generatedAt: new Date().toISOString(),
    totals: {
      routes: total,
      covered: coveredCount,
      uncovered: uncovered.length,
      coverageRate: total === 0 ? 1 : Number((coveredCount / total).toFixed(4)),
    },
    roots,
    routes,
    uncovered,
    uncoveredByRoot,
    uncoveredByGroup,
    statsByGroup,
    ok: uncovered.length === 0,
  };
}

/** 人类可读文本输出。 */
export function formatHuman(result, threshold = null, exemption = null) {
  const L = [];
  L.push(`API 路由契约测试覆盖审计：${result.root}`);
  L.push(
    `总计 ${result.totals.routes} 个路由｜已覆盖 ${result.totals.covered}｜零测试 ${result.totals.uncovered}（覆盖率 ${(result.totals.coverageRate * 100).toFixed(1)}%）`,
  );
  for (const rt of result.roots) {
    L.push(`  · ${rt.label}（${rt.relRoot}${rt.exists ? '' : ' —— 目录不存在'}）：${rt.total} 个路由，已覆盖 ${rt.covered}，零测试 ${rt.uncovered}`);
  }
  // 按子树分组统计（全量路由；子树零测试数降序 → 子树名升序）
  // 文本模式只列出**有缺口**的子树 + 零缺口子树汇总；完整表见 --markdown 输出。
  L.push('按子树分组统计（子树零测试数降序 → 子树名升序）：');
  for (const rt of result.roots) {
    const list = result.statsByGroup[rt.id] ?? [];
    if (list.length === 0) continue;
    const gapped = list.filter((b) => b.uncovered > 0);
    const clean = list.length - gapped.length;
    L.push(`  [${rt.label} ${rt.relRoot}]`);
    for (const b of gapped) {
      L.push(
        `    - ${b.group}/ （路由 ${b.total}｜已覆盖 ${b.covered}｜零测试 ${b.uncovered}｜覆盖率 ${(b.coverageRate * 100).toFixed(1)}%）`,
      );
    }
    if (clean > 0) {
      L.push(`    · 其余 ${clean} 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）`);
    }
  }
  if (threshold && threshold.minCoverage !== null) {
    const verdict = threshold.passed ? '通过' : '未通过';
    L.push(
      `覆盖率阈值门禁：实测 ${threshold.actualPercent.toFixed(1)}%｜阈值 ≥ ${threshold.minCoverage}% → ${verdict}`,
    );
  }
  if (exemption && exemption.applied) {
    L.push(
      `基线豁免（R320-C）：基线 ${exemption.baselineFile}（${exemption.baselineSize} 条）｜豁免 ${exemption.exemptCount} 条存量零测试路由｜基线外新增零测试 ${exemption.failureCount} 条`,
    );
    L.push(
      `  覆盖率口径：全量 ${(exemption.coverageRateAll * 100).toFixed(1)}%（阈值门禁按此判定）｜豁免后参考 ${(exemption.coverageRateExempt * 100).toFixed(1)}%（仅供参考，不参与门禁）`,
    );
    if (exemption.stale.length > 0) {
      L.push(`  过期基线条目 ${exemption.stale.length} 条（对应路由已覆盖或已不存在）：`);
      for (const s of exemption.stale) L.push(`    · ${s.root} ${s.routeRelToRoot}`);
    }
    if (exemption.failures.length > 0) {
      L.push(`  基线外新增零测试路由 ${exemption.failures.length} 条（门禁失败项）：`);
      for (const f of exemption.failures) L.push(`    · ${f.root} ${f.routeRelToRoot}`);
    }
  }
  if (result.uncovered.length === 0) {
    L.push('OK：所有 API 路由均具备契约测试。');
    return L.join('\n');
  }
  L.push(`零测试路由清单（按子树分组，缺口多的子树排前）：`);
  for (const rt of result.roots) {
    const groups = result.uncoveredByGroup[rt.id];
    const names = Object.keys(groups);
    if (names.length === 0) continue;
    L.push(`  [${rt.label} ${rt.relRoot}]`);
    for (const g of names) {
      L.push(`    - ${g}/ （${groups[g].length}）`);
      for (const item of groups[g]) L.push(`        · ${item}`);
    }
  }
  return L.join('\n');
}

/**
 * JSON 输出（机器可读）。
 * @param {object} result audit() 结果
 * @param {object|null} threshold evaluateThreshold() 结果
 * @param {number|null} gateExitCode 本次进程的实际退出码（门禁口径）；
 *        不传时退化为 R318-C 语义（是否存在零测试路由 ? 1 : 0）。
 */
export function formatJson(result, threshold = null, gateExitCode = null, exemption = null) {
  const t = threshold ?? { minCoverage: null, actualPercent: Number((result.totals.coverageRate * 100).toFixed(4)), passed: true, failed: false, exitCode: 0 };
  const legacyExitCode = result.ok && !t.failed ? 0 : 1;
  const ex = exemption ?? {
    applied: false,
    baselineFile: null,
    baselineSize: 0,
    exemptCount: 0,
    failureCount: result.totals.uncovered,
    exempt: [],
    failures: result.uncovered,
    stale: [],
    coverageRateAll: result.totals.coverageRate,
    coverageRateExempt: result.totals.coverageRate,
  };
  return JSON.stringify(
    {
      ok: result.ok,
      // exitCode = 门禁判定（零测试门禁 AND 覆盖率阈值门禁）；
      // 与 R318-C 语义兼容：未启用阈值时等于「是否存在零测试路由 ? 1 : 0」；
      // 启用基线豁免（R320-C）时，零测试门禁只看「基线之外」的新增缺口。
      exitCode: ex.applied ? (ex.failureCount === 0 && !t.failed ? 0 : 1) : legacyExitCode,
      // gateExitCode = 本次进程的实际退出码（未启用 --check 时仅由阈值门禁决定）
      gateExitCode: gateExitCode === null ? legacyExitCode : gateExitCode,
      root: result.root,
      generatedAt: result.generatedAt,
      totals: result.totals,
      roots: result.roots,
      uncovered: result.uncovered,
      uncoveredByGroup: result.uncoveredByGroup,
      statsByGroup: result.statsByGroup,
      threshold: t,
      // 基线豁免信息（R320-C）
      baseline: {
        applied: ex.applied,
        file: ex.baselineFile,
        size: ex.baselineSize,
        exemptCount: ex.exemptCount,
        failureCount: ex.failureCount,
        coverageRateAll: ex.coverageRateAll,
        coverageRateExempt: ex.coverageRateExempt,
        exempt: ex.exempt.map((u) => ({ root: u.root, routeRelToRoot: u.routeRelToRoot })),
        failures: ex.failures.map((u) => ({ root: u.root, routeRelToRoot: u.routeRelToRoot })),
        stale: ex.stale,
      },
    },
    null,
    2,
  );
}

/** Markdown 报告。 */
export function formatMarkdown(result, threshold = null, exemption = null) {
  const L = [];
  L.push('# API 路由契约测试覆盖审计报告');
  L.push('');
  L.push(`- 仓库根：\`${result.root}\``);
  L.push(`- 生成时间：${result.generatedAt}`);
  L.push(
    `- 结论：**${result.ok ? '全部路由均具备契约测试' : `存在 ${result.totals.uncovered} 个零测试路由`}**`,
  );
  L.push('');
  L.push('## 总览');
  L.push('');
  L.push('| 指标 | 数值 |');
  L.push('| --- | --- |');
  L.push(`| 路由总数 | ${result.totals.routes} |`);
  L.push(`| 已覆盖 | ${result.totals.covered} |`);
  L.push(`| 零测试 | ${result.totals.uncovered} |`);
  L.push(`| 覆盖率 | ${(result.totals.coverageRate * 100).toFixed(1)}% |`);
  L.push('');
  L.push('## 分路由根');
  L.push('');
  L.push('| 路由根 | 说明 | 路由数 | 已覆盖 | 零测试 |');
  L.push('| --- | --- | --- | --- | --- |');
  for (const rt of result.roots) {
    L.push(`| \`${rt.relRoot}\` | ${rt.label}${rt.exists ? '' : '（目录不存在）'} | ${rt.total} | ${rt.covered} | ${rt.uncovered} |`);
  }
  L.push('');
  if (threshold && threshold.minCoverage !== null) {
    L.push('## 覆盖率阈值门禁');
    L.push('');
    L.push('| 指标 | 数值 |');
    L.push('| --- | --- |');
    L.push(`| 阈值 | ≥ ${threshold.minCoverage}% |`);
    L.push(`| 实测覆盖率 | ${threshold.actualPercent.toFixed(1)}% |`);
    L.push(`| 结论 | **${threshold.passed ? '通过' : '未通过'}** |`);
    L.push('');
  }
  if (exemption && exemption.applied) {
    L.push('## 基线豁免（R320-C）');
    L.push('');
    L.push(`- 基线文件：\`${exemption.baselineFile}\``);
    L.push(`- 基线条目数：${exemption.baselineSize}`);
    L.push(`- 豁免的存量零测试路由：${exemption.exemptCount}`);
    L.push(`- **基线之外的新增零测试路由（门禁失败项）：${exemption.failureCount}**`);
    L.push(
      `- 覆盖率口径：全量 ${(exemption.coverageRateAll * 100).toFixed(1)}%（**阈值门禁按此判定，不受豁免影响**）｜豁免后参考 ${(exemption.coverageRateExempt * 100).toFixed(1)}%（仅供参考，不参与门禁）`,
    );
    if (exemption.stale.length > 0) {
      L.push(`- 过期基线条目（对应路由已覆盖或已不存在）：${exemption.stale.length}`);
      L.push('');
      for (const st of exemption.stale) L.push(`  - \`${st.root} ${st.routeRelToRoot}\``);
    }
    if (exemption.failures.length > 0) {
      L.push('');
      L.push('基线外新增零测试路由明细：');
      L.push('');
      for (const f of exemption.failures) L.push(`- \`${f.root} ${f.routeRelToRoot}\``);
    }
    L.push('');
  }
  L.push('## 按子树分组统计');
  L.push('');
  L.push('> 口径：子树 = 路由相对其所属路由根路径的第一段；排序 = 子树零测试数降序 → 子树名升序。');
  L.push('');
  for (const rt of result.roots) {
    const list = result.statsByGroup[rt.id] ?? [];
    if (list.length === 0) continue;
    L.push(`### ${rt.label} — \`${rt.relRoot}\``);
    L.push('');
    L.push('| 子树 | 路由数 | 已覆盖 | 零测试 | 覆盖率 |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const b of list) {
      L.push(`| \`${b.group}/\` | ${b.total} | ${b.covered} | ${b.uncovered} | ${(b.coverageRate * 100).toFixed(1)}% |`);
    }
    L.push('');
  }
  L.push('## 零测试路由清单（按子树分组，缺口多的子树排前）');
  L.push('');
  if (result.uncovered.length === 0) {
    L.push('_无。所有 API 路由均有同级契约测试。_');
    L.push('');
    return L.join('\n');
  }
  for (const rt of result.roots) {
    const groups = result.uncoveredByGroup[rt.id];
    const names = Object.keys(groups);
    if (names.length === 0) continue;
    L.push(`### ${rt.label} — \`${rt.relRoot}\`（${result.uncoveredByRoot[rt.id].length} 个）`);
    L.push('');
    for (const g of names) {
      L.push(`- **\`${g}/\`**（${groups[g].length}）`);
      for (const item of groups[g]) L.push(`  - \`${item}\``);
    }
    L.push('');
  }
  return L.join('\n');
}

/**
 * 解析 --min-coverage 阈值（R319-C）。
 * 阈值口径：百分比，0 ≤ n ≤ 100，可带小数。
 * 非法输入（空串 / 非数字 / 负数 / > 100）一律视为用法错误（exit 2）。
 * @param {string} raw 原始字符串
 * @returns {{ value?: number, error?: string }}
 */
export function parseMinCoverage(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { error: '--min-coverage 缺少阈值参数' };
  }
  const s = String(raw).trim();
  // 仅接受十进制数字（允许 90 / 90.5 / 0 / 100），拒绝 90% / abc / 1e2 / Infinity
  if (!/^\d+(\.\d+)?$/.test(s)) {
    return { error: `--min-coverage 阈值非法: ${raw}（应为 0–100 的数字百分比）` };
  }
  const n = Number(s);
  if (!Number.isFinite(n)) {
    return { error: `--min-coverage 阈值非法: ${raw}（应为 0–100 的数字百分比）` };
  }
  if (n < 0 || n > 100) {
    return { error: `--min-coverage 阈值超出范围: ${raw}（应为 0–100）` };
  }
  return { value: n };
}

/** 参数解析。 */
export function parseArgs(argv) {
  const out = {
    json: false,
    markdown: false,
    check: false,
    help: false,
    root: process.cwd(),
    out: null,
    minCoverage: null,
    baseline: null,
    listBaseline: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--markdown' || a === '--md') out.markdown = true;
    else if (a === '--check') out.check = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--min-coverage') {
      if (i + 1 >= argv.length) return { error: '--min-coverage 缺少阈值参数' };
      const raw = argv[++i];
      const parsed = parseMinCoverage(raw);
      if (parsed.error) return { error: parsed.error };
      out.minCoverage = parsed.value;
    } else if (a.startsWith('--min-coverage=')) {
      const parsed = parseMinCoverage(a.slice('--min-coverage='.length));
      if (parsed.error) return { error: parsed.error };
      out.minCoverage = parsed.value;
    } else if (a === '--root') {
      if (i + 1 >= argv.length) return { error: '--root 缺少路径参数' };
      out.root = path.resolve(argv[++i]);
    } else if (a.startsWith('--root=')) out.root = path.resolve(a.slice('--root='.length));
    else if (a === '--out') {
      if (i + 1 >= argv.length) return { error: '--out 缺少路径参数' };
      out.out = path.resolve(argv[++i]);
    } else if (a.startsWith('--out=')) out.out = path.resolve(a.slice('--out='.length));
    else if (a === '--baseline') {
      if (i + 1 >= argv.length) return { error: '--baseline 缺少基线文件路径参数' };
      out.baseline = path.resolve(argv[++i]);
    } else if (a.startsWith('--baseline=')) out.baseline = path.resolve(a.slice('--baseline='.length));
    else if (a === '--list-baseline') out.listBaseline = true;
    else return { error: `未知参数: ${a}` };
  }
  // --out 隐含 Markdown 输出
  if (out.out) out.markdown = true;
  return out;
}

const USAGE = `用法: node scripts/audit-api-test-coverage.mjs [选项]

选项:
  (默认)      人类可读文本输出（总数 / 已覆盖 / 零测试清单，按子树分组）
  --json      机器可读 JSON 输出（stdout）
  --markdown  Markdown 报告输出（stdout）
  --out <f>   Markdown 报告写入文件 <f>（隐含 --markdown）
  --check     CI 门禁模式：存在零测试路由时打印清单并以 exit 1 结束
  --min-coverage <n>
              覆盖率阈值门禁：n 为百分比（0–100，可带小数）。
              实测覆盖率 **恰好等于阈值即通过**（>=）；低于阈值 → exit 1。
              可与 --check 同时使用，两道门禁任一不通过即 exit 1。
  --baseline <f>
              基线豁免（R320-C）：基线文件列出的**存量**零测试路由被豁免，
              只对**基线之外的新增**零测试路由 exit 1。
              基线文件每行一个路由标识 "<root id> <路由相对路径>"，
              以 # 开头的行与空行视为注释/空行。
              root id: backend = src/app/api，frontend = 7zi-frontend/src/app/api。
              基线文件不存在 / 格式非法 → exit 2。
              注：不带 --baseline 时 --check 严格性与之前完全一致。
  --list-baseline
              由当前审计结果生成基线文件内容（stdout）；
              配合 --out <f> 可直接落盘为基线文件。
  --root <d>  指定仓库根目录（默认：当前工作目录）
  -h, --help  显示本帮助

退出码:
  0  全部路由均具备契约测试（--check 门禁通过）/ 非 --check 模式正常完成
     覆盖率达标（--min-coverage 阈值门禁通过）
  1  存在零测试路由（仅 --check 模式）
     覆盖率低于 --min-coverage 阈值（仅 --min-coverage 模式）
  2  用法错误 / 运行错误（含 --min-coverage 阈值非法、
     基线文件不存在 / 格式非法）

基线与阈值门禁的关系:
  - 零测试门禁：基线豁免只作用于这一道门禁（豁免基线内的存量缺口）。
  - 覆盖率阈值门禁：**始终按全量覆盖率计算，不受基线豁免影响**；
    输出中额外给出豁免后的覆盖率，仅供参考，不参与门禁判定。
`;

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  if (parsed.error) {
    console.error(`error: ${parsed.error}\n${USAGE}`);
    return 2;
  }
  if (!fs.existsSync(parsed.root)) {
    console.error(`error: root not found: ${parsed.root}`);
    return 2;
  }

  let result;
  try {
    result = audit(parsed.root);
  } catch (e) {
    console.error(`error: 审计失败: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  // 基线生成模式（R320-C）：由当前审计结果生成基线文件内容
  if (parsed.listBaseline) {
    const content = formatBaseline(result);
    if (parsed.out) {
      try {
        fs.writeFileSync(parsed.out, content, 'utf8');
        console.error(`✓ 已写入 ${parsed.out}`);
      } catch (e) {
        console.error(`error: 写入失败: ${e instanceof Error ? e.message : String(e)}`);
        return 2;
      }
    } else {
      process.stdout.write(content);
    }
    return 0;
  }

  // 基线豁免（R320-C）：基线文件缺失 / 格式非法 → exit 2（用法错误）
  let baseline = null;
  if (parsed.baseline) {
    const loaded = loadBaseline(parsed.baseline);
    if (loaded.error) {
      console.error(`error: ${loaded.error}`);
      return 2;
    }
    baseline = { file: loaded.file, entries: loaded.entries };
  }

  // 覆盖率阈值门禁（R319-C）：与 --check 相互独立，两道门禁可叠加
  const threshold = evaluateThreshold(result, parsed.minCoverage);
  if (threshold.failed) {
    console.error(
      `error: 覆盖率 ${threshold.actualPercent.toFixed(1)}% 低于阈值 ${threshold.minCoverage}%`,
    );
  }

  // 基线豁免结果（R320-C）：只豁免基线内的存量零测试路由
  const exemption = applyBaseline(result, baseline);
  if (exemption.applied && exemption.stale.length > 0) {
    console.error(
      `warning: 基线中有 ${exemption.stale.length} 条过期条目（对应路由已被覆盖或已不存在），建议清理`,
    );
  }

  // 零测试门禁判定：有基线时只看「基线之外」的零测试路由
  const zeroTestFailed = exemption.failureCount > 0;

  if (parsed.check) {
    // 门禁模式：始终打印清单（便于 CI 日志定位）
    const gateExitCode = !zeroTestFailed && !threshold.failed ? 0 : 1;
    if (parsed.json) {
      console.log(formatJson(result, threshold, gateExitCode, exemption));
    } else if (parsed.markdown) {
      const md = formatMarkdown(result, threshold, exemption);
      if (parsed.out) {
        try {
          fs.writeFileSync(parsed.out, md, 'utf8');
          console.error(`✓ 已写入 ${parsed.out}`);
        } catch (e) {
          console.error(`error: 写入失败: ${e instanceof Error ? e.message : String(e)}`);
          return 2;
        }
      } else {
        console.log(md);
      }
    } else {
      console.log(formatHuman(result, threshold, exemption));
    }
    return gateExitCode;
  }

  if (parsed.json) {
    console.log(formatJson(result, threshold, threshold.failed ? 1 : 0, exemption));
    return threshold.failed ? 1 : 0;
  }
  if (parsed.markdown) {
    const md = formatMarkdown(result, threshold, exemption);
    if (parsed.out) {
      try {
        fs.writeFileSync(parsed.out, md, 'utf8');
        console.error(`✓ 已写入 ${parsed.out}`);
      } catch (e) {
        console.error(`error: 写入失败: ${e instanceof Error ? e.message : String(e)}`);
        return 2;
      }
    } else {
      console.log(md);
    }
    return threshold.failed ? 1 : 0;
  }
  console.log(formatHuman(result, threshold, exemption));
  return threshold.failed ? 1 : 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main(process.argv.slice(2)));
