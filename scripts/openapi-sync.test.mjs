/**
 * R332-B 自测：scripts/openapi-sync.mjs
 *
 * 风格沿用 scripts/check-numeric-parse.test.mjs / scripts/audit-api-test-coverage.test.mjs：
 * 仅 node:test + node:assert/strict，零新增依赖，样本仓库建在系统临时目录
 * （**不依赖真实 docs/api/openapi.yaml 与真实 src/app/api** —— 兄弟任务 R332-A
 * 正在并行改写 yaml，测试必须自洽、可复现）。
 *
 * 运行：node --test scripts/openapi-sync.test.mjs
 *
 * 隔离方案（关键）：
 *   scripts/openapi-sync.mjs 的仓库根由脚本自身位置推导：
 *       const __dirname = fileURLToPath(new URL('.', import.meta.url))
 *       const ROOT = join(__dirname, '..')
 *   没有路径参数/环境变量可覆盖，因此测试采用「**临时最小仓库 + 复制脚本**」方案：
 *   把脚本原样复制到 <tmp>/scripts/openapi-sync.mjs，脚本推导出的 ROOT 即变成 <tmp>，
 *   再在 <tmp> 下造 src/app/api 下的 route 文件与 docs/api/openapi.yaml。
 *   脚本本体零改动（不碰 ROOT 常量），真实仓库零影响。
 *   js-yaml 依赖通过 <tmp>/node_modules/js-yaml 软链解决（脚本用 createRequire(import.meta.url) 解析）。
 *
 * 覆盖：
 *   - 正向：路径/方法完全一致 → --strict 退出 0
 *   - 负向：OpenAPI 缺路径 / 多虚构路径 / 方法不一致 → --strict 退出 1 且报告指出差异
 *   - 负向：OpenAPI 文件缺失 → 非 0 退出
 *   - 分支：--strict vs 非 --strict 的退出码差异、--json 输出结构
 *   - 解析分支：动态段 [id] → {id}、别名导出 export { GET, PATCH } from '...'
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const SOURCE_SCRIPT = path.join(HERE, 'openapi-sync.mjs');

/**
 * 造一个临时最小仓库：复制被测脚本 + 造 route 文件 + 造 openapi.yaml。
 * @param {{routes?: Record<string,string>, yaml?: string, omitYaml?: boolean}} opts
 * @returns {string} 临时仓库根绝对路径
 */
function makeRepo(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r332b-openapi-'));
  // 1) 复制脚本 → 脚本推导出的 ROOT 变为该临时目录
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'openapi-sync.mjs'));
  // 2) js-yaml 依赖（脚本用 createRequire(import.meta.url) 解析）
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  const yamlPkg = path.join(REPO_ROOT, 'node_modules', 'js-yaml');
  if (fs.existsSync(yamlPkg)) {
    fs.symlinkSync(yamlPkg, path.join(dir, 'node_modules', 'js-yaml'));
  }
  // 3) route 文件（始终建出 src/app/api 目录：脚本 collectRouteFiles 不做存在性判断）
  fs.mkdirSync(path.join(dir, 'src', 'app', 'api'), { recursive: true });
  for (const [rel, content] of Object.entries(opts.routes ?? {})) {
    const abs = path.join(dir, 'src', 'app', rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  // 4) openapi.yaml
  if (!opts.omitYaml) {
    fs.mkdirSync(path.join(dir, 'docs', 'api'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'api', 'openapi.yaml'), opts.yaml ?? '');
  }
  return dir;
}

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function runCli(args, cwd) {
  try {
    const out = execFileSync(process.execPath, [path.join(cwd, 'scripts', 'openapi-sync.mjs'), ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout: out, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** 一致样本：/users（GET+POST）与 /users/{id}（别名导出 GET+PATCH） */
const GOOD_ROUTES = {
  'api/users/route.ts': 'export async function GET() { return Response.json({}); }\nexport async function POST() { return Response.json({}); }\n',
  'api/users/[id]/route.ts': "export { GET, PATCH } from '../route';\n",
};

const GOOD_YAML = `openapi: 3.0.3
info:
  title: fixture
  version: 1.0.0
paths:
  /users:
    get:
      responses:
        '200': { description: ok }
    post:
      responses:
        '200': { description: ok }
  /users/{id}:
    get:
      responses:
        '200': { description: ok }
    patch:
      responses:
        '200': { description: ok }
`;

// ---------- 正向 ----------
test('R332-B: 路径与方法完全一致 → --strict 退出 0，报告称无差异', () => {
  const root = makeRepo({ routes: GOOD_ROUTES, yaml: GOOD_YAML });
  try {
    const r = runCli(['--strict'], root);
    assert.equal(r.code, 0, `期望退出码 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /无缺失路径/);
    assert.match(r.stdout, /无虚构路径/);
    assert.match(r.stdout, /方法级完全一致/);
    assert.match(r.stdout, /路径覆盖率\s+: 2\/2 = 100%/);
  } finally { rm(root); }
});

test('R332-B: 动态段 [id] 映射为 {id}、别名导出 export { GET, PATCH } from 被正确解析', () => {
  const root = makeRepo({ routes: GOOD_ROUTES, yaml: GOOD_YAML });
  try {
    const r = runCli(['--json'], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.totalPaths, 2);
    assert.equal(j.totalMethods, 4);
    assert.deepEqual(j.missingPaths, []);
    assert.deepEqual(j.extraPaths, []);
    assert.deepEqual(j.methodMismatch, []);
    assert.equal(j.pathCoverage, 100);
    assert.equal(j.methodCoverage, 100);
  } finally { rm(root); }
});

// ---------- 负向 ----------
test('R332-B（负向）: OpenAPI 缺失真实路径 → --strict 退出 1 且报告列出缺失路径', () => {
  const yaml = `openapi: 3.0.3
paths:
  /users:
    get:
      responses:
        '200': { description: ok }
`;
  const root = makeRepo({ routes: GOOD_ROUTES, yaml });
  try {
    const r = runCli(['--strict'], root);
    assert.equal(r.code, 1, `期望退出码 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /OpenAPI 缺失的路径/);
    assert.match(r.stdout, /\/users\/\{id\}/);
    const j = JSON.parse(runCli(['--json'], root).stdout);
    assert.deepEqual(j.missingPaths, ['/users/{id}']);
    assert.ok(j.pathCoverage < 100);
  } finally { rm(root); }
});

test('R332-B（负向）: OpenAPI 含虚构路径 → --strict 退出 1 且报告列出虚构路径', () => {
  const yaml = `${GOOD_YAML}  /ghost:
    get:
      responses:
        '200': { description: ok }
`;
  const root = makeRepo({ routes: GOOD_ROUTES, yaml });
  try {
    const r = runCli(['--strict'], root);
    assert.equal(r.code, 1, `期望退出码 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /虚构路径/);
    assert.match(r.stdout, /\/ghost/);
    const j = JSON.parse(runCli(['--json'], root).stdout);
    assert.deepEqual(j.extraPaths, ['/ghost']);
  } finally { rm(root); }
});

test('R332-B（负向）: 方法级不一致 → --strict 退出 1 且报告指出缺失/多余方法', () => {
  const yaml = `openapi: 3.0.3
paths:
  /users:
    get:
      responses:
        '200': { description: ok }
    delete:
      responses:
        '200': { description: ok }
  /users/{id}:
    get:
      responses:
        '200': { description: ok }
`;
  const root = makeRepo({ routes: GOOD_ROUTES, yaml });
  try {
    const r = runCli(['--strict'], root);
    assert.equal(r.code, 1, `期望退出码 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /方法级差异/);
    const j = JSON.parse(runCli(['--json'], root).stdout);
    const kinds = j.methodMismatch.map((m) => `${m.method} ${m.path} ${m.kind}`).sort();
    assert.deepEqual(kinds, [
      'DELETE /users extra-in-spec',
      'PATCH /users/{id} missing-in-spec',
      'POST /users missing-in-spec',
    ]);
  } finally { rm(root); }
});

test('R332-B（负向）: OpenAPI 文件缺失 → 脚本报错并以非 0 退出', () => {
  const root = makeRepo({ routes: GOOD_ROUTES, omitYaml: true });
  try {
    const r = runCli(['--strict'], root);
    assert.notEqual(r.code, 0, '缺少 openapi.yaml 时不得退出 0');
    assert.match(r.stderr + r.stdout, /找不到 OpenAPI 文件/);
  } finally { rm(root); }
});

// ---------- 分支 ----------
test('R332-B: 非 --strict 模式下即使存在差异也退出 0（仅报告，不门禁）', () => {
  const yaml = `openapi: 3.0.3
paths:
  /ghost:
    get:
      responses:
        '200': { description: ok }
`;
  const root = makeRepo({ routes: GOOD_ROUTES, yaml });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `期望退出码 0，实际 ${r.code}`);
    assert.match(r.stdout, /虚构路径/);
    const strict = runCli(['--strict'], root);
    assert.equal(strict.code, 1);
  } finally { rm(root); }
});

test('R332-B: 空仓库（无 route、无 path）→ 一致，退出 0', () => {
  const root = makeRepo({ routes: {}, yaml: 'openapi: 3.0.3\npaths: {}\n' });
  try {
    const r = runCli(['--strict'], root);
    assert.equal(r.code, 0, `期望退出码 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
    const j = JSON.parse(runCli(['--json'], root).stdout);
    assert.equal(j.totalPaths, 0);
    assert.equal(j.pathCoverage, 0);
    assert.deepEqual(j.methodMismatch, []);
  } finally { rm(root); }
});

test('R332-B: OpenAPI 缺少 paths 段 → 报错并非 0 退出', () => {
  const root = makeRepo({ routes: GOOD_ROUTES, yaml: 'openapi: 3.0.3\ninfo:\n  title: x\n' });
  try {
    const r = runCli(['--strict'], root);
    assert.notEqual(r.code, 0, '缺少 paths 段时不得退出 0');
    assert.match(r.stderr + r.stdout, /缺少 paths/);
  } finally { rm(root); }
});

test('R332-B: 测试不触碰真实仓库文件（隔离性自检）', () => {
  // 临时仓库里不应出现指向真实仓库的路径，且脚本副本与源文件内容一致（未改动本体）
  const root = makeRepo({ routes: GOOD_ROUTES, yaml: GOOD_YAML });
  try {
    const copied = fs.readFileSync(path.join(root, 'scripts', 'openapi-sync.mjs'), 'utf8');
    const source = fs.readFileSync(SOURCE_SCRIPT, 'utf8');
    assert.equal(copied, source, '被测脚本本体不得被测试改写');
    assert.equal(fs.existsSync(path.join(root, 'src', 'app', 'api', 'users', 'route.ts')), true);
  } finally { rm(root); }
});
