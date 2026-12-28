/**
 * R334-B 自测：scripts/type-check-tests.mjs
 *
 * 风格沿用 scripts/check-env-example.test.mjs：仅 node:test + node:assert/strict。
 *
 * 隔离方案：
 *   被测脚本的仓库根由脚本自身位置推导
 *       const ROOT = path.resolve(__dirname, '..')
 *   且它 import 的都是 node 内置模块（无仓内依赖），
 *   唯独需要 ROOT/node_modules/typescript/bin/tsc 存在。
 *   因此测试把脚本**原样复制**到 <tmp>/scripts/ 下 → 脚本推导出的 ROOT 变成 <tmp>；
 *   再在 <tmp> 下造最小 tsconfig + 最小 src 测试文件 + 最小 node_modules 桩
 *   （typescript 软链到真仓库、vitest/globals 与 @testing-library/jest-dom 极简 d.ts 桩）。
 *   真实仓库零影响，被测脚本本体零改动（无 import 导出面变化）。
 *
 * OOM 防护：
 *   绝不跑真实仓库的全量 tsc。每个 fixture 只有 1–2 个 `.ts` 文件、
 *   单分片超时设 60s、tsc --max-old-space-size 默认 3072MB，实际耗时 ~2–3s。
 *
 * 覆盖：
 *   - 正向：--list 列出分片且 exit 0（且不执行 tsc、不落盘 .tsc-shards）
 *   - 正向：--only <dir> 只处理指定分片（其他分片的错误不影响结论）
 *   - 正向：--check 在无类型错误的 fixture 上 exit 0
 *   - 负向：--check 在含类型错误的 fixture 上 exit 1 且报告定位到出错文件
 *   - 负向：--only 缺值 → exit 2
 *   - 负向：--only 指向无测试文件的目录 → exit 2
 *   - 负向：未知参数 → exit 2
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_SCRIPT = path.join(HERE, 'type-check-tests.mjs');
const REAL_TYPESCRIPT = path.join(HERE, '..', 'node_modules', 'typescript');

const TSCONFIG = JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2020',
      module: 'esnext',
      moduleResolution: 'bundler',
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    },
  },
  null,
  2,
);

/**
 * 造最小仓库 fixture：复制脚本 + 造 tsconfig / src 测试文件 / node_modules 桩。
 * files: { [相对仓库根的路径]: 内容 }
 */
function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r334b-tctests-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'type-check-tests.mjs'));

  // node_modules 桩：typescript 软链真实安装；vitest / jest-dom 提供最小 d.ts
  const nm = path.join(dir, 'node_modules');
  fs.mkdirSync(nm, { recursive: true });
  fs.symlinkSync(REAL_TYPESCRIPT, path.join(nm, 'typescript'), 'dir');
  const vitestDir = path.join(nm, 'vitest');
  fs.mkdirSync(vitestDir, { recursive: true });
  fs.writeFileSync(
    path.join(vitestDir, 'package.json'),
    JSON.stringify({ name: 'vitest', version: '0.0.0-stub', types: 'globals.d.ts' }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(vitestDir, 'globals.d.ts'),
    'declare const describe: any;\ndeclare const it: any;\ndeclare const expect: any;\nexport {};\n',
    'utf8',
  );
  const jdDir = path.join(nm, '@testing-library', 'jest-dom');
  fs.mkdirSync(jdDir, { recursive: true });
  fs.writeFileSync(
    path.join(jdDir, 'package.json'),
    JSON.stringify({ name: '@testing-library/jest-dom', version: '0.0.0-stub', types: 'index.d.ts' }),
    'utf8',
  );
  fs.writeFileSync(path.join(jdDir, 'index.d.ts'), 'export {};\n', 'utf8');

  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function runCli(args, cwd) {
  try {
    const stdout = execFileSync(process.execPath, [path.join(cwd, 'scripts', 'type-check-tests.mjs'), ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const GOOD_TEST = 'export const n: number = 1;\n';
const BAD_TEST = "export const n: number = 'not a number';\n";

// ---------- 正向：--list 列出分片且 exit 0 ----------
test('CLI: 正向 —— --list 列出分片且 exit 0（不执行 tsc、不落盘 .tsc-shards）', () => {
  const root = makeRepo({
    'tsconfig.json': TSCONFIG,
    'src/lib/good.test.ts': GOOD_TEST,
    'src/other/good.test.ts': GOOD_TEST,
  });
  try {
    const r = runCli(['--list'], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /共 2 个测试文件，2 个一级分片/);
    assert.match(r.stdout, /src\/lib \(1 文件\)/);
    assert.match(r.stdout, /src\/other \(1 文件\)/);
    assert.ok(!fs.existsSync(path.join(root, '.tsc-shards')), '--list 不得生成 .tsc-shards');
    assert.ok(!fs.existsSync(path.join(root, 'reports')), '--list 不得落盘结果目录');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：--only 只处理指定分片 ----------
test('CLI: 正向 —— --only <dir> 只处理指定分片（其他分片的类型错误被排除在外）', () => {
  const root = makeRepo({
    'tsconfig.json': TSCONFIG,
    'src/lib/good.test.ts': GOOD_TEST,
    'src/other/bad.test.ts': BAD_TEST,
  });
  try {
    const r = runCli(['--only', 'src/lib', '--list'], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /1 个一级分片/);
    assert.match(r.stdout, /src\/lib \(1 文件\)/);
    assert.ok(!r.stdout.includes('src/other'), `--only 不应列出其它分片：\n${r.stdout}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：--check 在无类型错误的 fixture 上 exit 0 ----------
test('CLI: 正向 —— --check 在无类型错误的最小 fixture 上 exit 0 并写 summary.json', () => {
  const root = makeRepo({
    'tsconfig.json': TSCONFIG,
    'src/lib/good.test.ts': GOOD_TEST,
  });
  const out = path.join(root, 'out');
  try {
    const r = runCli(['--check', '--timeout', '60', '--out', out], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /类型错误总数: 0/);
    const summary = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'));
    assert.equal(summary.totalErrors, 0);
    assert.equal(summary.fail, 0);
    assert.equal(summary.checkMode, true);
    assert.equal(summary.results.length, 1);
    assert.equal(summary.results[0].status, 'pass');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：--check 在含类型错误的 fixture 上 exit 1 ----------
test('CLI: 负向 —— --check 遇到类型错误必须 exit 1，报告定位到出错文件（不得放行）', () => {
  const root = makeRepo({
    'tsconfig.json': TSCONFIG,
    'src/other/bad.test.ts': BAD_TEST,
  });
  const out = path.join(root, 'out');
  try {
    const r = runCli(['--check', '--timeout', '60', '--out', out], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /类型错误总数: 1/);
    assert.match(r.stdout, /src\/other\/bad\.test\.ts/);
    const summary = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'));
    assert.equal(summary.fail, 1);
    assert.equal(summary.totalErrors, 1);
    assert.equal(summary.results[0].status, 'fail');
    assert.ok(summary.results[0].errorFiles.some((f) => f.includes('bad.test.ts')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：--only 缺值 → exit 2 ----------
test('CLI: 负向 —— --only 缺少目录参数 → exit 2', () => {
  const root = makeRepo({
    'tsconfig.json': TSCONFIG,
    'src/lib/good.test.ts': GOOD_TEST,
  });
  try {
    const r = runCli(['--only'], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /--only 需要一个目录参数/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：--only 指向无测试文件的目录 → exit 2 ----------
test('CLI: 负向 —— --only 指向不含测试文件的目录 → exit 2 并说明未匹配', () => {
  const root = makeRepo({
    'tsconfig.json': TSCONFIG,
    'src/lib/good.test.ts': GOOD_TEST,
  });
  try {
    const r = runCli(['--only', 'src/nope'], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /--only src\/nope 没有匹配到任何测试文件/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：未知参数 → exit 2 ----------
test('CLI: 负向 —— 未知参数 → exit 2 并提示未知参数名', () => {
  const root = makeRepo({
    'tsconfig.json': TSCONFIG,
    'src/lib/good.test.ts': GOOD_TEST,
  });
  try {
    const r = runCli(['--bogus'], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /未知参数: --bogus/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
