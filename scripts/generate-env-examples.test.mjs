/**
 * generate-env-examples.test.mjs — scripts/generate-env-examples.mjs 的黑盒 CLI 单测
 *
 * 被测脚本无任何 export 面（`grep -n "^export" scripts/generate-env-examples.mjs` 无匹配），
 * 唯一可测面就是 CLI 进程，因此全部用例走 spawnSync。
 *
 * 隔离策略（硬约束）：
 *   - 脚本的输出路径由 `ROOT = path.resolve(__dirname, '..')` 决定，**不可参数化**；
 *     故每次运行都把「被测脚本 + 其两个依赖」整组复制进
 *     `fs.mkdtempSync(os.tmpdir())` 临时目录，`__dirname` 随副本落在临时目录内，
 *     于是写盘目标天然落在临时目录，真实仓根的 .env.example 绝无被写风险。
 *   - 真实仓根的 `.env.example` / `.env.production.example` 只做**只读哈希 + mtime** 断言。
 *   - 任何用例都不读、不写真实值文件（.env / .env.production / .env.secrets / .env.test）。
 */

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { GROUPS, LEGACY_ONLY } from './env-catalog.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const SCRIPT_SRC = path.join(HERE, 'generate-env-examples.mjs');
const REAL_ENV_EXAMPLE = path.join(REPO_ROOT, '.env.example');
const REAL_PROD_EXAMPLE = path.join(REPO_ROOT, '.env.production.example');

/** 脚本自身依赖（必须一起复制，否则 import 失败） */
const DEPS = ['env-catalog.mjs', 'env-scan.mjs'];

const tmpDirs = [];

after(() => {
  for (const dir of tmpDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * 造一个临时沙箱：临时目录/scripts/ 下放被测脚本 + 依赖。
 * 被测脚本的 ROOT 由副本位置推导，因此写盘只可能落在该临时目录内。
 */
function makeSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r336b-gen-env-examples-'));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'generate-env-examples.mjs'));
  for (const dep of DEPS) {
    fs.copyFileSync(path.join(HERE, dep), path.join(dir, 'scripts', dep));
  }
  return dir;
}

/** 在沙箱内跑被测脚本（cwd 指向沙箱，脚本路径也指向沙箱副本） */
function runInSandbox(dir, args = []) {
  const script = path.join(dir, 'scripts', 'generate-env-examples.mjs');
  return spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' },
  });
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function statOf(file) {
  const st = fs.statSync(file);
  return { size: st.size, mtimeMs: st.mtimeMs };
}

describe('scripts/generate-env-examples.mjs（黑盒 CLI）', () => {
  test('正常路径：写盘模式在临时目录生成 .env.example 与 .env.production.example 并 exit 0', () => {
    const dir = makeSandbox();
    const res = runInSandbox(dir);

    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);

    const envFile = path.join(dir, '.env.example');
    const prodFile = path.join(dir, '.env.production.example');
    assert.ok(fs.existsSync(envFile), '临时目录应生成 .env.example');
    assert.ok(fs.existsSync(prodFile), '临时目录应生成 .env.production.example');

    assert.match(res.stdout, /已生成 \.env\.example/);
    assert.match(res.stdout, /已生成 \.env\.production\.example/);

    // 生成的开发示例必须覆盖 catalog 中全部变量名（数字不写死，从 catalog 派生）
    // 用「行首精确变量名」提取，避免 MINIMAX_API_KEY 之类被 X_API_KEY 子串误命中
    const declaredKeys = (text) =>
      new Set(
        text
          .split('\n')
          .map((line) => line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/))
          .filter(Boolean)
          .map((m) => m[1])
      );

    const envKeys = declaredKeys(fs.readFileSync(envFile, 'utf8'));
    const catalogNames = [
      ...GROUPS.flatMap((g) => g.entries.map(([name]) => name)),
      ...LEGACY_ONLY.map(([name]) => name),
    ];
    const missing = catalogNames.filter((name) => !envKeys.has(name));
    assert.deepEqual(missing, [], `生成的 .env.example 缺失变量：${missing.join(', ')}`);

    // 生产示例不应包含 dev 级别的变量
    const devNames = GROUPS.flatMap((g) =>
      g.entries.filter(([, , level]) => level === 'dev').map(([name]) => name)
    );
    const prodKeys = declaredKeys(fs.readFileSync(prodFile, 'utf8'));
    const leaked = devNames.filter((name) => prodKeys.has(name));
    assert.deepEqual(leaked, [], `生产示例不应包含 dev 变量：${leaked.join(', ')}`);
  });

  test('正常路径：写盘后再跑 --check 比对一致，exit 0（幂等）', () => {
    const dir = makeSandbox();
    const write = runInSandbox(dir);
    assert.equal(write.status, 0, `写盘应 exit 0，实际 ${write.status}\n${write.stderr}`);

    const check = runInSandbox(dir, ['--check']);
    assert.equal(check.status, 0, `--check 应 exit 0，实际 ${check.status}\n${check.stderr}`);
    assert.equal(check.stderr.trim(), '', `--check 不应有 stderr 输出：${check.stderr}`);
  });

  test('负向：空目录直接跑 --check（磁盘缺文件）→ exit 1 且输出不一致提示', () => {
    const dir = makeSandbox();
    const res = runInSandbox(dir, ['--check']);

    assert.notEqual(res.status, 0, '缺文件时 --check 必须非 0 退出');
    assert.equal(res.status, 1);
    assert.match(res.stderr, /\.env\.example 与生成器输出不一致/);
    assert.match(res.stderr, /\.env\.production\.example 与生成器输出不一致/);
  });

  test('负向：手工篡改生成结果后 --check → exit 1 并点名不一致文件', () => {
    const dir = makeSandbox();
    assert.equal(runInSandbox(dir).status, 0);

    const envFile = path.join(dir, '.env.example');
    fs.appendFileSync(envFile, '\n# TAMPERED_BY_TEST\n');

    const res = runInSandbox(dir, ['--check']);
    assert.equal(res.status, 1, `篡改后 --check 应 exit 1，实际 ${res.status}`);
    assert.match(res.stderr, /\.env\.example 与生成器输出不一致/);
  });

  test('隔离证据：--check 只读模式连沙箱内的示例文件都不改（mtime 不变）', () => {
    const dir = makeSandbox();
    assert.equal(runInSandbox(dir).status, 0);

    const envFile = path.join(dir, '.env.example');
    const prodFile = path.join(dir, '.env.production.example');
    const before = { env: statOf(envFile), prod: statOf(prodFile) };

    const res = runInSandbox(dir, ['--check']);
    assert.equal(res.status, 0, `--check 应 exit 0，实际 ${res.status}\n${res.stderr}`);

    assert.equal(statOf(envFile).mtimeMs, before.env.mtimeMs, '--check 改写了 .env.example');
    assert.equal(statOf(prodFile).mtimeMs, before.prod.mtimeMs, '--check 改写了 .env.production.example');
    assert.equal(statOf(envFile).size, before.env.size);
    assert.equal(statOf(prodFile).size, before.prod.size);
  });

  test('负向：非法参数（--bogus）不被识别为 --check，会进入写盘分支 → 沙箱内生成文件而非报错', () => {
    // 被测脚本的入参判定只有 `process.argv.includes('--check')`，没有参数白名单：
    // 未知参数会被静默忽略并走写盘分支。本用例把这一行为固定下来（防止后续
    // 误把「非法参数」当成「只读校验成功」）。
    const dir = makeSandbox();
    const res = runInSandbox(dir, ['--bogus']);

    assert.equal(res.status, 0, `当前实现下未知参数走写盘分支，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /已生成 \.env\.example/);
    assert.ok(
      fs.existsSync(path.join(dir, '.env.example')),
      '未知参数应走写盘分支（生成文件），而不是报错退出'
    );
    // 但它**不是** --check 语义：产物应当刚刚被写出
    const envFile = path.join(dir, '.env.example');
    assert.ok(statOf(envFile).size > 0);
  });

  test('隔离证据：真实仓根 .env.example / .env.production.example 内容与 mtime 全程未变', () => {
    const before = {
      env: { hash: sha256(REAL_ENV_EXAMPLE), ...statOf(REAL_ENV_EXAMPLE) },
      prod: { hash: sha256(REAL_PROD_EXAMPLE), ...statOf(REAL_PROD_EXAMPLE) },
    };

    const dir = makeSandbox();
    assert.equal(runInSandbox(dir).status, 0);
    assert.equal(runInSandbox(dir, ['--check']).status, 0);

    const after = {
      env: { hash: sha256(REAL_ENV_EXAMPLE), ...statOf(REAL_ENV_EXAMPLE) },
      prod: { hash: sha256(REAL_PROD_EXAMPLE), ...statOf(REAL_PROD_EXAMPLE) },
    };

    assert.equal(after.env.hash, before.env.hash, '真实 .env.example 内容被改动了');
    assert.equal(after.prod.hash, before.prod.hash, '真实 .env.production.example 内容被改动了');
    assert.equal(after.env.mtimeMs, before.env.mtimeMs, '真实 .env.example mtime 被改动了');
    assert.equal(after.prod.mtimeMs, before.prod.mtimeMs, '真实 .env.production.example mtime 被改动了');
  });

  test('隔离证据：沙箱内除两个示例文件外不产生其它写入，真实仓根目录无新增文件', () => {
    const dir = makeSandbox();
    const beforeRoot = new Set(fs.readdirSync(REPO_ROOT));

    assert.equal(runInSandbox(dir).status, 0);

    const sandboxFiles = fs.readdirSync(dir).sort();
    assert.deepEqual(
      sandboxFiles.filter((f) => f !== 'scripts'),
      ['.env.example', '.env.production.example'],
      `沙箱内出现了预期外文件：${sandboxFiles.join(', ')}`
    );

    const afterRoot = new Set(fs.readdirSync(REPO_ROOT));
    const added = [...afterRoot].filter((f) => !beforeRoot.has(f));
    assert.deepEqual(added, [], `真实仓根新增了文件：${added.join(', ')}`);
  });
});
