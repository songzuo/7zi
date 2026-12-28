/**
 * R335-B 自测：scripts/check-bundle-size.mjs（构建产物体积门禁）
 *
 * 风格沿用 scripts/check-env-example.test.mjs：仅 node:test + node:assert/strict，零新增依赖。
 *
 * 被测脚本没有导出面、main() 自跑，且 BUILD_DIR = '.next' 是**相对 cwd** 解析
 * → 黑盒 fixture 策略：
 *   1. fs.mkdtempSync 在 os.tmpdir() 造一个临时目录（**绝不触碰真实 .next/**）；
 *   2. 在临时目录里造出 .next/static/chunks/*.js、.next/build-manifest.json、.next/server/app/*.js；
 *   3. spawnSync('node', [被测脚本绝对路径], { cwd: 临时目录 }) → 断言 status 与输出。
 *
 * 阈值一律从被测脚本源码用正则解析（MAX_ASSET_SIZE / MAX_LAZY_CHUNK_SIZE / MAX_ENTRYPOINT_SIZE），
 * 禁止在测试里另写一套数字 —— 脚本常量变了测试随之变化。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'check-bundle-size.mjs');
const REPO_ROOT = path.resolve(HERE, '..');
const TMP_ROOT = fs.realpathSync(os.tmpdir());

/** 从被测脚本源码解析阈值常量（与脚本保持唯一事实来源）。 */
function parseThresholds(source) {
  const pick = (name) => {
    const m = new RegExp(`const\\s+${name}\\s*=\\s*(\\d+)`).exec(source);
    assert.ok(m, `未能在被测脚本源码中解析常量 ${name}`);
    return Number(m[1]);
  };
  return {
    MAX_ASSET_SIZE: pick('MAX_ASSET_SIZE'),
    MAX_LAZY_CHUNK_SIZE: pick('MAX_LAZY_CHUNK_SIZE'),
    MAX_ENTRYPOINT_SIZE: pick('MAX_ENTRYPOINT_SIZE'),
  };
}

const THRESHOLDS = parseThresholds(fs.readFileSync(SCRIPT, 'utf-8'));

/** 所有 fixture 临时目录，用例结束后统一清理。 */
const FIXTURES = [];

after(() => {
  for (const dir of FIXTURES) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** 写一个指定字节数的文件。 */
function writeSized(filePath, size) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(size, 0x61));
  return filePath;
}

/**
 * 造一个临时 fixture 目录。
 * @param {object} spec
 *   eagerChunks: {name, size}[]      —— 会被 build-manifest 声明为 rootMainFiles（急加载）
 *   lazyChunks:  {name, size}[]      —— 不在 manifest 里的懒加载块
 *   manifest:    'valid' | 'missing' | 'corrupt'
 *   serverJs:    {name, size}[]      —— .next/server/app 下的服务端产物
 *   serverHtml:  {name, content}[]   —— .next/server/app 下的预渲染 HTML
 */
function makeFixture(spec = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r335b-bundlesize-'));
  FIXTURES.push(dir);
  // 硬约束：fixture 必须在系统临时目录里，且与仓库根无关（绝不允许触碰真实 .next/）
  assert.ok(!dir.startsWith(REPO_ROOT), `fixture 目录落在仓库内：${dir}`);
  assert.ok(dir.startsWith(TMP_ROOT), `fixture 目录不在临时目录内：${dir}`);

  const next = path.join(dir, '.next');
  const chunksDir = path.join(next, 'static', 'chunks');

  const eager = spec.eagerChunks || [];
  const lazy = spec.lazyChunks || [];

  if (eager.length || lazy.length) {
    fs.mkdirSync(chunksDir, { recursive: true });
    for (const c of eager) writeSized(path.join(chunksDir, c.name), c.size);
    for (const c of lazy) writeSized(path.join(chunksDir, c.name), c.size);
  }

  if (spec.manifest === 'valid') {
    fs.mkdirSync(next, { recursive: true });
    fs.writeFileSync(
      path.join(next, 'build-manifest.json'),
      JSON.stringify({
        rootMainFiles: eager.map((c) => `static/chunks/${c.name}`),
        pages: {},
      }),
    );
  } else if (spec.manifest === 'corrupt') {
    fs.mkdirSync(next, { recursive: true });
    fs.writeFileSync(path.join(next, 'build-manifest.json'), '{ this is not json');
  }

  const serverDir = path.join(next, 'server', 'app');
  for (const s of spec.serverJs || []) writeSized(path.join(serverDir, s.name), s.size);
  for (const h of spec.serverHtml || []) {
    const p = path.join(serverDir, h.name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, h.content);
  }

  return dir;
}

/** 以 fixture 目录为 cwd 运行被测脚本。 */
function runScript(cwd) {
  const res = spawnSync(process.execPath, [SCRIPT], {
    cwd,
    encoding: 'utf-8',
    timeout: 60_000,
  });
  assert.equal(res.error, undefined, `子进程启动失败：${res.error?.message}`);
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    output: `${res.stdout || ''}\n${res.stderr || ''}`,
  };
}

test('阈值常量从被测脚本源码解析成功（不硬编码第二套数字）', () => {
  assert.ok(THRESHOLDS.MAX_ASSET_SIZE > 0);
  assert.ok(THRESHOLDS.MAX_LAZY_CHUNK_SIZE > THRESHOLDS.MAX_ASSET_SIZE);
  assert.ok(THRESHOLDS.MAX_ENTRYPOINT_SIZE > 0);
});

test('正向：急加载 chunk 小于阈值 → exit 0', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-abc.js', size: THRESHOLDS.MAX_ASSET_SIZE - 1024 }],
    manifest: 'valid',
  });
  const r = runScript(dir);
  assert.equal(r.status, 0);
  assert.match(r.output, /All bundle size checks passed/);
  assert.match(r.output, /main-abc\.js/);
});

test('负向：急加载 chunk 超过 MAX_ASSET_SIZE → exit 1 且输出定位到该 chunk 文件名', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-over.js', size: THRESHOLDS.MAX_ASSET_SIZE + 1024 }],
    manifest: 'valid',
  });
  const r = runScript(dir);
  assert.equal(r.status, 1);
  assert.match(r.output, /main-over\.js/);
  assert.match(r.output, /exceeds/);
});

test('负向：懒加载 chunk 超过 MAX_LAZY_CHUNK_SIZE → exit 1', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-ok.js', size: 1024 }],
    lazyChunks: [{ name: 'lazy-huge.js', size: THRESHOLDS.MAX_LAZY_CHUNK_SIZE + 1024 }],
    manifest: 'valid',
  });
  const r = runScript(dir);
  assert.equal(r.status, 1);
  assert.match(r.output, /lazy-huge\.js/);
  assert.match(r.output, /Some bundles exceed size limits/);
});

test('分支：懒加载 chunk 介于 MAX_ASSET_SIZE 与 MAX_LAZY_CHUNK_SIZE 之间 → exit 0 且仅 informational 提示', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-ok.js', size: 1024 }],
    lazyChunks: [{ name: 'lazy-mid.js', size: THRESHOLDS.MAX_ASSET_SIZE + 1024 }],
    manifest: 'valid',
  });
  const r = runScript(dir);
  assert.equal(r.status, 0);
  assert.match(r.output, /informational/i);
  assert.match(r.output, /lazy-mid\.js/);
  assert.match(r.output, /All bundle size checks passed/);
});

test('分支：.next/static/chunks 不存在 → exit 0（无构建产物放行）', () => {
  const dir = makeFixture({});
  const r = runScript(dir);
  assert.equal(r.status, 0);
  assert.match(r.output, /No chunks found/i);
});

test('负向（关键）：chunks 存在但收集不到任何急加载 chunk（build-manifest 缺失）→ exit 1 拒绝放行', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-abc.js', size: 1024 }],
    manifest: 'missing',
  });
  const r = runScript(dir);
  assert.equal(r.status, 1);
  assert.match(r.output, /no eager chunks were collected/i);
});

test('负向：build-manifest.json 损坏 → 同样收集不到 eager chunk → exit 1', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-abc.js', size: 1024 }],
    manifest: 'corrupt',
  });
  const r = runScript(dir);
  assert.equal(r.status, 1);
  assert.match(r.output, /no eager chunks were collected/i);
});

test('负向：服务端产物超过 MAX_ENTRYPOINT_SIZE → exit 1', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-ok.js', size: 1024 }],
    manifest: 'valid',
    serverJs: [{ name: 'page.js', size: THRESHOLDS.MAX_ENTRYPOINT_SIZE + 1024 }],
  });
  const r = runScript(dir);
  assert.equal(r.status, 1);
  assert.match(r.output, /page\.js/);
  assert.match(r.output, /exceeds/);
});

test('分支：预渲染 HTML 的 <script src> 引用也会被认作急加载 chunk', () => {
  const dir = makeFixture({
    eagerChunks: [{ name: 'main-ok.js', size: 1024 }],
    manifest: 'valid',
    serverHtml: [
      { name: 'index.html', content: '<html><script src="/_next/static/chunks/from-html.js"></script></html>' },
    ],
  });
  // manifest 有效 → eager 非空，门禁进入正常流程
  const r = runScript(dir);
  assert.equal(r.status, 0);
  assert.match(r.output, /eager entries/);
});
