/**
 * R333-B 自测：scripts/check-env-example.mjs
 *
 * 风格沿用 scripts/check-numeric-parse.test.mjs / scripts/openapi-sync.test.mjs：
 * 仅 node:test + node:assert/strict，零新增依赖。
 *
 * 隔离方案：
 *   被测脚本的仓库根由脚本自身位置推导
 *       const ROOT = path.resolve(__dirname, '..')
 *   且它 import './env-scan.mjs' 与 './env-catalog.mjs'（相对脚本自身）。
 *   因此测试把这三个文件**原样复制**到 <tmp>/scripts/ 下 → 脚本推导出的 ROOT
 *   变成 <tmp>；再在 <tmp> 下造 src/ 源码、.env.example、.env.production.example。
 *   真实仓库零影响，被测脚本本体零改动。
 *
 * 覆盖：
 *   - 正向：源码用到的变量都在示例文件里声明 → exit 0
 *   - 负向：源码用到但示例文件未声明 → exit 1 且报告能定位到变量名与引用位置
 *   - 负向：示例文件疑似含真实凭据 → exit 1 且报告能定位到文件:行号与 KEY
 *   - 分支：--report 只报告不判失败；--json 输出可解析结构
 *   - 分支：缺少 .env.production.example → exit 2（用法/必需文件错误）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_SCRIPT = path.join(HERE, 'check-env-example.mjs');
const DEPS = ['env-scan.mjs', 'env-catalog.mjs'];

/** 造最小仓库 fixture：复制脚本 + 依赖 + 写入给定文件。 */
function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r333b-envexample-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'check-env-example.mjs'));
  for (const dep of DEPS) {
    fs.copyFileSync(path.join(HERE, dep), path.join(dir, 'scripts', dep));
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function runCli(args, cwd) {
  try {
    const stdout = execFileSync(process.execPath, [path.join(cwd, 'scripts', 'check-env-example.mjs'), ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const SRC_USING_TOKEN = `export const url = process.env.MY_SERVICE_TOKEN;
export const other = process.env['MY_OTHER_TOKEN'];
`;

// ---------- 正向：全部声明 → exit 0 ----------
test('CLI: 正向 —— 源码用到的变量均已在示例文件声明 → exit 0 且打印「检查通过」', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /检查通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：未声明变量 → exit 1 且定位 ----------
test('CLI: 负向 —— 源码使用但 .env.example 未声明 → exit 1，报告定位到变量名与引用文件', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /MY_OTHER_TOKEN/, '报告必须能定位到具体变量名');
    assert.match(r.stdout, /src\/lib\/config\.ts/, '报告必须能定位到引用该变量的文件');
    assert.match(r.stderr, /检查未通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：疑似真实凭据 → exit 1 且定位 ----------
test('CLI: 负向 —— 示例文件疑似含真实凭据 → exit 1，报告定位到文件:行号与 KEY（不打印值）', () => {
  const root = makeRepo({
    'src/lib/config.ts': 'export const t = process.env.MY_SERVICE_TOKEN;\n',
    '.env.example': `MY_SERVICE_TOKEN=\nLEAKED_OPENAI_KEY=sk-abcdefghijklmnopqrstuvwxyz123456\n`,
    '.env.production.example': 'MY_SERVICE_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /疑似包含真实凭据/);
    assert.match(r.stdout, /LEAKED_OPENAI_KEY/, '报告必须能定位到 KEY 名');
    assert.match(r.stdout, /\.env\.example:\d+/, '报告必须能定位到文件与行号');
    assert.ok(!r.stdout.includes('sk-abcdefghijklmnopqrstuvwxyz123456'), '不得打印疑似真实凭据的值');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：--report 只报告不判失败 ----------
test('CLI: 分支 —— --report 模式在存在缺失变量时仍 exit 0（只报告不阻断）', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli(['--report'], root);
    assert.equal(r.code, 0, `--report 应 exit 0，实际 ${r.code}\n${r.stderr}`);
    assert.match(r.stdout, /MY_OTHER_TOKEN/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：--json 输出可解析 ----------
test('CLI: 分支 —— --json 输出可解析 JSON，违规时 ok=false 且 missing 列出变量名', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli(['--json'], root);
    assert.equal(r.code, 1, `--json 在违规时仍应 exit 1，实际 ${r.code}`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, false);
    assert.ok(j.envExample.missing.includes('MY_OTHER_TOKEN'));
    assert.ok(Array.isArray(j.possibleSecretLeaks));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：缺少必需文件 → exit 2 ----------
test('CLI: 分支 —— 缺少 .env.production.example → exit 2 并指出缺失文件', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /\.env\.production\.example/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
