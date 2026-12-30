/**
 * T997 新增测试：scripts/check-numeric-parse.mjs
 *
 * 参考 scripts/env-scan-catalog.test.mjs 风格：仅 node:test + node:assert/strict
 * + 临时 fixture 目录，零新增依赖，导入被测脚本导出的纯函数做隔离验证。
 *
 * 运行：node --test scripts/check-numeric-parse.test.mjs
 *
 * 覆盖（任务单要求）：裸 parseInt/parseFloat 命中、经 helper 不命中、
 * 注释提及不命中、白名单命中不报错、退出码正确（经子进程实跑 CLI）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  scanContent,
  stripLine,
  runCheck,
  parseArgs,
  collectRouteFiles,
  detectStaleAutoExemptions,
  detectStaleAllowlistAnchors,
  computeExitCode,
  formatPruneSuggestion,
  autoExemptFromEnv,
  AUTO_EXEMPT_ENV,
  ALLOWLIST,
  AUTO_EXEMPT_FILES,
  PAGINATION_LIBS,
  SCAN_TREES,
} from './check-numeric-parse.mjs';
import {
  detectStaleExemptions,
  detectStaleAnchors,
  detectListDrift,
  STALE_REASON,
} from './lib/guard-stale.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-numeric-parse.mjs');

/**
 * R349-C：构造一条「整条路径型自动豁免」并**临时注入环境变量**。
 *
 * 背景：R349-C 把 AUTO_EXEMPT_FILES 清空（11 → 0 条），因为 11 条全部腐化。
 * 清理后仍必须能验证「路径型豁免机制本身没坏」——
 *   ① 用 overrides.autoExemptFiles 注入（纯函数层）；
 *   ② 用环境变量注入（CLI 层，见 autoExemptFromEnv）。
 * 环境变量是**运行期临时**的，不落盘、不污染仓库源码。
 */
function withAutoExemptEnv(files, fn) {
  const prev = process.env[AUTO_EXEMPT_ENV];
  process.env[AUTO_EXEMPT_ENV] = files.join('\n');
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env[AUTO_EXEMPT_ENV];
    else process.env[AUTO_EXEMPT_ENV] = prev;
  }
}

function makeTree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't997-numparse-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

function runCli(args, cwd) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // execFileSync 成功时直接返回 stdout 字符串（非对象）
    return { code: 0, stdout: out, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

// ---------- 裸命中 ----------
test('scanContent: 裸 parseInt(/parseFloat( 命中，Number.parseInt 同样命中', () => {
  const hits = scanContent([
    'const a = parseInt(req.nextUrl.searchParams.get("limit") || "10", 10);',
    'const b = parseFloat(raw);',
    'const c = Number.parseInt(raw, 10);',
    'const d = Number.parseFloat(raw);',
  ].join('\n'));
  assert.equal(hits.length, 4);
  assert.deepEqual(hits.map((h) => h.kind), ['parseInt', 'parseFloat', 'parseInt', 'parseFloat']);
  assert.deepEqual(hits.map((h) => h.line), [1, 2, 3, 4]);
});

// ---------- helper 不命中 ----------
test('scanContent: 经 pagination helper（parseBoundedIntParam/parseIntParamStrict 等）不命中裸检测', () => {
  const hits = scanContent([
    'import { parseBoundedIntParam, parseIntParamStrict, parseFloatParamStrict, parseBoundedFloatParam } from "@/lib/api/pagination";',
    'const limit = parseBoundedIntParam(p, { defaultValue: 20, min: 1, max: 100 });',
    'const page = parseIntParamStrict(p, { defaultValue: 1 });',
    'const q = parseFloatParamStrict(p, { defaultValue: 0.8 });',
    'const t = parseBoundedFloatParam(p, { defaultValue: 0.5, min: 0, max: 1 });',
  ].join('\n'));
  assert.equal(hits.length, 0, `helper 名不应被裸正则误报，实际命中: ${JSON.stringify(hits)}`);
});

// ---------- 注释/字面量提及不命中 ----------
test('scanContent: 行内注释、块注释、字符串字面量里的 parseInt 提及不命中；真实代码仍命中', () => {
  const hits = scanContent([
    '// 原实现 parseInt("abc") -> NaN（注释提及不应命中）',
    '/* parseFloat(x) 块注释 */',
    'const s = "parseInt(limit) should not flag";',
    "const t = 'parseFloat(y)';",
    'const u = `parseInt(z)`;',
    'const real = parseInt(raw, 10); // 行内真实调用应命中',
    '/* 跨行块注释开始',
    '   parseInt(fake) 仍在注释内',
    '   结束 */',
    'const real2 = parseFloat(raw2);',
  ].join('\n'));
  assert.deepEqual(hits.map((h) => h.line), [6, 10]);
  assert.equal(hits.length, 2);
});

// ---------- 模板字符串插值内真实调用（回归：github route 形态） ----------
test('scanContent: 模板字符串 ${…} 插值内的 parseInt 命中（真实代码不漏报）', () => {
  const hits = scanContent([
    'const s = `Reset at ${new Date(parseInt(rateLimitReset) * 1000).toISOString()}`;',
    'const t = `plain text parseInt(notACall)`;',
  ].join('\n'));
  assert.equal(hits.length, 1, `插值内真实调用应命中、纯字面量不应: ${JSON.stringify(hits)}`);
  assert.equal(hits[0].line, 1);
  assert.equal(hits[0].kind, 'parseInt');
});

// ---------- stripLine 单元 ----------
test('stripLine: 行内注释剥离、块注释状态跨行跟踪、字符串置空', () => {
  const state = { inBlockComment: false };
  assert.equal(stripLine('a = 1; // parseInt(x)', state).includes('parseInt'), false);
  assert.equal(stripLine('const s = "parseInt";', state).includes('parseInt'), false);
  const s2 = stripLine('/* open parseInt(', state);
  assert.equal(state.inBlockComment, true);
  assert.equal(s2.includes('parseInt'), false);
  const s3 = stripLine('close */ parseInt(y)', state);
  assert.equal(state.inBlockComment, false);
  assert.ok(s3.includes('parseInt'));
});

// ---------- runCheck：白名单不报错 / 自动豁免 / 未豁免命中 ----------
test('runCheck: 裸命中未豁免 -> violations 非空且 ok=false', () => {
  const root = makeTree({
    'src/app/api/foo/route.ts': 'export async function GET(req) { const n = parseInt(req.nextUrl.searchParams.get("limit") || "10", 10); return Response.json({ n }); }\n',
  });
  try {
    const r = runCheck(root);
    assert.equal(r.ok, false);
    assert.equal(r.violations.length, 1);
    assert.equal(r.violations[0].file, 'src/app/api/foo/route.ts');
    assert.equal(r.violations[0].line, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runCheck: 白名单锚点命中 -> exempt 收录且 ok=true', () => {
  const root = makeTree({
    'src/app/api/health/route.ts': 'export function f(x) { return Number.parseInt(trimmed, 10); }\n',
  });
  try {
    const r = runCheck(root);
    assert.equal(r.ok, true, `白名单命中不应报错: ${JSON.stringify(r.violations)}`);
    assert.equal(r.exempt.length, 1);
    assert.match(r.exempt[0].exemptReason, /白名单/);
    assert.ok(r.exempt[0].exemptReason.length > 40, '白名单理由须具体（长度下限粗校验）');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runCheck: 路径型自动豁免机制仍可用（R349-C 清空 AUTO_EXEMPT_FILES 后以注入方式验证）', () => {
  // R349-C：源码里的 AUTO_EXEMPT_FILES 已清空（11 → 0 条，全部腐化已裁定）。
  // 这里用 overrides.autoExemptFiles 注入，验证**机制本身**仍然有效：
  //   文件在扫描范围内 + 有真实裸解析命中 → 被豁免，不计入 violations。
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'const n = parseInt(raw, 10);\n',
  });
  try {
    const r = runCheck(root, { autoExemptFiles: ['src/app/api/tasks/route.ts'] });
    assert.equal(r.ok, true, JSON.stringify(r.violations));
    assert.equal(r.exempt.length, 1);
    assert.match(r.exempt[0].exemptReason, /自动豁免/);
    // 反向：不注入时同文件必须报出（证明豁免确实是注入项起的作用）
    const r2 = runCheck(root, { autoExemptFiles: [] });
    assert.equal(r2.ok, false);
    assert.equal(r2.violations.length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runCheck: pagination.ts 本体豁免分支（overrides.paginationLib 定向）', () => {
  const root = makeTree({
    'src/lib/api/route-pagination.ts': 'export function f(x) { return parseInt(x, 10); }\n',
  });
  try {
    const r = runCheck(root, { paginationLib: 'src/lib/api/route-pagination.ts' });
    assert.equal(r.ok, true, JSON.stringify(r.violations));
    assert.equal(r.exempt.length, 1);
    assert.match(r.exempt[0].exemptReason, /本体/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runCheck: 扫描范围排除 __tests__ 与非 route 文件；src/lib/**/route*.ts 纳入', () => {
  const root = makeTree({
    'src/app/api/x/__tests__/route.test.ts': 'const a = parseInt(raw, 10);\n',
    'src/app/api/x/helper.ts': 'const b = parseInt(raw, 10);\n',
    'src/lib/foo/route-guards.ts': 'const c = parseInt(raw, 10);\n',
    'src/lib/foo/route.ts': 'const d = parseInt(raw, 10);\n',
  });
  try {
    const r = runCheck(root);
    const files = r.violations.map((v) => v.file).sort();
    assert.deepEqual(files, ['src/lib/foo/route-guards.ts', 'src/lib/foo/route.ts']);
    assert.equal(r.violations.length, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('ALLOWLIST: 每项含 file/anchor/reason 且 file 指向真实存在的路由文件', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  assert.ok(Array.isArray(ALLOWLIST) && ALLOWLIST.length >= 2);
  for (const a of ALLOWLIST) {
    assert.equal(typeof a.file, 'string');
    assert.ok(a.anchor.length > 0, `${a.file} anchor 不能为空`);
    assert.ok(a.reason.length >= 40, `${a.file} reason 须具体（>=40 字），实际: ${a.reason}`);
    assert.ok(fs.existsSync(path.join(repoRoot, a.file)), `白名单文件不存在: ${a.file}`);
  }
});

// ---------- CLI 退出码 ----------
test('CLI: 有未豁免命中退出码 1，默认输出含 file:line 分组', () => {
  const root = makeTree({
    'src/app/api/foo/route.ts': 'const n = parseInt(raw, 10);\n',
  });
  try {
    const r = runCli(['--root', root], root);
    assert.equal(r.code, 1, `期望退出码 1，实际 ${r.code}，stdout=${r.stdout} stderr=${r.stderr}`);
    assert.match(r.stdout, /src\/app\/api\/foo\/route\.ts/);
    assert.match(r.stdout, /FAIL/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('CLI: 无命中（仅 helper/白名单）退出码 0，--json 与 --check 均输出合法 JSON 且 ok=true', () => {
  const root = makeTree({
    'src/lib/api/pagination.ts': 'export function parseBoundedIntParam() { return 1; }\n',
  });
  try {
    for (const flag of [['--json'], ['--check']]) {
      const r = runCli([...flag, '--root', root], root);
      assert.equal(r.code, 0, `${flag.join(' ')} 应退出 0，实际 ${r.code}: ${r.stdout} ${r.stderr}`);
      const j = JSON.parse(r.stdout);
      assert.equal(j.ok, true);
      assert.equal(j.exitCode, 0);
      assert.deepEqual(j.violations, []);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('CLI: --json 有命中时 exitCode=1 且 violations 结构完整', () => {
  const root = makeTree({
    'src/app/api/bar/route.ts': 'const n = parseFloat(raw);\n',
  });
  try {
    const r = runCli(['--json', '--root', root], root);
    assert.equal(r.code, 1);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, false);
    assert.equal(j.exitCode, 1);
    assert.equal(j.violations.length, 1);
    const v = j.violations[0];
    assert.deepEqual(Object.keys(v).sort(), ['column', 'excerpt', 'file', 'kind', 'line']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('CLI: 未知参数退出码 2', () => {
  const r = runCli(['--bogus'], process.cwd());
  assert.equal(r.code, 2);
});

// ---------- parseArgs ----------
test('parseArgs: --json/--check 别名、--root 两种写法、缺参报错', () => {
  assert.equal(parseArgs(['--json']).json, true);
  assert.equal(parseArgs(['--check']).json, true);
  assert.equal(parseArgs([]).json, false);
  assert.ok(parseArgs(['--root', '/tmp/x']).root.endsWith('/tmp/x'));
  assert.ok(parseArgs(['--root=/tmp/y']).root.endsWith('/tmp/y'));
  assert.ok(parseArgs(['--root']).error);
  assert.ok(parseArgs(['--nope']).error);
});

// ===================== R347-A：扫描根扩展到前端树 =====================

// ---------- 扫描根覆盖两棵树 ----------
test('collectRouteFiles: 同时扫描根树 src/ 与前端树 7zi-frontend/src/', () => {
  const root = makeTree({
    'src/app/api/a/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'src/lib/b/route.ts': 'export const x = 1;\n',
    '7zi-frontend/src/app/api/c/route.ts': 'export async function GET() { return Response.json({}); }\n',
    '7zi-frontend/src/lib/d/route.ts': 'export const y = 1;\n',
    '7zi-frontend/src/app/api/c/helper.ts': 'export const z = 1;\n',
    '7zi-frontend/src/app/api/c/__tests__/route.test.ts': 'export const t = 1;\n',
    'other/src/app/api/e/route.ts': 'export const w = 1;\n',
  });
  try {
    const rels = collectRouteFiles(root).map((f) => path.relative(root, f).split(path.sep).join('/')).sort();
    assert.deepEqual(rels, [
      '7zi-frontend/src/app/api/c/route.ts',
      '7zi-frontend/src/lib/d/route.ts',
      'src/app/api/a/route.ts',
      'src/lib/b/route.ts',
    ]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- 前端树的裸命中必须被报出来 ----------
test('runCheck: 前端树裸 parseInt 命中 -> violations 非空且 file 带 7zi-frontend/ 前缀', () => {
  const root = makeTree({
    '7zi-frontend/src/app/api/foo/route.ts':
      'export async function GET(req) { const n = parseInt(req.nextUrl.searchParams.get("limit") || "10", 10); return Response.json({ n }); }\n',
  });
  try {
    const r = runCheck(root);
    assert.equal(r.ok, false);
    assert.equal(r.violations.length, 1);
    assert.equal(r.violations[0].file, '7zi-frontend/src/app/api/foo/route.ts');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- 前端树 pagination.ts 本体豁免（两棵树各一份） ----------
test('runCheck: pagination 本体豁免对两棵树同时生效（overrides.paginationLibs 定向）', () => {
  const root = makeTree({
    'src/lib/api/route-pagination.ts': 'export function f(x) { return parseInt(x, 10); }\n',
    '7zi-frontend/src/lib/api/route-pagination.ts': 'export function f(x) { return parseInt(x, 10); }\n',
  });
  try {
    const r = runCheck(root, {
      paginationLibs: [
        'src/lib/api/route-pagination.ts',
        '7zi-frontend/src/lib/api/route-pagination.ts',
      ],
    });
    assert.equal(r.ok, true, `两棵树的 helper 本体都应豁免: ${JSON.stringify(r.violations)}`);
    assert.equal(r.exempt.length, 2);
    for (const e of r.exempt) assert.match(e.exemptReason, /本体/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('PAGINATION_LIBS: 覆盖根树与前端树各一份 helper', () => {
  assert.ok(PAGINATION_LIBS.includes('src/lib/api/pagination.ts'));
  assert.ok(PAGINATION_LIBS.includes('7zi-frontend/src/lib/api/pagination.ts'));
});

// ---------- 豁免机制对前端树同样生效 ----------
test('runCheck: AUTO_EXEMPT_FILES 豁免机制对前端树路径同样生效（按整条相对路径精确匹配）', () => {
  const root = makeTree({
    '7zi-frontend/src/app/api/tasks/route.ts': 'const n = parseInt(raw, 10);\n',
  });
  try {
    // 前端树路径以显式条目登记进自动豁免清单后，豁免机制同样生效。
    const r = runCheck(root, {
      autoExemptFiles: ['7zi-frontend/src/app/api/tasks/route.ts'],
    });
    assert.equal(r.ok, true, `前端树路径登记进自动豁免后应豁免: ${JSON.stringify(r.violations)}`);
    assert.equal(r.exempt.length, 1);
    assert.equal(r.exempt[0].file, '7zi-frontend/src/app/api/tasks/route.ts');
    assert.match(r.exempt[0].exemptReason, /自动豁免/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runCheck: ALLOWLIST 锚点豁免对前端树文件同样生效', () => {
  const root = makeTree({
    '7zi-frontend/src/app/api/health/route.ts':
      'export function f(x) { return Number.parseInt(trimmed, 10); }\n',
  });
  try {
    // 白名单条目以「文件 + 锚点」精确匹配；前端树文件登记进白名单后同样豁免。
    const r = runCheck(root, {
      allowlist: [
        {
          file: '7zi-frontend/src/app/api/health/route.ts',
          anchor: 'Number.parseInt(trimmed, 10)',
          reason: '单测用：验证前端树文件走同一条白名单锚点豁免分支',
        },
      ],
    });
    assert.equal(r.ok, true, `前端树白名单锚点应豁免: ${JSON.stringify(r.violations)}`);
    assert.equal(r.exempt.length, 1);
    assert.match(r.exempt[0].exemptReason, /白名单/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runCheck: 真实仓库里前端树两项逐项锚点豁免确实生效（email SMTP 端口 / rollback 版本号）', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = runCheck(repoRoot);
  const frontendExempt = r.exempt.filter((e) => e.file.startsWith('7zi-frontend/'));
  assert.equal(frontendExempt.length, 2, `前端树应恰有 2 项豁免: ${JSON.stringify(frontendExempt)}`);
  const files = frontendExempt.map((e) => e.file).sort();
  assert.deepEqual(files, [
    '7zi-frontend/src/app/api/email/route.ts',
    '7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts',
  ]);
  for (const e of frontendExempt) assert.match(e.exemptReason, /白名单/);
});

// ---------- 跨树同名文件不得互相豁免 ----------
test('runCheck: 两棵树同名文件不互相豁免（豁免按整条相对路径精确匹配）', () => {
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'const n = parseInt(raw, 10);\n',
    '7zi-frontend/src/app/api/tasks/route.ts': 'const n = parseInt(raw, 10);\n',
  });
  try {
    // R349-C：AUTO_EXEMPT_FILES 已清空，改用注入项验证「精确路径匹配」语义：
    //   根树 tasks/route.ts 被注入豁免 -> 豁免；
    //   前端树同名文件不在豁免清单 -> 必须报出。
    const r = runCheck(root, { autoExemptFiles: ['src/app/api/tasks/route.ts'] });
    assert.equal(r.ok, false);
    assert.equal(r.violations.length, 1);
    assert.equal(r.violations[0].file, '7zi-frontend/src/app/api/tasks/route.ts');
    assert.equal(r.exempt.length, 1);
    assert.equal(r.exempt[0].file, 'src/app/api/tasks/route.ts');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- 真实仓库：扩根后前端树裸解析为 0 ----------
test('真实仓库: 扩根后前端树 7zi-frontend/src/app/api 下无裸 parseInt/parseFloat 残留', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = runCheck(repoRoot);
  const frontendViolations = r.violations.filter((v) => v.file.startsWith('7zi-frontend/'));
  assert.equal(
    frontendViolations.length,
    0,
    `前端树仍有裸解析残留: ${JSON.stringify(frontendViolations, null, 2)}`
  );
  assert.equal(r.ok, true, `真实仓库应 exit 0: ${JSON.stringify(r.violations.slice(0, 5))}`);
  assert.ok(r.scannedFiles > 141, `scannedFiles 应明显大于 141（扩根后），实际 ${r.scannedFiles}`);
});

// ---------- R347-A 两个逐项锚点豁免必须在 ALLOWLIST 内且理由具体 ----------
test('ALLOWLIST: R347-A 前端两项逐项锚点豁免存在、理由具体、锚点与真实代码一致', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const smtp = ALLOWLIST.find((a) => a.file === '7zi-frontend/src/app/api/email/route.ts');
  assert.ok(smtp, 'SMTP 端口解析必须有逐项锚点豁免');
  assert.equal(smtp.anchor, 'Number.parseInt(portRaw, 10)');
  assert.ok(smtp.reason.length >= 60, 'SMTP 豁免理由须具体');
  assert.match(smtp.reason, /环境变量/);

  const rollback = ALLOWLIST.find(
    (a) => a.file === '7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts'
  );
  assert.ok(rollback, '回滚版本号解析必须有逐项锚点豁免');
  assert.equal(rollback.anchor, 'parseInt(parts[parts.length - 1], 10)');
  assert.ok(rollback.reason.length >= 60, '回滚豁免理由须具体');
  assert.match(rollback.reason, /版本/);

  // 锚点必须真实存在于被豁免文件中（防止豁免清单腐化后静默失效）
  for (const a of [smtp, rollback]) {
    const content = fs.readFileSync(path.join(repoRoot, a.file), 'utf8');
    assert.ok(content.includes(a.anchor), `${a.file} 中应包含锚点 ${a.anchor}`);
  }
});

// ---------- SCAN_TREES 配置 ----------
test('SCAN_TREES: 声明根树与前端树两棵扫描树', () => {
  assert.equal(SCAN_TREES.length, 2);
  assert.deepEqual(SCAN_TREES.map((t) => t.prefix), ['', '7zi-frontend/']);
  for (const t of SCAN_TREES) {
    assert.ok(t.dirs.includes('src/app/api'));
    assert.ok(t.dirs.includes('src/lib'));
  }
});

// ===================== R348-A：豁免自愈（死豁免检测） =====================

// ---------- 共享纯函数层 ----------
test('R348-A: detectStaleExemptions —— 零命中的条目判腐化（no-hits），有命中的保持 active', () => {
  const { stale, active } = detectStaleExemptions([
    { file: 'a.ts', exists: true, scanned: true, hits: 0 },
    { file: 'b.ts', exists: true, scanned: true, hits: 3 },
  ]);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].file, 'a.ts');
  assert.equal(stale[0].reason, STALE_REASON.NO_HITS);
  assert.deepEqual(active.map((a) => a.file), ['b.ts']);
});

test('R348-A: detectStaleExemptions —— 文件不存在判 file-missing、不在扫描范围判 not-scanned', () => {
  const { stale } = detectStaleExemptions([
    { file: 'gone.ts', exists: false, scanned: false, hits: 0 },
    { file: 'moved.ts', exists: true, scanned: false, hits: 5 },
  ]);
  const byFile = Object.fromEntries(stale.map((s) => [s.file, s.reason]));
  assert.equal(byFile['gone.ts'], STALE_REASON.FILE_MISSING);
  assert.equal(byFile['moved.ts'], STALE_REASON.NOT_SCANNED);
});

test('R348-A: detectListDrift —— 区分「声明了但自动发现里没有」与「自动发现但没声明」', () => {
  const drift = detectListDrift(['x.ts', 'y.ts'], ['y.ts', 'z.ts']);
  assert.deepEqual(drift.declaredMissing, ['x.ts']);
  assert.deepEqual(drift.discoveredUndeclared, ['z.ts']);
});

// ---------- 反向证明：死豁免检测能区分「已迁移干净」与「仍含裸解析」 ----------
test('R348-A 反向证明: 死豁免检测区分「已迁移干净的文件」与「仍含裸解析的文件」', () => {
  // 修复前（本能力不存在）→ 该用例无解/失败；实现后必须通过。
  const root = makeTree({
    // 已迁移干净：豁免仍在清单里，但真实代码里已无裸解析 → 应判腐化
    'src/app/api/tasks/route.ts':
      'export async function GET() { const limit = parseBoundedIntParam(p, { defaultValue: 20 }); return Response.json({ limit }); }\n',
    // 仍含裸解析：豁免仍有实际作用 → 应保持 active（不算腐化）
    'src/app/api/ratings/route.ts': 'export async function GET() { const n = parseInt(raw, 10); return Response.json({ n }); }\n',
  });
  try {
    const info = detectStaleAutoExemptions(root, {
      autoExemptFiles: ['src/app/api/tasks/route.ts', 'src/app/api/ratings/route.ts'],
    });
    assert.equal(info.stale.length, 1, `应恰有 1 条腐化: ${JSON.stringify(info.stale)}`);
    assert.equal(info.stale[0].file, 'src/app/api/tasks/route.ts');
    assert.equal(info.stale[0].reason, STALE_REASON.NO_HITS);
    assert.deepEqual(info.active.map((a) => a.file), ['src/app/api/ratings/route.ts']);
    assert.equal(info.active[0].hits, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R348-A 反向证明: 注释/字符串里的 parseInt 字面量不算命中（已迁移干净的判据不误伤）', () => {
  const root = makeTree({
    'src/app/api/vitals/route.ts':
      '// 旧实现 parseInt(raw, 10)\n/* parseFloat(raw) */\nconst s = "parseInt(x)";\nexport const v = 1;\n',
  });
  try {
    const info = detectStaleAutoExemptions(root, {
      autoExemptFiles: ['src/app/api/vitals/route.ts'],
    });
    assert.equal(info.stale.length, 1);
    assert.equal(info.stale[0].reason, STALE_REASON.NO_HITS);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R348-A: detectStaleAutoExemptions —— 文件不存在 / 不在扫描范围 也判腐化', () => {
  const root = makeTree({
    'src/app/api/foo/route.ts': 'export const a = 1;\n',
    // 文件存在但不在扫描范围（不是 route.ts，且不在 src/lib 下）
    'src/app/api/not-a-route.ts': 'export const b = 1;\n',
  });
  try {
    const info = detectStaleAutoExemptions(root, {
      autoExemptFiles: ['src/app/api/nonexistent/route.ts', 'src/app/api/not-a-route.ts', 'src/app/api/foo/route.ts'],
    });
    const byFile = Object.fromEntries(info.stale.map((s) => [s.file, s.reason]));
    assert.equal(byFile['src/app/api/nonexistent/route.ts'], STALE_REASON.FILE_MISSING);
    assert.equal(byFile['src/app/api/not-a-route.ts'], STALE_REASON.NOT_SCANNED);
    assert.equal(byFile['src/app/api/foo/route.ts'], STALE_REASON.NO_HITS);
    assert.equal(info.stale.length, 3);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- 默认行为向后兼容：腐化仅报告，不影响 ok / 退出码 ----------
test('R348-A: 默认行为向后兼容 —— 有腐化豁免时 runCheck 仍 ok=true，stale 列表进结果', () => {
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'export const a = 1;\n',
  });
  try {
    const r = runCheck(root, { autoExemptFiles: ['src/app/api/tasks/route.ts'] });
    assert.equal(r.ok, true, `腐化豁免不得让默认检查变红: ${JSON.stringify(r.violations)}`);
    assert.equal(r.staleExemptions.length, 1);
    assert.equal(r.staleExemptions[0].file, 'src/app/api/tasks/route.ts');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R348-A: CLI 默认（--check）与无参数退出码均为 0（存在腐化豁免也不判红）', () => {
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'export const a = 1;\n',
  });
  try {
    // R349-C：AUTO_EXEMPT_FILES 已清空（11 → 0 条，全部腐化已裁定），
    // 改用环境变量注入一条**腐化**豁免（文件在扫描范围内但无任何真实命中 → no-hits）。
    withAutoExemptEnv(['src/app/api/tasks/route.ts'], () => {
    for (const args of [[], ['--check'], ['--json']]) {
      const r = runCli([...args, '--root', root], root);
      assert.equal(r.code, 0, `${args.join(' ') || '(无参数)'} 应退出 0，实际 ${r.code}: ${r.stdout} ${r.stderr}`);
    }
    // JSON 输出里必须体现 stale 列表（注入的那条豁免在 tmp 根下无真实命中 -> 腐化）
    const r = runCli(['--json', '--root', root], root);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.exitCode, 0);
    assert.equal(j.staleExemptionCount, 1);
    assert.ok(j.staleExemptions.some((s) => s.file === 'src/app/api/tasks/route.ts'));
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R348-A: CLI --check-stale —— 存在腐化豁免则退出码非 0（CI 可把腐化当门禁）', () => {
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'export const a = 1;\n',
  });
  try {
    withAutoExemptEnv(['src/app/api/tasks/route.ts'], () => {
    const r = runCli(['--check-stale', '--root', root], root);
    assert.notEqual(r.code, 0, `存在腐化豁免时 --check-stale 应非 0，实际 ${r.code}: ${r.stdout}`);
    assert.match(r.stderr, /腐化豁免/);
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R348-A: CLI --check-stale —— 无腐化豁免时退出码 0', () => {
  // 构造「注入的豁免全部存在且都有真实命中」的仓库 → 无一条腐化
  const rels = ['src/app/api/tasks/route.ts', 'src/app/api/ratings/route.ts'];
  const files = {};
  for (const rel of rels) files[rel] = 'export const a = parseInt(raw, 10);\n';
  const root = makeTree(files);
  try {
    withAutoExemptEnv(rels, () => {
    const r = runCli(['--check-stale', '--root', root], root);
    assert.equal(r.code, 0, `无腐化时应退出 0，实际 ${r.code}: ${r.stdout} ${r.stderr}`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.staleExemptionCount, 0);
    assert.equal(j.activeExemptions.length, rels.length);
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- --prune-stale 只打印不落盘 ----------
test('R348-A: CLI --prune-stale —— 只打印建议清单，绝不落盘、绝不自动删除条目', () => {
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'export const a = 1;\n',
  });
  try {
    withAutoExemptEnv(['src/app/api/tasks/route.ts'], () => {
    const r = runCli(['--prune-stale', '--root', root], root);
    assert.equal(r.code, 0, `实际 ${r.code}: ${r.stdout} ${r.stderr}`);
    assert.match(r.stdout, /建议删除的腐化豁免清单/);
    assert.match(r.stdout, /src\/app\/api\/tasks\/route\.ts/);
    // 仓库里不得出现任何新增的落盘清单文件
    const leftovers = fs.readdirSync(root).filter((f) => /stale|prune/i.test(f));
    assert.deepEqual(leftovers, [], `不得落盘任何清单文件: ${leftovers.join(', ')}`);
    // 源码里的 AUTO_EXEMPT_FILES 不得被本命令改动（无自动删除）
    const src = fs.readFileSync(SCRIPT, 'utf8');
    assert.ok(
      !/"src\/app\/api\/tasks\/route\.ts'/.test(src),
      'AUTO_EXEMPT_FILES 条目不得被自动删除（源码里已由 R349-C 人工清空）',
    );
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R348-A: formatPruneSuggestion —— 输出只含注释行，不含可执行的删除动作', () => {
  const lines = formatPruneSuggestion({
    stale: [{ file: 'src/app/api/x/route.ts', reason: STALE_REASON.NO_HITS, hits: 0 }],
  });
  const body = lines.filter((l) => l.trim() && !l.trim().startsWith('#'));
  assert.deepEqual(body, [], `除注释外不应有任何输出行: ${body.join(' | ')}`);
  assert.ok(lines.some((l) => l.includes('src/app/api/x/route.ts')));
  assert.ok(lines.some((l) => /不写任何文件|不会替你改文件/.test(l)));
});

// ---------- 退出码口径纯函数 ----------
test('R348-A: computeExitCode —— 默认口径下腐化不判红；--check-stale 口径下腐化判红', () => {
  const withStale = { violations: [], staleExemptions: [{ file: 'a.ts' }] };
  const clean = { violations: [], staleExemptions: [] };
  const withViolation = { violations: [{ file: 'b.ts' }], staleExemptions: [] };
  // 默认（向后兼容）：腐化不影响退出码
  assert.equal(computeExitCode(withStale, {}), 0);
  assert.equal(computeExitCode(clean, {}), 0);
  // 显式判红：腐化 -> 1
  assert.equal(computeExitCode(withStale, { checkStale: true }), 1);
  assert.equal(computeExitCode(clean, { checkStale: true }), 0);
  // 未豁免命中恒为红（两种口径一致）
  assert.equal(computeExitCode(withViolation, {}), 1);
  assert.equal(computeExitCode(withViolation, { checkStale: true }), 1);
});

// ---------- parseArgs 新参数 ----------
test('R348-A: parseArgs —— --check-stale / --prune-stale 解析正确且默认关闭', () => {
  assert.equal(parseArgs([]).checkStale, false);
  assert.equal(parseArgs([]).pruneStale, false);
  assert.equal(parseArgs(['--check-stale']).checkStale, true);
  assert.equal(parseArgs(['--prune-stale']).pruneStale, true);
  assert.equal(parseArgs(['--check-stale']).json, true, '判红模式输出必须是 JSON（机器可读）');
  assert.equal(parseArgs(['--prune-stale']).json, true);
});

// ---------- 真实仓库：R349-C 清理后 AUTO_EXEMPT_FILES 已清空 ----------
test('R349-C 真实仓库: AUTO_EXEMPT_FILES 已清空（11 → 0 条），且无残留腐化条目', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  assert.equal(AUTO_EXEMPT_FILES.length, 0,
    `R349-C 已逐条人工裁定并清空 11 条腐化豁免，实际仍有 ${AUTO_EXEMPT_FILES.length} 条: ${JSON.stringify(AUTO_EXEMPT_FILES)}`);
  const info = detectStaleAutoExemptions(repoRoot);
  assert.equal(info.stale.length, 0,
    `清空后不应再有腐化条目，实际: ${JSON.stringify(info.stale)}`);
  assert.deepEqual(info.active, []);
});

test('R348-A 真实仓库: 默认 CLI 仍 exit 0（腐化不判红，向后兼容）', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = runCli(['--check'], repoRoot);
  assert.equal(r.code, 0, `默认行为必须保持绿灯，实际 ${r.code}: ${r.stdout} ${r.stderr}`);
});

// ============================================================
// R349-C：锚点豁免腐化检测
// ============================================================

// ---------- parseArgs 新开关 ----------
test('R349-C: parseArgs —— --check-anchor-stale 解析正确且默认关闭（向后兼容）', () => {
  assert.equal(parseArgs([]).checkAnchorStale, false, '默认不得开启锚点判红');
  assert.equal(parseArgs(['--check']).checkAnchorStale, false);
  assert.equal(parseArgs(['--check-stale']).checkAnchorStale, false);
  assert.equal(parseArgs(['--check-anchor-stale']).checkAnchorStale, true);
  assert.equal(parseArgs(['--check-anchor-stale']).json, true, '判红模式输出必须是 JSON（机器可读）');
});

// ---------- detectStaleAllowlistAnchors：锚点失配检测 ----------
test('R349-C: detectStaleAllowlistAnchors —— 锚点文本在目标文件里找不到 → 判腐化（anchor-missing）', () => {
  const root = makeTree({
    // 代码改了：原来的锚点表达式已不存在
    'src/app/api/a/route.ts': 'const n = Number.parseInt(raw, 10);\n',
  });
  try {
    const info = detectStaleAllowlistAnchors(root, {
      allowlist: [{ file: 'src/app/api/a/route.ts', anchor: 'parseInt(portRaw, 10)' }],
    });
    assert.equal(info.stale.length, 1);
    assert.equal(info.stale[0].reason, STALE_REASON.ANCHOR_MISSING);
    assert.equal(info.stale[0].anchor, 'parseInt(portRaw, 10)');
    assert.deepEqual(info.active, []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R349-C: detectStaleAllowlistAnchors —— 锚点还在但无命中行使用它 → 判腐化（anchor-unused）', () => {
  const root = makeTree({
    // 锚点文本还在，但只出现在注释里 → 没有任何真实命中行包含它
    'src/app/api/b/route.ts': '// parseInt(portRaw, 10) 已迁移\nexport const a = 1;\n',
  });
  try {
    const info = detectStaleAllowlistAnchors(root, {
      allowlist: [{ file: 'src/app/api/b/route.ts', anchor: 'parseInt(portRaw, 10)' }],
    });
    assert.equal(info.stale.length, 1);
    assert.equal(info.stale[0].reason, STALE_REASON.ANCHOR_UNUSED);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R349-C: detectStaleAllowlistAnchors —— 锚点真实生效（命中行含锚点）→ 不判腐化', () => {
  const root = makeTree({
    'src/app/api/c/route.ts': 'const n = parseInt(portRaw, 10);\n',
  });
  try {
    const info = detectStaleAllowlistAnchors(root, {
      allowlist: [{ file: 'src/app/api/c/route.ts', anchor: 'parseInt(portRaw, 10)' }],
    });
    assert.deepEqual(info.stale, [], `不应判腐化: ${JSON.stringify(info.stale)}`);
    assert.equal(info.active.length, 1);
    assert.equal(info.active[0].anchorHits, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R349-C: detectStaleAllowlistAnchors —— 文件不存在也判腐化', () => {
  const root = makeTree({
    'src/app/api/d/route.ts': 'export const a = 1;\n',
  });
  try {
    const info = detectStaleAllowlistAnchors(root, {
      allowlist: [
        { file: 'src/app/api/gone/route.ts', anchor: 'parseInt(portRaw, 10)' },
        { file: 'src/app/api/d/route.ts', anchor: 'parseInt(portRaw, 10)' },
      ],
    });
    const byFile = Object.fromEntries(info.stale.map((s) => [s.file, s.reason]));
    assert.equal(byFile['src/app/api/gone/route.ts'], STALE_REASON.FILE_MISSING);
    // 文件在、也在扫描范围内，但锚点找不到 → anchor-missing
    assert.equal(byFile['src/app/api/d/route.ts'], STALE_REASON.ANCHOR_MISSING);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- 退出码口径：默认只报告，显式开关才判红 ----------
test('R349-C: computeExitCode —— 默认口径下锚点腐化不判红；--check-anchor-stale 口径下判红', () => {
  const withStaleAnchor = { violations: [], staleAnchors: [{ file: 'a.ts' }] };
  const clean = { violations: [], staleAnchors: [] };
  const withViolation = { violations: [{ file: 'b.ts' }], staleAnchors: [] };
  // 默认（向后兼容）：锚点腐化不影响退出码
  assert.equal(computeExitCode(withStaleAnchor, {}), 0);
  assert.equal(computeExitCode(clean, {}), 0);
  // 显式判红
  assert.equal(computeExitCode(withStaleAnchor, { checkAnchorStale: true }), 1);
  assert.equal(computeExitCode(clean, { checkAnchorStale: true }), 0);
  // 未豁免命中恒为红
  assert.equal(computeExitCode(withViolation, {}), 1);
  assert.equal(computeExitCode(withViolation, { checkAnchorStale: true }), 1);
  // 两个开关互不干扰：只开锚点开关时，路径型腐化不判红
  assert.equal(computeExitCode({ violations: [], staleExemptions: [{ file: 'x' }] }, { checkAnchorStale: true }), 0);
  // 只开路径开关时，锚点腐化不判红
  assert.equal(computeExitCode(withStaleAnchor, { checkStale: true }), 0);
});

// ---------- CLI 行为 ----------
test('R349-C: CLI 默认（无新参数）—— 存在腐化锚点豁免也不判红（向后兼容）', () => {
  // 注意：tmp 树里**不能**有真实的未豁免裸解析，否则退出码 1 会掩盖
  // 「锚点腐化是否影响退出码」这一断言。这里放一个无裸解析的文件。
  const root = makeTree({
    'src/app/api/a/route.ts': 'export const a = 1;\n',
  });
  try {
    // 真实仓库的 ALLOWLIST 在 tmp 根下全部「文件不存在」→ 腐化锚点必然存在，
    // 若默认行为判红，CLI 就会非 0（这正是「向后兼容」必须保证的）。
    for (const args of [[], ['--check'], ['--json']]) {
      const r = runCli([...args, '--root', root], root);
      assert.equal(r.code, 0,
        `${args.join(' ') || '(无参数)'} 默认不得因锚点腐化判红，实际 ${r.code}: ${r.stdout} ${r.stderr}`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R349-C: CLI --check-anchor-stale —— 存在腐化锚点豁免则退出码非 0（CI 门禁）', () => {
  const root = makeTree({
    'src/app/api/a/route.ts': 'export const a = 1;\n',
  });
  try {
    const r = runCli(['--check-anchor-stale', '--root', root], root);
    assert.notEqual(r.code, 0,
      `存在腐化锚点豁免时 --check-anchor-stale 应非 0，实际 ${r.code}: ${r.stdout} ${r.stderr}`);
    assert.match(r.stderr, /腐化锚点豁免/);
    const j = JSON.parse(r.stdout);
    assert.ok(j.staleAnchorCount > 0, 'JSON 必须报告腐化锚点数量');
    assert.ok(Array.isArray(j.staleAnchors));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R349-C: CLI --check-stale 不受锚点开关影响（两个开关正交）', () => {
  const root = makeTree({
    'src/app/api/a/route.ts': 'export const a = 1;\n',
  });
  try {
    // 只开 --check-stale：tmp 根下没有注入任何路径型豁免 → 无路径型腐化 → 0
    const r = runCli(['--check-stale', '--root', root], root);
    assert.equal(r.code, 0, `实际 ${r.code}: ${r.stdout} ${r.stderr}`);
    // 只开 --check-anchor-stale：ALLOWLIST 在 tmp 根下全部文件不存在 → 有腐化 → 非 0
    const r2 = runCli(['--check-anchor-stale', '--root', root], root);
    assert.notEqual(r2.code, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R349-C: 绝不自动删除任何豁免条目 —— 检测只报告，源码清单保持原样', () => {
  const root = makeTree({
    'src/app/api/a/route.ts': 'const n = Number.parseInt(raw, 10);\n',
  });
  try {
    const before = fs.readFileSync(SCRIPT, 'utf8');
    const info = detectStaleAllowlistAnchors(root, {
      allowlist: [{ file: 'src/app/api/a/route.ts', anchor: 'parseInt(portRaw, 10)' }],
    });
    assert.equal(info.stale.length, 1, '必须检出腐化');
    const after = fs.readFileSync(SCRIPT, 'utf8');
    assert.equal(before, after, '检测过程绝不允许改写源码（不得自动删除豁免条目）');
    // 仓库里不得落盘任何清单文件
    const leftovers = fs.readdirSync(root).filter((f) => /stale|prune|allowlist/i.test(f));
    assert.deepEqual(leftovers, [], `不得落盘任何清单文件: ${leftovers.join(', ')}`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- 环境变量注入（不污染源码） ----------
test('R349-C: autoExemptFromEnv —— 环境变量可注入路径型豁免；未设置时返回 null', () => {
  assert.equal(autoExemptFromEnv({}), null);
  assert.equal(autoExemptFromEnv({ [AUTO_EXEMPT_ENV]: '' }), null);
  assert.equal(autoExemptFromEnv({ [AUTO_EXEMPT_ENV]: '  \n , ' }), null);
  assert.deepEqual(
    autoExemptFromEnv({ [AUTO_EXEMPT_ENV]: 'a.ts\nb.ts' }),
    ['a.ts', 'b.ts'],
  );
  assert.deepEqual(
    autoExemptFromEnv({ [AUTO_EXEMPT_ENV]: 'a.ts, b.ts' }),
    ['a.ts', 'b.ts'],
  );
});

test('R349-C: 环境变量注入的路径型豁免真实生效（豁免机制未被清理破坏）', () => {
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'const n = parseInt(raw, 10);\n',
  });
  try {
    withAutoExemptEnv(['src/app/api/tasks/route.ts'], () => {
      const r = runCheck(root);
      assert.equal(r.ok, true, JSON.stringify(r.violations));
      assert.equal(r.exempt.length, 1);
      assert.equal(r.staleExemptions.length, 0, '有真实命中的豁免不算腐化');
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- 真实仓库：当前 ALLOWLIST 全部锚点真实生效 ----------
test('R349-C 真实仓库: ALLOWLIST 全部条目的锚点都真实生效（无 anchor-missing / anchor-unused）', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const info = detectStaleAllowlistAnchors(repoRoot);
  assert.deepEqual(info.stale, [],
    `真实仓库不应有腐化锚点豁免: ${JSON.stringify(info.stale, null, 2)}`);
  assert.equal(info.active.length, ALLOWLIST.length);
  for (const a of info.active) {
    assert.ok(a.anchorHits > 0, `${a.file} 的锚点应至少被一条真实命中行使用`);
  }
});

test('R349-C 真实仓库: CLI --check-anchor-stale exit 0（当前无腐化锚点）', () => {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = runCli(['--check-anchor-stale'], repoRoot);
  assert.equal(r.code, 0, `实际 ${r.code}: ${r.stdout} ${r.stderr}`);
  const j = JSON.parse(r.stdout);
  assert.equal(j.staleAnchorCount, 0);
});
