/**
 * R317-C 自测：scripts/audit-api-test-coverage.mjs
 *
 * 风格沿用 scripts/check-numeric-parse.test.mjs：仅 node:test + node:assert/strict，
 * 零新增依赖，样本仓库建在系统临时目录（**不依赖真实仓库当前状态** ——
 * 真实仓会随其它 worker 的在制品变化）。
 *
 * 运行：node --test scripts/audit-api-test-coverage.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  audit,
  parseArgs,
  hasContractTest,
  collectRouteFiles,
  formatHuman,
  formatJson,
  formatMarkdown,
  groupKey,
  evaluateThreshold,
  parseMinCoverage,
  ROUTE_ROOTS,
  SIBLING_TEST_FILE,
  SIBLING_TEST_FILE_RE,
  TEST_FILE_RE,
} from './audit-api-test-coverage.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'audit-api-test-coverage.mjs');

/** 在临时目录造一个样本仓库。 */
function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r317c-audit-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content ?? 'export async function GET() { return Response.json({}); }\n');
  }
  return dir;
}

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function runCli(args, cwd) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout: out, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

// ---------- 样本仓库（后端 3 路由 + 前端 2 路由） ----------
const SAMPLE = {
  // 后端：a 路由有 __tests__ 目录且含 .test.ts → 覆盖
  'src/app/api/a/route.ts': 'export async function GET() { return Response.json({ a: 1 }); }\n',
  'src/app/api/a/__tests__/route.test.ts': 'import { test } from "vitest";\n',
  // 后端：b 路由同级有 route.test.ts → 覆盖
  'src/app/api/b/route.ts': 'export async function GET() { return Response.json({ b: 1 }); }\n',
  'src/app/api/b/route.test.ts': 'import { test } from "vitest";\n',
  // 后端：c 路由什么都没有 → 零测试
  'src/app/api/c/route.ts': 'export async function GET() { return Response.json({ c: 1 }); }\n',
  // 后端：d 子树零测试（分组用）
  'src/app/api/d/e/route.ts': 'export async function GET() { return Response.json({ d: 1 }); }\n',
  // 前端：f 路由有 __tests__ 且含 .spec.ts → 覆盖
  '7zi-frontend/src/app/api/f/route.ts': 'export async function GET() { return Response.json({ f: 1 }); }\n',
  '7zi-frontend/src/app/api/f/__tests__/f.spec.ts': 'import { test } from "vitest";\n',
  // 前端：g 路由零测试
  '7zi-frontend/src/app/api/g/route.ts': 'export async function GET() { return Response.json({ g: 1 }); }\n',
};

// ---------- 判定逻辑 ----------
test('hasContractTest: 同级 __tests__ 且含 *.test.ts → 覆盖', () => {
  const root = makeRepo({ 'src/app/api/a/route.ts': '', 'src/app/api/a/__tests__/route.test.ts': '' });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'tests-dir');
  } finally { rm(root); }
});

test('hasContractTest: 同级 __tests__ 且含 *.spec.ts → 覆盖', () => {
  const root = makeRepo({ 'src/app/api/a/route.ts': '', 'src/app/api/a/__tests__/x.spec.ts': '' });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'tests-dir');
  } finally { rm(root); }
});

test('hasContractTest: 同级 route.test.ts → 覆盖（sibling-test-file）', () => {
  const root = makeRepo({ 'src/app/api/b/route.ts': '', 'src/app/api/b/route.test.ts': '' });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/b'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'sibling-test-file');
  } finally { rm(root); }
});

test('hasContractTest: 仅有 __tests__ 目录但无 *.test.ts/*.spec.ts → 不覆盖', () => {
  const root = makeRepo({ 'src/app/api/a/route.ts': '', 'src/app/api/a/__tests__/helpers.ts': '' });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'));
    assert.equal(v.covered, false);
    assert.match(String(v.detail), /无 \*\.test\.ts/);
  } finally { rm(root); }
});

test('hasContractTest: 无任何测试 → 不覆盖', () => {
  const root = makeRepo({ 'src/app/api/c/route.ts': '' });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/c'));
    assert.equal(v.covered, false);
    assert.equal(v.detail, null);
  } finally { rm(root); }
});

test('hasContractTest: 父级共享 __tests__ 不算覆盖（口径保守）', () => {
  const root = makeRepo({ 'src/app/api/a/route.ts': '', 'src/app/api/__tests__/a.test.ts': '' });
  try {
    assert.equal(hasContractTest(path.join(root, 'src/app/api/a')).covered, false);
  } finally { rm(root); }
});

// ---------- 扫描范围 ----------
test('collectRouteFiles: 排除 __tests__ 内部与 node_modules，只收 route.ts', () => {
  const root = makeRepo({
    'src/app/api/x/route.ts': '',
    'src/app/api/x/__tests__/route.ts': '',
    'src/app/api/x/notroute.ts': '',
    'src/app/api/x/route.js': '',
    'src/app/api/node_modules/pkg/route.ts': '',
  });
  try {
    const files = collectRouteFiles(path.join(root, 'src/app/api'));
    assert.equal(files.length, 1);
    assert.ok(files[0].endsWith(path.join('src', 'app', 'api', 'x', 'route.ts')));
  } finally { rm(root); }
});

test('groupKey: 按子树首段分组，根级路由归 (root)', () => {
  assert.equal(groupKey('a2a/queue/route.ts'), 'a2a');
  assert.equal(groupKey('route.ts'), '(root)');
});

// ---------- 计数 ----------
test('audit: 样本仓库计数正确（总数 6 / 已覆盖 3 / 零测试 3）', () => {
  const root = makeRepo(SAMPLE);
  try {
    const r = audit(root);
    assert.equal(r.totals.routes, 6);
    assert.equal(r.totals.covered, 3);
    assert.equal(r.totals.uncovered, 3);
    assert.equal(r.ok, false);
    assert.equal(r.roots.length, ROUTE_ROOTS.length);
    const backend = r.roots.find((x) => x.id === 'backend');
    const frontend = r.roots.find((x) => x.id === 'frontend');
    assert.equal(backend.total, 4);
    assert.equal(backend.covered, 2);
    assert.equal(frontend.total, 2);
    assert.equal(frontend.covered, 1);
  } finally { rm(root); }
});

test('audit: 零测试清单按子树分组（后端 c/ 与 d/，前端 g/）', () => {
  const root = makeRepo(SAMPLE);
  try {
    const r = audit(root);
    const g = r.uncoveredByGroup;
    assert.deepEqual(Object.keys(g.backend).sort(), ['c', 'd']);
    assert.deepEqual(g.backend.c, ['c/route.ts']);
    assert.deepEqual(g.backend.d, ['d/e/route.ts']);
    assert.deepEqual(Object.keys(g.frontend), ['g']);
    assert.deepEqual(g.frontend.g, ['g/route.ts']);
  } finally { rm(root); }
});

test('audit: 空仓库 → 总数 0、ok=true', () => {
  const root = makeRepo({ 'README.md': 'x' });
  try {
    const r = audit(root);
    assert.equal(r.totals.routes, 0);
    assert.equal(r.totals.covered, 0);
    assert.equal(r.totals.uncovered, 0);
    assert.equal(r.ok, true);
  } finally { rm(root); }
});

// ---------- 输出格式 ----------
test('formatJson: JSON 结构完整（totals/roots/uncovered/uncoveredByGroup）', () => {
  const root = makeRepo(SAMPLE);
  try {
    const j = JSON.parse(formatJson(audit(root)));
    assert.equal(j.ok, false);
    assert.equal(j.exitCode, 1);
    assert.equal(j.totals.routes, 6);
    assert.equal(j.totals.covered, 3);
    assert.equal(j.totals.uncovered, 3);
    assert.ok(Array.isArray(j.roots));
    assert.equal(j.roots.length, 2);
    assert.ok(Array.isArray(j.uncovered));
    assert.equal(j.uncovered.length, 3);
    assert.ok(j.uncoveredByGroup.backend);
    assert.ok(j.uncoveredByGroup.frontend);
    for (const u of j.uncovered) {
      assert.deepEqual(Object.keys(u).sort(), ['covered', 'detail', 'group', 'root', 'route', 'routeRelToRoot', 'via']);
      assert.equal(u.covered, false);
    }
  } finally { rm(root); }
});

test('formatHuman / formatMarkdown: 含总数与零测试清单条目', () => {
  const root = makeRepo(SAMPLE);
  try {
    const r = audit(root);
    const h = formatHuman(r);
    assert.match(h, /总计 6 个路由/);
    assert.match(h, /已覆盖 3/);
    assert.match(h, /零测试 3/);
    assert.match(h, /c\/route\.ts/);

    const md = formatMarkdown(r);
    assert.match(md, /路由总数 \| 6/);
    assert.match(md, /已覆盖 \| 3/);
    assert.match(md, /零测试 \| 3/);
    assert.match(md, /`c\/route\.ts`/);
  } finally { rm(root); }
});

// ---------- CLI 退出码 ----------
test('CLI: --check 存在零测试路由 → exit 1 并打印清单', () => {
  const root = makeRepo(SAMPLE);
  try {
    const r = runCli(['--check', '--root', root], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /c\/route\.ts/);
    assert.match(r.stdout, /g\/route\.ts/);
  } finally { rm(root); }
});

test('CLI: --check 全部覆盖 → exit 0', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/__tests__/route.test.ts': '',
  });
  try {
    const r = runCli(['--check', '--root', root], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
  } finally { rm(root); }
});

test('CLI: 非 --check 模式即使有零测试路由也 exit 0', () => {
  const root = makeRepo(SAMPLE);
  try {
    assert.equal(runCli(['--root', root], root).code, 0);
    assert.equal(runCli(['--json', '--root', root], root).code, 0);
    assert.equal(runCli(['--markdown', '--root', root], root).code, 0);
  } finally { rm(root); }
});

test('CLI: --json 输出可被 JSON.parse 解析', () => {
  const root = makeRepo(SAMPLE);
  try {
    const r = runCli(['--json', '--root', root], root);
    const j = JSON.parse(r.stdout);
    assert.equal(j.totals.routes, 6);
    assert.equal(j.uncovered.length, 3);
  } finally { rm(root); }
});

test('CLI: --markdown --out 写文件', () => {
  const root = makeRepo(SAMPLE);
  const outFile = path.join(root, 'report.md');
  try {
    const r = runCli(['--markdown', '--out', outFile, '--root', root], root);
    assert.equal(r.code, 0);
    assert.ok(fs.existsSync(outFile));
    const md = fs.readFileSync(outFile, 'utf8');
    assert.match(md, /路由总数 \| 6/);
    assert.match(md, /`c\/route\.ts`/);
  } finally { rm(root); }
});

test('CLI: --help 输出用法且 exit 0', () => {
  const r = runCli(['--help'], process.cwd());
  assert.equal(r.code, 0);
  assert.match(r.stdout, /--check/);
  assert.match(r.stdout, /--root/);
  assert.match(r.stdout, /退出码/);
});

test('CLI: 未知参数 → exit 2；根目录不存在 → exit 2', () => {
  assert.equal(runCli(['--bogus'], process.cwd()).code, 2);
  assert.equal(runCli(['--root', '/nonexistent-path-xyz-317c'], process.cwd()).code, 2);
});

// ---------- parseArgs ----------
test('parseArgs: 各开关与 --root/--out 两种写法', () => {
  assert.equal(parseArgs([]).json, false);
  assert.equal(parseArgs(['--json']).json, true);
  assert.equal(parseArgs(['--markdown']).markdown, true);
  assert.equal(parseArgs(['--check']).check, true);
  assert.equal(parseArgs(['--help']).help, true);
  assert.ok(parseArgs(['--root', '/tmp/x']).root.endsWith('/tmp/x'));
  assert.ok(parseArgs(['--root=/tmp/y']).root.endsWith('/tmp/y'));
  assert.ok(parseArgs(['--out', '/tmp/o.md']).out.endsWith('/tmp/o.md'));
  assert.ok(parseArgs(['--out=/tmp/o.md']).out.endsWith('/tmp/o.md'));
  // --out 隐含 markdown
  assert.equal(parseArgs(['--out', '/tmp/o.md']).markdown, true);
  assert.ok(parseArgs(['--root']).error);
  assert.ok(parseArgs(['--out']).error);
  assert.ok(parseArgs(['--nope']).error);
});

// ================================================================
// R318-C：同级判定放宽为 route*.test.ts 后的新增自测
// ================================================================

// ---------- 常量与模式 ----------
test('R318-C: SIBLING_TEST_FILE_RE 接受仓内实际存在的非标准同级命名', () => {
  // 标准命名
  assert.equal(SIBLING_TEST_FILE_RE.test('route.test.ts'), true);
  assert.equal(SIBLING_TEST_FILE_RE.test('route.spec.ts'), true);
  // 仓内实际存在的非标准命名
  assert.equal(SIBLING_TEST_FILE_RE.test('route.t746-coverage.test.ts'), true);
  assert.equal(SIBLING_TEST_FILE_RE.test('route.error-paths.test.ts'), true);
  assert.equal(SIBLING_TEST_FILE_RE.test('route.integration.test.ts'), true);
  assert.equal(SIBLING_TEST_FILE_RE.test('route.coverage.test.ts'), true);
  // tsx 变体
  assert.equal(SIBLING_TEST_FILE_RE.test('route.test.tsx'), true);
  // 不该命中的：非 route 前缀 / 非测试后缀
  assert.equal(SIBLING_TEST_FILE_RE.test('foo.test.ts'), false);
  assert.equal(SIBLING_TEST_FILE_RE.test('route.ts'), false);
  // 以 route 开头即命中（glob `route*.test.ts` 语义）
  assert.equal(SIBLING_TEST_FILE_RE.test('routes.test.ts'), true);
  assert.equal(SIBLING_TEST_FILE_RE.test('route.helper.ts'), false);
  // 不以 route 开头 → 不命中
  assert.equal(SIBLING_TEST_FILE_RE.test('my-route.test.ts'), false);
});

test('R318-C: 常量导出保持向后兼容（SIBLING_TEST_FILE 仍为 route.test.ts）', () => {
  assert.equal(SIBLING_TEST_FILE, 'route.test.ts');
  assert.equal(TEST_FILE_RE.test('x.test.ts'), true);
});

// ---------- 新口径：非标准同级命名应判为已覆盖 ----------
test('R318-C: hasContractTest: 同级 route.t746-coverage.test.ts → 覆盖', () => {
  const root = makeRepo({
    'src/app/api/performance/alerts/route.ts': '',
    'src/app/api/performance/alerts/route.t746-coverage.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/performance/alerts'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'sibling-test-file');
    assert.match(String(v.detail), /route\.t746-coverage\.test\.ts/);
  } finally { rm(root); }
});

test('R318-C: hasContractTest: 同级 route.error-paths.test.ts → 覆盖', () => {
  const root = makeRepo({
    'src/app/api/analytics/export/route.ts': '',
    'src/app/api/analytics/export/route.error-paths.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/analytics/export'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'sibling-test-file');
    assert.match(String(v.detail), /route\.error-paths\.test\.ts/);
  } finally { rm(root); }
});

test('R318-C: hasContractTest: 同级 route.integration.test.ts → 覆盖', () => {
  const root = makeRepo({
    'src/app/api/csrf-token/route.ts': '',
    'src/app/api/csrf-token/route.integration.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/csrf-token'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'sibling-test-file');
  } finally { rm(root); }
});

test('R318-C: hasContractTest: 同级 route.coverage.test.ts → 覆盖', () => {
  const root = makeRepo({
    'src/app/api/workflow/[id]/versions/settings/route.ts': '',
    'src/app/api/workflow/[id]/versions/settings/route.coverage.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/workflow/[id]/versions/settings'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'sibling-test-file');
  } finally { rm(root); }
});

test('R318-C: hasContractTest: 标准 route.test.ts 与非标准命名并存时优先命中标准命名', () => {
  const root = makeRepo({
    'src/app/api/analytics/metrics/route.ts': '',
    'src/app/api/analytics/metrics/route.test.ts': '',
    'src/app/api/analytics/metrics/route.t746-coverage.test.ts': '',
    'src/app/api/analytics/metrics/route.error-paths.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/analytics/metrics'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'sibling-test-file');
    assert.equal(v.detail, 'route.test.ts');
  } finally { rm(root); }
});

test('R318-C: hasContractTest: 多个非标准同级命名同时存在 → 全部记入 detail', () => {
  const root = makeRepo({
    'src/app/api/x/route.ts': '',
    'src/app/api/x/route.t746-coverage.test.ts': '',
    'src/app/api/x/route.error-paths.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/x'));
    assert.equal(v.covered, true);
    assert.equal(v.via, 'sibling-test-file');
    assert.match(String(v.detail), /route\.error-paths\.test\.ts/);
    assert.match(String(v.detail), /route\.t746-coverage\.test\.ts/);
  } finally { rm(root); }
});

// ---------- 新口径：非 route* 前缀的同级文件不算覆盖（取舍：保守） ----------
test('R318-C: hasContractTest: 同级 foo.test.ts（非 route 前缀）→ 仍不算覆盖', () => {
  const root = makeRepo({
    'src/app/api/x/route.ts': '',
    'src/app/api/x/foo.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/x'));
    assert.equal(v.covered, false);
    assert.equal(v.via, null);
  } finally { rm(root); }
});

test('R318-C: hasContractTest: 同级 route.helper.ts（非测试后缀）→ 仍不算覆盖', () => {
  const root = makeRepo({
    'src/app/api/x/route.ts': '',
    'src/app/api/x/route.helper.ts': '',
  });
  try {
    assert.equal(hasContractTest(path.join(root, 'src/app/api/x')).covered, false);
  } finally { rm(root); }
});

// ---------- 口径未变项：父级共享 __tests__ 仍不计覆盖 ----------
test('R318-C: 父级共享 __tests__ 目录口径未变 → 仍不计覆盖', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/__tests__/a.test.ts': '',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'));
    assert.equal(v.covered, false);
    assert.equal(v.via, null);
  } finally { rm(root); }
});

test('R318-C: 祖父级共享 __tests__ 目录口径未变 → 仍不计覆盖', () => {
  const root = makeRepo({
    'src/app/api/a/b/route.ts': '',
    'src/app/api/__tests__/a.test.ts': '',
    'src/app/api/a/__tests__/b.test.ts': '',
  });
  try {
    // src/app/api/a/__tests__ 属于 a 的同级目录 —— 但对 a/b 而言是父级，仍不计
    assert.equal(hasContractTest(path.join(root, 'src/app/api/a/b')).covered, false);
  } finally { rm(root); }
});

test('R318-C: 父级共享 __tests__ 内的非标准命名同样不计覆盖', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/__tests__/route.t746-coverage.test.ts': '',
  });
  try {
    assert.equal(hasContractTest(path.join(root, 'src/app/api/a')).covered, false);
  } finally { rm(root); }
});

// ---------- audit 计数：新口径下非标准命名计入已覆盖 ----------
test('R318-C: audit: 非标准同级命名路由计入已覆盖，计数正确', () => {
  const root = makeRepo({
    'src/app/api/performance/alerts/route.ts': '',
    'src/app/api/performance/alerts/route.t746-coverage.test.ts': '',
    'src/app/api/performance/report/route.ts': '',
    'src/app/api/performance/report/route.t746-coverage.test.ts': '',
    'src/app/api/reports/custom/route.ts': '',
  });
  try {
    const r = audit(root);
    assert.equal(r.totals.routes, 3);
    assert.equal(r.totals.covered, 2);
    assert.equal(r.totals.uncovered, 1);
    assert.deepEqual(r.uncovered.map((u) => u.routeRelToRoot), ['reports/custom/route.ts']);
    assert.equal(r.ok, false);
  } finally { rm(root); }
});

test('R318-C: audit: 全部路由具备非标准同级测试 → ok=true / 零测试 0', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.t746-coverage.test.ts': '',
    'src/app/api/b/route.ts': '',
    'src/app/api/b/route.error-paths.test.ts': '',
    '7zi-frontend/src/app/api/c/route.ts': '',
    '7zi-frontend/src/app/api/c/route.integration.test.ts': '',
  });
  try {
    const r = audit(root);
    assert.equal(r.totals.routes, 3);
    assert.equal(r.totals.covered, 3);
    assert.equal(r.totals.uncovered, 0);
    assert.equal(r.ok, true);
    assert.equal(r.totals.coverageRate, 1);
  } finally { rm(root); }
});

// ---------- CLI 退出码语义未回归 ----------
test('R318-C: CLI: --check 有零测试路由 → 仍 exit 1（非标准命名不计为覆盖）', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/foo.test.ts': '',
  });
  try {
    const r = runCli(['--check', '--root', root], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /a\/route\.ts/);
  } finally { rm(root); }
});

test('R318-C: CLI: --check 全部被非标准同级命名覆盖 → exit 0', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.t746-coverage.test.ts': '',
  });
  try {
    const r = runCli(['--check', '--root', root], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
  } finally { rm(root); }
});

test('R318-C: CLI: 退出码语义整体未回归（0/1/2 三档）', () => {
  const covered = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.integration.test.ts': '',
  });
  const uncovered = makeRepo({ 'src/app/api/a/route.ts': '' });
  try {
    // 0：全覆盖（--check 通过）
    assert.equal(runCli(['--check', '--root', covered], covered).code, 0);
    // 1：有零测试（仅 --check）
    assert.equal(runCli(['--check', '--root', uncovered], uncovered).code, 1);
    // 0：非 --check 模式即便有零测试也 0
    assert.equal(runCli(['--root', uncovered], uncovered).code, 0);
    // 2：用法 / 运行错误
    assert.equal(runCli(['--bogus'], process.cwd()).code, 2);
    assert.equal(runCli(['--root', '/nonexistent-path-xyz-318c'], process.cwd()).code, 2);
  } finally { rm(covered); rm(uncovered); }
});

// ---------- 各输出模式在新口径下未回归 ----------
test('R318-C: text / json / markdown 三种输出模式在新口径下均正常且数据一致', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.t746-coverage.test.ts': '',
    'src/app/api/b/route.ts': '',
  });
  try {
    const text = runCli(['--root', root], root);
    assert.equal(text.code, 0);
    assert.match(text.stdout, /总计 2 个路由/);
    assert.match(text.stdout, /已覆盖 1/);
    assert.match(text.stdout, /零测试 1/);

    const json = runCli(['--json', '--root', root], root);
    assert.equal(json.code, 0);
    const j = JSON.parse(json.stdout);
    assert.equal(j.totals.routes, 2);
    assert.equal(j.totals.covered, 1);
    assert.equal(j.totals.uncovered, 1);
    assert.equal(j.exitCode, 1);

    const md = runCli(['--markdown', '--root', root], root);
    assert.equal(md.code, 0);
    assert.match(md.stdout, /路由总数 \| 2/);
    assert.match(md.stdout, /已覆盖 \| 1/);
    assert.match(md.stdout, /零测试 \| 1/);
  } finally { rm(root); }
});

test('R318-C: CLI: --check --json 仍以退出码表达门禁结果', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.error-paths.test.ts': '',
    'src/app/api/b/route.ts': '',
  });
  try {
    const r = runCli(['--check', '--json', '--root', root], root);
    assert.equal(r.code, 1);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, false);
    assert.equal(j.exitCode, 1);
    assert.equal(j.uncovered.length, 1);
  } finally { rm(root); }
});

// ================================================================
// R319-C：--min-coverage 覆盖率阈值门禁 + 按子树分组统计 / 缺口明细排序
// ================================================================

// ---------- 样本：覆盖率可精确推算的仓库 ----------

/** 4 路由 / 3 已覆盖 → 覆盖率 75% */
const SAMPLE_75 = {
  'src/app/api/a/route.ts': '',
  'src/app/api/a/route.test.ts': '',
  'src/app/api/b/route.ts': '',
  'src/app/api/b/route.test.ts': '',
  'src/app/api/c/route.ts': '',
  'src/app/api/c/route.test.ts': '',
  'src/app/api/d/route.ts': '',
};

/** 4 路由 / 4 已覆盖 → 覆盖率 100% */
const SAMPLE_100 = {
  'src/app/api/a/route.ts': '',
  'src/app/api/a/route.test.ts': '',
  'src/app/api/b/route.ts': '',
  'src/app/api/b/route.test.ts': '',
  'src/app/api/c/route.ts': '',
  'src/app/api/c/route.test.ts': '',
  'src/app/api/d/route.ts': '',
  'src/app/api/d/route.test.ts': '',
};

/** 3 路由 / 2 已覆盖 → 覆盖率 2/3 → coverageRate 0.6667 → 66.67% */
const SAMPLE_TWO_THIRDS = {
  'src/app/api/a/route.ts': '',
  'src/app/api/a/route.test.ts': '',
  'src/app/api/b/route.ts': '',
  'src/app/api/b/route.test.ts': '',
  'src/app/api/c/route.ts': '',
};

// ---------- parseMinCoverage ----------
test('R319-C: parseMinCoverage 接受 0–100 的数字百分比（含小数）', () => {
  assert.deepEqual(parseMinCoverage('90'), { value: 90 });
  assert.deepEqual(parseMinCoverage('0'), { value: 0 });
  assert.deepEqual(parseMinCoverage('100'), { value: 100 });
  assert.deepEqual(parseMinCoverage('90.5'), { value: 90.5 });
  assert.deepEqual(parseMinCoverage(' 66.67 '), { value: 66.67 });
});

test('R319-C: parseMinCoverage 拒绝非法输入（空/非数字/越界/科学计数法）', () => {
  assert.ok(parseMinCoverage('').error);
  assert.ok(parseMinCoverage('   ').error);
  assert.ok(parseMinCoverage(undefined).error);
  assert.ok(parseMinCoverage(null).error);
  assert.ok(parseMinCoverage('abc').error);
  assert.ok(parseMinCoverage('90%').error);
  assert.ok(parseMinCoverage('-1').error);
  assert.ok(parseMinCoverage('101').error);
  assert.ok(parseMinCoverage('1e2').error);
  assert.ok(parseMinCoverage('Infinity').error);
  assert.ok(parseMinCoverage('NaN').error);
});

test('R319-C: parseArgs 支持 --min-coverage <n> 与 --min-coverage=<n> 两种写法', () => {
  assert.equal(parseArgs(['--min-coverage', '90']).minCoverage, 90);
  assert.equal(parseArgs(['--min-coverage=90.5']).minCoverage, 90.5);
  // 默认未启用
  assert.equal(parseArgs([]).minCoverage, null);
  assert.equal(parseArgs(['--check']).minCoverage, null);
  // 缺值 / 非法值 → 用法错误
  assert.ok(parseArgs(['--min-coverage']).error);
  assert.ok(parseArgs(['--min-coverage', 'abc']).error);
  assert.ok(parseArgs(['--min-coverage=101']).error);
});

// ---------- evaluateThreshold ----------
test('R319-C: evaluateThreshold 恰好等于阈值 → 通过（>=）', () => {
  const root = makeRepo(SAMPLE_100);
  try {
    const r = audit(root);
    assert.equal(r.totals.coverageRate, 1);
    const t = evaluateThreshold(r, 100);
    assert.equal(t.actualPercent, 100);
    assert.equal(t.passed, true);
    assert.equal(t.failed, false);
    assert.equal(t.exitCode, 0);
  } finally { rm(root); }
});

test('R319-C: evaluateThreshold 低于阈值 → 不通过', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const r = audit(root);
    assert.equal(r.totals.coverageRate, 0.75);
    const t = evaluateThreshold(r, 80);
    assert.equal(t.actualPercent, 75);
    assert.equal(t.passed, false);
    assert.equal(t.failed, true);
    assert.equal(t.exitCode, 1);
  } finally { rm(root); }
});

test('R319-C: evaluateThreshold 高于阈值 → 通过', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const t = evaluateThreshold(audit(root), 70);
    assert.equal(t.actualPercent, 75);
    assert.equal(t.passed, true);
    assert.equal(t.failed, false);
    assert.equal(t.exitCode, 0);
  } finally { rm(root); }
});

test('R319-C: evaluateThreshold 未启用阈值（null）→ 不失败', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const t = evaluateThreshold(audit(root), null);
    assert.equal(t.minCoverage, null);
    assert.equal(t.passed, true);
    assert.equal(t.failed, false);
    assert.equal(t.exitCode, 0);
  } finally { rm(root); }
});

// ---------- CLI 阈值门禁（核心边界） ----------
test('R319-C: CLI: --min-coverage 恰好等于阈值 → exit 0', () => {
  const root = makeRepo(SAMPLE_100);
  try {
    const r = runCli(['--min-coverage', '100', '--root', root], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /实测 100\.0%/);
    assert.match(r.stdout, /阈值 ≥ 100% → 通过/);
  } finally { rm(root); }
});

test('R319-C: CLI: --min-coverage 低于阈值 → exit 1', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const r = runCli(['--min-coverage', '80', '--root', root], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /覆盖率 75\.0% 低于阈值 80%/);
    assert.match(r.stdout, /阈值 ≥ 80% → 未通过/);
  } finally { rm(root); }
});

test('R319-C: CLI: --min-coverage 高于阈值 → exit 0', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const r = runCli(['--min-coverage', '70', '--root', root], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /实测 75\.0%/);
    assert.match(r.stdout, /阈值 ≥ 70% → 通过/);
  } finally { rm(root); }
});

test('R319-C: CLI: --min-coverage 小数阈值恰好等于实测值 → exit 0（口径一致）', () => {
  // 2/3 → coverageRate 0.6667 → 实测 66.67%；阈值 66.67 恰好相等 → 通过
  const root = makeRepo(SAMPLE_TWO_THIRDS);
  try {
    const equal = runCli(['--min-coverage', '66.67', '--root', root], root);
    assert.equal(equal.code, 0, `期望 exit 0，实际 ${equal.code}：${equal.stdout}${equal.stderr}`);
    assert.match(equal.stdout, /实测 66\.7%/);
    const below = runCli(['--min-coverage', '66.68', '--root', root], root);
    assert.equal(below.code, 1, `期望 exit 1，实际 ${below.code}：${below.stdout}${below.stderr}`);
  } finally { rm(root); }
});

test('R319-C: CLI: --min-coverage 阈值非法 → exit 2', () => {
  assert.equal(runCli(['--min-coverage', 'abc'], process.cwd()).code, 2);
  assert.equal(runCli(['--min-coverage', '101'], process.cwd()).code, 2);
  assert.equal(runCli(['--min-coverage'], process.cwd()).code, 2);
});

test('R319-C: CLI: --check 与 --min-coverage 两道门禁独立生效（各自 exit 1）', () => {
  // 样本：75% 覆盖率（阈值 80 不达标）但存在零测试路由（--check 不达标）
  const root = makeRepo(SAMPLE_75);
  try {
    // 仅 --check：有零测试 → 1
    assert.equal(runCli(['--check', '--root', root], root).code, 1);
    // 仅 --min-coverage：覆盖率不足 → 1
    assert.equal(runCli(['--min-coverage', '80', '--root', root], root).code, 1);
    // 叠加：任一不达标 → 1
    assert.equal(runCli(['--check', '--min-coverage', '80', '--root', root], root).code, 1);
    // 阈值达标但仍有零测试 → 仍 1（--check 严格性未被阈值参数削弱）
    assert.equal(runCli(['--check', '--min-coverage', '50', '--root', root], root).code, 1);
  } finally { rm(root); }
});

test('R319-C: CLI: --check --min-coverage 两门禁均达标 → exit 0', () => {
  const root = makeRepo(SAMPLE_100);
  try {
    const r = runCli(['--check', '--min-coverage', '100', '--root', root], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
  } finally { rm(root); }
});

test('R319-C: CLI: --json 输出含 threshold 字段且 exitCode 反映阈值门禁', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const pass = runCli(['--json', '--min-coverage', '70', '--root', root], root);
    assert.equal(pass.code, 0);
    const jPass = JSON.parse(pass.stdout);
    assert.equal(jPass.threshold.minCoverage, 70);
    assert.equal(jPass.threshold.actualPercent, 75);
    assert.equal(jPass.threshold.passed, true);
    assert.equal(jPass.threshold.failed, false);
    // 阈值达标 → gateExitCode 0；exitCode 仍是 R318-C 语义（存在零测试 → 1）
    assert.equal(jPass.gateExitCode, 0);
    assert.equal(jPass.exitCode, 1);

    const fail = runCli(['--json', '--min-coverage', '80', '--root', root], root);
    assert.equal(fail.code, 1);
    const jFail = JSON.parse(fail.stdout);
    assert.equal(jFail.threshold.minCoverage, 80);
    assert.equal(jFail.threshold.actualPercent, 75);
    assert.equal(jFail.threshold.passed, false);
    assert.equal(jFail.threshold.failed, true);
    assert.equal(jFail.gateExitCode, 1);
    assert.equal(jFail.exitCode, 1);
  } finally { rm(root); }
});

test('R319-C: CLI: --check --json 的 exitCode / gateExitCode 均为门禁结果', () => {
  const root = makeRepo(SAMPLE_100);
  try {
    const r = runCli(['--check', '--json', '--min-coverage', '100', '--root', root], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.exitCode, 0);
    assert.equal(j.gateExitCode, 0);
  } finally { rm(root); }
});

test('R319-C: CLI: --markdown 输出含覆盖率阈值门禁小节', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const r = runCli(['--markdown', '--min-coverage', '80', '--root', root], root);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /## 覆盖率阈值门禁/);
    assert.match(r.stdout, /\| 阈值 \| ≥ 80% \|/);
    assert.match(r.stdout, /\| 实测覆盖率 \| 75\.0% \|/);
    assert.match(r.stdout, /\| 结论 \| \*\*未通过\*\* \|/);
  } finally { rm(root); }
});

// ---------- 按子树分组统计 ----------
test('R319-C: audit 输出 statsByGroup（按子树的全量统计）', () => {
  const root = makeRepo({
    'src/app/api/alpha/one/route.ts': '',
    'src/app/api/alpha/one/route.test.ts': '',
    'src/app/api/alpha/two/route.ts': '',
    'src/app/api/beta/one/route.ts': '',
    'src/app/api/beta/one/route.test.ts': '',
    'src/app/api/beta/two/route.ts': '',
    'src/app/api/beta/three/route.ts': '',
  });
  try {
    const r = audit(root);
    const list = r.statsByGroup.backend;
    assert.equal(list.length, 2);
    // 排序：子树零测试数降序（beta 2 > alpha 1）→ 子树名升序
    assert.deepEqual(list.map((b) => b.group), ['beta', 'alpha']);
    const beta = list[0];
    assert.equal(beta.total, 3);
    assert.equal(beta.covered, 1);
    assert.equal(beta.uncovered, 2);
    assert.equal(beta.coverageRate, Number((1 / 3).toFixed(4)));
    const alpha = list[1];
    assert.equal(alpha.total, 2);
    assert.equal(alpha.covered, 1);
    assert.equal(alpha.uncovered, 1);
    assert.equal(alpha.coverageRate, 0.5);
    // 前端根无路由 → 空数组
    assert.deepEqual(r.statsByGroup.frontend, []);
  } finally { rm(root); }
});

test('R319-C: statsByGroup 零测试子树排前、零缺口子树按名升序', () => {
  const root = makeRepo({
    'src/app/api/zeta/route.ts': '',
    'src/app/api/zeta/route.test.ts': '',
    'src/app/api/yank/route.ts': '',
    'src/app/api/yank/route.test.ts': '',
    'src/app/api/xray/route.ts': '',
    'src/app/api/xray/route.test.ts': '',
    'src/app/api/alpha/route.ts': '',
  });
  try {
    const r = audit(root);
    const list = r.statsByGroup.backend;
    assert.deepEqual(list.map((b) => b.group), ['alpha', 'xray', 'yank', 'zeta']);
    assert.equal(list[0].uncovered, 1);
    assert.equal(list[1].uncovered, 0);
  } finally { rm(root); }
});

test('R319-C: uncoveredByGroup 缺口明细排序（子树零测试数降序 → 组内路径升序）', () => {
  const root = makeRepo({
    'src/app/api/alpha/z/route.ts': '',
    'src/app/api/alpha/a/route.ts': '',
    'src/app/api/beta/m/route.ts': '',
    'src/app/api/beta/a/route.ts': '',
    'src/app/api/beta/b/route.ts': '',
  });
  try {
    const r = audit(root);
    const g = r.uncoveredByGroup.backend;
    // beta 缺口 3 > alpha 缺口 2 → beta 在前
    assert.deepEqual(Object.keys(g), ['beta', 'alpha']);
    // 组内按相对路径升序
    assert.deepEqual(g.beta, ['beta/a/route.ts', 'beta/b/route.ts', 'beta/m/route.ts']);
    assert.deepEqual(g.alpha, ['alpha/a/route.ts', 'alpha/z/route.ts']);
  } finally { rm(root); }
});

test('R319-C: text / markdown 输出含按子树分组统计小节', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const r = audit(root);
    const h = formatHuman(r);
    assert.match(h, /按子树分组统计/);
    // 文本模式只列有缺口的子树 + 零缺口子树汇总（完整表见 markdown）
    assert.match(h, /- d\/ （路由 1｜已覆盖 0｜零测试 1｜覆盖率 0\.0%）/);
    assert.match(h, /其余 3 个子树零测试 0/);
    assert.doesNotMatch(h, /- a\/ （路由 1｜已覆盖 1｜零测试 0/);

    const md = formatMarkdown(r);
    assert.match(md, /## 按子树分组统计/);
    assert.match(md, /\| `a\/` \| 1 \| 1 \| 0 \| 100\.0% \|/);
    assert.match(md, /\| `d\/` \| 1 \| 0 \| 1 \| 0\.0% \|/);
    // markdown 完整列出全部子树（含零缺口）
    assert.match(md, /\| `b\/` \| 1 \| 1 \| 0 \| 100\.0% \|/);
    assert.match(md, /\| `c\/` \| 1 \| 1 \| 0 \| 100\.0% \|/);
  } finally { rm(root); }
});

test('R319-C: 统计口径未变（总路由数 / 已覆盖 / 零测试 不因分组统计而改变）', () => {
  const root = makeRepo(SAMPLE_75);
  try {
    const r = audit(root);
    assert.equal(r.totals.routes, 4);
    assert.equal(r.totals.covered, 3);
    assert.equal(r.totals.uncovered, 1);
    assert.equal(r.totals.coverageRate, 0.75);
    // 分组统计的合计必须等于总计数
    const sumTotal = r.statsByGroup.backend.reduce((s, b) => s + b.total, 0);
    const sumCovered = r.statsByGroup.backend.reduce((s, b) => s + b.covered, 0);
    const sumUncovered = r.statsByGroup.backend.reduce((s, b) => s + b.uncovered, 0);
    assert.equal(sumTotal, r.totals.routes);
    assert.equal(sumCovered, r.totals.covered);
    assert.equal(sumUncovered, r.totals.uncovered);
  } finally { rm(root); }
});

test('R319-C: 既有退出码语义在未启用阈值时未回归（0/1/2 三档）', () => {
  const covered = makeRepo(SAMPLE_100);
  const uncovered = makeRepo(SAMPLE_75);
  try {
    assert.equal(runCli(['--check', '--root', covered], covered).code, 0);
    assert.equal(runCli(['--check', '--root', uncovered], uncovered).code, 1);
    assert.equal(runCli(['--root', uncovered], uncovered).code, 0);
    assert.equal(runCli(['--bogus'], process.cwd()).code, 2);
    assert.equal(runCli(['--root', '/nonexistent-path-xyz-319c'], process.cwd()).code, 2);
  } finally { rm(covered); rm(uncovered); }
});

// ================================================================
// R320-C：基线豁免（--baseline）+ 基线生成（--list-baseline）
// ================================================================

import {
  parseBaseline,
  loadBaseline,
  applyBaseline,
  formatBaseline,
  baselineKey,
} from './audit-api-test-coverage.mjs';

/** 写一个文本文件到目录，返回绝对路径。 */
function writeText(dir, rel, content) {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
  return abs;
}

/** 3 路由 / 1 已覆盖 → b、c 为零测试 */
const SAMPLE_BASE = {
  'src/app/api/a/route.ts': '',
  'src/app/api/a/route.test.ts': '',
  'src/app/api/b/route.ts': '',
  'src/app/api/c/route.ts': '',
};

// ---------- parseBaseline ----------
test('R320-C: parseBaseline 解析 "<root id> <路径>" 条目，忽略注释与空行', () => {
  const parsed = parseBaseline([
    '# 注释行',
    '',
    '   ',
    'backend b/route.ts',
    'frontend g/route.ts',
    '',
  ].join('\n'));
  assert.ok(!parsed.error, `不应报错: ${parsed.error}`);
  assert.equal(parsed.entries.length, 2);
  assert.deepEqual(parsed.entries[0], {
    root: 'backend',
    routeRelToRoot: 'b/route.ts',
    key: baselineKey('backend', 'b/route.ts'),
  });
  assert.deepEqual(parsed.entries[1].root, 'frontend');
  assert.deepEqual(parsed.entries[1].routeRelToRoot, 'g/route.ts');
});

test('R320-C: parseBaseline 接受带 root 前缀的路径写法并自动剥离', () => {
  const parsed = parseBaseline('backend src/app/api/b/route.ts\nfrontend 7zi-frontend/src/app/api/g/route.ts\n');
  assert.ok(!parsed.error, `不应报错: ${parsed.error}`);
  assert.deepEqual(parsed.entries[0].routeRelToRoot, 'b/route.ts');
  assert.deepEqual(parsed.entries[1].routeRelToRoot, 'g/route.ts');
});

test('R320-C: parseBaseline 拒绝非法格式（未知 root id / 字段数不对 / 非 route.ts / 绝对路径 / ..）', () => {
  assert.ok(parseBaseline('bogus b/route.ts\n').error);
  assert.ok(parseBaseline('backend b/route.ts extra\n').error);
  assert.ok(parseBaseline('backend b/handler.ts\n').error);
  assert.ok(parseBaseline('backend /abs/b/route.ts\n').error);
  assert.ok(parseBaseline('backend ../b/route.ts\n').error);
  assert.ok(parseBaseline('backend b\\route.ts\n').error);
});

test('R320-C: parseBaseline 重复条目忽略（不报错）', () => {
  const parsed = parseBaseline('backend b/route.ts\nbackend b/route.ts\n');
  assert.ok(!parsed.error);
  assert.equal(parsed.entries.length, 1);
});

test('R320-C: loadBaseline 文件不存在 → error（对应 CLI exit 2）', () => {
  const r = loadBaseline('/nonexistent-path-xyz-320c/baseline.txt');
  assert.ok(r.error);
  assert.match(r.error, /基线文件不存在/);
});

// ---------- applyBaseline ----------
test('R320-C: applyBaseline 无基线时不改变判定（豁免 0、失败数 = 全量零测试）', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const r = audit(root);
    const ex = applyBaseline(r, null);
    assert.equal(ex.applied, false);
    assert.equal(ex.exemptCount, 0);
    assert.equal(ex.failureCount, r.totals.uncovered);
    assert.equal(ex.coverageRateAll, ex.coverageRateExempt);
  } finally { rm(root); }
});

test('R320-C: applyBaseline 豁免基线内路由，基线外仍计失败', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const r = audit(root);
    const ex = applyBaseline(r, {
      file: '/tmp/base.txt',
      entries: parseBaseline('backend b/route.ts\n').entries,
    });
    assert.equal(ex.applied, true);
    assert.equal(ex.exemptCount, 1);
    assert.equal(ex.failureCount, 1);
    assert.deepEqual(ex.exempt.map((u) => u.routeRelToRoot), ['b/route.ts']);
    assert.deepEqual(ex.failures.map((u) => u.routeRelToRoot), ['c/route.ts']);
    // 豁免后参考覆盖率更高，但全量覆盖率不变
    assert.equal(ex.coverageRateAll, r.totals.coverageRate);
    assert.ok(ex.coverageRateExempt > ex.coverageRateAll);
  } finally { rm(root); }
});

test('R320-C: applyBaseline 基线条目过期（路由已覆盖/不存在）→ 记为 stale，不算失败', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const r = audit(root);
    const ex = applyBaseline(r, {
      file: '/tmp/base.txt',
      entries: parseBaseline('backend b/route.ts\nbackend a/route.ts\nbackend gone/route.ts\n').entries,
    });
    assert.equal(ex.exemptCount, 1);
    assert.equal(ex.failureCount, 1);
    assert.equal(ex.stale.length, 2);
    assert.deepEqual(ex.stale.map((s) => s.routeRelToRoot).sort(), ['a/route.ts', 'gone/route.ts']);
  } finally { rm(root); }
});

// ---------- formatBaseline ----------
test('R320-C: formatBaseline 输出全部零测试路由标识 + 注释头', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const content = formatBaseline(audit(root));
    assert.match(content, /# API 契约测试覆盖基线/);
    assert.match(content, /^backend b\/route\.ts$/m);
    assert.match(content, /^backend c\/route\.ts$/m);
    // 生成结果可被自身解析回来（幂等）
    const parsed = parseBaseline(content);
    assert.ok(!parsed.error, `不应报错: ${parsed.error}`);
    assert.equal(parsed.entries.length, 2);
  } finally { rm(root); }
});

// ---------- parseArgs ----------
test('R320-C: parseArgs 支持 --baseline <f> / --baseline=<f> / --list-baseline', () => {
  assert.equal(parseArgs(['--baseline', '/tmp/base.txt']).baseline, path.resolve('/tmp/base.txt'));
  assert.equal(parseArgs(['--baseline=/tmp/base.txt']).baseline, path.resolve('/tmp/base.txt'));
  assert.equal(parseArgs([]).baseline, null);
  assert.equal(parseArgs([]).listBaseline, false);
  assert.equal(parseArgs(['--list-baseline']).listBaseline, true);
  assert.ok(parseArgs(['--baseline']).error);
});

// ---------- CLI：基线豁免门禁（核心边界） ----------
test('R320-C: CLI: --check --baseline 基线内路由豁免 → exit 0', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const base = writeText(root, 'baseline.txt', '# 基线\nbackend b/route.ts\nbackend c/route.ts\n');
    const r = runCli(['--check', '--baseline', base, '--root', root], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /基线豁免/);
    assert.match(r.stdout, /豁免 2 条存量零测试路由/);
    assert.match(r.stdout, /基线外新增零测试 0 条/);
  } finally { rm(root); }
});

test('R320-C: CLI: --check --baseline 基线外新增零测试路由 → exit 1', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const base = writeText(root, 'baseline.txt', 'backend b/route.ts\n');
    const r = runCli(['--check', '--baseline', base, '--root', root], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /豁免 1 条存量零测试路由/);
    assert.match(r.stdout, /基线外新增零测试 1 条/);
    assert.match(r.stdout, /c\/route\.ts/);
  } finally { rm(root); }
});

test('R320-C: CLI: --check --baseline 基线文件缺失 → exit 2', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const r = runCli(['--check', '--baseline', path.join(root, 'nope.txt'), '--root', root], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /基线文件不存在/);
  } finally { rm(root); }
});

test('R320-C: CLI: --check --baseline 基线文件格式非法 → exit 2', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const base = writeText(root, 'baseline.txt', 'not-a-root b/route.ts\n');
    const r = runCli(['--check', '--baseline', base, '--root', root], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /格式非法/);
  } finally { rm(root); }
});

test('R320-C: CLI: --baseline 缺值 → exit 2（用法错误）', () => {
  assert.equal(runCli(['--baseline'], process.cwd()).code, 2);
});

// ---------- 默认行为回归（无 --baseline 时与改前完全一致） ----------
test('R320-C: CLI: 默认 --check 严格性未被削弱（无 --baseline → 行为与改前一致）', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    // 有零测试路由 → exit 1（改前亦为 1）
    const r = runCli(['--check', '--root', root], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    // 非 --check 模式 → exit 0
    assert.equal(runCli(['--root', root], root).code, 0);
    // JSON 输出不含基线生效信息（baseline.applied = false）
    const j = JSON.parse(runCli(['--json', '--root', root], root).stdout);
    assert.equal(j.baseline.applied, false);
    assert.equal(j.exitCode, 1);
    // 非 --check 模式下 gateExitCode 只由阈值门禁决定（改前亦如此）→ 0
    assert.equal(j.gateExitCode, 0);
  } finally { rm(root); }
});

test('R320-C: CLI: 无 --baseline 时 --min-coverage 阈值门禁行为未回归', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    // 全量覆盖率 1/3 = 33.33% → 阈值 90 不达标 → exit 1
    const fail = runCli(['--min-coverage', '90', '--root', root], root);
    assert.equal(fail.code, 1, `期望 exit 1，实际 ${fail.code}：${fail.stdout}${fail.stderr}`);
    // 阈值 30 达标 → exit 0
    const pass = runCli(['--min-coverage', '30', '--root', root], root);
    assert.equal(pass.code, 0, `期望 exit 0，实际 ${pass.code}：${pass.stdout}${pass.stderr}`);
  } finally { rm(root); }
});

test('R320-C: CLI: --baseline 不影响 --min-coverage 阈值门禁（阈值按全量覆盖率计算）', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const base = writeText(root, 'baseline.txt', 'backend b/route.ts\nbackend c/route.ts\n');
    // 豁免后参考覆盖率 100%，但阈值按全量 33.3% 判定 → 阈值 90 不达标 → exit 1
    const r = runCli(['--check', '--baseline', base, '--min-coverage', '90', '--root', root], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /覆盖率 33\.3% 低于阈值 90%/);
    // 阈值按全量口径（30）→ 达标，零测试门禁也因基线豁免通过 → exit 0
    const ok = runCli(['--check', '--baseline', base, '--min-coverage', '30', '--root', root], root);
    assert.equal(ok.code, 0, `期望 exit 0，实际 ${ok.code}：${ok.stdout}${ok.stderr}`);
  } finally { rm(root); }
});

// ---------- --list-baseline ----------
test('R320-C: CLI: --list-baseline 打印当前零测试路由清单（stdout）', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const r = runCli(['--list-baseline', '--root', root], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^backend b\/route\.ts$/m);
    assert.match(r.stdout, /^backend c\/route\.ts$/m);
    assert.doesNotMatch(r.stdout, /^backend a\/route\.ts$/m);
  } finally { rm(root); }
});

test('R320-C: CLI: --list-baseline --out 写文件，且产物可被 --baseline 复用', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const outFile = path.join(root, 'baseline.txt');
    const gen = runCli(['--list-baseline', '--out', outFile, '--root', root], root);
    assert.equal(gen.code, 0, `期望 exit 0，实际 ${gen.code}：${gen.stdout}${gen.stderr}`);
    assert.ok(fs.existsSync(outFile));
    // 生成的基线直接用于门禁 → 全部豁免 → exit 0
    const gate = runCli(['--check', '--baseline', outFile, '--root', root], root);
    assert.equal(gate.code, 0, `期望 exit 0，实际 ${gate.code}：${gate.stdout}${gate.stderr}`);
  } finally { rm(root); }
});

// ---------- 输出模式在基线下未回归 ----------
test('R320-C: CLI: --json 输出含 baseline 字段（豁免数 / 失败数 / 两种覆盖率）', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const base = writeText(root, 'baseline.txt', 'backend b/route.ts\n');
    const r = runCli(['--check', '--json', '--baseline', base, '--root', root], root);
    assert.equal(r.code, 1);
    const j = JSON.parse(r.stdout);
    assert.equal(j.baseline.applied, true);
    assert.equal(j.baseline.exemptCount, 1);
    assert.equal(j.baseline.failureCount, 1);
    assert.equal(j.baseline.coverageRateAll, Number((1 / 3).toFixed(4)));
    assert.equal(j.baseline.coverageRateExempt, Number((2 / 3).toFixed(4)));
    assert.equal(j.exitCode, 1);
  } finally { rm(root); }
});

test('R320-C: CLI: --markdown 输出含基线豁免小节', () => {
  const root = makeRepo(SAMPLE_BASE);
  try {
    const base = writeText(root, 'baseline.txt', 'backend b/route.ts\n');
    const r = runCli(['--markdown', '--baseline', base, '--root', root], root);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /## 基线豁免（R320-C）/);
    assert.match(r.stdout, /基线之外的新增零测试路由（门禁失败项）：1/);
  } finally { rm(root); }
});

test('R320-C: CLI: 退出码语义整体未回归（0/1/2 三档）', () => {
  const covered = makeRepo({ 'src/app/api/a/route.ts': '', 'src/app/api/a/route.test.ts': '' });
  const uncovered = makeRepo(SAMPLE_BASE);
  try {
    assert.equal(runCli(['--check', '--root', covered], covered).code, 0);
    assert.equal(runCli(['--check', '--root', uncovered], uncovered).code, 1);
    assert.equal(runCli(['--root', uncovered], uncovered).code, 0);
    assert.equal(runCli(['--bogus'], process.cwd()).code, 2);
    assert.equal(runCli(['--root', '/nonexistent-path-xyz-320c'], process.cwd()).code, 2);
  } finally { rm(covered); rm(uncovered); }
});

// ================================================================
// R321-B：测试文件活性校验（liveness validation）
// ================================================================

import {
  createLivenessChecker,
  resolveRelativeImport,
  extractImportSpecifiers,
  loadTypeScript,
  clearLivenessCache,
  LIVENESS_REASONS,
  RELATIVE_IMPORT_EXTENSIONS,
  RELATIVE_IMPORT_INDEX_FILES,
  BASELINE_GAP_REASONS,
} from './audit-api-test-coverage.mjs';

// ---------- 活性校验器直接调用 ----------
test('R321-B: LIVENESS_REASONS / BASELINE_GAP_REASONS 原因码常量口径正确', () => {
  assert.equal(LIVENESS_REASONS.UNLOADABLE, 'test-file-unloadable');
  assert.equal(LIVENESS_REASONS.IMPORT_UNRESOLVED, 'import-unresolved');
  assert.ok(BASELINE_GAP_REASONS.has('no-test-file'));
  assert.ok(BASELINE_GAP_REASONS.has(LIVENESS_REASONS.UNLOADABLE));
  assert.ok(BASELINE_GAP_REASONS.has(LIVENESS_REASONS.IMPORT_UNRESOLVED));
});

test('R321-B: RELATIVE_IMPORT_EXTENSIONS / INDEX_FILES 候选集口径正确', () => {
  assert.ok(RELATIVE_IMPORT_EXTENSIONS.includes('.ts'));
  assert.ok(RELATIVE_IMPORT_EXTENSIONS.includes('.tsx'));
  assert.ok(RELATIVE_IMPORT_INDEX_FILES.includes('index.ts'));
  assert.ok(RELATIVE_IMPORT_INDEX_FILES.includes('index.js'));
});

test('R321-B: loadTypeScript 在仓库内可解析到 TypeScript 编译器', () => {
  const ts = loadTypeScript(process.cwd());
  assert.ok(ts, '应能从仓内 node_modules 解析到 typescript');
  assert.equal(typeof ts.createSourceFile, 'function');
  assert.equal(typeof ts.preProcessFile, 'function');
});

test('R321-B: clearLivenessCache 清空缓存后重新校验仍得到一致结论', () => {
  const root = makeRepo({ 'src/app/api/a/route.test.ts': 'import { test } from "vitest";\n' });
  try {
    const abs = path.join(root, 'src/app/api/a/route.test.ts');
    const c1 = createLivenessChecker(root);
    const r1 = c1.check(abs);
    clearLivenessCache();
    const c2 = createLivenessChecker(root);
    const r2 = c2.check(abs);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
  } finally { rm(root); }
});

test('R321-B: 语法非法的测试文件 → 活性校验判定为 test-file-unloadable', () => {
  const root = makeRepo({
    'src/app/api/a/route.test.ts': 'export const broken = ((( ;\nfunction (\n',
  });
  try {
    const abs = path.join(root, 'src/app/api/a/route.test.ts');
    const checker = createLivenessChecker(root);
    const r = checker.check(abs);
    assert.equal(r.ok, false);
    assert.equal(r.reason, LIVENESS_REASONS.UNLOADABLE);
    assert.ok(r.detail);
  } finally { rm(root); }
});

test('R321-B: 相对导入指向不存在的文件 → 活性校验判定为 import-unresolved', () => {
  const root = makeRepo({
    'src/app/api/a/route.test.ts':
      'import { x } from "./definitely-missing-module";\nimport { test } from "vitest";\n',
  });
  try {
    const abs = path.join(root, 'src/app/api/a/route.test.ts');
    const checker = createLivenessChecker(root);
    const r = checker.check(abs);
    assert.equal(r.ok, false);
    assert.equal(r.reason, LIVENESS_REASONS.IMPORT_UNRESOLVED);
    assert.ok(String(r.detail).includes('definitely-missing-module'));
  } finally { rm(root); }
});

test('R321-B: 语法合法且相对导入可解析 → 活性校验通过', () => {
  const root = makeRepo({
    'src/app/api/a/helper.ts': 'export const h = 1;\n',
    'src/app/api/a/route.test.ts': 'import { h } from "./helper";\nimport { test } from "vitest";\n',
  });
  try {
    const abs = path.join(root, 'src/app/api/a/route.test.ts');
    const checker = createLivenessChecker(root);
    const r = checker.check(abs);
    assert.equal(r.ok, true);
    assert.equal(r.reason, null);
  } finally { rm(root); }
});

test('R321-B: 裸模块名与别名导入不参与校验（不误报 import-unresolved）', () => {
  const root = makeRepo({
    'src/app/api/a/route.test.ts':
      'import { test } from "vitest";\nimport { NextResponse } from "next/server";\nimport { x } from "@/lib/util";\n',
  });
  try {
    const abs = path.join(root, 'src/app/api/a/route.test.ts');
    const checker = createLivenessChecker(root);
    const r = checker.check(abs);
    assert.equal(r.ok, true);
    assert.equal(r.reason, null);
  } finally { rm(root); }
});

test('R321-B: resolveRelativeImport 支持裸路径 / 补扩展名 / 目录索引 / .js→.ts 映射', () => {
  const root = makeRepo({
    'src/app/api/a/helper.ts': 'export const h = 1;\n',
    'src/app/api/a/helper.js.ts': 'export const j = 1;\n',
    'src/app/api/a/sub/index.ts': 'export const s = 1;\n',
  });
  try {
    const dir = path.join(root, 'src/app/api/a');
    assert.ok(resolveRelativeImport(dir, './helper'));
    assert.ok(resolveRelativeImport(dir, './helper.js')); // .js → .ts 映射
    assert.ok(resolveRelativeImport(dir, './sub')); // 目录索引 index.ts
    assert.equal(resolveRelativeImport(dir, './nope-missing'), null);
    assert.equal(resolveRelativeImport(dir, 'vitest'), null); // 非相对说明符
  } finally { rm(root); }
});

test('R321-B: extractImportSpecifiers 能提取静态 / 动态 / 副作用导入', () => {
  const src = [
    'import a from "./a";',
    'export { b } from "./b";',
    'const c = await import("./c");',
    'import "./d";',
    'import { test } from "vitest";',
  ].join('\n');
  const ts = loadTypeScript(process.cwd());
  const specs = extractImportSpecifiers(src, ts);
  assert.ok(specs.includes('./a'));
  assert.ok(specs.includes('./b'));
  assert.ok(specs.includes('./d'));
  // 零依赖降级路径（ts = null）同样应能提取
  const specsFallback = extractImportSpecifiers(src, null);
  assert.ok(specsFallback.includes('./a'));
});

// ---------- hasContractTest 集成活性校验 ----------
test('R321-B: hasContractTest —— 语法非法的同级测试 → 不覆盖 + 原因码', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.test.ts': 'export const broken = ((( ;\n',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'), { root });
    assert.equal(v.covered, false);
    assert.equal(v.reason, LIVENESS_REASONS.UNLOADABLE);
    assert.equal(v.broken.length, 1);
  } finally { rm(root); }
});

test('R321-B: hasContractTest —— 相对导入不可解析的 __tests__ 测试 → 不覆盖 + 原因码', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/__tests__/route.test.ts': 'import { x } from "./gone";\n',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'), { root });
    assert.equal(v.covered, false);
    assert.equal(v.reason, LIVENESS_REASONS.IMPORT_UNRESOLVED);
  } finally { rm(root); }
});

test('R321-B: hasContractTest —— 多候选中至少一个有效即算覆盖，失效者记入 broken', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.test.ts': 'import { test } from "vitest";\n',
    'src/app/api/a/route.broken.test.ts': 'export const broken = ((( ;\n',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'), { root });
    assert.equal(v.covered, true);
    assert.equal(v.broken.length, 1);
    assert.equal(v.broken[0].reason, LIVENESS_REASONS.UNLOADABLE);
  } finally { rm(root); }
});

test('R321-B: hasContractTest —— liveness=false 时退化为存在性口径（向后兼容）', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.test.ts': 'export const broken = ((( ;\n',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/a'), { liveness: false });
    assert.equal(v.covered, true);
    assert.equal(v.broken.length, 0);
  } finally { rm(root); }
});

test('R321-B: audit —— 失效测试文件计入零测试并给出原因码，brokenTests 明细可读', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.test.ts': 'export const broken = ((( ;\n',
    'src/app/api/b/route.ts': '',
    'src/app/api/b/route.test.ts': 'import { x } from "./gone";\n',
    'src/app/api/c/route.ts': '',
    'src/app/api/c/route.test.ts': 'import { test } from "vitest";\n',
  });
  try {
    const r = audit(root);
    assert.equal(r.totals.routes, 3);
    assert.equal(r.totals.covered, 1);
    assert.equal(r.totals.uncovered, 2);
    assert.equal(r.ok, false);
    assert.equal(r.brokenTests.length, 2);
    assert.equal(r.uncoveredReasons.get('backend/a/route.ts'), LIVENESS_REASONS.UNLOADABLE);
    assert.equal(r.uncoveredReasons.get('backend/b/route.ts'), LIVENESS_REASONS.IMPORT_UNRESOLVED);
    assert.ok(r.livenessMode);
  } finally { rm(root); }
});

test('R321-B: CLI --check —— 存在失效测试文件 → exit 1 且输出标注原因码', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/route.test.ts': 'export const broken = ((( ;\n',
  });
  try {
    const r = runCli(['--check', '--root', root], root);
    assert.equal(r.code, 1);
    assert.ok(r.stdout.includes(LIVENESS_REASONS.UNLOADABLE));
  } finally { rm(root); }
});

// ================================================================
// R323-A：唯一声明自检（防止「整段代码被粘贴两次」再次损坏本脚本）
// ================================================================

const SCRIPT_SRC = fs.readFileSync(SCRIPT, 'utf8');

/**
 * 静态扫描脚本源码，抽取顶层声明名。
 * 覆盖：export const / export function / export let / const / function / let / class。
 */
function collectTopLevelDeclarations(src) {
  const names = [];
  const re = /^(?:export\s+)?(?:const|let|var|function|class|async\s+function)\s+([A-Za-z_$][\w$]*)/gm;
  let m;
  while ((m = re.exec(src)) !== null) {
    names.push({ name: m[1], index: m.index });
  }
  return names;
}

test('R323-A: 唯一声明自检 —— 脚本内无重名顶层声明', () => {
  const decls = collectTopLevelDeclarations(SCRIPT_SRC);
  assert.ok(decls.length > 20, `顶层声明过少，扫描可能失效: ${decls.length}`);
  const seen = new Map();
  const dups = [];
  for (const d of decls) {
    if (seen.has(d.name)) dups.push(`${d.name}（第 ${seen.get(d.name)} 行 / 第 ${d.index} 行附近）`);
    else seen.set(d.name, SCRIPT_SRC.slice(0, d.index).split('\n').length);
  }
  assert.deepEqual(dups, [], `检测到重名顶层声明: ${dups.join(', ')}`);
});

test('R323-A: 唯一声明自检 —— 关键活性校验标识符各只声明一次', () => {
  const decls = collectTopLevelDeclarations(SCRIPT_SRC);
  const counts = new Map();
  for (const d of decls) counts.set(d.name, (counts.get(d.name) ?? 0) + 1);
  for (const key of [
    'RELATIVE_IMPORT_INDEX_FILES',
    'RELATIVE_IMPORT_EXTENSIONS',
    'loadTypeScript',
    'clearLivenessCache',
    'resolveRelativeImport',
    'extractImportSpecifiers',
    'createLivenessChecker',
    'LIVENESS_REASONS',
    'BASELINE_GAP_REASONS',
  ]) {
    assert.equal(counts.get(key) ?? 0, 1, `${key} 声明次数应为 1，实际 ${counts.get(key) ?? 0}`);
  }
});

test('R323-A: 唯一声明自检 —— 脚本源码中不存在被整段复制的活性校验实现', () => {
  // 曾经的损坏形态：同一段代码出现两次 → 关键实现片段出现多次
  for (const marker of [
    'export function createLivenessChecker(root)',
    'export function loadTypeScript(root)',
    'export function resolveRelativeImport(fromDir, spec)',
    'export function extractImportSpecifiers(src, ts)',
    'export function clearLivenessCache()',
  ]) {
    const occurrences = SCRIPT_SRC.split(marker).length - 1;
    assert.equal(occurrences, 1, `片段 "${marker}" 出现 ${occurrences} 次（应为 1）`);
  }
});

test('R323-A: 唯一声明自检 —— 脚本与自测文件均通过 node --check', () => {
  const scriptPath = path.join(path.dirname(SCRIPT), 'audit-api-test-coverage.mjs');
  const testPath = path.join(path.dirname(SCRIPT), 'audit-api-test-coverage.test.mjs');
  for (const p of [scriptPath, testPath]) {
    const out = execFileSync(process.execPath, ['--check', p], { encoding: 'utf8' });
    assert.equal(typeof out, 'string');
  }
});

// ================================================================
// R325-B：裸 JSON 解析静态门禁（--check-json-guard）
// ================================================================

import {
  scanJsonGuard,
  parseJsonGuardHits,
  stripComments,
  isJsonGuardTestFile,
  collectJsonGuardFiles,
  BARE_JSON_CALL_RE,
  JSON_GUARD_HELPER,
} from './audit-api-test-coverage.mjs';

/** 构造一份 JSON guard 样本仓库（backend / frontend 两 root）。 */
function makeJsonGuardRepo(files) {
  return makeRepo(files);
}

const JG_REPO = {
  // backend：裸 json → 命中
  'src/app/api/hit/route.ts':
    'export async function POST(request: Request) {\n  const body = await request.json();\n  return Response.json(body);\n}\n',
  // backend：已用 helper → 不命中
  'src/app/api/guarded/route.ts':
    'import { readJsonBody } from "@/lib/api/read-json-body";\nexport async function POST(request: Request) {\n  const r = await readJsonBody(request);\n  return Response.json(r);\n}\n',
  // backend：注释里出现 → 不命中
  'src/app/api/commented/route.ts':
    '// 历史实现曾使用 await request.json()，现已收敛\n/* 旧代码：const body = await request.json(); */\nexport async function GET() { return Response.json({}); }\n',
  // backend：测试文件里的裸 json → 跳过
  'src/app/api/hit/__tests__/route.test.ts':
    'export async function POST(request: Request) {\n  const body = await request.json();\n  return body;\n}\n',
  // frontend：裸 json → 命中
  '7zi-frontend/src/app/api/fe/route.ts':
    'export async function POST(request: Request) {\n  const parsed = await request.json();\n  return Response.json(parsed);\n}\n',
  // frontend：已用 helper → 不命中
  '7zi-frontend/src/app/api/fe-ok/route.ts':
    'import { readJsonBody } from "@/app/api/_lib/read-json-body";\nexport async function POST(request: Request) {\n  const r = await readJsonBody(request);\n  return Response.json(r);\n}\n',
};

// ---------- parseJsonGuardHits ----------
test('R325-B: parseJsonGuardHits —— 裸 json 命中（返回 file/line/text）', () => {
  const src = 'const a = 1;\nconst body = await request.json();\n';
  const hits = parseJsonGuardHits(src, 'x/route.ts');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].file, 'x/route.ts');
  assert.equal(hits[0].line, 2);
  assert.ok(hits[0].text.includes('await request.json()'));
});

test('R325-B: parseJsonGuardHits —— req.json() 变体同样命中', () => {
  const src = 'const body = await req.json();\n';
  assert.equal(parseJsonGuardHits(src, 'a.ts').length, 1);
});

test('R325-B: parseJsonGuardHits —— 行注释中出现不算命中', () => {
  const src = '// const body = await request.json();\nconst ok = 1;\n';
  assert.deepEqual(parseJsonGuardHits(src, 'a.ts'), []);
});

test('R325-B: parseJsonGuardHits —— 块注释中出现不算命中', () => {
  const src = '/*\nconst body = await request.json();\n*/\n';
  assert.deepEqual(parseJsonGuardHits(src, 'a.ts'), []);
});

test('R325-B: parseJsonGuardHits —— 无裸调用则无命中', () => {
  assert.deepEqual(parseJsonGuardHits('const a = 1;\n', 'a.ts'), []);
});

// ---------- stripComments ----------
test('R325-B: stripComments —— 剥离注释但保留行号对齐（换行数不变）', () => {
  const src = 'a\n// c\nb\n/* d\n e */\nf\n';
  const out = stripComments(src);
  assert.equal(out.split('\n').length, src.split('\n').length);
  assert.ok(!out.includes('// c'));
  assert.ok(!out.includes('d'));
  assert.ok(out.includes('a'));
});

test('R325-B: stripComments —— 字符串字面量内容原样保留', () => {
  const src = 'const s = "await request.json()";\n';
  assert.ok(stripComments(src).includes('await request.json()'));
});

// ---------- isJsonGuardTestFile ----------
test('R325-B: isJsonGuardTestFile —— __tests__ 目录 / *.test.ts / *.spec.ts 判定为测试文件', () => {
  assert.equal(isJsonGuardTestFile('src/app/api/a/__tests__/route.test.ts'), true);
  assert.equal(isJsonGuardTestFile('src/app/api/a/route.test.ts'), true);
  assert.equal(isJsonGuardTestFile('src/app/api/a/route.spec.ts'), true);
  assert.equal(isJsonGuardTestFile('src/app/api/a/route.ts'), false);
  assert.equal(isJsonGuardTestFile('src/app/api/a/helper.ts'), false);
});

// ---------- scanJsonGuard ----------
test('R325-B: scanJsonGuard —— 命中裸 json、不命中已用 helper / 注释中 / 测试文件', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const { files } = collectJsonGuardFiles(root, 'all');
    const res = scanJsonGuard(files);
    const hitFiles = res.hits.map((h) => h.file);
    assert.equal(res.count, 2, `期望 2 条命中，实际 ${res.count}: ${hitFiles.join(', ')}`);
    assert.ok(hitFiles.some((f) => f.includes('src/app/api/hit/route.ts')));
    assert.ok(hitFiles.some((f) => f.includes('7zi-frontend/src/app/api/fe/route.ts')));
    assert.ok(!hitFiles.some((f) => f.includes('guarded')));
    assert.ok(!hitFiles.some((f) => f.includes('commented')));
    assert.ok(!hitFiles.some((f) => f.includes('__tests__')));
    assert.equal(res.passed, false);
    assert.ok(res.skipped >= 1, '测试文件应计入 skipped');
  } finally { rm(root); }
});

test('R325-B: scanJsonGuard —— 全部走 helper 时 passed=true / count=0', () => {
  const root = makeJsonGuardRepo({
    'src/app/api/ok/route.ts':
      'import { readJsonBody } from "@/lib/api/read-json-body";\nconst r = await readJsonBody(request);\n',
  });
  try {
    const { files } = collectJsonGuardFiles(root, 'all');
    const res = scanJsonGuard(files);
    assert.equal(res.count, 0);
    assert.equal(res.passed, true);
  } finally { rm(root); }
});

test('R325-B: collectJsonGuardFiles —— backend 与 frontend 两个 root 均可扫描', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const all = collectJsonGuardFiles(root, 'all');
    assert.equal(all.error, undefined);
    assert.equal(all.roots.length, 2);
    const be = collectJsonGuardFiles(root, 'backend');
    assert.ok(be.files.every((f) => f.root === 'backend'));
    assert.ok(be.files.some((f) => f.rel.includes('src/app/api/hit/route.ts')));
    const fe = collectJsonGuardFiles(root, 'frontend');
    assert.ok(fe.files.every((f) => f.root === 'frontend'));
    assert.ok(fe.files.some((f) => f.rel.includes('7zi-frontend/src/app/api/fe/route.ts')));
  } finally { rm(root); }
});

// ---------- parseArgs ----------
test('R325-B: parseArgs 支持 --check-json-guard（可与 --check / --min-coverage / --baseline 组合）', () => {
  const p = parseArgs(['--check-json-guard']);
  assert.equal(p.error, undefined);
  assert.equal(p.checkJsonGuard, true);
  const combo = parseArgs(['--check', '--min-coverage', '90', '--baseline', '/tmp/b.txt', '--check-json-guard']);
  assert.equal(combo.error, undefined);
  assert.equal(combo.check, true);
  assert.equal(combo.minCoverage, 90);
  assert.equal(combo.checkJsonGuard, true);
});

test('R325-B: parseArgs 不带 --check-json-guard 时该开关为 false（默认行为零削弱）', () => {
  assert.equal(parseArgs([]).checkJsonGuard, false);
  assert.equal(parseArgs(['--check']).checkJsonGuard, false);
});

test('R325-B: parseArgs --json-guard-root 非法 root id → error（对应 exit 2）', () => {
  assert.ok(parseArgs(['--check-json-guard', '--json-guard-root', 'nope']).error);
  assert.ok(parseArgs(['--json-guard-root=nope']).error);
  assert.equal(parseArgs(['--json-guard-root', 'backend']).error, undefined);
});

// ---------- CLI 退出码 ----------
test('R325-B: CLI --check-json-guard 存在裸 json 命中 → exit 1 并打印命中清单', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const r = runCli(['--check-json-guard'], root);
    assert.equal(r.code, 1);
    assert.ok(r.stdout.includes('JSON 解析门禁'), '文本输出应含 json guard 小节');
    assert.ok(r.stdout.includes('src/app/api/hit/route.ts'), '应列出真实命中文件');
  } finally { rm(root); }
});

test('R325-B: CLI --check-json-guard 无命中 → exit 0', () => {
  const root = makeJsonGuardRepo({
    'src/app/api/ok/route.ts':
      'import { readJsonBody } from "@/lib/api/read-json-body";\nconst r = await readJsonBody(request);\n',
  });
  try {
    const r = runCli(['--check-json-guard'], root);
    assert.equal(r.code, 0);
    assert.ok(r.stdout.includes('JSON 解析门禁'));
  } finally { rm(root); }
});

test('R325-B: CLI --check-json-guard 用法错误（未知 root id）→ exit 2', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const r = runCli(['--check-json-guard', '--json-guard-root', 'nope'], root);
    assert.equal(r.code, 2);
  } finally { rm(root); }
});

test('R325-B: CLI --check-json-guard 与 --check 组合：两道门禁同时生效', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    // 有裸 json 命中 + 有零测试路由 → 两道门禁都失败 → exit 1
    const r = runCli(['--check', '--check-json-guard'], root);
    assert.equal(r.code, 1);
    assert.ok(r.stdout.includes('JSON 解析门禁'));
  } finally { rm(root); }
});

test('R325-B: CLI --check-json-guard 与 --min-coverage 组合：json 命中单独即可 exit 1', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const r = runCli(['--min-coverage', '0', '--check-json-guard'], root);
    assert.equal(r.code, 1, 'json guard 命中应独立导致 exit 1');
  } finally { rm(root); }
});

test('R325-B: CLI 不带 --check-json-guard 时行为零回归（退出码与输出均不受影响）', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const plain = runCli([], root);
    const withGuard = runCli(['--check-json-guard'], root);
    assert.equal(plain.code, 0, '非门禁模式不应因裸 json 而失败');
    assert.ok(!plain.stdout.includes('JSON 解析门禁'), '未开启开关时不应输出 json guard 小节');
    assert.ok(withGuard.stdout.includes('JSON 解析门禁'));
  } finally { rm(root); }
});

test('R325-B: CLI --check-json-guard --json 输出含 jsonGuard 字段且可被解析', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const r = runCli(['--check-json-guard', '--json'], root);
    assert.equal(r.code, 1);
    const j = JSON.parse(r.stdout);
    assert.ok(j.jsonGuard, 'JSON 输出应含 jsonGuard 字段');
    assert.equal(j.jsonGuard.applied, true);
    assert.equal(j.jsonGuard.count, 2);
    assert.equal(j.jsonGuard.passed, false);
    assert.equal(j.jsonGuard.exitCode, 1);
    assert.equal(j.jsonGuard.hits.length, 2);
    assert.ok(j.jsonGuard.hits.every((h) => typeof h.file === 'string' && typeof h.line === 'number'));
  } finally { rm(root); }
});

test('R325-B: CLI --check-json-guard --markdown 输出含 JSON 解析门禁小节', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const r = runCli(['--check-json-guard', '--markdown'], root);
    assert.equal(r.code, 1);
    assert.ok(r.stdout.includes('## JSON 解析门禁'), 'Markdown 应含 json guard 小节');
    assert.ok(r.stdout.includes('src/app/api/hit/route.ts'));
  } finally { rm(root); }
});

test('R325-B: 三种输出模式（text / json / markdown）均含 json guard 小节', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const t = runCli(['--check-json-guard'], root);
    assert.ok(t.stdout.includes('JSON 解析门禁'));
    const j = runCli(['--check-json-guard', '--json'], root);
    assert.ok(JSON.parse(j.stdout).jsonGuard);
    const m = runCli(['--check-json-guard', '--markdown'], root);
    assert.ok(m.stdout.includes('## JSON 解析门禁'));
  } finally { rm(root); }
});

test('R325-B: CLI --check-json-guard --json 的 exitCode / gateExitCode 均反映 json guard 门禁', () => {
  const root = makeJsonGuardRepo(JG_REPO);
  try {
    const r = runCli(['--check-json-guard', '--json'], root);
    assert.equal(r.code, 1);
    const j = JSON.parse(r.stdout);
    assert.equal(j.exitCode, 1);
    assert.equal(j.gateExitCode, 1);
  } finally { rm(root); }
});

test('R325-B: CLI 不带 --check-json-guard --json 时 exitCode / gateExitCode 未回归', () => {
  // 仓库内所有路由都有契约测试 → 零测试门禁通过 → exitCode / gateExitCode 均为 0
  const root = makeJsonGuardRepo({
    'src/app/api/hit/route.ts':
      'export async function POST(request: Request) {\n  const body = await request.json();\n  return Response.json(body);\n}\n',
    'src/app/api/hit/route.test.ts': 'import { test } from "vitest";\n',
  });
  try {
    const r = runCli(['--json'], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.exitCode, 0);
    assert.equal(j.gateExitCode, 0);
    assert.equal(j.jsonGuard.applied, false);
    assert.equal(j.jsonGuard.count, 0);
    assert.equal(j.jsonGuard.passed, true);
  } finally { rm(root); }
});

test('R325-B: 常量导出 —— BARE_JSON_CALL_RE 与 JSON_GUARD_HELPER 口径正确', () => {
  assert.ok(BARE_JSON_CALL_RE instanceof RegExp);
  assert.equal(JSON_GUARD_HELPER, 'readJsonBody');
  // 注意：BARE_JSON_CALL_RE 带 /g 标志，.test() 会推进 lastIndex（stateful），
  // 故此处用独立副本断言，避免相互干扰。
  const re = () => new RegExp(BARE_JSON_CALL_RE.source, 'g');
  assert.ok(re().test('await request.json()'));
  assert.ok(re().test('await req.json()'));
  assert.ok(re().test('const b = await request . json ()'));
  assert.ok(!re().test('const b = request.json()'));
});

// ================================================================
// R332-B：补齐既有自测的缺口
//
// 上面 R317-C ~ R325-B 的用例已覆盖「判定逻辑 / 输出格式 / 退出码」主干，
// 但以下分支**只被实现、从未被断言**，属于真实覆盖缺口：
//   ① applyBaseline 的 stale 原因码区分（now-covered vs route-missing）
//      —— 原用例只断言 stale.length 与路径集合，未断言 reason；
//   ② R321-B 豁免条目构成拆分（无测试文件 vs 测试文件失效）
//      —— 原用例未断言 exemptNoTestFileCount / exemptBrokenTestCount / exemptBrokenTest；
//   ③ CLI 层「过期基线条目」的 warning 与建议清理文案（只断言了函数层）；
//   ④ --json-guard-root 的**范围过滤**语义（backend 只扫 backend）；
//   ⑤ --check-json-guard 在**没有任何路由根**的仓库里 → exit 2；
//   ⑥ --out 写入失败（目录不存在）→ exit 2；
//   ⑦ 失效测试文件明细（brokenTests）在文本/JSON 输出中的呈现。
//
// 全部使用临时 fixture（makeRepo），不依赖真实仓库状态。
// ================================================================

/** 造一个含「已覆盖 / 无测试 / 测试文件失效」三类路由的样本仓库。 */
function makeMixedRepo() {
  return makeRepo({
    // 已覆盖（有效测试）
    'src/app/api/cover/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'src/app/api/cover/route.test.ts': 'import { test } from "vitest";\n',
    // 零测试（根本没有测试文件）
    'src/app/api/miss/route.ts': 'export async function GET() { return Response.json({}); }\n',
    // 测试文件存在但跑不起来（语法非法）
    'src/app/api/broken/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'src/app/api/broken/route.test.ts': 'const a = ;\n',
  });
}

// ---------- ① stale 原因码区分 ----------
test('R332-B: applyBaseline 过期条目的原因码区分 now-covered（已覆盖）与 route-missing（路由不存在）', () => {
  const root = makeMixedRepo();
  try {
    const r = audit(root);
    const ex = applyBaseline(r, {
      file: '/tmp/base.txt',
      entries: parseBaseline(
        'backend cover/route.ts\nbackend miss/route.ts\nbackend broken/route.ts\nbackend gone/route.ts\n',
      ).entries,
    });
    const byPath = Object.fromEntries(ex.stale.map((s) => [s.routeRelToRoot, s.reason]));
    assert.equal(byPath['cover/route.ts'], 'now-covered', '已具备有效测试的路由 → now-covered');
    assert.equal(byPath['gone/route.ts'], 'route-missing', '已不存在的路由 → route-missing');
    // 已被覆盖 / 不存在的条目都不得计为失败
    assert.equal(ex.failureCount, 0);
    assert.equal(ex.exemptCount, 2);
  } finally { rm(root); }
});

// ---------- ② 豁免条目构成拆分（R321-B） ----------
test('R332-B: applyBaseline 豁免条目按成因拆分（无测试文件 vs 测试文件失效）', () => {
  const root = makeMixedRepo();
  try {
    const r = audit(root);
    const ex = applyBaseline(r, {
      file: '/tmp/base.txt',
      entries: parseBaseline('backend miss/route.ts\nbackend broken/route.ts\n').entries,
    });
    assert.equal(ex.exemptCount, 2);
    assert.equal(ex.exemptNoTestFileCount, 1, 'miss 路由根本没有测试文件');
    assert.equal(ex.exemptBrokenTestCount, 1, 'broken 路由的测试文件跑不起来');
    assert.equal(ex.exemptBrokenTest.length, 1);
    assert.equal(ex.exemptBrokenTest[0].routeRelToRoot, 'broken/route.ts');
    assert.equal(ex.exemptBrokenTest[0].reason, LIVENESS_REASONS.UNLOADABLE);
  } finally { rm(root); }
});

test('R332-B: --json 输出的 baseline 字段含豁免构成拆分（exemptNoTestFileCount / exemptBrokenTestCount）', () => {
  const root = makeMixedRepo();
  try {
    const base = writeText(root, 'baseline.txt', 'backend miss/route.ts\nbackend broken/route.ts\n');
    const r = runCli(['--json', '--baseline', base, '--root', root], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.baseline.applied, true);
    assert.equal(j.baseline.exemptCount, 2);
    assert.equal(j.baseline.exemptNoTestFileCount, 1);
    assert.equal(j.baseline.exemptBrokenTestCount, 1);
    assert.equal(j.baseline.exemptBrokenTest[0].routeRelToRoot, 'broken/route.ts');
    assert.equal(j.baseline.failureCount, 0);
  } finally { rm(root); }
});

// ---------- ③ CLI 层过期基线条目 warning ----------
test('R332-B（负向）: CLI 对已覆盖 / 已不存在的基线条目打印 warning 并建议清理', () => {
  const root = makeMixedRepo();
  try {
    const base = writeText(root, 'baseline.txt', 'backend cover/route.ts\nbackend gone/route.ts\n');
    const r = runCli(['--check', '--baseline', base, '--root', root], root);
    assert.equal(r.code, 1, `期望 exit 1（基线外仍有零测试路由），实际 ${r.code}`);
    assert.match(r.stderr, /过期条目/);
    assert.match(r.stderr, /now-covered/);
    assert.match(r.stderr, /cover\/route\.ts/);
    // route-missing 条目只在正文清单里逐条列出（stderr 的 warning 只点名 now-covered）
    assert.match(r.stdout, /route-missing/);
    assert.match(r.stdout, /gone\/route\.ts/);
  } finally { rm(root); }
});

test('R332-B: CLI 文本输出含「豁免条目构成」小节与失效测试明细', () => {
  const root = makeMixedRepo();
  try {
    const base = writeText(root, 'baseline.txt', 'backend miss/route.ts\nbackend broken/route.ts\n');
    const r = runCli(['--baseline', base, '--root', root], root);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /豁免条目构成：无测试文件 1 条｜测试文件失效（活性校验不通过）1 条/);
    assert.match(r.stdout, /\[失效测试\] backend broken\/route\.ts/);
    assert.match(r.stdout, /失效测试文件明细/);
  } finally { rm(root); }
});

// ---------- ④ --json-guard-root 范围过滤 ----------
test('R332-B: --json-guard-root backend 只扫描 backend 路由根（frontend 命中被排除）', () => {
  const root = makeRepo({
    'src/app/api/hit/route.ts':
      'export async function POST(request: Request) {\n  const body = await request.json();\n  return Response.json(body);\n}\n',
    '7zi-frontend/src/app/api/fe/route.ts':
      'export async function POST(request: Request) {\n  const body = await request.json();\n  return Response.json(body);\n}\n',
  });
  try {
    const onlyBackend = runCli(['--check-json-guard', '--json-guard-root', 'backend', '--json', '--root', root], root);
    const jb = JSON.parse(onlyBackend.stdout);
    assert.equal(jb.jsonGuard.rootFilter, 'backend');
    assert.equal(jb.jsonGuard.scanned, 1, '只应扫描 backend 下的 1 个文件');
    assert.equal(jb.jsonGuard.count, 1);
    assert.equal(jb.jsonGuard.hits[0].root, 'backend');
    assert.equal(jb.jsonGuard.hits[0].file, 'src/app/api/hit/route.ts');

    const all = runCli(['--check-json-guard', '--json', '--root', root], root);
    const ja = JSON.parse(all.stdout);
    assert.equal(ja.jsonGuard.rootFilter, 'all');
    assert.equal(ja.jsonGuard.scanned, 2, 'all 应扫描两个路由根下的文件');
    assert.equal(ja.jsonGuard.count, 2);
  } finally { rm(root); }
});

// ---------- ⑤ 无任何路由根 → exit 2 ----------
test('R332-B（负向）: --check-json-guard 在没有任何路由根的仓库里 → exit 2', () => {
  const root = makeRepo({ 'README.md': '# 空仓\n' });
  try {
    const r = runCli(['--check-json-guard', '--root', root], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /找不到任何路由根/);
  } finally { rm(root); }
});

// ---------- ⑥ --out 写入失败 → exit 2 ----------
test('R332-B（负向）: --out 目标目录不存在 → exit 2（写入失败）', () => {
  const root = makeMixedRepo();
  try {
    const out = path.join(root, 'no-such-dir', 'report.md');
    const r = runCli(['--out', out, '--root', root], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /写入失败/);
  } finally { rm(root); }
});

// ---------- ⑦ 失效测试文件明细呈现 ----------
test('R332-B: 失效测试文件在 JSON 输出的 brokenTests / uncoveredReasons 中可定位', () => {
  const root = makeMixedRepo();
  try {
    const r = runCli(['--json', '--root', root], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.brokenTests.length, 1, 'broken 路由应有 1 个失效测试文件');
    assert.equal(j.brokenTests[0].reason, LIVENESS_REASONS.UNLOADABLE);
    assert.match(j.brokenTests[0].file, /broken\/route\.test\.ts$/);
    assert.equal(j.uncoveredReasons['backend/broken/route.ts'], LIVENESS_REASONS.UNLOADABLE);
    // miss 路由是「单纯没有测试文件」→ 无原因码
    assert.equal(j.uncoveredReasons['backend/miss/route.ts'], undefined);
    assert.equal(j.totals.uncovered, 2);
  } finally { rm(root); }
});

// ================================================================
// R333-A 回归用例：失效测试文件路径口径统一（相对路由根）
//
// 背景：R332-B 遗留红灯用例「失效测试文件在 JSON 输出的 brokenTests /
// uncoveredReasons 中可定位」要求 brokenTests[].file 恒为**相对路由根**的路径
// （如 broken/route.test.ts）；修复前同级文件只记文件名（route.test.ts），
// 与 __tests__/ 内文件的 `__tests__/x.test.ts` 口径不一致。
//
// 本节只**新增**用例，不删改任何既有用例。
// ================================================================

test('R333-A: hasContractTest —— 同级失效测试文件的 file 恒为相对路由根的路径', () => {
  const root = makeRepo({
    'src/app/api/broken/route.ts': '',
    'src/app/api/broken/route.test.ts': 'const a = ;\n',
  });
  try {
    const v = hasContractTest(path.join(root, 'src/app/api/broken'), { root });
    assert.equal(v.covered, false);
    assert.equal(v.broken.length, 1);
    assert.equal(v.broken[0].file, 'broken/route.test.ts', '必须是路由根相对路径');
  } finally { rm(root); }
});

test('R333-A: hasContractTest —— __tests__/ 内失效测试文件的 file 与同级文件口径一致', () => {
  const root = makeRepo({
    'src/app/api/a/route.ts': '',
    'src/app/api/a/__tests__/route.test.ts': 'const a = ;\n',
    'src/app/api/b/route.ts': '',
    'src/app/api/b/route.test.ts': 'const a = ;\n',
  });
  try {
    const dirFile = hasContractTest(path.join(root, 'src/app/api/a'), { root });
    const siblingFile = hasContractTest(path.join(root, 'src/app/api/b'), { root });
    assert.equal(dirFile.broken[0].file, 'a/__tests__/route.test.ts');
    assert.equal(siblingFile.broken[0].file, 'b/route.test.ts');
    // 两者都必须是「路由根 + 目录层级 + 文件名」，不含仓库根前缀
    for (const f of [dirFile.broken[0].file, siblingFile.broken[0].file]) {
      assert.ok(!f.startsWith('src/app/api'), `不得含路由根前缀：${f}`);
      assert.ok(!f.startsWith('/'), `不得为绝对路径：${f}`);
    }
  } finally { rm(root); }
});

test('R333-A: audit —— brokenTests[].file 为路由根相对路径，route 字段仍为仓库根相对路径', () => {
  const root = makeMixedRepo();
  try {
    const r = audit(root);
    assert.equal(r.brokenTests.length, 1);
    assert.equal(r.brokenTests[0].file, 'broken/route.test.ts');
    assert.equal(r.brokenTests[0].route, 'src/app/api/broken/route.ts', 'route 字段口径不变');
  } finally { rm(root); }
});

test('R333-A: --json 输出 —— uncoveredReasons 只含有原因码的路由（无原因码者不出现）', () => {
  const root = makeMixedRepo();
  try {
    const r = runCli(['--json', '--root', root], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.uncoveredReasons['backend/broken/route.ts'], LIVENESS_REASONS.UNLOADABLE);
    assert.equal(j.uncoveredReasons['backend/miss/route.ts'], undefined);
    assert.ok(!('backend/miss/route.ts' in j.uncoveredReasons), '无原因码的路由不得出现在 uncoveredReasons 里');
  } finally { rm(root); }
});

test('R333-A: 文本输出的「失效测试文件明细」打印路由根相对路径', () => {
  const root = makeMixedRepo();
  try {
    const r = runCli(['--root', root], root);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /失效测试文件明细/);
    assert.match(r.stdout, /broken\/route\.test\.ts/);
  } finally { rm(root); }
});
