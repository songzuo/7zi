/**
 * R333-A 自测：scripts/generate-openapi-paths.mjs
 *
 * 覆盖本次新增的两道守卫：
 *   ① 人工条目「路径无匹配且 source 不存在」→ 除 ⚠️ 警告外，还必须打印
 *      「丢弃条目汇总行」，且**退出码保持 0**；
 *   ② responses.<code> 的 `$ref: '#/components/responses/xxx'` 目标必须在
 *      `components.responses` 中真实存在，否则**抛错**（非 0 退出码）。
 *
 * 风格沿用仓内其它 *.test.mjs：仅 node:test + node:assert/strict，零新增依赖。
 * 样本仓库建在系统临时目录，通过「软链真实 src/ + 改写脚本副本」构造，
 * **不修改仓库内的 docs/api/openapi.yaml**。
 *
 * 运行：node --test scripts/generate-openapi-paths.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const SCRIPT = path.join(HERE, 'generate-openapi-paths.mjs');

/**
 * 造一个「可运行的生成器副本」环境：
 *   - scripts/generate-openapi-paths.mjs：脚本副本（可被注入测试用条目）
 *   - src/：软链到真实仓库（提供真实 route 文件用于自动发现）
 *   - node_modules/：软链到真实仓库（js-yaml）
 *   - docs/api/openapi.yaml：最小可解析的契约（含 components.responses）
 */
function makeFixture({ injectEntry = null, injectGhostRef = false, responses = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r333a-gen-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs', 'api'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'src'), path.join(dir, 'src'));
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(dir, 'node_modules'));

  let src = fs.readFileSync(SCRIPT, 'utf8');
  if (injectEntry) {
    src = src.replace(
      'const ENTRIES = [',
      `const ENTRIES = [\n  ['${injectEntry.path}', { source: '${injectEntry.source}', ops: { get: { tags: ['Ghost'], summary: '幽灵端点', operationId: 'getGhost', responses: { 200: { description: 'OK' } } } } }],`,
    );
  }
  if (injectGhostRef) {
    // 让默认 GET 响应里带一个指向不存在组件的 $ref
    src = src.replace(
      "const R = {\n  ok:",
      "const R = {\n  ghost: { $ref: '#/components/responses/GhostMissing' },\n  ok:",
    );
    src = src.replace(
      'const DEFAULT_RESPONSES = {\n  get: { 200: { description: \'OK\' },',
      'const DEFAULT_RESPONSES = {\n  get: { 200: { description: \'OK\' }, 418: R.ghost,',
    );
  }
  fs.writeFileSync(path.join(dir, 'scripts', 'generate-openapi-paths.mjs'), src);

  const respNames = responses ?? ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'RateLimited', 'InternalError', 'ServiceUnavailable'];
  const respBlock = respNames
    .map((n) => `    ${n}:\n      description: ${n}`)
    .join('\n');
  const yamlText = [
    'openapi: 3.0.3',
    'info:',
    '  title: fixture',
    '  version: 1.0.0',
    'components:',
    '  responses:',
    respBlock,
    'paths: {}',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'docs', 'api', 'openapi.yaml'), yamlText);
  return dir;
}

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

/** 运行生成器副本（--dry-run，不落盘），返回 { code, stdout, stderr }。 */
function runGen(dir, extraArgs = []) {
  const r = spawnSync(
    process.execPath,
    [path.join(dir, 'scripts', 'generate-openapi-paths.mjs'), '--dry-run', ...extraArgs],
    { cwd: dir, encoding: 'utf8' },
  );
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('R333-A: 生成器在「无丢弃」时也打印汇总行（丢弃 0 条），退出码 0', () => {
  const dir = makeFixture();
  try {
    const r = runGen(dir);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stderr}`);
    assert.match(r.stdout, /本次丢弃 0 条人工条目/);
  } finally { rm(dir); }
});

test('R333-A: 人工条目「路径无匹配且 source 不存在」→ 打印丢弃汇总行，退出码保持 0', () => {
  const dir = makeFixture({
    injectEntry: { path: '/zzz/ghost/endpoint', source: 'src/app/api/zzz/ghost/route.ts' },
  });
  try {
    const r = runGen(dir);
    assert.equal(r.code, 0, `期望 exit 0（丢弃不阻断生成），实际 ${r.code}：${r.stderr}`);
    // 逐条警告仍在
    assert.match(r.stderr, /丢弃无对应 route 文件的路径: \/zzz\/ghost\/endpoint/);
    // 汇总行必须出现，并点名被丢弃的条目
    assert.match(r.stdout, /本次丢弃 1 条人工条目/);
    assert.match(r.stdout, /\/zzz\/ghost\/endpoint/);
    // 被丢弃的端点不得出现在生成的 paths 里
    assert.ok(!r.stdout.includes('/zzz/ghost/endpoint:'), '丢弃的路径不得进入契约');
  } finally { rm(dir); }
});

test('R333-A: responses 的 $ref 目标不存在 → 抛错（非 0 退出码）', () => {
  const dir = makeFixture({ injectGhostRef: true });
  try {
    const r = runGen(dir);
    assert.notEqual(r.code, 0, '悬空 $ref 必须让生成失败');
    assert.match(r.stderr, /引用了不存在的 components\.responses\.GhostMissing/);
  } finally { rm(dir); }
});

test('R333-A: components.responses 缺目标 → 同样抛错（人工删组件即被抓）', () => {
  const dir = makeFixture({ responses: ['BadRequest', 'Unauthorized'] });
  try {
    const r = runGen(dir);
    assert.notEqual(r.code, 0, 'components.responses 缺目标必须让生成失败');
    assert.match(r.stderr, /引用了不存在的 components\.responses\./);
  } finally { rm(dir); }
});

test('R333-A: components.responses 齐全时生成成功，且 $ref 目标全部可解析', () => {
  const dir = makeFixture();
  try {
    const r = runGen(dir);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /本次丢弃 0 条人工条目/);
  } finally { rm(dir); }
});

// ---------------------------------------------------------------------------
// R334-A：--check / --strict 严格校验模式（只校验不写盘）
// ---------------------------------------------------------------------------

/**
 * 造一个 fixture，返回其目录；调用方自行在 scripts/generate-openapi-paths.mjs
 * 副本上注入故障，再用 runCheck 运行。
 */
function makeCheckFixture() {
  return makeFixture();
}

/** 运行生成器副本的 --check 模式（不落盘），返回 { code, stdout, stderr }。 */
function runCheck(dir, extraArgs = []) {
  const r = spawnSync(
    process.execPath,
    [path.join(dir, 'scripts', 'generate-openapi-paths.mjs'), '--check', ...extraArgs],
    { cwd: dir, encoding: 'utf8' },
  );
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** 读取 fixture 里的 openapi.yaml 内容（用于 hash 前后对比）。 */
function readYaml(dir) {
  return fs.readFileSync(path.join(dir, 'docs', 'api', 'openapi.yaml'), 'utf8');
}

/** 在 fixture 的脚本副本上做文本替换。 */
function patchScript(dir, fn) {
  const p = path.join(dir, 'scripts', 'generate-openapi-paths.mjs');
  const src = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, fn(src));
}

test('R334-A: --check 在本仓（无违规）时 exit 0，且不写盘（yaml 前后 hash 一致）', () => {
  const dir = makeCheckFixture();
  try {
    const before = readYaml(dir);
    const r = runCheck(dir);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /--check 通过/);
    // 只校验不写盘 —— yaml 内容必须逐字未变
    assert.equal(readYaml(dir), before, '--check 不得写盘');
  } finally { rm(dir); }
});

test('R334-A: --strict 是 --check 的别名，行为一致（exit 0 + 不写盘）', () => {
  const dir = makeCheckFixture();
  try {
    const before = readYaml(dir);
    const r = spawnSync(
      process.execPath,
      [path.join(dir, 'scripts', 'generate-openapi-paths.mjs'), '--strict'],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, `期望 exit 0，实际 ${r.status}：${r.stderr}`);
    assert.match(r.stdout ?? '', /--check 通过/);
    assert.equal(readYaml(dir), before, '--strict 不得写盘');
  } finally { rm(dir); }
});

test('R334-A: --check 命中校验① —— 人工条目路径与 toOpenApiPath 基准不一致 → exit 1', () => {
  const dir = makeCheckFixture();
  try {
    // 篡改一个人工条目的路径（source 指向 [roleId] 目录，路径却写成 {WRONGID}）
    patchScript(dir, (src) =>
      src.replace(
        "P('/v2/permissions/roles/{roleId}', 'src/app/api/v2/permissions/roles/[roleId]/route.ts', {",
        "P('/v2/permissions/roles/{WRONGID}', 'src/app/api/v2/permissions/roles/[roleId]/route.ts', {",
      ),
    );
    const before = readYaml(dir);
    const r = runCheck(dir);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /校验 ①/);
    assert.match(r.stderr, /toOpenApiPath|基准路径不一致/);
    assert.match(r.stderr, /\/v2\/permissions\/roles\/\{WRONGID\}/);
    // 违规时也不得写盘
    assert.equal(readYaml(dir), before, '--check 失败时也不得写盘');
  } finally { rm(dir); }
});

test('R334-A: --check 命中校验② —— 人工条目被丢弃 → exit 1', () => {
  const dir = makeFixture({
    injectEntry: { path: '/zzz/ghost/endpoint', source: 'src/app/api/zzz/ghost/route.ts' },
  });
  try {
    const before = readYaml(dir);
    const r = runCheck(dir);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /校验 ②/);
    assert.match(r.stderr, /\/zzz\/ghost\/endpoint/);
    // R333-A 的 discardedEntries 汇总逻辑必须保留
    assert.match(r.stdout, /本次丢弃 1 条人工条目/);
    assert.equal(readYaml(dir), before, '--check 失败时也不得写盘');
  } finally { rm(dir); }
});

test('R334-A: --check 命中校验③ —— 路径占位符与 parameters[in=path] 不对应 → exit 1', () => {
  const dir = makeCheckFixture();
  try {
    patchScript(dir, (src) =>
      src.replace("pathParam('roleId'", "pathParam('bogusId'"),
    );
    const r = runCheck(dir);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /校验 ③/);
    assert.match(r.stderr, /路径占位符 \{roleId\} 缺少对应的 path 参数声明/);
  } finally { rm(dir); }
});

test('R334-A: --check 命中校验④ —— 出现 tags:[Misc] 兜底 operation → exit 1', () => {
  const dir = makeCheckFixture();
  try {
    patchScript(dir, (src) =>
      src.replace(
        "    get: {\n      tags: ['Health'],\n      summary: '存活探针（K8s liveness）',",
        "    get: {\n      tags: ['Misc'],\n      summary: '存活探针（K8s liveness）',",
      ),
    );
    const r = runCheck(dir);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /校验 ④/);
    assert.match(r.stderr, /Misc/);
  } finally { rm(dir); }
});

test('R334-A: --check 违规清单可定位 —— 同时命中多项时按规则分组打印', () => {
  const dir = makeCheckFixture();
  try {
    patchScript(dir, (src) =>
      src
        .replace(
          "P('/v2/permissions/roles/{roleId}', 'src/app/api/v2/permissions/roles/[roleId]/route.ts', {",
          "P('/v2/permissions/roles/{WRONGID}', 'src/app/api/v2/permissions/roles/[roleId]/route.ts', {",
        )
        .replace("pathParam('roleId'", "pathParam('bogusId'"),
    );
    const r = runCheck(dir);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /校验 ①/);
    assert.match(r.stderr, /校验 ③/);
    // 每条违规都要有「定位串 + 说明」两行
    assert.match(r.stderr, /source: src\/app\/api\/v2\/permissions\/roles\/\[roleId\]\/route\.ts/);
  } finally { rm(dir); }
});
