/**
 * R334-B 自测：scripts/strip-standalone-env.mjs
 *
 * 风格沿用 scripts/check-env-example.test.mjs / scripts/check-image-loading.test.mjs：
 * 仅 node:test + node:assert/strict，零新增依赖。
 *
 * 隔离方案：
 *   被测脚本的根目录由 `process.cwd()` 推导（`const root = process.cwd()`），
 *   只读 `process.cwd()/.next/standalone`，且只删该目录内的条目。
 *   因此测试用 fs.mkdtempSync 造临时目录当 cwd，
 *   在 `<tmp>/.next/standalone/` 下造 fixture，**真实仓库的 .next/standalone 零影响**。
 *   （本轮未对被测脚本做任何改动，故无导出面变化；脚本无 import 导出。）
 *
 * 覆盖：
 *   - 正向：敏感文件（.env/.env.production/.env.secrets/*.pem/*.key/
 *            credentials.json/*.db）被删；模板（.env.example 等）保留
 *   - 正向：污染目录（backups/docs/vendor 等）被删；node_modules/public/
 *            server.js/package.json 保留
 *   - 负向：嵌套子目录里的 .env / *.db 副本**也必须被删**（R192 深层扫描），
 *            否则就是「本应删却放行」
 *   - 负向：形似敏感但安全的文件（env.ts/.envrc/env.production.json 等）
 *            **不得被误删**（防过度清理）
 *   - 分支：没有 .next/standalone → exit 0 并提示 nothing to do
 *   - 分支：已清理干净再跑一次 → exit 0 且提示 already clean（幂等）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_SCRIPT = path.join(HERE, 'strip-standalone-env.mjs');

/**
 * 造 standalone fixture：files 映射为「相对 .next/standalone 的路径 → 内容」。
 * 目录项以内容为 null 表示。
 */
function makeStandalone(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r334b-strip-'));
  const standalone = path.join(dir, '.next', 'standalone');
  fs.mkdirSync(standalone, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(standalone, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    if (content === null) {
      fs.mkdirSync(abs, { recursive: true });
    } else {
      fs.writeFileSync(abs, content, 'utf8');
    }
  }
  return { root: dir, standalone };
}

function runCli(cwd) {
  try {
    const stdout = execFileSync(process.execPath, [SOURCE_SCRIPT], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const exists = (p) => fs.existsSync(p);

// ---------- 正向：敏感文件被删、模板保留 ----------
test('CLI: 正向 —— 敏感文件（env 副本/密钥/凭据/DB）被删，.env.example 等模板保留', () => {
  const { root, standalone } = makeStandalone({
    '.env': 'A=1\n',
    '.env.production': 'B=2\n',
    '.env.secrets': 'C=3\n',
    'server.pem': '-----BEGIN CERTIFICATE-----\n',
    'priv.key': '-----BEGIN PRIVATE KEY-----\n',
    'credentials.json': '{"k":"v"}\n',
    'app.db': 'sqlite',
    '.env.example': 'A=\n',
    '.env.production.example': 'B=\n',
    'package.json': '{}\n',
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    for (const name of ['.env', '.env.production', '.env.secrets', 'server.pem', 'priv.key', 'credentials.json', 'app.db']) {
      assert.ok(!exists(path.join(standalone, name)), `敏感文件 ${name} 必须被删除`);
    }
    for (const name of ['.env.example', '.env.production.example', 'package.json']) {
      assert.ok(exists(path.join(standalone, name)), `模板/无关文件 ${name} 必须保留`);
    }
    assert.match(r.stdout, /removed \d+ entries/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：污染目录被删、必要产物保留 ----------
test('CLI: 正向 —— 污染目录（backups/docs/vendor）被删，node_modules/public/server.js/package.json 保留', () => {
  const { root, standalone } = makeStandalone({
    'backups/old.zip': 'x',
    'docs/readme.md': '# hi',
    'vendor/lib.js': '1',
    'node_modules/pkg/index.js': '1',
    'public/logo.svg': '<svg/>',
    'server.js': '1',
    'package.json': '{}',
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    for (const name of ['backups', 'docs', 'vendor']) {
      assert.ok(!exists(path.join(standalone, name)), `污染目录 ${name} 必须被删除`);
    }
    for (const name of ['node_modules', 'public', 'server.js', 'package.json']) {
      assert.ok(exists(path.join(standalone, name)), `${name} 必须保留`);
    }
    assert.match(r.stdout, /dir\s+\.next\/standalone\/backups/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：嵌套子目录里的 env/DB 副本也必须被删 ----------
test('CLI: 负向 —— 嵌套子目录中的 .env 与 *.db 副本也必须被删（防漏删）', () => {
  const { root, standalone } = makeStandalone({
    'pkg/nested/.env': 'A=1\n',
    '7zi-frontend/data/feedback.db': 'sqlite',
    'pkg/nested/keep.js': '1',
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.ok(!exists(path.join(standalone, 'pkg/nested/.env')), '嵌套 .env 必须被删除');
    assert.ok(!exists(path.join(standalone, '7zi-frontend/data/feedback.db')), '嵌套 *.db 必须被删除');
    assert.ok(exists(path.join(standalone, 'pkg/nested/keep.js')), '无关嵌套文件必须保留');
    assert.match(r.stdout, /file \.next\/standalone\/pkg\/nested\/\.env/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：形似敏感但安全的文件不得被误删 ----------
test('CLI: 负向 —— 形似敏感但安全的文件（env.ts/.envrc/env.production.json）不得被误删', () => {
  const { root, standalone } = makeStandalone({
    'env.ts': 'export const x = 1\n',
    '.envrc': 'export FOO=1\n',
    'env.production.json': '{}\n',
    'app.db.backup': 'x',
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    for (const name of ['env.ts', '.envrc', 'env.production.json', 'app.db.backup']) {
      assert.ok(exists(path.join(standalone, name)), `${name} 不该被删除（防过度清理）`);
    }
    assert.match(r.stdout, /already clean \(nothing to do\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：没有 .next/standalone ----------
test('CLI: 分支 —— 不存在 .next/standalone 时 exit 0 并提示 nothing to do', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r334b-strip-empty-'));
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /no \.next\/standalone \(nothing to do\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：幂等（已清理后重跑） ----------
test('CLI: 分支 —— 清理完成后再次运行 exit 0 且提示 already clean（幂等）', () => {
  const { root, standalone } = makeStandalone({
    '.env': 'A=1\n',
    'backups/x.zip': 'x',
    'server.js': '1',
  });
  try {
    const first = runCli(root);
    assert.equal(first.code, 0, `首次运行期望 exit 0，实际 ${first.code}\n${first.stderr}`);
    assert.match(first.stdout, /removed \d+ entries/);
    const second = runCli(root);
    assert.equal(second.code, 0, `二次运行期望 exit 0，实际 ${second.code}\n${second.stderr}`);
    assert.match(second.stdout, /already clean \(nothing to do\)/);
    assert.ok(exists(path.join(standalone, 'server.js')), 'server.js 必须始终保留');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
