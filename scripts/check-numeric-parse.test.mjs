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
  ALLOWLIST,
  AUTO_EXEMPT_FILES,
} from './check-numeric-parse.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-numeric-parse.mjs');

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

test('runCheck: T988 已处理文件自动豁免（AUTO_EXEMPT_FILES）', () => {
  // tasks/route.ts 在 AUTO_EXEMPT_FILES 内（走自动豁免分支）；
  // pagination.ts 不在扫描范围（src/lib/**/route*.ts 不匹配）故不会出现 —
  // pagination 本体豁免以 overrides.paginationLib 定向验证见下一例。
  const root = makeTree({
    'src/app/api/tasks/route.ts': 'const n = parseInt(raw, 10);\n',
  });
  try {
    const r = runCheck(root);
    assert.equal(r.ok, true, JSON.stringify(r.violations));
    assert.equal(r.exempt.length, 1);
    assert.match(r.exempt[0].exemptReason, /自动豁免/);
    assert.ok(AUTO_EXEMPT_FILES.includes('src/app/api/tasks/route.ts'));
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
